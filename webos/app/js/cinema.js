/* "Cinema Craiova" in "Descoperă", the data side (the rules are in core/src/cinema.js, the page in ui.js): the programme of
 * Inspire Electroputere, Inspire Mercur and Cineplexx for a week, and what they announce. Kept on this device; asked again
 * after 3 hours (the announcements after 12), only when the category is opened, never when the app starts or a video plays.
 * The films are then found on TMDB (their English names and pictures; each film once) and rated by IMDb's own file (every
 * two days). Without a TMDB key the page still shows, with the cinemas' own names, posters and trailers. */
(function () {
  'use strict';
  var C = window.HH.cinema, R = window.HH.recs, LS = 'hh.cine';
  var DAY_TTL = 3 * 3600e3, SOON_TTL = 12 * 3600e3, NONE_TTL = 3 * 864e5, IMDB_ID_TTL = 864e5, RATINGS_TTL = 2 * 864e5, RATINGS_RETRY = 6 * 3600e3, RATINGS_FAIL = 1800e3;
  var kept = null, gen = 0, pending = null, filter = 'all', last = null, waiting = [], ended = null;
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }
  function now() { return C.roNow(Date.now()); }
  /** {days: {date: {cinema: {at, films, ses}}}, soon: {soonI, soonC}, match: {film: {c, imdb, at}}, rat: {at, v}} */
  function store() {
    if (!kept) { kept = Data.lsGet(LS, null); if (!kept || kept.v !== 1) kept = { v: 1, days: {}, soon: {}, match: {}, rat: { at: 0, v: {} } }; }
    return kept;
  }
  /** Written down without the days gone by and the films no longer in any programme. */
  function save() {
    var s = store(), today = now().date, used = {};
    Object.keys(s.days).forEach(function (d) { if (d < today) delete s.days[d]; else Object.keys(s.days[d]).forEach(function (c) { mark(s.days[d][c]); }); });
    Object.keys(s.soon).forEach(function (k) { mark(s.soon[k]); });
    function mark(a) { Object.keys(a.films).forEach(function (k) { used[k] = 1; }); }
    Object.keys(s.match).forEach(function (k) { if (!used[k]) delete s.match[k]; });
    Data.lsSet(LS, s);
  }
  /** What has to be asked: today and tomorrow first, then what is announced, then the other days. */
  function plan() {
    var s = store(), days = C.daysFrom(now().date), out = [], t = Date.now();
    function day(d) { C.CINEMAS.forEach(function (c) { var a = (s.days[d] || {})[c.key]; if (!a || t - a.at > DAY_TTL) out.push({ what: c.key, date: d, first: d <= days[1] }); }); }
    days.slice(0, 2).forEach(day);
    ['soonI', 'soonC'].forEach(function (k) { var a = s.soon[k]; if (!a || t - a.at > SOON_TTL) out.push({ what: k, first: true }); });
    days.slice(2).forEach(day);
    return out;
  }
  function siteOf(what) { return what === 'cx' || what === 'soonC' ? 'cx' : 'in'; }
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }
  /** fn over items, n at a time; stops when a video starts or another category is opened. */
  function each(items, n, g, fn) {
    var i = 0;
    function worker() {
      if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
      if (i >= items.length) return Promise.resolve();
      return Promise.resolve(fn(items[i++])).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.max(1, Math.min(n, items.length)); j++) ws.push(worker());
    return Promise.all(ws);
  }
  /** One answer into the store. A site that failed twice is not asked again this time (no point waiting for each day). */
  function ask(x, problems) {
    var site = siteOf(x.what); if ((problems[site] || 0) >= 2) return null;
    return Luna.svc('cinema', { what: x.what, date: x.date }, 30000).then(function (r) {
      var s = store(), a = { at: Date.now(), films: r.films || {}, ses: r.ses || [] };
      if (x.date) (s.days[x.date] = s.days[x.date] || {})[x.what] = a; else s.soon[x.what] = a;
    }, function (e) { problems[site] = (problems[site] || 0) + 1; log('warn', 'cinema: ' + x.what + (x.date ? ' ' + x.date : '') + ' ' + e.message); });
  }
  /** Every film of the store by its key, the ones playing first. */
  function films() {
    var s = store(), out = {}, order = [];
    function add(a, playing) { Object.keys(a.films).forEach(function (k) { if (!out[k]) { out[k] = { k: k, f: a.films[k], playing: playing }; order.push(k); } else if (!out[k].f.ro && a.films[k].ro) out[k].f = join(out[k].f, a.films[k]); }); }
    function join(a, b) { var o = {}, k; for (k in b) o[k] = b[k]; for (k in a) o[k] = a[k]; return o; }
    Object.keys(s.days).sort().forEach(function (d) { Object.keys(s.days[d]).forEach(function (c) { add(s.days[d][c], true); }); });
    Object.keys(s.soon).forEach(function (k) { add(s.soon[k], false); });
    return order.map(function (k) { return out[k]; });
  }
  function find(x) {
    var f = x.f;
    function search(name) { return Recs.tmdbGet('/search/movie', { query: name, language: 'en-US' }).then(function (ans) { return C.pickFilm(ans, f); }); }
    return search(f.t).then(function (r) { return r || !f.ro ? r : search(f.ro); }).then(function (r) {
      var c = r && R.fromTmdb(r, 'movie');
      if (c) c = R.slim(c);
      if (c) c.names = 'en';
      store().match[x.k] = c ? { c: c, at: Date.now() } : { none: true, at: Date.now() };
    });
  }
  /** The films' names, pictures and IMDb ids from TMDB: only what is not known yet. Without a key: nothing. */
  function matchAll(g, playing) {
    var s = store(), t = Date.now(), stop = false, fails = 0;
    function guard(p) {
      return p.catch(function (e) { if (/^HH_(NO_KEY|KEY_UNREAD|TMDB_KEY)$/.test(e.code || '')) stop = true; else if (++fails >= 3) stop = true; log('warn', 'cinema: TMDB ' + e.message); });
    }
    var list = films().filter(function (x) { return x.playing === playing; });
    var todo = list.filter(function (x) { var m = s.match[x.k]; return !m || (m.none && t - m.at > NONE_TTL); });
    return each(todo, 3, g, function (x) { return stop ? null : guard(find(x)); }).then(function () {
      if (!playing) return null;
      var ids = list.filter(function (x) { var m = s.match[x.k]; return m && m.c && !m.imdb && !(m.asked && t - m.asked < IMDB_ID_TTL); });
      return each(ids, 3, g, function (x) {
        var m = s.match[x.k]; if (stop) return null;
        return guard(Recs.tmdbGet('/movie/' + m.c.tmdbId, { language: 'en-US' }).then(function (d) { m.asked = Date.now(); if (d && /^tt\d{7,10}$/.test(d.imdb_id || '')) m.imdb = d.imdb_id; }));
      });
    });
  }
  function rate(g) {
    var s = store(), t = Date.now(), ids = [];
    films().forEach(function (x) { var m = s.match[x.k]; if (x.playing && m && m.imdb && ids.indexOf(m.imdb) < 0) ids.push(m.imdb); });
    var age = t - (s.rat.at || 0), missing = ids.some(function (id) { return s.rat.v[id] === undefined; });   // null: IMDb has no rating yet
    if (!ids.length || (age < RATINGS_TTL && !(missing && age > RATINGS_RETRY)) || (s.rat.failed && t - s.rat.failed < RATINGS_FAIL)) return Promise.resolve(false);
    if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
    return Luna.svc('imdbRatings', { ids: ids }, 180000).then(function (r) { s.rat = { at: Date.now(), v: r.values || {} }; return true; },
      function (e) { s.rat.failed = Date.now(); log('warn', 'cinema: IMDb ratings ' + e.message); return false; });
  }

  // ---------- the page ----------
  function build() { var s = store(); last = C.build(s, s.match, s.rat.v, now()); return last; }
  /** The page in the shape of the other categories: {rows: [{name, ids}], items, stale, at} for a genre and the cinema
   *  chosen, or null when nothing of today is known yet. */
  function page(genre) {
    var s = store(), n = now(), today = s.days[n.date]; if (!today || !Object.keys(today).length) return null;
    var b = build(), g = genre && window.HH.discover.genre(genre);
    function keep(id) {
      var c = b.items[id];
      return (filter === 'all' || c.cine.at.indexOf(filter) >= 0) && (!g || (c.genres || []).some(function (x) { return g.keys.indexOf(String(x)) >= 0; }));
    }
    var rows = [{ name: 'cineNow', ids: b.now.filter(keep) }, { name: 'cineSoon', ids: b.soon.filter(keep) }], at = 0;
    Object.keys(today).forEach(function (k) { if (!at || today[k].at < at) at = today[k].at; });
    return { cine: true, rows: rows, items: b.items, stale: plan().length > 0, at: at, problems: {} };
  }
  function tell() { var w = waiting; waiting = []; w.forEach(function (f) { f(); }); }   // more of the page is known
  /** Asks what is missing or old and resolves the page; onPart(page) is called as more of it is known. Rejects
   *  HH_CANCELLED when a video starts or another category is opened. */
  function load(genre, onPart) {
    if (pending && pending.g === gen) { if (onPart) pending.parts.push([genre, onPart]); return pending.p.then(function (problems) { return finish(genre, problems); }); }
    var g = ++gen, problems = {}, todo = plan(), me = { g: g, parts: onPart ? [[genre, onPart]] : [] };
    function part() {
      if (g !== gen) return;
      save();
      me.parts.forEach(function (x) { var p = page(x[0]); if (p) x[1](p); });
      tell();
    }
    me.p = each(todo.filter(function (x) { return x.first; }), 4, g, function (x) { return ask(x, problems); })
      .then(function () { if (todo.length) part(); return each(todo.filter(function (x) { return !x.first; }), 4, g, function (x) { return ask(x, problems); }); })
      .then(function () { return matchAll(g, true); })
      .then(function () { part(); return matchAll(g, false); })
      .then(function () { if (g === gen) save(); return rate(g); })
      .then(function () { if (g !== gen) throw cancelled(); save(); return problems; });
    pending = me;
    function done() { if (pending === me) { pending = null; waiting = []; } }
    me.p.then(done, function () { if (g === gen) save(); done(); });
    return me.p.then(function (pr) { return finish(genre, pr); });
  }
  function finish(genre, problems) {
    var p = page(genre) || { cine: true, rows: [], items: {}, at: 0 };
    p.problems = { cineIn: !!problems['in'], cineCx: !!problems.cx }; return p;
  }
  /** For the iPhone: the page as soon as more of it is known: {page, partial}. go: after a partial answer, the next one
   *  of the same asking (an asking that ended in between is not started again: what it ended with is given). */
  function step(genre, go) {
    var was = ended; ended = null;
    if (go && was) return was.error ? Promise.reject(was.error) : Promise.resolve({ page: finish(genre, was.problems), partial: false });
    return new Promise(function (resolve, reject) {
      var told = false;
      function more() { if (told) return; var p = page(genre); if (p) { told = true; resolve({ page: p, partial: true }); } else waiting.push(more); }
      function over(e) { if (told) ended = e; else { told = true; if (e.error) reject(e.error); else resolve({ page: finish(genre, e.problems), partial: false }); } }
      waiting.push(more);
      load(genre).then(function (p) { over({ problems: { 'in': p.problems.cineIn, cx: p.problems.cineCx } }); }, function (e) { over({ error: e }); });
    });
  }

  // ---------- the texts (the same on the TV and on the iPhone; plain text) ----------
  function T() { return window.T; }
  function L() { return window.LANG === 'en' ? 'en' : 'ro'; }
  function dm(iso, long) { return window.HH.discover.dayMonth(iso, L(), long); }
  function dayName(iso) { return T().cineDays[new Date(iso + 'T00:00:00Z').getUTCDay()]; }
  /** "Azi", "Mie 23". */
  function dayLabel(iso) { return iso === now().date ? T().cineToday : dayName(iso) + ' ' + +iso.slice(8); }
  /** "Următorul azi: 19:15 Cineplexx · 19:30 Inspire Mercur", "Următorul mâine: …", "Următorul vin 25: …"; '' for none. */
  function nextText(c, max) {
    var n = now(), x = C.next(c, n, max || 3); if (!x) return '';
    if (filter !== 'all') { var one = only(c, filter); x = C.next(one, n, max || 3) || x; }
    var when = x.date === n.date ? T().cineNextToday : x.date === C.addDays(n.date, 1) ? T().cineNextTomorrow : T().cineNextOn.replace('{d}', dayLabel(x.date).toLowerCase());
    return when + ' ' + x.list.map(function (s) { return s[0] + ' ' + C.cinema(s[1]).short; }).join(' · ');
  }
  function only(c, key) { var ses = {}; Object.keys(c.cine.ses).forEach(function (d) { if (c.cine.ses[d][key]) { ses[d] = {}; ses[d][key] = c.cine.ses[d][key]; } }); return { cine: { ses: ses } }; }
  /** Over the cover: {text, colors, tail, soon}: "În cinema acum ·" ● ● "2 cinematografe". */
  function srcParts(c) {
    var at = c.cine.at.map(C.cinema), s = c.cine, colors = at.map(function (x) { return x.color; });
    var tail = at.length === 1 ? at[0].name : T().cineN.replace('{n}', at.length);
    if (s.soon) return { text: T().cineFrom.replace('{date}', dm(s.date, true)), colors: colors, tail: at.length === 1 ? at[0].name : '', soon: true };
    if (s.first) return { text: T().cineFrom.replace('{date}', dm(s.first, true)), colors: colors, tail: tail, soon: true };
    return { text: T().cineNowSrc, colors: colors, tail: tail, soon: false };
  }
  function ratingText(c) { return c.imdb ? (L() === 'en' ? c.imdb.toFixed(1) : c.imdb.toFixed(1).replace('.', ',')) : ''; }
  /** Under a poster: "★ 8,3 · Acțiune • SF". */
  function subText(c) {
    var g = (c.genres || []).map(function (k) { return R.genreLabel(k, L()); }).filter(Boolean).slice(0, 2).join(' • '), r = ratingText(c);
    return [r ? '★ ' + r : '', g].filter(Boolean).join(' · ') || String(c.year || '');
  }
  /** The film's programme: {days: [{date, label}], day, cinemas: [{key, name, color, lines}]} or null when it has none. */
  function programme(c, date) {
    var n = now(), ses = (c && c.cine && c.cine.ses) || {}, days = Object.keys(ses).filter(function (d) { return d >= n.date; }).sort(); if (!days.length) return null;
    var nx = C.next(c, n, 1), day = days.indexOf(date) >= 0 ? date : nx ? nx.date : days[0];
    return { days: days.map(function (d) { return { date: d, label: dayLabel(d) }; }), day: day,
      cinemas: C.dayOf(c, day, n).map(function (x) {
        var k = C.cinema(x.key); return { key: x.key, name: k.name, color: k.color, lines: x.lines.map(function (l) { return { format: L() === 'en' ? l.format.replace(' dublat', ' dubbed') : l.format, times: l.times }; }) };
      }) };
  }
  /** "Program actualizat azi, 19:00". */
  function updatedText(at) {
    if (!at) return '';
    var a = C.roNow(at); return (a.date === now().date ? T().cineUpdated : T().cineUpdatedOn.replace('{date}', dm(a.date, true))).replace('{time}', a.time);
  }
  /** Why the page is not whole; has: something is shown anyway. */
  function note(p, has) {
    if (!p || !(p.cineIn || p.cineCx)) return '';
    if (p.cineIn && p.cineCx) return has ? T().cineOfflineOld : T().cineOffline;
    return T().cineOneOff.replace('{c}', p.cineIn ? 'Inspire' : 'Cineplexx');
  }
  /** "1–8 ianuarie" over each group of "În curând". */
  function soonGroups(ids, items) {
    return C.groups(ids, items).map(function (x) {
      var a = dm(x.from, true), b = dm(x.to, true), t = a === b ? a : L() === 'en' ? a + '–' + +x.to.slice(8) : +x.from.slice(8) + '–' + b;
      return { title: t, ids: x.ids };
    });
  }
  /** What a film's page says when TMDB does not have the film, or has no text in Romanian. */
  function details(c) {
    var x = film(c.id) || c, s = x.cine || {}, d = {}; for (var k in x) d[k] = x[k];
    d.overview = s.text || x.overview || null; d.directors = s.dir || []; d.cast = s.cast || []; d.genreNames = []; d.similar = []; d.trailer = x.yt || null;
    return d;
  }
  function film(id) { if (!last) build(); return last.items[id] || null; }
  /** A suggestion from anywhere (Pentru tine, Caută, the list) with what the cinemas add to it; why it was suggested stays. */
  function join(c) {
    var f = c && film(c.id), o = {}, k; if (!f) return c;
    for (k in f) o[k] = f[k];
    for (k in c) if (c[k] !== undefined && c[k] !== null && k !== 'cine' && k !== 'imdb' && k !== 'yt') o[k] = c[k];
    return o;
  }

  window.Cine = {
    page: page, load: load, step: step, cancel: function () { gen++; pending = null; },
    /** The cinema the page keeps to ('all' or a key), until the app is closed. */
    filter: function () { return filter; },
    setFilter: function (k) { filter = C.cinema(k) ? k : 'all'; return filter; },
    film: film, join: join, details: details, programme: programme, nextText: nextText, srcParts: srcParts, subText: subText, ratingText: ratingText, updatedText: updatedText, note: note, soonGroups: soonGroups,
    updatedAt: function () { var t = store().days[now().date], at = 0; Object.keys(t || {}).forEach(function (k) { if (!at || t[k].at < at) at = t[k].at; }); return at; },
    /** Forgets what is kept (tests). */
    forget: function () { gen++; pending = null; kept = { v: 1, days: {}, soon: {}, match: {}, rat: { at: 0, v: {} } }; last = null; save(); }
  };
})();
