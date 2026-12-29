/* com.household.player.service — webOS TV JS service (Node 12 on webOS 23, Node 16 on webOS 25).
 * Web apps on webOS follow CORS and cannot open UDP or SMB sockets, so these operations live here.
 * ES5/ES2017 syntax only (no optional chaining) so it also runs on Node 12. */
'use strict';
var core;
try { core = require('./core'); } catch (e) { core = require('../../core/src'); }
var httpx = require('./lib/http');
var zlib = require('zlib');
var discover = require('./lib/ssdp');
var share = require('./lib/share');
var VERSION = '0.3.42';
var VIDEO_OR_SUB = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|vob|wmv|flv|3gp|ogm|divx|rmvb|srt|ass|ssa|vtt|sup|idx|sub)$/i;

function err(e) {
  var msg = core.redact.redact(String(e && (e.message || e.code) || e));
  return { returnValue: false, errorCode: (e && e.code) || 'ERROR', errorText: msg };
}
function b64(buf) { return Buffer.from(buf).toString('base64'); }
function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
function list(v) { return Array.isArray(v) ? v : []; }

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

  /** Cluster index of an MKV (where each few seconds start in the file), so embedded subtitles can be read from the
   *  spot being watched first. */
  mkvCues: function (p) {
    var off = num(p.offset, -1); if (off < 0) throw new Error('offset required');
    return httpx.getRange(p.url, off, off + 31).then(function (h) {
      var b = new Uint8Array(h.bytes), id = core.mkv.readVint(b, 0, true), sz = id && core.mkv.readVint(b, id.length, false);
      if (!id || id.value !== 0x1c53bb6b || !sz || sz.unknown) throw new Error('no Cues at ' + off);
      var total = id.length + sz.length + sz.value; if (total > 8 * 1024 * 1024) throw new Error('Cues too large');
      return httpx.getRange(p.url, off, off + total - 1).then(function (r) { return { points: core.mkv.parseCues(new Uint8Array(r.bytes), num(p.segmentStart, 0), num(p.scale, 1000000)) }; });
    });
  },

  /** Text of embedded MKV subtitles (SRT/ASS) in one piece of the file: the TV's player does not hand them to apps.
   *  p: {url, size, offset, tracks:[n], ass:{n:true}, ctx, scale, bytes}. Call again from `next` until done. */
  mkvText: function (p) {
    var off = num(p.offset, -1), size = num(p.size, Infinity), want = list(p.tracks).map(Number), ass = p.ass && typeof p.ass === 'object' ? p.ass : {};
    if (off < 0 || off >= size) return Promise.resolve({ cues: [], next: off, done: true, lastMs: null });
    var end = Math.min(off + Math.min(num(p.bytes, 4194304), 8388608), size) - 1;
    return httpx.getRange(p.url, off, end).then(function (r) {
      var x = core.mkv.extractBlocks(new Uint8Array(r.bytes), off, want, p.ctx || null), k = num(p.scale, 1000000) / 1e6;
      if (x.next <= off) throw new Error('no progress at ' + off);
      var cues = x.blocks.map(function (bl) {
        var start = Math.round(bl.ts * k);
        return { track: bl.track, start: start, end: bl.dur ? start + Math.round(bl.dur * k) : null, text: core.mkv.subText(Buffer.from(bl.data).toString('utf8'), !!ass[bl.track]) };
      }).filter(function (c) { return !!c.text; });
      return { cues: cues, next: x.next, ctx: x.ctx, done: x.next >= size, lastMs: typeof x.ctx.ts === 'number' ? Math.round(x.ctx.ts * k) : null };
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

  /** Air dates of one followed series for "Episoade noi" (TVmaze, no key). Only the series name, year and TVmaze id go out. */
  airedFetch: function (p) {
    var q = { title: String(p.title || ''), year: num(p.year, 0) || null, tvmazeId: num(p.tvmazeId, 0) || null };
    if (!q.title && !q.tvmazeId) throw new Error('title required');
    return core.neweps.fetchAired(q, tvmazeJson);
  },

  /** TMDB, for "Pentru tine" (what is like a title the profile watched, the page of a suggestion) and "Descoperă" (the
   *  lists of what is new on the services in Romania, in cinemas…). The household's own key
   *  (HouseholdPlayer/tmdb-key.txt on the stick) comes from the app. Only title names and ids go out (those of watched
   *  titles too) and the category asked for, never media, progress or times. Paths and fields outside a short list are
   *  refused; adult titles are never asked for. Answers {data} (null when TMDB does not know it). */
  tmdb: function (p) {
    var path = String(p.path || ''), key = String(p.key || '').replace(/\s+/g, '');
    if (!core.recs.tmdbPathOk(path)) throw new Error('TMDB path not allowed');
    if (!/^[A-Za-z0-9._-]{20,600}$/.test(key)) { var bad = new Error('no usable TMDB key'); bad.code = 'HH_TMDB_KEY'; throw bad; }
    var q = p.query || {}, parts = [], APPEND = '(credits|aggregate_credits|recommendations|watch/providers|translations|videos)';
    Object.keys(q).forEach(function (k) {
      if (!core.discover.QUERY_FIELDS.test(k) || k === 'include_adult' || q[k] === null || q[k] === undefined || q[k] === '') return;
      if (k === 'append_to_response' && !new RegExp('^' + APPEND + '(,' + APPEND + ')*$').test(String(q[k]))) return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(q[k])));
    });
    if (/^\/(discover|search)\//.test(path)) parts.push('include_adult=false');
    var bearer = key.length > 40;   // the long "API Read Access Token" works as well as the short "API Key"
    if (!bearer) parts.push('api_key=' + encodeURIComponent(key));
    var headers = { 'User-Agent': 'Filmoteca/0.3 (personal home media player)', Accept: 'application/json' };
    if (bearer) headers.Authorization = 'Bearer ' + key;
    var url = (process.env.HH_TMDB_URL || 'https://api.themoviedb.org/3') + path + (parts.length ? '?' + parts.join('&') : '');
    return httpx.request('GET', url, headers, null, { maxBytes: 4 * 1024 * 1024, timeout: 15000 }).then(function (r) {
      if (r.status === 401) { var e = new Error('TMDB did not accept the key'); e.code = 'HH_TMDB_KEY'; throw e; }
      if (r.status === 404) return { data: null };
      if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from TMDB');
      try { return { data: JSON.parse(r.body.toString('utf8')) }; } catch (e2) { throw new Error('TMDB answered something that is not JSON'); }
    });
  },
  /** "Cinema Craiova": one answer of the cinemas' own programme pages (Inspire, Cineplexx; no key), read into the small
   *  form of core/src/cinema.js. what: a cinema's key with a date, or 'soonI' | 'soonC'; nothing else can be asked. */
  cinema: function (p) {
    var what = String(p.what || ''), base = { inspire: process.env.HH_INSPIRE_URL, cineplexx: process.env.HH_CINEPLEXX_URL };
    var url = core.cinema.url(what, p.date, base); if (!url) throw new Error('unknown programme');
    return httpx.request('GET', url, { 'User-Agent': 'Filmoteca/0.3 (personal home media player)', Accept: 'application/json' }, null, { maxBytes: 4 * 1024 * 1024, timeout: 15000 }).then(function (r) {
      if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from the cinema programme');
      var data; try { data = JSON.parse(r.body.toString('utf8')); } catch (e) { throw new Error('the cinema programme is not JSON'); }
      return core.cinema.parse(what, data);
    });
  },
  /** AniList (no key): the fans' suggestions for one anime (query "recs"), one anime's page (query "details") or only
   *  its trailer (query "trailer", for the page of an anime on the stick). */
  anilist: function (p) {
    var id = num(p.id, 0); if (!(id > 0) || id % 1 !== 0) throw new Error('id required');
    var query = p.query === 'details' ? core.recs.ANILIST_DETAILS : p.query === 'trailer' ? core.recs.ANILIST_TRAILER : core.recs.ANILIST_RECS;
    return getJson(process.env.HH_ANILIST_URL || 'https://graphql.anilist.co', JSON.stringify({ query: query, variables: { id: id } }))
      .then(function (o) { return { media: (o && o.data && o.data.Media) || null }; });
  },

  /** IMDb ratings of the household's titles: IMDb's whole ratings file (about 8 MB, free for personal use) is read as it
   *  downloads and only the ids asked for are kept, so IMDb never learns which titles are on the stick.
   *  Answers {values: {tt…: [rating, votes] | null}}. */
  imdbRatings: function (p) {
    var ids = list(p.ids).map(String).filter(function (id) { return /^tt\d{7,10}$/.test(id); }).slice(0, 5000);
    if (!ids.length) return { values: {} };
    var scan = core.meta.ratingsScanner(ids), gunzip = zlib.createGunzip(), t0 = Date.now(), bytes = 0, broken = null;
    var done = new Promise(function (resolve, reject) {
      gunzip.on('data', function (d) { bytes += d.length; scan.push(d.toString('latin1')); });
      gunzip.on('end', resolve); gunzip.on('error', function (e) { broken = new Error('the IMDb ratings file could not be unpacked: ' + e.message); reject(broken); });
    });
    done.catch(function () {});   // reported below, once the download has stopped
    var headers = { 'User-Agent': 'Filmoteca/0.3 (personal home media player)', 'Accept-Encoding': 'identity' };
    return httpx.request('GET', process.env.HH_RATINGS_URL || core.meta.RATINGS_URL, headers, null, { maxBytes: 64 * 1024 * 1024, timeout: 30000, sink: function (c) { if (broken) throw broken; gunzip.write(c); } }).then(function (r) {
      if (r.status !== 200) { gunzip.destroy(); throw new Error('HTTP ' + r.status + ' from datasets.imdbws.com'); }
      gunzip.end();
      return done;
    }, function (e) { gunzip.destroy(); throw e; }).then(function () {
      if (bytes < 1024 * 1024) throw new Error('the IMDb ratings file looks incomplete (' + bytes + ' bytes)');
      return { values: scan.end(), ms: Date.now() - t0, bytes: bytes };
    });
  },

  /** Intro and ending times from AniSkip (free, no key) for several episodes of one anime. Called in the background for
   *  every episode in the library, not when one is played, so the service never learns what is being watched.
   *  Answers {found: {n: [[type, startMs, endMs, lengthMs], ...]}}; episodes that could not be asked are left out. */
  aniskip: function (p) {
    var malId = num(p.malId, 0), eps = list(p.episodes).map(Number).filter(function (n) { return n > 0 && n < 5000; }).slice(0, 40);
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

  /** Recap, intro and credits times of TV series episodes from TheIntroDB and IntroDB (both free, no key), by IMDb id.
   *  Like aniskip: asked in the background for every episode in the library, never when one is played.
   *  p: {imdbId, episodes: [[season, episode, ask "ti" | "t" | "i"], ...]}. Answers {found: {"s2e5": {t: list, i: list}}},
   *  lists [[type, startMs, endMs | null, flag?], ...]; a database that did not answer is left out of that episode, so
   *  only it is asked again later. A database that fails 3 times is not asked any more in this call, and no new episode
   *  is started after 40 s (the app waits 60 s). */
  segdb: function (p) {
    var id = String(p.imdbId || '');
    if (!core.skips.imdbOk(id)) throw new Error('imdbId required');
    var eps = list(p.episodes).map(function (x) { return [num(x && x[0], -1), num(x && x[1], 0), /^(ti|t|i)$/.test(x && x[2]) ? x[2] : 'ti']; })
      .filter(function (x) { return x[0] >= 1 && x[0] < 200 && x[1] > 0 && x[1] < 5000 && x[0] === Math.floor(x[0]) && x[1] === Math.floor(x[1]); }).slice(0, 30);
    var found = {}, fails = { t: 0, i: 0 }, answered = 0, t0 = Date.now(), deadline = num(process.env.HH_SEGDB_DEADLINE_MS, 40000);
    var parse = { t: core.skips.parseTheIntroDb, i: core.skips.parseIntroDb };
    function pause() { return new Promise(function (r) { setTimeout(r, 150); }); }
    function ask(side, url, out) {
      if (fails[side] >= 3) return Promise.resolve();
      return segJson(url).then(function (o) { out[side] = parse[side](o); answered++; }, function () { fails[side]++; }).then(pause);
    }
    return eps.reduce(function (pr, x) {
      return pr.then(function () {
        if ((fails.t >= 3 && fails.i >= 3) || Date.now() - t0 > deadline) return null;
        var urls = core.skips.segUrls(id, x[0], x[1]).map(function (u) {   // tests point both at a local fake
          return process.env.HH_SEGDB_URL ? u.replace('https://api.theintrodb.org', process.env.HH_SEGDB_URL + '/tidb').replace('https://api.introdb.app', process.env.HH_SEGDB_URL + '/idb') : u;
        }), out = {};
        return (x[2].indexOf('t') >= 0 ? ask('t', urls[0], out) : Promise.resolve())
          .then(function () { return x[2].indexOf('i') >= 0 ? ask('i', urls[1], out) : null; })
          .then(function () { if (out.t || out.i) found['s' + x[0] + 'e' + x[1]] = out; });
      });
    }, Promise.resolve()).then(function () {
      if (eps.length && !answered && fails.t + fails.i >= 2) throw new Error('TheIntroDB / IntroDB unreachable');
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
/** Like getJson, but only a real answer (200, or 404 = nothing known) counts: a proxy page, a refusal or a broken
 *  body is a failure, so the episode is asked again later instead of being saved as "nothing known". */
function segJson(url, arrays, maxBytes) {
  var headers = { 'User-Agent': 'Filmoteca/0.3 (personal home media player)', Accept: 'application/json' };
  return httpx.request('GET', url, headers, null, { maxBytes: maxBytes || 256 * 1024, timeout: 15000 }).then(function (r) {
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from ' + url.split('/')[2]);
    var o; try { o = JSON.parse(r.body.toString('utf8')); } catch (e) { throw new Error('not JSON from ' + url.split('/')[2]); }
    if (!o || typeof o !== 'object' || (Array.isArray(o) && !arrays)) throw new Error('unexpected answer from ' + url.split('/')[2]);
    return o;
  });
}
/** TVmaze for "Episoade noi": lists are answers, and a failure keeps the dates the TV already has (asked again in an hour). */
function tvmazeJson(url) { return segJson(url, true, 8 * 1024 * 1024); }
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

/* webOS stops a JS service that has been idle for a few seconds; the next call then waits for Node to start again and
 * for a new login on the share, which felt like a slow remote after leaving the TV alone. While the app is open it holds
 * a "keepAlive" subscription, and the service stays up; when the app closes, the subscription ends and so does that. */
function keepAlive(service) {
  var subs = {}, activity = null;
  function count() { return Object.keys(subs).length; }
  service.register('keepAlive', function (message) {
    if (message.isSubscription) {
      subs[message.uniqueToken] = message;
      if (!activity && service.activityManager) {
        try { service.activityManager.create('hhKeepAlive', function (a) { activity = a; }); } catch (e) { /* older firmware: the subscription alone */ }
      }
    }
    message.respond({ returnValue: true, subscribed: !!message.isSubscription, version: VERSION });
  }, function (message) {
    delete subs[message.uniqueToken];
    if (!count() && activity) { try { service.activityManager.complete(activity, function () {}); } catch (e) { /* ignore */ } activity = null; }
  });
}

if (require.main === module || process.env.HH_SERVICE_TEST !== '1') {
  var Service;
  try { Service = require('webos-service'); } catch (e) { Service = null; }
  if (Service) {
    var service = new Service('com.household.player.service');
    Object.keys(handlers).forEach(function (n) { service.register(n, wrap(n)); });
    keepAlive(service);
  }
}
module.exports = { handlers: handlers, wrap: wrap, sniff: sniff, keepAlive: keepAlive };
