/* made by tools/make-ios-js.js from tools/ios-js/prelude.js, core/src/sha256.js, core/src/store.js, core/src/recs.js, core/src/discover.js, core/src/cinema.js, core/src/stats.js, core/src/search.js, webos/app/js/i18n.js, webos/app/js/recs.js, webos/app/js/discover.js, webos/app/js/cinema.js, webos/app/js/stats.js, webos/app/js/search.js, tools/ios-js/after.js: do not edit here */

// ===== tools/ios-js/prelude.js
/* The iOS app runs the TV's own "Pentru tine", "Lista mea" and "Descoperă" code (core/src recs.js and discover.js, and
 * webos/app/js recs.js and discover.js) in JavaScriptCore, so both apps pick, rank, keep and share the suggestions the
 * same way. This prelude stands in for what those files expect from the TV: localStorage, setTimeout, the stick (Data),
 * the TV's JS service (Luna: TMDB, AniList and the key file), the artwork lookups (Meta) and the player (Player).
 * __native is set by ios/App/Sources/JSCore.swift before this runs; every call to it is answered later through
 * __done(id, error, json). Made into ios/App/Resources/filmoteca-web.js by tools/make-ios-js.js. */
var window = this, self = this;
var __cbs = {}, __n = 0, __timers = {}, __lib = { titles: {}, byItem: {} }, __meta = {}, __share = false, __device = '';
function __call(fn, args) {
  return new Promise(function (resolve, reject) { var id = ++__n; __cbs[id] = [resolve, reject]; __native[fn].apply(null, args.concat([id])); });
}
function __done(id, err, json) {
  var c = __cbs[id]; delete __cbs[id]; if (!c) return;
  if (err) { var o = JSON.parse(err), e = new Error(o.message || 'error'); if (o.code) e.code = o.code; c[1](e); }
  else c[0](json === null || json === undefined ? null : JSON.parse(json));
}
function setTimeout(fn, ms) { var id = ++__n; __timers[id] = fn; __native.setTimeout(Math.max(0, +ms || 0), id); return id; }
function clearTimeout(id) { delete __timers[id]; }
function __fire(id) { var f = __timers[id]; delete __timers[id]; if (f) f(); }
var localStorage = {
  getItem: function (k) { var v = __native.lsGet(String(k)); return v === undefined ? null : v; },
  setItem: function (k, v) { __native.lsSet(String(k), String(v)); },
  removeItem: function (k) { __native.lsSet(String(k), null); }
};
var document = { documentElement: {} };
var Diag = { log: function (level, msg) { __native.log(String(level), String(msg)); } };
var Player = { isOpen: function () { return !!__native.playerOpen(); } };
var Meta = { get: function (k) { return __meta[k] || null; } };
var Data = {
  settings: {
    get share() { return __share ? { host: 'ios' } : null; },
    get deviceId() { return __device; },   // the iPhone's own id on the stick ("Statisticile tale": its month records)
    get statsSince() { var v = +localStorage.getItem('hh.statsSince'); return v > 0 ? v : 0; },
    set statsSince(v) { localStorage.setItem('hh.statsSince', String(v)); }
  },
  saveSettings: function () {},
  lsGet: function (k, d) { var v = localStorage.getItem(k); if (v === null) return d; try { return JSON.parse(v); } catch (e) { return d; } },
  lsSet: function (k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  lib: function () { return __lib; },
  store: {
    getAll: function (c) { return __call('storeGetAll', [c]).then(function (o) { return o || {}; }); },
    get: function (c, k) { return __call('storeGet', [c, k]); },
    put: function (c, k, body) { return __call('storePut', [c, k, JSON.stringify(body)]); }
  }
};
/** The library and the artwork lookups as the TV has them (Swift sends them when they change). */
function __setLib(titles) {
  var byItem = {};
  Object.keys(titles).forEach(function (k) { (titles[k].entries || []).forEach(function (e) { byItem[e.itemId] = e; }); });
  __lib = { titles: titles, byItem: byItem };
}
function __setMeta(m) { __meta = m || {}; }
function __setLang(l) { window.LANG = l === 'en' ? 'en' : 'ro'; window.T = window.LANG === 'en' ? EN : RO; }
function __setShare(on) { __share = !!on; }
function __setDevice(id) { if (/^[a-z0-9]{1,16}$/.test(id || '')) __device = id; }

// ---------- the TV's JS service, the parts these pages use (webos/service/index.js tmdb, anilist, cinema, imdbRatings, shareRead) ----------
var UA = 'Filmoteca/0.3 (personal home media player)';
function __http(method, url, headers, body, maxBytes) { return __call('http', [method, url, JSON.stringify(headers || {}), body || null, maxBytes || 4194304]); }
function __tmdb(p) {
  var path = String(p.path || ''), key = String(p.key || '').replace(/\s+/g, ''), core = window.HH;
  if (!core.recs.tmdbPathOk(path)) return Promise.reject(new Error('TMDB path not allowed'));
  if (!/^[A-Za-z0-9._-]{20,600}$/.test(key)) { var bad = new Error('no usable TMDB key'); bad.code = 'HH_TMDB_KEY'; return Promise.reject(bad); }
  var q = p.query || {}, parts = [], APPEND = '(credits|aggregate_credits|recommendations|watch/providers|translations|videos)';
  Object.keys(q).forEach(function (k) {
    if (!core.discover.QUERY_FIELDS.test(k) || k === 'include_adult' || q[k] === null || q[k] === undefined || q[k] === '') return;
    if (k === 'append_to_response' && !new RegExp('^' + APPEND + '(,' + APPEND + ')*$').test(String(q[k]))) return;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(q[k])));
  });
  if (/^\/(discover|search)\//.test(path)) parts.push('include_adult=false');
  var bearer = key.length > 40, headers = { 'User-Agent': UA, Accept: 'application/json' };
  if (!bearer) parts.push('api_key=' + encodeURIComponent(key)); else headers.Authorization = 'Bearer ' + key;
  var url = 'https://api.themoviedb.org/3' + path + (parts.length ? '?' + parts.join('&') : '');
  return __http('GET', url, headers, null, 4194304).then(function (r) {
    if (r.status === 401) { var e = new Error('TMDB did not accept the key'); e.code = 'HH_TMDB_KEY'; throw e; }
    if (r.status === 404) return { data: null };
    if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from TMDB');
    try { return { data: JSON.parse(r.body) }; } catch (e2) { throw new Error('TMDB answered something that is not JSON'); }
  });
}
function __anilist(p) {
  var id = +p.id, R = window.HH.recs; if (!(id > 0) || id % 1 !== 0) return Promise.reject(new Error('id required'));
  var query = p.query === 'details' ? R.ANILIST_DETAILS : p.query === 'trailer' ? R.ANILIST_TRAILER : R.ANILIST_RECS;
  return __http('POST', 'https://graphql.anilist.co', { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' },
    JSON.stringify({ query: query, variables: { id: id } }), 8388608).then(function (r) {
    if (r.status === 404) return { media: null };
    if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status + ' from graphql.anilist.co');
    var o; try { o = JSON.parse(r.body); } catch (e) { throw new Error('not JSON from graphql.anilist.co'); }
    return { media: (o && o.data && o.data.Media) || null };
  });
}
function __cinema(p) {
  var C = window.HH.cinema, url = C.url(String(p.what || ''), p.date); if (!url) return Promise.reject(new Error('unknown programme'));
  return __http('GET', url, { 'User-Agent': UA, Accept: 'application/json' }, null, 4194304).then(function (r) {
    if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from the cinema programme');
    var data; try { data = JSON.parse(r.body); } catch (e) { throw new Error('the cinema programme is not JSON'); }
    return C.parse(String(p.what), data);
  });
}
var Luna = {
  svc: function (name, p) {
    if (name === 'tmdb') return __tmdb(p || {});
    if (name === 'anilist') return __anilist(p || {});
    if (name === 'cinema') return __cinema(p || {});
    if (name === 'imdbRatings') return __call('imdbRatings', [JSON.stringify((p && p.ids) || [])]).then(function (v) { return { values: v || {} }; });
    if (name === 'shareRead') return __call('readKeyFile', []).then(function (text) { return { text: text }; });
    return Promise.reject(new Error('no service ' + name + ' on iOS'));
  }
};

/** Runs fn(...args) for Swift and answers through __native.result(id, error, json). */
function __run(id, fn, argsJson) {
  Promise.resolve().then(function () { return fn.apply(null, JSON.parse(argsJson)); }).then(function (v) {
    __native.result(id, null, JSON.stringify(v === undefined ? null : v));
  }).catch(function (e) {   // also an answer that could not be sent: Swift waits for exactly one
    __native.result(id, JSON.stringify({ message: String((e && e.message) || e), code: (e && e.code) || null }), null);
  });
}

// ===== core/src/sha256.js
/* Minimal SHA-256 over Uint8Array chunks. Pure JS, ES5, runs in webOS web apps,
 * webOS JS services (Node 12/16) and tests. */
(function (g) {
  'use strict';
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];

  function Sha256() {
    this.h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    this.buf = new Uint8Array(64); this.bufLen = 0; this.total = 0; this.w = new Array(64);
  }
  Sha256.prototype._block = function (b, off) {
    var w = this.w, h = this.h, i, t1, t2;
    for (i = 0; i < 16; i++) w[i] = (b[off + i * 4] << 24) | (b[off + i * 4 + 1] << 16) | (b[off + i * 4 + 2] << 8) | b[off + i * 4 + 3];
    for (i = 16; i < 64; i++) {
      var x = w[i - 15], y = w[i - 2];
      var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    var a = h[0], bb = h[1], c = h[2], d = h[3], e = h[4], f = h[5], gg = h[6], hh = h[7];
    for (i = 0; i < 64; i++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      var ch = (e & f) ^ (~e & gg);
      t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var maj = (a & bb) ^ (a & c) ^ (bb & c);
      t2 = (S0 + maj) | 0;
      hh = gg; gg = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + bb) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + gg) | 0; h[7] = (h[7] + hh) | 0;
  };
  Sha256.prototype.update = function (data) {
    if (typeof data === 'string') data = utf8(data);
    var i = 0, n = data.length;
    this.total += n;
    if (this.bufLen) {
      while (i < n && this.bufLen < 64) this.buf[this.bufLen++] = data[i++];
      if (this.bufLen === 64) { this._block(this.buf, 0); this.bufLen = 0; }
    }
    for (; i + 64 <= n; i += 64) this._block(data, i);
    while (i < n) this.buf[this.bufLen++] = data[i++];
    return this;
  };
  Sha256.prototype.digest = function () {
    var bits = this.total * 8, pad = new Uint8Array(((this.bufLen < 56) ? 56 : 120) - this.bufLen + 8);
    pad[0] = 0x80;
    var hi = Math.floor(bits / 0x100000000), lo = bits >>> 0, L = pad.length;
    pad[L - 8] = hi >>> 24; pad[L - 7] = hi >>> 16; pad[L - 6] = hi >>> 8; pad[L - 5] = hi;
    pad[L - 4] = lo >>> 24; pad[L - 3] = lo >>> 16; pad[L - 2] = lo >>> 8; pad[L - 1] = lo;
    this.update(pad);
    var out = new Uint8Array(32);
    for (var i = 0; i < 8; i++) { out[i * 4] = this.h[i] >>> 24; out[i * 4 + 1] = this.h[i] >>> 16; out[i * 4 + 2] = this.h[i] >>> 8; out[i * 4 + 3] = this.h[i]; }
    return out;
  };
  function utf8(s) {
    var out = [], i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00); }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }
  function hex(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return s; }
  var api = { Sha256: Sha256, utf8: utf8, hex: hex, sha256Hex: function (d) { return hex(new Sha256().update(d).digest()); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.sha256 = api; }
})(this);

// ===== core/src/store.js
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

