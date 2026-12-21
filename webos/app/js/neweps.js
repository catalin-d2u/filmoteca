/* "Episoade noi" on the TV (2026-12-19): the new episodes of the series each profile follows (core/src/neweps.js),
 * for the bell next to the profile, the window that opens by itself when a profile is chosen, the number on
 * "Cine se uită?", the "Episod nou" badge on cards and the "de descărcat" row of Lista mea.
 * Kept on this TV only (local storage): the air dates (hh.aired), each profile's last list (hh.neweps.last.<id>), what the
 * bell already showed (hh.neweps.seen.<id>) and what arrived on the stick (hh.neweps.hist.<id>). The air dates are asked
 * from TVmaze through the JS service, never while a video plays, at most every 12 hours per series. */
(function () {
  'use strict';
  var N = HH.neweps, MAX_FETCH = 12, THROTTLE_MS = 10 * 60000;
  var aired = Data.lsGet('hh.aired', {}), busy = false, lastRun = 0, listeners = [], memo = null;
  if (!aired || typeof aired !== 'object' || Array.isArray(aired)) aired = {};

  function profiles() { var l = Data.lsGet('hh.profiles', []); return Array.isArray(l) ? l.filter(function (p) { return p && typeof p.profileId === 'string' && !p.deleted; }) : []; }
  function progOf(pid) { var p = Data.lsGet('hh.progress.' + pid, {}); return p && typeof p === 'object' ? p : {}; }
  function list(key, pid, d) { var v = Data.lsGet(key + pid, d); return Array.isArray(d) ? (Array.isArray(v) ? v : d) : (v && typeof v === 'object' && !Array.isArray(v) ? v : d); }
  function sigOf(r) { return JSON.stringify(Object.keys(r.byProfile).sort().map(function (k) { return k + ':' + r.byProfile[k].map(function (x) { return x.id; }).join(','); })); }
  /* "Lista mea" (2026-12-20): each profile's series kept in its list (not on the stick yet), and those of the list that
   * came on the stick in the last 60 days (followed there before a season is seen). */
  var listsMemo = null;
  function lists(ps) {
    var out = {}, since = Date.now() - N.FOLLOW_MS, check = null, lib = Data.lib();
    if (!window.Recs) return out;
    // worked out again only when the library or one of the lists changed (each change makes a new record object)
    var recs = ps.map(function (p) { try { return Recs.local(p.profileId).list; } catch (e) { return null; } });
    if (listsMemo && listsMemo.lib === lib && listsMemo.recs.length === recs.length && listsMemo.recs.every(function (x, i) { return x === recs[i]; }) &&
        Date.now() - listsMemo.at < 3600000) return listsMemo.out;
    ps.forEach(function (p) {
      var pid = p.profileId, listed = [], arrived = [];
      try {
        check = check || Recs.stickCheck();
        Recs.list(pid).forEach(function (x) {
          var t = check(x.c);
          if (t) arrived.push({ key: t.key, listId: x.c.id });
          else { listed.push(x.c); Recs.know(x.c); }   // its page opens from any profile's "de descărcat" card
        });
        Recs.arrivedSince(pid, since).forEach(function (c) {
          var key = c.stickKey && lib.titles[c.stickKey] ? c.stickKey : (check(c) || {}).key;   // the title it came as, kept when it left the list
          if (key) arrived.push({ key: key, listId: c.id });
        });
      } catch (e) { /* the list is not readable: as if empty */ }
      out[pid] = { listed: listed, arrived: arrived,
        sig: listed.map(function (c) { return c.id + '~' + c.name + '~' + (c.poster || ''); }).join(',') + '/' + arrived.map(function (x) { return x.key; }).join(',') };
    });
    listsMemo = { lib: lib, recs: recs, at: Date.now(), out: out };
    return out;
  }
  /** The stick's series whose details came from TVmaze: {TVmaze id: title key} (a list item may be one of them by another name). */
  var tvMemo = null;
  function tvmazeIds(lib) {
    if (tvMemo && tvMemo.lib === lib && Date.now() - tvMemo.at < 3600000) return tvMemo.map;
    var map = {};
    Object.keys(lib.titles || {}).forEach(function (k) { var t = lib.titles[k], m = t.kind !== 'movie' ? Meta.get(k) : null; if (m && m.source === 'tvmaze' && +m.sourceId) map[+m.sourceId] = k; });
    tvMemo = { lib: lib, at: Date.now(), map: map };
    return map;
  }
  // punctuation and spaces only (letters of any script stay)
  function norm(t) { return String(t || '').toLowerCase().replace(/[\s!-\/:-@\[-`{-~\u00a0-\u00bf\u2010-\u206f]+/g, ''); }
  /** The same episode under another key (a series of the list that came on the stick): shown once, not twice. By the
   *  TVmaze series when known, else by its name. */
  function aliasesOf(x) {
    var ep = '|s' + x.s + 'e' + x.n, a = aired[x.key], out = [], nm = norm(x.title);
    if (a && a.tvmazeId) out.push('tv:' + a.tvmazeId + ep);
    if (nm) out.push('a:' + nm + ep);
    return out;
  }
  function seenIn(seen, x) { return !!seen[x.id] || aliasesOf(x).some(function (k) { return !!seen[k]; }); }
  function changed() { memo = null; listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }

  /* The lists for the library and the progress as they are now; the profile's list from before is compared with it, and
   * the episodes that left it because they are on the stick go to its history. Drawn again only when something changed. */
  function current() {
    var lib = Data.lib(), ps = profiles(), ls = lists(ps), sig = ps.map(function (p) { return p.profileId + ':' + ((ls[p.profileId] || {}).sig || ''); }).join(',');
    if (memo && memo.lib === lib && memo.sig === sig && memo.airedAt === airedAt && Date.now() - memo.at < 3600000) return memo.r;
    var now = Date.now(), r = N.build(ps.map(function (p) {
      var l = ls[p.profileId] || {};
      return { profileId: p.profileId, prog: progOf(p.profileId), listed: l.listed || [], arrived: l.arrived || [] };
    }), lib, aired, now, { tvmaze: tvmazeIds(lib) });
    var fol = {}; r.candidates.forEach(function (k) { if (!r.listToStick[k]) fol[k] = true; });
    ps.forEach(function (p) {
      var pid = p.profileId, before = list('hh.neweps.last.', pid, []), mine = r.byProfile[pid] || [], ids = {};
      mine.forEach(function (x) { ids[x.id] = true; });
      var gone = [], held = [];
      before.forEach(function (x) {
        if (!x || typeof x.id !== 'string' || ids[x.id]) return;
        // a series whose dates or files are missing for now (TVmaze down, rescan) is kept as it was, not called "arrived"
        var K = r.listToStick[x.key];   // a series of the list that is on the stick now: its episode may have come with it
        var ka = K && (aired[K] && aired[K].eps ? aired[K] : aired[x.key]);
        if (K && lib.titles[K] && ka && ka.eps) {
          if (N.onStick(ka.eps, lib.titles[K].entries, x)) gone.push({ id: x.id, key: K, title: lib.titles[K].title, label: x.label, here: true });
        } else if (lib.titles[x.key] && aired[x.key] && aired[x.key].eps) gone.push(x);
        else if (fol[x.key] && typeof x.at === 'number' && x.at >= now - N.NEW_MS) held.push(x);
      });
      if (held.length) mine = mine.concat(held);
      var got = N.arrivals(gone.filter(function (x) { return !x.here; }), lib, aired).concat(gone.filter(function (x) { return x.here; })).map(function (x) { return { id: x.id, key: x.key, title: x.title, label: x.label, arrivedAt: now }; });
      var hist = list('hh.neweps.hist.', pid, []), kept = N.keepHistory(hist, got, now);
      if (got.length || kept.length !== hist.length) Data.lsSet('hh.neweps.hist.' + pid, kept);
      if (JSON.stringify(before.map(function (x) { return x && x.id; })) !== JSON.stringify(mine.map(function (x) { return x.id; })))
        Data.lsSet('hh.neweps.last.' + pid, mine.map(function (x) { return { id: x.id, key: x.key, title: x.title, s: x.s, n: x.n, label: x.label, at: x.at }; }));
      // the marks of episodes no longer new are dropped
      // (by age, so an episode that comes back after a gap does not open the window again)
      var seen = list('hh.neweps.seen.', pid, {}), keep = {}, n = 0, old = now - N.NEW_MS - 864e5;
      Object.keys(seen).forEach(function (id) { if (ids[id] || seen[id] > old) keep[id] = seen[id]; else n++; });
      if (n) Data.lsSet('hh.neweps.seen.' + pid, keep);
    });
    memo = { lib: lib, sig: sig, airedAt: airedAt, at: now, r: r };
    return r;
  }
  var airedAt = 0;

  /* A long series has hundreds of episodes: the names are kept only for the recent ones (the rest place the files). */
  function slim(eps, now, recentOnly) {
    // a series of the list (not on the stick) needs only its recent episodes: One Piece has more than a thousand
    return (eps || []).filter(function (e) { return !recentOnly || e.at === null || e.at > now - 60 * 864e5; })
      .map(function (e) { return { s: e.s, n: e.n, at: e.at, name: e.at && e.at > now - 60 * 864e5 ? e.name : null }; });
  }
  /** No episode in the last year and none to come: an ended series by its dates (a list's series has no details here). */
  function quiet(a, now) { return !!(a && a.eps && !a.eps.some(function (e) { return e.at === null || e.at > now - 365 * 864e5; })); }
  /** Asks TVmaze for the followed series whose dates are older than 12 hours (a dozen per run, one at a time), then draws
   *  again. Every profile's progress is read from the stick first, so the numbers on "Cine se uită?" are fresh. */
  function refresh(force) {
    if (busy || (!force && Date.now() - lastRun < THROTTLE_MS)) return Promise.resolve(false);
    if (!(Data.settings.share && Data.settings.share.host)) return Promise.resolve(false);
    busy = true; lastRun = Date.now();
    var ps = profiles(), sigBefore = sigOf(current());
    return ps.reduce(function (p, x) {
      return p.then(function () { return Data.progressFor(x.profileId).catch(function () {}); })
        .then(function () { return window.Recs ? Recs.load(x.profileId).catch(function () {}) : null; });   // its Lista mea
    }, Promise.resolve()).then(function () {
      memo = null;
      var lib = Data.lib(), r = current(), now = Date.now(), failures = 0;
      var progChanged = sigOf(r) !== sigBefore;
      // a series that ended (by the details already known) is asked again only once a week
      var todo = r.candidates.filter(function (k) {
        if (!(lib.titles[k] || r.listed[k]) || !N.stale(aired[k], now)) return false;
        var m = Meta.get(k), a = aired[k], ended = m ? !!(m.endYear && !m.running) : quiet(a, now);
        return !(ended && a && a.eps && !a.failed && now - a.at < 7 * 864e5);
      }).slice(0, MAX_FETCH);
      function next(i) {
        if (i >= todo.length || failures >= 3 || (window.Player && Player.isOpen())) return Promise.resolve();
        var key = todo[i], t = lib.titles[key], it = r.listed[key], m = t ? Meta.get(key) : null, old = aired[key] || {};
        var fromTvmaze = m && m.source === 'tvmaze', title = it ? it.name : (fromTvmaze && m.name) || t.title;
        var q = { title: title, year: (it ? it.year : fromTvmaze ? m.year : t.year) || null,
          tvmazeId: (fromTvmaze ? +m.sourceId || null : null) || old.tvmazeId || null };   // a corrected match wins
        return Luna.svc('airedFetch', q, 40000).then(function (a) {
          aired[key] = { at: Date.now(), tvmazeId: a.tvmazeId || null, eps: a.eps ? slim(a.eps, Date.now(), !!it) : null };
        }, function (e) {
          failures++; aired[key] = { at: Date.now(), failed: true, tvmazeId: old.tvmazeId || null, eps: old.eps || null };
          if (window.Diag) Diag.log('warn', 'new episodes: TVmaze did not answer for "' + title + '": ' + e.message);
        }).then(function () { return next(i + 1); });
      }
      return next(0).then(function () {
        if (!todo.length) return progChanged;
        // series no one follows any more are forgotten
        var keepKeys = {}; r.candidates.forEach(function (k) { keepKeys[k] = true; });
        Object.keys(aired).forEach(function (k) { if (!keepKeys[k]) delete aired[k]; });
        Data.lsSet('hh.aired', aired); airedAt = Date.now();
        return true;
      });
    }).then(function (did) { busy = false; memo = null; if (did) changed(); return did; }, function (e) { busy = false; if (window.Diag) Diag.log('warn', 'new episodes: ' + e.message); return false; });
  }

  function forProfile(pid) { return (current().byProfile[pid] || []).slice(); }
  function unseen(pid) { var seen = list('hh.neweps.seen.', pid, {}); return forProfile(pid).filter(function (x) { return !seenIn(seen, x); }); }
  function markSeen(pid) {
    var seen = list('hh.neweps.seen.', pid, {}), n = 0, now = Date.now();
    forProfile(pid).forEach(function (x) { if (!seenIn(seen, x)) { seen[x.id] = now; aliasesOf(x).forEach(function (k) { seen[k] = now; }); n++; } });
    if (n) Data.lsSet('hh.neweps.seen.' + pid, seen);
  }
  /** x: an episode of the lists (or its id). */
  function isSeen(pid, x) { var seen = list('hh.neweps.seen.', pid, {}); return typeof x === 'string' ? !!seen[x] : seenIn(seen, x); }
  function history(pid) { current(); return N.keepHistory(list('hh.neweps.hist.', pid, []), [], Date.now()); }
  function hasNew(pid, key) { return forProfile(pid).some(function (x) { return x.key === key; }); }

  window.NewEps = {
    refresh: refresh, forProfile: forProfile, unseen: unseen, markSeen: markSeen, isSeen: isSeen, history: history, hasNew: hasNew,
    all: function () { return current().all.slice(); }, invalidate: function () { memo = null; }, onChange: function (fn) { listeners.push(fn); }, busy: function () { return busy; }
  };
})();
