/* "Descoperă": TMDB's lists of what is new on the streaming services in Romania, in cinemas, coming soon… (core/discover.js
 * says what to ask and makes the rows). Not personal: the answers are kept on this TV for 12 hours, for every profile.
 * Nothing is asked when the app starts or while a video plays; a category is asked for only when it is opened. */
(function () {
  'use strict';
  var D = window.HH.discover;
  var TTL = 12 * 3600e3, PROVIDERS_TTL = 7 * 864e5, KEEP_MS = 3 * 864e5, LS = 'hh.disc';
  var kept = null, gen = 0, pending = null;
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }
  function lang() { return 'en-US'; }   // titles keep their English names; a title's page has the text in the TV's language
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  /** The answers kept on this TV: {lang, ans: {call id: {at, v}}, prov: {at, list}} (another language starts afresh). */
  function store() {
    if (!kept) { kept = Data.lsGet(LS, null); if (!kept || kept.lang !== lang() || !kept.ans) kept = { lang: lang(), ans: {}, prov: null }; }
    return kept;
  }
  function save() {
    var s = store(), now = Date.now();
    Object.keys(s.ans).forEach(function (id) { if (now - s.ans[id].at > KEEP_MS) delete s.ans[id]; });
    try { Data.lsSet(LS, s); } catch (e) { log('warn', 'discover: answers not kept (' + e.message + ')'); }
  }
  function fresh(a) { return !!a && Date.now() - a.at < TTL; }
  function providerIds() { var s = store(); return D.providerIds(s.prov && s.prov.list); }
  function ctx() { return { today: today(), lang: lang(), ids: providerIds() }; }
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }

  /** The page of a category from answers kept before: {rows, items, stale}, or null when an answer is missing. */
  function cached(chip) {
    var c = ctx(), s = store(), res = {}, stale = false, calls = D.plan(chip, c);
    for (var i = 0; i < calls.length; i++) { var a = s.ans[calls[i].id]; if (!a) return null; if (!fresh(a)) stale = true; res[calls[i].id] = a.v; }
    D.followUps(chip, res, c).forEach(function (f) { var a = s.ans[f.id]; if (a) { res[f.id] = a.v; if (!fresh(a)) stale = true; } else stale = true; });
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
  /** Asks the calls not answered lately, three at a time; stops when a video starts or another category is opened. */
  function ask(calls, g, problems) {
    var s = store(), i = 0, ids = providerIds();
    function worker() {
      if (i >= calls.length || problems.noKey || problems.badKey || problems.keyUnread) return Promise.resolve();
      if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
      var r = calls[i++];
      return Recs.tmdbGet(r.path, r.query).then(function (data) {
        s.ans[r.id] = { at: Date.now(), v: r.details ? D.parseDetails(data, ids) : D.parse(r, data) };
      }, function (e) {
        if (e.code === 'HH_TMDB_KEY') problems.badKey = true; else if (e.code === 'HH_NO_KEY') problems.noKey = true;
        else if (e.code === 'HH_KEY_UNREAD') problems.keyUnread = true; else { problems.offline = true; log('warn', 'discover: ' + r.id + ' ' + e.message); }
      }).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.min(3, calls.length); j++) ws.push(worker());
    return Promise.all(ws);
  }
  /** Asks TMDB what a category is missing (or kept for more than 12 hours) and resolves its page:
   *  {rows, items, problems: {noKey, badKey, keyUnread, offline}}. Rejects HH_CANCELLED when called off. */
  function load(chip) {
    if (pending && pending.chip === chip && pending.g === gen) return pending.p;   // the same category opened again while it loads
    var g = ++gen, problems = {}, s = store();
    var p = providers(g).then(function () {
      var c = ctx();
      return ask(D.plan(chip, c).filter(function (r) { return !fresh(s.ans[r.id]); }), g, problems).then(function () {
        var res = {}; D.plan(chip, c).forEach(function (r) { if (s.ans[r.id]) res[r.id] = s.ans[r.id].v; });
        return ask(D.followUps(chip, res, c).filter(function (r) { return !fresh(s.ans[r.id]); }), g, problems);
      });
    }).then(function () {
      save();
      var out = cached(chip) || partial(chip); out.problems = problems; return out;
    }, function (e) { save(); throw e; });
    pending = { chip: chip, g: g, p: p };
    var done = function () { if (pending && pending.p === p) pending = null; };
    p.then(done, done);
    return p;
  }
  /** What could be answered (some calls failed): the rows of those that came. */
  function partial(chip) {
    var c = ctx(), s = store(), res = {};
    D.plan(chip, c).forEach(function (r) { if (s.ans[r.id]) res[r.id] = s.ans[r.id].v; });
    D.followUps(chip, res, c).forEach(function (r) { if (s.ans[r.id]) res[r.id] = s.ans[r.id].v; });
    return D.rows(chip, res, c);
  }

  window.Disc = {
    cached: cached, load: load, providerIds: providerIds,
    cancel: function () { gen++; },
    /** Drops the answers kept (every category is asked again when opened). */
    forget: function () { gen++; kept = { lang: lang(), ans: {}, prov: null }; save(); },
    chip: function () { var k = Data.lsGet('hh.disc.chip', 'new'); return D.CHIPS.indexOf(k) >= 0 ? k : 'new'; },
    setChip: function (k) { if (D.CHIPS.indexOf(k) >= 0) Data.lsSet('hh.disc.chip', k); }
  };
})();
