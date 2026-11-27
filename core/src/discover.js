/* "Descoperă": what is new or popular on the streaming services in Romania, in cinemas, coming soon, top rated…
 * from TMDB's lists (which service has what comes from JustWatch, through TMDB). Not personal: only the category, the
 * region and today's date go out, nothing about the household. This file says what to ask for each category and how
 * the answers become rows; the app asks, keeps the answers for a while and draws them. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;
  var REGION = 'RO';

  /** The services with a chip. ids: TMDB's ids when this was written; the provider list TMDB gives for Romania adds the
   *  ids it names under the same name, so a service TMDB renames or numbers anew still answers. */
  var PROVIDERS = [
    { key: 'nf', name: 'Netflix', color: '#e50914', re: /^netflix$/i, ids: [8] },
    { key: 'pv', name: 'Prime Video', color: '#1ea4ff', re: /^(amazon )?prime video$/i, ids: [119] },
    { key: 'dp', name: 'Disney+', color: '#3b5bdb', re: /^disney( plus|\+)$/i, ids: [337] },
    { key: 'at', name: 'Apple TV+', color: '#c9ced6', re: /^apple tv( plus|\+)$/i, ids: [350] },
    { key: 'hb', name: 'HBO Max', color: '#7b3ff2', re: /^(hbo max|max)$/i, ids: [1899, 384] },
    { key: 'sk', name: 'SkyShowtime', color: '#11b3a6', re: /^skyshowtime$/i, ids: [1773] }
  ];
  var BY_KEY = {}; PROVIDERS.forEach(function (p) { BY_KEY[p.key] = p; });
  var CINEMA = { key: 'cin', color: '#f5b544' };
  var CHIPS = ['new', 'nf', 'pv', 'dp', 'at', 'hb', 'sk', 'pop', 'cin', 'soon', 'top', 'gems'];
  var NOT_SHOWS = '10763|10764|10766|10767';   // news, reality, soap, talk: not what "a new series on Netflix" means
  var SOON_DETAILS = 10;                         // series in "În curând" whose next episode date is asked (one call each)
  /** Query fields any TMDB call of the app may carry (the service lets only these through). */
  var QUERY_FIELDS = /^(query|year|first_air_date_year|language|page|append_to_response|external_source|include_adult|region|watch_region|with_watch_providers|with_watch_monetization_types|sort_by|without_genres|primary_release_date\.(gte|lte)|first_air_date\.(gte|lte)|air_date\.(gte|lte)|vote_count\.(gte|lte)|vote_average\.gte)$/;

  function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function provider(key) { return BY_KEY[key] || (key === 'cin' ? CINEMA : null); }

  // ---------- which services ----------
  /** {nf: [8], …}: the ids to ask for each service. list: TMDB's provider list for Romania (or null). */
  function providerIds(list) {
    var out = {};
    PROVIDERS.forEach(function (p) {
      var ids = p.ids.slice();
      (list || []).forEach(function (x) {
        if (x && typeof x.provider_id === 'number' && p.re.test(String(x.provider_name || '').trim()) && ids.indexOf(x.provider_id) < 0) ids.push(x.provider_id);
      });
      out[p.key] = ids;
    });
    return out;
  }
  /** The part of TMDB's provider list worth keeping (the entries of our services). */
  function keepProviders(list) {
    return (list || []).filter(function (x) { return x && typeof x.provider_id === 'number' && PROVIDERS.some(function (p) { return p.re.test(String(x.provider_name || '').trim()); }); })
      .map(function (x) { return { provider_id: x.provider_id, provider_name: String(x.provider_name) }; });
  }
  function keyOf(ids, id, name) {
    for (var i = 0; i < PROVIDERS.length; i++) {
      var p = PROVIDERS[i];
      if (((ids && ids[p.key]) || p.ids).indexOf(id) >= 0 || p.re.test(String(name || '').trim())) return p.key;
    }
    return null;
  }

  // ---------- what to ask ----------
  function req(id, path, type, query, lang) {
    var q = { language: lang || 'ro-RO' }; for (var k in query) q[k] = query[k];
    return { id: id, path: path, type: type, query: q };
  }
  function onService(p, ctx, extra) {
    var q = { watch_region: REGION, with_watch_providers: ((ctx.ids && ctx.ids[p]) || BY_KEY[p].ids).join('|'), with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc' };
    for (var k in extra) q[k] = extra[k];
    return q;
  }
  function newOn(p, type, ctx) {
    var x = type === 'movie' ? { 'primary_release_date.gte': addDays(ctx.today, -180), 'primary_release_date.lte': ctx.today }
      : { 'air_date.gte': addDays(ctx.today, -21), 'air_date.lte': ctx.today, without_genres: NOT_SHOWS };
    return req('new:' + p + ':' + type, '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  function popularOn(p, type, ctx) {
    var x = type === 'movie' ? { 'vote_count.gte': 50 } : { 'vote_count.gte': 20, without_genres: NOT_SHOWS };
    return req('pop:' + p + ':' + type, '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  function cinemaNow(ctx) { return req('cin:now', '/movie/now_playing', 'movie', { region: REGION }, ctx.lang); }
  function cinemaSoon(ctx) { return req('cin:soon', '/movie/upcoming', 'movie', { region: REGION }, ctx.lang); }
  function seriesSoon(ctx) {
    var all = []; PROVIDERS.forEach(function (p) { ((ctx.ids && ctx.ids[p.key]) || p.ids).forEach(function (id) { all.push(id); }); });
    return req('soon:tv', '/discover/tv', 'tv', { watch_region: REGION, with_watch_providers: all.join('|'), with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc',
      'air_date.gte': addDays(ctx.today, 1), 'air_date.lte': addDays(ctx.today, 60), without_genres: NOT_SHOWS }, ctx.lang);
  }
  /** The calls a category needs: [{id, path, type, query}]. Ids are shared between categories ("Nou pe Netflix" is part
   *  of "Nou pe streaming"), so an answer kept for one serves the other. ctx: {today: 'YYYY-MM-DD', lang, ids}. */
  function plan(chip, ctx) {
    if (chip === 'new') { var all = []; PROVIDERS.forEach(function (p) { all.push(newOn(p.key, 'tv', ctx), newOn(p.key, 'movie', ctx)); }); return all; }
    if (BY_KEY[chip]) return [newOn(chip, 'tv', ctx), newOn(chip, 'movie', ctx), popularOn(chip, 'tv', ctx), popularOn(chip, 'movie', ctx)];
    if (chip === 'pop') return [req('trend:movie', '/trending/movie/week', 'movie', {}, ctx.lang), req('trend:tv', '/trending/tv/week', 'tv', {}, ctx.lang)];
    if (chip === 'cin') return [cinemaNow(ctx), cinemaSoon(ctx)];
    if (chip === 'soon') return [cinemaSoon(ctx), seriesSoon(ctx), cinemaNow(ctx)];
    if (chip === 'top') return [req('top:movie', '/movie/top_rated', 'movie', {}, ctx.lang), req('top:tv', '/tv/top_rated', 'tv', {}, ctx.lang)];
    if (chip === 'gems') return [
      req('gems:movie', '/discover/movie', 'movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 300, 'vote_count.lte': 3000, 'vote_average.gte': 7.4 }, ctx.lang),
      req('gems:tv', '/discover/tv', 'tv', { sort_by: 'vote_average.desc', 'vote_count.gte': 150, 'vote_count.lte': 1500, 'vote_average.gte': 7.8, without_genres: NOT_SHOWS }, ctx.lang)
    ];
    return [];
  }
  /** Calls that need the first answers: the next episode (and service) of the series in "În curând". */
  function followUps(chip, res, ctx) {
    if (chip !== 'soon') return [];
    return (res['soon:tv'] || []).slice(0, SOON_DETAILS).map(function (e) {
      return { id: 'tvd:' + e.c.tmdbId, path: '/tv/' + e.c.tmdbId, type: 'tv', details: true, query: { language: ctx.lang || 'ro-RO', append_to_response: 'watch/providers' } };
    });
  }

  // ---------- answers ----------
  /** A list answer as kept by the app: [{c: suggestion, pop: TMDB popularity, rel: first release date}], titles with a poster only. */
  function parse(r, data) {
    return ((data && data.results) || []).map(function (x) {
      var c = R.fromTmdb(x, r.type); if (!c || !c.poster) return null;
      var s = R.slim(c); if (s.overview) s.overview = s.overview.slice(0, 300);
      return { c: s, pop: typeof x.popularity === 'number' ? x.popularity : 0, rel: isDate(x.release_date) ? x.release_date : isDate(x.first_air_date) ? x.first_air_date : null };
    }).filter(Boolean).slice(0, 20);
  }
  function episode(x) { return x && isDate(x.air_date) ? { date: x.air_date, s: x.season_number || null, e: x.episode_number || null } : null; }
  /** A series' details answer, as "În curând" needs it: {next: {date, s, e}, prov: our service that has it in Romania}. */
  function parseDetails(d, ids) {
    var ro = d && d['watch/providers'] && d['watch/providers'].results && d['watch/providers'].results[REGION], prov = null;
    ((ro && ro.flatrate) || []).some(function (x) { prov = keyOf(ids, x.provider_id, x.provider_name); return !!prov; });
    return { next: episode(d && d.next_episode_to_air), prov: prov };
  }
  function copy(c) { var o = {}; for (var k in c) o[k] = c[k]; return o; }

  /**
   * The page of a category: {rows: [{name, p, ids}], items: {id: suggestion}}. Each suggestion also has
   * dsrc ({t: newOn|on|popular|cinema|cinemaOn|episodeOn|top|gem, p, date, s, e}: what the big picture says about it),
   * prov (its service, or "cin"), date (a coming date, for the badge) and note (newSeries|newEpisodes|film|{s}).
   * A title shows once on a page. res: {call id: parsed answer}.
   */
  function rows(chip, res, ctx) {
    var items = {}, out = [];
    function add(name, p, list) {
      var ids = [];
      list.forEach(function (x) {
        if (!x || !x.e || items[x.e.c.id]) return;
        var c = copy(x.e.c); c.dsrc = x.src;
        if (x.src.p) c.prov = x.src.p;
        if (x.src.date) c.date = x.src.date;
        c.note = x.note || null;
        items[c.id] = c; ids.push(c.id);
      });
      if (ids.length) out.push({ name: name, p: p || null, ids: ids });
    }
    function seriesNote(e) { return e.rel && e.rel >= addDays(ctx.today, -60) ? 'newSeries' : 'newEpisodes'; }
    /** Answers of several calls, most popular first; a title found twice keeps the first service it was found on. */
    function merged(calls, src) {
      var all = [], seen = {};
      calls.forEach(function (k) {
        (res[k[0]] || []).forEach(function (e) {
          if (seen[e.c.id]) return; seen[e.c.id] = 1;
          all.push({ e: e, src: src(k[1]), note: k[2] === 'tv' ? seriesNote(e) : k[2] === 'movie' ? 'film' : null });
        });
      });
      return all.sort(function (a, b) { return b.e.pop - a.e.pop; });
    }
    function plain(id, src) { return (res[id] || []).map(function (e) { return { e: e, src: src(e) }; }); }
    function comingToCinemas() {
      return (res['cin:soon'] || []).filter(function (e) { return e.rel && e.rel > ctx.today; })
        .map(function (e) { return { e: e, src: { t: 'cinemaOn', p: 'cin', date: e.rel } }; })
        .sort(function (a, b) { return a.e.rel < b.e.rel ? -1 : a.e.rel > b.e.rel ? 1 : 0; });
    }
    if (chip === 'new') {
      add('newShows', null, merged(PROVIDERS.map(function (p) { return ['new:' + p.key + ':tv', p.key, 'tv']; }), function (p) { return { t: 'newOn', p: p }; }));
      add('newMovies', null, merged(PROVIDERS.map(function (p) { return ['new:' + p.key + ':movie', p.key, 'movie']; }), function (p) { return { t: 'newOn', p: p }; }));
    } else if (BY_KEY[chip]) {
      add('newOn', chip, merged([['new:' + chip + ':tv', chip, 'tv'], ['new:' + chip + ':movie', chip, 'movie']], function (p) { return { t: 'newOn', p: p }; }));
      add('popularOn', chip, merged([['pop:' + chip + ':tv', chip], ['pop:' + chip + ':movie', chip]], function (p) { return { t: 'on', p: p }; }));
    } else if (chip === 'pop') {
      add('trendMovies', null, plain('trend:movie', function () { return { t: 'popular' }; }));
      add('trendShows', null, plain('trend:tv', function () { return { t: 'popular' }; }));
    } else if (chip === 'cin') {
      add('inCinema', null, plain('cin:now', function () { return { t: 'cinema', p: 'cin' }; }));
      add('cinemaSoon', null, comingToCinemas());
    } else if (chip === 'soon') {
      var series = (res['soon:tv'] || []).map(function (e) {
        var d = res['tvd:' + e.c.tmdbId], n = d && d.next;
        if (!n || !(n.date > ctx.today)) return null;
        var src = { t: 'episodeOn', date: n.date, s: n.s, e: n.e }; if (d.prov) src.p = d.prov;
        return { e: e, src: src, note: n.e === 1 && n.s ? { s: n.s } : 'newEpisodes' };
      }).filter(Boolean);
      add('soon', null, comingToCinemas().concat(series).sort(function (a, b) { return a.src.date < b.src.date ? -1 : a.src.date > b.src.date ? 1 : b.e.pop - a.e.pop; }));
      add('inCinema', null, plain('cin:now', function () { return { t: 'cinema', p: 'cin' }; }));
    } else if (chip === 'top') {
      add('topMovies', null, plain('top:movie', function () { return { t: 'top' }; }));
      add('topShows', null, plain('top:tv', function () { return { t: 'top' }; }));
    } else if (chip === 'gems') {
      add('gemsMovies', null, plain('gems:movie', function () { return { t: 'gem' }; }));
      add('gemsShows', null, plain('gems:tv', function () { return { t: 'gem' }; }));
    }
    return { rows: out, items: items };
  }

  // ---------- a title's page ----------
  var NAMES = [[/^amazon prime video$/i, 'Prime Video'], [/^disney plus$/i, 'Disney+'], [/^apple tv plus$/i, 'Apple TV+'], [/^max$/i, 'HBO Max'],
    [/^amazon video$/i, 'Amazon'], [/^google play movies$/i, 'Google Play']];
  function cleanName(n) { n = String(n || '').trim(); for (var i = 0; i < NAMES.length; i++) if (NAMES[i][0].test(n)) return NAMES[i][1]; return n; }
  /** Where a title can be watched in Romania (TMDB's "watch/providers", from JustWatch): {sub: [{name, key}], buy: [...]}
   *  (subscription or free; to buy or rent), or null when nothing is listed. */
  function where(wp, ids) {
    var r = wp && wp.results && wp.results[REGION]; if (!r) return null;
    function names(lists, max) {
      var seen = {}, out = [];
      lists.forEach(function (l) {
        (l || []).slice().sort(function (a, b) { return (a.display_priority || 0) - (b.display_priority || 0); }).forEach(function (x) {
          var name = cleanName(x && x.provider_name); if (!name || seen[name.toLowerCase()]) return;
          seen[name.toLowerCase()] = 1; out.push({ name: name, key: keyOf(ids, x.provider_id, x.provider_name) });
        });
      });
      return out.slice(0, max);
    }
    var sub = names([r.flatrate], 5), free = names([r.free, r.ads], 3), buy = names([r.buy, r.rent], 4);
    return sub.length || free.length || buy.length ? { sub: sub, free: free, buy: buy } : null;
  }

  // ---------- dates ----------
  var MONTHS = {
    ro: ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  };
  /** "19 dec" / "19 decembrie" (Romanian), "Dec 19" / "December 19" (English). */
  function dayMonth(iso, lang, long) {
    if (!isDate(iso)) return '';
    var m = +iso.slice(5, 7) - 1, d = +iso.slice(8, 10), en = lang === 'en', name = MONTHS[en ? 'en' : 'ro'][m];
    if (!long) name = name.slice(0, 3);
    return en ? name + ' ' + d : d + ' ' + name;
  }

  var api = { CHIPS: CHIPS, PROVIDERS: PROVIDERS, QUERY_FIELDS: QUERY_FIELDS, REGION: REGION, provider: provider, providerIds: providerIds, keepProviders: keepProviders,
    plan: plan, followUps: followUps, parse: parse, parseDetails: parseDetails, rows: rows, where: where, dayMonth: dayMonth, addDays: addDays };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.discover = api; }
})(this);