// ===== core/src/recs.js
/* Recommendations per profile: titles that are NOT on the stick, chosen from what the profile watched.
 *
 * Everything here is plain data in, plain data out (no network, no store), so the TV app, the iOS app (later, by the
 * same rules) and the tests use it the same way. The app feeds it:
 *   - what the profile watched (`history`, kept on the stick per profile so it survives files being deleted),
 *   - the answers of TMDB (films and series, "recommendations" of one title) and AniList (anime),
 * and gets back ranked suggestions, the rows to show and the reasons ("De ce").
 *
 * Shared records (collection recs/<profileId>):
 *   seen   {items: {titleKey: SeenEntry}}       what the profile watched, with the TMDB/AniList id once known
 *   list   {items: {id: {c, at, from, removed}}} "Lista mea": wanted titles; an entry is removed, never deleted
 *   nope   {items: {id: {at, name}}}             "Nu mă interesează"
 *   cache  {at, basis, items, rows}              the last computed result, so the page opens at once
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var store = isNode ? require('./store') : g.HH.store;
  var DAY = 864e5;
  var MAX_SEEN = 400, MAX_SEEDS = 10, MAX_ITEMS = 120;
  var STALE_MS = DAY;              // the page is computed again in the background after a day…
  var RETRY_UNKNOWN_MS = 7 * DAY;  // …and a title TMDB did not know is asked about again after a week

  // ---------- titles ----------
  /** Comparable form of a title: lower case, no accents, no "the"/"a", letters and digits only. */
  function norm(s) {
    var t = String(s || '').toLowerCase();
    if (t.normalize) t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    t = t.replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
    t = t.replace(/^(the|a|an) /, '');
    return t.replace(/ /g, '');
  }
  function yearOf(s) { var n = parseInt(String(s || '').slice(0, 4), 10); return isFinite(n) && n > 1800 ? n : null; }
  function wallOf(hlc) { var p = store.parseHlc(hlc); return p ? p.wall : 0; }

  // ---------- genres ----------
  /* TMDB genre ids (films and series share most of them); series-only ones are mapped to the film ones so a film and a
   * series can be compared. AniList names its genres; those TMDB also has map to the same ids. */
  var GENRES = {
    28: ['Acțiune', 'Action'], 12: ['Aventură', 'Adventure'], 16: ['Animație', 'Animation'], 35: ['Comedie', 'Comedy'], 80: ['Crimă', 'Crime'],
    99: ['Documentar', 'Documentary'], 18: ['Dramă', 'Drama'], 10751: ['Familie', 'Family'], 14: ['Fantezie', 'Fantasy'], 36: ['Istoric', 'History'],
    27: ['Groază', 'Horror'], 10402: ['Muzică', 'Music'], 9648: ['Mister', 'Mystery'], 10749: ['Romantic', 'Romance'], 878: ['SF', 'Sci-Fi'],
    10770: ['Film TV', 'TV movie'], 53: ['Thriller', 'Thriller'], 10752: ['Război', 'War'], 37: ['Western', 'Western'],
    10762: ['Copii', 'Kids'], 10763: ['Știri', 'News'], 10764: ['Reality', 'Reality'], 10766: ['Telenovelă', 'Soap'], 10767: ['Talk-show', 'Talk'],
    'a:Psychological': ['Psihologic', 'Psychological'], 'a:Slice of Life': ['Viața de zi cu zi', 'Slice of life'], 'a:Sports': ['Sport', 'Sports'],
    'a:Supernatural': ['Supranatural', 'Supernatural'], 'a:Mecha': ['Mecha', 'Mecha'], 'a:Ecchi': ['Ecchi', 'Ecchi'], 'a:Mahou Shoujo': ['Mahou shoujo', 'Mahou shoujo']
  };
  var TV_TO_FILM = { 10759: [28, 12], 10765: [878, 14], 10768: [10752, 36] };
  var ANILIST_TO_ID = { Action: 28, Adventure: 12, Comedy: 35, Drama: 18, Fantasy: 14, Horror: 27, Music: 10402, Mystery: 9648, Romance: 10749, 'Sci-Fi': 878, Thriller: 53 };
  /** Genre keys of a TMDB id list or AniList name list, series ids folded into film ids. */
  function genreKeys(ids, names) {
    var out = [];
    function add(k) { k = String(k); if (out.indexOf(k) < 0) out.push(k); }
    (ids || []).forEach(function (id) { if (TV_TO_FILM[id]) TV_TO_FILM[id].forEach(add); else add(id); });
    (names || []).forEach(function (n) { add(ANILIST_TO_ID[n] || 'a:' + n); });
    return out;
  }
  function genreLabel(k, lang) { var g2 = GENRES[k]; return g2 ? g2[lang === 'en' ? 1 : 0] : null; }

  // ---------- what the profile watched ----------
  /**
   * The profile's progress records grouped by library title: films count by how much was seen, series by the number of
   * episodes watched. Files no longer on the stick are not in the library and are left out here; mergeSeen keeps what
   * an earlier run remembered about them.
   * metaOf(titleKey) -> the title's artwork lookup (name, year, imdbId, source, sourceId, malId, isAnime) or null.
   */
  function history(progress, lib, metaOf) {
    var out = {};
    Object.keys(progress || {}).forEach(function (id) {
      var r = progress[id], e = lib && lib.byItem && lib.byItem[id];
      if (!r || !e || r.event === 'hide' && !r.positionMs && !r.watched) return;
      var t = lib.titles[e.titleKey]; if (!t) return;
      var m = metaOf ? metaOf(t.key) : null, at = wallOf(r.hlc);
      var s = out[t.key];
      if (!s) {
        var kind = t.kind === 'show' && m && m.isAnime ? 'anime' : t.kind;
        s = out[t.key] = { name: (m && m.name) || t.title, year: (m && m.year) || t.year || null, kind: kind, imdbId: (m && m.imdbId) || null,
          anilistId: m && m.source === 'anilist' && /^\d+$/.test(m.sourceId || '') ? +m.sourceId : null, malId: (m && m.malId) || null,
          eps: 0, started: 0, frac: 0, total: t.entries.length, at: 0, firstAt: 0 };
      }
      s.started++;
      if (r.watched) s.eps++;
      var f = r.watched ? 1 : r.durationMs ? Math.min(1, (r.positionMs || 0) / r.durationMs) : 0;
      if (f > s.frac) s.frac = f;
      if (at > s.at) s.at = at;
      if (at && (!s.firstAt || at < s.firstAt)) s.firstAt = at;
    });
    return out;
  }
  /**
   * The stored history with the fresh one laid over it: names and counts from now, the TMDB/AniList ids found earlier
   * kept, titles no longer on the stick kept. Only the newest MAX_SEEN titles stay. Answers {items, changed}.
   */
  function mergeSeen(stored, fresh) {
    var items = {}, changed = false, k;
    stored = stored || {};
    for (k in stored) items[k] = stored[k];
    for (k in fresh) {
      var o = stored[k], n = fresh[k], m = {};
      for (var f in n) m[f] = n[f];
      if (o) {
        if (o.tmdb && !m.tmdb) m.tmdb = o.tmdb;
        if (o.anilistId && !m.anilistId) m.anilistId = o.anilistId;
        if (o.imdbId && !m.imdbId) m.imdbId = o.imdbId;
        m.eps = Math.max(m.eps || 0, o.eps || 0); m.started = Math.max(m.started || 0, o.started || 0); m.frac = Math.max(m.frac || 0, o.frac || 0);
        m.at = Math.max(m.at || 0, o.at || 0); m.firstAt = o.firstAt && (!m.firstAt || o.firstAt < m.firstAt) ? o.firstAt : m.firstAt;
        if (o.total > (m.total || 0)) m.total = o.total;
        if (!same(o, m)) changed = true;
      } else changed = true;
      items[k] = m;
    }
    var keys = Object.keys(items);
    if (keys.length > MAX_SEEN) {
      keys.sort(function (a, b) { return (items[b].at || 0) - (items[a].at || 0); }).slice(MAX_SEEN).forEach(function (x) { delete items[x]; });
      changed = true;
    }
    return { items: items, changed: changed };
  }
  function same(a, b) { return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b)); }
  function sorted(o) { var r = {}; Object.keys(o || {}).sort().forEach(function (k) { r[k] = o[k]; }); return r; }

  /** How much a title says about the profile's taste, 0..1: finished > several episodes > a taste of it; recent weighs more. */
  function interest(s, now) {
    var base;
    if (s.kind === 'movie') base = s.frac >= 0.9 ? 1 : s.frac >= 0.5 ? 0.6 : s.frac >= 0.2 ? 0.25 : 0;
    else base = s.eps >= 6 || (s.total && s.eps >= s.total && s.eps >= 2) ? 1 : s.eps >= 3 ? 0.75 : s.eps >= 1 ? 0.4 : s.frac >= 0.5 ? 0.2 : 0;
    var age = Math.max(0, ((now || Date.now()) - (s.at || 0)) / DAY);
    if (s.kind !== 'movie' && s.eps <= 1 && age > 21) base = Math.min(base, 0.1);   // tried one episode long ago and stopped
    return base * (0.4 + 0.6 * Math.exp(-age / 120));
  }
  /** The titles the suggestions start from: the ones that say most about the taste, at most MAX_SEEDS. */
  function seeds(seen, now, max) {
    return Object.keys(seen || {}).map(function (k) { return { key: k, s: seen[k], w: interest(seen[k], now) }; })
      .filter(function (x) { return x.w > 0.05; })
      .sort(function (a, b) { return b.w - a.w || (b.s.at || 0) - (a.s.at || 0); })
      .slice(0, max || MAX_SEEDS)
      .map(function (x) { return { key: x.key, name: x.s.name, kind: x.s.kind, weight: x.w, src: seedSource(x.s), entry: x.s }; });
  }
  /** Anime with an AniList id are asked about on AniList (its fans' suggestions are better for anime); the rest on TMDB. */
  function seedSource(s) { return s.kind === 'anime' && s.anilistId ? 'anilist' : 'tmdb'; }
  /** Whether the TMDB id of a watched title still has to be found (never asked, or not found more than a week ago). */
  function needsTmdbLookup(s, now) { return !s.tmdb || (!!s.tmdb.none && (now || Date.now()) - (s.tmdb.at || 0) > RETRY_UNKNOWN_MS); }
  /** What changes the result: the seeds and how much of each was seen. */
  function basis(seedList) { return seedList.map(function (s) { return s.key + ':' + (s.entry.eps || 0) + ':' + Math.round((s.entry.frac || 0) * 10); }).join('|'); }
  function stale(cache, seedList, now) { return !cache || !cache.at || (now || Date.now()) - cache.at > STALE_MS || cache.basis !== basis(seedList); }

  // ---------- TMDB and AniList answers ----------
  var IMG = 'https://image.tmdb.org/t/p/';
  /** A TMDB search/recommendation result as a suggestion. type: 'movie' | 'tv'. */
  function fromTmdb(r, type) {
    if (!r || typeof r.id !== 'number' || r.adult) return null;
    type = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : type;
    if (type !== 'movie' && type !== 'tv') return null;
    var ids = r.genre_ids || (r.genres || []).map(function (x) { return x.id; });
    var anime = ids.indexOf(16) >= 0 && (r.original_language === 'ja' || (r.origin_country || []).indexOf('JP') >= 0);
    var c = { id: 'tm' + (type === 'movie' ? 'm' : 't') + r.id, src: 'tmdb', type: type, tmdbId: r.id, name: r.title || r.name || r.original_title || r.original_name || '',
      original: r.original_title || r.original_name || null, year: yearOf(r.release_date || r.first_air_date), overview: r.overview || null,
      poster: r.poster_path ? IMG + 'w342' + r.poster_path : null, backdrop: r.backdrop_path ? IMG + 'w1280' + r.backdrop_path : null,
      vote: typeof r.vote_average === 'number' ? Math.round(r.vote_average * 10) / 10 : null, votes: r.vote_count || 0,
      genres: genreKeys(ids), kind: anime ? 'anime' : type === 'movie' ? 'movie' : 'show' };
    return c.name ? c : null;
  }
  /** An AniList media (from a recommendation or a lookup) as a suggestion. */
  function fromAnilist(media) {
    if (!media || typeof media.id !== 'number' || media.isAdult || (media.type && media.type !== 'ANIME')) return null;
    var t = media.title || {};
    var c = { id: 'al' + media.id, src: 'anilist', type: 'anime', anilistId: media.id, malId: typeof media.idMal === 'number' ? media.idMal : null,
      name: t.english || t.romaji || '', original: t.romaji || null, year: media.seasonYear || (media.startDate && media.startDate.year) || null,
      overview: stripHtml(media.description), poster: (media.coverImage && (media.coverImage.large || media.coverImage.extraLarge)) || null, backdrop: media.bannerImage || null,
      vote: typeof media.averageScore === 'number' ? media.averageScore / 10 : null, votes: media.popularity || 0, genres: genreKeys(null, media.genres),
      kind: 'anime', episodes: typeof media.episodes === 'number' ? media.episodes : null, format: media.format || null };
    return c.name ? c : null;
  }
  function stripHtml(s) {
    if (!s) return null;
    var t = String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    [['&amp;', '&'], ['&quot;', '"'], ['&#039;', "'"], ['&#39;', "'"], ['&lt;', '<'], ['&gt;', '>'], ['&nbsp;', ' ']].forEach(function (p) { t = t.split(p[0]).join(p[1]); });
    t = t.replace(/\(Source:[^)]*\)\s*$/i, '').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
    return t || null;
  }
  /** TMDB id of a watched title from a /find (IMDb id) or /search answer: the result of the right year, else the first. */
  function pickTmdb(answer, type, year) {
    if (!answer) return null;
    var list = type === 'movie' ? (answer.movie_results || answer.results || []) : (answer.tv_results || answer.results || []);
    list = list.filter(function (r) { return r && typeof r.id === 'number'; });
    if (!list.length && answer.movie_results && answer.tv_results) {   // /find: an IMDb id may name the other kind
      list = (type === 'movie' ? answer.tv_results : answer.movie_results) || []; type = type === 'movie' ? 'tv' : 'movie';
    }
    var byYear = year ? list.filter(function (r) { var y = yearOf(r.release_date || r.first_air_date); return y && Math.abs(y - year) <= 1; })[0] : null;
    var r = byYear || list[0];
    return r ? { type: type, id: r.id, genres: genreKeys(r.genre_ids || []) } : null;
  }

  // ---------- what is left out ----------
  /** Titles on the stick, watched before, in the list or turned down, by comparable name (and year when known). */
  function excluder(opts) {
    var names = {}, ids = {};
    function addName(n, y) { var k = norm(n); if (!k) return; (names[k] = names[k] || []).push(y || null); }
    var lib = opts.lib, metaOf = opts.metaOf;
    if (lib && lib.titles) Object.keys(lib.titles).forEach(function (k) {
      var t = lib.titles[k], m = metaOf ? metaOf(k) : null;
      addName(t.title, t.year); if (m && m.name) addName(m.name, m.year || t.year);
    });
    var seen = opts.seen || {};
    Object.keys(seen).forEach(function (k) {
      var s = seen[k]; addName(s.name, s.year);
      if (s.tmdb && s.tmdb.id) ids['tm' + (s.tmdb.type === 'movie' ? 'm' : 't') + s.tmdb.id] = 1;
      if (s.anilistId) ids['al' + s.anilistId] = 1;
    });
    [opts.list, opts.nope].forEach(function (rec) { var it = (rec && rec.items) || {}; Object.keys(it).forEach(function (id) { if (!it[id].removed || rec === opts.nope) ids[id] = 1; }); });
    return function (c) {
      if (!c || ids[c.id]) return true;
      return [c.name, c.original].some(function (n) {
        var ys = names[norm(n)]; if (!ys) return false;
        return ys.some(function (y) { return !y || !c.year || Math.abs(y - c.year) <= 1; });
      });
    };
  }
  /** Films are told apart from series: a film and a series may share a name (an anime film counts as a film). */
  function isFilm(c) { return c.type === 'movie' || c.format === 'MOVIE'; }
  /** The library's titles by comparable name, built once for many lookups (the home checks the whole list). */
  function stickIndex(lib, metaOf) {
    var idx = {};
    Object.keys((lib && lib.titles) || {}).forEach(function (k) {
      var t = lib.titles[k], m = metaOf ? metaOf(t.key) : null, e = { t: t, y: (m && m.year) || t.year || null, film: t.kind === 'movie' };
      [t.title, m && m.name].forEach(function (n) { var key = norm(n); if (key && (idx[key] = idx[key] || []).indexOf(e) < 0) idx[key].push(e); });
    });
    return idx;
  }
  /** The library title that is this wanted title (for "A apărut pe stick"), or null. index: from stickIndex (optional). */
  function onStick(c, lib, metaOf, index) {
    if (!c) return null;
    index = index || stickIndex(lib, metaOf);
    var want = [norm(c.name), norm(c.original)], film = isFilm(c);
    for (var i = 0; i < want.length; i++) {
      var hits = want[i] ? index[want[i]] || [] : [];
      for (var j = 0; j < hits.length; j++) if (hits[j].film === film && (!hits[j].y || !c.year || Math.abs(hits[j].y - c.year) <= 1)) return hits[j].t;
    }
    return null;
  }

  // ---------- ranking ----------
  /**
   * seedResults: [{seed, items: [suggestion, in the order the source ranked them]}]
   * Answers suggestions with score (0..1), pct (shown as "92% pe gustul tău"), because (seed names, strongest first),
   * shared (genre keys shared with the taste) and seed (the key of the strongest seed), best first.
   */
  function rank(seedResults, exclude, opts) {
    opts = opts || {};
    var acc = {}, byName = {}, taste = {}, tasteSum = 0;
    seedResults.forEach(function (sr) {
      var gs = sr.genres || (sr.seed.entry && sr.seed.entry.tmdb && sr.seed.entry.tmdb.genres) || [];
      gs.forEach(function (gk) { taste[gk] = (taste[gk] || 0) + sr.seed.weight; tasteSum += sr.seed.weight; });
    });
    seedResults.forEach(function (sr) {
      (sr.items || []).forEach(function (c, i) {
        if (!c || (exclude && exclude(c))) return;
        var dk = c.kind + ':' + norm(c.name), a = acc[c.id] || (byName[dk] && acc[byName[dk]]) || (c.original && byName[c.kind + ':' + norm(c.original)] && acc[byName[c.kind + ':' + norm(c.original)]]);
        if (!a) {
          a = acc[c.id] = { c: c, raw: 0, because: [] };
          byName[dk] = c.id; if (c.original) byName[c.kind + ':' + norm(c.original)] = c.id;
        }
        var part = sr.seed.weight / (1 + i * 0.12);
        a.raw += part;
        var b = a.because.filter(function (x) { return x.key === sr.seed.key; })[0];
        if (b) b.w += part; else a.because.push({ key: sr.seed.key, name: sr.seed.name, w: part });
      });
    });
    var list = Object.keys(acc).map(function (k) { return acc[k]; });
    var maxRaw = list.reduce(function (m, a) { return Math.max(m, a.raw); }, 0) || 1;
    var topTaste = Object.keys(taste).map(function (k) { return taste[k]; }).sort(function (a, b) { return b - a; }).slice(0, 3).reduce(function (s, v) { return s + v; }, 0) || 1;
    var out = list.map(function (a) {
      var c = a.c, shared = (c.genres || []).filter(function (gk) { return taste[gk]; }).sort(function (x, y) { return taste[y] - taste[x]; });
      var fit = Math.min(1, shared.slice(0, 3).reduce(function (s, gk) { return s + taste[gk]; }, 0) / topTaste);
      var q = typeof c.vote === 'number' && (c.votes >= 30 || c.src === 'anilist') ? Math.max(0, Math.min(1, (c.vote - 5) / 4)) : 0.35;
      var score = 0.6 * Math.sqrt(a.raw / maxRaw) + 0.25 * fit + 0.15 * q;
      a.because.sort(function (x, y) { return y.w - x.w; });
      var r = {}; for (var f in c) r[f] = c[f];
      r.score = Math.round(score * 1000) / 1000; r.pct = Math.min(98, Math.round(60 + 38 * Math.pow(score, 0.8)));
      r.because = a.because.slice(0, 3).map(function (x) { return x.name; }); r.seed = a.because[0].key; r.shared = shared.slice(0, 3);
      return r;
    });
    out.sort(function (x, y) { return y.score - x.score || (y.votes || 0) - (x.votes || 0); });
    return out.slice(0, opts.max || MAX_ITEMS);
  }
  /**
   * The page: the best suggestion first (the big picture), then a row per strong seed ("Pentru că ai văzut X", each
   * suggestion in the row of the seed it owes most to), then the rest by kind. A title shows in one row only.
   * Answers [{type: 'seed'|'kind', key, name, kind, ids: [...]}]
   */
  function rows(ranked, seedList, opts) {
    opts = opts || {};
    var perRow = opts.perRow || 20, minRow = opts.minRow || 4, used = {}, out = [];
    seedList.slice(0, opts.seedRows || 4).forEach(function (s) {
      var mine = ranked.filter(function (c) { return !used[c.id] && c.seed === s.key; }).slice(0, perRow);
      if (mine.length < minRow) return;
      mine.forEach(function (c) { used[c.id] = 1; });
      out.push({ type: 'seed', key: s.key, name: s.name, kind: s.kind, ids: mine.map(function (c) { return c.id; }) });
    });
    ['movie', 'show', 'anime'].forEach(function (k) {
      var mine = ranked.filter(function (c) { return !used[c.id] && c.kind === k; }).slice(0, perRow);
      if (mine.length < 2) return;
      mine.forEach(function (c) { used[c.id] = 1; });
      out.push({ type: 'kind', key: k, kind: k, ids: mine.map(function (c) { return c.id; }) });
    });
    return out;
  }
  /** The record kept on the stick: suggestions without what is not shown (descriptions cut short). */
  function slim(c) {
    var r = {}; ['id', 'src', 'type', 'tmdbId', 'anilistId', 'malId', 'name', 'original', 'year', 'poster', 'backdrop', 'vote', 'votes', 'genres', 'kind', 'episodes', 'format', 'pct', 'score', 'because', 'seed', 'shared', 'names', 'yt', 'runtime']
      .forEach(function (k) { if (c[k] !== undefined && c[k] !== null) r[k] = c[k]; });
    if (c.overview) r.overview = String(c.overview).slice(0, 420);
    return r;
  }

  // ---------- "Lista mea" and "Nu mă interesează" ----------
  /** Two copies of a list record joined item by item: the newer change of each item wins (added or removed). */
  function mergeItems(a, b) {
    var items = {}, k, ia = (a && a.items) || {}, ib = (b && b.items) || {};
    for (k in ia) items[k] = ia[k];
    for (k in ib) if (!items[k] || (ib[k].at || 0) > (items[k].at || 0)) items[k] = ib[k];
    return { items: items };
  }
  /** A change's time: now, but always after the item's last change (a device whose clock is behind still wins). */
  function nextAt(rec, id, now) { var cur = rec && rec.items && rec.items[id]; return Math.max(now || Date.now(), cur ? (cur.at || 0) + 1 : 0); }
  /** from: where it was added from, e.g. {t: 'because', name: 'Breaking Bad'} (shown in the app's language). */
  function listAdd(rec, c, from, now) { var it = {}; it[c.id] = { c: slim(c), at: nextAt(rec, c.id, now), from: from || null }; return mergeItems(rec, { items: it }); }
  /** Removed items stay as a short note (so another device does not bring them back), without the whole suggestion. */
  /** extra.stickKey: the library title it came as (removed because it arrived), kept for "Episoade noi". */
  function listRemove(rec, id, why, now, extra) {
    var cur = rec && rec.items && rec.items[id]; if (!cur) return rec || { items: {} };
    var it = {}, c = cur.c;
    // the note keeps what tells the title apart (names, year, film or series): "Episoade noi" still follows one that arrived
    var note = c ? slim({ id: c.id, name: c.name, original: c.original, year: c.year, type: c.type, format: c.format, kind: c.kind }) : null;
    if (note && extra && typeof extra.stickKey === 'string') note.stickKey = extra.stickKey;
    it[id] = { c: note, at: nextAt(rec, id, now), removed: why || 'user' };
    return mergeItems(rec, { items: it });
  }
  /** A title of the list with some of its facts changed (e.g. its English name): same place and "added from", and
   *  the change wins the join on every device. A removed title stays removed. */
  function listRefresh(rec, id, patch) {
    var cur = rec && rec.items && rec.items[id]; if (!cur || cur.removed || !cur.c) return rec || { items: {} };
    var c = {}, k; for (k in cur.c) c[k] = cur.c[k];
    for (k in patch) if (patch[k] !== undefined && patch[k] !== null) c[k] = patch[k];
    var it = {}; it[id] = { c: slim(c), at: (cur.at || 0) + 1, from: cur.from || null };
    return mergeItems(rec, { items: it });
  }
  /** What the list shows: not removed, newest first. */
  function listItems(rec) {
    var it = (rec && rec.items) || {};
    return Object.keys(it).filter(function (k) { return !it[k].removed && it[k].c; }).map(function (k) { return it[k]; })
      .sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  }
  /** Items that are on the stick now: they leave the list by themselves ("A apărut pe stick"). */
  function arrived(rec, lib, metaOf) {
    var items = listItems(rec); if (!items.length) return [];
    var idx = stickIndex(lib, metaOf);
    return items.filter(function (x) { return !!onStick(x.c, lib, metaOf, idx); });
  }
  function nopeAdd(rec, c, now) { var it = {}; it[c.id] = { at: nextAt(rec, c.id, now), name: c.name }; return mergeItems(rec, { items: it }); }

  // ---------- queries ----------
  /** AniList: the fans' suggestions for one anime (no key needed). */
  var ANILIST_RECS = 'query($id:Int){Media(id:$id,type:ANIME){id genres recommendations(sort:RATING_DESC,perPage:25){nodes{rating mediaRecommendation{' +
    'id idMal type format isAdult title{romaji english} coverImage{large} bannerImage description(asHtml:false) genres averageScore popularity seasonYear startDate{year} episodes status}}}}}';
  /** AniList: one anime for its page ("Mai multe"). */
  var ANILIST_DETAILS = 'query($id:Int){Media(id:$id,type:ANIME){id idMal type format isAdult title{romaji english} coverImage{large} bannerImage description(asHtml:false) genres averageScore popularity ' +
    'seasonYear startDate{year} endDate{year} episodes status duration trailer{id site} studios(isMain:true){nodes{name}} recommendations(sort:RATING_DESC,perPage:12){nodes{mediaRecommendation{' +
    'id idMal type format isAdult title{romaji english} coverImage{large} bannerImage description(asHtml:false) genres averageScore popularity seasonYear startDate{year} episodes status}}}}}';
  /** AniList: only the trailer of one anime (the page of a title on the stick). */
  var ANILIST_TRAILER = 'query($id:Int){Media(id:$id,type:ANIME){id trailer{id site}}}';
  /** TMDB paths the TV service may ask for (anything else is refused). */
  function tmdbPathOk(path) {
    return /^\/(search\/(movie|tv|multi)|find\/tt\d{7,10}|(movie|tv)\/\d{1,9}(\/(recommendations|videos|watch\/providers))?|discover\/(movie|tv)|trending\/(all|movie|tv)\/week|movie\/(now_playing|upcoming|top_rated)|tv\/top_rated|watch\/providers\/(movie|tv))$/.test(String(path || ''));
  }
  /** A title's text in another language, from a details answer with "translations" appended: {name, overview}. */
  function translationOf(d, lang) {
    var list = (d && d.translations && d.translations.translations) || [], hit = null, best = -1;
    list.forEach(function (t) {   // the one with a text first, then the language's own country (ro-RO before ro-MD)
      if (!t || t.iso_639_1 !== lang || !t.data) return;
      var score = (t.data.overview ? 2 : 0) + (t.iso_3166_1 === lang.toUpperCase() ? 1 : 0);
      if (score > best) { best = score; hit = t.data; }
    });
    return hit ? { name: hit.title || hit.name || null, overview: hit.overview ? String(hit.overview) : null } : null;
  }
  /** A YouTube video id as YouTube makes them (anything else is not opened). */
  function ytKey(k) { return typeof k === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(k) ? k : null; }
  var VIDEO_KIND = { Trailer: 2, Teaser: 1 }, VIDEO_LANG = { ro: 3, en: 2 };
  /** The trailer to open from TMDB's videos of a title: a trailer before a teaser, the studio's own before a fan's,
   *  Romanian, then English, then any other language, the newest of equals. Only YouTube ones; null when there is none. */
  function pickTrailer(list) {
    var best = null, bestScore = -1, bestAt = '';
    (list || []).forEach(function (v) {
      if (!v || v.site !== 'YouTube' || !ytKey(v.key) || !VIDEO_KIND[v.type]) return;
      var score = VIDEO_KIND[v.type] * 100 + (v.official ? 10 : 0) + (VIDEO_LANG[v.iso_639_1] || (v.iso_639_1 ? 0 : 1)), at = String(v.published_at || '');
      if (score > bestScore || (score === bestScore && at > bestAt)) { best = v.key; bestScore = score; bestAt = at; }
    });
    return best;
  }
  /** The trailer of an AniList anime (YouTube only), or null. */
  function anilistTrailer(media) { var t = media && media.trailer; return t && /^youtube$/i.test(String(t.site || '')) ? ytKey(t.id) : null; }
  function episodeOf(x) { return x && /^\d{4}-\d{2}-\d{2}$/.test(x.air_date || '') ? { date: x.air_date, s: x.season_number || null, e: x.episode_number || null } : null; }
  /** Page of a title ("Mai multe") from a TMDB details answer (with credits and recommendations appended). */
  function tmdbDetails(d, type, lang) {
    if (!d || typeof d.id !== 'number') return null;
    var c = fromTmdb(d, type); if (!c) return null;
    var crew = (d.credits && d.credits.crew) || [], cast = ((d.credits && d.credits.cast) || (d.aggregate_credits && d.aggregate_credits.cast) || []);
    c.genres = genreKeys((d.genres || []).map(function (x) { return x.id; }));
    // TMDB is asked in English (titles keep their English names); the text comes from its translations in the TV's
    // language, English when there is none. Genre names come in English too, so the app names them itself.
    var tr = lang && lang !== 'en' ? translationOf(d, lang) : null;
    if (tr && tr.overview) { c.overview = tr.overview; c.translated = true; }
    c.genreNames = !lang || lang === 'en' ? (d.genres || []).map(function (x) { return x.name; }).filter(Boolean) : [];
    if (typeof d.imdb_id === 'string' && /^tt\d{7,10}$/.test(d.imdb_id)) c.imdbId = d.imdb_id;
    c.runtime = typeof d.runtime === 'number' ? d.runtime : (d.episode_run_time && d.episode_run_time[0]) || null;
    c.directors = crew.filter(function (x) { return x.job === 'Director'; }).map(function (x) { return x.name; }).slice(0, 2);
    c.creators = (d.created_by || []).map(function (x) { return x.name; }).slice(0, 2);
    c.cast = cast.slice(0, 5).map(function (x) { return x.name; });
    c.collection = d.belongs_to_collection ? d.belongs_to_collection.name : null;
    if (type === 'tv') {
      c.endYear = yearOf(d.last_air_date); c.ended = d.status === 'Ended' || d.status === 'Canceled'; c.running = d.status === 'Returning Series' || d.in_production === true;
      c.seasonCount = d.number_of_seasons || null; c.episodeCount = d.number_of_episodes || null;
      c.nextEp = episodeOf(d.next_episode_to_air); c.lastEp = episodeOf(d.last_episode_to_air);
      c.seasons = (d.seasons || []).filter(function (s) { return s.season_number > 0 && s.episode_count > 0; })
        .map(function (s) { return { n: s.season_number, year: yearOf(s.air_date), eps: s.episode_count, vote: typeof s.vote_average === 'number' && s.vote_average > 0 ? Math.round(s.vote_average * 10) / 10 : null }; });
    }
    c.similar = (((d.recommendations && d.recommendations.results) || []).map(function (r) { return fromTmdb(r, type); })).filter(Boolean).slice(0, 20);
    c.trailer = pickTrailer(d.videos && d.videos.results);
    c.lang = lang || null;
    return c;
  }
  function anilistDetails(media) {
    var c = fromAnilist(media); if (!c) return null;
    c.endYear = (media.endDate && media.endDate.year) || null; c.ended = media.status === 'FINISHED'; c.running = media.status === 'RELEASING';
    c.runtime = media.duration || null; c.studios = ((media.studios && media.studios.nodes) || []).map(function (s) { return s.name; }).slice(0, 2);
    // no genreNames: AniList names its genres in English; the app shows them from the genre keys, in its own language
    c.similar = (((media.recommendations && media.recommendations.nodes) || []).map(function (n) { return fromAnilist(n.mediaRecommendation); })).filter(Boolean);
    c.trailer = anilistTrailer(media);
    return c;
  }

  var api = { norm: norm, genreKeys: genreKeys, genreLabel: genreLabel, history: history, mergeSeen: mergeSeen, interest: interest, seeds: seeds,
    needsTmdbLookup: needsTmdbLookup, basis: basis, stale: stale, fromTmdb: fromTmdb, fromAnilist: fromAnilist, pickTmdb: pickTmdb, excluder: excluder,
    onStick: onStick, stickIndex: stickIndex, rank: rank, rows: rows, slim: slim, mergeItems: mergeItems, listAdd: listAdd, listRemove: listRemove, listRefresh: listRefresh, listItems: listItems,
    arrived: arrived, nopeAdd: nopeAdd, tmdbPathOk: tmdbPathOk, stripHtml: stripHtml, tmdbDetails: tmdbDetails, anilistDetails: anilistDetails, pickTrailer: pickTrailer, anilistTrailer: anilistTrailer, ytKey: ytKey,
    ANILIST_RECS: ANILIST_RECS, ANILIST_DETAILS: ANILIST_DETAILS, ANILIST_TRAILER: ANILIST_TRAILER, STALE_MS: STALE_MS, MAX_SEEDS: MAX_SEEDS };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.recs = api; }
})(this);

