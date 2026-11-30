/* Recap, intro and end-credits times on the TV (rules in core/skips.js), found by the app itself: chapters in the file,
 * then AniSkip (anime), then TheIntroDB and IntroDB (series, by IMDb id). Answers are shared through the stick
 * (collections "skips" and "segs"); the databases are asked in the background, per title, for every episode in the
 * library, never when an episode starts playing. Hand-made marks were dropped. */
(function () {
  'use strict';
  var HH = window.HH, K = HH.skips;
  var skips = Data.lsGet('hh.skips', {}), segs = Data.lsGet('hh.segs', {}), loaded = {}, busy = false;
  try { localStorage.removeItem('hh.marks'); } catch (e) { /* ignore */ }
  var PER_PASS = 120;   // AniSkip questions per app start at most; the rest follow on the next start
  var SEG_PER_PASS = 60;   // series episodes per app start (two questions each: TheIntroDB and IntroDB)

  function shared() { return !!(Data.settings.share && Data.settings.share.host); }
  function clean(r) { var o = {}; for (var k in r) if (['hlc', 'crc', 'device', 'key', 'schema'].indexOf(k) < 0) o[k] = r[k]; return o; }
  function save() { Data.lsSet('hh.skips', skips); }
  function saveSegs() { Data.lsSet('hh.segs', segs); }
  /** The stick's records joined with this TV's (every episode from both, the newer answer wins), so a record written
   *  by the phone or an older TV never throws away what this TV already knows. */
  function loadOne(col, map, idField, persist) {
    if (loaded[col]) return Promise.resolve();
    return Data.store.getAll(col).then(function (r) {
      loaded[col] = true;
      Object.keys(r).forEach(function (k) { var x = r[k]; if (x && x.titleKey) map[x.titleKey] = K.joinRecords(map[x.titleKey], clean(x), idField); });
      persist();
    }, function (e) { if (window.Diag) Diag.log('warn', col + ' (intro times) not readable from the stick: ' + e.message); });
  }
  function load() {
    if (!shared()) return Promise.resolve();
    return loadOne('skips', skips, 'malId', save).then(function () { return loadOne('segs', segs, 'imdbId', saveSegs); });
  }

  /** Background AniSkip lookups for anime that has a MyAnimeList id (after the artwork pass). */
  function prefetch(lib) {
    if (busy) return Promise.resolve();
    busy = true;
    return load().then(function () {
      var now = Date.now(), jobs = [];
      Object.keys(lib.titles).forEach(function (k) {
        var m = Meta.get(k); if (!m || !m.malId) return;
        var nums = lib.titles[k].entries.map(function (e) { return K.aniskipEpisode(m, e); }).filter(Boolean);
        var todo = K.aniskipTodo(skips[k], m.malId, nums, now);
        if (todo.length) jobs.push({ key: k, malId: m.malId, todo: todo });
      });
      var budget = PER_PASS;
      function nextJob(i) {
        if (i >= jobs.length || budget <= 0) return Promise.resolve();
        var j = jobs[i], batch = j.todo.slice(0, Math.min(40, budget)); budget -= batch.length;
        return Luna.svc('aniskip', { malId: j.malId, episodes: batch }, 60000).then(function (r) {
          if (!Object.keys(r.found || {}).length) return;
          skips[j.key] = K.mergeAniskip(skips[j.key], j.key, j.malId, r.found, Date.now()); save();
          if (shared()) return Data.store.put('skips', K.skipsKey(j.key), skips[j.key]).catch(function () {});
        }, function (e) { budget = 0; if (window.Diag) Diag.log('warn', 'AniSkip lookups paused: ' + e.message); })
          .then(function () { return j.todo.length > batch.length && budget > 0 ? (j.todo = j.todo.slice(batch.length), nextJob(i)) : nextJob(i + 1); });
      }
      return nextJob(0).then(prefetchSegs);
    }).then(function () { busy = false; }, function () { busy = false; });

    /** Series (and anime numbered by season) with an IMDb id: TheIntroDB and IntroDB, after AniSkip. */
    function prefetchSegs() {
      var now = Date.now(), jobs = [];
      Object.keys(lib.titles).forEach(function (k) {
        var t = lib.titles[k], m = Meta.get(k); if (!t || t.kind === 'movie' || !m || !K.imdbOk(m.imdbId)) return;
        var todo = K.segsTodo(segs[k], m.imdbId, t.entries.map(K.segEpisode), now);
        if (todo.length) jobs.push({ key: k, imdbId: m.imdbId, todo: todo });
      });
      var budget = SEG_PER_PASS;
      function nextSeg(i) {
        if (i >= jobs.length || budget <= 0) return Promise.resolve();
        var j = jobs[i], batch = j.todo.slice(0, Math.min(10, budget)); budget -= batch.length;   // 10 episodes ≈ 20 questions, well inside the 60 s wait
        var eps = batch.map(function (x) { var m = /^s(\d+)e(\d+)$/.exec(x.key); return [Number(m[1]), Number(m[2]), x.ask]; });
        return Luna.svc('segdb', { imdbId: j.imdbId, episodes: eps }, 60000).then(function (r) {
          if (!Object.keys(r.found || {}).length) return;
          segs[j.key] = K.mergeSegs(segs[j.key], j.key, j.imdbId, r.found, Date.now()); saveSegs();
          if (shared()) return Data.store.put('segs', K.segsKey(j.key), segs[j.key]).catch(function () {});
        }, function (e) { budget = 0; if (window.Diag) Diag.log('warn', 'TheIntroDB/IntroDB lookups paused: ' + e.message); })
          .then(function () { return j.todo.length > batch.length && budget > 0 ? (j.todo = j.todo.slice(batch.length), nextSeg(i)) : nextSeg(i + 1); });
      }
      return nextSeg(0);
    }
  }

  function aniskipFor(entry) {
    var m = Meta.get(entry.titleKey), n = K.aniskipEpisode(m, entry), rec = skips[entry.titleKey];
    return n && rec && rec.malId === m.malId && rec.eps && rec.eps[n] ? rec.eps[n].r : null;
  }
  function segsFor(entry) {
    var m = Meta.get(entry.titleKey), k = K.segEpisode(entry), rec = segs[entry.titleKey];
    return k && m && rec && rec.imdbId === m.imdbId && rec.eps && rec.eps[k] ? K.segsList(rec.eps[k]) : null;
  }
  /** {intro, recap, credits} for an entry; chapters come from the file probe when it has them. */
  function forEntry(entry, chapters, durationMs) {
    return K.resolve(entry, { marks: null, chapters: chapters, aniskip: aniskipFor(entry), segs: segsFor(entry), durationMs: durationMs });
  }
  window.Skips = { load: load, prefetch: prefetch, forEntry: forEntry };
})();
