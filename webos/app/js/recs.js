/* "Pentru tine" and "Lista mea" on the TV: the data side (the screens are in ui.js, the rules in core/src/recs.js).
 *
 * Nothing here runs when the app starts or while a video plays. The suggestions are worked out only when "Pentru tine"
 * is opened, and the result is kept per profile on the stick (recs/<profileId>/cache) and on the TV, so the next time
 * the page shows at once and is worked out again in the background only after a day or when something new was watched.
 * A video started meanwhile stops the work at once (it goes on the next time the page opens).
 *
 * Requests: one TMDB "recommendations" call per title the suggestions start from (at most 10), plus one call per
 * watched title the first time, to find its TMDB id (kept on the stick afterwards). Anime with an AniList id ask
 * AniList instead (no key). A suggestion's own page (cast, seasons) is asked for only when it is opened.
 * TMDB needs the household's key: HouseholdPlayer/tmdb-key.txt on the stick (read by the app, never stored in the code).
 */
(function () {
  'use strict';
  var HH = window.HH, R = HH.recs;
  var KEY_FILE = 'HouseholdPlayer/tmdb-key.txt';
  var mem = {}, gen = 0, busyFor = null, keyCache = null, keyReadAt = 0, details = {}, known = {};

  function hasShare() { return !!(Data.settings.share && Data.settings.share.host); }
  function coll(pid) { return 'recs/' + pid; }
  function lsKey(pid) { return 'hh.recs.' + pid; }
  /** Everything kept for a profile on this TV: {seen, list, nope, cache}. */
  function local(pid) {
    if (!mem[pid]) {
      var v = Data.lsGet(lsKey(pid), {});
      mem[pid] = { seen: v.seen || { items: {} }, list: v.list || { items: {} }, nope: v.nope || { items: {} }, cache: v.cache || null };
    }
    return mem[pid];
  }
  function saveLocal(pid) { Data.lsSet(lsKey(pid), local(pid)); }
  function metaOf(k) { return Meta.get(k); }
  function lang() { return window.LANG === 'en' ? 'en-US' : 'ro-RO'; }
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }

  // ---------- the stick ----------
  var loadedFor = {};
  /** The profile's records from the stick, joined with what this TV has (another TV or the phone may have changed them). */
  function load(pid) {
    var L = local(pid);
    if (!hasShare()) return Promise.resolve(L);
    if (loadedFor[pid] && Date.now() - loadedFor[pid] < 60000) return Promise.resolve(L);
    return Data.store.getAll(coll(pid)).then(function (all) {
      loadedFor[pid] = Date.now();
      if (all.seen && all.seen.items) L.seen = { items: R.mergeSeen(all.seen.items, L.seen.items).items };
      if (all.list) L.list = R.mergeItems(L.list, all.list);
      if (all.nope) L.nope = R.mergeItems(L.nope, all.nope);
      if (all.cache && all.cache.at && (!L.cache || all.cache.at > L.cache.at)) L.cache = all.cache;
      saveLocal(pid);
      return L;
    }, function (e) { log('warn', 'recommendations: the stick did not answer (' + e.message + ')'); return L; });
  }
  /** Saves one record: read what is on the stick, join, write (two devices changing the list at once both count). */
  function put(pid, key, join) {
    var L = local(pid); saveLocal(pid);
    if (!hasShare()) return Promise.resolve();
    return Data.store.get(coll(pid), key).then(function (cur) {
      var body = join(cur);
      if (key !== 'cache' && body.items) { L[key] = { items: body.items }; saveLocal(pid); }
      return Data.store.put(coll(pid), key, body);
    }).catch(function (e) { log('warn', 'recommendations: ' + key + ' not saved on the stick (' + e.message + ')'); });
  }

  // ---------- what the profile watched ----------
  var rememberTimer = null;
  /** Keeps what the profile watched, with the titles' names, so it still counts after the files leave the stick.
   *  Called when the home has the fresh progress; it waits a while and never runs while a video plays. */
  function remember(pid, progress, delayMs) {
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(function () {
      if (Player.isOpen()) return remember(pid, progress, 60000);
      rememberNow(pid, progress);
    }, delayMs === undefined ? 20000 : delayMs);
  }
  function rememberNow(pid, progress) {
    var L = local(pid), fresh = R.history(progress, Data.lib(), metaOf), m = R.mergeSeen(L.seen.items, fresh);
    L.seen = { items: m.items };
    if (!m.changed) return Promise.resolve(false);
    return put(pid, 'seen', function (cur) { return { items: R.mergeSeen(cur && cur.items, L.seen.items).items }; }).then(function () { return true; });
  }

  // ---------- network ----------
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }
  /** The TMDB key from the stick (read again each time the page is worked out, so a new file counts at once). */
  function key() {
    var dev = Data.lsGet('hh.tmdbKey', '');   // tests and demos without a stick
    if (dev) return Promise.resolve(dev);
    if (!hasShare()) return Promise.resolve(null);
    if (keyCache !== null && Date.now() - keyReadAt < 5 * 60000) return Promise.resolve(keyCache || null);
    return Luna.svc('shareRead', { cfg: Data.settings.share, path: KEY_FILE, encoding: 'utf8' }, 20000).then(function (r) {
      keyCache = String(r.text || '').replace(/^﻿/, '').replace(/\s+/g, ''); keyReadAt = Date.now(); return keyCache || null;
    }, function (e) {
      keyReadAt = Date.now(); keyCache = /NOT_FOUND|ENOENT|no such|not exist|550/i.test((e.code || '') + ' ' + e.message) ? '' : keyCache || '';
      return keyCache || null;
    });
  }
  function tmdb(k, path, query) { return Luna.svc('tmdb', { key: k, path: path, query: query || {} }, 30000).then(function (r) { return r.data; }); }
  function anilist(id, q) { return Luna.svc('anilist', { id: id, query: q || 'recs' }, 30000).then(function (r) { return r.media; }); }
  /** Runs fn over items, `n` at a time, stopping when a video starts or the work was called off. */
  function each(items, n, fn, g) {
    var i = 0;
    function worker() {
      if (i >= items.length) return Promise.resolve();
      if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
      var x = items[i++];
      return Promise.resolve(fn(x)).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.min(n, items.length); j++) ws.push(worker());
    return Promise.all(ws);
  }

  // ---------- working the page out ----------
  /**
   * Works out the suggestions for a profile (progress: its records). Resolves the new cache, or rejects when called off.
   * cache: {at, basis, lang, items: [suggestion], rows, problems: {noKey, badKey, offline, noHistory}}
   */
  var pending = null;
  function compute(pid, progress, onStage) {
    if (pending && pending.pid === pid && busyFor === pid) return pending.p;   // the page opened again while it is being worked out
    var p = computeNow(pid, progress, onStage);
    pending = { pid: pid, p: p };
    var done = function () { if (pending && pending.p === p) pending = null; };
    p.then(done, done);
    return p;
  }
  function computeNow(pid, progress, onStage) {
    var g = ++gen, now = Date.now(), problems = {}, failures = 0;
    busyFor = pid;
    return Promise.all([load(pid), key()]).then(function (r) {
      var L = r[0], k = r[1];
      var m = R.mergeSeen(L.seen.items, R.history(progress, Data.lib(), metaOf)); L.seen = { items: m.items };
      var seenChanged = m.changed, seeds = R.seeds(L.seen.items, now);
      if (!k) problems.noKey = true;
      if (!seeds.length) { problems.noHistory = true; return finish(L, [], seeds, seenChanged); }
      if (onStage) onStage('seeds');
      var badKey = false;
      function noteFail(e) { if (e && e.code === 'HH_TMDB_KEY') badKey = problems.badKey = true; else failures++; log('warn', 'recommendations: ' + e.message); }
      // 1. the TMDB id of each watched title that has none yet (kept on the stick: asked once)
      var need = k ? seeds.filter(function (s) { return s.src === 'tmdb' && R.needsTmdbLookup(s.entry, now); }) : [];
      return each(need, 3, function (s) {
        if (badKey || failures >= 4) return null;
        var e = s.entry, type = e.kind === 'movie' ? 'movie' : 'tv';
        var ask = e.imdbId ? tmdb(k, '/find/' + e.imdbId, { external_source: 'imdb_id', language: lang() })
          : tmdb(k, '/search/' + type, type === 'movie' ? { query: e.name, year: e.year || '', language: lang() } : { query: e.name, first_air_date_year: e.year || '', language: lang() });
        return ask.then(function (ans) {
          var found = R.pickTmdb(ans, type, e.year);
          if (!found && e.imdbId) return tmdb(k, '/search/' + type, { query: e.name, language: lang() }).then(function (a2) { return R.pickTmdb(a2, type, e.year); });
          return found;
        }).then(function (found) {
          e.tmdb = found ? { type: found.type, id: found.id, genres: found.genres } : { none: true, at: now }; seenChanged = true;
        }, noteFail);
      }, g).then(function () {
        // 2. what is like each of them
        if (onStage) onStage('recs');
        var results = [];
        return each(seeds, 3, function (s) {
          if (failures >= 4) return null;
          if (s.src === 'anilist') {
            return anilist(s.entry.anilistId, 'recs').then(function (media) {
              if (!media) return;
              var items = ((media.recommendations && media.recommendations.nodes) || []).filter(function (n) { return n && n.rating > 0; })
                .map(function (n) { return R.fromAnilist(n.mediaRecommendation); }).filter(Boolean);
              results.push({ seed: s, genres: R.genreKeys(null, media.genres), items: items });
            }, noteFail);
          }
          var t = s.entry.tmdb; if (!k || badKey || !t || t.none) return null;
          return tmdb(k, '/' + t.type + '/' + t.id + '/recommendations', { language: lang(), page: 1 }).then(function (ans) {
            var items = ((ans && ans.results) || []).map(function (x) { return R.fromTmdb(x, t.type); }).filter(Boolean);
            results.push({ seed: s, genres: t.genres || [], items: items });
          }, noteFail);
        }, g).then(function () {
          if (failures && !results.length) problems.offline = true;
          // the same order whatever answered first
          results.sort(function (a, b) { return seeds.indexOf(a.seed) - seeds.indexOf(b.seed); });
          if (!results.length && L.cache && L.cache.items && L.cache.items.length) {   // nothing new: the last result stays
            var keep = {}; for (var f in L.cache) keep[f] = L.cache[f]; keep.problems = problems; return saveSeen().then(function () { return keep; });
          }
          return finish(L, results, seeds, seenChanged);
        });
      });
      function saveSeen() { return seenChanged ? put(pid, 'seen', function (cur) { return { items: R.mergeSeen(cur && cur.items, L.seen.items).items }; }) : Promise.resolve(); }
      function finish(L2, results, sd, changed) {
        seenChanged = changed;
        var ex = R.excluder({ lib: Data.lib(), metaOf: metaOf, seen: L2.seen.items, list: L2.list, nope: L2.nope });
        var ranked = R.rank(results, ex), cache = { at: now, basis: R.basis(sd), lang: window.LANG, items: ranked.map(R.slim), rows: R.rows(ranked, sd), problems: problems };
        if (problems.noKey || problems.badKey || problems.offline) cache.at = now - R.STALE_MS + 30 * 60000;   // asked again in half an hour, not a day
        L2.cache = cache; saveLocal(pid);
        return saveSeen().then(function () { if (results.length) return put(pid, 'cache', function () { return cache; }); }).then(function () { return cache; });
      }
    }).then(function (c) { if (busyFor === pid) busyFor = null; return c; }, function (e) { if (busyFor === pid) busyFor = null; throw e; });
  }
  /** The kept result, and whether it should be worked out again (a day old, something new watched, another language). */
  function cached(pid, progress) {
    var L = local(pid), c = L.cache;
    if (!c) return { cache: null, stale: true };
    var seen = R.mergeSeen(L.seen.items, R.history(progress, Data.lib(), metaOf)).items;
    return { cache: c, stale: R.stale(c, R.seeds(seen, Date.now()), Date.now()) || c.lang !== window.LANG };
  }
  /** Suggestions of the kept result still to show: not on the stick now, not in the list, not turned down. */
  /** The rule for what is never suggested to the profile: on the stick, watched, in the list, turned down. */
  function excluder(pid) { var L = local(pid); return R.excluder({ lib: Data.lib(), metaOf: metaOf, seen: L.seen.items, list: L.list, nope: L.nope }); }
  function visible(pid, cache) {
    var ex = excluder(pid);
    var items = {}, order = [];
    ((cache && cache.items) || []).forEach(function (c) { if (!ex(c)) { items[c.id] = c; order.push(c.id); known[c.id] = c; } });
    var rows = ((cache && cache.rows) || []).map(function (r) {
      var o = {}; for (var f in r) o[f] = r[f]; o.ids = r.ids.filter(function (id) { return items[id]; }); return o;
    }).filter(function (r) { return r.ids.length; });
    return { items: items, order: order, rows: rows };
  }

  // ---------- "Lista mea" and "Nu mă interesează" ----------
  function listOf(pid) { return R.listItems(local(pid).list); }
  function inList(pid, id) { var it = local(pid).list.items[id]; return !!(it && !it.removed); }
  function addToList(pid, c, from) {
    var L = local(pid), now = Date.now(); known[c.id] = c;
    L.list = R.listAdd(L.list, c, from, now);
    var mine = L.list.items[c.id];
    return put(pid, 'list', function (cur) { var x = {}; x[c.id] = mine; return R.mergeItems(cur, { items: x }); });
  }
  function removeFromList(pid, id, why) {
    var L = local(pid); L.list = R.listRemove(L.list, id, why || 'user', Date.now());
    var mine = L.list.items[id];
    return put(pid, 'list', function (cur) { var x = {}; x[id] = mine; return R.mergeItems(cur, { items: x }); });
  }
  function nope(pid, c) {
    var L = local(pid); L.nope = R.nopeAdd(L.nope, c, Date.now());
    var mine = L.nope.items[c.id];
    if (inList(pid, c.id)) removeFromList(pid, c.id, 'nope');
    return put(pid, 'nope', function (cur) { var x = {}; x[c.id] = mine; return R.mergeItems(cur, { items: x }); });
  }
  /** Titles of the list that are on the stick now leave it; answers their names (for "A apărut pe stick"). */
  function arrived(pid) {
    var L = local(pid), got = R.arrived(L.list, Data.lib(), metaOf);
    got.forEach(function (x) { removeFromList(pid, x.c.id, 'arrived'); });
    return got.map(function (x) { return x.c.name; });
  }

  // ---------- a suggestion's own page ----------
  /** Cast, seasons, similar titles… of one suggestion (asked once per app session; a video starting does not stop it). */
  function detailsOf(c) {
    if (details[c.id]) return details[c.id];
    var p;
    if (c.src === 'anilist') p = anilist(c.anilistId, 'details').then(function (m) { return R.anilistDetails(m); });
    else p = key().then(function (k) {
      if (!k) { var e = new Error('no TMDB key'); e.code = 'HH_TMDB_KEY'; throw e; }
      var extra = c.type === 'movie' ? 'credits,recommendations' : 'aggregate_credits,recommendations';
      return tmdb(k, '/' + c.type + '/' + c.tmdbId, { language: lang(), append_to_response: extra }).then(function (d) {
        var full = R.tmdbDetails(d, c.type, window.LANG);
        if (full && !full.overview && window.LANG !== 'en') {   // no Romanian text on TMDB: the English one
          return tmdb(k, '/' + c.type + '/' + c.tmdbId, { language: 'en-US' }).then(function (en) { if (en && en.overview) full.overview = en.overview; return full; }, function () { return full; });
        }
        return full;
      });
    });
    details[c.id] = p.then(function (d) { if (d) { known[c.id] = known[c.id] || c; (d.similar || []).forEach(function (s) { if (!known[s.id]) known[s.id] = s; }); } return d; },
      function (e) { delete details[c.id]; throw e; });
    return details[c.id];
  }
  /** A suggestion by id: from the page, the list or a page opened before. */
  function find(pid, id) {
    if (known[id]) return known[id];
    var it = local(pid).list.items[id]; if (it && it.c) return (known[id] = it.c);
    var c = ((local(pid).cache || {}).items || []).filter(function (x) { return x.id === id; })[0];
    return c ? (known[id] = c) : null;
  }

  window.Recs = {
    load: load, remember: remember, rememberNow: rememberNow, compute: compute, cached: cached, visible: visible,
    busy: function (pid) { return busyFor === pid; }, cancel: function () { gen++; busyFor = null; },
    list: listOf, inList: inList, listCount: function (pid) { return listOf(pid).length; }, addToList: addToList, removeFromList: removeFromList, nope: nope, arrived: arrived,
    details: detailsOf, find: find, local: local, excluder: excluder
  };
})();
