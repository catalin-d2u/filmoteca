/* "Caută" (variant B, 2026-12-13): what TMDB has for the text typed, where a title can be watched, the popular titles
 * shown before anything is typed, and the profile's last searches. The rules are in core/src/search.js; the page is
 * SCREENS.search in ui.js (the iPhone runs this file too, through tools/ios-js/after.js).
 * Answers are kept for the app's session (10 minutes for a text), so typing a letter and deleting it asks nothing. */
(function () {
  'use strict';
  var F = HH.search, NET_TTL = 10 * 60e3, MAX_KEEP = 60;
  var answers = {}, order = [], asking = {}, keyProblem = null, whereOf = {}, whereVal = {}, popular = null;
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }
  /** {noKey, badKey, keyUnread, offline} from a failed TMDB call. */
  function problemOf(e) {
    var c = e && e.code;
    return c === 'HH_TMDB_KEY' ? { badKey: true } : c === 'HH_NO_KEY' ? { noKey: true } : c === 'HH_KEY_UNREAD' ? { keyUnread: true } : { offline: true };
  }
  function keep(k, v) {
    if (!answers[k]) order.push(k);
    answers[k] = v;
    while (order.length > MAX_KEEP) delete answers[order.shift()];
  }
  /** What TMDB has for the text and is not on the stick, kept a while: {items, problems} or null (not asked yet). */
  function cached(query) {
    var k = F.norm(query), a = answers[k];
    if (!a || Date.now() - a.at > NET_TTL) return null;
    var stick = Recs.stickCheck();
    return { items: a.items.filter(function (c) { return !stick(c); }), problems: a.problems };
  }
  /** Asks TMDB (or answers what was kept): Promise {items, problems}. Never rejects. */
  function net(query) {
    var r = F.request(query); if (!r) return Promise.resolve({ items: [], problems: {} });
    var have = cached(query); if (have) return Promise.resolve(have);
    // a key TMDB refused (or none): not asked again for every text, for 10 minutes (the file on the stick may change)
    if (keyProblem && Date.now() - keyProblem.at < NET_TTL) return Promise.resolve({ items: [], problems: keyProblem.p });
    var k = F.norm(query);
    if (asking[k]) return asking[k];   // the same text asked a moment ago (a letter typed and deleted): one request
    var p = asking[k] = Recs.tmdbGet(r.path, r.query).then(function (data) {
      var items = F.fromTmdb(data, null);
      items.forEach(function (c) { Recs.know(c); });   // its page ("Mai multe") finds it
      keyProblem = null;
      keep(k, { at: Date.now(), items: items, problems: {} });
      return cached(query);
    }, function (e) {
      var pr = problemOf(e);
      if (!pr.offline) keyProblem = { at: Date.now(), p: pr };
      log('warn', 'search: ' + e.message);
      return { items: [], problems: pr };
    }).then(function (v) { delete asking[k]; return v; });
    return p;
  }
  /** Where a title from TMDB is watched with a subscription in Romania (the first service), asked once per session:
   *  Promise {name, key} or null. */
  function where(c) {
    if (!c || c.src !== 'tmdb' || !c.tmdbId) return Promise.resolve(null);
    if (whereOf[c.id]) return whereOf[c.id];
    var p = Recs.tmdbGet('/' + c.type + '/' + c.tmdbId + '/watch/providers', {}).then(function (wp) {
      var w = HH.discover.where(wp, window.Disc ? Disc.providerIds() : null), s = w && w.sub[0];
      return (whereVal[c.id] = s ? { name: s.name, key: s.key || null, region: s.region || null } : null);
    }, function (e) { delete whereOf[c.id]; throw e; });
    whereOf[c.id] = p;
    return p;
  }
  /** "Populare săptămâna asta" before anything is typed (TMDB's trending films and series, not on the stick). */
  function trending() {
    if (popular && Date.now() - popular.at < 6 * 3600e3) return Promise.resolve(popular.items);
    return Recs.tmdbGet('/trending/all/week', { language: 'en-US' }).then(function (data) {
      var items = F.fromTmdb(data, Recs.stickCheck(), 14);
      items.forEach(function (c) { Recs.know(c); });
      popular = { at: Date.now(), items: items };
      return items;
    }, function (e) { log('warn', 'search, popular: ' + e.message); return popular ? popular.items : []; });
  }
  function recentKey(pid) { return 'hh.search.recent.' + pid; }

  window.Find = {
    stick: function (query, max) { return F.stick(Data.lib(), function (k) { return Meta.get(k); }, query, max); },
    cached: cached, net: net, where: where, trending: trending,
    /** The popular titles when they were asked already (null: not yet), without the ones put on the stick since. */
    trendingKnown: function () { if (!popular) return null; var st = Recs.stickCheck(); return popular.items.filter(function (c) { return !st(c); }); },
    /** The answer of where() when it came already (undefined: not yet). */
    whereKnown: function (id) { return whereVal[id]; },
    recent: function (pid) { var l = Data.lsGet(recentKey(pid), []); return Array.isArray(l) ? l.filter(function (x) { return typeof x === 'string'; }) : []; },
    remember: function (pid, query) { var l = F.remember(window.Find.recent(pid), query); Data.lsSet(recentKey(pid), l); return l; },
    forget: function (pid) { Data.lsSet(recentKey(pid), []); }
  };
})();
