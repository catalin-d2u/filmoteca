/* Access to the router's USB share from the TV: SMB2 (pure-JS @marsaud/smb2) or LAN FTP (basic-ftp).
 * cfg: {proto:'smb'|'ftp', host, share, root, username, password, domain, port}
 * Paths from the app are forward-slash and relative to cfg.root on the share.
 * Credentials arrive with each call from the app's private storage. They are never logged or written. */
'use strict';
var path = require('path'), stream = require('stream');
var SMB2 = null, ftp = null;
function smbLib() {
  if (!SMB2) {
    // Swap the NTLMv1-only 'ntlm' dependency for our NTLMv2 implementation before smb2 loads it.
    var smbDir = path.dirname(require.resolve('@marsaud/smb2/package.json'));
    var ntlmPath = require.resolve('ntlm', { paths: [smbDir] });
    var Module = require('module'), m = new Module(ntlmPath, module);
    m.filename = ntlmPath; m.loaded = true; m.exports = require('./ntlmv2');
    require.cache[ntlmPath] = m;
    SMB2 = require('@marsaud/smb2');
    patchPendingResponses(require(path.join(smbDir, 'lib/tools/smb2-forge')), require(path.join(smbDir, 'lib/tools/smb2-message')));
    patchReaddir(SMB2, smbDir);
  }
  return SMB2;
}
/* @marsaud/smb2 0.18 never closed a listed folder: its readdir sent CLOSE with the list of names instead of the folder's
 * handle, so every listing left one folder open on the router. The app lists HouseholdPlayer folders on every save
 * (every 10 s while a video plays), so a long evening left thousands of open handles on the router's SMB server.
 * The same steps, with the right handle closed (also after an error). */
function patchReaddir(SMB, smbDir) {
  var Forge = require(path.join(smbDir, 'lib/tools/smb2-forge')), Conn = require(path.join(smbDir, 'lib/tools/smb2-connection'));
  var autoPromise = require(path.join(smbDir, 'lib/tools/auto-promise')), stats = require(path.join(smbDir, 'lib/tools/stats.js'));
  function readdir(dir, options, cb) {
    var connection = this;
    if (typeof options === 'function') { cb = options; options = {}; }
    var map = options && options.stats ? function (v) { var o = stats(v); o.name = v.Filename; return o; } : function (v) { return v.Filename; };
    Forge.request('open', { path: dir }, connection, function (err, handle) {
      if (err) return cb(err);
      var out = [];
      function close(e, v) { Forge.request('close', handle, connection, function () { cb(e, v); }); }
      (function query() {
        Forge.request('query_directory', handle, connection, function (e2, files) {
          if (e2) return e2.code === 'STATUS_NO_MORE_FILES' ? close(null, out) : close(e2);
          try { files.forEach(function (v) { if (v.Filename !== '.' && v.Filename !== '..') out.push(map(v)); }); } catch (e3) { return close(e3); }
          query();
        });
      })();
    });
  }
  SMB.prototype.readdir = autoPromise(Conn.requireConnect(readdir));
}
/* @marsaud/smb2 dispatches the first reply it sees for a MessageId. An SMB2 server may first send an
 * interim STATUS_PENDING reply (async), then the real one, so the client failed with STATUS_PENDING.
 * Samba does this under parallel reads. Interim replies are now dropped, and the final reply is delivered. */
function patchPendingResponses(Forge, SMB2Message) {
  if (Forge.__hhPatched) return; Forge.__hhPatched = true;
  Forge.response = function (c) {
    c.responses = {}; c.responsesCB = {}; c.responseBuffer = Buffer.alloc(0);
    return function (chunk) {
      c.responseBuffer = Buffer.concat([c.responseBuffer, chunk]);
      while (c.responseBuffer.length >= 4) {
        var len = (c.responseBuffer.readUInt8(1) << 16) + c.responseBuffer.readUInt16BE(2);
        if (c.responseBuffer.length < len + 4) break;
        var r = c.responseBuffer.slice(4, len + 4);
        c.responseBuffer = c.responseBuffer.slice(len + 4);
        if (r.length >= 64 && r.readUInt32LE(8) === 0x00000103 && (r.readUInt32LE(16) & 0x2)) continue;   // interim async STATUS_PENDING
        var message = new SMB2Message(); message.parseBuffer(r);
        var mId = message.getHeaders().MessageId.toString('hex');
        if (c.responsesCB[mId]) { var cb = c.responsesCB[mId]; delete c.responsesCB[mId]; cb(message); } else c.responses[mId] = message;
      }
    };
  };
}
function ftpLib() { if (!ftp) ftp = require('basic-ftp'); return ftp; }