// ===== core/src/discover.js
/* "Descoperă": what is new or popular on the streaming services in Romania, in cinemas, coming soon, top rated…
 * from TMDB's lists (which service has what comes from JustWatch, through TMDB). Not personal: only the category, the
 * genre picked, the region and today's date go out, nothing about the household. This file says what to ask for each category and how
 * the answers become rows; the app asks, keeps the answers for a while and draws them. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;
  var REGION = 'RO';

  /** The services with a chip. ids: TMDB's ids when this was written; the provider list TMDB gives for Romania adds the
   *  ids it names under the same name, so a service TMDB renames or numbers anew still answers. region: a service not
   *  sold in Romania is asked about in that country's catalogue instead (Apple TV+, Hulu: TMDB has nothing for them here);
   *  Netflix too, by the household's choice: they know what Netflix has here, the US catalogue is what they want to see. */
  var PROVIDERS = [
    { key: 'nf', name: 'Netflix', color: '#e50914', re: /^netflix$/i, ids: [8], region: 'US' },
    { key: 'pv', name: 'Prime Video', color: '#1ea4ff', re: /^(amazon )?prime video$/i, ids: [119] },
    { key: 'dp', name: 'Disney+', color: '#3b5bdb', re: /^disney( plus|\+)$/i, ids: [337] },
    { key: 'at', name: 'Apple TV+', color: '#c9ced6', re: /^apple tv( plus|\+)$/i, ids: [350], region: 'US' },
    { key: 'hb', name: 'HBO Max', color: '#7b3ff2', re: /^(hbo max|max)$/i, ids: [1899, 384] },
    { key: 'sk', name: 'SkyShowtime', color: '#11b3a6', re: /^sky ?showtime$/i, ids: [1773] },
    { key: 'cr', name: 'Crunchyroll', color: '#f47521', re: /^crunchyroll$/i, ids: [283] },
    { key: 'hu', name: 'Hulu', color: '#1ce783', re: /^hulu$/i, ids: [15], region: 'US' }
  ];
  var BY_KEY = {}; PROVIDERS.forEach(function (p) { BY_KEY[p.key] = p; });
  /** Romania's services first: a title found on one of them and also abroad is shown with the one from here. */
  var HERE_FIRST = PROVIDERS.filter(function (p) { return !p.region; }).concat(PROVIDERS.filter(function (p) { return !!p.region; }));
  var CINEMA = { key: 'cin', color: '#f5b544' };
  /** 'cine' ("Cinema Craiova", cinema.js) stands first since 2026-12-22, in place of TMDB's own "În cinema" list ('cin'). */
  var CHIPS = ['cine', 'new', 'nf', 'pv', 'dp', 'at', 'hb', 'sk', 'cr', 'hu', 'series', 'pop', 'soon', 'top', 'gems'];
  /** The genres a page can keep to (the "Gen" button): TMDB's ids for films and for series (null: films only), and the
   *  genre keys of a suggestion that count (recs.js folds a series' genres into the film ones). */
  var GENRES = [
    { key: 'act', name: ['Acțiune și aventură', 'Action & Adventure'], movie: [28, 12], tv: [10759], keys: ['28', '12'] },
    { key: 'anim', name: ['Animație', 'Animation'], movie: [16], tv: [16], keys: ['16'] },
    { key: 'com', name: ['Comedie', 'Comedy'], movie: [35], tv: [35], keys: ['35'] },
    { key: 'crime', name: ['Crimă', 'Crime'], movie: [80], tv: [80], keys: ['80'] },
    { key: 'doc', name: ['Documentar', 'Documentary'], movie: [99], tv: [99], keys: ['99'] },
    { key: 'drama', name: ['Dramă', 'Drama'], movie: [18], tv: [18], keys: ['18'] },
    { key: 'fam', name: ['Familie', 'Family'], movie: [10751], tv: [10751, 10762], keys: ['10751', '10762'] },
    { key: 'mys', name: ['Mister', 'Mystery'], movie: [9648], tv: [9648], keys: ['9648'] },
    { key: 'scifi', name: ['SF și fantasy', 'Sci-Fi & Fantasy'], movie: [878, 14], tv: [10765], keys: ['878', '14'] },
    { key: 'war', name: ['Război și politică', 'War & Politics'], movie: [10752], tv: [10768], keys: ['10752'] },
    { key: 'west', name: ['Western', 'Western'], movie: [37], tv: [37], keys: ['37'] },
    { key: 'horror', name: ['Horror', 'Horror'], movie: [27], tv: null, keys: ['27'] },
    { key: 'rom', name: ['Romantic', 'Romance'], movie: [10749], tv: null, keys: ['10749'] }
  ];
  var GENRE = {}; GENRES.forEach(function (x) { GENRE[x.key] = x; });
  function genre(key) { return GENRE[key] || null; }
  var NOT_SHOWS = '10763|10764|10766|10767';   // news, reality, soap, talk: not what "a new series on Netflix" means
  var SOON_DETAILS = 10;                         // series in "În curând" whose next episode date is asked (one call each)
  var PREMIERE_DAYS = 60;                        // a series first shown this many days ago or less is a new series
  /** Query fields any TMDB call of the app may carry (the service lets only these through). */
  var QUERY_FIELDS = /^(query|year|first_air_date_year|language|page|append_to_response|include_video_language|external_source|include_adult|region|watch_region|with_watch_providers|with_watch_monetization_types|sort_by|with_genres|without_genres|with_release_type|release_date\.(gte|lte)|primary_release_date\.(gte|lte)|first_air_date\.(gte|lte)|air_date\.(gte|lte)|vote_count\.(gte|lte)|vote_average\.gte)$/;

  function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function provider(key) { return BY_KEY[key] || (key === 'cin' ? CINEMA : null); }
  function regionOf(key) { return (BY_KEY[key] && BY_KEY[key].region) || REGION; }
  /** Countries asked about besides Romania (for the services not sold here). */
  var ABROAD = []; PROVIDERS.forEach(function (p) { if (p.region && ABROAD.indexOf(p.region) < 0) ABROAD.push(p.region); });
  /** A call's id: "new:nf:tv"; a service asked about in another country's catalogue says so ("new:at@US:tv"). */
  function cid(kind, key, type) { var r = regionOf(key); return kind + ':' + key + (r === REGION ? '' : '@' + r) + ':' + type; }

  // ---------- which services ----------
  /** {nf: [8], …}: the ids to ask for each service. list: TMDB's provider list for Romania (or null), which says nothing
   *  about a service asked about in another country. */
  function providerIds(list) {
    var out = {};
    PROVIDERS.forEach(function (p) {
      var ids = p.ids.slice();
      if (!p.region) (list || []).forEach(function (x) {
        if (x && typeof x.provider_id === 'number' && p.re.test(String(x.provider_name || '').trim()) && ids.indexOf(x.provider_id) < 0) ids.push(x.provider_id);
      });
      out[p.key] = ids;
    });
    return out;
  }
  /** The part of TMDB's provider list worth keeping (the entries of our services). */
  function keepProviders(list) {
    return (list || []).filter(function (x) { return x && typeof x.provider_id === 'number' && PROVIDERS.some(function (p) { return p.re.test(String(x.provider_name || '').trim()); }); })
      .map(function (x) { return { provider_id: x.provider_id, provider_name: String(x.provider_name) }; });
  }
  function keyOf(ids, id, name) {
    for (var i = 0; i < PROVIDERS.length; i++) {
      var p = PROVIDERS[i];
      if (((ids && ids[p.key]) || p.ids).indexOf(id) >= 0 || p.re.test(String(name || '').trim())) return p.key;
    }
    return null;
  }

  // ---------- what to ask ----------
  function req(id, path, type, query, lang) {
    var q = { language: lang || 'ro-RO' }; for (var k in query) q[k] = query[k];
    return { id: id, path: path, type: type, query: q };
  }
  function onService(p, ctx, extra) {
    var q = { watch_region: regionOf(p), with_watch_providers: ((ctx.ids && ctx.ids[p]) || BY_KEY[p].ids).join('|'), with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc' };
    for (var k in extra) q[k] = extra[k];
    return q;
  }
  function newOn(p, type, ctx) {
    var x = type === 'movie' ? { 'primary_release_date.gte': addDays(ctx.today, -180), 'primary_release_date.lte': ctx.today }
      : { 'air_date.gte': addDays(ctx.today, -21), 'air_date.lte': ctx.today, without_genres: NOT_SHOWS };
    return req(cid('new', p, type), '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  /** Series first shown in the last two months that are on one service (a whole season out at once included). */
  function premieresOn(p, ctx) {
    return req(cid('prem', p, 'tv'), '/discover/tv', 'tv', onService(p, ctx, { 'first_air_date.gte': addDays(ctx.today, -PREMIERE_DAYS), 'first_air_date.lte': ctx.today, without_genres: NOT_SHOWS }), ctx.lang);
  }
  /** "Toate pe X" (2026-12-02): the whole catalogue of one service, films and series, with no vote or date limits,
   *  in the order chosen (pop: most popular, new: newest out, top: best rated with enough votes, az: by name).
   *  ctx.all: {type: all|movie|tv, sort}. An order other than the most popular asks under an id of its own (X!sort). */
  var ALL_TYPES = ['all', 'movie', 'tv'], ALL_SORTS = ['pop', 'new', 'top', 'az'];
  function allOpts(ctx) {
    var a = (ctx && ctx.all) || {}, type = ALL_TYPES.indexOf(a.type) >= 0 ? a.type : 'all', g = genre(ctx && ctx.genre);
    if (type === 'tv' && g && !g.tv) type = 'movie';   // a genre for films only (horror, romance): its films, not an empty list
    return { type: type, sort: ALL_SORTS.indexOf(a.sort) >= 0 ? a.sort : 'pop' };
  }
  function allId(p, type, sort) { return cid('all', p, type) + (sort === 'pop' ? '' : '!' + sort); }
  function allOn(p, type, ctx) {
    var sort = allOpts(ctx).sort, x = {}, movie = type === 'movie';
    if (sort === 'new') { x.sort_by = movie ? 'primary_release_date.desc' : 'first_air_date.desc'; x[movie ? 'primary_release_date.lte' : 'first_air_date.lte'] = ctx.today; }
    else if (sort === 'top') { x.sort_by = 'vote_average.desc'; x['vote_count.gte'] = movie ? 300 : 100; }
    else if (sort === 'az') x.sort_by = movie ? 'title.asc' : 'name.asc';
    return req(allId(p, type, sort), '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  function allTypes(ctx) { var t = allOpts(ctx).type; return t === 'all' ? ['tv', 'movie'] : [t]; }
  function popularOn(p, type, ctx) {
    var x = type === 'movie' ? { 'vote_count.gte': 50 } : { 'vote_count.gte': 20, without_genres: NOT_SHOWS };
    return req(cid('pop', p, type), '/discover/' + type, type, onService(p, ctx, x), ctx.lang);
  }
  function cinemaNow(ctx) { return req('cin:now', '/movie/now_playing', 'movie', { region: REGION }, ctx.lang); }
  function cinemaSoon(ctx) { return req('cin:soon', '/movie/upcoming', 'movie', { region: REGION }, ctx.lang); }
  /** Series of our services with an episode in the next two months: one call for Romania, one per other country.
   *  "soon2": the services of each call changed in 0.3.16 (Netflix went to the US one), so answers kept before are not used. */
  var SOON = 'soon2:tv';
  function seriesSoon(ctx, region) {
    var all = []; PROVIDERS.forEach(function (p) { if ((p.region || REGION) === region) ((ctx.ids && ctx.ids[p.key]) || p.ids).forEach(function (id) { all.push(id); }); });
    return req(region === REGION ? SOON : SOON + '@' + region, '/discover/tv', 'tv', { watch_region: region, with_watch_providers: all.join('|'), with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc',
      'air_date.gte': addDays(ctx.today, 1), 'air_date.lte': addDays(ctx.today, 60), without_genres: NOT_SHOWS }, ctx.lang);
  }
  function soonCalls(ctx) { return [seriesSoon(ctx, REGION)].concat(ABROAD.map(function (r) { return seriesSoon(ctx, r); })); }
  /** Series first shown in the last two months, wherever they are (not only on our services). */
  function premieres(ctx) {
    return req('prem:tv', '/discover/tv', 'tv', { sort_by: 'popularity.desc', 'first_air_date.gte': addDays(ctx.today, -PREMIERE_DAYS), 'first_air_date.lte': ctx.today,
      'vote_count.gte': 10, without_genres: NOT_SHOWS }, ctx.lang);
  }
  /** The calls a category needs: [{id, path, type, query}]. Ids are shared between categories ("Nou pe Netflix" is part
   *  of "Nou pe streaming"), so an answer kept for one serves the other. ctx: {today: 'YYYY-MM-DD', lang, ids}. */
  function plan(chip, ctx) { return withPages(withGenre(plain0(chip, ctx), genre(ctx.genre), ctx), ctx.more); }
  /** "Încarcă mai multe" (2026-11-29): the next pages of the lists a row is made of. more: {row name: pages shown}. Page n of
   *  call X is asked as X~pn with TMDB's page=n; rows() reads X and its pages as one list. */
  var ROW_CALLS = { newShows: /^new:.*:tv/, newMovies: /^new:.*:movie/, newOn: /^new:/, popularOn: /^pop:/, allOn: /^all:/, premieresOn: /^prem:[^:]+:tv/,
    returning: /^new:.*:tv/, premieres: /^prem:tv/, trendMovies: /^trend:movie/, popMovies: /^trend:movie/, trendShows: /^trend:tv/, popShows: /^trend:tv/,
    inCinema: /^cin:now/, cinemaSoon: /^cin:soon/, soon: /^(cin:soon|soon2:)/, topMovies: /^top:movie/, topShows: /^top:tv/,
    gemsMovies: /^gems:movie/, gemsShows: /^gems:tv/ };
  var MAX_PAGES = 10, MAX_PAGES_ALL = 50;   // "Toate": up to 1000 films and 1000 series (TMDB itself stops at 500 pages)
  /** How many pages a row may be asked for. */
  function maxPages(row) { return row === 'allOn' ? MAX_PAGES_ALL : MAX_PAGES; }
  function withPages(calls, more) {
    if (!more) return calls;
    var out = calls.slice();
    Object.keys(more).forEach(function (row) {
      var re = ROW_CALLS[row], n = Math.min(maxPages(row), more[row] | 0); if (!re || n < 2) return;
      calls.forEach(function (r) {
        if (r.details || !re.test(r.id)) return;
        for (var pg = 2; pg <= n; pg++) {
          var id = r.id + '~p' + pg; if (out.some(function (x) { return x.id === id; })) continue;
          var q = {}; for (var k in r.query) q[k] = r.query[k]; q.page = pg;
          out.push({ id: id, path: r.path, type: r.type, query: q });
        }
      });
    });
    return out;
  }
  /** A call's answer with the further pages asked for it ("Încarcă mai multe"), in page order. */
  function paged(res, id) {
    var all = res[id] || [];
    for (var pg = 2; pg <= MAX_PAGES_ALL; pg++) if (res[id + '~p' + pg]) all = all.concat(res[id + '~p' + pg]);   // a page missing: the others still count
    return all;
  }
  /** With a genre every call asks for it, under an id of its own (id#genre). The lists that have no genre of their own
   *  are asked the same from /discover: "Populare" (popular now, not this week's), "Top" (best rated with enough votes),
   *  cinema (films out in Romania's cinemas lately, or coming in the next four months). */
  var BY_GENRE = {
    trend: function (r) { return r.type === 'movie' ? { sort_by: 'popularity.desc', 'vote_count.gte': 100 } : { sort_by: 'popularity.desc', 'vote_count.gte': 50, without_genres: NOT_SHOWS }; },
    top: function (r) { return r.type === 'movie' ? { sort_by: 'vote_average.desc', 'vote_count.gte': 1000 } : { sort_by: 'vote_average.desc', 'vote_count.gte': 300, without_genres: NOT_SHOWS }; },
    cin: function (r, ctx) {
      var now = r.id === 'cin:now';
      return { region: REGION, with_release_type: '2|3', sort_by: 'popularity.desc',
        'release_date.gte': now ? addDays(ctx.today, -42) : addDays(ctx.today, 1), 'release_date.lte': now ? ctx.today : addDays(ctx.today, 120) };
    }
  };
  function gid(id, g) { return g ? id + '#' + g.key : id; }
  function withGenre(calls, g, ctx) {
    if (!g) return calls;
    return calls.map(function (r) {
      if (r.details) return r;
      var ids = g[r.type]; if (!ids) return null;   // horror, romance: films only
      var kind = r.id.split(':')[0], q = {}, path = r.path, k;
      if (/^\/discover\//.test(path)) { for (k in r.query) q[k] = r.query[k]; }
      else if (BY_GENRE[kind]) { path = '/discover/' + r.type; q = BY_GENRE[kind](r, ctx); q.language = r.query.language; }
      else return null;   // a list with no genre and no /discover twin (none today): nothing to show for a genre
      q.with_genres = ids.join('|');
      return { id: gid(r.id, g), path: path, type: r.type, query: q };
    }).filter(Boolean);
  }
  function plain0(chip, ctx) {
    if (chip === 'new') { var all = []; PROVIDERS.forEach(function (p) { all.push(newOn(p.key, 'tv', ctx), newOn(p.key, 'movie', ctx)); }); return all; }
    if (BY_KEY[chip]) return [newOn(chip, 'tv', ctx), newOn(chip, 'movie', ctx), popularOn(chip, 'tv', ctx), popularOn(chip, 'movie', ctx)]
      .concat(allTypes(ctx).map(function (t) { return allOn(chip, t, ctx); }));
    if (chip === 'pop') return [req('trend:movie', '/trending/movie/week', 'movie', {}, ctx.lang), req('trend:tv', '/trending/tv/week', 'tv', {}, ctx.lang)];
    if (chip === 'cin') return [cinemaNow(ctx), cinemaSoon(ctx)];
    if (chip === 'series') {
      var calls = PROVIDERS.map(function (p) { return premieresOn(p.key, ctx); });
      return calls.concat(PROVIDERS.map(function (p) { return newOn(p.key, 'tv', ctx); }), [premieres(ctx)]);
    }
    if (chip === 'soon') return [cinemaSoon(ctx)].concat(soonCalls(ctx), [cinemaNow(ctx)]);
    if (chip === 'top') return [req('top:movie', '/movie/top_rated', 'movie', {}, ctx.lang), req('top:tv', '/tv/top_rated', 'tv', {}, ctx.lang)];
    if (chip === 'gems') return [
      req('gems:movie', '/discover/movie', 'movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 300, 'vote_count.lte': 3000, 'vote_average.gte': 7.4 }, ctx.lang),
      req('gems:tv', '/discover/tv', 'tv', { sort_by: 'vote_average.desc', 'vote_count.gte': 150, 'vote_count.lte': 1500, 'vote_average.gte': 7.8, without_genres: NOT_SHOWS }, ctx.lang)
    ];
    return [];
  }
  /** The series of "În curând" (Romania's and the other countries' answers together), most popular first. */
  function soonSeries(res, g) {
    var seen = {}, all = [];
    [SOON].concat(ABROAD.map(function (r) { return SOON + '@' + r; })).forEach(function (id) {
      paged(res, gid(id, g)).forEach(function (e) { if (!seen[e.c.id]) { seen[e.c.id] = 1; all.push(e); } });
    });
    return all.sort(function (a, b) { return b.pop - a.pop; });
  }
  /** Calls that need the first answers: the next episode (and service) of the series in "În curând". */
  function followUps(chip, res, ctx) {
    if (chip !== 'soon') return [];
    return soonSeries(res, genre(ctx.genre)).slice(0, SOON_DETAILS * Math.max(1, Math.min(MAX_PAGES, (ctx.more && ctx.more.soon) | 0))).map(function (e) {
      return { id: 'tvd:' + e.c.tmdbId, path: '/tv/' + e.c.tmdbId, type: 'tv', details: true, query: { language: ctx.lang || 'ro-RO', append_to_response: 'watch/providers' } };
    });
  }

  // ---------- answers ----------
  /** A list answer as kept by the app: [{c: suggestion, pop: TMDB popularity, rel: first release date}], titles with a poster only. */
  function parse(r, data) {
    return ((data && data.results) || []).map(function (x) {
      var c = R.fromTmdb(x, r.type); if (!c || !c.poster) return null;
      var s = R.slim(c); if (s.overview) s.overview = s.overview.slice(0, 300);
      return { c: s, pop: typeof x.popularity === 'number' ? x.popularity : 0, rel: isDate(x.release_date) ? x.release_date : isDate(x.first_air_date) ? x.first_air_date : null };
    }).filter(Boolean).slice(0, 20);
  }
  function episode(x) { return x && isDate(x.air_date) ? { date: x.air_date, s: x.season_number || null, e: x.episode_number || null } : null; }
  /** A series' details answer, as "În curând" needs it: {next: {date, s, e}, prov: our service that has it in Romania,
   *  or one of ours asked about in another country that has it there, here: 1 when prov has it in Romania (Netflix,
   *  asked about in the US, then says plain "Netflix")}. A service sold here comes before Netflix here, then abroad. */
  function parseDetails(d, ids) {
    var all = (d && d['watch/providers'] && d['watch/providers'].results) || {}, prov = null, here = null;
    var ro = ((all[REGION] && all[REGION].flatrate) || []).map(function (x) { return keyOf(ids, x.provider_id, x.provider_name); }).filter(Boolean);
    ro.some(function (k) { if (!BY_KEY[k].region) prov = k; return !!prov; });
    if (!prov && ro.length) prov = ro[0];
    if (prov) here = 1;
    else PROVIDERS.some(function (p) {
      return p.region && ((all[p.region] && all[p.region].flatrate) || []).some(function (x) { if (p.ids.indexOf(x.provider_id) >= 0) prov = p.key; return !!prov; });
    });
    var out = { next: episode(d && d.next_episode_to_air), prov: prov };
    if (here && BY_KEY[prov].region) out.here = 1;
    return out;
  }
  function copy(c) { var o = {}; for (var k in c) o[k] = c[k]; return o; }
  /** A suggestion of a genre: one of its genre keys is the genre's. */
  function fits(c, g) { return (c.genres || []).some(function (k) { return g.keys.indexOf(String(k)) >= 0; }); }

  /**
   * The page of a category: {rows: [{name, p, ids}], items: {id: suggestion}}. Each suggestion also has
   * dsrc ({t: newOn|on|popular|popularNow|cinema|cinemaOn|episodeOn|top|gem|premiere, p, here, date, s, e}: what the big picture says
   * about it), prov (its service, or "cin"), date (a coming date, for the badge) and note (newSeries|newEpisodes|film|{s}).
   * A title shows once on a page. res: {call id: parsed answer}.
   */
  function byName(x) { return String(x.e.c.name || '').toLowerCase(); }
  /** The order of "Toate" when films and series are shown together (each list comes from TMDB in that order already). */
  var ALL_ORDER = {
    pop: function (a, b) { return b.e.pop - a.e.pop; },
    'new': function (a, b) { var x = a.e.rel || '', y = b.e.rel || ''; return x < y ? 1 : x > y ? -1 : b.e.pop - a.e.pop; },
    top: function (a, b) { return ((b.e.c.vote || 0) - (a.e.c.vote || 0)) || ((b.e.c.votes || 0) - (a.e.c.votes || 0)); },
    az: function (a, b) { var x = byName(a), y = byName(b); return x < y ? -1 : x > y ? 1 : 0; }
  };
  function rows(chip, res, ctx) {
    var items = {}, out = [], G = genre(ctx.genre);
    function at(id) { return paged(res, gid(id, G)); }   // the answer asked for the genre chosen, if any, with its further pages
    /** again: a title already in another list of the page is listed here too ("Toate pe X" has everything; the title
     *  keeps what the first list said about it) */
    function add(name, p, list, again) {
      var ids = [];
      list.forEach(function (x) {
        if (!x || !x.e || (G && !fits(x.e.c, G))) return;
        if (items[x.e.c.id]) { if (again && ids.indexOf(x.e.c.id) < 0) ids.push(x.e.c.id); return; }
        var c = copy(x.e.c); c.dsrc = x.src;
        if (x.src.p) c.prov = x.src.p;
        if (x.src.date && (x.src.t === 'cinemaOn' || x.src.t === 'episodeOn')) c.date = x.src.date;   // the badge is for coming dates
        c.note = x.note || null;
        items[c.id] = c; ids.push(c.id);
      });
      if (ids.length) out.push({ name: name, p: p || null, ids: ids });
    }
    function fresh(e) { return !!e.rel && e.rel >= addDays(ctx.today, -PREMIERE_DAYS); }
    function seriesNote(e) { return fresh(e) ? 'newSeries' : 'newEpisodes'; }
    /** Answers of several calls, most popular first; a title found twice keeps the first service it was found on. */
    function merged(calls, src) {
      var all = [], seen = {};
      calls.forEach(function (k) {
        at(k[0]).forEach(function (e) {
          if (seen[e.c.id]) return; seen[e.c.id] = 1;
          all.push({ e: e, src: src(k[1]), note: k[2] === 'tv' ? seriesNote(e) : k[2] === 'movie' ? 'film' : null });
        });
      });
      return all.sort(function (a, b) { return b.e.pop - a.e.pop; });
    }
    function plain(id, src) { return at(id).map(function (e) { return { e: e, src: src(e) }; }); }
    function comingToCinemas() {
      return at('cin:soon').filter(function (e) { return e.rel && e.rel > ctx.today; })
        .map(function (e) { return { e: e, src: { t: 'cinemaOn', p: 'cin', date: e.rel } }; })
        .sort(function (a, b) { return a.e.rel < b.e.rel ? -1 : a.e.rel > b.e.rel ? 1 : 0; });
    }
    if (chip === 'new') {
      add('newShows', null, merged(HERE_FIRST.map(function (p) { return [cid('new', p.key, 'tv'), p.key, 'tv']; }), function (p) { return { t: 'newOn', p: p }; }));
      add('newMovies', null, merged(HERE_FIRST.map(function (p) { return [cid('new', p.key, 'movie'), p.key, 'movie']; }), function (p) { return { t: 'newOn', p: p }; }));
    } else if (BY_KEY[chip]) {
      add('newOn', chip, merged([[cid('new', chip, 'tv'), chip, 'tv'], [cid('new', chip, 'movie'), chip, 'movie']], function (p) { return { t: 'newOn', p: p }; }));
      add('popularOn', chip, merged([[cid('pop', chip, 'tv'), chip], [cid('pop', chip, 'movie'), chip]], function (p) { return { t: 'on', p: p }; }));
      var ao = allOpts(ctx), both = ao.type === 'all', total = 0, known = false, seenAll = {}, every = [];
      allTypes(ctx).forEach(function (t) {
        var id = allId(chip, t, ao.sort), n = res['n:' + gid(id, G)];
        if (typeof n === 'number') { total += n; known = true; }
        at(id).forEach(function (e) {
          if (seenAll[e.c.id]) return; seenAll[e.c.id] = 1;
          every.push({ e: e, src: { t: 'on', p: chip }, note: both ? (t === 'movie' ? 'film' : 'series') : null });
        });
      });
      add('allOn', chip, every.sort(ALL_ORDER[ao.sort]), true);
      out.forEach(function (r) { if (r.name === 'allOn' && known) r.total = total; });
    } else if (chip === 'series') {
      // first shown lately on our services; then older series with new episodes; then new series anywhere else
      var newOnOurs = function (p) { return { t: 'newOn', p: p }; };
      add('premieresOn', null, merged(HERE_FIRST.map(function (p) { return [cid('prem', p.key, 'tv'), p.key, 'tv']; }), newOnOurs).filter(function (x) { return fresh(x.e); }));
      add('returning', null, merged(HERE_FIRST.map(function (p) { return [cid('new', p.key, 'tv'), p.key, 'tv']; }), newOnOurs).filter(function (x) { return !fresh(x.e); }));
      add('premieres', null, at('prem:tv').filter(fresh).map(function (e) { return { e: e, src: { t: 'premiere', date: e.rel }, note: 'newSeries' }; }));
    } else if (chip === 'pop') {   // with a genre: popular now (TMDB has this week's only without a genre)
      add(G ? 'popMovies' : 'trendMovies', null, plain('trend:movie', function () { return { t: G ? 'popularNow' : 'popular' }; }));
      add(G ? 'popShows' : 'trendShows', null, plain('trend:tv', function () { return { t: G ? 'popularNow' : 'popular' }; }));
    } else if (chip === 'cin') {
      add('inCinema', null, plain('cin:now', function () { return { t: 'cinema', p: 'cin' }; }));
      add('cinemaSoon', null, comingToCinemas());
    } else if (chip === 'soon') {
      var series = soonSeries(res, G).map(function (e) {
        var d = res['tvd:' + e.c.tmdbId], n = d && d.next;
        if (!n || !(n.date > ctx.today)) return null;
        var src = { t: 'episodeOn', date: n.date, s: n.s, e: n.e }; if (d.prov) src.p = d.prov; if (d.here) src.here = 1;
        return { e: e, src: src, note: n.e === 1 && n.s ? { s: n.s } : 'newEpisodes' };
      }).filter(Boolean);
      add('soon', null, comingToCinemas().concat(series).sort(function (a, b) { return a.src.date < b.src.date ? -1 : a.src.date > b.src.date ? 1 : b.e.pop - a.e.pop; }));
      add('inCinema', null, plain('cin:now', function () { return { t: 'cinema', p: 'cin' }; }));
    } else if (chip === 'top') {
      add('topMovies', null, plain('top:movie', function () { return { t: 'top' }; }));
      add('topShows', null, plain('top:tv', function () { return { t: 'top' }; }));
    } else if (chip === 'gems') {
      add('gemsMovies', null, plain('gems:movie', function () { return { t: 'gem' }; }));
      add('gemsShows', null, plain('gems:tv', function () { return { t: 'gem' }; }));
    }
    return { rows: out, items: items };
  }

  // ---------- a title's page ----------
  var NAMES = [[/^amazon prime video$/i, 'Prime Video'], [/^disney plus$/i, 'Disney+'], [/^apple tv plus$/i, 'Apple TV+'], [/^max$/i, 'HBO Max'],
    [/^amazon video$/i, 'Amazon'], [/^google play movies$/i, 'Google Play']];
  function cleanName(n) { n = String(n || '').trim(); for (var i = 0; i < NAMES.length; i++) if (NAMES[i][0].test(n)) return NAMES[i][1]; return n; }
  /** Where a title can be watched in Romania (TMDB's "watch/providers", from JustWatch): {sub: [{name, key, region}],
   *  free: [...], buy: [...]} (with a subscription, free, to buy or rent), or null when nothing is listed. One of our
   *  services asked about in another country is added to sub with that country (region: 'US') when it has the title and
   *  is not listed here already (Netflix here stays plain "Netflix"). */
  function where(wp, ids) {
    var all = (wp && wp.results) || {}, r = all[REGION] || {};
    function names(lists, max) {
      var seen = {}, out = [];
      lists.forEach(function (l) {
        (l || []).slice().sort(function (a, b) { return (a.display_priority || 0) - (b.display_priority || 0); }).forEach(function (x) {
          var name = cleanName(x && x.provider_name); if (!name || seen[name.toLowerCase()]) return;
          seen[name.toLowerCase()] = 1; out.push({ name: name, key: keyOf(ids, x.provider_id, x.provider_name) });
        });
      });
      return out.slice(0, max);
    }
    var sub = names([r.flatrate], 5), free = names([r.free, r.ads], 3), buy = names([r.buy, r.rent], 4);
    PROVIDERS.forEach(function (p) {
      if (!p.region || (r.flatrate || []).some(function (x) { return keyOf(ids, x.provider_id, x.provider_name) === p.key; })) return;
      var there = (all[p.region] && all[p.region].flatrate) || [];
      if (there.some(function (x) { return p.ids.indexOf(x.provider_id) >= 0; })) sub.push({ name: p.name, key: p.key, region: p.region });
    });
    return sub.length || free.length || buy.length ? { sub: sub, free: free, buy: buy } : null;
  }

  // ---------- dates ----------
  var MONTHS = {
    ro: ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  };
  /** "19 dec" / "19 decembrie" (Romanian), "Dec 19" / "December 19" (English). */
  function dayMonth(iso, lang, long) {
    if (!isDate(iso)) return '';
    var m = +iso.slice(5, 7) - 1, d = +iso.slice(8, 10), en = lang === 'en', name = MONTHS[en ? 'en' : 'ro'][m];
    if (!long) name = name.slice(0, 3);
    return en ? name + ' ' + d : d + ' ' + name;
  }

  var api = { CHIPS: CHIPS, PROVIDERS: PROVIDERS, GENRES: GENRES, genre: genre, QUERY_FIELDS: QUERY_FIELDS, REGION: REGION, provider: provider, providerIds: providerIds, keepProviders: keepProviders,
    plan: plan, ROW_CALLS: ROW_CALLS, MAX_PAGES: MAX_PAGES, maxPages: maxPages, ALL_TYPES: ALL_TYPES, ALL_SORTS: ALL_SORTS, allOpts: allOpts, followUps: followUps, parse: parse, parseDetails: parseDetails, rows: rows, where: where, dayMonth: dayMonth, addDays: addDays, regionOf: regionOf };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.discover = api; }
})(this);

// ===== core/src/cinema.js
/* "Cinema Craiova" (in "Descoperă", 2026-12-22): what runs in the city's three cinemas, at what time, and what comes next,
 * from the cinemas' own programme pages (Inspire and Cineplexx answer JSON without a key), joined with TMDB (the
 * English name, the pictures) and IMDb (the rating). Not personal: only a cinema's number and a day go out.
 *
 * Plain data in, plain data out (no network, no store): the app asks (webos/app/js/cinema.js), the TV's service or the
 * iPhone fetches the addresses made here and nothing else. Neither programme is a documented service: an answer that does
 * not look as expected throws, so the app says the programme could not be read instead of showing an empty cinema.
 *
 * A parsed answer is small, because a week of them is kept on the TV: {films: {key: facts}, ses: [[key, 'HH:MM', format]]}.
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;

  var CINEMAS = [
    { key: 'ie', name: 'Inspire Electroputere', short: 'Electroputere', color: '#ff5a5f', id: 3 },
    { key: 'im', name: 'Inspire Mercur', short: 'Inspire Mercur', color: '#ff9f43', id: 1 },
    { key: 'cx', name: 'Cineplexx', short: 'Cineplexx', color: '#4aa8ff', id: 1196 }
  ];
  var BY_KEY = {}; CINEMAS.forEach(function (c) { BY_KEY[c.key] = c; });
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function cinema(key) { return has(BY_KEY, key) ? BY_KEY[key] : null; }
  var DAYS = 7;              // today and the next six
  var SOON_DAYS = 180;       // "În curând" looks this far ahead
  var INSPIRE = 'https://inspirecinema.ro/api', CINEPLEXX = 'https://app.cineplexx.ro/api';

  function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function dateOf(s) { s = String(s || '').slice(0, 10); return isDate(s) ? s : null; }
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function daysFrom(today) { var out = []; for (var i = 0; i < DAYS; i++) out.push(addDays(today, i)); return out; }
  /** Day and hour in Romania, whatever the device's own time zone: {date: '2026-12-22', time: '19:05'}. */
  function roNow(ms) {
    var d = new Date(ms), y = d.getUTCFullYear();
    function lastSunday(month) { var x = new Date(Date.UTC(y, month + 1, 0, 1)); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x.getTime(); }
    var summer = ms >= lastSunday(2) && ms < lastSunday(9), iso = new Date(ms + (summer ? 3 : 2) * 3600e3).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }

  // ---------- what to ask ----------
  /** The address of an answer: what = a cinema's key (its programme on `date`), 'soonI' or 'soonC' (what Inspire and
   *  Cineplexx announce). null for anything else: the service opens only these. base: other hosts, for the tests. */
  function url(what, date, base) {
    var i = (base && base.inspire) || INSPIRE, c = (base && base.cineplexx) || CINEPLEXX;
    if (what === 'soonI') return i + '/movie/getMoviesByType?type=IN_CURAND';
    if (what === 'soonC') return c + '/v2/movies/coming-soon?location=all';
    var k = cinema(what); if (!k || !isDate(date)) return null;
    return what === 'cx' ? c + '/v1/cinemasweb/' + k.id + '/movies?date=' + date : i + '/event/getEventsByDate?cinemaId=' + k.id + '&date=' + date;
  }

  // ---------- titles ----------
  var TAIL = /[\s,(\-]*\b(3D|2D|4DX|MX4D|IMAX|VIP\+?|DUB|SUB|DUBLAT|SUBTITRAT|ATMOS|Relansare|REC)\)?\s*$/i;
  /** A film's name without what the cinemas add to it: "Avengers: Doomsday VIP+ 3D" → "Avengers: Doomsday". */
  function cleanTitle(s) {
    var t = String(s || '').replace(/\s+/g, ' ').trim().replace(/^\+ROU\s+/, ''), was;
    do { was = t; t = t.replace(TAIL, '').trim(); } while (t !== was && t);
    return t || was;
  }
  function keyOf(title) { return R.norm(title) || String(title || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  var GENRES = { actiune: 28, aventura: 12, animatie: 16, comedie: 35, crima: 80, politist: 80, documentar: 99, drama: 18, familie: 10751, fantastic: 14, fantasy: 14, istoric: 36,
    horror: 27, groaza: 27, muzical: 10402, muzica: 10402, mister: 9648, romantic: 10749, dragoste: 10749, romance: 10749, sf: 878, thriller: 53, razboi: 10752, western: 37 };
  function plain(s) { var t = String(s || '').toLowerCase(); return (t.normalize ? t.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : t).trim(); }
  function genres(list) { return R.genreKeys(list.map(function (x) { return has(GENRES, plain(x)) ? GENRES[plain(x)] : null; }).filter(Boolean)); }
  /** Theatre, opera, ballet, concerts: shown as they are; TMDB would answer with a film of the same name. */
  function isEvent(type, list) { return (!!type && plain(type) !== 'film') || list.some(function (x) { return /opera|balet|concert|transmisiune|teatru|spectacol/.test(plain(x)); }); }
  function https(s) { s = String(s || ''); return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : null; }
  function youtube(s) { var m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/.exec(String(s || '')); return m ? R.ytKey(m[1]) : null; }
  function names(s, n) { return (Array.isArray(s) ? s : String(s || '').split(',')).map(function (x) { return String((x && x.name) || (typeof x === 'string' ? x : '')).trim(); }).filter(Boolean).slice(0, n); }
  function put(o, k, v) { if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) o[k] = v; }

  // ---------- the answers ----------
  /** The film of an Inspire event or announcement. t name, rel release, first shown from, run minutes, g genres… */
  function inspireFilm(m) {
    var f = { t: cleanTitle(m.original_title || m.title) }, gs = String(m.genre || '').split(',').filter(Boolean);
    put(f, 'rel', dateOf(m.release_date)); put(f, 'from', dateOf(m.cinema_date));
    put(f, 'run', +m.length > 0 ? +m.length : null); put(f, 'g', genres(gs));
    put(f, 'poster', https(m.poster)); put(f, 'big', https(m.poster_large)); put(f, 'yt', youtube(m.trailer));
    put(f, 'text', R.stripHtml(m.synopsis)); put(f, 'dir', names(m.directors, 2)); put(f, 'cast', names(m.actors, 5));
    if (isEvent(m.type, gs)) f.ev = 1;
    return f;
  }
  function cineplexxFilm(m) {
    var orig = cleanTitle(m.titleOriginalCalculated || m.titleCalculated || m.title), ro = cleanTitle(m.titleCalculated || m.title), f = { t: orig }, gs = Array.isArray(m.genres) ? m.genres : [];
    if (ro && keyOf(ro) !== keyOf(orig)) f.ro = ro;
    put(f, 'rel', dateOf(m.openingDate) || dateOf(m.startDate)); put(f, 'run', +m.runTime > 0 ? +m.runTime : null); put(f, 'g', genres(gs));
    put(f, 'cxp', https(String(m.posterImage || '').replace(/ /g, '%20')));
    var a = R.stripHtml(m.descriptionShortCalculated) || '', b = R.stripHtml(m.descriptionCalculated) || '';
    // the short text is often only the beginning of the sentence the long one goes on with
    put(f, 'roText', !a || b.indexOf(a) >= 0 ? b : !b || a.indexOf(b) >= 0 ? a : /^[a-zăâîșşțţ]/.test(b) ? a + ' ' + b : b);
    put(f, 'dir', names(m.directors, 2)); put(f, 'cast', names(m.actors, 5));
    if (isEvent(null, gs)) f.ev = 1;
    return f;
  }
  /** "3D", "2D Atmos", "MX4D", "VIP+", "3D dublat": the line a showing goes on in the programme. */
  function format(base, tags) { return (tags.special || base) + (tags.atmos ? ' Atmos' : '') + (tags.dub ? ' dublat' : ''); }
  function bad(what) { return new Error('the programme of ' + what + ' did not look as expected'); }
  /** The answer of url(what, …) as {films, ses}; ses is empty for the announcements. */
  function parse(what, data) {
    var films = {}, ses = [];
    function film(f) { var k = keyOf(f.t); if (!k) return null; films[k] = films[k] ? fill(films[k], f) : f; return k; }
    if (what === 'ie' || what === 'im') {
      if (!data || !Array.isArray(data.events)) throw bad('Inspire');
      data.events.forEach(function (e) {
        if (!e || e.id_cinema !== undefined && +e.id_cinema !== cinema(what).id) return;
        var title = String(e.title || e.original_title || ''), time = /^\d{2}:\d{2}$/.test(e.hour || '') ? e.hour : String(e.date || '').slice(11, 16);
        if (!title || !/^\d{2}:\d{2}$/.test(time)) return;
        var k = film(inspireFilm(e));
        if (k) ses.push([k, time, format(e.format === '3D' || /\b3D\b/i.test(title) ? '3D' : '2D', { special: /\bMX4D\b/i.test(title) ? 'MX4D' : /\bVIP\b/i.test(title) ? 'VIP+' : null, dub: /\bDUB/i.test(title) })]);
      });
    } else if (what === 'cx') {
      if (!Array.isArray(data)) throw bad('Cineplexx');
      data.forEach(function (m) {
        if (!m || !Array.isArray(m.sessions)) return;
        var k = null;
        m.sessions.forEach(function (s) {
          var time = String((s && s.showtime) || '').slice(11, 16); if (!/^\d{2}:\d{2}$/.test(time) || (s.cinemaId && +s.cinemaId !== cinema('cx').id)) return;
          var tech = []; (s.technologies || []).forEach(function (x) { tech = tech.concat(x); });
          tech = tech.map(function (x) { return String(x).toUpperCase(); });
          k = k || film(cineplexxFilm(m)); if (!k) return;
          ses.push([k, time, format(tech.indexOf('3D') >= 0 ? '3D' : '2D', { atmos: tech.some(function (x) { return /ATMOS/.test(x); }), dub: tech.indexOf('DUB') >= 0 })]);
        });
      });
    } else if (what === 'soonI') {
      if (!data || !Array.isArray(data.movies)) throw bad('Inspire');
      data.movies.forEach(function (m) { if (m && (m.title || m.original_title)) film(inspireFilm(m)); });
    } else if (what === 'soonC') {
      if (!Array.isArray(data)) throw bad('Cineplexx');
      data.forEach(function (m) {
        if (!m || /^HU\s/.test(String(m.titleCalculated || m.title || '').trim())) return;   // versions with Hungarian dubbing, for other cities
        var where = Array.isArray(m.cinemaIds) ? m.cinemaIds.map(String) : [];
        if (where.length && where.indexOf(String(cinema('cx').id)) < 0) return;   // only in other cities (none yet: announced for all)
        film(cineplexxFilm(m));
      });
    } else throw new Error('unknown programme');
    return { films: films, ses: ses };
  }
  /** One film's facts from two places: what the first lacks comes from the second. */
  function fill(a, b) { var o = {}, k; for (k in b) o[k] = b[k]; for (k in a) o[k] = a[k]; if (!a.ev || !b.ev) delete o.ev; if (a.rel && b.rel && b.rel < a.rel) o.rel = b.rel; return o; }

  // ---------- which TMDB film it is ----------
  /** TMDB's film for a cinema's one, from a /search/movie answer: the same name around the same year; a film shown again
   *  (an old one, well known); else a name that contains the other, in the right year. null when none is sure enough. */
  function pickFilm(ans, f) {
    var list = ((ans && ans.results) || []).filter(function (r) { return r && typeof r.id === 'number' && !r.adult; });
    var k = keyOf(f.t), ro = f.ro ? keyOf(f.ro) : null, year = +String(f.rel || '').slice(0, 4) || null;
    function yearOf(r) { return +String(r.release_date || '').slice(0, 4) || null; }
    function near(r, back) { var y = yearOf(r); return !year || (y ? y >= year - back && y <= year + 1 : false); }
    function same(r) { return [r.title, r.original_title].some(function (t) { var n = keyOf(t); return !!n && (n === k || n === ro); }); }
    function best(l) { return l.sort(function (a, b) { return (b.popularity || 0) - (a.popularity || 0); })[0] || null; }
    var exact = list.filter(same), hit = best(exact.filter(function (r) { return near(r, 2); }));
    if (hit || f.ev) return hit;
    hit = best(exact.filter(function (r) { return (r.vote_count || 0) >= 500; }));
    if (hit) return hit;
    return best(list.filter(function (r) {
      return near(r, 1) && [r.title, r.original_title].some(function (t) { var n = keyOf(t); return n.length >= 6 && k.length >= 6 && (n.indexOf(k) >= 0 || k.indexOf(n) >= 0); });
    }));
  }

  // ---------- the page ----------
  /**
   * What the page shows. data: {days: {date: {cinema key: {at, films, ses}}}, soon: {soonI: {at, films}, soonC: …}};
   * match: {film key: {c: suggestion from TMDB, imdb: 'tt…'} or {none: true}}; ratings: {'tt…': [rating, votes]};
   * now: roNow(). Answers {items: {id: suggestion}, now: [ids], soon: [ids]}. A suggestion has `cine`: {ses: {date: {cinema:
   * [['HH:MM', format], …]}}, at: [cinema keys], first: its first day here (only for a film not out yet), soon, date}.
   */
  function build(data, match, ratings, now) {
    var by = {}, order = [];
    function entry(k, f) {
      var m = match && match[k], id = m && m.c ? m.c.id : 'cn' + k, e = by[id];
      if (!e) { e = by[id] = { id: id, f: f, m: m && m.c ? m : null, ses: {}, at: {}, ann: {}, n: 0, last: null, first: null }; order.push(id); } else if (e.f !== f) e.f = fill(e.f, f);
      return e;
    }
    Object.keys((data && data.days) || {}).sort().forEach(function (date) {
      if (date < now.date || date > addDays(now.date, DAYS - 1)) return;
      CINEMAS.forEach(function (c) {
        var d = data.days[date][c.key]; if (!d) return;
        d.ses.forEach(function (s) {
          var f = d.films[s[0]]; if (!f) return;
          var e = entry(s[0], f), day = e.ses[date] = e.ses[date] || {}; (day[c.key] = day[c.key] || []).push([s[1], s[2]]);
          if (date > now.date || s[1] >= now.time) { e.n++; e.at[c.key] = 1; if (!e.first) e.first = date; }
        });
      });
    });
    [['soonI', ['ie', 'im']], ['soonC', ['cx']]].forEach(function (x) {
      var a = data && data.soon && data.soon[x[0]]; if (!a) return;
      Object.keys(a.films).forEach(function (k) { var e = entry(k, a.films[k]); x[1].forEach(function (c) { e.ann[c] = 1; }); });
    });
    var items = {}, nowIds = [], soonIds = [];
    order.forEach(function (id) {
      var e = by[id], f = e.f, playing = e.n > 0, date = null;
      if (!playing) {
        date = f.rel && f.rel > now.date ? f.rel : f.from && f.from > now.date ? f.from : null;
        if (!date || !Object.keys(e.ann).length || date > addDays(now.date, SOON_DAYS)) return;
      }
      Object.keys(e.ses).forEach(function (d) { Object.keys(e.ses[d]).forEach(function (c) { e.ses[d][c].sort(byTime); }); });
      var c = {}, m = e.m, k; if (m) for (k in m.c) c[k] = m.c[k]; else c = { id: id, src: 'cinema', type: 'movie', name: f.t, original: f.ro || null, year: +String(f.rel || '').slice(0, 4) || null, kind: 'movie', genres: f.g || [], vote: null, votes: 0 };
      if (!c.poster) c.poster = f.poster || f.cxp || null;
      if (!c.backdrop) c.backdrop = f.big || null;
      if (!(c.genres && c.genres.length)) c.genres = f.g || [];
      if (!m) c.overview = f.roText || f.text || null;
      if (f.run) c.runtime = f.run;
      if (f.yt) c.yt = f.yt;
      var where = playing ? e.at : e.ann;
      c.cine = { ses: playing ? e.ses : {}, at: CINEMAS.filter(function (x) { return where[x.key]; }).map(function (x) { return x.key; }) };
      put(c.cine, 'text', f.roText || f.text); put(c.cine, 'dir', f.dir); put(c.cine, 'cast', f.cast);
      if (playing) {
        if (e.first > now.date && f.rel && f.rel > now.date) { c.cine.first = e.first; c.date = e.first; }   // a preview: not out yet
        var r = m && m.imdb && ratings && ratings[m.imdb]; if (r && r[0] > 0) c.imdb = r[0];
        nowIds.push(id);
      } else { c.cine.soon = true; c.cine.date = date; c.date = date; soonIds.push(id); }
      items[id] = c;
    });
    // now: what plays today or tomorrow first, then the most showings; soon: by date
    var tomorrow = addDays(now.date, 1);
    function later(id) { return by[id].first > tomorrow ? 1 : 0; }
    nowIds.sort(function (a, b) { return later(a) - later(b) || by[b].n - by[a].n || order.indexOf(a) - order.indexOf(b); });
    soonIds.sort(function (a, b) { var x = items[a].date, y = items[b].date; return x < y ? -1 : x > y ? 1 : order.indexOf(a) - order.indexOf(b); });
    return { items: items, now: nowIds, soon: soonIds };
  }
  function byTime(a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }
  /** The film's next showings: those left today (at most n), else the first ones of its next day:
   *  {date, list: [[time, cinema key], …]}, or null. One per cinema first, so each cinema with one is named. */
  function next(c, now, n) {
    var ses = (c.cine && c.cine.ses) || {}, days = Object.keys(ses).sort();
    for (var i = 0; i < days.length; i++) {
      if (days[i] < now.date) continue;
      var first = [], rest = [];
      CINEMAS.forEach(function (x) {
        ((ses[days[i]] || {})[x.key] || []).filter(function (s) { return days[i] > now.date || s[0] >= now.time; }).forEach(function (s, j) { (j ? rest : first).push([s[0], x.key]); });
      });
      if (!first.length) continue;
      return { date: days[i], list: first.sort(byTime).concat(rest.sort(byTime)).slice(0, n || 3).sort(byTime) };
    }
    return null;
  }
  var FORMAT_ORDER = [/^3D( dublat)?$/, /^2D( dublat)?$/, /Atmos/, /^MX4D/, /^VIP/];
  function formatRank(f) { for (var i = 0; i < FORMAT_ORDER.length; i++) if (FORMAT_ORDER[i].test(f)) return i; return 9; }
  /** A day of the film: [{key, lines: [{format, times: [{t, past}]}]}], cinemas in their order. */
  function dayOf(c, date, now) {
    var d = ((c.cine && c.cine.ses) || {})[date] || {};
    return CINEMAS.filter(function (x) { return d[x.key]; }).map(function (x) {
      var lines = {}, out = [];
      d[x.key].forEach(function (s) {
        var l = lines[s[1]]; if (!l) { l = lines[s[1]] = { format: s[1], times: [] }; out.push(l); }
        l.times.push({ t: s[0], past: date < now.date || (date === now.date && s[0] < now.time) });
      });
      out.sort(function (a, b) { return formatRank(a.format) - formatRank(b.format) || (a.format < b.format ? -1 : 1); });
      return { key: x.key, lines: out };
    });
  }
  /** "În curând" in half-months: [{from, to, ids}], from and to being the first and the last day of the films in it. */
  function groups(ids, items) {
    var out = [], cur = null;
    ids.forEach(function (id) {
      var d = items[id].date, k = d.slice(0, 7) + (+d.slice(8) < 15 ? 'a' : 'b');
      if (!cur || cur.k !== k) { cur = { k: k, from: d, to: d, ids: [] }; out.push(cur); }
      cur.to = d; cur.ids.push(id);
    });
    return out.map(function (x) { return { from: x.from, to: x.to, ids: x.ids }; });
  }

  var api = { CINEMAS: CINEMAS, cinema: cinema, DAYS: DAYS, roNow: roNow, addDays: addDays, daysFrom: daysFrom, url: url, cleanTitle: cleanTitle, keyOf: keyOf, parse: parse, pickFilm: pickFilm,
    build: build, next: next, dayOf: dayOf, groups: groups };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.cinema = api; }
})(this);

// ===== core/src/stats.js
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

// ===== core/src/search.js
/* "Caută" (2026-12-13, variant B: a magnifier at the top, next to the profile): one search over the titles on the stick
 * and over TMDB (films and series, anime included), as the letters are typed.
 *  - the stick answers at once and offline: its titles' names, and the names their pictures were found under;
 *  - TMDB answers what is not on the stick (one /search/multi call per pause in typing), with the household's key;
 *  - the last searches of a profile are kept on the device (never on the stick).
 * Words match from their start, so "spy" finds "SPY x FAMILY" and "Bridge of Spies", accents and case do not count
 * ("pădure" finds "Padure"), and letters typed without the spaces still find the title ("spyx" → "SPY x FAMILY"). */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;
  var MAX_QUERY = 60, MAX_RECENT = 6, MAX_NET = 20;

  /** Comparable form keeping the words apart: lower case, no accents, letters and digits only. */
  function norm(s) {
    var t = String(s == null ? '' : s).toLowerCase();
    if (t.normalize) t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    t = t.replace(/[şș]/g, 's').replace(/[ţț]/g, 't').replace(/&/g, ' and ').replace(/['’`]/g, '');
    return t.replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
  }
  /** norm() of names, kept: the stick's titles are matched again at every letter (on an old TV, with a big library). */
  var NORMED = {}, nNormed = 0;
  function normed(s) {
    if (s == null || s === '') return '';
    var k = String(s), v = NORMED[k];
    if (v === undefined) { if (++nNormed > 20000) { NORMED = {}; nNormed = 1; } v = NORMED[k] = norm(k); }
    return v;
  }
  /** The text typed, as it is searched for ('' when there is nothing to search). */
  function clean(q) { return String(q == null ? '' : q).replace(/\s+/g, ' ').replace(/^\s+/, '').slice(0, MAX_QUERY); }

  /** How well a name matches (lower is better), or -1: 0 the whole name, 1 its start, 2 the start of a later word,
   *  3 the letters without their spaces, from the start of a word (3 letters or more). */
  function score(name, q) { return scoreNorm(norm(name), q); }
  function scoreNorm(n, q) {
    if (!n || !q) return -1;
    if (n === q) return 0;
    if (n.indexOf(q) === 0) return 1;
    if ((' ' + n).indexOf(' ' + q) >= 0) return 2;
    // typed without the spaces: from the start of a word on ("spyx", "xfamily"), never from the middle of one
    var cq = q.replace(/ /g, ''), words = n.split(' ');
    if (cq.length < 3) return -1;
    for (var i = 0; i < words.length; i++) if (words.slice(i).join('').indexOf(cq) === 0) return 3;
    return -1;
  }
  /** The titles on the stick matching the text, best first: [{t (the library title), score}]. metaOf(key): what was
   *  found about a title (its name there may differ from the folder's). */
  function stick(lib, metaOf, query, max) {
    var q = norm(clean(query)); if (!q) return [];
    var out = [];
    Object.keys((lib && lib.titles) || {}).forEach(function (k) {
      var t = lib.titles[k], m = metaOf ? metaOf(t.key) : null, best = -1;
      [t.title, m && m.name, m && m.original].forEach(function (n) { var s = scoreNorm(normed(n), q); if (s >= 0 && (best < 0 || s < best)) best = s; });
      if (best >= 0) out.push({ t: t, score: best, n: normed(t.title) });
    });
    out.sort(function (a, b) { return a.score - b.score || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0); });
    return out.slice(0, max || 40).map(function (x) { return { t: x.t, score: x.score }; });
  }

  /** The TMDB call for the text (titles in English, like everywhere else in the app), or null. */
  function request(query) {
    var q = clean(query).replace(/\s+$/, '');
    if (!norm(q)) return null;
    return { path: '/search/multi', query: { query: q, language: 'en-US', include_adult: 'false', page: 1 } };
  }
  /** TMDB's answer as suggestions, in its order: films and series only (no people), without the ones on the stick
   *  (onStick(c) → truthy; they are shown from the stick) and without the nameless or unknown ones with no picture. */
  function fromTmdb(answer, onStick, max) {
    var seen = {}, out = [];
    ((answer && answer.results) || []).forEach(function (r) {
      if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv')) return;
      var c = R.fromTmdb(r, r.media_type);
      if (!c || seen[c.id] || (!c.poster && !(c.votes >= 20)) || (onStick && onStick(c))) return;
      seen[c.id] = 1; out.push(c);
    });
    return out.slice(0, max || MAX_NET);
  }

  /** The last searches with this one first (one per text, accents and case aside). */
  function remember(list, query) {
    var q = clean(query).replace(/\s+$/, ''), k = norm(q);
    var rest = (Array.isArray(list) ? list : []).filter(function (x) { return typeof x === 'string' && norm(x) && norm(x) !== k; });
    return (k ? [q] : []).concat(rest).slice(0, MAX_RECENT);
  }

  var api = { norm: norm, clean: clean, score: score, stick: stick, request: request, fromTmdb: fromTmdb, remember: remember, MAX_RECENT: MAX_RECENT, MAX_QUERY: MAX_QUERY };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.search = api; }
})(this);

