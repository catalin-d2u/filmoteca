/* Intro and end-credits times on the TV (rules in core/skips.js). Marks made on any device and AniSkip answers are
 * shared through the stick (collections "marks" and "skips"); AniSkip is asked in the background, per title, for every
 * episode in the library, never when an episode starts playing. */
(function () {
  'use strict';
  var HH = window.HH, K = HH.skips;
  var marks = Data.lsGet('hh.marks', {}), skips = Data.lsGet('hh.skips', {}), loaded = false, busy = false;
  var PER_PASS = 120;   // AniSkip questions per app start at most; the rest follow on the next start

  function shared() { return !!(Data.settings.share && Data.settings.share.host); }
  function clean(r) { var o = {}; for (var k in r) if (['hlc', 'crc', 'device', 'key', 'schema'].indexOf(k) < 0) o[k] = r[k]; return o; }
  function save() { Data.lsSet('hh.marks', marks); Data.lsSet('hh.skips', skips); }
  function load() {
    if (loaded || !shared()) return Promise.resolve();
    return Promise.all([Data.store.getAll('marks'), Data.store.getAll('skips')]).then(function (r) {
      loaded = true;
      Object.keys(r[0]).forEach(function (k) { marks[k] = clean(r[0][k]); });
      Object.keys(r[1]).forEach(function (k) { var x = r[1][k]; if (x && x.titleKey) skips[x.titleKey] = clean(x); });
      save();
    }, function (e) { if (window.Diag) Diag.log('warn', 'intro marks not readable from the stick: ' + e.message); });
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
      return nextJob(0);
    }).then(function () { busy = false; }, function () { busy = false; });
  }

  function marksFor(entry) { return marks[K.marksKey(entry.titleKey, K.seasonOf(entry))] || null; }
  function aniskipFor(entry) {
    var m = Meta.get(entry.titleKey), n = K.aniskipEpisode(m, entry), rec = skips[entry.titleKey];
    return n && rec && rec.malId === m.malId && rec.eps && rec.eps[n] ? rec.eps[n].r : null;
  }
  /** {intro, credits} for an entry; chapters come from the file probe when it has them. */
  function forEntry(entry, chapters, durationMs) {
    return K.resolve(entry, { marks: marksFor(entry), chapters: chapters, aniskip: aniskipFor(entry), durationMs: durationMs });
  }
  /** what: "intro" ([start, end] ms), "credits" (start ms) or "clear". Saved on this TV at once, then on the stick. */
  function mark(entry, what, value, durationMs) {
    var key = K.marksKey(entry.titleKey, K.seasonOf(entry));
    marks[key] = K.applyMark(marks[key], entry, what, value, durationMs); save();
    if (!shared()) return Promise.resolve();
    return Data.store.put('marks', key, marks[key]).then(function () {}, function (e) { if (window.Diag) Diag.log('warn', 'intro mark not saved on the stick: ' + e.message); });
  }

  window.Skips = { load: load, prefetch: prefetch, forEntry: forEntry, mark: mark, marksFor: marksFor };
})();
