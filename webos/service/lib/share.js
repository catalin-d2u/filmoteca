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
  }
  return SMB2;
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
function smbClient(cfg) {
  var k = poolKey(cfg);
  if (pool[k]) { clearTimeout(pool[k].t); pool[k].t = setTimeout(function () { try { pool[k].c.disconnect(); } catch (e) {} delete pool[k]; }, 20000); return pool[k].c; }
  var S = smbLib();
  var c = new S({ share: '\\\\' + cfg.host + '\\' + cfg.share, domain: cfg.domain || 'WORKGROUP', username: cfg.username || 'guest', password: cfg.password || '', port: cfg.port || 445, autoCloseTimeout: 0 });
  pool[k] = { c: c, t: setTimeout(function () { try { c.disconnect(); } catch (e) {} delete pool[k]; }, 20000) };
  return c;
}
function smbPath(cfg, p) { return join(cfg, p).replace(/\//g, '\\'); }
function dropPool(cfg) { var k = poolKey(cfg); if (pool[k]) { try { pool[k].c.disconnect(); } catch (e) {} clearTimeout(pool[k].t); delete pool[k]; } }
function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function withSmb(cfg, fn, attempt) {
  attempt = attempt || 0;
  return Promise.resolve().then(function () { return fn(smbClient(cfg)); })
    .catch(function (e) {
      // A handle closed a moment ago (e.g. right after readFile) can still block delete/open briefly.
      if (/SHARING_VIOLATION|DELETE_PENDING/.test(String(e && (e.code || e.message))) && attempt < 4) return delay(150 * (attempt + 1)).then(function () { return withSmb(cfg, fn, attempt + 1); });
      throw e;
    })
    .catch(function (e) { if (/EPIPE|ECONNRESET|closed|STATUS_USER_SESSION_DELETED|STATUS_NETWORK_NAME_DELETED/.test(String(e && (e.code || e.message)))) dropPool(cfg); throw e; });
}

var smb = {
  list: function (cfg, dir) {
    return withSmb(cfg, function (c) {
      return c.readdir(smbPath(cfg, dir), { stats: true }).then(function (list) {
        return list.map(function (s) { return { name: s.name, isDir: s.isDirectory(), size: s.size, mtime: s.mtime ? s.mtime.getTime() : null }; });
      }, function (e) { if (/STATUS_OBJECT_(NAME|PATH)_NOT_FOUND/.test(e.code || e.message)) return []; throw e; });
    });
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
    });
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
    });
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
  var out = [], o = ops(cfg), skipped = 0;
  function rec(d, depth) {
    if (out.length >= maxFiles) return Promise.resolve();
    return o.list(cfg, d).then(function (entries) {
      var subdirs = [];
      entries.forEach(function (e) {
        if (e.name === '.' || e.name === '..' || e.name.charAt(0) === '.' || /^(HouseholdPlayer|System Volume Information|\$RECYCLE\.BIN)$/i.test(e.name)) return;
        var p = d ? d + '/' + e.name : e.name;
        if (e.isDir) { if (depth < maxDepth) subdirs.push(p); }
        else if (wantExt.test(e.name) && out.length < maxFiles) out.push({ path: p, size: e.size, mtime: e.mtime });
        else skipped++;
      });
      return subdirs.reduce(function (pr, s) { return pr.then(function () { return rec(s, depth + 1); }); }, Promise.resolve());
    });
  }
  return rec(clean(dir), 0).then(function () { return { files: out, truncated: out.length >= maxFiles, skipped: skipped }; });
}

module.exports = { ops: ops, walk: walk, clean: clean, join: join, _pool: pool };