// ===== webos/app/js/i18n.js
/* UI strings in Romanian (the default) and English. The language is chosen per device in Settings (hh.settings.lang)
 * and applies after the app restarts. Subtitles keep their own language choice. */
var RO = {
  neNew: 'Episod nou', neNewN: '{n} episoade noi', neNew1: '1 episod nou', neBell: 'Notificări', neAutoTitle1: 'Ai un episod nou', neAutoTitleN: 'Ai {n} episoade noi',
  neItem: 'Episod nou: {title} {ep}', neArrived: 'A apărut pe stick: {title} {ep}', neNotOnStick: 'încă nu e pe stick', neLast30: 'ultimele 30 de zile',
  neAiredToday: 'a apărut azi, {time}', neAiredYesterday: 'a apărut ieri', neAiredDays: 'a apărut acum {n} zile', neDaysAgo: 'acum {n} zile', neToday: 'azi', neYesterday: 'ieri',
  neAutoFoot: 'Dispare singur în 10 s · OK: îl vezi în Lista mea · Back: închide', neFoot: 'OK pe un episod nou: Lista mea · cele de pe stick: pagina serialului · Back: închide',
  neNothing: 'Nimic nou deocamdată. Aici apar episoadele noi ale serialelor și anime-urilor pe care le urmărești.',
  neRow: 'Episoade noi · de descărcat', neRowHint: 'ale tuturor profilurilor, ca să știi ce să pui pe stick', neFollowedBy: 'urmărit de {names}', neListOf: 'în Lista mea: {names}', neFromList: 'din Lista mea, încă nu e pe stick', neAnd: ' și ',
  neToDownload: 'De descărcat',
  srTitle: 'Caută', srType: 'Scrie un titlu…', srSpace: 'Spațiu', srDel: 'Șterge', srClear: 'Golește',
  srHint: 'Rezultatele apar pe măsură ce scrii: întâi ce e pe stick, apoi ce găsește TMDB. Merg și cifrele de pe telecomandă.',
  srRecent: 'Căutate recent', srPopular: 'Populare săptămâna asta', srOnStick: 'Pe stick', srOnStickHint: 'OK deschide', srNotOnStick: 'Nu e pe stick',
  srNotOnStickHint: 'de pe TMDB · OK: detalii, unde îl vezi, Lista mea', srNothingStick: 'Nimic pe stick cu „{q}”.', srNothing: 'Nimic găsit cu „{q}”.',
  srLooking: 'Caut pe TMDB…', srNoKey: 'Pentru ce nu e pe stick e nevoie de cheia TMDB (tmdb-key.txt în HouseholdPlayer).', srOffline: 'Nu am putut ajunge la TMDB: vezi doar ce e pe stick.',
  srBadKey: 'TMDB nu a acceptat cheia din tmdb-key.txt: vezi doar ce e pe stick.', srKeyUnread: 'Stick-ul nu a răspuns când am citit cheia TMDB: vezi doar ce e pe stick.',
  srFilm: 'Film', srSeries: 'Serial', srAnime: 'Anime', fromSearch: 'Căutare · {name}', srCount1: '1 titlu', srCountN: '{n} titluri',
  statsRow: 'Statisticile tale', statsHint: 'OK deschide tot panoul', statsTitle: 'Statisticile lui {name}', statsAll: 'Tot timpul', statsNr1: 'Nr. 1 în {month}', statsNr1All: 'Nr. 1 din toate timpurile',
  statsWatched: 'timp văzut', statsEps: 'episoade', statsEp1: 'episod', statsMovies: 'filme', statsMovie1: 'film', statsSeasons: 'sezoane terminate', statsSeason1: 'sezon terminat',
  statsTop: 'Top 5', statsGenre: 'Gen preferat', statsHour: 'Ora preferată', statsBinge: 'Maraton', statsBingeDay: 'într-o zi: {day}', statsWeekday: 'Ziua preferată: ',
  statsOfTime: '{n}% din timp', statsMostly: 'mai ales {day}', statsNothingMonth: 'Nimic văzut în {month}.', statsNothing: 'Încă nimic de numărat.',
  statsSince: 'de pe {date}, de când e Filmoteca pe stick', statsSinceAll: 'din {date} până azi', statsMonthNote: 'luna {month}',
  statsEstimate: 'ce s-a văzut înainte de versiunea asta e estimat', statsNoGenre: 'încă necunoscut',
  statsDays: ['duminica', 'lunea', 'marțea', 'miercurea', 'joia', 'vinerea', 'sâmbăta'], statsBack: 'Înapoi',
  forYou: 'Pentru tine', myList: 'Lista mea', addToList: 'Adaugă în listă', removeFromList: 'Scoate din listă', more: 'Mai multe', notInterested: 'Nu mă interesează',
  matchPct: '{n}% pe gustul tău', becauseYouWatched: 'Pentru că ai văzut {name}', alsoWatched: 'ai văzut și {name}',
  likeYourTaste: '{genres}, ca ce-ți place', moviesForYou: 'Filme pe gustul tău', showsForYou: 'Seriale pe gustul tău', animeForYou: 'Anime pe gustul tău',
  notOnStick: 'nu e pe stick', inList: 'în listă', searchingRecs: 'Caut recomandări pentru tine…', refreshingRecs: 'Actualizez recomandările…',
  addedToList: '„{name}” e în Lista mea.', nopeDone: 'Nu-ți mai recomand „{name}”.', removedFromList: 'Am scos „{name}” din listă.',
  arrivedOnStick: 'A apărut pe stick: {name}. L-am scos din Lista mea.',
  recsNoHistory: 'Încă nu ai văzut nimic pe acest profil. Uită-te la un film sau un serial și revino aici.',
  recsNoKey: 'Lipsește cheia TMDB, așa că la filme și seriale nu am ce recomanda. Pune-o în fișierul tmdb-key.txt din folderul HouseholdPlayer de pe stick.',
  recsBadKey: 'TMDB nu a acceptat cheia din tmdb-key.txt. Verifică să fie „API Key” (cea scurtă, de 32 de caractere).',
  recsKeyUnread: 'Stick-ul nu a răspuns când am citit cheia TMDB, așa că la filme și seriale încerc din nou peste o jumătate de oră.',
  recsOffline: 'Nu am putut ajunge la TMDB. Încearcă mai târziu.', recsOfflineOld: 'Nu am putut ajunge la TMDB, așa că arăt recomandările de data trecută.',
  recsNone: 'Nu am găsit recomandări noi. Revino după ce mai vezi ceva.',
  listEmpty: 'Lista ta e goală. În „Pentru tine” sau „Descoperă”, apasă „Adaugă în listă” la ce vrei să descarci.',
  listHint: 'Când îl pui pe stick, iese singur din listă și apare la {kind}.', addedFrom: 'L-ai adăugat din: ', addedToday: 'adăugat azi', addedYesterday: 'adăugat ieri', addedDaysAgo: 'acum {n} zile',
  director: 'Regie: ', createdBy: 'Creat de: ', starring: 'Cu: ', studio: 'Studio: ', partOf: 'Face parte din: ', similar: 'Asemănătoare', likeTitle: 'Asemănător cu {name}',
  seasonsN: '{n} sezoane', seasonOne: '1 sezon', endedL: 'încheiat', runningL: 'încă apar episoade', epsShort: 'ep', minutesShort: 'min',
  loadingDetails: 'Se încarcă…', detailsFailed: 'Nu am putut încărca detaliile.',
  // "Cinema Craiova" (2026-12-22)
  dc_cine: 'Cinema Craiova', dcRow_cineNow: 'Acum în cinema', dcRow_cineSoon: 'În curând', cineAll: 'Toate', cineProgram: 'Program', cineAbout: 'Distribuție și descriere',
  cineToday: 'Azi', cineDays: ['Dum', 'Lun', 'Mar', 'Mie', 'Joi', 'Vin', 'Sâm'], cineNextToday: 'Următorul azi:', cineNextTomorrow: 'Următorul mâine:', cineNextOn: 'Următorul {d}:',
  cineNowSrc: 'În cinema acum', cineN: '{n} cinematografe', cineFrom: 'În cinema din {date}', cineUpdated: 'Program actualizat azi, {time}', cineUpdatedOn: 'Program din {date}, {time}',
  cineOffline: 'Nu am putut citi programul cinematografelor. Verifică internetul, apoi apasă din nou OK pe „Cinema Craiova”.', cineOfflineOld: 'Nu am putut citi programul acum. Ce vezi e din ultima citire.',
  cineOneOff: 'Programul {c} nu a putut fi citit tot acum, poate lipsi ceva.', cineEmpty: 'Nimic aici acum. Alege alt cinema sau altă filă.', cineLoading: 'Citesc programul cinematografelor…', cineNoTimes: 'Nu mai sunt ore anunțate pentru filmul acesta.',
  whereCinema: 'La cinema în Craiova', aboutCinemaL: 'Cinema Craiova', aboutCinema: 'programul vine de pe site-urile Inspire Cinema și Cineplexx (nu sunt parteneri ai aplicației); se cere doar când deschizi categoria.',
  discoverTab: 'Descoperă', dc_new: 'Nou pe streaming', dc_series: 'Seriale noi', dc_pop: 'Populare', dc_cin: 'În cinema', dc_soon: 'În curând', dc_top: 'Top', dc_gems: 'Perle ascunse',
  dcRow_newShows: 'Seriale noi pe streaming', dcRow_newMovies: 'Filme noi pe streaming', dcRow_newOn: 'Nou pe {p}', dcRow_popularOn: 'Populare acum pe {p}',
  dcRow_trendMovies: 'Filme populare săptămâna asta', dcRow_trendShows: 'Seriale populare săptămâna asta', dcRow_popMovies: 'Filme populare acum', dcRow_popShows: 'Seriale populare acum', dcRow_inCinema: 'În cinema acum', dcRow_cinemaSoon: 'Apar curând în cinema',
  dcRow_premieresOn: 'Seriale apărute de curând pe streaming', dcRow_returning: 'Sezoane și episoade noi', dcRow_premieres: 'Alte seriale noi, din ultimele două luni',
  dcSrc_premiere: 'Premieră pe {date}', dcIn_US: 'SUA',
  genAll: 'Gen: Toate', genOn: 'Gen: {g} ✕', genAllLong: 'Toate genurile', genFilmsOnly: 'doar filme', genTitle: 'Alege genul',
  genSub: 'Rămâne ales și când schimbi categoria. OK alege, Înapoi închide.', genEmpty: 'Nu am găsit nimic din genul „{g}” aici. Alege alt gen sau altă categorie.',
  genFilmsOnlyHere: '„{g}” e doar la filme, iar aici sunt doar seriale. Alege altă categorie sau alt gen.',
  dcRow_soon: 'În curând', dcRow_topMovies: 'Cele mai apreciate filme', dcRow_topShows: 'Cele mai apreciate seriale',
  dcRow_gemsMovies: 'Filme mai puțin știute, foarte apreciate', dcRow_gemsShows: 'Seriale mai puțin știute, foarte apreciate',
  dcSrc_newOn: 'Nou pe {p}', dcSrc_on: 'Pe {p}', dcSrc_popular: 'Popular săptămâna asta', dcSrc_popularNow: 'Popular acum', dcSrc_cinema: 'În cinema acum', dcSrc_cinemaOn: 'Apare în cinema pe {date}',
  dcSrc_episodeOn: 'Episod nou pe {p}, pe {date}', dcSrc_episode: 'Episod nou pe {date}', dcSrc_seasonOn: 'Sezonul {s} pe {p}, din {date}', dcSrc_season: 'Sezonul {s}, din {date}',
  dcSrc_top: 'Printre cele mai apreciate pe TMDB', dcSrc_gem: 'Mai puțin știut, dar foarte apreciat', dcSrc_stick: 'Îl ai deja pe stick', dcSeasonDate: 'sezonul {s}, {date}',
  dcNewSeries: 'Serial nou', dcNewEpisodes: 'Episoade noi', dcFilm: 'Film', dcCinema: 'În cinema',
  dcSeries: 'Serial', dcRow_allOn: 'Toate pe {p}', allType_all: 'Filme și seriale', allType_movie: 'Filme', allType_tv: 'Seriale',
  allOrder: 'Ordine: {o}', allSort_pop: 'Populare', allSort_new: 'Cele mai noi', allSort_top: 'Nota cea mai mare', allSort_az: 'Alfabetic (A–Z)',
  allSortTitle: 'Ordinea titlurilor', allSortSub: 'OK alege, Înapoi închide.', allCount_all: '{n} titluri', allCount_movie: '{n} filme', allCount_tv: '{n} seriale',
  onStickBadge: '✓ pe stick', onStickTag: '✓ e pe stick', openOnStick: 'Deschide', fromDiscover: 'Descoperă · {name}',
  dcLoading: 'Caut ce e nou…', dcEmpty: 'Nu am găsit nimic aici acum.', dcNoKey: 'Pentru „Descoperă” e nevoie de cheia TMDB. Pune-o în fișierul tmdb-key.txt din folderul HouseholdPlayer de pe stick.',
  dcKeyUnread: 'Stick-ul nu a răspuns când am citit cheia TMDB. Încerc din nou când revii aici.',
  dcOffline: 'Nu am putut ajunge la TMDB. Încerc din nou când revii aici.', dcOfflineOld: 'Nu am putut ajunge la TMDB, așa că vezi ce am găsit ultima dată.',
  whereSub: 'Cu abonament', whereFree: 'Gratuit', whereBuy: 'De cumpărat sau închiriat', whereNone: 'În România nu e acum pe nicio platformă.', whereAttrib: 'Unde îl vezi: date de la JustWatch, prin TMDB.',
  nextEpisode: 'Episodul următor', nextEpisodeText: 'sezonul {s}, episodul {e} · {date}', lastEpisodeText: 'episod nou pe {date}',
  appName: 'Filmoteca', whoIsWatching: 'Cine se uită?', addProfile: 'Profil nou', continueWatching: 'Continuă vizionarea',
  movies: 'Filme', shows: 'Seriale', anime: 'Anime', resume: 'Continuă', fromStart: 'De la început', next: 'Episodul următor', prev: 'Episodul anterior', prevShort: 'Anterior', nextShort: 'Următorul',
  season: 'Sezonul', episodes: 'Episoade', watchingNow: 'Te uiți la', pausedLbl: 'Pauză', pauseLeft: 'Mai sunt {n} min', pauseAnyKey: 'Apasă orice buton ca să revii', saverOnStick: 'Pe stick-ul vostru', saverOnStickSuffix: ' pe stick', saverContinue: 'Continuă vizionarea', saverNewOn: 'Nou pe {p}', saverPopularOn: 'Popular pe {p}',
  saverLeft: 'Mai ai {n} din {ep}', saverLeftMovie: 'Mai ai {n}', saverNext: 'Urmează {ep}', saverSeries: 'Serial', saverFilm: 'Film', saverNewSeries: 'Serial nou', saverNewEps: 'Episoade noi',
  saverDays: ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă'], saverMonths: ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'],
  nowPlaying: 'Acum', settings: 'Setări', diagnostics: 'Diagnostic', rescan: 'Rescanează biblioteca', rescanShort: 'Rescanează', home: 'Acasă',
  switchProfile: 'Schimbă profilul', saved: 'Salvat', waiting: 'Se așteaptă sincronizarea…', supersededBy: 'Progres mai nou de pe alt dispozitiv păstrat',
  offline: 'Folderul partajat nu răspunde – progresul e păstrat local', subtitles: 'Subtitrări', audio: 'Audio', off: 'Dezactivate',
  setupTitle: 'Configurare', mediaServer: 'Server media (DLNA)', share: 'Folder partajat (SMB/FTP)', save: 'Salvează', cancel: 'Renunță',
  discover: 'Caută automat', testShare: 'Testează accesul', name: 'Nume', avatar: 'Avatar', color: 'Culoare', create: 'Creează', back: 'Înapoi',
  hideFromRow: 'Scoate din Continuă',
  autoScanning: 'Caut episoade noi…', foundOne: 'Am găsit un episod nou.', foundMany: 'Am găsit {n} episoade noi.',
  manageProfiles: 'Gestionează profilurile', done: 'Gata', later: 'Mai târziu',
  editProfileTitle: 'Editează profilul', editProfileSub: 'Schimbă numele, fața sau culoarea. Istoricul rămâne la fel.',
  deleteProfile: 'Șterge profilul', keepProfile: 'Păstrează', deleteProfileQ: 'Ștergi profilul?',
  deleteProfileText: '„{name}” nu mai apare pe niciun dispozitiv. Ce a văzut rămâne salvat pe stick.', profileDeleted: 'Profilul „{name}” a fost șters.',
  extendTitle: 'Amintire: Developer Mode', extendText: 'Pe acest televizor, Developer Mode păstrează Filmoteca cam 41 de zile. Deschide aplicația Developer Mode și apasă EXTEND, ca să nu se șteargă. Istoricul rămâne oricum pe stick.',
  extendDone: 'Am apăsat EXTEND',
  addProfileTitle: 'Adaugă profil', addProfileSub: 'Adaugă un profil pentru altcineva care se uită.',
  unmatched: 'Nepotrivit', emptyLibrary: 'Biblioteca e goală. Apasă „Rescanează”, sus în dreapta.', scanning: 'Se scanează…',
  watched: 'Văzut', markWatched: 'Marchează ca văzut', markUnwatched: 'Marchează ca nevăzut', correct: 'Corectează titlul',
  plainFallback: 'text simplu (stil ASS pierdut)', embeddedNotExposed: 'încorporată – televizorul nu o expune aplicațiilor', embedded: 'încorporată', embeddedFailed: 'Subtitrarea din fișier nu a putut fi citită',
  bitmapSub: 'imagine (PGS/VobSub) – nu poate fi convertită', notOnDlna: 'Fișierul nu apare pe serverul media',
  restart: 'Repornește', startOver: 'De la început', resumeAt: 'Continuă de la', playError: 'Redarea a eșuat',
  skipIntro: 'Sari peste intro', skipRecap: 'Sari peste rezumat', playNow: 'Redă acum', startsIn: 'Începe în',
  stillQ: 'Încă te uiți?', stillWhy: 'Au rulat {n} episoade la rând fără să atingi telecomanda, așa că am oprit aici. Locul tău e salvat.', stillGo: 'Continuă', stillExit: 'Ies din serial', stillAuto: 'Dacă nu răspunde nimeni, ies singur în', upNextShort: 'Urmează:', subSize: 'Mărime', subDelay: 'Decalaj',
  subDelayHint: '+ înseamnă că subtitrarea apare mai târziu, − mai devreme', introMarks: 'Intro',
  details: 'Detalii', episodeN: 'Episodul ', oneAudio: 'O singură pistă audio', audioLocked: 'Televizorul nu permite aplicațiilor să schimbe pista audio pentru acest fișier.',
  track: 'Pista', imdbNote: 'Nota IMDb: ', shareNotSet: 'Folderul partajat nu este configurat', dlnaDown: 'Serverul media nu răspunde', identifying: 'Identificare fișiere', folders: 'foldere',
  noContentDir: 'fără ContentDirectory', noServer: 'Niciun server găsit automat. Introdu URL-ul de descriere (vezi ghidul: Probe-Router.ps1).', discoverFailed: 'Căutarea automată a eșuat',
  items: 'elemente', needServer: 'Configurează cel puțin serverul media.', titlesN: 'titluri', dlnaMatched: 'DLNA potrivite cu SMB', scanUnread: 'nu au răspuns (vezi Diagnostic)', scanFailed: 'Scanare eșuată', pictures: 'Imagini…',
  versions: 'Versiuni', kind: 'Tip', titleL: 'Titlu', year: 'An', episodesL: 'Episod(e) ex. 3 sau 3-4', absoluteL: 'Episod absolut (anime)', correctionNote: 'Corecția se salvează în folderul partajat și apare pe toate dispozitivele.',
  xPlay: 'Test redare DLNA', xCreate: 'Probă scriere: creează', xAnswer: 'Probă: răspunde la cod', xVerify: 'Probă: verifică', xRename: 'Semantică redenumire', xReport: 'Salvează raportul pe stick', xCode: 'Cod probă',
  jsService: 'Serviciu JS', deviceId: 'ID dispozitiv', pendingSaves: 'salvări în așteptare',
  language: 'Limba aplicației', languageHint: 'Doar pe acest televizor. Subtitrările își păstrează alegerea separată.',
  loadMore: 'Încarcă mai multe', noMore: 'Nu mai sunt alte titluri în lista asta.', introSound: 'Sunet la pornire', introSoundHint: 'Gongul scurt de la deschiderea aplicației, doar pe acest televizor.', soundOn: 'Pornit', soundOff: 'Oprit',
  minLeft: ' min rămase', recentlyAdded: 'Adăugate recent', play: 'Redă', episode: ' episod', episodesN: ' episoade', audioAndSubs: 'Audio și subtitrări',
  dlnaUrl: 'URL descriere', useUrl: 'Folosește URL-ul', ftpLocal: 'FTP (doar rețeaua locală)', routerAddr: 'Adresa routerului', shareName: 'Nume partajare / volum', subfolder: 'Subfolder (opțional)', user: 'Utilizator', password: 'Parolă', tvName: 'Numele acestui televizor',
  trailer: 'Trailer', trailerOpening: 'Se deschide trailerul în YouTube…', trailerFailed: 'Nu am putut deschide YouTube pe acest televizor.',
  about: 'Despre', aboutVersion: 'versiunea {v}', aboutSources: 'De unde vin informațiile', aboutNetTitle: 'Ce pleacă pe internet',
  aboutTmdbL: 'Descoperă, Pentru tine și Lista mea', aboutTmdb: 'liste, imagini și descrieri de la TMDB. Acest produs folosește API-ul TMDB, dar nu este aprobat sau certificat de TMDB.',
  aboutWhereL: 'Unde îl vezi', aboutWhere: 'date de la JustWatch, prin TMDB.', aboutAnimeL: 'Anime', aboutAnime: 'recomandări, imagini și descrieri de la AniList.',
  aboutStickL: 'Ce aveți pe stick', aboutStick: 'postere și descrieri de la TVmaze, AniList, Apple iTunes, Wikipedia și Wikidata.', aboutImdbL: 'Note IMDb',
  aboutTrailerL: 'Trailere', aboutTrailer: 'de pe YouTube, așa cum le arată TMDB și AniList; se deschid în aplicația YouTube a televizorului.',
  aboutSkipsL: 'Rezumat, intro și generic', aboutSkips: 'din capitolele fișierului, apoi de la AniSkip (anime), TheIntroDB și IntroDB (seriale), baze de date făcute de comunitate.',
  aboutNet: 'Doar numele titlurilor și categoria aleasă în Descoperă. Când deschizi pagina unui titlu de pe stick, numele lui pleacă o dată, ca să-i găsesc trailerul. Pentru rezumat, intro și generic pleacă, pentru toate episoadele de pe stick deodată, numărul titlului (IMDb sau MyAnimeList) și numerele episoadelor, nu doar ce vă uitați. Fișierele, progresul și ce vă uitați rămân acasă. Un trailer se vede în aplicația YouTube, ca orice alt video de acolo.'
};

