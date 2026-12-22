/* "Descoperă": TMDB's lists of what is new on the streaming services in Romania, in cinemas, coming soon… (core/discover.js
 * says what to ask and makes the rows). Not personal: the answers are kept on this TV for 12 hours, for every profile
 * (older ones are still shown when TMDB cannot be reached). Nothing is asked when the app starts or while a video plays;
 * a category is asked for only when it is opened. */
(function () {
  'use strict';
  var D = window.HH.discover;
  var TTL = 12 * 3600e3, PROVIDERS_TTL = 7 * 864e5, KEEP_MS = 30 * 864e5, LS = 'hh.disc';
  var GENRE_KEEP_MS = 2 * 864e5, GENRE_MAX = 120;   // answers for a genre: only in memory (the genre is not kept either), not too many
  var kept = null, gen = 0, pending = null, genreKey = null;   // the genre chosen: until the app is closed
  var pages = {};   // "Încarcă mai multe": {chip#genre: {row name: pages}}, until the app is closed (like the genre)
  var allType = 'all', allSort = 'pop';   // "Toate pe X": films and/or series, the order; until the app is closed (like the genre)
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }
  function lang() { return 'en-US'; }   // titles keep their English names; a title's page has the text in the TV's language
  function ui() { return window.LANG === 'en' ? 'en' : 'ro'; }   // the English text of the cards is kept only for an English TV
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  /** The answers kept on this TV: {lang, ans: {call id: {at, v}}, prov: {at, list}} (another language starts afresh). */
  function store() {
    if (!kept) { kept = Data.lsGet(LS, null); if (!kept || kept.lang !== lang() || kept.ui !== ui() || !kept.ans) kept = fresh0(); }
    return kept;
  }
  function fresh0() { return { lang: lang(), ui: ui(), ans: {}, prov: null }; }
  /** Writes the answers down; prune: also drops those not asked again for a month (only after TMDB answered, so that
   *  without internet the old ones are still there to show). The answers for a genre stay in memory only: the TV's
   *  storage is small and shared with the library and the progress, and the genre itself is forgotten at closing. */
  function save(prune) {
    var s = store(), now = Date.now(), out = { lang: s.lang, ui: s.ui, prov: s.prov, ans: {} };
    if (prune) Object.keys(s.ans).forEach(function (id) { if (now - s.ans[id].at > (inMemory(id) ? GENRE_KEEP_MS : KEEP_MS)) delete s.ans[id]; });
    var shown = {};   // the further pages of the genre chosen now are not dropped: the grids showing them would shrink
    Object.keys(pages).forEach(function (k) {
      var chip = k.split('#')[0]; if (k !== chip + '#' + (genreKey || '')) return;
      D.plan(chip, ctx(chip)).forEach(function (r) { if (paged(r.id)) shown[r.id] = true; });
    });
    Object.keys(s.ans).filter(function (id) { return inMemory(id) && !shown[id]; }).sort(function (a, b) { return s.ans[b].at - s.ans[a].at; })
      .slice(GENRE_MAX).forEach(function (id) { delete s.ans[id]; });
    Object.keys(s.ans).forEach(function (id) { if (!inMemory(id)) out.ans[id] = s.ans[id]; });   // further pages, "Toate" in another order: in memory only too
    Data.lsSet(LS, out);
  }
  function troubled(p) { return !!(p.noKey || p.badKey || p.keyUnread || p.offline); }
  function fresh(a) { return !!a && Date.now() - a.at < TTL; }
  function providerIds() { var s = store(); return D.providerIds(s.prov && s.prov.list); }
  function ctx(chip) { return { today: today(), lang: lang(), ids: providerIds(), genre: genreKey, all: { type: allType, sort: allSort }, more: chip ? pages[chip + '#' + (genreKey || '')] || null : null }; }
  function paged(id) { return id.indexOf('~p') > 0; }
  /** Answers kept in memory only: for a genre, further pages, "Toate" in an order other than the most popular. */
  function inMemory(id) { return id.indexOf('#') > 0 || paged(id) || id.indexOf('!') > 0; }
  /** A kept answer into the answers rows() reads; "n:id": how many titles TMDB has in that list ("Toate pe X"). */
  function put(res, id, a) { res[id] = a.v; if (typeof a.n === 'number') res['n:' + id] = a.n; }
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }

  /** The page of a category (for the genre chosen) from answers kept before: {rows, items, stale}, or null when an answer
   *  is missing. c: the context the page was asked with (default: now's). */
  function cached(chip, c) {
    if (chip === 'cine') return Cine.page(genreKey);
    c = c || ctx(chip); var s = store(), res = {}, stale = false, calls = D.plan(chip, c);
    for (var i = 0; i < calls.length; i++) { var a = s.ans[calls[i].id]; if (!a) return null; if (!fresh(a)) stale = true; put(res, calls[i].id, a); }
    D.followUps(chip, res, c).forEach(function (f) { var a = s.ans[f.id]; if (a) { put(res, f.id, a); if (!fresh(a)) stale = true; } else stale = true; });
    var out = D.rows(chip, res, c); out.stale = stale; return out;
  }
  /** TMDB's provider list for Romania, once a week (a service renamed on TMDB keeps its chip working). */
  function providers(g) {
    var s = store();
    if (s.prov && Date.now() - s.prov.at < PROVIDERS_TTL) return Promise.resolve();
    return Recs.tmdbGet('/watch/providers/movie', { watch_region: D.REGION, language: lang() }).then(function (d) {
      if (g !== gen) return;
      s.prov = { at: Date.now(), list: D.keepProviders(d && d.results) };
    }, function (e) {
      if (s.prov) s.prov.at = Date.now() - PROVIDERS_TTL + 3600e3;   // the list known before, asked again in an hour
      log('warn', 'discover: provider list not read (' + e.message + ')');
    });
  }
  /** Asks the calls not answered lately, three at a time; stops when a video starts or another category is opened, and
   *  after a key problem or two calls that did not get through (no internet: no point waiting for every call). */
  function ask(calls, g, problems) {
    var s = store(), i = 0, ids = providerIds(), en = ui() === 'en';
    function worker() {
      if (i >= calls.length || problems.noKey || problems.badKey || problems.keyUnread || problems.fails >= 2) return Promise.resolve();
      if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
      var r = calls[i++];
      return Recs.tmdbGet(r.path, r.query).then(function (data) {
        var v = r.details ? D.parseDetails(data, ids) : D.parse(r, data);
        if (!en && !r.details) v.forEach(function (x) { delete x.c.overview; });   // a Romanian TV shows the text from the title's own page
        s.ans[r.id] = { at: Date.now(), v: v };
        if (!r.details && data && typeof data.total_results === 'number') s.ans[r.id].n = data.total_results;
      }, function (e) {
        if (e.code === 'HH_TMDB_KEY') problems.badKey = true; else if (e.code === 'HH_NO_KEY') problems.noKey = true;
        else if (e.code === 'HH_KEY_UNREAD') problems.keyUnread = true;
        else { problems.offline = true; problems.fails = (problems.fails || 0) + 1; log('warn', 'discover: ' + r.id + ' ' + e.message); }
      }).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.min(3, calls.length); j++) ws.push(worker());
    return Promise.all(ws);
  }
  /** onPart(page): "Cinema Craiova" comes in parts (the films first, then every day, the names and the ratings).
   *  Asks TMDB what a category is missing (or kept for more than 12 hours) and resolves its page:
   *  {rows, items, problems: {noKey, badKey, keyUnread, offline}}. Rejects HH_CANCELLED when called off. */
  function load(chip, onPart) {
    if (chip === 'cine') { gen++; return Cine.load(genreKey, onPart); }   // the cinemas' programme: cinema.js asks for it
    Cine.cancel();
    var c = ctx(chip), what = chip + '#' + (c.genre || '') + '#' + JSON.stringify(c.more || {}) + '#' + c.all.type + c.all.sort;
    if (pending && pending.what === what && pending.g === gen) return pending.p;   // the same category opened again while it loads
    var g = ++gen, problems = {}, s = store();
    var p = providers(g).then(function () {
      var genreAsked = c.genre, moreAsked = c.more, allAsked = c.all; c = ctx(); c.genre = genreAsked; c.more = moreAsked; c.all = allAsked;   // the provider list may be new; the genre, pages and order stay those asked for
      return ask(D.plan(chip, c).filter(function (r) { return !fresh(s.ans[r.id]); }), g, problems).then(function () {
        var res = {}; D.plan(chip, c).forEach(function (r) { if (s.ans[r.id]) put(res, r.id, s.ans[r.id]); });
        return ask(D.followUps(chip, res, c).filter(function (r) { return !fresh(s.ans[r.id]); }), g, problems);
      });
    }).then(function () {
      save(!troubled(problems));
      if (g !== gen) throw cancelled();   // another category or genre was asked for meanwhile
      var out = cached(chip, c) || partial(chip, c); out.problems = problems; return out;
    }, function (e) { save(false); throw e; });
    pending = { what: what, g: g, p: p };
    var done = function () { if (pending && pending.p === p) pending = null; };
    p.then(done, done);
    return p;
  }
  /** What could be answered (some calls failed): the rows of those that came. */
  function partial(chip, c) {
    var s = store(), res = {};
    D.plan(chip, c).forEach(function (r) { if (s.ans[r.id]) put(res, r.id, s.ans[r.id]); });
    D.followUps(chip, res, c).forEach(function (r) { if (s.ans[r.id]) put(res, r.id, s.ans[r.id]); });
    return D.rows(chip, res, c);
  }

  window.Disc = {
    cached: cached, load: load, providerIds: providerIds,
    cancel: function () { gen++; Cine.cancel(); },
    /** Stops what was being asked of TMDB for a category (the iPhone opened the cinemas'). */
    idle: function () { gen++; },
    /** Drops the answers kept (every category is asked again when opened). */
    forget: function () { gen++; kept = fresh0(); save(false); },
    chip: function () { var k = Data.lsGet('hh.disc.chip', 'new'); if (k === 'cin') k = 'cine'; return D.CHIPS.indexOf(k) >= 0 ? k : 'new'; },
    /** The genre the pages keep to (null: all); another one stops what was being asked. */
    genre: function () { return genreKey; },
    setGenre: function (k) { k = D.genre(k) ? k : null; if (k !== genreKey) { genreKey = k; gen++; } },
    /** "Toate pe X": {type: all|movie|tv, sort: pop|new|top|az}. */
    all: function () { return D.allOpts({ all: { type: allType, sort: allSort }, genre: genreKey }); },
    /** Another choice for "Toate" starts its list afresh (its further pages too) and stops what was being asked. */
    setAll: function (type, sort) {
      type = D.ALL_TYPES.indexOf(type) >= 0 ? type : allType; sort = D.ALL_SORTS.indexOf(sort) >= 0 ? sort : allSort;
      if (type === allType && sort === allSort) return false;
      allType = type; allSort = sort; gen++;
      Object.keys(pages).forEach(function (k) { delete pages[k].allOn; });
      return true;
    },
    setChip: function (k) { if (D.CHIPS.indexOf(k) >= 0) Data.lsSet('hh.disc.chip', k); },
    /** How many pages of a row are shown (1 at first). */
    pagesOf: function (chip, row) { var m = pages[chip + '#' + (genreKey || '')]; return (m && m[row]) || 1; },
    /** "Încarcă mai multe": one more page of a row's lists; resolves the category's page like load(). false: none left to ask. */
    more: function (chip, row) {
      var k = chip + '#' + (genreKey || ''), m = pages[k] = pages[k] || {}, n = (m[row] || 1) + 1;
      if (!D.ROW_CALLS[row] || n > D.maxPages(row)) return false;
      m[row] = n;
      function back() { if (m[row] === n) m[row] = n - 1; }   // not answered (no internet, called off): that page is not counted
      return load(chip).then(function (out) { if (troubled(out.problems || {})) back(); return out; }, function (e) { back(); throw e; });
    }
  };
})();
