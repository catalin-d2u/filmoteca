/* "Statisticile tale" on the TV: the watch log while a video plays, and the numbers for "Pentru tine" (rules in
 * core/src/stats.js). The player reports what it played (played/done); nothing is written while the picture moves except
 * one save every few minutes, and the rest when it pauses, stops or closes. */
(function () {
  'use strict';
  var HH = window.HH, St = HH.stats, S = Data.settings;
  var FLUSH_EVERY_MS = 5 * 60000, lastFlush = Date.now(), lastPos = null, mem = {}, log0 = null;
  /** The log, made the first time it is needed (the iPhone tells its device id after this file has run). */
  function L() {
    if (log0) return log0;
    if (!S.deviceId) return null;
    if (!S.statsSince) { S.statsSince = Date.now(); Data.saveSettings(); }   // from now on everything this device plays is in its log
    log0 = new St.Log({ store: Data.store, device: S.deviceId, since: S.statsSince,
      load: function () { return Data.lsGet('hh.statslog', null); }, save: function (st) { Data.lsSet('hh.statslog', st); } });
    return log0;
  }
  if (S.deviceId) L();

  function infoOf(e) {
    var t = e && e.titleKey && Data.lib().titles[e.titleKey];
    return { itemId: e.itemId, titleKey: e.titleKey, title: t ? t.title : '', kind: e.kind };
  }
  function hasShare() { return !!(S.share && S.share.host); }
  function flush() {
    lastFlush = Date.now();
    var log = L();
    if (!log || !hasShare() || !log.pending()) return Promise.resolve(0);
    return log.flush().catch(function (e) { if (window.Diag) Diag.log('warn', 'stats: not saved yet (' + e.message + ')'); return 0; });
  }
  /** The playing picture is at posSec (from the player's time updates): the step since the last one counts. */
  function played(pid, e, posSec) {
    if (lastPos && lastPos.id === e.itemId && lastPos.pid === pid) {
      var ms = (posSec - lastPos.pos) * 1000;
      if (ms > 0 && ms <= St.MAX_STEP_MS && L()) L().add(pid, infoOf(e), ms);
    }
    lastPos = { pid: pid, id: e.itemId, pos: posSec };
    if (Date.now() - lastFlush > FLUSH_EVERY_MS) flush();
  }
  /** Paused, sought, or the video changed: the next update starts a new step. */
  function gap() { lastPos = null; }
  function done(pid, e) { if (L()) L().done(pid, infoOf(e)); }
  /** The iPhone's player sends what it played every few seconds (ms ending now) and the end of a file, by item id. */
  function playedMs(pid, itemId, ms) {
    var e = Data.lib().byItem[itemId], log = L(), now = Date.now(); if (!e || !log) return false;
    ms = Math.max(0, Math.min(+ms || 0, 10 * 60000));
    for (var left = ms; left > 0; left -= St.MAX_STEP_MS) log.add(pid, infoOf(e), Math.min(left, St.MAX_STEP_MS), now - left + Math.min(left, St.MAX_STEP_MS));
    if (Date.now() - lastFlush > FLUSH_EVERY_MS) flush();
    return true;
  }
  function doneId(pid, itemId) { var e = Data.lib().byItem[itemId]; if (!e || !L()) return false; L().done(pid, infoOf(e)); return true; }

  /** Genres of a stick title in the TV's language (from its artwork lookup), e.g. ["Acțiune", "Comedie"]. */
  function genresOf(key) {
    var m = Meta.get(key); if (!m || !m.genres || !m.genres.length) return [];
    var out = [];
    HH.recs.genreKeys(null, m.genres).forEach(function (k) { var l = HH.recs.genreLabel(k, window.LANG); if (l && out.indexOf(l) < 0) out.push(l); });
    return out;
  }
  function nameOf(key) { var m = Meta.get(key); return (m && m.name) || ''; }
  function kindOf(key) { var t = Data.lib().titles[key]; return t ? (t.kind === 'show' && Meta.get(key) && Meta.get(key).isAnime ? 'anime' : t.kind) : ''; }
  function work(logs, progress) {
    var month = St.previousMonth(Date.now()), base = { logs: logs, progress: progress, lib: Data.lib(), genresOf: genresOf, nameOf: nameOf, kindOf: kindOf };
    function at(p) { var o = {}; for (var k in base) o[k] = base[k]; o.period = p; return St.compute(o); }
    return { month: month, last: at(month), all: at('all') };
  }
  function known(pid) { return mem[pid] || Data.lsGet('hh.stats.' + pid, {}); }
  /** The numbers from what was read last time, or null when nothing is known yet. */
  function cached(pid, progress) {
    try { St.collectionFor(pid); } catch (e) { return null; }
    var k = known(pid);
    return Object.keys(k).length || Object.keys(progress || {}).length ? work(k, progress) : null;
  }
  /** Reads the profile's log on the stick again (what this device played and did not write yet is written first, so the
   *  numbers include it). Resolves {res, changed}; without the stick, what is known. */
  function fresh(pid, progress) {
    var col; try { col = St.collectionFor(pid); } catch (e) { return Promise.resolve({ res: null, changed: false }); }
    var old = known(pid);
    if (!hasShare()) return Promise.resolve({ res: cached(pid, progress), changed: false });
    return flush().then(function () { return Data.store.getAll(col, { known: old }); }).then(function (all) {
      mem[pid] = all;
      var same = Object.keys(all).length === Object.keys(old).length && Object.keys(all).every(function (k) { return old[k] && old[k].hlc === all[k].hlc; });
      if (!same) Data.lsSet('hh.stats.' + pid, all);
      return { res: Object.keys(all).length || Object.keys(progress || {}).length ? work(all, progress) : null, changed: !same };
    }, function () { return { res: cached(pid, progress), changed: false }; });   // the stick did not answer: the numbers from last time
  }
  /** The numbers at once from what was read last time (null the first time), then read again: then(result) when it changed. */
  function forProfile(pid, progress, then) {
    var now = cached(pid, progress);
    fresh(pid, progress).then(function (f) { if (then && f.res && (f.changed || !now)) then(f.res); });
    return now;
  }
  var MONTHS = { ro: ['Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie', 'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] };
  /** "Noiembrie" for "2026-11" (with the year when it is not this year's month or last December). */
  function monthName(ym, withYear) {
    var p = ym.split('-'), name = MONTHS[window.LANG === 'en' ? 'en' : 'ro'][+p[1] - 1];
    return withYear ? name + ' ' + p[0] : name;
  }
  function dayText(date) {   // "29 noiembrie"
    var p = date.split('-'), name = MONTHS[window.LANG === 'en' ? 'en' : 'ro'][+p[1] - 1];
    return window.LANG === 'en' ? name + ' ' + (+p[2]) : (+p[2]) + ' ' + name.toLowerCase();
  }

  /** "4 episoade", "2 filme" or "2 episoade + 1 film" for the busiest day (T = the strings of the language). */
  function bingeText(b, T) {
    function c(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    var f = b.films || 0, ep = b.n - f;
    return !f ? c(ep, T.statsEp1, T.statsEps) : !ep ? c(f, T.statsMovie1, T.statsMovies) : c(ep, T.statsEp1, T.statsEps) + ' + ' + c(f, T.statsMovie1, T.statsMovies);
  }

  window.Stats = { bingeText: bingeText, played: played, gap: gap, done: done, flush: flush, forProfile: forProfile, cached: cached, fresh: fresh, monthName: monthName, dayText: dayText,
    playedMs: playedMs, doneId: doneId, pending: function () { return L() ? L().pending() : 0; } };
})();