var EN = {
  neNew: 'New episode', neNewN: '{n} new episodes', neNew1: '1 new episode', neBell: 'Notifications', neAutoTitle1: 'You have a new episode', neAutoTitleN: 'You have {n} new episodes',
  neItem: 'New episode: {title} {ep}', neArrived: 'Now on the stick: {title} {ep}', neNotOnStick: 'not on the stick yet', neLast30: 'last 30 days',
  neAiredToday: 'aired today, {time}', neAiredYesterday: 'aired yesterday', neAiredDays: 'aired {n} days ago', neDaysAgo: '{n} days ago', neToday: 'today', neYesterday: 'yesterday',
  neAutoFoot: 'Closes by itself in 10 s · OK: see it in My list · Back: close', neFoot: 'OK on a new episode: My list · ones on the stick: the series page · Back: close',
  neNothing: 'Nothing new yet. New episodes of the series and anime you follow show up here.',
  neRow: 'New episodes · to download', neRowHint: 'for every profile, so you know what to put on the stick', neFollowedBy: 'followed by {names}', neListOf: 'in My list: {names}', neFromList: 'from My list, not on the stick yet', neAnd: ' and ',
  neToDownload: 'To download',
  srTitle: 'Search', srType: 'Type a title…', srSpace: 'Space', srDel: 'Delete', srClear: 'Clear',
  srHint: 'Results show as you type: first what is on the stick, then what TMDB finds. The number keys on the remote work too.',
  srRecent: 'Recent searches', srPopular: 'Popular this week', srOnStick: 'On the stick', srOnStickHint: 'OK opens', srNotOnStick: 'Not on the stick',
  srNotOnStickHint: 'from TMDB · OK: details, where to watch, My list', srNothingStick: 'Nothing on the stick for “{q}”.', srNothing: 'Nothing found for “{q}”.',
  srLooking: 'Searching TMDB…', srNoKey: 'Titles not on the stick need the TMDB key (tmdb-key.txt in HouseholdPlayer).', srOffline: 'TMDB could not be reached: only what is on the stick.',
  srBadKey: 'TMDB did not accept the key in tmdb-key.txt: only what is on the stick.', srKeyUnread: 'The stick did not answer when the TMDB key was read: only what is on the stick.',
  srFilm: 'Film', srSeries: 'Series', srAnime: 'Anime', fromSearch: 'Search · {name}', srCount1: '1 title', srCountN: '{n} titles',
  statsRow: 'Your stats', statsHint: 'OK opens the full panel', statsTitle: '{name}\'s stats', statsAll: 'All time', statsNr1: 'No. 1 in {month}', statsNr1All: 'No. 1 of all time',
  statsWatched: 'watched', statsEps: 'episodes', statsEp1: 'episode', statsMovies: 'films', statsMovie1: 'film', statsSeasons: 'seasons finished', statsSeason1: 'season finished',
  statsTop: 'Top 5', statsGenre: 'Favourite genre', statsHour: 'Favourite time', statsBinge: 'Binge', statsBingeDay: 'in one day: {day}', statsWeekday: 'Favourite day: ',
  statsOfTime: '{n}% of the time', statsMostly: 'mostly on {day}', statsNothingMonth: 'Nothing watched in {month}.', statsNothing: 'Nothing to count yet.',
  statsSince: 'since {date}, when Filmoteca went on the stick', statsSinceAll: 'from {date} until today', statsMonthNote: '{month}',
  statsEstimate: 'viewing from before this version is estimated', statsNoGenre: 'not known yet',
  statsDays: ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'], statsBack: 'Back',
  forYou: 'For you', myList: 'My list', addToList: 'Add to list', removeFromList: 'Remove from list', more: 'More', notInterested: 'Not interested',
  matchPct: '{n}% match', becauseYouWatched: 'Because you watched {name}', alsoWatched: 'you also watched {name}',
  likeYourTaste: '{genres}, like what you enjoy', moviesForYou: 'Movies for you', showsForYou: 'TV shows for you', animeForYou: 'Anime for you',
  notOnStick: 'not on the stick', inList: 'in list', searchingRecs: 'Finding recommendations for you…', refreshingRecs: 'Updating recommendations…',
  addedToList: '“{name}” is in My list.', nopeDone: 'I won\'t suggest “{name}” again.', removedFromList: 'Removed “{name}” from the list.',
  arrivedOnStick: 'Now on the stick: {name}. Removed from My list.',
  recsNoHistory: 'This profile has not watched anything yet. Watch a film or a series and come back here.',
  recsNoKey: 'The TMDB key is missing, so there is nothing to suggest for films and series. Put it in tmdb-key.txt in the HouseholdPlayer folder on the stick.',
  recsBadKey: 'TMDB did not accept the key in tmdb-key.txt. Check that it is the “API Key” (the short one, 32 characters).',
  recsKeyUnread: 'The stick did not answer when reading the TMDB key, so films and series will be tried again in half an hour.',
  recsOffline: 'Could not reach TMDB. Try again later.', recsOfflineOld: 'Could not reach TMDB, so these are the recommendations from last time.',
  recsNone: 'No new recommendations found. Come back after watching something else.',
  listEmpty: 'Your list is empty. In “For you” or “Discover”, press “Add to list” on what you want to download.',
  listHint: 'Once it is on the stick, it leaves the list and shows under {kind}.', addedFrom: 'Added from: ', addedToday: 'added today', addedYesterday: 'added yesterday', addedDaysAgo: '{n} days ago',
  director: 'Director: ', createdBy: 'Created by: ', starring: 'Starring: ', studio: 'Studio: ', partOf: 'Part of: ', similar: 'More like this', likeTitle: 'Like {name}',
  seasonsN: '{n} seasons', seasonOne: '1 season', endedL: 'ended', runningL: 'still running', epsShort: 'ep', minutesShort: 'min',
  loadingDetails: 'Loading…', detailsFailed: 'Could not load the details.',
  // "Cinema Craiova" (2026-12-22)
  dc_cine: 'Craiova cinemas', dcRow_cineNow: 'In cinemas now', dcRow_cineSoon: 'Coming soon', cineAll: 'All', cineProgram: 'Showtimes', cineAbout: 'Cast and description',
  cineToday: 'Today', cineDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], cineNextToday: 'Next today:', cineNextTomorrow: 'Next tomorrow:', cineNextOn: 'Next on {d}:',
  cineNowSrc: 'In cinemas now', cineN: '{n} cinemas', cineFrom: 'In cinemas from {date}', cineUpdated: 'Showtimes updated today, {time}', cineUpdatedOn: 'Showtimes from {date}, {time}',
  cineOffline: 'The cinemas\' showtimes could not be read. Check the internet, then press OK on “Craiova cinemas” again.', cineOfflineOld: 'The showtimes could not be read now. What you see is from the last time.',
  cineOneOff: 'Not all of {c}\'s showtimes could be read now, something may be missing.', cineEmpty: 'Nothing here now. Pick another cinema or tab.', cineLoading: 'Reading the cinemas\' showtimes…', cineNoTimes: 'No more showtimes announced for this film.',
  whereCinema: 'In cinemas in Craiova', aboutCinemaL: 'Craiova cinemas', aboutCinema: 'the showtimes come from the Inspire Cinema and Cineplexx websites (not partners of this app); asked only when you open the category.',
  discoverTab: 'Discover', dc_new: 'New on streaming', dc_series: 'New series', dc_pop: 'Popular', dc_cin: 'In cinemas', dc_soon: 'Coming soon', dc_top: 'Top rated', dc_gems: 'Hidden gems',
  dcRow_newShows: 'New series on streaming', dcRow_newMovies: 'New films on streaming', dcRow_newOn: 'New on {p}', dcRow_popularOn: 'Popular now on {p}',
  dcRow_trendMovies: 'Popular films this week', dcRow_trendShows: 'Popular series this week', dcRow_popMovies: 'Popular films now', dcRow_popShows: 'Popular series now', dcRow_inCinema: 'In cinemas now', dcRow_cinemaSoon: 'Coming to cinemas',
  dcRow_premieresOn: 'Just released on streaming', dcRow_returning: 'New seasons and episodes', dcRow_premieres: 'Other new series, last two months',
  dcSrc_premiere: 'Premiered {date}', dcIn_US: 'US',
  genAll: 'Genre: All', genOn: 'Genre: {g} ✕', genAllLong: 'All genres', genFilmsOnly: 'films only', genTitle: 'Pick a genre',
  genSub: 'It stays on when you change category. OK picks, Back closes.', genEmpty: 'Nothing in “{g}” here. Pick another genre or category.',
  genFilmsOnlyHere: '“{g}” is for films only, and this category has only series. Pick another category or genre.',
  dcRow_soon: 'Coming soon', dcRow_topMovies: 'Top rated films', dcRow_topShows: 'Top rated series',
  dcRow_gemsMovies: 'Lesser-known, highly rated films', dcRow_gemsShows: 'Lesser-known, highly rated series',
  dcSrc_newOn: 'New on {p}', dcSrc_on: 'On {p}', dcSrc_popular: 'Popular this week', dcSrc_popularNow: 'Popular now', dcSrc_cinema: 'In cinemas now', dcSrc_cinemaOn: 'In cinemas on {date}',
  dcSrc_episodeOn: 'New episode on {p}, {date}', dcSrc_episode: 'New episode on {date}', dcSrc_seasonOn: 'Season {s} on {p}, from {date}', dcSrc_season: 'Season {s}, from {date}',
  dcSrc_top: 'Among the top rated on TMDB', dcSrc_gem: 'Lesser-known, highly rated', dcSrc_stick: 'Already on the stick', dcSeasonDate: 'season {s}, {date}',
  dcNewSeries: 'New series', dcNewEpisodes: 'New episodes', dcFilm: 'Film', dcCinema: 'In cinemas',
  dcSeries: 'Series', dcRow_allOn: 'All on {p}', allType_all: 'Films and series', allType_movie: 'Films', allType_tv: 'Series',
  allOrder: 'Order: {o}', allSort_pop: 'Popular', allSort_new: 'Newest', allSort_top: 'Highest rated', allSort_az: 'A–Z',
  allSortTitle: 'Order of the titles', allSortSub: 'OK picks, Back closes.', allCount_all: '{n} titles', allCount_movie: '{n} films', allCount_tv: '{n} series',
  onStickBadge: '✓ on the stick', onStickTag: '✓ on the stick', openOnStick: 'Open', fromDiscover: 'Discover · {name}',
  dcLoading: 'Looking for what is new…', dcEmpty: 'Nothing here right now.', dcNoKey: 'Discover needs the TMDB key. Put it in tmdb-key.txt in the HouseholdPlayer folder on the stick.',
  dcKeyUnread: 'The stick did not answer when the TMDB key was read. I will try again when you come back here.',
  dcOffline: 'TMDB could not be reached. I will try again when you come back here.', dcOfflineOld: 'TMDB could not be reached, so this is what was found last time.',
  whereSub: 'With a subscription', whereFree: 'Free', whereBuy: 'To buy or rent', whereNone: 'Not on any service in Romania right now.', whereAttrib: 'Where to watch: data from JustWatch, via TMDB.',
  nextEpisode: 'Next episode', nextEpisodeText: 'season {s}, episode {e} · {date}', lastEpisodeText: 'new episode on {date}',
  appName: 'Filmoteca', whoIsWatching: "Who's watching?", addProfile: 'Add profile', continueWatching: 'Continue watching',
  movies: 'Movies', shows: 'TV shows', anime: 'Anime', resume: 'Resume', fromStart: 'From the beginning', next: 'Next episode', prev: 'Previous episode', prevShort: 'Previous', nextShort: 'Next',
  season: 'Season', episodes: 'Episodes', watchingNow: "You're watching", pausedLbl: 'Paused', pauseLeft: '{n} min left', pauseAnyKey: 'Press any button to go back', saverOnStick: 'On your stick', saverOnStickSuffix: ' on the stick', saverContinue: 'Continue watching', saverNewOn: 'New on {p}', saverPopularOn: 'Popular on {p}',
  saverLeft: '{n} left of {ep}', saverLeftMovie: '{n} left', saverNext: 'Up next: {ep}', saverSeries: 'Series', saverFilm: 'Film', saverNewSeries: 'New series', saverNewEps: 'New episodes',
  saverDays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], saverMonths: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  nowPlaying: 'Playing', settings: 'Settings', diagnostics: 'Diagnostics', rescan: 'Rescan library', rescanShort: 'Rescan', home: 'Home',
  switchProfile: 'Switch profile', saved: 'Saved', waiting: 'Waiting to sync…', supersededBy: 'Kept newer progress from another device',
  offline: 'The shared folder is not answering – progress is kept on this TV', subtitles: 'Subtitles', audio: 'Audio', off: 'Off',
  setupTitle: 'Settings', mediaServer: 'Media server (DLNA)', share: 'Shared folder (SMB/FTP)', save: 'Save', cancel: 'Cancel',
  discover: 'Find automatically', testShare: 'Test access', name: 'Name', avatar: 'Avatar', color: 'Colour', create: 'Create', back: 'Back',
  hideFromRow: 'Remove from Continue watching',
  autoScanning: 'Looking for new episodes…', foundOne: 'Found 1 new episode.', foundMany: 'Found {n} new episodes.',
  manageProfiles: 'Manage profiles', done: 'Done', later: 'Later',
  editProfileTitle: 'Edit profile', editProfileSub: 'Change the name, face or colour. The history stays the same.',
  deleteProfile: 'Delete profile', keepProfile: 'Keep', deleteProfileQ: 'Delete this profile?',
  deleteProfileText: '“{name}” will disappear from every device. What it watched stays saved on the stick.', profileDeleted: 'Profile “{name}” was deleted.',
  extendTitle: 'Reminder: Developer Mode', extendText: 'On this TV, Developer Mode keeps Filmoteca for about 41 days. Open the Developer Mode app and press EXTEND so it is not removed. Your history stays on the stick anyway.',
  extendDone: 'I pressed EXTEND',
  addProfileTitle: 'Add profile', addProfileSub: 'Add a profile for someone else who watches.',
  unmatched: 'Unmatched', emptyLibrary: 'The library is empty. Press “Rescan”, top right.', scanning: 'Scanning…',
  watched: 'Watched', markWatched: 'Mark as watched', markUnwatched: 'Mark as unwatched', correct: 'Fix title',
  plainFallback: 'plain text (ASS styling lost)', embeddedNotExposed: 'embedded – the TV does not expose it to apps', embedded: 'embedded', embeddedFailed: 'The subtitles in the file could not be read',
  bitmapSub: 'picture (PGS/VobSub) – cannot be converted', notOnDlna: 'The file is not on the media server',
  restart: 'Restart', startOver: 'From the beginning', resumeAt: 'Resume from', playError: 'Playback failed',
  skipIntro: 'Skip intro', skipRecap: 'Skip recap', playNow: 'Play now', startsIn: 'Starts in',
  stillQ: 'Are you still watching?', stillWhy: '{n} episodes played in a row without a press on the remote, so we stopped here. Your spot is saved.', stillGo: 'Keep watching', stillExit: 'Leave the show', stillAuto: 'If nobody answers, leaving in', upNextShort: 'Up next:', subSize: 'Size', subDelay: 'Delay',
  subDelayHint: '+ means the subtitles appear later, − earlier', introMarks: 'Intro',
  details: 'Details', episodeN: 'Episode ', oneAudio: 'Only one audio track', audioLocked: 'The TV does not let apps change the audio track for this file.',
  track: 'Track', imdbNote: 'IMDb rating: ', shareNotSet: 'The shared folder is not set up', dlnaDown: 'The media server is not answering', identifying: 'Identifying files', folders: 'folders',
  noContentDir: 'no ContentDirectory', noServer: 'No server found automatically. Type the description URL (see the guide: Probe-Router.ps1).', discoverFailed: 'Automatic search failed',
  items: 'items', needServer: 'Set up at least the media server.', titlesN: 'titles', dlnaMatched: 'DLNA matched to SMB', scanUnread: 'did not answer (see Diagnostics)', scanFailed: 'Scan failed', pictures: 'Pictures…',
  versions: 'Versions', kind: 'Type', titleL: 'Title', year: 'Year', episodesL: 'Episode(s), e.g. 3 or 3-4', absoluteL: 'Absolute episode (anime)', correctionNote: 'The fix is saved in the shared folder and shows on every device.',
  xPlay: 'DLNA playback test', xCreate: 'Write probe: create', xAnswer: 'Probe: answer code', xVerify: 'Probe: verify', xRename: 'Rename semantics', xReport: 'Save report to stick', xCode: 'Probe code',
  jsService: 'JS service', deviceId: 'device ID', pendingSaves: 'saves waiting',
  language: 'App language', languageHint: 'Only on this TV. Subtitles keep their own choice.',
  loadMore: 'Load more', noMore: 'There is nothing more in this list.', introSound: 'Sound at start', introSoundHint: 'The short chime when the app opens, only on this TV.', soundOn: 'On', soundOff: 'Off',
  minLeft: ' min left', recentlyAdded: 'Recently added', play: 'Play', episode: ' episode', episodesN: ' episodes', audioAndSubs: 'Audio and subtitles',
  dlnaUrl: 'Description URL', useUrl: 'Use this URL', ftpLocal: 'FTP (local network only)', routerAddr: 'Router address', shareName: 'Share / volume name', subfolder: 'Subfolder (optional)', user: 'User name', password: 'Password', tvName: 'Name of this TV',
  trailer: 'Trailer', trailerOpening: 'Opening the trailer in YouTube…', trailerFailed: 'Could not open YouTube on this TV.',
  about: 'About', aboutVersion: 'version {v}', aboutSources: 'Where the information comes from', aboutNetTitle: 'What goes to the internet',
  aboutTmdbL: 'Discover, For you and My list', aboutTmdb: 'lists, pictures and descriptions from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.',
  aboutWhereL: 'Where to watch', aboutWhere: 'data from JustWatch, via TMDB.', aboutAnimeL: 'Anime', aboutAnime: 'recommendations, pictures and descriptions from AniList.',
  aboutStickL: 'What is on the stick', aboutStick: 'posters and descriptions from TVmaze, AniList, Apple iTunes, Wikipedia and Wikidata.', aboutImdbL: 'IMDb ratings',
  aboutTrailerL: 'Trailers', aboutTrailer: 'from YouTube, as TMDB and AniList list them; they open in the TV\'s YouTube app.',
  aboutSkipsL: 'Recap, intro and credits', aboutSkips: 'from the file\'s chapters, then from AniSkip (anime), TheIntroDB and IntroDB (series), community-made databases.',
  aboutNet: 'Only the names of titles and the category chosen in Discover. When you open the page of a title on the stick, its name is sent once, to find its trailer. For the recap, intro and credits, the title\'s number (IMDb or MyAnimeList) and the episode numbers are sent for every episode on the stick at once, not only what you watch. The files, the progress and what you watch stay at home. A trailer plays in the YouTube app, like any other video there.'
};
/* Cozy touches (2026-12-21): the greeting above "Cine se uită?" and the pause screen's messages, picked by
 * core/src/cozy.js by their tag (any, morning, noon, eve, night); none speaks of an episode, so they fit films too; {name} = the profile's name. */
