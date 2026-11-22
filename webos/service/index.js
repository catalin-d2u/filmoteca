/* com.household.player.service — webOS TV JS service (Node 12 on webOS 23, Node 16 on webOS 25).
 * Web apps on webOS follow CORS and cannot open UDP or SMB sockets, so these operations live here.
 * ES5/ES2017 syntax only (no optional chaining) so it also runs on Node 12. */
'use strict';
var core;
try { core = require('./core'); } catch (e) { core = require('../../core/src'); }
var httpx = require('./lib/http');
var discover = require('./lib/ssdp');
var share = require('./lib/share');
var VERSION = '0.3.0';
var VIDEO_OR_SUB = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|vob|wmv|srt|ass|ssa|vtt|sup|idx|sub)$/i;

function err(e) {
  var msg = core.redact.redact(String(e && (e.message || e.code) || e));
  return { returnValue: false, errorCode: (e && e.code) || 'ERROR', errorText: msg };
}
function b64(buf) { return Buffer.from(buf).toString('base64'); }
function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }

var handlers = {
  ping: function () { return { version: VERSION, node: process.version, platform: process.platform, arch: process.arch }; },

  discover: function (p) { return discover(core, num(p.seconds, 3)).then(function (servers) { return { servers: servers }; }); },

  describe: function (p) {
    return httpx.request('GET', p.location, { 'User-Agent': 'HouseholdPlayer/1.0' }, null, { maxBytes: 512 * 1024 }).then(function (r) {
      if (r.status !== 200) throw new Error('description HTTP ' + r.status);
      return { device: core.dlna.parseDescription(r.body.toString('utf8'), p.location) };
    });
  },

  browse: function (p) {
    var body = core.dlna.browseEnvelope(String(p.objectId || '0'), p.flag, num(p.start, 0), num(p.count, 200), p.serviceType);
    return httpx.request('POST', p.controlURL, core.dlna.browseHeaders(p.serviceType), body, { maxBytes: 4 * 1024 * 1024 }).then(function (r) {
      var text = r.body.toString('utf8');
      if (r.status !== 200 && !/Fault/.test(text)) throw new Error('Browse HTTP ' + r.status);
      return core.dlna.parseBrowseResponse(text);
    });
  },

  httpRange: function (p) {
    var start = num(p.start, 0), end = num(p.end, start + 65535);
    if (end - start > 2 * 1024 * 1024) throw new Error('range too large');
    return httpx.getRange(p.url, start, end).then(function (r) { return { status: r.status, base64: b64(r.bytes), contentRange: r.contentRange, rangeIgnored: !!r.rangeIgnored }; });
  },

  fingerprintUrl: function (p) {
    var size = num(p.size, -1); if (size < 0) throw new Error('size required');
    var statuses = [];
    return core.identity.fingerprintWith(size, function (s, e) { return httpx.getRange(p.url, s, e).then(function (r) { statuses.push(r.status); return new Uint8Array(r.bytes); }); })
      .then(function (id) { return { itemId: id, rangeStatus: statuses }; });
  },

  /** Container/track probe of an HTTP media URL (MKV/WebM only; other containers report container type). */
  probeUrl: function (p) {
    var size = num(p.size, Infinity);
    return httpx.getRange(p.url, 0, 262143).then(function (r) {
      var b = new Uint8Array(r.bytes), res = core.mkv.probe(b);
      if (!res.container) { res.container = sniff(b); return res; }
      var more = Promise.resolve();
      if (res.needOffset && res.needOffset < size) {
        more = httpx.getRange(p.url, res.needOffset, res.needOffset + 262143).then(function (r2) {
          var t = core.mkv.probe(new Uint8Array(r2.bytes), { tracksOnly: true });
          res.tracks = t.tracks; res.complete = t.complete; res.note = 'Tracks read at offset ' + res.needOffset + ' (from SeekHead)';
        });
      }
      // chapters (for "Sari peste intro"): often stored after the fonts of anime releases, so read them where SeekHead says
      return more.then(function () {
        if (res.chapters || !res.chaptersOffset || res.chaptersOffset >= size) return res;
        return httpx.getRange(p.url, res.chaptersOffset, res.chaptersOffset + 65535).then(function (r3) {
          res.chapters = core.mkv.probe(new Uint8Array(r3.bytes), { chaptersOnly: true }).chapters; return res;
        }, function () { return res; });
      });
    });
  },

  fetchText: function (p) {
    return httpx.request('GET', p.url, {}, null, { maxBytes: num(p.maxBytes, 4 * 1024 * 1024) }).then(function (r) {
      if (r.status !== 200) throw new Error('HTTP ' + r.status); return { base64: b64(r.body), contentType: r.headers['content-type'] || null };
    });
  },

  /** Poster, backdrop, description and episode names for one library title (TVmaze, AniList, iTunes, Wikipedia; no keys).
   *  Only the title, year and kind are sent out. Fails when the services cannot be reached, so the app retries later. */
  metaFetch: function (p) {
    var t = { title: String(p.title || ''), year: num(p.year, 0) || null, kind: String(p.kind || 'movie') };
    if (!t.title) throw new Error('title required');
    return core.meta.fetchTitle(t, getJson).then(function (m) { if (!m) throw new Error('metadata services unreachable'); return { meta: m }; });
  },

  /** Intro and ending times from AniSkip (free, no key) for several episodes of one anime. Called in the background for
   *  every episode in the library, not when one is played, so the service never learns what is being watched.
   *  Answers {found: {n: [[type, startMs, endMs, lengthMs], ...]}}; episodes that could not be asked are left out. */
  aniskip: function (p) {
    var malId = num(p.malId, 0), eps = (p.episodes || []).map(Number).filter(function (n) { return n > 0 && n < 5000; }).slice(0, 40);
    if (!malId) throw new Error('malId required');
    var found = {}, failures = 0;
    return eps.reduce(function (pr, n) {
      return pr.then(function () {
        if (failures >= 3) return null;
        return getJson(core.skips.aniskipUrl(malId, n)).then(function (o) { found[n] = core.skips.parseAniskip(o); }, function () { failures++; })
          .then(function () { return new Promise(function (r) { setTimeout(r, 120); }); });
      });
    }, Promise.resolve()).then(function () {
      if (failures >= 3 && !Object.keys(found).length) throw new Error('AniSkip unreachable');
      return { found: found };
    });
  },

  // ---------- share (SMB2 / FTP) ----------
  shareTest: function (p) {
    var o = share.ops(p.cfg), t0 = Date.now();
    return o.list(p.cfg, '').then(function (l) { return { ok: true, entries: l.length, ms: Date.now() - t0, proto: p.cfg.proto, smbDialect: p.cfg.proto === 'smb' ? '2.0.2 (client maximum)' : null }; });
  },
  shareList: function (p) { return share.ops(p.cfg).list(p.cfg, p.dir).then(function (l) { return { entries: l }; }); },
  shareRead: function (p) {
    var hasRange = p.start !== undefined && p.end !== undefined;
    if (hasRange && p.end - p.start > 4 * 1024 * 1024) throw new Error('range too large');
    return share.ops(p.cfg).read(p.cfg, p.path, hasRange ? num(p.start, 0) : undefined, hasRange ? num(p.end, 0) : undefined).then(function (buf) {
      if (!hasRange && buf.length > 8 * 1024 * 1024) throw new Error('file too large for shareRead');
      return p.encoding === 'utf8' ? { text: buf.toString('utf8') } : { base64: b64(buf) };
    });
  },
  shareWriteNew: function (p) {
    if (!/^HouseholdPlayer\//.test(share.clean(p.path))) throw new Error('writes are only allowed inside HouseholdPlayer/');
    var buf = Buffer.from(String(p.text || ''), 'utf8'); if (buf.length > 1024 * 1024) throw new Error('record too large');
    return share.ops(p.cfg).writeNew(p.cfg, p.path, buf).then(function () { return { bytes: buf.length }; });
  },
  shareRemove: function (p) {
    if (!/^HouseholdPlayer\//.test(share.clean(p.path))) throw new Error('deletes are only allowed inside HouseholdPlayer/');
    return share.ops(p.cfg).remove(p.cfg, p.path).then(function () { return {}; });
  },
  shareMkdirp: function (p) {
    if (!/^HouseholdPlayer(\/|$)/.test(share.clean(p.dir))) throw new Error('folders are only created inside HouseholdPlayer/');
    return share.ops(p.cfg).mkdirp(p.cfg, p.dir).then(function () { return {}; });
  },
  shareRename: function (p) {
    if (!/^HouseholdPlayer\//.test(share.clean(p.from)) || !/^HouseholdPlayer\//.test(share.clean(p.to))) throw new Error('renames are only allowed inside HouseholdPlayer/');
    return share.ops(p.cfg).rename(p.cfg, p.from, p.to, !!p.replace).then(function () { return {}; });
  },
  shareWalk: function (p) { return share.walk(p.cfg, p.dir || '', num(p.maxDepth, 6), num(p.maxFiles, 5000), VIDEO_OR_SUB); },
  shareFingerprint: function (p) {
    var o = share.ops(p.cfg), size = num(p.size, -1); if (size < 0) throw new Error('size required');
    return core.identity.fingerprintWith(size, function (s, e) { return o.read(p.cfg, p.path, s, e).then(function (b) { return new Uint8Array(b); }); })
      .then(function (id) { return { itemId: id }; });
  }
};
function getJson(url, body) {
  var headers = { 'User-Agent': 'Filmoteca/0.3 (personal home media player)', Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  return httpx.request(body ? 'POST' : 'GET', url, headers, body || null, { maxBytes: 8 * 1024 * 1024, timeout: 15000 }).then(function (r) {
    if (r.status === 404) return null;
    if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status + ' from ' + url.split('/')[2]);
    try { return JSON.parse(r.body.toString('utf8')); } catch (e) { return null; }
  });
}
function sniff(b) {
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4/mov';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'avi';
  if (b[0] === 0x47 && b[188] === 0x47) return 'mpeg-ts';
  if (b[4] === 0x47 && b[196] === 0x47) return 'm2ts';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xba) return 'mpeg-ps';
  return 'unknown';
}

function wrap(name) {
  return function (message) {
    var payload = message.payload || {};
    Promise.resolve().then(function () { return handlers[name](payload); })
      .then(function (res) { res = res || {}; res.returnValue = true; message.respond(res); }, function (e) { message.respond(err(e)); });
  };
}

if (require.main === module || process.env.HH_SERVICE_TEST !== '1') {
  var Service;
  try { Service = require('webos-service'); } catch (e) { Service = null; }
  if (Service) {
    var service = new Service('com.household.player.service');
    Object.keys(handlers).forEach(function (n) { service.register(n, wrap(n)); });
  }
}
module.exports = { handlers: handlers, wrap: wrap, sniff: sniff };
