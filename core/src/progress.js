/* Resume positions per (profile, item), with save cadence and conflict rules.
 *
 * Record body: { profileId, itemId, positionMs, durationMs, event, watched, sessionId, basis, at, late }
 *   at: when the save was made, on the device's version clock (Hlc.peek: its own clock, but never before a version it has
 *   seen, so the same scale as version names, whatever the clocks of the other devices say). A save queued while the stick
 *   did not answer and delivered when the app opens again gets a new version name, but it was played earlier (playedAt),
 *   so it does not jump ahead of the episodes played since in Continue watching (user, 2026-12-10).
 *   late: only on a leftover queued by a version without "at": how long it waited (ms, on that device's clock).
 *   event: tick | pause | stop | seek | complete | startOver | markWatched | markUnwatched | background | hide
 *   hidden: true after "hide" ("Scoate din Continuă vizionarea"): left out of Continue watching, spot kept; the next
 *   save of any other kind (playing it again) brings it back.
 *
 * Conflict rules (never "largest position wins"):
 *  1. Ordering is by HLC. A writer always advances past the newest record it has seen, so a
 *     deliberate rewind or Start Over written after a later position still wins.
 *  2. A session remembers the newest version it has observed (session.observed).
 *     Suppose the share holds a newer record from ANOTHER session that this session never observed.
 *     Then this session's pending write is allowed only while the session is LIVE: it saved
 *     successfully within LIVE_WINDOW_MS, and the record itself was created within that window.
 *     So an old tablet that wakes up or reconnects with stale or queued saves is refused, and the TV's
 *     newer session is preserved. Two devices that really are playing at the same time are a live
 *     conflict, and the last active writer wins.
 *  3. Refresh on foreground and before playback. If a foreign newer record is found, the session
 *     adopts it and drops its pending saves.
 *  4. Pending saves are kept in a local queue (persisted by the client). They are retried with
 *     backoff and are idempotent, because every attempt reuses the same body and the version name comes
 *     from the HLC at write time. The UI shows "waiting to sync" while the queue is non-empty.
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var S = isNode ? require('./store') : g.HH.store;

  var TICK_MS = 10000, LIVE_WINDOW_MS = 30000, MIN_RESUME_MS = 5000, END_GUARD_MS = 30000, LATE_MS = 5000;

  function collectionFor(profileId) {
    if (!/^[a-z0-9]{4,32}$/.test(profileId)) throw new Error('bad profileId');
    return 'progress/' + profileId;
  }
  /** Counted as watched only in the last 30 s (or last 5% of a short clip). Stopping earlier, even during the end
   *  credits, keeps the spot; the next-episode countdown, "Redă acum" and the real end of the file mark it watched. */
  function isWatched(positionMs, durationMs) {
    if (!durationMs) return false;
    return durationMs - positionMs <= Math.min(END_GUARD_MS, durationMs * 0.05);
  }
  /** Where to start playback for a stored record. */
  function resumePointMs(rec) {
    if (!rec || rec.watched) return 0;
    if (rec.positionMs < MIN_RESUME_MS) return 0;
    return rec.positionMs;
  }

  function randId(n) { var s = '', a = 'abcdefghijklmnopqrstuvwxyz0123456789'; for (var i = 0; i < n; i++) s += a.charAt(Math.floor(Math.random() * a.length)); return s; }

  /**
   * Session for one viewing of one item by one profile on one device.
   * deps: { store: Store, now(): ms, persistQueue(list), onState(state) }
   */
  function ProgressSession(deps, profileId, itemId, durationMs) {
    this.d = deps; this.profileId = profileId; this.itemId = itemId; this.durationMs = durationMs || 0;
    this.sessionId = deps.sessionId || randId(10);
    this.collection = collectionFor(profileId);
    this.observed = '';          // newest HLC this session has seen for this key
    this.lastAckAt = 0;          // local time of the last successful save (or of start)
    this.lastTickSaveAt = 0;
    this.pending = [];           // [{body, createdAt}]
    this.flushing = null;
    this.superseded = null;      // the record that beat us, if any
    this.attempt = 0;
    this.startedAt = this.now(); // local time this viewing began
  }
  ProgressSession.prototype.now = function () { return this.d.now ? this.d.now() : Date.now(); };
  /** Now on the version clock (see "at"); the device clock when the store has none. */
  ProgressSession.prototype._clock = function () { var h = this.d.store && this.d.store.hlc; return Math.round(h && h.peek ? h.peek() : this.now()); };

  /** Read the newest record and return {record, resumeMs}. Call before playback. */
  ProgressSession.prototype.start = function () {
    var self = this;
    return this.d.store.get(this.collection, this.itemId).then(function (rec) {
      self.observed = rec ? rec.hlc : '';
      self.lastAckAt = self.now();
      self.superseded = null;
      if (rec && rec.durationMs && !self.durationMs) self.durationMs = rec.durationMs;
      return { record: rec, resumeMs: resumePointMs(rec) };
    });
  };

  /** Call when the app returns to foreground. Resolves {changed, record}. If changed, the
   * player should seek to record.positionMs (or stop) because another device moved on. */
  ProgressSession.prototype.refresh = function () {
    var self = this;
    return this.d.store.get(this.collection, this.itemId).then(function (rec) {
      if (rec && S.compareHlc(rec.hlc, self.observed) > 0 && rec.sessionId !== self.sessionId) {
        self.observed = rec.hlc; self.pending = []; self._persist(); self.lastAckAt = self.now();
        self._emit();
        return { changed: true, record: rec, resumeMs: resumePointMs(rec) };
      }
      return { changed: false, record: rec };
    });
  };

  ProgressSession.prototype._body = function (event, positionMs) {
    var watched = event === 'markWatched' ? true : event === 'markUnwatched' || event === 'startOver' ? false
      : event === 'complete' ? true : isWatched(positionMs, this.durationMs);
    var body = { profileId: this.profileId, itemId: this.itemId, positionMs: Math.max(0, Math.round(positionMs)),
      durationMs: Math.round(this.durationMs || 0), event: event, watched: watched,
      sessionId: this.sessionId, basis: this.observed, at: this._clock() };
    if (event === 'hide') body.hidden = true;
    return body;
  };

  /** Player events. tick() is cheap: it saves only every TICK_MS of wall time. */
  ProgressSession.prototype.tick = function (positionMs) {
    var t = this.now();
    if (t - this.lastTickSaveAt < TICK_MS) return Promise.resolve(false);
    this.lastTickSaveAt = t;
    return this.save('tick', positionMs);
  };
  ProgressSession.prototype.save = function (event, positionMs) {
    if (this.superseded) return Promise.resolve(false);
    if (event !== 'tick') this.lastTickSaveAt = this.now();
    // Keep only the newest pending body: older pending positions are obsolete.
    this.pending = [{ body: this._body(event, positionMs), createdAt: this.now() }];
    this._persist(); this._emit();
    return this.flush();
  };
  ProgressSession.prototype.pause = function (p) { return this.save('pause', p); };
  ProgressSession.prototype.stop = function (p) { return this.save('stop', p); };
  ProgressSession.prototype.seeked = function (p) { return this.save('seek', p); };
  ProgressSession.prototype.complete = function () { return this.save('complete', this.durationMs); };
  ProgressSession.prototype.startOver = function () { return this.save('startOver', 0); };
  ProgressSession.prototype.background = function (p) { return this.save('background', p); };

  ProgressSession.prototype._guard = function (createdAt) {
    var self = this;
    return function (current) {
      if (!current) return true;
      if (current.sessionId === self.sessionId) return true;
      if (S.compareHlc(current.hlc, self.observed) <= 0) return true;   // we already saw it
      // Written by this same device before this viewing began, e.g. when the share did not answer at the start and the
      // record could not be read: same clock, so the order is certain, and nothing another device did is overwritten.
      var cur = S.parseHlc(current.hlc), me = self.d.store.hlc && self.d.store.hlc.device;
      if (cur && me && cur.device === me && cur.wall < self.startedAt) return true;
      var t = self.now();
      var live = (t - self.lastAckAt) <= LIVE_WINDOW_MS && (t - createdAt) <= LIVE_WINDOW_MS;
      if (live) return true;   // concurrent live playback: last active writer wins
      return 'superseded';
    };
  };

  /** Write pending saves. Resolves true if written, false if nothing to do or superseded. Rejects on I/O error (still pending). */
  ProgressSession.prototype.flush = function () {
    var self = this;
    if (this.flushing) return this.flushing.then(function () { return self.pending.length ? self.flush() : true; });
    if (!this.pending.length) return Promise.resolve(false);
    var item = this.pending[0], body = item.body, late = this.now() - (item.createdAt || 0);
    if (!validMs(body.at) && item.createdAt > 0 && late > LATE_MS) { body = {}; for (var k in item.body) body[k] = item.body[k]; body.late = Math.round(late); }   // queued by an older version
    this.flushing = this.d.store.put(this.collection, this.itemId, body, { guard: this._guard(item.createdAt) })
      .then(function (res) {
        self.flushing = null; self.attempt = 0;
        if (self.pending[0] === item) self.pending.shift();
        if (res.written) { self.observed = res.record.hlc; self.lastAckAt = self.now(); }
        else { self.superseded = res.current; self.observed = res.current.hlc; self.pending = []; }
        self._persist(); self._emit();
        if (self.pending.length) return self.flush();
        return res.written;
      }, function (err) {
        self.flushing = null; self.attempt++; self._emit(err);
        throw err;
      });
    return this.flushing;
  };
  /** Suggested retry delay after a failed flush. */
  ProgressSession.prototype.retryDelayMs = function () { return Math.min(60000, 1000 * Math.pow(2, Math.min(6, this.attempt))); };

  ProgressSession.prototype.state = function () {
    return { waitingToSync: this.pending.length > 0, superseded: this.superseded, attempt: this.attempt, observed: this.observed };
  };
  ProgressSession.prototype._persist = function () { if (this.d.persistQueue) this.d.persistQueue(this.pending.map(function (p) { return p; })); };
  ProgressSession.prototype._emit = function (err) { if (this.d.onState) { var s = this.state(); s.error = err ? String(err.message || err) : null; this.d.onState(s); } };

  /** Restore a session's queue after an abrupt exit. The restored saves are not live, so they lose
   * to any foreign newer record by rule 2. */
  ProgressSession.prototype.restoreQueue = function (list, observed) {
    this.pending = (list || []).slice(-1); this.observed = observed || (this.pending[0] && this.pending[0].body.basis) || '';
    this.lastAckAt = 0; this.startedAt = (this.pending[0] && this.pending[0].createdAt) || 0;   // the leftover is as new as when it was made
  };

  /** The "Continuă vizionarea" row, newest played first (playedAt). Without groupOf: every open item (resumable, not watched, not hidden).
   * With groupOf(itemId) → the title it belongs to, a series has one card, decided by the episode played last (like the
   * streaming apps): still open → that episode; finished → the next one not watched yet, from nextOf(itemId) → next item id (from where it
   * was left if it was started before, else from the start; marked upNext); hidden → nothing (its older episodes stay out
   * too). An episode only just opened (under MIN_RESUME_MS) decides nothing, so the one before it still counts. Items
   * groupOf knows nothing about (no longer on the stick) are left out. */
  function validMs(x) { return typeof x === 'number' && isFinite(x) && x > 0; }
  /** When a record was played (ms, on the scale of version names): its "at" when earlier than its version name (a save
   *  delivered late); else its version name less "late" (a leftover of an older version); else its version name. */
  function playedAt(r) {
    var p = r && S.parseHlc(r.hlc); if (!p) return 0;
    if (validMs(r.at)) return Math.min(p.wall, Math.floor(r.at));
    if (validMs(r.late)) return Math.max(0, p.wall - Math.floor(r.late));
    return p.wall;
  }
  /** Newest played first; the same moment: by version name. */
  function byPlayed(a, b) { return (playedAt(b) - playedAt(a)) || -S.compareHlc(a.hlc, b.hlc); }

  function continueWatching(recordsByItem, limit, groupOf, nextOf) {
    var all = Object.keys(recordsByItem).map(function (k) { return recordsByItem[k]; }).filter(function (r) { return r && r.itemId; })
      .sort(byPlayed);
    function open(r) { return !r.watched && r.positionMs >= MIN_RESUME_MS; }
    if (!groupOf) return all.filter(function (r) { return open(r) && !r.hidden; }).slice(0, limit || 30);
    var seen = {}, out = [];
    all.forEach(function (r) {
      var g = groupOf(r.itemId);
      if (g == null || Object.prototype.hasOwnProperty.call(seen, g)) return;
      if (!r.hidden && !r.watched && !open(r)) return;   // only just opened: the episode before it still decides
      seen[g] = true;
      if (r.hidden) return;
      if (!r.watched) { out.push(r); return; }
      var n = nextOf ? nextOf(r.itemId) : null, nr = n ? recordsByItem[n] : null, steps = 0;
      while (n && nr && nr.watched && !nr.hidden && steps++ < 1000) { n = nextOf(n); nr = n ? recordsByItem[n] : null; }   // watched again: past the ones seen already
      if (!n || (nr && (nr.watched || nr.hidden))) return;   // the last episode on the stick, or the next one taken out
      var card = { itemId: n, positionMs: nr ? nr.positionMs || 0 : 0, durationMs: nr ? nr.durationMs || 0 : 0, watched: false, hlc: r.hlc, upNext: true };
      if (validMs(r.at)) card.at = r.at;   // played when the finished one was (for a caller that sorts the cards again)
      if (validMs(r.late)) card.late = r.late;
      out.push(card);
    });
    return out.slice(0, limit || 30);
  }

  var api = { ProgressSession: ProgressSession, collectionFor: collectionFor, isWatched: isWatched, resumePointMs: resumePointMs,
    continueWatching: continueWatching, playedAt: playedAt, byPlayed: byPlayed, TICK_MS: TICK_MS, LIVE_WINDOW_MS: LIVE_WINDOW_MS, randId: randId };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.progress = api; }
})(this);
