/* "Cinema Craiova" (in "Descoperă", 2026-12-22): what runs in the city's three cinemas, at what time, and what comes next,
 * from the cinemas' own programme pages (Inspire and Cineplexx answer JSON without a key), joined with TMDB (the
 * English name, the pictures) and IMDb (the rating). Not personal: only a cinema's number and a day go out.
 *
 * Plain data in, plain data out (no network, no store): the app asks (webos/app/js/cinema.js), the TV's service or the
 * iPhone fetches the addresses made here and nothing else. Neither programme is a documented service: an answer that does
 * not look as expected throws, so the app says the programme could not be read instead of showing an empty cinema.
 *
 * A parsed answer is small, because a week of them is kept on the TV: {films: {key: facts}, ses: [[key, 'HH:MM', format]]}.
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;

  var CINEMAS = [
    { key: 'ie', name: 'Inspire Electroputere', short: 'Electroputere', color: '#ff5a5f', id: 3 },
    { key: 'im', name: 'Inspire Mercur', short: 'Inspire Mercur', color: '#ff9f43', id: 1 },
    { key: 'cx', name: 'Cineplexx', short: 'Cineplexx', color: '#4aa8ff', id: 1196 }
  ];
  var BY_KEY = {}; CINEMAS.forEach(function (c) { BY_KEY[c.key] = c; });
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function cinema(key) { return has(BY_KEY, key) ? BY_KEY[key] : null; }
  var DAYS = 7;              // today and the next six
  var SOON_DAYS = 180;       // "În curând" looks this far ahead
  var INSPIRE = 'https://inspirecinema.ro/api', CINEPLEXX = 'https://app.cineplexx.ro/api';

  function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function dateOf(s) { s = String(s || '').slice(0, 10); return isDate(s) ? s : null; }
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function daysFrom(today) { var out = []; for (var i = 0; i < DAYS; i++) out.push(addDays(today, i)); return out; }
  /** Day and hour in Romania, whatever the device's own time zone: {date: '2026-12-22', time: '19:05'}. */
  function roNow(ms) {
    var d = new Date(ms), y = d.getUTCFullYear();
    function lastSunday(month) { var x = new Date(Date.UTC(y, month + 1, 0, 1)); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x.getTime(); }
    var summer = ms >= lastSunday(2) && ms < lastSunday(9), iso = new Date(ms + (summer ? 3 : 2) * 3600e3).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }

  // ---------- what to ask ----------
  /** The address of an answer: what = a cinema's key (its programme on `date`), 'soonI' or 'soonC' (what Inspire and
   *  Cineplexx announce). null for anything else: the service opens only these. base: other hosts, for the tests. */
  function url(what, date, base) {
    var i = (base && base.inspire) || INSPIRE, c = (base && base.cineplexx) || CINEPLEXX;
    if (what === 'soonI') return i + '/movie/getMoviesByType?type=IN_CURAND';
    if (what === 'soonC') return c + '/v2/movies/coming-soon?location=all';
    var k = cinema(what); if (!k || !isDate(date)) return null;
    return what === 'cx' ? c + '/v1/cinemasweb/' + k.id + '/movies?date=' + date : i + '/event/getEventsByDate?cinemaId=' + k.id + '&date=' + date;
  }

  // ---------- titles ----------
  var TAIL = /[\s,(\-]*\b(3D|2D|4DX|MX4D|IMAX|VIP\+?|DUB|SUB|DUBLAT|SUBTITRAT|ATMOS|Relansare|REC)\)?\s*$/i;
  /** A film's name without what the cinemas add to it: "Avengers: Doomsday VIP+ 3D" → "Avengers: Doomsday". */
  function cleanTitle(s) {
    var t = String(s || '').replace(/\s+/g, ' ').trim().replace(/^\+ROU\s+/, ''), was;
    do { was = t; t = t.replace(TAIL, '').trim(); } while (t !== was && t);
    return t || was;
  }
  function keyOf(title) { return R.norm(title) || String(title || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  var GENRES = { actiune: 28, aventura: 12, animatie: 16, comedie: 35, crima: 80, politist: 80, documentar: 99, drama: 18, familie: 10751, fantastic: 14, fantasy: 14, istoric: 36,
    horror: 27, groaza: 27, muzical: 10402, muzica: 10402, mister: 9648, romantic: 10749, dragoste: 10749, romance: 10749, sf: 878, thriller: 53, razboi: 10752, western: 37 };
  function plain(s) { var t = String(s || '').toLowerCase(); return (t.normalize ? t.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : t).trim(); }
  function genres(list) { return R.genreKeys(list.map(function (x) { return has(GENRES, plain(x)) ? GENRES[plain(x)] : null; }).filter(Boolean)); }
  /** Theatre, opera, ballet, concerts: shown as they are; TMDB would answer with a film of the same name. */
  function isEvent(type, list) { return (!!type && plain(type) !== 'film') || list.some(function (x) { return /opera|balet|concert|transmisiune|teatru|spectacol/.test(plain(x)); }); }
  function https(s) { s = String(s || ''); return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : null; }
  function youtube(s) { var m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/.exec(String(s || '')); return m ? R.ytKey(m[1]) : null; }
  function names(s, n) { return (Array.isArray(s) ? s : String(s || '').split(',')).map(function (x) { return String((x && x.name) || (typeof x === 'string' ? x : '')).trim(); }).filter(Boolean).slice(0, n); }
  function put(o, k, v) { if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) o[k] = v; }

  // ---------- the answers ----------
  /** The film of an Inspire event or announcement. t name, rel release, first shown from, run minutes, g genres… */
  function inspireFilm(m) {
    var f = { t: cleanTitle(m.original_title || m.title) }, gs = String(m.genre || '').split(',').filter(Boolean);
    put(f, 'rel', dateOf(m.release_date)); put(f, 'from', dateOf(m.cinema_date));
    put(f, 'run', +m.length > 0 ? +m.length : null); put(f, 'g', genres(gs));
    put(f, 'poster', https(m.poster)); put(f, 'big', https(m.poster_large)); put(f, 'yt', youtube(m.trailer));
    put(f, 'text', R.stripHtml(m.synopsis)); put(f, 'dir', names(m.directors, 2)); put(f, 'cast', names(m.actors, 5));
    if (isEvent(m.type, gs)) f.ev = 1;
    return f;
  }
  function cineplexxFilm(m) {
    var orig = cleanTitle(m.titleOriginalCalculated || m.titleCalculated || m.title), ro = cleanTitle(m.titleCalculated || m.title), f = { t: orig }, gs = Array.isArray(m.genres) ? m.genres : [];
    if (ro && keyOf(ro) !== keyOf(orig)) f.ro = ro;
    put(f, 'rel', dateOf(m.openingDate) || dateOf(m.startDate)); put(f, 'run', +m.runTime > 0 ? +m.runTime : null); put(f, 'g', genres(gs));
    put(f, 'cxp', https(String(m.posterImage || '').replace(/ /g, '%20')));
    var a = R.stripHtml(m.descriptionShortCalculated) || '', b = R.stripHtml(m.descriptionCalculated) || '';
    // the short text is often only the beginning of the sentence the long one goes on with
    put(f, 'roText', !a || b.indexOf(a) >= 0 ? b : !b || a.indexOf(b) >= 0 ? a : /^[a-zăâîșşțţ]/.test(b) ? a + ' ' + b : b);
    put(f, 'dir', names(m.directors, 2)); put(f, 'cast', names(m.actors, 5));
    if (isEvent(null, gs)) f.ev = 1;
    return f;
  }
  /** "3D", "2D Atmos", "MX4D", "VIP+", "3D dublat": the line a showing goes on in the programme. */
  function format(base, tags) { return (tags.special || base) + (tags.atmos ? ' Atmos' : '') + (tags.dub ? ' dublat' : ''); }
  function bad(what) { return new Error('the programme of ' + what + ' did not look as expected'); }
  /** The answer of url(what, …) as {films, ses}; ses is empty for the announcements. */
  function parse(what, data) {
    var films = {}, ses = [];
    function film(f) { var k = keyOf(f.t); if (!k) return null; films[k] = films[k] ? fill(films[k], f) : f; return k; }
    if (what === 'ie' || what === 'im') {
      if (!data || !Array.isArray(data.events)) throw bad('Inspire');
      data.events.forEach(function (e) {
        if (!e || e.id_cinema !== undefined && +e.id_cinema !== cinema(what).id) return;
        var title = String(e.title || e.original_title || ''), time = /^\d{2}:\d{2}$/.test(e.hour || '') ? e.hour : String(e.date || '').slice(11, 16);
        if (!title || !/^\d{2}:\d{2}$/.test(time)) return;
        var k = film(inspireFilm(e));
        if (k) ses.push([k, time, format(e.format === '3D' || /\b3D\b/i.test(title) ? '3D' : '2D', { special: /\bMX4D\b/i.test(title) ? 'MX4D' : /\bVIP\b/i.test(title) ? 'VIP+' : null, dub: /\bDUB/i.test(title) })]);
      });
    } else if (what === 'cx') {
      if (!Array.isArray(data)) throw bad('Cineplexx');
      data.forEach(function (m) {
        if (!m || !Array.isArray(m.sessions)) return;
        var k = null;
        m.sessions.forEach(function (s) {
          var time = String((s && s.showtime) || '').slice(11, 16); if (!/^\d{2}:\d{2}$/.test(time) || (s.cinemaId && +s.cinemaId !== cinema('cx').id)) return;
          var tech = []; (s.technologies || []).forEach(function (x) { tech = tech.concat(x); });
          tech = tech.map(function (x) { return String(x).toUpperCase(); });
          k = k || film(cineplexxFilm(m)); if (!k) return;
          ses.push([k, time, format(tech.indexOf('3D') >= 0 ? '3D' : '2D', { atmos: tech.some(function (x) { return /ATMOS/.test(x); }), dub: tech.indexOf('DUB') >= 0 })]);
        });
      });
    } else if (what === 'soonI') {
      if (!data || !Array.isArray(data.movies)) throw bad('Inspire');
      data.movies.forEach(function (m) { if (m && (m.title || m.original_title)) film(inspireFilm(m)); });
    } else if (what === 'soonC') {
      if (!Array.isArray(data)) throw bad('Cineplexx');
      data.forEach(function (m) {
        if (!m || /^HU\s/.test(String(m.titleCalculated || m.title || '').trim())) return;   // versions with Hungarian dubbing, for other cities
        var where = Array.isArray(m.cinemaIds) ? m.cinemaIds.map(String) : [];
        if (where.length && where.indexOf(String(cinema('cx').id)) < 0) return;   // only in other cities (none yet: announced for all)
        film(cineplexxFilm(m));
      });
    } else throw new Error('unknown programme');
    return { films: films, ses: ses };
  }
  /** One film's facts from two places: what the first lacks comes from the second. */
  function fill(a, b) { var o = {}, k; for (k in b) o[k] = b[k]; for (k in a) o[k] = a[k]; if (!a.ev || !b.ev) delete o.ev; if (a.rel && b.rel && b.rel < a.rel) o.rel = b.rel; return o; }

  // ---------- which TMDB film it is ----------
  /** TMDB's film for a cinema's one, from a /search/movie answer: the same name around the same year; a film shown again
   *  (an old one, well known); else a name that contains the other, in the right year. null when none is sure enough. */
  function pickFilm(ans, f) {
    var list = ((ans && ans.results) || []).filter(function (r) { return r && typeof r.id === 'number' && !r.adult; });
    var k = keyOf(f.t), ro = f.ro ? keyOf(f.ro) : null, year = +String(f.rel || '').slice(0, 4) || null;
    function yearOf(r) { return +String(r.release_date || '').slice(0, 4) || null; }
    function near(r, back) { var y = yearOf(r); return !year || (y ? y >= year - back && y <= year + 1 : false); }
    function same(r) { return [r.title, r.original_title].some(function (t) { var n = keyOf(t); return !!n && (n === k || n === ro); }); }
    function best(l) { return l.sort(function (a, b) { return (b.popularity || 0) - (a.popularity || 0); })[0] || null; }
    var exact = list.filter(same), hit = best(exact.filter(function (r) { return near(r, 2); }));
    if (hit || f.ev) return hit;
    hit = best(exact.filter(function (r) { return (r.vote_count || 0) >= 500; }));
    if (hit) return hit;
    return best(list.filter(function (r) {
      return near(r, 1) && [r.title, r.original_title].some(function (t) { var n = keyOf(t); return n.length >= 6 && k.length >= 6 && (n.indexOf(k) >= 0 || k.indexOf(n) >= 0); });
    }));
  }

  // ---------- the page ----------
  /**
   * What the page shows. data: {days: {date: {cinema key: {at, films, ses}}}, soon: {soonI: {at, films}, soonC: …}};
   * match: {film key: {c: suggestion from TMDB, imdb: 'tt…'} or {none: true}}; ratings: {'tt…': [rating, votes]};
   * now: roNow(). Answers {items: {id: suggestion}, now: [ids], soon: [ids]}. A suggestion has `cine`: {ses: {date: {cinema:
   * [['HH:MM', format], …]}}, at: [cinema keys], first: its first day here (only for a film not out yet), soon, date}.
   */
  function build(data, match, ratings, now) {
    var by = {}, order = [];
    function entry(k, f) {
      var m = match && match[k], id = m && m.c ? m.c.id : 'cn' + k, e = by[id];
      if (!e) { e = by[id] = { id: id, f: f, m: m && m.c ? m : null, ses: {}, at: {}, ann: {}, n: 0, last: null, first: null }; order.push(id); } else if (e.f !== f) e.f = fill(e.f, f);
      return e;
    }
    Object.keys((data && data.days) || {}).sort().forEach(function (date) {
      if (date < now.date || date > addDays(now.date, DAYS - 1)) return;
      CINEMAS.forEach(function (c) {
        var d = data.days[date][c.key]; if (!d) return;
        d.ses.forEach(function (s) {
          var f = d.films[s[0]]; if (!f) return;
          var e = entry(s[0], f), day = e.ses[date] = e.ses[date] || {}; (day[c.key] = day[c.key] || []).push([s[1], s[2]]);
          if (date > now.date || s[1] >= now.time) { e.n++; e.at[c.key] = 1; if (!e.first) e.first = date; }
        });
      });
    });
    [['soonI', ['ie', 'im']], ['soonC', ['cx']]].forEach(function (x) {
      var a = data && data.soon && data.soon[x[0]]; if (!a) return;
      Object.keys(a.films).forEach(function (k) { var e = entry(k, a.films[k]); x[1].forEach(function (c) { e.ann[c] = 1; }); });
    });
    var items = {}, nowIds = [], soonIds = [];
    order.forEach(function (id) {
      var e = by[id], f = e.f, playing = e.n > 0, date = null;
      if (!playing) {
        date = f.rel && f.rel > now.date ? f.rel : f.from && f.from > now.date ? f.from : null;
        if (!date || !Object.keys(e.ann).length || date > addDays(now.date, SOON_DAYS)) return;
      }
      Object.keys(e.ses).forEach(function (d) { Object.keys(e.ses[d]).forEach(function (c) { e.ses[d][c].sort(byTime); }); });
      var c = {}, m = e.m, k; if (m) for (k in m.c) c[k] = m.c[k]; else c = { id: id, src: 'cinema', type: 'movie', name: f.t, original: f.ro || null, year: +String(f.rel || '').slice(0, 4) || null, kind: 'movie', genres: f.g || [], vote: null, votes: 0 };
      if (!c.poster) c.poster = f.poster || f.cxp || null;
      if (!c.backdrop) c.backdrop = f.big || null;
      if (!(c.genres && c.genres.length)) c.genres = f.g || [];
      if (!m) c.overview = f.roText || f.text || null;
      if (f.run) c.runtime = f.run;
      if (f.yt) c.yt = f.yt;
      var where = playing ? e.at : e.ann;
      c.cine = { ses: playing ? e.ses : {}, at: CINEMAS.filter(function (x) { return where[x.key]; }).map(function (x) { return x.key; }) };
      put(c.cine, 'text', f.roText || f.text); put(c.cine, 'dir', f.dir); put(c.cine, 'cast', f.cast);
      if (playing) {
        if (e.first > now.date && f.rel && f.rel > now.date) { c.cine.first = e.first; c.date = e.first; }   // a preview: not out yet
        var r = m && m.imdb && ratings && ratings[m.imdb]; if (r && r[0] > 0) c.imdb = r[0];
        nowIds.push(id);
      } else { c.cine.soon = true; c.cine.date = date; c.date = date; soonIds.push(id); }
      items[id] = c;
    });
    // now: what plays today or tomorrow first, then the most showings; soon: by date
    var tomorrow = addDays(now.date, 1);
    function later(id) { return by[id].first > tomorrow ? 1 : 0; }
    nowIds.sort(function (a, b) { return later(a) - later(b) || by[b].n - by[a].n || order.indexOf(a) - order.indexOf(b); });
    soonIds.sort(function (a, b) { var x = items[a].date, y = items[b].date; return x < y ? -1 : x > y ? 1 : order.indexOf(a) - order.indexOf(b); });
    return { items: items, now: nowIds, soon: soonIds };
  }
  function byTime(a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }
  /** The film's next showings: those left today (at most n), else the first ones of its next day:
   *  {date, list: [[time, cinema key], …]}, or null. One per cinema first, so each cinema with one is named. */
  function next(c, now, n) {
    var ses = (c.cine && c.cine.ses) || {}, days = Object.keys(ses).sort();
    for (var i = 0; i < days.length; i++) {
      if (days[i] < now.date) continue;
      var first = [], rest = [];
      CINEMAS.forEach(function (x) {
        ((ses[days[i]] || {})[x.key] || []).filter(function (s) { return days[i] > now.date || s[0] >= now.time; }).forEach(function (s, j) { (j ? rest : first).push([s[0], x.key]); });
      });
      if (!first.length) continue;
      return { date: days[i], list: first.sort(byTime).concat(rest.sort(byTime)).slice(0, n || 3).sort(byTime) };
    }
    return null;
  }
  var FORMAT_ORDER = [/^3D( dublat)?$/, /^2D( dublat)?$/, /Atmos/, /^MX4D/, /^VIP/];
  function formatRank(f) { for (var i = 0; i < FORMAT_ORDER.length; i++) if (FORMAT_ORDER[i].test(f)) return i; return 9; }
  /** A day of the film: [{key, lines: [{format, times: [{t, past}]}]}], cinemas in their order. */
  function dayOf(c, date, now) {
    var d = ((c.cine && c.cine.ses) || {})[date] || {};
    return CINEMAS.filter(function (x) { return d[x.key]; }).map(function (x) {
      var lines = {}, out = [];
      d[x.key].forEach(function (s) {
        var l = lines[s[1]]; if (!l) { l = lines[s[1]] = { format: s[1], times: [] }; out.push(l); }
        l.times.push({ t: s[0], past: date < now.date || (date === now.date && s[0] < now.time) });
      });
      out.sort(function (a, b) { return formatRank(a.format) - formatRank(b.format) || (a.format < b.format ? -1 : 1); });
      return { key: x.key, lines: out };
    });
  }
  /** "În curând" in half-months: [{from, to, ids}], from and to being the first and the last day of the films in it. */
  function groups(ids, items) {
    var out = [], cur = null;
    ids.forEach(function (id) {
      var d = items[id].date, k = d.slice(0, 7) + (+d.slice(8) < 15 ? 'a' : 'b');
      if (!cur || cur.k !== k) { cur = { k: k, from: d, to: d, ids: [] }; out.push(cur); }
      cur.to = d; cur.ids.push(id);
    });
    return out.map(function (x) { return { from: x.from, to: x.to, ids: x.ids }; });
  }

  var api = { CINEMAS: CINEMAS, cinema: cinema, DAYS: DAYS, roNow: roNow, addDays: addDays, daysFrom: daysFrom, url: url, cleanTitle: cleanTitle, keyOf: keyOf, parse: parse, pickFilm: pickFilm,
    build: build, next: next, dayOf: dayOf, groups: groups };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.cinema = api; }
})(this);
