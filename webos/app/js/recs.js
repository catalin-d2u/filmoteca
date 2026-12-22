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
  var mem = {}, gen = 0, busyFor = null, keyCache = null, keyReadAt = 0, keyReading = null, details = {}, known = {};

  function hasShare() { return !!(Data.settings.share && Data.settings.share.host); }
  function coll(pid) { return 'recs/' + pid; }
  function lsKey(pid) { return 'hh.recs.' + pid; }
  /** Everything kept for a profile on this TV: {seen, list, nope, cache}. The worked-out page (the big part) has its own
   *  key, so a click on "Adaugă în listă" does not write it again. */
  function local(pid) {
    if (!mem[pid]) {
      var v = Data.lsGet(lsKey(pid), {}), c = Data.lsGet(lsKey(pid) + '.cache', null);
      mem[pid] = { seen: v.seen || { items: {} }, list: v.list || { items: {} }, nope: v.nope || { items: {} }, cache: c || v.cache || null };
      if (v.cache) { saveLocal(pid); saveCache(pid); }   // kept together before
    }
    return mem[pid];
  }
  function saveLocal(pid) { var L = mem[pid]; Data.lsSet(lsKey(pid), { seen: L.seen, list: L.list, nope: L.nope }); }
  function saveCache(pid) { Data.lsSet(lsKey(pid) + '.cache', mem[pid].cache); }
  function metaOf(k) { return Meta.get(k); }
  /** TMDB is asked in English, so titles keep their English names (the household's wish: translated titles read worse);
   *  a title's page takes its Romanian text from TMDB's translations. */
  var NAMES_LANG = 'en-US';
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
      ['list', 'nope'].forEach(function (k) {
        var mineAhead = ahead(L[k], all[k]);
        if (all[k]) L[k] = R.mergeItems(L[k], all[k]);
        // a change of this TV the stick does not have (another TV saved at the same moment): saved again, quietly
        if (mineAhead) put(pid, k, joinItems(pid, k));
      });
      if (all.cache && all.cache.at && (!L.cache || all.cache.at > L.cache.at)) { L.cache = all.cache; saveCache(pid); }
      saveLocal(pid);
      return L;
    }, function (e) { log('warn', 'recommendations: the stick did not answer (' + e.message + ')'); return L; });
  }
  /** True when this TV's copy holds a change the stick's record does not have. */
  function ahead(mine, stick) {
    var a = (mine && mine.items) || {}, b = (stick && stick.items) || {};
    return Object.keys(a).some(function (id) { return !b[id] || (a[id].at || 0) > (b[id].at || 0); });
  }
  /** This TV's copy of a record with what was just written to the stick laid over it (nothing changed meanwhile is lost). */
  function joinLocal(key, mine, written) {
    if (key === 'seen') return { items: R.mergeSeen(mine && mine.items, written.items).items };
    return R.mergeItems(mine, written);
  }
  var chains = {};
  /**
   * Saves one record on the stick: what is there joined with this TV's whole copy (join(cur) builds it when the save
   * runs). Saves of one record go one at a time, so quick presses on one TV and another TV saving at the same moment
   * all count: the join is per item, newer change wins. Writes wait while a video plays.
   */
  function put(pid, key, join) {
    var L = local(pid); if (key !== 'cache') saveLocal(pid);
    if (!hasShare()) return Promise.resolve();
    var id = pid + '/' + key, p;
    p = (chains[id] || Promise.resolve()).then(function () { return afterPlayback(); }).then(function () {
      return Data.store.get(coll(pid), key).then(function (cur) {
        var body = join(cur);
        if (key !== 'cache') { L[key] = joinLocal(key, L[key], body); saveLocal(pid); }
        return Data.store.put(coll(pid), key, body);
      });
    }).catch(function (e) { log('warn', 'recommendations: ' + key + ' not saved on the stick (' + e.message + ')'); })
      .then(function () { if (chains[id] === p) delete chains[id]; });
    chains[id] = p;
    return p;
  }
  /** Resolves when no video plays (checked every 20 s): the stick is left to the player. */
  function afterPlayback() {
    return new Promise(function (resolve) { (function wait() { if (!Player.isOpen()) resolve(); else setTimeout(wait, 20000); })(); });
  }
  function joinSeen(pid) { return function (cur) { return { items: R.mergeSeen(cur && cur.items, local(pid).seen.items).items }; }; }
  function joinItems(pid, key) { return function (cur) { return R.mergeItems(cur, local(pid)[key]); }; }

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
    return put(pid, 'seen', joinSeen(pid)).then(function () { return true; });
  }

  // ---------- network ----------
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }
  /** The TMDB key from the stick (read again after 5 minutes, so a new file counts soon). Resolves the key, null when
   *  there is no key file, or false when the stick did not answer. */
  function key() {
    var dev = Data.lsGet('hh.tmdbKey', '');   // tests and demos without a stick
    if (dev) return Promise.resolve(dev);
    if (!hasShare()) return Promise.resolve(null);
    if (keyCache !== null && Date.now() - keyReadAt < 5 * 60000) return Promise.resolve(keyCache || null);
    if (keyReading) return keyReading;   // already being read (several calls at once wait for the same read)
    var p = keyReading = Luna.svc('shareRead', { cfg: Data.settings.share, path: KEY_FILE, encoding: 'utf8' }, 20000).then(function (r) {
      keyCache = String(r.text || '').replace(/^﻿/, '').replace(/\s+/g, ''); keyReadAt = Date.now(); return keyCache || null;
    }, function (e) {
      if (/NOT_FOUND|ENOENT|no such|not exist|550/i.test((e.code || '') + ' ' + e.message)) { keyCache = ''; keyReadAt = Date.now(); return null; }   // no key file
      log('warn', 'recommendations: tmdb-key.txt not readable now (' + e.message + ')');
      return keyCache || false;   // the stick did not answer: the key read before, or "try later" (not "no key")
    });
    function done() { if (keyReading === p) keyReading = null; }
    p.then(done, done);
    return p;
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
      if (k === false) problems.keyUnread = true; else if (!k) problems.noKey = true;
      if (!seeds.length) { problems.noHistory = true; return finish(L, [], seeds, seenChanged); }
      if (onStage) onStage('seeds');
      var badKey = false;
      function noteFail(e) { if (e && e.code === 'HH_TMDB_KEY') badKey = problems.badKey = true; else failures++; log('warn', 'recommendations: ' + e.message); }
      // 1. the TMDB id of each watched title that has none yet (kept on the stick: asked once)
      var need = k ? seeds.filter(function (s) { return s.src === 'tmdb' && R.needsTmdbLookup(s.entry, now); }) : [];
      return each(need, 3, function (s) {
        if (badKey || failures >= 4) return null;
        var e = s.entry, type = e.kind === 'movie' ? 'movie' : 'tv';
        var ask = e.imdbId ? tmdb(k, '/find/' + e.imdbId, { external_source: 'imdb_id', language: NAMES_LANG })
          : tmdb(k, '/search/' + type, type === 'movie' ? { query: e.name, year: e.year || '', language: NAMES_LANG } : { query: e.name, first_air_date_year: e.year || '', language: NAMES_LANG });
        return ask.then(function (ans) {
          var found = R.pickTmdb(ans, type, e.year);
          if (!found && e.imdbId) return tmdb(k, '/search/' + type, { query: e.name, language: NAMES_LANG }).then(function (a2) { return R.pickTmdb(a2, type, e.year); });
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
          return tmdb(k, '/' + t.type + '/' + t.id + '/recommendations', { language: NAMES_LANG, page: 1 }).then(function (ans) {
            var items = ((ans && ans.results) || []).map(function (x) { return R.fromTmdb(x, t.type); }).filter(Boolean);
            results.push({ seed: s, genres: t.genres || [], items: items });
          }, noteFail);
        }, g).then(function () {
          if (failures && !results.length) problems.offline = true;
          // the same order whatever answered first
          results.sort(function (a, b) { return seeds.indexOf(a.seed) - seeds.indexOf(b.seed); });
          if (!results.length && L.cache && L.cache.items && L.cache.items.length) {   // nothing new: the last result stays
            var keep = {}; for (var f in L.cache) keep[f] = L.cache[f]; keep.problems = problems; saveSeen(); return keep;
          }
          return finish(L, results, seeds, seenChanged);
        });
      });
      function saveSeen() { return seenChanged ? put(pid, 'seen', joinSeen(pid)) : Promise.resolve(); }
      function finish(L2, results, sd, changed) {
        seenChanged = changed;
        var ex = R.excluder({ lib: Data.lib(), metaOf: metaOf, seen: L2.seen.items, list: L2.list, nope: L2.nope });
        var ranked = R.rank(results, ex), cache = { at: now, basis: R.basis(sd), lang: window.LANG, names: 'en', items: ranked.map(R.slim), rows: R.rows(ranked, sd), problems: problems };
        if (problems.noKey || problems.badKey || problems.offline || problems.keyUnread) cache.at = now - R.STALE_MS + 30 * 60000;   // asked again in half an hour, not a day
        L2.cache = cache; saveLocal(pid); saveCache(pid);
        saveSeen(); if (results.length) put(pid, 'cache', function () { return cache; });   // in the background: the page shows at once
        return cache;
      }
    }).then(function (c) { if (busyFor === pid) busyFor = null; return c; }, function (e) { if (busyFor === pid) busyFor = null; throw e; });
  }
  /** The kept result, and whether it should be worked out again (a day old, something new watched, another language). */
  function cached(pid, progress) {
    var L = local(pid), c = L.cache;
    if (!c) return { cache: null, stale: true };
    var seen = R.mergeSeen(L.seen.items, R.history(progress, Data.lib(), metaOf)).items;
    return { cache: c, stale: R.stale(c, R.seeds(seen, Date.now()), Date.now()) || c.lang !== window.LANG || c.names !== 'en' };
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
  /** Titles of the list that came on the stick since `since` (ms): their short notes {id, name, kind} ("Episoade noi"). */
  function arrivedSince(pid, since) {
    var it = local(pid).list.items || {};
    return Object.keys(it).filter(function (id) { return it[id].removed === 'arrived' && it[id].c && (it[id].at || 0) >= since; }).map(function (id) { return it[id].c; });
  }
  function addToList(pid, c, from) {
    var L = local(pid), now = Date.now(); known[c.id] = c;
    L.list = R.listAdd(L.list, c, from, now);
    return put(pid, 'list', joinItems(pid, 'list'));
  }
  function removeFromList(pid, id, why, extra) {
    var L = local(pid); L.list = R.listRemove(L.list, id, why || 'user', Date.now(), extra);
    return put(pid, 'list', joinItems(pid, 'list'));
  }
  function nope(pid, c) {
    var L = local(pid); L.nope = R.nopeAdd(L.nope, c, Date.now());
    if (inList(pid, c.id)) removeFromList(pid, c.id, 'nope');
    return put(pid, 'nope', joinItems(pid, 'nope'));
  }
  /** Titles kept in the list before 0.3.14 have the names TMDB gave in Romanian then: each gets its English name and
   *  cover once (a short TMDB call per title, only when "Lista mea" is opened; a video starting stops it). Resolves
   *  true when the list changed. */
  function englishNames(pid) {
    var todo = listOf(pid).filter(function (x) { return x.c.src !== 'anilist' && x.c.tmdbId && x.c.type && x.c.names !== 'en'; }).slice(0, 25);
    if (!todo.length) return Promise.resolve(false);
    return key().then(function (k) {
      if (!k) return false;
      var L = local(pid), changed = false, fails = 0, i = 0;
      function next() {
        if (i >= todo.length || fails >= 2 || Player.isOpen()) return Promise.resolve();
        var x = todo[i++];
        return tmdb(k, '/' + x.c.type + '/' + x.c.tmdbId, { language: NAMES_LANG }).then(function (d) {
          var en = R.fromTmdb(d, x.c.type); if (!en) return;
          L.list = R.listRefresh(L.list, x.c.id, { name: en.name, original: en.original, poster: en.poster, backdrop: en.backdrop, names: 'en' });
          var now = L.list.items[x.c.id]; if (now && now.c && known[x.c.id]) known[x.c.id] = now.c;
          changed = true;
        }, function (e) { fails++; log('warn', 'recommendations: English name of ' + x.c.id + ' not read (' + e.message + ')'); }).then(next);
      }
      return next().then(function () { if (!changed) return false; return put(pid, 'list', joinItems(pid, 'list')).then(function () { return true; }, function () { return true; }); });
    }, function () { return false; });
  }
  /** Titles of the list that are on the stick now leave it; answers their names (for "A apărut pe stick"). */
  function arrived(pid) {
    var L = local(pid), lib = Data.lib(), got = R.arrived(L.list, lib, metaOf), idx = got.length ? R.stickIndex(lib, metaOf) : null;
    got.forEach(function (x) { var t = R.onStick(x.c, lib, metaOf, idx); removeFromList(pid, x.c.id, 'arrived', t ? { stickKey: t.key } : null); });
    return got.map(function (x) { return x.c.name; });
  }

  // ---------- a suggestion's own page ----------
  /** Cast, seasons, similar titles… of one suggestion (asked once per app session; a video starting does not stop it). */
  function detailsOf(c) {
    if (details[c.id]) return details[c.id];
    var p;
    if (c.src === 'cinema') return Promise.resolve(Cine.details(c));   // a film only the cinemas know: nothing to ask
    if (c.src === 'anilist') p = anilist(c.anilistId, 'details').then(function (m) { return R.anilistDetails(m); });
    else p = key().then(function (k) {
      if (!k) { var e = new Error('no TMDB key'); e.code = 'HH_TMDB_KEY'; throw e; }
      var extra = (c.type === 'movie' ? 'credits,recommendations' : 'aggregate_credits,recommendations') + ',watch/providers,videos' + (window.LANG === 'en' ? '' : ',translations');
      return tmdb(k, '/' + c.type + '/' + c.tmdbId, { language: NAMES_LANG, append_to_response: extra, include_video_language: VIDEO_LANGS }).then(function (d) {
        var full = R.tmdbDetails(d, c.type, window.LANG);   // English names; the text in the TV's language when TMDB has it
        if (full && window.HH.discover) { full.where = HH.discover.where(d['watch/providers'], window.Disc ? Disc.providerIds() : null); full.whereAsked = true; }
        var inCinema = full && c.type === 'movie' && window.Cine ? Cine.film(c.id) : null;   // no text in Romanian on TMDB, or no trailer: the cinema's
        if (inCinema && window.LANG !== 'en' && !full.translated && inCinema.cine.text) full.overview = inCinema.cine.text;
        if (inCinema && !full.trailer && inCinema.yt) full.trailer = inCinema.yt;
        return full;
      });
    });
    details[c.id] = p.then(function (d) { if (d) { known[c.id] = known[c.id] || c; (d.similar || []).forEach(function (s) { if (!known[s.id]) known[s.id] = s; }); } return d; },
      function (e) { delete details[c.id]; throw e; });
    return details[c.id];
  }
  /** The trailer of a title on the stick (a YouTube id, or null), asked when its page opens, once per app session:
   *  AniList's for an anime it knows, else TMDB's (the title found by its IMDb id, or by name and year). Never throws.
   *  alive(): false once a video starts or the page is left; no further request is made then, and nothing is kept. */
  var VIDEO_LANGS = 'ro,en,null,ja,ko,es,fr,de,it,zh';   // TMDB gives only the asked language's videos without this
  var stickTrailers = {};
  function stickTrailer(t, m, alive) {
    if (!t || !t.key) return Promise.resolve(null);
    if (stickTrailers[t.key]) return stickTrailers[t.key];
    var type = t.kind === 'movie' ? 'movie' : 'tv', name = (m && m.name) || t.title, year = (m && m.year) || t.year || null;
    function still() { if (alive && !alive()) { var e = new Error('called off'); e.code = 'HH_CANCELLED'; throw e; } }
    var ani = m && m.source === 'anilist' && +m.sourceId > 0 ? anilist(+m.sourceId, 'trailer').then(function (media) { return R.anilistTrailer(media); }, function () { return null; }) : Promise.resolve(null);
    var p = ani.then(function (found) {
      if (found) return found;
      still();
      return key().then(function (k) {
        if (k === false) throw new Error('tmdb-key.txt not readable now');   // the stick did not answer: asked again next time
        if (!k) return null;
        function ask(path, q) { still(); return tmdb(k, path, q); }   // each request only while the page is still open
        function search() { return ask('/search/' + type, type === 'movie' ? { query: name, year: year || '', language: NAMES_LANG } : { query: name, first_air_date_year: year || '', language: NAMES_LANG }); }
        var first = m && m.imdbId ? ask('/find/' + m.imdbId, { external_source: 'imdb_id', language: NAMES_LANG }) : search();
        return first.then(function (ans) {
          var hit = R.pickTmdb(ans, type, year);
          return hit || !(m && m.imdbId) ? hit : search().then(function (a2) { return R.pickTmdb(a2, type, year); });   // TMDB may not know the IMDb id
        }).then(function (hit) {
          if (!hit) return null;
          return ask('/' + hit.type + '/' + hit.id + '/videos', { language: NAMES_LANG, include_video_language: VIDEO_LANGS }).then(function (v) { return R.pickTrailer(v && v.results); });
        });
      });
    }).then(null, function (e) {
      delete stickTrailers[t.key];   // not kept: asked again when the page is opened next
      if (!e || e.code !== 'HH_CANCELLED') log('warn', 'trailer of ' + t.title + ': ' + (e && e.message));
      return null;
    });
    stickTrailers[t.key] = p;
    return p;
  }
  /** A suggestion by id: from the page, the list or a page opened before. */
  function find(pid, id) {
    if (known[id]) return known[id];
    var it = local(pid).list.items[id]; if (it && it.c) return (known[id] = it.c);
    var c = ((local(pid).cache || {}).items || []).filter(function (x) { return x.id === id; })[0];
    return c ? (known[id] = c) : null;
  }

  /** One TMDB call with the household's key ("Descoperă"). Rejects HH_NO_KEY (no key file), HH_KEY_UNREAD (the stick did
   *  not answer) or HH_TMDB_KEY (TMDB refused the key). */
  function tmdbGet(path, query) {
    return key().then(function (k) {
      if (!k) { var e = new Error(k === false ? 'the TMDB key could not be read now' : 'no TMDB key'); e.code = k === false ? 'HH_KEY_UNREAD' : 'HH_NO_KEY'; throw e; }
      return tmdb(k, path, query);
    });
  }
  /** A function telling whether a title is on the stick (the library's title, or null); the index is built once. */
  function stickCheck() { var lib = Data.lib(), idx = R.stickIndex(lib, metaOf); return function (c) { return R.onStick(c, lib, metaOf, idx); }; }

  window.Recs = {
    load: load, remember: remember, rememberNow: rememberNow, compute: compute, cached: cached, visible: visible,
    cancel: function () { gen++; busyFor = null; },
    list: listOf, inList: inList, arrivedSince: arrivedSince, listCount: function (pid) { return listOf(pid).length; }, addToList: addToList, removeFromList: removeFromList, nope: nope, arrived: arrived, englishNames: englishNames,
    details: detailsOf, find: find, local: local, excluder: excluder, stickTrailer: stickTrailer,
    tmdbGet: tmdbGet, stickCheck: stickCheck, know: function (c) { if (c && c.id) known[c.id] = c; }
  };
})();
