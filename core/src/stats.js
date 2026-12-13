/* "Statisticile tale" in "Pentru tine": how much a profile watched last month and since the app is on the stick.
 *
 * Two sources, because the progress records keep only the last spot of each file (no history of every viewing):
 *  1. The watch log (from TV 0.3.29 / iOS 0.3.16 on): while a video plays, the device adds up the seconds really played
 *     and the episodes finished, per month. Collection "stats/<profileId>", key "<YYYY-MM>-<deviceId>": only that device
 *     ever writes that key, so two devices never compete for a record. A record holds the whole month of that device:
 *       { v, month, device, since, applied, items: {itemId: {ms, n, tk, tn, k}}, hours: [24 × ms], days: {"DD": {ms, n}} }
 *     since: when that device started logging (its records cover everything it played from then on); run + applied: the
 *     device's current logging run (its start time) and the last batch of it written, so a batch sent again after a lost
 *     answer is not counted twice (a device whose own storage was wiped starts a new run, numbered from 1 again).
 *  2. Before a device logged anything, its progress records give an estimate: a finished file counts whole, a started
 *     one up to where it was left, at the time of its last save.
 * Times of day and days are the device's local time.
 * Known undercounts (never double counts): replaying a file after the update overwrites its progress record, so its
 * estimate from before goes away; "mark watched" on a device that already logs counts nothing; a "hide" written by
 * another device moves or removes an estimate.
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var S = isNode ? require('./store') : g.HH.store;
  var MAX_STEP_MS = 3000;   // one step of playback counted at most (a jump of the clock or a stalled player adds nothing)

  function collectionFor(profileId) {
    if (!/^[a-z0-9]{4,32}$/.test(profileId)) throw new Error('bad profileId');
    return 'stats/' + profileId;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function monthOf(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }
  function previousMonth(nowMs) { var d = new Date(nowMs); d.setDate(1); d.setMonth(d.getMonth() - 1); return monthOf(d.getTime()); }
  function isMonth(s) { return /^\d{4}-\d{2}$/.test(s || ''); }
  function num(x) { return typeof x === 'number' && isFinite(x) && x > 0 ? x : 0; }

  // ---------- the log (one per device) ----------
  /**
   * deps: { store, device, now(), since (ms the device started logging), load() → saved state or null, save(state) }
   * The state kept on the device: { seq, batches: [{id, pid, month, items, hours, days}] } — what was played and not yet
   * on the stick. add() and done() only touch memory; flush() writes (and save() keeps the rest across a restart).
   */
  function Log(deps) {
    this.d = deps;
    var st = (deps.load && deps.load()) || null;
    this.seq = st && typeof st.seq === 'number' ? st.seq : 0;
    this.batches = st && Array.isArray(st.batches) ? st.batches.filter(function (b) { return b && b.pid && isMonth(b.month) && b.items; }) : [];
    this.batches.forEach(function (b) { if (b.sending) b.tried = true; delete b.sending; if (!Array.isArray(b.hours)) b.hours = []; if (!b.days) b.days = {}; });
    this.flushing = null;
  }
  Log.prototype.now = function () { return this.d.now ? this.d.now() : Date.now(); };
  /** The open batch of a profile and month (one per profile and month until it is written). A batch that was sent once is
   *  never added to again: if the stick took it but the answer was lost, the next try is skipped as already applied, and
   *  anything added to it in between would be lost with it. */
  Log.prototype._batch = function (pid, at) {
    var month = monthOf(at), b = null;
    for (var i = 0; i < this.batches.length; i++) if (this.batches[i].pid === pid && this.batches[i].month === month && !this.batches[i].sending && !this.batches[i].tried) b = this.batches[i];
    if (!b) { b = { id: ++this.seq, pid: pid, month: month, items: {}, hours: [], days: {} }; this.batches.push(b); }
    return b;
  };
  function itemOf(b, info) {
    var it = b.items[info.itemId] || (b.items[info.itemId] = { ms: 0, n: 0 });
    if (info.titleKey) it.tk = info.titleKey;
    if (info.title) it.tn = info.title;
    if (info.kind) it.k = info.kind;
    return it;
  }
  /** ms of playback of info = {itemId, titleKey, title, kind} by profile pid, ending at time at (now if left out). */
  Log.prototype.add = function (pid, info, ms, at) {
    ms = Math.min(MAX_STEP_MS, num(ms)); if (!ms || !pid || !info || !info.itemId) return;
    at = at || this.now();
    var b = this._batch(pid, at), d = new Date(at), h = d.getHours(), day = pad2(d.getDate());
    itemOf(b, info).ms += ms;
    while (b.hours.length < 24) b.hours.push(0);
    b.hours[h] += ms;
    var dd = b.days[day] || (b.days[day] = { ms: 0, n: 0 }); dd.ms += ms;
  };
  /** The file was watched to the end (or marked by the next-episode countdown): one more episode or film. */
  Log.prototype.done = function (pid, info, at) {
    if (!pid || !info || !info.itemId) return;
    at = at || this.now();
    var b = this._batch(pid, at), day = pad2(new Date(at).getDate());
    itemOf(b, info).n++;
    var dd = b.days[day] || (b.days[day] = { ms: 0, n: 0 }); dd.n++;
    if (info.kind === 'movie') dd.f = (dd.f || 0) + 1;
  };
  Log.prototype.pending = function () { return this.batches.length; };
  Log.prototype._save = function () { if (this.d.save) this.d.save({ seq: this.seq, batches: this.batches }); };
  /** Writes every batch to the stick (read its month record, add, write). Resolves the number written; on an error the
   *  rest stays for the next time. */
  Log.prototype.flush = function () {
    var self = this;
    this._save();   // first, so what was added during a slow write is kept even if the app is closed before it ends
    if (this.flushing) return this.flushing;
    var list = this.batches.slice(), written = 0;
    this.flushing = list.reduce(function (p, b) {
      return p.then(function () {
        b.sending = true; b.tried = true; self._save();
        return self._write(b).then(function () { written++; self.batches.splice(self.batches.indexOf(b), 1); self._save(); },
          function (e) { delete b.sending; throw e; });
      });
    }, Promise.resolve()).then(function () { self.flushing = null; return written; }, function (e) { self.flushing = null; self._save(); throw e; });
    return this.flushing;
  };
  Log.prototype._write = function (b) {
    var self = this, col = collectionFor(b.pid), key = b.month + '-' + this.d.device;
    return this.d.store.get(col, key).then(function (cur) {
      if (cur && cur.run === self.d.since && num(cur.applied) >= b.id) return;   // already on the stick (the answer was lost)
      var rec = merge(cur, b, self.d.device, self.d.since);
      return self.d.store.put(col, key, rec);
    });
  };
  function merge(cur, b, device, since) {
    var rec = { v: 1, month: b.month, device: device, since: since, run: since, applied: b.id, items: {}, hours: [], days: {} }, k;
    var old = cur && cur.month === b.month ? cur : null;
    if (old && num(old.since) && old.since < since) rec.since = old.since;
    for (var h = 0; h < 24; h++) rec.hours.push(num(old && old.hours && old.hours[h]) + num(b.hours[h]));
    function addItems(src) {
      for (k in src) {
        var s = src[k] || {}, o = rec.items[k] || (rec.items[k] = { ms: 0, n: 0 });
        o.ms += num(s.ms); o.n += num(s.n);
        if (s.tk) o.tk = s.tk; if (s.tn) o.tn = s.tn; if (s.k) o.k = s.k;
      }
    }
    function addDays(src) {
      for (k in src) { if (!/^\d{2}$/.test(k)) continue; var s = src[k] || {}, o = rec.days[k] || (rec.days[k] = { ms: 0, n: 0 }); o.ms += num(s.ms); o.n += num(s.n); if (num(s.f)) o.f = num(o.f) + num(s.f); }
    }
    if (old) { addItems(old.items); addDays(old.days); }
    addItems(b.items); addDays(b.days);
    return rec;
  }

  // ---------- the numbers ----------
  /**
   * opts: { logs: {key: record} (the collection as read), progress: {itemId: record}, lib, period: "YYYY-MM" | "all",
   *         nameOf(titleKey) → display name, genresOf(titleKey) → [genre labels], kindOf(titleKey) → movie|show|anime }
   * Answers { period, totalMs, episodes, movies, titles, seasons, top: [{key, name, kind, ms, eps}], genres: [{name, pct}],
   *           hours: [24], bestHour (start of the best 2-hour window or -1), weekday (0 Sunday … 6, or -1),
   *           binge: {date: "YYYY-MM-DD", n, films (of n), ms} | null, since (ms of the first data, or 0),
 *           estimated (part of it comes from progress saved before the log), empty }
   */
  function compute(opts) {
    var period = opts.period || 'all', lib = opts.lib || { byItem: {}, titles: {} };
    var logs = opts.logs || {}, progress = opts.progress || {};
    var since = {}, recs = [];
    Object.keys(logs).forEach(function (k) {
      var r = logs[k];
      if (!r || !isMonth(r.month) || !r.device) return;
      recs.push(r);
      if (num(r.since) && (!since[r.device] || r.since < since[r.device])) since[r.device] = r.since;
    });
    function inPeriod(month) { return period === 'all' || month === period; }
    var titles = {}, hours = [], days = {}, first = 0, estimated = false, k;
    for (var h = 0; h < 24; h++) hours.push(0);
    function titleOf(tk, name, kind) {
      return titles[tk] || (titles[tk] = { key: tk, name: name || '', kind: kind || 'movie', ms: 0, eps: 0, movies: 0 });
    }
    function note(at) { if (at && (!first || at < first)) first = at; }
    function count(t, kind, n) { if (kind === 'movie') t.movies += n; else t.eps += n; }
    function dayAdd(date, ms, n, f) { var x = days[date] || (days[date] = { ms: 0, n: 0, f: 0 }); x.ms += ms; x.n += n; x.f += f || 0; }
    // 1. the log
    recs.forEach(function (r) {
      note(num(r.since) || Date.parse(r.month + '-01T00:00:00'));
      if (!inPeriod(r.month)) return;
      for (k in r.items) {
        var it = r.items[k] || {}, e = lib.byItem[k], tk = (e && e.titleKey) || it.tk; if (!tk) continue;
        var kind = (e && e.kind) || it.k || 'movie', t = titleOf(tk, it.tn, kind);
        t.ms += num(it.ms); count(t, kind, num(it.n));
      }
      for (h = 0; h < 24; h++) hours[h] += num(r.hours && r.hours[h]);
      for (k in r.days) if (/^\d{2}$/.test(k)) { var x = r.days[k] || {}; dayAdd(r.month + '-' + k, num(x.ms), num(x.n), num(x.f)); }
    });
    // 2. progress saved before the device that saved it kept a log
    Object.keys(progress).forEach(function (id) {
      var r = progress[id], e = lib.byItem[id], p = r && S.parseHlc(r.hlc);
      if (!r || !e || !p || (since[p.device] && p.wall >= since[p.device])) return;
      var ms = r.watched ? num(r.durationMs) : Math.min(num(r.positionMs), num(r.durationMs) || Infinity);
      if (!ms && !r.watched) return;
      note(p.wall);
      if (!inPeriod(monthOf(p.wall))) return;
      var t = titleOf(e.titleKey, '', e.kind), d = new Date(p.wall), n = r.watched ? 1 : 0;
      t.ms += ms; count(t, e.kind, n); estimated = true;
      // the whole viewing is put at the hour it ended (the only time known)
      hours[d.getHours()] += ms;
      dayAdd(monthOf(p.wall) + '-' + pad2(d.getDate()), ms, n, e.kind === 'movie' ? n : 0);
    });
    // names, kinds and genres
    var list = Object.keys(titles).map(function (tk) { return titles[tk]; }).filter(function (t) { return t.ms > 0 || t.eps || t.movies; });
    list.forEach(function (t) {
      var lt = lib.titles[t.key];
      t.name = (opts.nameOf && opts.nameOf(t.key)) || (lt && lt.title) || t.name || t.key.split(':')[1] || t.key;
      t.kind = (opts.kindOf && lt && opts.kindOf(t.key)) || (lt && lt.kind) || t.kind;
    });
    var totalMs = 0, episodes = 0, movies = 0, gen = {}, genTotal = 0;
    list.forEach(function (t) {
      totalMs += t.ms; episodes += t.eps; movies += t.movies;
      var gs = (opts.genresOf && opts.genresOf(t.key)) || [];
      gs.forEach(function (name) { gen[name] = (gen[name] || 0) + t.ms; genTotal += t.ms; });
    });
    list.sort(function (a, b) { return b.ms - a.ms || (b.eps + b.movies) - (a.eps + a.movies) || (a.name < b.name ? -1 : 1); });
    var genres = Object.keys(gen).map(function (name) { return { name: name, ms: gen[name] }; }).sort(function (a, b) { return b.ms - a.ms || (a.name < b.name ? -1 : 1); })
      .slice(0, 4).map(function (x) { return { name: x.name, pct: genTotal ? Math.round(100 * x.ms / genTotal) : 0 }; });
    var best = -1, bestMs = 0;
    for (h = 0; h < 24; h++) { var w = hours[h] + hours[(h + 1) % 24]; if (w > bestMs || (w && w === bestMs && hours[h] > hours[best])) { bestMs = w; best = h; } }   // a tie: the window that starts at the busier hour
    var wd = [0, 0, 0, 0, 0, 0, 0], binge = null;
    Object.keys(days).sort().forEach(function (date) {
      var x = days[date], dt = new Date(date + 'T12:00:00');
      wd[dt.getDay()] += x.ms;
      if (x.n && (!binge || x.n > binge.n || (x.n === binge.n && x.ms > binge.ms))) binge = { date: date, n: x.n, films: x.f, ms: x.ms };
    });
    var weekday = -1, wMax = 0; wd.forEach(function (v, i) { if (v > wMax) { wMax = v; weekday = i; } });
    return { period: period, totalMs: Math.round(totalMs), episodes: episodes, movies: movies, titles: list.length,
      seasons: seasonsDone(progress, lib, period),
      top: list.slice(0, 5).map(function (t) { return { key: t.key, name: t.name, kind: t.kind, ms: Math.round(t.ms), eps: t.eps, movies: t.movies }; }),
      genres: genres, hours: hours.map(Math.round), bestHour: best, weekday: weekday, binge: binge, since: first, estimated: estimated && !!list.length, empty: !list.length };
  }
  /** Seasons whose every episode on the stick is watched, finished (last one watched) in the period. */
  function seasonsDone(progress, lib, period) {
    var n = 0;
    Object.keys(lib.titles || {}).forEach(function (tk) {
      var t = lib.titles[tk]; if (!t || t.kind === 'movie') return;
      var bySeason = {};
      t.entries.forEach(function (e) { var s = (e.parsed && e.parsed.season) || 1; (bySeason[s] = bySeason[s] || []).push(e); });
      Object.keys(bySeason).forEach(function (s) {
        var last = 0, all = bySeason[s].every(function (e) {
          var r = progress[e.itemId], p = r && r.watched && S.parseHlc(r.hlc);
          if (p && p.wall > last) last = p.wall;
          return !!p;
        });
        if (all && bySeason[s].length > 1 && last && (period === 'all' || monthOf(last) === period)) n++;
      });
    });
    return n;
  }

  // ---------- text ----------
  /** "23 h 40 min" / "45 min" / "0 min" */
  function duration(ms) {
    var m = Math.round(num(ms) / 60000), h = Math.floor(m / 60);
    return h ? h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min';
  }
  /** "21:00–23:00" */
  function hourRange(h) { return h < 0 ? '' : pad2(h) + ':00–' + pad2((h + 2) % 24) + ':00'; }

  var api = { collectionFor: collectionFor, monthOf: monthOf, previousMonth: previousMonth, Log: Log, merge: merge, compute: compute,
    seasonsDone: seasonsDone, duration: duration, hourRange: hourRange, MAX_STEP_MS: MAX_STEP_MS };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.stats = api; }
})(this);