var pool = {};   // reuse connections while the service stays alive
function poolKey(cfg) { return [cfg.proto, cfg.host, cfg.share, cfg.username, cfg.domain, cfg.port].join('|'); }

function clean(p) {
  p = String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
  if (p.split('/').indexOf('..') >= 0) throw new Error('path escapes share');
  return p;
}
function join(cfg, p) { var r = clean(cfg.root), q = clean(p); return r && q ? r + '/' + q : r || q; }

// ---------- SMB ----------
/* Three things in @marsaud/smb2 made the app hang until the 60 s call timeout ("Folderul partajat nu răspunde"):
 *  - two calls on a connection that is not open yet each start their own login on the same socket and never get an answer
 *    (always the case after an idle pause, when several reads and writes start together);
 *  - a connection the router closes or drops stays "connected" and calls on it wait forever;
 *  - nothing has a time limit.
 * So: the first call opens the connection while the others wait for it, a closed or silent connection is thrown away
 * (its waiting calls fail at once and reads are retried on a new connection), and every call has a time limit. */
var IDLE_MS = 20000, OP_MS = +process.env.HH_SMB_OP_MS || 20000;   // env only for tests
function smbClient(cfg) {
  var k = poolKey(cfg), ent = pool[k];
  if (ent && !ent.dead) return ent;
  var S = smbLib();
  var c = new S({ share: '\\\\' + cfg.host + '\\' + cfg.share, domain: cfg.domain || 'WORKGROUP', username: cfg.username || 'guest', password: cfg.password || '', port: cfg.port || 445, autoCloseTimeout: 0 });
  ent = { k: k, c: c, dead: false, active: 0, pending: [], gate: null, t: null };
  ent.die = function (why) {
    if (ent.dead) return; ent.dead = true; clearTimeout(ent.t);
    if (pool[k] === ent) delete pool[k];
    try { c.connected = false; c.socket.destroy(); } catch (e) { /* ignore */ }
    var waiting = ent.pending; ent.pending = [];
    waiting.forEach(function (rej) { var e = new Error('SMB connection lost (' + why + ')'); e.code = 'HH_SMB_LOST'; rej(e); });
  };
  if (c.socket) {
    c.socket.on('end', function () { ent.die('closed by the router'); });
    c.socket.on('close', function () { ent.die('closed'); });
    c.socket.on('error', function (e) { ent.die(e && (e.code || e.message) || 'socket error'); });
  }
  pool[k] = ent; idle(ent);
  return ent;
}
function idle(ent) {
  clearTimeout(ent.t);
  if (ent.dead || ent.active) return;
  ent.t = setTimeout(function () {
    if (ent.active || ent.dead) return;
    ent.dead = true; if (pool[ent.k] === ent) delete pool[ent.k];
    try { ent.c.disconnect(); } catch (e) { /* ignore */ }
  }, IDLE_MS);
}
/** Runs fn(client) on ent with a time limit; a call that gets no answer throws the connection away. */
function guarded(ent, fn, ms) {
  return new Promise(function (resolve, reject) {
    var done = false, timer;
    function finish(ok, v) {
      if (done) return; done = true; clearTimeout(timer);
      var i = ent.pending.indexOf(fail); if (i >= 0) ent.pending.splice(i, 1);
      ent.active--; idle(ent);
      (ok ? resolve : reject)(v);
    }
    function fail(e) { finish(false, e); }
    ent.active++; clearTimeout(ent.t); ent.pending.push(fail);
    timer = setTimeout(function () {
      var e = new Error('the router did not answer for ' + Math.round(ms / 1000) + ' s'); e.code = 'HH_SMB_TIMEOUT';
      finish(false, e); ent.die('no answer');
    }, ms);
    Promise.resolve().then(function () { return fn(ent.c); }).then(function (v) { finish(true, v); }, fail);
  });
}
function smbPath(cfg, p) { return join(cfg, p).replace(/\//g, '\\'); }
function dropPool(cfg) { var e = pool[poolKey(cfg)]; if (e) e.die('dropped'); }
function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
/** opts.retry: the call can safely run twice (reads, listing, creating folders) and is retried once on a new connection. */
function withSmb(cfg, fn, opts, attempt) {
  opts = opts || {}; attempt = attempt || 0;
  var ent = smbClient(cfg), run;
  if (ent.c.connected) run = guarded(ent, fn, opts.ms || OP_MS);
  else if (!ent.gate) {   // this call logs in; a failed login throws the connection away so the next call starts afresh
    run = guarded(ent, fn, opts.ms || OP_MS);
    var opened = function () { if (!ent.c.connected) ent.die('login failed'); };
    ent.gate = run.then(opened, function (e) { ent.gateErr = e; opened(); });
  } else run = ent.gate.then(function () {
    if (ent.dead || !ent.c.connected) { if (ent.gateErr) throw ent.gateErr; var e = new Error('SMB connection could not be opened'); e.code = 'HH_SMB_LOST'; throw e; }
    return guarded(ent, fn, opts.ms || OP_MS);
  });
  return run.catch(function (e) {
    var code = String(e && (e.code || e.message));
    // A handle closed a moment ago (e.g. right after readFile) can still block delete/open briefly.
    if (/SHARING_VIOLATION|DELETE_PENDING/.test(code) && attempt < 4) return delay(150 * (attempt + 1)).then(function () { return withSmb(cfg, fn, opts, attempt + 1); });
    if (/EPIPE|ECONNRESET|EALREADY|closed|STATUS_USER_SESSION_DELETED|STATUS_NETWORK_NAME_DELETED/.test(code)) ent.die(code);
    if (opts.retry && attempt < 1 && (ent.dead || /HH_SMB_/.test(code))) return withSmb(cfg, fn, opts, attempt + 1);
    throw e;
  });
}

var smb = {
  list: function (cfg, dir) {
    return withSmb(cfg, function (c) {
      return c.readdir(smbPath(cfg, dir), { stats: true }).then(function (list) {
        return list.map(function (s) { return { name: s.name, isDir: s.isDirectory(), size: s.size, mtime: s.mtime ? s.mtime.getTime() : null }; });
      }, function (e) { if (/STATUS_OBJECT_(NAME|PATH)_NOT_FOUND/.test(e.code || e.message)) return []; throw e; });
    }, { retry: true });
  },
  read: function (cfg, p, start, end) {
    return withSmb(cfg, function (c) {
      if (start === undefined) return c.readFile(smbPath(cfg, p));
      return new Promise(function (resolve, reject) {
        c.createReadStream(smbPath(cfg, p), { start: start, end: end }, function (err, rs) {
          if (err) return reject(err);
          var chunks = []; rs.on('data', function (d) { chunks.push(d); }); rs.on('end', function () { resolve(Buffer.concat(chunks)); }); rs.on('error', reject);
        });
      });
    }, { retry: true, ms: 45000 });
  },
  writeNew: function (cfg, p, buf) { return withSmb(cfg, function (c) { return c.writeFile(smbPath(cfg, p), buf, { flag: 'wx' }); }); },
  remove: function (cfg, p) { return withSmb(cfg, function (c) { return c.unlink(smbPath(cfg, p)); }); },
  rename: function (cfg, a, b, replace) { return withSmb(cfg, function (c) { return c.rename(smbPath(cfg, a), smbPath(cfg, b), { replace: !!replace }); }); },
  mkdirp: function (cfg, dir) {
    var parts = clean(dir).split('/').filter(Boolean), acc = '';
    return withSmb(cfg, function (c) {
      return parts.reduce(function (pr, part) {
        return pr.then(function () {
          acc = acc ? acc + '/' + part : part; var full = smbPath(cfg, acc);
          return c.exists(full).then(function (ex) { if (!ex) return c.mkdir(full).catch(function (e) { if (!/COLLISION|EXISTS/.test(e.code || e.message)) throw e; }); });
        });
      }, Promise.resolve());
    }, { retry: true });
  }
};

// ---------- FTP (LAN only) ----------
function ftpRun(cfg, fn) {
  var F = ftpLib(), client = new F.Client(15000);
  return client.access({ host: cfg.host, port: cfg.port || 21, user: cfg.username || 'anonymous', password: cfg.password || '', secure: false })
    .then(function () { return fn(client); })
    .then(function (v) { client.close(); return v; }, function (e) { client.close(); throw e; });
}
function ftpPath(cfg, p) { var j = join(cfg, p); var s = clean(cfg.share); return '/' + (s ? s + (j ? '/' + j : '') : j); }
function sink() { var chunks = []; var w = new stream.Writable({ write: function (c, e, cb) { chunks.push(c); cb(); } }); w.result = function () { return Buffer.concat(chunks); }; return w; }
var ftpOps = {
  list: function (cfg, dir) { return ftpRun(cfg, function (c) { return c.list(ftpPath(cfg, dir)).then(function (l) {
    return l.map(function (f) { return { name: f.name, isDir: f.isDirectory, size: f.size, mtime: f.modifiedAt ? f.modifiedAt.getTime() : null }; }); }, function () { return []; }); }); },
  read: function (cfg, p, start, end) { return ftpRun(cfg, function (c) { var w = sink(); return c.downloadTo(w, ftpPath(cfg, p), start || 0).then(function () { var b = w.result(); return end !== undefined ? b.slice(0, end - (start || 0) + 1) : b; }); }); },
  writeNew: function (cfg, p, buf) { return ftpRun(cfg, function (c) {
    var full = ftpPath(cfg, p);
    return c.size(full).then(function () { throw new Error('EEXIST ' + p); }, function (e) { if (/EEXIST/.test(e.message)) throw e; return c.uploadFrom(stream.Readable.from ? stream.Readable.from([buf]) : bufStream(buf), full); }); }); },
  remove: function (cfg, p) { return ftpRun(cfg, function (c) { return c.remove(ftpPath(cfg, p)); }); },
  rename: function (cfg, a, b) { return ftpRun(cfg, function (c) { return c.rename(ftpPath(cfg, a), ftpPath(cfg, b)); }); },
  mkdirp: function (cfg, dir) { return ftpRun(cfg, function (c) { return c.ensureDir(ftpPath(cfg, dir)); }); }
};
function bufStream(buf) { var r = new stream.Readable({ read: function () {} }); r.push(buf); r.push(null); return r; }

function ops(cfg) {
  if (!cfg || !cfg.host) throw new Error('share is not configured');
  if (cfg.proto === 'ftp') return ftpOps;
  if (!cfg.share) throw new Error('SMB share name missing');
  return smb;
}

/** Recursive walk for indexing. Returns [{path, size, mtime}] for video + subtitle files. */
function walk(cfg, dir, maxDepth, maxFiles, wantExt) {
  var out = [], o = ops(cfg), skipped = 0, failed = [], inRow = 0;
  function rec(d, depth) {
    if (out.length >= maxFiles) return Promise.resolve();
    return o.list(cfg, d).then(function (entries) {
      var subdirs = []; inRow = 0;
      entries.forEach(function (e) {
        if (e.name === '.' || e.name === '..' || e.name.charAt(0) === '.' || /^(HouseholdPlayer|System Volume Information|\$RECYCLE\.BIN)$/i.test(e.name)) return;
        var p = d ? d + '/' + e.name : e.name;
        if (e.isDir) { if (depth < maxDepth) subdirs.push(p); }
        else if (wantExt.test(e.name) && out.length < maxFiles) out.push({ path: p, size: e.size, mtime: e.mtime });
        else skipped++;
      });
      return subdirs.reduce(function (pr, s) { return pr.then(function () { return rec(s, depth + 1); }); }, Promise.resolve());
    }, function (e) {
      // one damaged or refused folder used to stop the whole scan, so nothing new ever appeared; it is skipped and told.
      // The top folder must answer, and several silent folders in a row mean that the router is gone.
      if (depth === 0 || ++inRow >= 4) throw e;
      failed.push(d);
    });
  }
  return rec(clean(dir), 0).then(function () { return { files: out, truncated: out.length >= maxFiles, skipped: skipped, failedDirs: failed }; });
}

module.exports = { ops: ops, walk: walk, clean: clean, join: join, _pool: pool };
