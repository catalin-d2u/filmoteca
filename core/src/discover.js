/* "Descoperă": what is new or popular on the streaming services in Romania, in cinemas, coming soon, top rated…
 * from TMDB's lists (which service has what comes from JustWatch, through TMDB). Not personal: only the category, the
 * genre picked, the region and today's date go out, nothing about the household. This file says what to ask for each category and how
 * the answers become rows; the app asks, keeps the answers for a while and draws them. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;
  var REGION = 'RO';

  /** The services with a chip. ids: TMDB's ids when this was written; the provider list TMDB gives for Romania adds the
   *  ids it names under the same name, so a service TMDB renames or numbers anew still answers. region: a service not
   *  sold in Romania is asked about in that country's catalogue instead (Apple TV+, Hulu: TMDB has nothing for them here);
   *  Netflix too, by the household's choice: they know what Netflix has here, the US catalogue is what they want to see. */
  var PROVIDERS = [
    { key: 'nf', name: 'Netflix', color: '#e50914', re: /^netflix$/i, ids: [8], region: 'US' },
    { key: 'pv', name: 'Prime Video', color: '#1ea4ff', re: /^(amazon )?prime video$/i, ids: [119] },
    { key: 'dp', name: 'Disney+', color: '#3b5bdb', re: /^disney( plus|\+)$/i, ids: [337] },
    { key: 'at', name: 'Apple TV+', color: '#c9ced6', re: /^apple tv( plus|\+)$/i, ids: [350], region: 'US' },
    { key: 'hb', name: 'HBO Max', color: '#7b3ff2', re: /^(hbo max|max)$/i, ids: [1899, 384] },
    { key: 'sk', name: 'SkyShowtime', color: '#11b3a6', re: /^sky ?showtime$/i, ids: [1773] },
    { key: 'cr', name: 'Crunchyroll', color: '#f47521', re: /^crunchyroll$/i, ids: [283] },
    { key: 'hu', name: 'Hulu', color: '#1ce783', re: /^hulu$/i, ids: [15], region: 'US' }
  ];
  var BY_KEY = {}; PROVIDERS.forEach(function (p) { BY_KEY[p.key] = p; });
  /** Romania's services first: a title found on one of them and also abroad is shown with the one from here. */
  var HERE_FIRST = PROVIDERS.filter(function (p) { return !p.region; }).concat(PROVIDERS.filter(function (p) { return !!p.region; }));
  var CINEMA = { key: 'cin', color: '#f5b544' };
  /** 'cine' ("Cinema Craiova", cinema.js) stands first since 2026-12-22, in place of TMDB's own "În cinema" list ('cin'). */
  var CHIPS = ['cine', 'new', 'nf', 'pv', 'dp', 'at', 'hb', 'sk', 'cr', 'hu', 'series', 'pop', 'soon', 'top', 'gems'];
  /** The genres a page can keep to (the "Gen" button): TMDB's ids for films and for series (null: films only), and the
   *  genre keys of a suggestion that count (recs.js folds a series' genres into the film ones). */
  var GENRES = [
    { key: 'act', name: ['Acțiune și aventură', 'Action & Adventure'], movie: [28, 12], tv: [10759], keys: ['28', '12'] },
    { key: 'anim', name: ['Animație', 'Animation'], movie: [16], tv: [16], keys: ['16'] },
    { key: 'com', name: ['Comedie', 'Comedy'], movie: [35], tv: [35], keys: ['35'] },
    { key: 'crime', name: ['Crimă', 'Crime'], movie: [80], tv: [80], keys: ['80'] },
    { key: 'doc', name: ['Documentar', 'Documentary'], movie: [99], tv: [99], keys: ['99'] },
    { key: 'drama', name: ['Dramă', 'Drama'], movie: [18], tv: [18], keys: ['18'] },
    { key: 'fam', name: ['Familie', 'Family'], movie: [10751], tv: [10751, 10762], keys: ['10751', '10762'] },
    { key: 'mys', name: ['Mister', 'Mystery'], movie: [9648], tv: [9648], keys: ['9648'] },
    { key: 'scifi', name: ['SF și fantasy', 'Sci-Fi & Fantasy'], movie: [878, 14], tv: [10765], keys: ['878', '14'] },
    { key: 'war', name: ['Război și politică', 'War & Politics'], movie: [10752], tv: [10768], keys: ['10752'] },
    { key: 'west', name: ['Western', 'Western'], movie: [37], tv: [37], keys: ['37'] },
    { key: 'horror', name: ['Horror', 'Horror'], movie: [27], tv: null, keys: ['27'] },
    { key: 'rom', name: ['Romantic', 'Romance'], movie: [10749], tv: null, keys: ['10749'] }
  ];
  var GENRE = {}; GENRES.forEach(function (x) { GENRE[x.key] = x; });
  function genre(key) { return GENRE[key] || null; }
  var NOT_SHOWS = '10763|10764|10766|10767';   // news, reality, soap, talk: not what "a new series on Netflix" means
  var SOON_DETAILS = 10;                         // series in "În curând" whose next episode date is asked (one call each)
  var PREMIERE_DAYS = 60;                        // a series first shown this many days ago or less is a new series
  /** Query fields any TMDB call of the app may carry (the service lets only these through). */
  var QUERY_FIELDS = /^(query|year|first_air_date_year|language|page|append_to_response|include_video_language|external_source|include_adult|region|watch_region|with_watch_providers|with_watch_monetization_types|sort_by|with_genres|without_genres|with_release_type|release_date\.(gte|lte)|primary_release_date\.(gte|lte)|first_air_date\.(gte|lte)|air_date\.(gte|lte)|vote_count\.(gte|lte)|vote_average\.gte)$/;

  function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function provider(key) { return BY_KEY[key] || (key === 'cin' ? CINEMA : null); }
  function regionOf(key) { return (BY_KEY[key] && BY_KEY[key].region) || REGION; }
  /** Countries asked about besides Romania (for the services not sold here). */
  var ABROAD = []; PROVIDERS.forEach(function (p) { if (p.region && ABROAD.indexOf(p.region) < 0) ABROAD.push(p.region); });
  /** A call's id: "new:nf:tv"; a service asked about in another country's catalogue says so ("new:at@US:tv"). */
  function cid(kind, key, type) { var r = regionOf(key); return kind + ':' + key + (r === REGION ? '' : '@' + r) + ':' + type; }

  // ---------- which services ----------
  /** {nf: [8], …}: the ids to ask for each service. list: TMDB's provider list for Romania (or null), which says nothing
   *  about a service asked about in another country. */
  function providerIds(list) {
    var out = {};
    PROVIDERS.forEach(function (p) {
      var ids = p.ids.slice();
      if (!p.region) (list || []).forEach(function (x) {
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
    var q = { watch_region: regionOf(p), with_watch_providers: ((ctx.ids && ctx.ids[p]) || BY_KEY[p].ids).join('|'), with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc' };
    for (var k in extra) q[k] = extra[k];
    return q;
  }
  function newOn(p, type, ctx) {
    var x = type === 'movie' ? { 'primary_release_date.gte': addDays(ctx.today, -180), 'primary_release_date.lte': ctx.today }
      : { 'air_date.gte': addDays(ctx.today, -21), 'air_date.lte': ctx.today, without_genres: NOT_SHOWS };
    return req(cid('new', p, type), '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  /** Series first shown in the last two months that are on one service (a whole season out at once included). */
  function premieresOn(p, ctx) {
    return req(cid('prem', p, 'tv'), '/discover/tv', 'tv', onService(p, ctx, { 'first_air_date.gte': addDays(ctx.today, -PREMIERE_DAYS), 'first_air_date.lte': ctx.today, without_genres: NOT_SHOWS }), ctx.lang);
  }
  /** "Toate pe X" (2026-12-02): the whole catalogue of one service, films and series, with no vote or date limits,
   *  in the order chosen (pop: most popular, new: newest out, top: best rated with enough votes, az: by name).
   *  ctx.all: {type: all|movie|tv, sort}. An order other than the most popular asks under an id of its own (X!sort). */
  var ALL_TYPES = ['all', 'movie', 'tv'], ALL_SORTS = ['pop', 'new', 'top', 'az'];
  function allOpts(ctx) {
    var a = (ctx && ctx.all) || {}, type = ALL_TYPES.indexOf(a.type) >= 0 ? a.type : 'all', g = genre(ctx && ctx.genre);
    if (type === 'tv' && g && !g.tv) type = 'movie';   // a genre for films only (horror, romance): its films, not an empty list
    return { type: type, sort: ALL_SORTS.indexOf(a.sort) >= 0 ? a.sort : 'pop' };
  }
  function allId(p, type, sort) { return cid('all', p, type) + (sort === 'pop' ? '' : '!' + sort); }
  function allOn(p, type, ctx) {
    var sort = allOpts(ctx).sort, x = {}, movie = type === 'movie';
    if (sort === 'new') { x.sort_by = movie ? 'primary_release_date.desc' : 'first_air_date.desc'; x[movie ? 'primary_release_date.lte' : 'first_air_date.lte'] = ctx.today; }
    else if (sort === 'top') { x.sort_by = 'vote_average.desc'; x['vote_count.gte'] = movie ? 300 : 100; }
    else if (sort === 'az') x.sort_by = movie ? 'title.asc' : 'name.asc';
    return req(allId(p, type, sort), '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  function allTypes(ctx) { var t = allOpts(ctx).type; return t === 'all' ? ['tv', 'movie'] : [t]; }
  function popularOn(p, type, ctx) {
    var x = type === 'movie' ? { 'vote_count.gte': 50 } : { 'vote_count.gte': 20, without_genres: NOT_SHOWS };
    return req(cid('pop', p, type), '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  function cinemaNow(ctx) { return req('cin:now', '/movie/now_playing', 'movie', { region: REGION }, ctx.lang); }
  function cinemaSoon(ctx) { return req('cin:soon', '/movie/upcoming', 'movie', { region: REGION }, ctx.lang); }
  /** Series of our services with an episode in the next two months: one call for Romania, one per other country.
   *  "soon2": the services of each call changed in 0.3.16 (Netflix went to the US one), so answers kept before are not used. */
  var SOON = 'soon2:tv';
  function seriesSoon(ctx, region) {
    var all = []; PROVIDERS.forEach(function (p) { if ((p.region || REGION) === region) ((ctx.ids && ctx.ids[p.key]) || p.ids).forEach(function (id) { all.push(id); }); });
    return req(region === REGION ? SOON : SOON + '@' + region, '/discover/tv', 'tv', { watch_region: region, with_watch_providers: all.join('|'), with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc',
      'air_date.gte': addDays(ctx.today, 1), 'air_date.lte': addDays(ctx.today, 60), without_genres: NOT_SHOWS }, ctx.lang);
  }
  function soonCalls(ctx) { return [seriesSoon(ctx, REGION)].concat(ABROAD.map(function (r) { return seriesSoon(ctx, r); })); }
  /** Series first shown in the last two months, wherever they are (not only on our services). */
  function premieres(ctx) {
    return req('prem:tv', '/discover/tv', 'tv', { sort_by: 'popularity.desc', 'first_air_date.gte': addDays(ctx.today, -PREMIERE_DAYS), 'first_air_date.lte': ctx.today,
      'vote_count.gte': 10, without_genres: NOT_SHOWS }, ctx.lang);
  }
  /** The calls a category needs: [{id, path, type, query}]. Ids are shared between categories ("Nou pe Netflix" is part
   *  of "Nou pe streaming"), so an answer kept for one serves the other. ctx: {today: 'YYYY-MM-DD', lang, ids}. */
  function plan(chip, ctx) { return withPages(withGenre(plain0(chip, ctx), genre(ctx.genre), ctx), ctx.more); }
  /** "Încarcă mai multe" (2026-11-29): the next pages of the lists a row is made of. more: {row name: pages shown}. Page n of
   *  call X is asked as X~pn with TMDB's page=n; rows() reads X and its pages as one list. */
  var ROW_CALLS = { newShows: /^new:.*:tv/, newMovies: /^new:.*:movie/, newOn: /^new:/, popularOn: /^pop:/, allOn: /^all:/, premieresOn: /^prem:[^:]+:tv/,
    returning: /^new:.*:tv/, premieres: /^prem:tv/, trendMovies: /^trend:movie/, popMovies: /^trend:movie/, trendShows: /^trend:tv/, popShows: /^trend:tv/,
    inCinema: /^cin:now/, cinemaSoon: /^cin:soon/, soon: /^(cin:soon|soon2:)/, topMovies: /^top:movie/, topShows: /^top:tv/,
    gemsMovies: /^gems:movie/, gemsShows: /^gems:tv/ };
  var MAX_PAGES = 10, MAX_PAGES_ALL = 50;   // "Toate": up to 1000 films and 1000 series (TMDB itself stops at 500 pages)
  /** How many pages a row may be asked for. */
  function maxPages(row) { return row === 'allOn' ? MAX_PAGES_ALL : MAX_PAGES; }
  function withPages(calls, more) {
    if (!more) return calls;
    var out = calls.slice();
    Object.keys(more).forEach(function (row) {
      var re = ROW_CALLS[row], n = Math.min(maxPages(row), more[row] | 0); if (!re || n < 2) return;
      calls.forEach(function (r) {
        if (r.details || !re.test(r.id)) return;
        for (var pg = 2; pg <= n; pg++) {
          var id = r.id + '~p' + pg; if (out.some(function (x) { return x.id === id; })) continue;
          var q = {}; for (var k in r.query) q[k] = r.query[k]; q.page = pg;
          out.push({ id: id, path: r.path, type: r.type, query: q });
        }
      });
    });
    return out;
  }
  /** A call's answer with the further pages asked for it ("Încarcă mai multe"), in page order. */
  function paged(res, id) {
    var all = res[id] || [];
    for (var pg = 2; pg <= MAX_PAGES_ALL; pg++) if (res[id + '~p' + pg]) all = all.concat(res[id + '~p' + pg]);   // a page missing: the others still count
    return all;
  }
  /** With a genre every call asks for it, under an id of its own (id#genre). The lists that have no genre of their own
   *  are asked the same from /discover: "Populare" (popular now, not this week's), "Top" (best rated with enough votes),
   *  cinema (films out in Romania's cinemas lately, or coming in the next four months). */
  var BY_GENRE = {
    trend: function (r) { return r.type === 'movie' ? { sort_by: 'popularity.desc', 'vote_count.gte': 100 } : { sort_by: 'popularity.desc', 'vote_count.gte': 50, without_genres: NOT_SHOWS }; },
    top: function (r) { return r.type === 'movie' ? { sort_by: 'vote_average.desc', 'vote_count.gte': 1000 } : { sort_by: 'vote_average.desc', 'vote_count.gte': 300, without_genres: NOT_SHOWS }; },
    cin: function (r, ctx) {
      var now = r.id === 'cin:now';
      return { region: REGION, with_release_type: '2|3', sort_by: 'popularity.desc',
        'release_date.gte': now ? addDays(ctx.today, -42) : addDays(ctx.today, 1), 'release_date.lte': now ? ctx.today : addDays(ctx.today, 120) };
    }
  };
  function gid(id, g) { return g ? id + '#' + g.key : id; }
  function withGenre(calls, g, ctx) {
    if (!g) return calls;
    return calls.map(function (r) {
      if (r.details) return r;
      var ids = g[r.type]; if (!ids) return null;   // horror, romance: films only
      var kind = r.id.split(':')[0], q = {}, path = r.path, k;
      if (/^\/discover\//.test(path)) { for (k in r.query) q[k] = r.query[k]; }
      else if (BY_GENRE[kind]) { path = '/discover/' + r.type; q = BY_GENRE[kind](r, ctx); q.language = r.query.language; }
      else return null;   // a list with no genre and no /discover twin (none today): nothing to show for a genre
      q.with_genres = ids.join('|');
      return { id: gid(r.id, g), path: path, type: r.type, query: q };
    }).filter(Boolean);
  }
  function plain0(chip, ctx) {
    if (chip === 'new') { var all = []; PROVIDERS.forEach(function (p) { all.push(newOn(p.key, 'tv', ctx), newOn(p.key, 'movie', ctx)); }); return all; }
    if (BY_KEY[chip]) return [newOn(chip, 'tv', ctx), newOn(chip, 'movie', ctx), popularOn(chip, 'tv', ctx), popularOn(chip, 'movie', ctx)]
      .concat(allTypes(ctx).map(function (t) { return allOn(chip, t, ctx); }));
    if (chip === 'pop') return [req('trend:movie', '/trending/movie/week', 'movie', {}, ctx.lang), req('trend:tv', '/trending/tv/week', 'tv', {}, ctx.lang)];
    if (chip === 'cin') return [cinemaNow(ctx), cinemaSoon(ctx)];
    if (chip === 'series') {
      var calls = PROVIDERS.map(function (p) { return premieresOn(p.key, ctx); });
      return calls.concat(PROVIDERS.map(function (p) { return newOn(p.key, 'tv', ctx); }), [premieres(ctx)]);
    }
    if (chip === 'soon') return [cinemaSoon(ctx)].concat(soonCalls(ctx), [cinemaNow(ctx)]);
    if (chip === 'top') return [req('top:movie', '/movie/top_rated', 'movie', {}, ctx.lang), req('top:tv', '/tv/top_rated', 'tv', {}, ctx.lang)];
    if (chip === 'gems') return [
      req('gems:movie', '/discover/movie', 'movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 300, 'vote_count.lte': 3000, 'vote_average.gte': 7.4 }, ctx.lang),
      req('gems:tv', '/discover/tv', 'tv', { sort_by: 'vote_average.desc', 'vote_count.gte': 150, 'vote_count.lte': 1500, 'vote_average.gte': 7.8, without_genres: NOT_SHOWS }, ctx.lang)
    ];
    return [];
  }
  /** The series of "În curând" (Romania's and the other countries' answers together), most popular first. */
  function soonSeries(res, g) {
    var seen = {}, all = [];
    [SOON].concat(ABROAD.map(function (r) { return SOON + '@' + r; })).forEach(function (id) {
      paged(res, gid(id, g)).forEach(function (e) { if (!seen[e.c.id]) { seen[e.c.id] = 1; all.push(e); } });
    });
    return all.sort(function (a, b) { return b.pop - a.pop; });
  }
  /** Calls that need the first answers: the next episode (and service) of the series in "În curând". */
  function followUps(chip, res, ctx) {
    if (chip !== 'soon') return [];
    return soonSeries(res, genre(ctx.genre)).slice(0, SOON_DETAILS * Math.max(1, Math.min(MAX_PAGES, (ctx.more && ctx.more.soon) | 0))).map(function (e) {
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
  /** A series' details answer, as "În curând" needs it: {next: {date, s, e}, prov: our service that has it in Romania,
   *  or one of ours asked about in another country that has it there, here: 1 when prov has it in Romania (Netflix,
   *  asked about in the US, then says plain "Netflix")}. A service sold here comes before Netflix here, then abroad. */
  function parseDetails(d, ids) {
    var all = (d && d['watch/providers'] && d['watch/providers'].results) || {}, prov = null, here = null;
    var ro = ((all[REGION] && all[REGION].flatrate) || []).map(function (x) { return keyOf(ids, x.provider_id, x.provider_name); }).filter(Boolean);
    ro.some(function (k) { if (!BY_KEY[k].region) prov = k; return !!prov; });
    if (!prov && ro.length) prov = ro[0];
    if (prov) here = 1;
    else PROVIDERS.some(function (p) {
      return p.region && ((all[p.region] && all[p.region].flatrate) || []).some(function (x) { if (p.ids.indexOf(x.provider_id) >= 0) prov = p.key; return !!prov; });
    });
    var out = { next: episode(d && d.next_episode_to_air), prov: prov };
    if (here && BY_KEY[prov].region) out.here = 1;
    return out;
  }
  function copy(c) { var o = {}; for (var k in c) o[k] = c[k]; return o; }
  /** A suggestion of a genre: one of its genre keys is the genre's. */
  function fits(c, g) { return (c.genres || []).some(function (k) { return g.keys.indexOf(String(k)) >= 0; }); }

  /**
   * The page of a category: {rows: [{name, p, ids}], items: {id: suggestion}}. Each suggestion also has
   * dsrc ({t: newOn|on|popular|popularNow|cinema|cinemaOn|episodeOn|top|gem|premiere, p, here, date, s, e}: what the big picture says
   * about it), prov (its service, or "cin"), date (a coming date, for the badge) and note (newSeries|newEpisodes|film|{s}).
   * A title shows once on a page. res: {call id: parsed answer}.
   */
  function byName(x) { return String(x.e.c.name || '').toLowerCase(); }
  /** The order of "Toate" when films and series are shown together (each list comes from TMDB in that order already). */
  var ALL_ORDER = {
    pop: function (a, b) { return b.e.pop - a.e.pop; },
    'new': function (a, b) { var x = a.e.rel || '', y = b.e.rel || ''; return x < y ? 1 : x > y ? -1 : b.e.pop - a.e.pop; },
    top: function (a, b) { return ((b.e.c.vote || 0) - (a.e.c.vote || 0)) || ((b.e.c.votes || 0) - (a.e.c.votes || 0)); },
    az: function (a, b) { var x = byName(a), y = byName(b); return x < y ? -1 : x > y ? 1 : 0; }
  };
  function rows(chip, res, ctx) {
    var items = {}, out = [], G = genre(ctx.genre);
    function at(id) { return paged(res, gid(id, G)); }   // the answer asked for the genre chosen, if any, with its further pages
    /** again: a title already in another list of the page is listed here too ("Toate pe X" has everything; the title
     *  keeps what the first list said about it) */
    function add(name, p, list, again) {
      var ids = [];
      list.forEach(function (x) {
        if (!x || !x.e || (G && !fits(x.e.c, G))) return;
        if (items[x.e.c.id]) { if (again && ids.indexOf(x.e.c.id) < 0) ids.push(x.e.c.id); return; }
        var c = copy(x.e.c); c.dsrc = x.src;
        if (x.src.p) c.prov = x.src.p;
        if (x.src.date && (x.src.t === 'cinemaOn' || x.src.t === 'episodeOn')) c.date = x.src.date;   // the badge is for coming dates
        c.note = x.note || null;
        items[c.id] = c; ids.push(c.id);
      });
      if (ids.length) out.push({ name: name, p: p || null, ids: ids });
    }
    function fresh(e) { return !!e.rel && e.rel >= addDays(ctx.today, -PREMIERE_DAYS); }
    function seriesNote(e) { return fresh(e) ? 'newSeries' : 'newEpisodes'; }
    /** Answers of several calls, most popular first; a title found twice keeps the first service it was found on. */
    function merged(calls, src) {
      var all = [], seen = {};
      calls.forEach(function (k) {
        at(k[0]).forEach(function (e) {
          if (seen[e.c.id]) return; seen[e.c.id] = 1;
          all.push({ e: e, src: src(k[1]), note: k[2] === 'tv' ? seriesNote(e) : k[2] === 'movie' ? 'film' : null });
        });
      });
      return all.sort(function (a, b) { return b.e.pop - a.e.pop; });
    }
    function plain(id, src) { return at(id).map(function (e) { return { e: e, src: src(e) }; }); }
    function comingToCinemas() {
      return at('cin:soon').filter(function (e) { return e.rel && e.rel > ctx.today; })
        .map(function (e) { return { e: e, src: { t: 'cinemaOn', p: 'cin', date: e.rel } }; })
        .sort(function (a, b) { return a.e.rel < b.e.rel ? -1 : a.e.rel > b.e.rel ? 1 : 0; });
    }
    if (chip === 'new') {
      add('newShows', null, merged(HERE_FIRST.map(function (p) { return [cid('new', p.key, 'tv'), p.key, 'tv']; }), function (p) { return { t: 'newOn', p: p }; }));
      add('newMovies', null, merged(HERE_FIRST.map(function (p) { return [cid('new', p.key, 'movie'), p.key, 'movie']; }), function (p) { return { t: 'newOn', p: p }; }));
    } else if (BY_KEY[chip]) {
      add('newOn', chip, merged([[cid('new', chip, 'tv'), chip, 'tv'], [cid('new', chip, 'movie'), chip, 'movie']], function (p) { return { t: 'newOn', p: p }; }));
      add('popularOn', chip, merged([[cid('pop', chip, 'tv'), chip], [cid('pop', chip, 'movie'), chip]], function (p) { return { t: 'on', p: p }; }));
      var ao = allOpts(ctx), both = ao.type === 'all', total = 0, known = false, seenAll = {}, every = [];
      allTypes(ctx).forEach(function (t) {
        var id = allId(chip, t, ao.sort), n = res['n:' + gid(id, G)];
        if (typeof n === 'number') { total += n; known = true; }
        at(id).forEach(function (e) {
          if (seenAll[e.c.id]) return; seenAll[e.c.id] = 1;
          every.push({ e: e, src: { t: 'on', p: chip }, note: both ? (t === 'movie' ? 'film' : 'series') : null });
        });
      });
      add('allOn', chip, every.sort(ALL_ORDER[ao.sort]), true);
      out.forEach(function (r) { if (r.name === 'allOn' && known) r.total = total; });
    } else if (chip === 'series') {
      // first shown lately on our services; then older series with new episodes; then new series anywhere else
      var newOnOurs = function (p) { return { t: 'newOn', p: p }; };
      add('premieresOn', null, merged(HERE_FIRST.map(function (p) { return [cid('prem', p.key, 'tv'), p.key, 'tv']; }), newOnOurs).filter(function (x) { return fresh(x.e); }));
      add('returning', null, merged(HERE_FIRST.map(function (p) { return [cid('new', p.key, 'tv'), p.key, 'tv']; }), newOnOurs).filter(function (x) { return !fresh(x.e); }));
      add('premieres', null, at('prem:tv').filter(fresh).map(function (e) { return { e: e, src: { t: 'premiere', date: e.rel }, note: 'newSeries' }; }));
    } else if (chip === 'pop') {   // with a genre: popular now (TMDB has this week's only without a genre)
      add(G ? 'popMovies' : 'trendMovies', null, plain('trend:movie', function () { return { t: G ? 'popularNow' : 'popular' }; }));
      add(G ? 'popShows' : 'trendShows', null, plain('trend:tv', function () { return { t: G ? 'popularNow' : 'popular' }; }));
    } else if (chip === 'cin') {
      add('inCinema', null, plain('cin:now', function () { return { t: 'cinema', p: 'cin' }; }));
      add('cinemaSoon', null, comingToCinemas());
    } else if (chip === 'soon') {
      var series = soonSeries(res, G).map(function (e) {
        var d = res['tvd:' + e.c.tmdbId], n = d && d.next;
        if (!n || !(n.date > ctx.today)) return null;
        var src = { t: 'episodeOn', date: n.date, s: n.s, e: n.e }; if (d.prov) src.p = d.prov; if (d.here) src.here = 1;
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
  /** Where a title can be watched in Romania (TMDB's "watch/providers", from JustWatch): {sub: [{name, key, region}],
   *  free: [...], buy: [...]} (with a subscription, free, to buy or rent), or null when nothing is listed. One of our
   *  services asked about in another country is added to sub with that country (region: 'US') when it has the title and
   *  is not listed here already (Netflix here stays plain "Netflix"). */
  function where(wp, ids) {
    var all = (wp && wp.results) || {}, r = all[REGION] || {};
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
    PROVIDERS.forEach(function (p) {
      if (!p.region || (r.flatrate || []).some(function (x) { return keyOf(ids, x.provider_id, x.provider_name) === p.key; })) return;
      var there = (all[p.region] && all[p.region].flatrate) || [];
      if (there.some(function (x) { return p.ids.indexOf(x.provider_id) >= 0; })) sub.push({ name: p.name, key: p.key, region: p.region });
    });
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

  var api = { CHIPS: CHIPS, PROVIDERS: PROVIDERS, GENRES: GENRES, genre: genre, QUERY_FIELDS: QUERY_FIELDS, REGION: REGION, provider: provider, providerIds: providerIds, keepProviders: keepProviders,
    plan: plan, ROW_CALLS: ROW_CALLS, MAX_PAGES: MAX_PAGES, maxPages: maxPages, ALL_TYPES: ALL_TYPES, ALL_SORTS: ALL_SORTS, allOpts: allOpts, followUps: followUps, parse: parse, parseDetails: parseDetails, rows: rows, where: where, dayMonth: dayMonth, addDays: addDays, regionOf: regionOf };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.discover = api; }
})(this);