RO.greet_morning = 'Bună dimineața!'; RO.greet_day = 'Bună ziua!'; RO.greet_evening = 'Bună seara!'; RO.greet_night = 'Noapte bună!';
RO.pauseEndsAt = 'Dacă pornești acum, se termină la {t}';
RO.pauseMsgs = [
  ['{name}, ia-ți un ceai, te așteptăm.', 'any'], ['Pauză de pop-corn? Ia și pentru ceilalți.', 'any'], ['Nu fugim nicăieri. Te așteptăm aici.', 'any'],
  ['Hai, {name}, îți ținem locul pe canapea.', 'any'], ['{name}, întinde-te puțin, ai stat mult.', 'any'], ['Un pahar cu apă nu strică.', 'any'],
  ['Te așteptăm exact de unde ai rămas, {name}.', 'any'], ['Ai uitat ceva la bucătărie? Liniștit, așteptăm.', 'any'],
  ['Seară bună de film, {name}. Te așteptăm.', 'eve'], ['Pune-ți o pătură și revino.', 'eve'], ['Încă o cană de ceai și continuăm.', 'eve'],
  ['E târziu, {name}. Încă puțin și la somn?', 'night'], ['Mâine e tot acolo, dacă ți-e somn.', 'night'], ['Mai ții ochii deschiși? Noi da.', 'night'],
  ['{name}, cafeaua mai întâi, restul după.', 'morning'], ['Pauză de prânz? Te așteptăm.', 'noon']
];
EN.greet_morning = 'Good morning!'; EN.greet_day = 'Good afternoon!'; EN.greet_evening = 'Good evening!'; EN.greet_night = 'Good night!';
EN.pauseEndsAt = 'Resume now and it ends at {t}';
EN.pauseMsgs = [
  ['{name}, grab a cup of tea, we will wait.', 'any'], ['Popcorn break? Get some for the others too.', 'any'], ['No rush. We are waiting right here.', 'any'],
  ['Go on, {name}, we are keeping your spot on the sofa.', 'any'], ['{name}, have a stretch, you have been sitting a while.', 'any'], ['A glass of water never hurts.', 'any'],
  ['We will be right where you left off, {name}.', 'any'], ['Forgot something in the kitchen? Take your time.', 'any'],
  ['A good movie night, {name}. We will wait.', 'eve'], ['Get a blanket and come back.', 'eve'], ['One more cup of tea and we go on.', 'eve'],
  ['It is late, {name}. A little more and then bed?', 'night'], ['It will still be here tomorrow, if you are sleepy.', 'night'], ['Still awake? So are we.', 'night'],
  ['{name}, coffee first, the rest after.', 'morning'], ['Lunch break? We will wait.', 'noon']
];
window.LANG = (function () { try { return (JSON.parse(localStorage.getItem('hh.settings') || '{}').lang) === 'en' ? 'en' : 'ro'; } catch (e) { return 'ro'; } })();
window.T = window.LANG === 'en' ? EN : RO;
document.documentElement.lang = window.LANG;

// ===== webos/app/js/recs.js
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

// ===== webos/app/js/discover.js
/* "Descoperă": TMDB's lists of what is new on the streaming services in Romania, in cinemas, coming soon… (core/discover.js
 * says what to ask and makes the rows). Not personal: the answers are kept on this TV for 12 hours, for every profile
 * (older ones are still shown when TMDB cannot be reached). Nothing is asked when the app starts or while a video plays;
 * a category is asked for only when it is opened. */
(function () {
  'use strict';
  var D = window.HH.discover;
  var TTL = 12 * 3600e3, PROVIDERS_TTL = 7 * 864e5, KEEP_MS = 30 * 864e5, LS = 'hh.disc';
  var GENRE_KEEP_MS = 2 * 864e5, GENRE_MAX = 120;   // answers for a genre: only in memory (the genre is not kept either), not too many
  var kept = null, gen = 0, pending = null, genreKey = null;   // the genre chosen: until the app is closed
  var pages = {};   // "Încarcă mai multe": {chip#genre: {row name: pages}}, until the app is closed (like the genre)
  var allType = 'all', allSort = 'pop';   // "Toate pe X": films and/or series, the order; until the app is closed (like the genre)
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }
  function lang() { return 'en-US'; }   // titles keep their English names; a title's page has the text in the TV's language
  function ui() { return window.LANG === 'en' ? 'en' : 'ro'; }   // the English text of the cards is kept only for an English TV
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  /** The answers kept on this TV: {lang, ans: {call id: {at, v}}, prov: {at, list}} (another language starts afresh). */
  function store() {
    if (!kept) { kept = Data.lsGet(LS, null); if (!kept || kept.lang !== lang() || kept.ui !== ui() || !kept.ans) kept = fresh0(); }
    return kept;
  }
  function fresh0() { return { lang: lang(), ui: ui(), ans: {}, prov: null }; }
  /** Writes the answers down; prune: also drops those not asked again for a month (only after TMDB answered, so that
   *  without internet the old ones are still there to show). The answers for a genre stay in memory only: the TV's
   *  storage is small and shared with the library and the progress, and the genre itself is forgotten at closing. */
  function save(prune) {
    var s = store(), now = Date.now(), out = { lang: s.lang, ui: s.ui, prov: s.prov, ans: {} };
    if (prune) Object.keys(s.ans).forEach(function (id) { if (now - s.ans[id].at > (inMemory(id) ? GENRE_KEEP_MS : KEEP_MS)) delete s.ans[id]; });
    var shown = {};   // the further pages of the genre chosen now are not dropped: the grids showing them would shrink
    Object.keys(pages).forEach(function (k) {
      var chip = k.split('#')[0]; if (k !== chip + '#' + (genreKey || '')) return;
      D.plan(chip, ctx(chip)).forEach(function (r) { if (paged(r.id)) shown[r.id] = true; });
    });
    Object.keys(s.ans).filter(function (id) { return inMemory(id) && !shown[id]; }).sort(function (a, b) { return s.ans[b].at - s.ans[a].at; })
      .slice(GENRE_MAX).forEach(function (id) { delete s.ans[id]; });
    Object.keys(s.ans).forEach(function (id) { if (!inMemory(id)) out.ans[id] = s.ans[id]; });   // further pages, "Toate" in another order: in memory only too
    Data.lsSet(LS, out);
  }
  function troubled(p) { return !!(p.noKey || p.badKey || p.keyUnread || p.offline); }
  function fresh(a) { return !!a && Date.now() - a.at < TTL; }
  function providerIds() { var s = store(); return D.providerIds(s.prov && s.prov.list); }
  function ctx(chip) { return { today: today(), lang: lang(), ids: providerIds(), genre: genreKey, all: { type: allType, sort: allSort }, more: chip ? pages[chip + '#' + (genreKey || '')] || null : null }; }
  function paged(id) { return id.indexOf('~p') > 0; }
  /** Answers kept in memory only: for a genre, further pages, "Toate" in an order other than the most popular. */
  function inMemory(id) { return id.indexOf('#') > 0 || paged(id) || id.indexOf('!') > 0; }
  /** A kept answer into the answers rows() reads; "n:id": how many titles TMDB has in that list ("Toate pe X"). */
  function put(res, id, a) { res[id] = a.v; if (typeof a.n === 'number') res['n:' + id] = a.n; }
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }

  /** The page of a category (for the genre chosen) from answers kept before: {rows, items, stale}, or null when an answer
   *  is missing. c: the context the page was asked with (default: now's). */
  function cached(chip, c) {
    if (chip === 'cine') return Cine.page(genreKey);
    c = c || ctx(chip); var s = store(), res = {}, stale = false, calls = D.plan(chip, c);
    for (var i = 0; i < calls.length; i++) { var a = s.ans[calls[i].id]; if (!a) return null; if (!fresh(a)) stale = true; put(res, calls[i].id, a); }
    D.followUps(chip, res, c).forEach(function (f) { var a = s.ans[f.id]; if (a) { put(res, f.id, a); if (!fresh(a)) stale = true; } else stale = true; });
    var out = D.rows(chip, res, c); out.stale = stale; return out;
  }
  /** TMDB's provider list for Romania, once a week (a service renamed on TMDB keeps its chip working). */
  function providers(g) {
    var s = store();
    if (s.prov && Date.now() - s.prov.at < PROVIDERS_TTL) return Promise.resolve();
    return Recs.tmdbGet('/watch/providers/movie', { watch_region: D.REGION, language: lang() }).then(function (d) {
      if (g !== gen) return;
      s.prov = { at: Date.now(), list: D.keepProviders(d && d.results) };
    }, function (e) {
      if (s.prov) s.prov.at = Date.now() - PROVIDERS_TTL + 3600e3;   // the list known before, asked again in an hour
      log('warn', 'discover: provider list not read (' + e.message + ')');
    });
  }
  /** Asks the calls not answered lately, three at a time; stops when a video starts or another category is opened, and
   *  after a key problem or two calls that did not get through (no internet: no point waiting for every call). */
  function ask(calls, g, problems) {
    var s = store(), i = 0, ids = providerIds(), en = ui() === 'en';
    function worker() {
      if (i >= calls.length || problems.noKey || problems.badKey || problems.keyUnread || problems.fails >= 2) return Promise.resolve();
      if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
      var r = calls[i++];
      return Recs.tmdbGet(r.path, r.query).then(function (data) {
        var v = r.details ? D.parseDetails(data, ids) : D.parse(r, data);
        if (!en && !r.details) v.forEach(function (x) { delete x.c.overview; });   // a Romanian TV shows the text from the title's own page
        s.ans[r.id] = { at: Date.now(), v: v };
        if (!r.details && data && typeof data.total_results === 'number') s.ans[r.id].n = data.total_results;
      }, function (e) {
        if (e.code === 'HH_TMDB_KEY') problems.badKey = true; else if (e.code === 'HH_NO_KEY') problems.noKey = true;
        else if (e.code === 'HH_KEY_UNREAD') problems.keyUnread = true;
        else { problems.offline = true; problems.fails = (problems.fails || 0) + 1; log('warn', 'discover: ' + r.id + ' ' + e.message); }
      }).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.min(3, calls.length); j++) ws.push(worker());
    return Promise.all(ws);
  }
  /** onPart(page): "Cinema Craiova" comes in parts (the films first, then every day, the names and the ratings).
   *  Asks TMDB what a category is missing (or kept for more than 12 hours) and resolves its page:
   *  {rows, items, problems: {noKey, badKey, keyUnread, offline}}. Rejects HH_CANCELLED when called off. */
  function load(chip, onPart) {
    if (chip === 'cine') { gen++; return Cine.load(genreKey, onPart); }   // the cinemas' programme: cinema.js asks for it
    Cine.cancel();
    var c = ctx(chip), what = chip + '#' + (c.genre || '') + '#' + JSON.stringify(c.more || {}) + '#' + c.all.type + c.all.sort;
    if (pending && pending.what === what && pending.g === gen) return pending.p;   // the same category opened again while it loads
    var g = ++gen, problems = {}, s = store();
    var p = providers(g).then(function () {
      var genreAsked = c.genre, moreAsked = c.more, allAsked = c.all; c = ctx(); c.genre = genreAsked; c.more = moreAsked; c.all = allAsked;   // the provider list may be new; the genre, pages and order stay those asked for
      return ask(D.plan(chip, c).filter(function (r) { return !fresh(s.ans[r.id]); }), g, problems).then(function () {
        var res = {}; D.plan(chip, c).forEach(function (r) { if (s.ans[r.id]) put(res, r.id, s.ans[r.id]); });
        return ask(D.followUps(chip, res, c).filter(function (r) { return !fresh(s.ans[r.id]); }), g, problems);
      });
    }).then(function () {
      save(!troubled(problems));
      if (g !== gen) throw cancelled();   // another category or genre was asked for meanwhile
      var out = cached(chip, c) || partial(chip, c); out.problems = problems; return out;
    }, function (e) { save(false); throw e; });
    pending = { what: what, g: g, p: p };
    var done = function () { if (pending && pending.p === p) pending = null; };
    p.then(done, done);
    return p;
  }
  /** What could be answered (some calls failed): the rows of those that came. */
  function partial(chip, c) {
    var s = store(), res = {};
    D.plan(chip, c).forEach(function (r) { if (s.ans[r.id]) put(res, r.id, s.ans[r.id]); });
    D.followUps(chip, res, c).forEach(function (r) { if (s.ans[r.id]) put(res, r.id, s.ans[r.id]); });
    return D.rows(chip, res, c);
  }

  window.Disc = {
    cached: cached, load: load, providerIds: providerIds,
    cancel: function () { gen++; Cine.cancel(); },
    /** Stops what was being asked of TMDB for a category (the iPhone opened the cinemas'). */
    idle: function () { gen++; },
    /** Drops the answers kept (every category is asked again when opened). */
    forget: function () { gen++; kept = fresh0(); save(false); },
    chip: function () { var k = Data.lsGet('hh.disc.chip', 'new'); if (k === 'cin') k = 'cine'; return D.CHIPS.indexOf(k) >= 0 ? k : 'new'; },
    /** The genre the pages keep to (null: all); another one stops what was being asked. */
    genre: function () { return genreKey; },
    setGenre: function (k) { k = D.genre(k) ? k : null; if (k !== genreKey) { genreKey = k; gen++; } },
    /** "Toate pe X": {type: all|movie|tv, sort: pop|new|top|az}. */
    all: function () { return D.allOpts({ all: { type: allType, sort: allSort }, genre: genreKey }); },
    /** Another choice for "Toate" starts its list afresh (its further pages too) and stops what was being asked. */
    setAll: function (type, sort) {
      type = D.ALL_TYPES.indexOf(type) >= 0 ? type : allType; sort = D.ALL_SORTS.indexOf(sort) >= 0 ? sort : allSort;
      if (type === allType && sort === allSort) return false;
      allType = type; allSort = sort; gen++;
      Object.keys(pages).forEach(function (k) { delete pages[k].allOn; });
      return true;
    },
    setChip: function (k) { if (D.CHIPS.indexOf(k) >= 0) Data.lsSet('hh.disc.chip', k); },
    /** How many pages of a row are shown (1 at first). */
    pagesOf: function (chip, row) { var m = pages[chip + '#' + (genreKey || '')]; return (m && m[row]) || 1; },
    /** "Încarcă mai multe": one more page of a row's lists; resolves the category's page like load(). false: none left to ask. */
    more: function (chip, row) {
      var k = chip + '#' + (genreKey || ''), m = pages[k] = pages[k] || {}, n = (m[row] || 1) + 1;
      if (!D.ROW_CALLS[row] || n > D.maxPages(row)) return false;
      m[row] = n;
      function back() { if (m[row] === n) m[row] = n - 1; }   // not answered (no internet, called off): that page is not counted
      return load(chip).then(function (out) { if (troubled(out.problems || {})) back(); return out; }, function (e) { back(); throw e; });
    }
  };
})();

