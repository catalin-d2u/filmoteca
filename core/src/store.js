/* Versioned, append-only record store on a plain file share (SMB, FTP or local disk).
 *
 * Layout:  <root>/v1/<collection>/<key>~<hlc>.json   (one small file per save)
 *
 * - Every save creates a NEW uniquely named file. Nothing is overwritten, so no
 *   rename/replace atomicity is needed, and two devices can never clobber each other's bytes.
 * - Each file carries a checksum. A file cut short by an interrupted write fails the check and is
 *   ignored, and readers fall back to the newest valid version ("retain the last valid record").
 * - Order is by Hybrid Logical Clock (HLC): wall ms + counter + deviceId. A writer always
 *   advances its clock past every record it has read, so causal order survives clock skew.
 * - Old versions are compacted. The newest KEEP versions per key are retained.
 *
 * Adapter interface (all methods return Promises):
 *   list(dir) -> [{name}] or [] when dir is missing
 *   read(path) -> string (UTF-8)
 *   writeNew(path, text)  (create; should fail if it exists)
 *   remove(path)
 *   mkdirp(dir)
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var sha = isNode ? require('./sha256') : g.HH.sha256;
  var KEEP = 4;

  // ---------- HLC ----------
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  function formatHlc(wall, counter, device) { return pad(wall, 15) + '-' + pad(counter, 4) + '-' + device; }
  function parseHlc(s) {
    var m = /^(\d{15})-(\d{4})-([a-z0-9]{1,16})$/.exec(s || '');
    return m ? { wall: parseInt(m[1], 10), counter: parseInt(m[2], 10), device: m[3] } : null;
  }
  function compareHlc(a, b) { if (a === b) return 0; if (!a) return -1; if (!b) return 1; return a < b ? -1 : 1; } // fixed width => lexical
  function Hlc(deviceId, now) {
    if (!/^[a-z0-9]{1,16}$/.test(deviceId)) throw new Error('deviceId must be [a-z0-9]{1,16}');
    this.device = deviceId; this.now = now || function () { return Date.now(); }; this.wall = 0; this.counter = 0;
  }
  Hlc.prototype.tick = function () {
    var t = this.now();
    if (t > this.wall) { this.wall = t; this.counter = 0; } else { this.counter++; }
    if (this.counter > 9999) { this.wall++; this.counter = 0; }
    return formatHlc(this.wall, this.counter, this.device);
  };
  /** The clock's time now, on its own scale (never before anything it has seen), without advancing it. */
  Hlc.prototype.peek = function () { return Math.max(this.now(), this.wall); };
  Hlc.prototype.observe = function (hlcStr) {
    var p = parseHlc(hlcStr); if (!p) return;
    if (p.wall > this.wall || (p.wall === this.wall && p.counter >= this.counter)) { this.wall = p.wall; this.counter = p.counter; }
  };

  // ---------- record codec ----------
  /** The text the checksum covers. It leaves out what JSON leaves out (a field set to undefined, a function), so a record
   *  written with such a field still reads back as valid: the file holds the JSON text, without that field. */
  function canonical(obj) {
    if (obj === null || typeof obj !== 'object') { var s = JSON.stringify(obj); return s === undefined ? 'null' : s; }
    if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
    return '{' + Object.keys(obj).filter(function (k) { return obj[k] !== undefined && typeof obj[k] !== 'function'; }).sort()
      .map(function (k) { return JSON.stringify(k) + ':' + canonical(obj[k]); }).join(',') + '}';
  }
  function encode(rec) {
    var body = {}; for (var k in rec) if (k !== 'crc') body[k] = rec[k];
    body.crc = sha.sha256Hex(canonical(body)).slice(0, 16);
    return JSON.stringify(body) + '\n';
  }
  function decode(text) {
    var obj; try { obj = JSON.parse(text); } catch (e) { return null; }
    if (!obj || typeof obj !== 'object' || typeof obj.crc !== 'string') return null;
    var body = {}; for (var k in obj) if (k !== 'crc') body[k] = obj[k];
    return sha.sha256Hex(canonical(body)).slice(0, 16) === obj.crc ? obj : null;
  }

  var KEY_RE = /^[A-Za-z0-9_.-]{1,80}$/;
  function fileName(key, hlc) { return key + '~' + hlc + '.json'; }
  function parseFileName(name) {
    var m = /^([A-Za-z0-9_.-]{1,80})~(\d{15}-\d{4}-[a-z0-9]{1,16})\.json$/.exec(name);
    return m ? { key: m[1], hlc: m[2] } : null;
  }

  function Store(adapter, root, hlc, opts) {
    this.a = adapter; this.root = String(root).replace(/\/+$/, ''); this.hlc = hlc; this.opts = opts || {};
  }
  Store.prototype.dir = function (collection) {
    if (!/^[A-Za-z0-9_.\/-]{1,120}$/.test(collection) || collection.indexOf('..') >= 0) throw new Error('bad collection');
    return this.root + '/v1/' + collection;
  };
  /** Versions present, grouped by key, newest first (from filenames only; nothing is read). */
  Store.prototype.index = function (collection) {
    return this.a.list(this.dir(collection)).then(function (entries) {
      var byKey = {};
      (entries || []).forEach(function (e) {
        var p = parseFileName(e.name); if (!p) return;
        (byKey[p.key] = byKey[p.key] || []).push(p.hlc);
      });
      for (var k in byKey) byKey[k].sort(function (x, y) { return -compareHlc(x, y); });
      return byKey;
    });
  };
  /** Newest valid record for a key, given its version list (newest first). */
  Store.prototype._newestValid = function (collection, key, versions) {
    var self = this, dir = this.dir(collection), i = 0, skipped = [];
    function next() {
      if (i >= versions.length) return Promise.resolve({ record: null, skipped: skipped });
      var v = versions[i++];
      return self.a.read(dir + '/' + fileName(key, v)).then(function (txt) {
        var rec = decode(txt);
        if (rec && rec.hlc === v && rec.key === key) { self.hlc.observe(v); return { record: rec, skipped: skipped }; }
        skipped.push(v); return next();
      }, function (e) {
        // a version removed meanwhile (compaction on another device) is passed over; a read that failed is NOT a damaged
        // record: answering with an older version would let the next save sort before the newest one, so the call fails
        if (gone(e)) { skipped.push(v); return next(); }
        throw e;
      });
    }
    return next();
  };
  function gone(e) { return /NOT_FOUND|ENOENT|no such file|not exist|\b550\b/i.test(String(e && ((e.code || '') + ' ' + (e.message || e)))); }
  Store.prototype.get = function (collection, key) {
    var self = this;
    return this.index(collection).then(function (idx) {
      return self._newestValid(collection, key, idx[key] || []).then(function (r) { return r.record; });
    });
  };
  /** Newest valid record for every key in a collection.
   * opts.known: records already read ({key: record}); a key whose newest version is still that record is not read again
   * (a version never changes once written), so a refresh costs one listing plus the records that really changed.
   * Reads run a few at a time: hundreds at once made a slow router miss the per-call time limit. */
  Store.prototype.getAll = function (collection, opts) {
    var self = this, known = (opts && opts.known) || {}, limit = (opts && opts.parallel) || 6;
    return this.index(collection).then(function (idx) {
      var keys = Object.keys(idx), out = {}, i = 0;
      function worker() {
        if (i >= keys.length) return Promise.resolve();
        var k = keys[i++], have = known[k];
        if (have && have.hlc === idx[k][0] && have.key === k) { out[k] = have; self.hlc.observe(have.hlc); return worker(); }
        return self._newestValid(collection, k, idx[k]).then(function (r) { if (r.record) out[k] = r.record; return worker(); });
      }
      var ws = []; for (var w = 0; w < Math.min(limit, keys.length || 1); w++) ws.push(worker());
      return Promise.all(ws).then(function () { return out; });
    });
  };
  /**
   * Append a new version.
   * opts.guard(current) -> true to write, or a string reason to refuse (the record is superseded).
   * Resolves {written:true, record} or {written:false, reason, current}.
   */
  Store.prototype.put = function (collection, key, body, opts) {
    if (!KEY_RE.test(key)) return Promise.reject(new Error('bad key'));
    var self = this, dir = this.dir(collection); opts = opts || {};
    return this.get(collection, key).then(function (current) {
      if (opts.guard) {
        var verdict = opts.guard(current);
        if (verdict !== true) return { written: false, reason: verdict, current: current };
      }
      var hlc = self.hlc.tick();               // tick AFTER observing current, so the new version sorts last
      var rec = {}; for (var k in body) rec[k] = body[k];
      rec.schema = 1; rec.key = key; rec.hlc = hlc; rec.device = self.hlc.device;
      if (current) rec.prev = current.hlc;
      var text = encode(rec);
      return self.a.mkdirp(dir).then(function () { return self.a.writeNew(dir + '/' + fileName(key, hlc), text); })
        .then(function () { return { written: true, record: rec, current: current }; });
    });
  };
  /** Delete all but the newest KEEP versions of every key. Safe for any device to run. */
  /** opts.busy(): while it answers true (a video is starting, say), the clean-up waits between deletions. */
  Store.prototype.compact = function (collection, keep, opts) {
    var self = this, dir = this.dir(collection); keep = keep || KEEP; opts = opts || {};
    function wait() { return opts.busy && opts.busy() ? new Promise(function (r) { setTimeout(r, opts.waitMs || 2000); }).then(wait) : Promise.resolve(); }
    return this.index(collection).then(function (idx) {
      var dead = [];
      for (var k in idx) idx[k].slice(keep).forEach(function (v) { dead.push(dir + '/' + fileName(k, v)); });
      return dead.reduce(function (p, path) { return p.then(wait).then(function () { return self.a.remove(path).catch(function () {}); }); }, Promise.resolve())
        .then(function () { return dead.length; });
    });
  };

  var api = { Store: Store, Hlc: Hlc, formatHlc: formatHlc, parseHlc: parseHlc, compareHlc: compareHlc,
    encode: encode, decode: decode, canonical: canonical, fileName: fileName, parseFileName: parseFileName, KEEP: KEEP };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.store = api; }
})(this);