// ===== webos/app/js/cinema.js
/* "Cinema Craiova" in "Descoperă", the data side (the rules are in core/src/cinema.js, the page in ui.js): the programme of
 * Inspire Electroputere, Inspire Mercur and Cineplexx for a week, and what they announce. Kept on this device; asked again
 * after 3 hours (the announcements after 12), only when the category is opened, never when the app starts or a video plays.
 * The films are then found on TMDB (their English names and pictures; each film once) and rated by IMDb's own file (every
 * two days). Without a TMDB key the page still shows, with the cinemas' own names, posters and trailers. */
(function () {
  'use strict';
  var C = window.HH.cinema, R = window.HH.recs, LS = 'hh.cine';
  var DAY_TTL = 3 * 3600e3, SOON_TTL = 12 * 3600e3, NONE_TTL = 3 * 864e5, IMDB_ID_TTL = 864e5, RATINGS_TTL = 2 * 864e5, RATINGS_RETRY = 6 * 3600e3, RATINGS_FAIL = 1800e3;
  var kept = null, gen = 0, pending = null, filter = 'all', last = null, waiting = [], ended = null;
  function log(level, msg) { if (window.Diag) Diag.log(level, msg); }
  function now() { return C.roNow(Date.now()); }
  /** {days: {date: {cinema: {at, films, ses}}}, soon: {soonI, soonC}, match: {film: {c, imdb, at}}, rat: {at, v}} */
  function store() {
    if (!kept) { kept = Data.lsGet(LS, null); if (!kept || kept.v !== 1) kept = { v: 1, days: {}, soon: {}, match: {}, rat: { at: 0, v: {} } }; }
    return kept;
  }
  /** Written down without the days gone by and the films no longer in any programme. */
  function save() {
    var s = store(), today = now().date, used = {};
    Object.keys(s.days).forEach(function (d) { if (d < today) delete s.days[d]; else Object.keys(s.days[d]).forEach(function (c) { mark(s.days[d][c]); }); });
    Object.keys(s.soon).forEach(function (k) { mark(s.soon[k]); });
    function mark(a) { Object.keys(a.films).forEach(function (k) { used[k] = 1; }); }
    Object.keys(s.match).forEach(function (k) { if (!used[k]) delete s.match[k]; });
    Data.lsSet(LS, s);
  }
  /** What has to be asked: today and tomorrow first, then what is announced, then the other days. */
  function plan() {
    var s = store(), days = C.daysFrom(now().date), out = [], t = Date.now();
    function day(d) { C.CINEMAS.forEach(function (c) { var a = (s.days[d] || {})[c.key]; if (!a || t - a.at > DAY_TTL) out.push({ what: c.key, date: d, first: d <= days[1] }); }); }
    days.slice(0, 2).forEach(day);
    ['soonI', 'soonC'].forEach(function (k) { var a = s.soon[k]; if (!a || t - a.at > SOON_TTL) out.push({ what: k, first: true }); });
    days.slice(2).forEach(day);
    return out;
  }
  function siteOf(what) { return what === 'cx' || what === 'soonC' ? 'cx' : 'in'; }
  function cancelled() { var e = new Error('cancelled'); e.code = 'HH_CANCELLED'; return e; }
  /** fn over items, n at a time; stops when a video starts or another category is opened. */
  function each(items, n, g, fn) {
    var i = 0;
    function worker() {
      if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
      if (i >= items.length) return Promise.resolve();
      return Promise.resolve(fn(items[i++])).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.max(1, Math.min(n, items.length)); j++) ws.push(worker());
    return Promise.all(ws);
  }
  /** One answer into the store. A site that failed twice is not asked again this time (no point waiting for each day). */
  function ask(x, problems) {
    var site = siteOf(x.what); if ((problems[site] || 0) >= 2) return null;
    return Luna.svc('cinema', { what: x.what, date: x.date }, 30000).then(function (r) {
      var s = store(), a = { at: Date.now(), films: r.films || {}, ses: r.ses || [] };
      if (x.date) (s.days[x.date] = s.days[x.date] || {})[x.what] = a; else s.soon[x.what] = a;
    }, function (e) { problems[site] = (problems[site] || 0) + 1; log('warn', 'cinema: ' + x.what + (x.date ? ' ' + x.date : '') + ' ' + e.message); });
  }
  /** Every film of the store by its key, the ones playing first. */
  function films() {
    var s = store(), out = {}, order = [];
    function add(a, playing) { Object.keys(a.films).forEach(function (k) { if (!out[k]) { out[k] = { k: k, f: a.films[k], playing: playing }; order.push(k); } else if (!out[k].f.ro && a.films[k].ro) out[k].f = join(out[k].f, a.films[k]); }); }
    function join(a, b) { var o = {}, k; for (k in b) o[k] = b[k]; for (k in a) o[k] = a[k]; return o; }
    Object.keys(s.days).sort().forEach(function (d) { Object.keys(s.days[d]).forEach(function (c) { add(s.days[d][c], true); }); });
    Object.keys(s.soon).forEach(function (k) { add(s.soon[k], false); });
    return order.map(function (k) { return out[k]; });
  }
  function find(x) {
    var f = x.f;
    function search(name) { return Recs.tmdbGet('/search/movie', { query: name, language: 'en-US' }).then(function (ans) { return C.pickFilm(ans, f); }); }
    return search(f.t).then(function (r) { return r || !f.ro ? r : search(f.ro); }).then(function (r) {
      var c = r && R.fromTmdb(r, 'movie');
      if (c) c = R.slim(c);
      if (c) c.names = 'en';
      store().match[x.k] = c ? { c: c, at: Date.now() } : { none: true, at: Date.now() };
    });
  }
  /** The films' names, pictures and IMDb ids from TMDB: only what is not known yet. Without a key: nothing. */
  function matchAll(g, playing) {
    var s = store(), t = Date.now(), stop = false, fails = 0;
    function guard(p) {
      return p.catch(function (e) { if (/^HH_(NO_KEY|KEY_UNREAD|TMDB_KEY)$/.test(e.code || '')) stop = true; else if (++fails >= 3) stop = true; log('warn', 'cinema: TMDB ' + e.message); });
    }
    var list = films().filter(function (x) { return x.playing === playing; });
    var todo = list.filter(function (x) { var m = s.match[x.k]; return !m || (m.none && t - m.at > NONE_TTL); });
    return each(todo, 3, g, function (x) { return stop ? null : guard(find(x)); }).then(function () {
      if (!playing) return null;
      var ids = list.filter(function (x) { var m = s.match[x.k]; return m && m.c && !m.imdb && !(m.asked && t - m.asked < IMDB_ID_TTL); });
      return each(ids, 3, g, function (x) {
        var m = s.match[x.k]; if (stop) return null;
        return guard(Recs.tmdbGet('/movie/' + m.c.tmdbId, { language: 'en-US' }).then(function (d) { m.asked = Date.now(); if (d && /^tt\d{7,10}$/.test(d.imdb_id || '')) m.imdb = d.imdb_id; }));
      });
    });
  }
  function rate(g) {
    var s = store(), t = Date.now(), ids = [];
    films().forEach(function (x) { var m = s.match[x.k]; if (x.playing && m && m.imdb && ids.indexOf(m.imdb) < 0) ids.push(m.imdb); });
    var age = t - (s.rat.at || 0), missing = ids.some(function (id) { return s.rat.v[id] === undefined; });   // null: IMDb has no rating yet
    if (!ids.length || (age < RATINGS_TTL && !(missing && age > RATINGS_RETRY)) || (s.rat.failed && t - s.rat.failed < RATINGS_FAIL)) return Promise.resolve(false);
    if (g !== gen || Player.isOpen()) return Promise.reject(cancelled());
    return Luna.svc('imdbRatings', { ids: ids }, 180000).then(function (r) { s.rat = { at: Date.now(), v: r.values || {} }; return true; },
      function (e) { s.rat.failed = Date.now(); log('warn', 'cinema: IMDb ratings ' + e.message); return false; });
  }

  // ---------- the page ----------
  function build() { var s = store(); last = C.build(s, s.match, s.rat.v, now()); return last; }
  /** The page in the shape of the other categories: {rows: [{name, ids}], items, stale, at} for a genre and the cinema
   *  chosen, or null when nothing of today is known yet. */
  function page(genre) {
    var s = store(), n = now(), today = s.days[n.date]; if (!today || !Object.keys(today).length) return null;
    var b = build(), g = genre && window.HH.discover.genre(genre);
    function keep(id) {
      var c = b.items[id];
      return (filter === 'all' || c.cine.at.indexOf(filter) >= 0) && (!g || (c.genres || []).some(function (x) { return g.keys.indexOf(String(x)) >= 0; }));
    }
    var rows = [{ name: 'cineNow', ids: b.now.filter(keep) }, { name: 'cineSoon', ids: b.soon.filter(keep) }], at = 0;
    Object.keys(today).forEach(function (k) { if (!at || today[k].at < at) at = today[k].at; });
    return { cine: true, rows: rows, items: b.items, stale: plan().length > 0, at: at, problems: {} };
  }
  function tell() { var w = waiting; waiting = []; w.forEach(function (f) { f(); }); }   // more of the page is known
  /** Asks what is missing or old and resolves the page; onPart(page) is called as more of it is known. Rejects
   *  HH_CANCELLED when a video starts or another category is opened. */
  function load(genre, onPart) {
    if (pending && pending.g === gen) { if (onPart) pending.parts.push([genre, onPart]); return pending.p.then(function (problems) { return finish(genre, problems); }); }
    var g = ++gen, problems = {}, todo = plan(), me = { g: g, parts: onPart ? [[genre, onPart]] : [] };
    function part() {
      if (g !== gen) return;
      save();
      me.parts.forEach(function (x) { var p = page(x[0]); if (p) x[1](p); });
      tell();
    }
    me.p = each(todo.filter(function (x) { return x.first; }), 4, g, function (x) { return ask(x, problems); })
      .then(function () { if (todo.length) part(); return each(todo.filter(function (x) { return !x.first; }), 4, g, function (x) { return ask(x, problems); }); })
      .then(function () { return matchAll(g, true); })
      .then(function () { part(); return matchAll(g, false); })
      .then(function () { if (g === gen) save(); return rate(g); })
      .then(function () { if (g !== gen) throw cancelled(); save(); return problems; });
    pending = me;
    function done() { if (pending === me) { pending = null; waiting = []; } }
    me.p.then(done, function () { if (g === gen) save(); done(); });
    return me.p.then(function (pr) { return finish(genre, pr); });
  }
  function finish(genre, problems) {
    var p = page(genre) || { cine: true, rows: [], items: {}, at: 0 };
    p.problems = { cineIn: !!problems['in'], cineCx: !!problems.cx }; return p;
  }
  /** For the iPhone: the page as soon as more of it is known: {page, partial}. go: after a partial answer, the next one
   *  of the same asking (an asking that ended in between is not started again: what it ended with is given). */
  function step(genre, go) {
    var was = ended; ended = null;
    if (go && was) return was.error ? Promise.reject(was.error) : Promise.resolve({ page: finish(genre, was.problems), partial: false });
    return new Promise(function (resolve, reject) {
      var told = false;
      function more() { if (told) return; var p = page(genre); if (p) { told = true; resolve({ page: p, partial: true }); } else waiting.push(more); }
      function over(e) { if (told) ended = e; else { told = true; if (e.error) reject(e.error); else resolve({ page: finish(genre, e.problems), partial: false }); } }
      waiting.push(more);
      load(genre).then(function (p) { over({ problems: { 'in': p.problems.cineIn, cx: p.problems.cineCx } }); }, function (e) { over({ error: e }); });
    });
  }

  // ---------- the texts (the same on the TV and on the iPhone; plain text) ----------
  function T() { return window.T; }
  function L() { return window.LANG === 'en' ? 'en' : 'ro'; }
  function dm(iso, long) { return window.HH.discover.dayMonth(iso, L(), long); }
  function dayName(iso) { return T().cineDays[new Date(iso + 'T00:00:00Z').getUTCDay()]; }
  /** "Azi", "Mie 23". */
  function dayLabel(iso) { return iso === now().date ? T().cineToday : dayName(iso) + ' ' + +iso.slice(8); }
  /** "Următorul azi: 19:15 Cineplexx · 19:30 Inspire Mercur", "Următorul mâine: …", "Următorul vin 25: …"; '' for none. */
  function nextText(c, max) {
    var n = now(), x = C.next(c, n, max || 3); if (!x) return '';
    if (filter !== 'all') { var one = only(c, filter); x = C.next(one, n, max || 3) || x; }
    var when = x.date === n.date ? T().cineNextToday : x.date === C.addDays(n.date, 1) ? T().cineNextTomorrow : T().cineNextOn.replace('{d}', dayLabel(x.date).toLowerCase());
    return when + ' ' + x.list.map(function (s) { return s[0] + ' ' + C.cinema(s[1]).short; }).join(' · ');
  }
  function only(c, key) { var ses = {}; Object.keys(c.cine.ses).forEach(function (d) { if (c.cine.ses[d][key]) { ses[d] = {}; ses[d][key] = c.cine.ses[d][key]; } }); return { cine: { ses: ses } }; }
  /** Over the cover: {text, colors, tail, soon}: "În cinema acum ·" ● ● "2 cinematografe". */
  function srcParts(c) {
    var at = c.cine.at.map(C.cinema), s = c.cine, colors = at.map(function (x) { return x.color; });
    var tail = at.length === 1 ? at[0].name : T().cineN.replace('{n}', at.length);
    if (s.soon) return { text: T().cineFrom.replace('{date}', dm(s.date, true)), colors: colors, tail: at.length === 1 ? at[0].name : '', soon: true };
    if (s.first) return { text: T().cineFrom.replace('{date}', dm(s.first, true)), colors: colors, tail: tail, soon: true };
    return { text: T().cineNowSrc, colors: colors, tail: tail, soon: false };
  }
  function ratingText(c) { return c.imdb ? (L() === 'en' ? c.imdb.toFixed(1) : c.imdb.toFixed(1).replace('.', ',')) : ''; }
  /** Under a poster: "★ 8,3 · Acțiune • SF". */
  function subText(c) {
    var g = (c.genres || []).map(function (k) { return R.genreLabel(k, L()); }).filter(Boolean).slice(0, 2).join(' • '), r = ratingText(c);
    return [r ? '★ ' + r : '', g].filter(Boolean).join(' · ') || String(c.year || '');
  }
  /** The film's programme: {days: [{date, label}], day, cinemas: [{key, name, color, lines}]} or null when it has none. */
  function programme(c, date) {
    var n = now(), ses = (c && c.cine && c.cine.ses) || {}, days = Object.keys(ses).filter(function (d) { return d >= n.date; }).sort(); if (!days.length) return null;
    var nx = C.next(c, n, 1), day = days.indexOf(date) >= 0 ? date : nx ? nx.date : days[0];
    return { days: days.map(function (d) { return { date: d, label: dayLabel(d) }; }), day: day,
      cinemas: C.dayOf(c, day, n).map(function (x) {
        var k = C.cinema(x.key); return { key: x.key, name: k.name, color: k.color, lines: x.lines.map(function (l) { return { format: L() === 'en' ? l.format.replace(' dublat', ' dubbed') : l.format, times: l.times }; }) };
      }) };
  }
  /** "Program actualizat azi, 19:00". */
  function updatedText(at) {
    if (!at) return '';
    var a = C.roNow(at); return (a.date === now().date ? T().cineUpdated : T().cineUpdatedOn.replace('{date}', dm(a.date, true))).replace('{time}', a.time);
  }
  /** Why the page is not whole; has: something is shown anyway. */
  function note(p, has) {
    if (!p || !(p.cineIn || p.cineCx)) return '';
    if (p.cineIn && p.cineCx) return has ? T().cineOfflineOld : T().cineOffline;
    return T().cineOneOff.replace('{c}', p.cineIn ? 'Inspire' : 'Cineplexx');
  }
  /** "1–8 ianuarie" over each group of "În curând". */
  function soonGroups(ids, items) {
    return C.groups(ids, items).map(function (x) {
      var a = dm(x.from, true), b = dm(x.to, true), t = a === b ? a : L() === 'en' ? a + '–' + +x.to.slice(8) : +x.from.slice(8) + '–' + b;
      return { title: t, ids: x.ids };
    });
  }
  /** What a film's page says when TMDB does not have the film, or has no text in Romanian. */
  function details(c) {
    var x = film(c.id) || c, s = x.cine || {}, d = {}; for (var k in x) d[k] = x[k];
    d.overview = s.text || x.overview || null; d.directors = s.dir || []; d.cast = s.cast || []; d.genreNames = []; d.similar = []; d.trailer = x.yt || null;
    return d;
  }
  function film(id) { if (!last) build(); return last.items[id] || null; }
  /** A suggestion from anywhere (Pentru tine, Caută, the list) with what the cinemas add to it; why it was suggested stays. */
  function join(c) {
    var f = c && film(c.id), o = {}, k; if (!f) return c;
    for (k in f) o[k] = f[k];
    for (k in c) if (c[k] !== undefined && c[k] !== null && k !== 'cine' && k !== 'imdb' && k !== 'yt') o[k] = c[k];
    return o;
  }

  window.Cine = {
    page: page, load: load, step: step, cancel: function () { gen++; pending = null; },
    /** The cinema the page keeps to ('all' or a key), until the app is closed. */
    filter: function () { return filter; },
    setFilter: function (k) { filter = C.cinema(k) ? k : 'all'; return filter; },
    film: film, join: join, details: details, programme: programme, nextText: nextText, srcParts: srcParts, subText: subText, ratingText: ratingText, updatedText: updatedText, note: note, soonGroups: soonGroups,
    updatedAt: function () { var t = store().days[now().date], at = 0; Object.keys(t || {}).forEach(function (k) { if (!at || t[k].at < at) at = t[k].at; }); return at; },
    /** Forgets what is kept (tests). */
    forget: function () { gen++; pending = null; kept = { v: 1, days: {}, soon: {}, match: {}, rat: { at: 0, v: {} } }; last = null; save(); }
  };
})();

// ===== webos/app/js/stats.js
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

// ===== webos/app/js/search.js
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

// ===== tools/ios-js/after.js
/* What the iOS screens (SwiftUI) ask of the TV's code: one call per screen action, plain data back. The texts are
 * made here from the TV's own strings and rules (webos/app/js/ui.js recMeta, whyChips, srcLine, subText, whereBox), as
 * plain text, so the iPhone says exactly what the TV says. */
var IOS = (function () {
  'use strict';
  var R = HH.recs, D = HH.discover, cancelled = {};
  function T() { return window.T; }
  function L() { return window.LANG; }
  function esc(s) { return s; }   // the TV's helpers escape HTML; the iPhone draws plain text
  function genreText(keys, n) { return (keys || []).map(function (k) { return R.genreLabel(k, L()); }).filter(Boolean).slice(0, n || 2); }
  function voteText(v) { return L() === 'en' ? v.toFixed(1) : v.toFixed(1).replace('.', ','); }
  function runtimeText(m) { if (!m) return ''; var h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + 'm' : m + ' ' + T().minutesShort; }
  /** recMeta as parts: {match, years, vote: {text, src}, rest: [...]}. */
  function meta(c, d, noPct, nGenres) {
    var x = d || c, years = x.year ? String(x.year) : '', rest = [];
    if (x.year && x.type !== 'movie' && (x.running || (x.endYear && x.endYear > x.year))) years = x.year + '–' + (x.running ? (L() === 'en' ? 'present' : 'prezent') : x.endYear);
    ((d && d.genreNames && d.genreNames.length ? d.genreNames : genreText((d && d.genres) || c.genres, 3))).slice(0, nGenres || 3).forEach(function (g) { rest.push(g); });
    if (x.type === 'movie' && ((d && d.runtime) || c.runtime)) rest.push(runtimeText((d && d.runtime) || c.runtime));
    if (d && x.type !== 'movie' && d.seasonCount) rest.push(d.seasonCount === 1 ? T().seasonOne : T().seasonsN.replace('{n}', d.seasonCount));
    if (d && x.type === 'anime' && d.episodes) rest.push(d.episodes + T().episodesN);
    if (d && x.type !== 'movie' && (d.ended || d.running)) rest.push(d.ended ? T().endedL : T().runningL);
    return { match: c.pct && !noPct ? T().matchPct.replace('{n}', c.pct) : null, years: years || null,
      vote: c.imdb ? { text: Cine.ratingText(c), src: 'IMDb' } : c.cine && c.cine.soon ? null   // in cinemas now / not out yet
        : typeof x.vote === 'number' && x.vote > 0 ? { text: voteText(x.vote), src: c.src === 'anilist' ? 'AniList' : 'TMDB' } : null, rest: rest };
  }
  function why(c) {
    var out = [];
    if (c.because && c.because[0]) out.push({ text: T().becauseYouWatched.replace('{name}', c.because[0]), main: true });
    if (c.because && c.because[1]) out.push({ text: T().alsoWatched.replace('{name}', c.because[1]) });
    var g = genreText(c.shared, 2); if (g.length) out.push({ text: T().likeYourTaste.replace('{genres}', g.join(', ')) });
    return out;
  }
  function blurb(c, d) { return d ? d.overview || c.overview || '' : L() === 'en' || c.src === 'anilist' ? c.overview || '' : ''; }
  function recSub(c) { return genreText(c.shared && c.shared.length ? c.shared : c.genres, 2).join(' • ') || String(c.year || ''); }
  function fromText(f) {
    if (!f) return '';
    if (typeof f === 'string') return f;
    return f.t === 'because' ? T().becauseYouWatched.replace('{name}', f.name) : f.t === 'like' ? T().likeTitle.replace('{name}', f.name) : f.t === 'disc' ? T().fromDiscover.replace('{name}', f.name) : f.t === 'search' ? T().fromSearch.replace('{name}', f.name) : '';
  }
  function whenAdded(at) {
    var d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
    return d <= 0 ? T().addedToday : d === 1 ? T().addedYesterday : T().addedDaysAgo.replace('{n}', d);
  }
  function provName(k) { return k === 'cin' ? T().dcCinema : (D.provider(k) || {}).name || ''; }
  function provFull(k) { var r = D.regionOf(k); return provName(k) + (r !== D.REGION && T()['dcIn_' + r] ? ' (' + T()['dcIn_' + r] + ')' : ''); }
  function provColor(k) { var p = D.provider(k); return p ? p.color : null; }
  /** "Unde îl vezi" lines: [{label, items: [{name, color}]}] and the next or latest episode. */
  function where(d) {
    if (!d) return [];
    var parts = [], w = d.where, now = Date.now();
    function items(list) { return list.map(function (x) { var p = x.key && D.provider(x.key), there = x.region && T()['dcIn_' + x.region] ? ' (' + T()['dcIn_' + x.region] + ')' : ''; return { name: x.name + there, color: p ? p.color : '#9aa3b5' }; }); }
    if (w && w.sub.length) parts.push({ label: T().whereSub, items: items(w.sub) });
    if (w && w.free && w.free.length) parts.push({ label: T().whereFree, items: items(w.free) });
    if (w && w.buy.length) parts.push({ label: T().whereBuy, items: items(w.buy) });
    if (!w && d.whereAsked) parts.push({ label: '', text: T().whereNone });
    var last = d.lastEp, lastAt = last ? Date.parse(last.date) : NaN;
    if (d.nextEp && d.nextEp.s && d.nextEp.e) parts.push({ label: T().nextEpisode, text: T().nextEpisodeText.replace('{s}', d.nextEp.s).replace('{e}', d.nextEp.e).replace('{date}', D.dayMonth(d.nextEp.date, L(), true)) });
    else if (last && last.s && lastAt <= now && now - lastAt < 45 * 864e5) parts.push({ label: T().season + ' ' + last.s, text: T().lastEpisodeText.replace('{date}', D.dayMonth(last.date, L(), true)) });
    return parts;
  }
  /** A film in "Cinema Craiova": which cinemas have it and, when it is not out yet, from when. */
  function whereCinema(c) {
    if (!c.cine) return [];
    var s = Cine.srcParts(c);
    return [{ label: T().whereCinema, text: s.soon ? s.text : undefined, items: c.cine.at.map(function (k) { var x = HH.cinema.cinema(k); return { name: x.name, color: x.color }; }) }];
  }
  function crew(d) {
    var lines = [];
    if (!d) return lines;
    if (d.directors && d.directors.length) lines.push({ label: T().director, text: d.directors.join(', ') });
    if (d.creators && d.creators.length) lines.push({ label: T().createdBy, text: d.creators.join(', ') });
    if (d.studios && d.studios.length) lines.push({ label: T().studio, text: d.studios.join(', ') });
    if (d.cast && d.cast.length) lines.push({ label: T().starring, text: d.cast.join(', ') });
    if (d.collection) lines.push({ label: T().partOf, text: d.collection });
    return lines;
  }
  function seasons(d) {
    return ((d && d.seasons) || []).map(function (s) {
      return { title: T().season + ' ' + s.n, text: [s.year, s.eps + ' ' + T().epsShort, s.vote ? '★ ' + voteText(s.vote) : ''].filter(Boolean).join(' • ') };
    });
  }
  // ---------- Descoperă texts ----------
  function genreName(g) { return g.name[L() === 'en' ? 1 : 0]; }
  function rowName(r) { var g = D.genre(Disc.genre()); return (T()['dcRow_' + r.name] || '').replace('{p}', r.p ? provFull(r.p) : '') + (g ? ' · ' + genreName(g) : ''); }
  function srcLine(c, d, onStick) {
    if (onStick) return { text: T().dcSrc_stick, stick: true };
    if (c.cine) return Cine.srcParts(c);
    var s = c.dsrc || {}, p = s.p ? (s.here ? provName(s.p) : provFull(s.p)) : '', date = s.date ? D.dayMonth(s.date, L(), true) : '', text = '', soon = false, last = d && d.lastEp;
    if (s.t === 'newOn') {
      text = T().dcSrc_newOn.replace('{p}', p);
      if (last && last.s && Date.parse(last.date) <= Date.now() && Date.now() - Date.parse(last.date) < 45 * 864e5) text += ' · ' + T().dcSeasonDate.replace('{s}', last.s).replace('{date}', D.dayMonth(last.date, L(), true));
    } else if (s.t === 'on') text = T().dcSrc_on.replace('{p}', p);
    else if (s.t === 'popular') text = T().dcSrc_popular;
    else if (s.t === 'popularNow') text = T().dcSrc_popularNow;
    else if (s.t === 'cinema') text = T().dcSrc_cinema;
    else if (s.t === 'cinemaOn') { text = T().dcSrc_cinemaOn.replace('{date}', date); soon = true; }
    else if (s.t === 'episodeOn') {
      soon = true;
      text = (s.e === 1 && s.s ? (p ? T().dcSrc_seasonOn : T().dcSrc_season) : (p ? T().dcSrc_episodeOn : T().dcSrc_episode)).replace('{s}', s.s).replace('{p}', p).replace('{date}', date);
    } else if (s.t === 'top') text = T().dcSrc_top;
    else if (s.t === 'gem') text = T().dcSrc_gem;
    else if (s.t === 'premiere') text = T().dcSrc_premiere.replace('{date}', date);
    return text ? { text: text, soon: soon, color: s.p ? provColor(s.p) : null } : null;
  }
  function discSub(c) {
    if (c.cine) return Cine.subText(c);
    var n = c.note;
    if (n === 'newSeries') return T().dcNewSeries;
    if (n === 'newEpisodes') return T().dcNewEpisodes;
    if (n === 'film') return T().dcFilm + (c.year ? ' · ' + c.year : '');
    if (n === 'series') return T().dcSeries + (c.year ? ' · ' + c.year : '');
    if (n && n.s) return T().season + ' ' + n.s;
    return genreText(c.genres, 2).join(' • ') || String(c.year || '');
  }
  function noteOf(p, has) {
    p = p || {};
    if (p.cineIn || p.cineCx) return Cine.note(p, has).replace('apasă din nou OK pe', 'apasă din nou pe').replace('press OK on “Craiova cinemas” again', 'tap “Craiova cinemas” again');   // no remote here
    return p.badKey ? T().recsBadKey : p.noKey ? T().dcNoKey : p.keyUnread ? T().dcKeyUnread : p.offline ? (has ? T().dcOfflineOld : T().dcOffline) : '';
  }
  function troubled(p) { return !!(p && (p.noKey || p.badKey || p.keyUnread || p.offline || p.cineIn || p.cineCx)); }

  /** A suggestion with what the iPhone draws on its card and cover. */
  function dress(pid, c, stick, disc) {
    var o = {}; for (var k in c) o[k] = c[k];
    var st = stick(c);
    o.ui = { stickKey: st ? st.key : null, inList: Recs.inList(pid, c.id), sub: disc ? discSub(c) : recSub(c), meta: meta(c, null, !!disc, 2), why: disc ? [] : why(c),
      blurb: blurb(c, null), src: disc ? srcLine(c, null, !!st) : null, prov: c.prov ? { name: provName(c.prov), color: provColor(c.prov) } : null,
      date: c.date ? D.dayMonth(c.date, L()) : null };
    if (c.cine) {   // "Cinema Craiova": the cinemas' dots, the next hours, the trailer the cinema has
      o.ui.cine = { soon: !!c.cine.soon, dots: c.cine.at.map(function (k) { return HH.cinema.cinema(k).color; }), next: Cine.nextText(c, 1), nextAll: Cine.nextText(c, 3), yt: c.yt || null };
    }
    return o;
  }
  // ---------- Pentru tine ----------
  function forYouPage(pid, cache, refreshing) {
    var stick = Recs.stickCheck(), p = (cache && cache.problems) || {};
    if (!cache) return { loading: true };
    var vis = Recs.visible(pid, cache), items = {};
    Object.keys(vis.items).forEach(function (id) { items[id] = dress(pid, vis.items[id], stick, false); });
    var note = p.badKey ? T().recsBadKey : p.keyUnread ? T().recsKeyUnread : p.offline ? (vis.rows.length ? T().recsOfflineOld : T().recsOffline) : p.noKey ? T().recsNoKey : '';
    var rows = vis.rows.map(function (r) {
      return { name: r.type === 'seed' ? T().becauseYouWatched.replace('{name}', r.name) : ({ movie: T().moviesForYou, show: T().showsForYou, anime: T().animeForYou })[r.kind], ids: r.ids };
    });
    var empty = !rows.length ? (p.noHistory ? T().recsNoHistory : note || T().recsNone) : null;
    return { items: items, rows: rows, note: rows.length ? note || null : (note && p.noHistory ? note : null), empty: empty, refreshing: !!refreshing };
  }
  // ---------- Descoperă ----------
  function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, L() === 'en' ? ',' : '.'); }
  function discPage(pid, st) {
    if (!st) return null;
    var stick = Recs.stickCheck(), nope = Recs.local(pid).nope.items || {}, items = {}, rows = [];
    (st.rows || []).forEach(function (r) {
      var ids = r.ids.filter(function (id) { return !nope[id] && st.items[id]; }); if (!ids.length && !st.cine) return;
      var row = { name: r.name, title: rowName(r), ids: ids, canAsk: !!D.ROW_CALLS[r.name], pages: Disc.pagesOf(Disc.chip(), r.name), maxPages: D.maxPages(r.name) };
      if (typeof r.total === 'number') row.count = T()['allCount_' + Disc.all().type].replace('{n}', num(r.total));
      if (r.name === 'cineSoon') row.groups = Cine.soonGroups(ids, st.items);
      rows.push(row);
      ids.forEach(function (id) { if (!items[id]) { items[id] = dress(pid, st.items[id], stick, true); Recs.know(st.items[id]); } });
    });
    var g = D.genre(Disc.genre()), chip = Disc.chip();
    var empty = !g ? T().dcEmpty : !g.tv && chip === 'series' ? T().genFilmsOnlyHere.replace('{g}', genreName(g)) : T().genEmpty.replace('{g}', genreName(g));
    var note = noteOf(st.problems, rows.length > 0);
    if (st.cine) {
      return { items: items, rows: rows, note: note || null, empty: rows.length ? null : (note || T().cineEmpty), stale: !!st.stale, troubled: troubled(st.problems), maxPages: 1,
        cine: { empty: T().cineEmpty, updated: st.at ? Cine.updatedText(st.at) : '', filter: Cine.filter(), filters: [{ key: 'all', name: T().cineAll, color: null }].concat(HH.cinema.CINEMAS.map(function (x) { return { key: x.key, name: x.name, color: x.color }; })) } };
    }
    return { items: items, rows: rows, note: note || null, empty: rows.length ? null : (note || empty), stale: !!st.stale, troubled: troubled(st.problems), maxPages: D.MAX_PAGES };
  }

  // ---------- "Caută" (as webos/app/js/ui.js SCREENS.search writes it) ----------
  function kindText(kind, year) { return (kind === 'anime' ? T().srAnime : kind === 'movie' ? T().srFilm : T().srSeries) + (year ? ' · ' + year : ''); }
  function provOf(w) { if (!w) return null; var p = w.key && D.provider(w.key); return { name: w.name, color: p ? p.color : '#9aa3b5' }; }
  function searchDress(pid, c, stick) {
    var o = dress(pid, c, stick, false), w = Find.whereKnown(c.id);
    o.ui.sub = kindText(c.kind, c.year); if (w) o.ui.prov = provOf(w);
    return o;
  }
  function searchNote(p) { p = p || {}; return p.badKey ? T().srBadKey : p.noKey ? T().srNoKey : p.keyUnread ? T().srKeyUnread : p.offline ? T().srOffline : null; }
  function netPage(pid, q, r) {
    var stick = Recs.stickCheck(), text = String(q || '').replace(/\s+$/, '');
    return { items: r.items.filter(function (c) { return !stick(c); }).map(function (c) { return searchDress(pid, c, stick); }),
      note: searchNote(r.problems), empty: T().srNothing.replace('{q}', text) };
  }

  // ---------- "Statisticile tale" texts (as webos/app/js/ui.js statsRow and statsPanel write them) ----------
  var SD = HH.stats.duration;
  function countText(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function playedText(r) {
    var bits = [];
    if (r.episodes || !r.movies) bits.push(countText(r.episodes, T().statsEp1, T().statsEps));
    if (r.movies) bits.push(countText(r.movies, T().statsMovie1, T().statsMovies));
    return bits.join(' · ');
  }
  function topLine(t) { return (t.eps ? countText(t.eps, T().statsEp1, T().statsEps) + ' · ' : '') + SD(t.ms); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function statsPanel(res, tab) {
    var r = tab === 'all' ? res.all : res.last, mName = Stats.monthName(res.month), since = res.all.since, out = {};
    var sinceIn = since && HH.stats.monthOf(since) === res.month, monthStart = Date.parse(res.month + '-01T00:00:00'), sd = since ? new Date(since) : null;
    out.note = tab === 'all' ? (sd ? T().statsSinceAll.replace('{date}', Stats.dayText(HH.stats.monthOf(since) + '-' + pad2(sd.getDate())) + ' ' + sd.getFullYear()) : '')
      : sinceIn ? T().statsSince.replace('{date}', Stats.dayText(res.month + '-' + pad2(sd.getDate()))) : (since && since > monthStart ? '' : Stats.monthName(res.month, true));
    if (r.estimated) out.note = (out.note ? out.note + ' · ' : '') + T().statsEstimate;
    if (r.empty) { out.empty = tab === 'all' ? T().statsNothing : T().statsNothingMonth.replace('{month}', mName.toLowerCase()); return out; }
    var top = r.top[0], max = top ? top.ms || 1 : 1;
    out.nr1 = top ? { key: top.key, kicker: tab === 'all' ? T().statsNr1All : T().statsNr1.replace('{month}', mName.toLowerCase()), name: top.name, line: topLine(top) } : null;
    out.nums = [{ value: SD(r.totalMs), label: T().statsWatched }, { value: String(r.episodes), label: r.episodes === 1 ? T().statsEp1 : T().statsEps },
      { value: String(r.movies), label: r.movies === 1 ? T().statsMovie1 : T().statsMovies }, { value: String(r.seasons), label: r.seasons === 1 ? T().statsSeason1 : T().statsSeasons }];
    out.top = r.top.map(function (t) { return { key: t.key, name: t.name, line: topLine(t), frac: Math.max(0.03, t.ms / max) }; });
    var gmax = r.genres.length ? r.genres[0].pct || 1 : 1;
    out.genres = r.genres.map(function (x) { return { name: x.name, pct: x.pct + '%', frac: x.pct / gmax }; });
    out.genreNone = T().statsNoGenre;
    var hmax = Math.max.apply(null, r.hours) || 1;
    out.hour = { range: HH.stats.hourRange(r.bestHour), bars: r.hours.map(function (x) { return x / hmax; }), hi: r.bestHour < 0 ? [] : [r.bestHour, (r.bestHour + 1) % 24] };
    out.binge = r.binge ? { big: Stats.bingeText(r.binge, T()), line: T().statsBingeDay.replace('{day}', Stats.dayText(r.binge.date)) + ' · ' + SD(r.binge.ms) } : null;
    out.weekday = r.weekday >= 0 ? T().statsWeekday + T().statsDays[r.weekday] : '';
    return out;
  }
  function statsPage(res) {
    if (!res || res.all.empty) return null;
    var L0 = res.last, A = res.all, mName = Stats.monthName(res.month), src = L0.empty ? A : L0, tab = L0.empty ? 'all' : 'month', tiles = [];
    tiles.push({ id: 'month', tab: 'month', kicker: mName, big: L0.empty ? '—' : SD(L0.totalMs), sub: L0.empty ? T().statsNothingMonth.replace('{month}', mName.toLowerCase()) : playedText(L0), wide: true });
    tiles.push({ id: 'all', tab: 'all', kicker: T().statsAll, big: SD(A.totalMs), sub: playedText(A), wide: true });
    var top = src.top[0];
    if (top) tiles.push({ id: 'top', tab: tab, kicker: L0.empty ? T().statsNr1All : T().statsNr1.replace('{month}', mName.toLowerCase()), big: top.name, sub: top.eps ? countText(top.eps, T().statsEp1, T().statsEps) : SD(top.ms), art: top.key });
    if (src.genres.length) tiles.push({ id: 'genre', tab: tab, kicker: T().statsGenre, big: src.genres[0].name, sub: T().statsOfTime.replace('{n}', src.genres[0].pct) });
    if (src.bestHour >= 0) tiles.push({ id: 'hour', tab: tab, kicker: T().statsHour, big: HH.stats.hourRange(src.bestHour).replace(/:00/g, ''), sub: src.weekday >= 0 ? T().statsMostly.replace('{day}', T().statsDays[src.weekday]) : '' });
    if (src.binge && src.binge.n > 1) tiles.push({ id: 'binge', tab: tab, kicker: T().statsBinge, big: Stats.bingeText(src.binge, T()), sub: Stats.dayText(src.binge.date) });
    return { row: T().statsRow, tabs: [{ key: 'month', label: mName }, { key: 'all', label: T().statsAll }], tiles: tiles,
      labels: { top: T().statsTop, genre: T().statsGenre, hour: T().statsHour, binge: T().statsBinge, title: T().statsTitle },
      panels: { month: statsPanel(res, 'month'), all: statsPanel(res, 'all') } };
  }

  return {
    statsCached: function (pid, progress) { return statsPage(Stats.cached(pid, progress)); },
    statsFresh: function (pid, progress) { return Stats.fresh(pid, progress).then(function (f) { return statsPage(f.res); }); },
    statsPlayed: function (pid, itemId, ms) { return Stats.playedMs(pid, itemId, ms); },
    statsDone: function (pid, itemId) { return Stats.doneId(pid, itemId); },
    statsFlush: function () { return Stats.flush(); },
    strings: function () { return { ro: RO, en: EN }; },
    setLang: function (l) { __setLang(l); return true; },
    arrived: function (pid) { return Recs.arrived(pid); },
    remember: function (pid, progress) { Recs.remember(pid, progress); return true; },
    cancel: function () { Recs.cancel(); Disc.cancel(); return true; },
    listCount: function (pid) { return Recs.listCount(pid); },
    forYouCached: function (pid, progress) { var st = Recs.cached(pid, progress); return { page: forYouPage(pid, st.cache, st.cache && st.stale), stale: st.stale }; },
    forYouCompute: function (pid, progress) { return Recs.compute(pid, progress).then(function (c) { return forYouPage(pid, c, false); }); },
    myList: function (pid) {
      var stick = Recs.stickCheck();
      return Recs.list(pid).map(function (x) {
        Recs.find(pid, x.c.id);
        var c = dress(pid, x.c, stick, false);
        c.ui.added = whenAdded(x.at); c.ui.from = fromText(x.from); c.ui.meta = meta(x.c, null, true, 2);
        return c;
      });
    },
    myListRefresh: function (pid) { return Recs.load(pid).then(function () { return Recs.englishNames(pid); }).then(function () { return true; }, function () { return true; }); },
    add: function (pid, c, from) { Recs.addToList(pid, c, from || null); return Recs.listCount(pid); },
    remove: function (pid, id) { Recs.removeFromList(pid, id); return Recs.listCount(pid); },
    nope: function (pid, c) { Recs.nope(pid, c); return Recs.listCount(pid); },
    inList: function (pid, id) { return Recs.inList(pid, id); },
    find: function (pid, id) { return Recs.find(pid, id); },
    /** from: where an add from this page counts as made ({t: 'because'|'like'|'disc', name}). */
    fromFor: function (c, parent, via, q) { return via ? { t: 'disc', name: via } : q ? { t: 'search', name: q } : c.because && c.because[0] ? { t: 'because', name: c.because[0] } : parent ? { t: 'like', name: parent } : null; },
    /** "Mai multe": the details with every text the page shows; similar titles without the ones left out for the profile. */
    details: function (pid, c) {
      c = Cine.join(c);   // a film in cinemas: with its rating and where it plays, wherever it was opened from
      return Recs.details(c).then(function (d) {
        var ex = Recs.excluder(pid), stick = Recs.stickCheck(), st = stick(c);
        var sim = ((d && d.similar) || []).filter(function (s) { return !ex(s) && s.id !== c.id; }).map(function (s) { return dress(pid, s, stick, false); });
        return { d: d, ui: { meta: meta(c, d, false, 3), metaNoPct: meta(c, d, true, 2), why: why(c), blurb: blurb(c, d), where: whereCinema(c).concat(where(d)), crew: crew(d), seasons: seasons(d),
          trailer: (d && d.trailer) || null, stickKey: st ? st.key : null, name: (d && d.name) || c.name, src: c.dsrc || c.cine ? srcLine(c, d, !!st) : null,
          attrib: d && d.where ? T().whereAttrib : null }, similar: sim };
      });
    },
    /** The trailer of a title on the stick; token: IOS.cancelToken(token) stops it between requests. */
    stickTrailer: function (titleKey, token) {
      var t = __lib.titles[titleKey]; if (!t) return null;
      return Recs.stickTrailer(t, Meta.get(titleKey), function () { return !cancelled[token] && !Player.isOpen(); }).then(function (k) {
        if (k) return k;
        // none found: say so when it is the key that is missing (tmdbGet throws HH_NO_KEY / HH_KEY_UNREAD)
        return Recs.tmdbGet('/configuration', {}).then(function () { return null; }, function (e) { if (e.code === 'HH_NO_KEY' || e.code === 'HH_KEY_UNREAD') throw e; return null; });
      });
    },
    cancelToken: function (token) { cancelled[token] = true; return true; },
    // Descoperă
    discSetup: function () {
      return { chips: D.CHIPS.map(function (k) { var p = D.provider(k); return { key: k, label: p && p.name ? p.name : T()['dc_' + k], color: p && k !== 'cin' ? p.color : null, sep: k === 'series', ticket: k === 'cine' }; }),
        genres: D.GENRES.map(function (x) { return { key: x.key, name: genreName(x), filmsOnly: !x.tv }; }),
        chip: Disc.chip(), genre: Disc.genre(), genreLabel: Disc.genre() ? T().genOn.replace('{g}', genreName(D.genre(Disc.genre()))) : T().genAll,
        allTypes: D.ALL_TYPES.map(function (k) { return { key: k, name: T()['allType_' + k] }; }), allSorts: D.ALL_SORTS.map(function (k) { return { key: k, name: T()['allSort_' + k] }; }),
        allType: Disc.all().type, allSort: Disc.all().sort };
    },
    discCached: function (pid, chip) { Disc.setChip(chip); return discPage(pid, Disc.cached(chip)); },
    /** more: "Cinema Craiova" comes in parts; a page with partial: true is followed by another call with more. */
    discLoad: function (pid, chip, more) {
      Disc.setChip(chip);
      if (chip === 'cine') { if (!more) Disc.idle(); return Cine.step(Disc.genre(), !!more).then(function (r) { var p = discPage(pid, r.page); p.partial = r.partial; return p; }); }
      return Disc.load(chip).then(function (st) { return discPage(pid, st); });
    },
    /** The page keeps to one cinema ('all' or its key). */
    cineFilter: function (k) { return Cine.setFilter(k); },
    /** A film's hours on a day (null: today or the next day it plays): {days, day, cinemas, updated}, or only `none`. */
    cineProgramme: function (id, date) {
      var c = Cine.film(id), p = c && Cine.programme(c, date); if (!p) return { none: T().cineNoTimes };
      p.updated = Cine.updatedText(Cine.updatedAt()); return p;
    },
    discMore: function (pid, chip, row) { var p = Disc.more(chip, row); return p ? p.then(function (st) { return discPage(pid, st); }) : false; },
    setGenre: function (k) { Disc.setGenre(k || null); return Disc.genre(); },
    /** "Toate pe X": films and/or series (all|movie|tv), the order (pop|new|top|az); null keeps one. */
    setAll: function (type, sort) { Disc.setAll(type, sort); return Disc.all(); },
    dayMonth: function (iso, long) { return D.dayMonth(iso, L(), !!long); },
    // Caută: the stick's titles at once (their keys, best first), TMDB's a moment later (searchNet), kept answers
    // without asking (searchCached: null when not asked yet), the service of one title, the popular ones, the last searches
    searchStick: function (q) {
      return Find.stick(q, 40).map(function (x) {
        var t = x.t, m = Meta.get(t.key), kind = t.kind === 'show' && m && m.isAnime ? 'anime' : t.kind;   // core/src/meta.js displayKind
        return { key: t.key, sub: kindText(kind, (m && m.year) || t.year) };
      });
    },
    searchCached: function (pid, q) { var r = Find.cached(q); return r ? netPage(pid, q, r) : null; },
    searchNet: function (pid, q) { return Find.net(q).then(function (r) { return netPage(pid, q, r); }); },
    searchWhere: function (pid, id) { var c = Recs.find(pid, id); return c ? Find.where(c).then(provOf, function () { return null; }) : null; },
    searchPopular: function (pid) { return Find.trending().then(function (items) { var stick = Recs.stickCheck(); return items.filter(function (c) { return !stick(c); }).map(function (c) { return searchDress(pid, c, stick); }); }); },
    searchRecent: function (pid) { return Find.recent(pid); },
    searchRemember: function (pid, q) { return Find.remember(pid, q); },
    searchTexts: function () { return { type: T().srType, recent: T().srRecent, popular: T().srPopular, onStick: T().srOnStick, notOnStick: T().srNotOnStick, looking: T().srLooking, cancel: T().cancel || '' }; }
  };
})();
