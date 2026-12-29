/* App data layer: settings, the share-backed store, library scan and cache, pending-save queue. */
(function () {
  'use strict';
  var HH = window.HH, LS = window.localStorage;
  // what was saved is only used when it still has the expected shape: a damaged entry (a full or wiped storage, an older
  // version) gives the default instead of breaking the start of the app
  function shape(v) { return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }
  function lsGet(k, d) {
    try { var v = LS.getItem(k); if (!v) return d; v = JSON.parse(v); return shape(v) === (d === null ? 'object' : shape(d)) ? v : d; } catch (e) { return d; }
  }
  function lsSet(k, v) { try { LS.setItem(k, JSON.stringify(v)); } catch (e) { /* quota */ } }

  var settings = lsGet('hh.settings', null) || {};
  if (!settings.deviceId) { settings.deviceId = 'lg' + HH.progress.randId(8); }
  if (!settings.subtitlePrefs) settings.subtitlePrefs = ['ro', 'en'];
  lsSet('hh.settings', settings);

  // ---------- share adapter over the JS service ----------
  function cfg() { var s = settings.share; if (!s || !s.host) throw new Error(T.shareNotSet); return s; }
  /** Share call that always answers with a promise (a TV set up with only the media server gets a rejection, not a throw). */
  function sh(method, params) {
    try { params.cfg = cfg(); } catch (e) { return Promise.reject(e); }
    return Luna.svc(method, params);
  }
  // Folders known to exist on the stick: every save used to check each folder of its path again (4 extra calls per save,
  // one save every 10 s while a video plays). A write that fails because a folder vanished forgets them.
  var dirsMade = {};
  var adapter = {
    list: function (dir) { return sh('shareList', { dir: dir }).then(function (r) { return r.entries.filter(function (e) { return !e.isDir; }); }); },
    read: function (path) { return sh('shareRead', { path: path, encoding: 'utf8' }).then(function (r) { return r.text; }); },
    writeNew: function (path, text) { return sh('shareWriteNew', { path: path, text: text }).catch(function (e) { if (/NOT_FOUND|PATH/i.test((e.code || '') + ' ' + e.message)) dirsMade = {}; throw e; }); },
    remove: function (path) { return sh('shareRemove', { path: path }); },
    mkdirp: function (dir) { if (dirsMade[dir]) return Promise.resolve({}); return sh('shareMkdirp', { dir: dir }).then(function (r) { dirsMade[dir] = true; return r; }); },
    rename: function (a, b, replace) { return sh('shareRename', { from: a, to: b, replace: !!replace }); }
  };
  var hlc = new HH.store.Hlc(settings.deviceId);
  var store = new HH.store.Store(adapter, 'HouseholdPlayer', hlc);
  var profiles = new HH.profiles.ProfileStore(store);

  // ---------- pending saves (survive abrupt exit) ----------
  var pendingAll = lsGet('hh.pending', {});
  Object.keys(pendingAll).forEach(function (k) { var e = pendingAll[k]; if (!e || typeof e !== 'object' || !Array.isArray(e.list) || typeof e.profileId !== 'string' || typeof e.itemId !== 'string') delete pendingAll[k]; });
  function persistPending(profileId, itemId, sessionId, observed) {
    return function (list) {
      var k = profileId + '|' + itemId;
      if (list.length) pendingAll[k] = { profileId: profileId, itemId: itemId, sessionId: sessionId, observed: observed(), list: list };
      else delete pendingAll[k];
      lsSet('hh.pending', pendingAll);
    };
  }
  /** Retry leftovers from earlier runs. They are not live, so the core refuses them if another device moved on. */
  function flushLeftovers() {
    var keys = Object.keys(pendingAll);
    return keys.reduce(function (p, k) {
      return p.then(function () {
        var e = pendingAll[k]; if (!e) return;
        var s = new HH.progress.ProgressSession({ store: store, sessionId: e.sessionId, persistQueue: persistPending(e.profileId, e.itemId, e.sessionId, function () { return s.observed; }) }, e.profileId, e.itemId);
        s.restoreQueue(e.list, e.observed);
        return s.flush().catch(function () {});
      });
    }, Promise.resolve());
  }
  function pendingCount() { return Object.keys(pendingAll).length; }

  // ---------- library ----------
  var cache = lsGet('hh.library', { files: [], scannedAt: null });
  cache.files = (Array.isArray(cache.files) ? cache.files : []).filter(function (f) { return f && typeof f.path === 'string' && typeof f.itemId === 'string'; });
  var idCache = lsGet('hh.ids', {});
  var corrections = lsGet('hh.corrections', {});
  var lib = HH.library.build(cache.files, corrections);

  function idFor(loc, compute) {
    var k = HH.identity.locatorKey(loc);
    if (idCache[k]) return Promise.resolve(idCache[k]);
    return compute().then(function (id) { idCache[k] = id; return id; });
  }

  /** Breadth-first DLNA walk. Returns [{title, path, size, url, durationMs, mime, captions, objectId}] */
  function walkDlna(onProgress) {
    var d = settings.dlna; if (!d || !d.controlURL) return Promise.resolve([]);
    var out = [], queue = [{ id: '0', path: '' }], visited = 0, seen = {}, failed = 0;
    function browse(c, start, tries) {
      return Luna.svc('browse', { controlURL: d.controlURL, serviceType: d.serviceType, objectId: c.id, start: start, count: 200 }).catch(function (e) {
        // a busy router sometimes drops one answer; a folder left out here would make its episodes vanish from the library
        if (tries >= 2) throw e;
        return new Promise(function (r) { setTimeout(r, 800 * (tries + 1)); }).then(function () { return browse(c, start, tries + 1); });
      });
    }
    function page(c, start) {
      return browse(c, start, 0).then(function (r) {
        var fresh = 0;
        r.containers.forEach(function (ct) { if (!ct.id || seen[ct.id]) return; seen[ct.id] = 1; fresh++; queue.push({ id: ct.id, path: (c.path ? c.path + '/' : '') + (ct.title || '') }); });
        r.items.forEach(function (it) {
          if (!it.primary || !it.primary.url || !/^object\.item\.videoItem/.test(it.upnpClass || 'object.item.videoItem')) return;
          if (seen['i' + it.primary.url]) return; seen['i' + it.primary.url] = 1; fresh++;
          out.push({ title: it.title || '', path: (c.path ? c.path + '/' : '') + (it.title || ''), size: it.primary.size, url: it.primary.url, durationMs: it.primary.durationMs, mime: it.primary.mime, captions: it.captions, objectId: it.id, resolution: it.primary.resolution });
        });
        // a server that keeps sending the same page (or a total it never reaches) must not keep the scan going forever
        if (fresh && r.numberReturned > 0 && start + r.numberReturned < r.totalMatches && start < 50000) return page(c, start + r.numberReturned);
      });
    }
    function next() {
      if (!queue.length || visited > 2000 || out.length > 10000) { out.failed = failed; return Promise.resolve(out); }
      var c = queue.shift(); visited++;
      if (onProgress) onProgress('DLNA: ' + visited + ' ' + T.folders + ', ' + out.length + ' video');
      return page(c, 0).catch(function (e) {
        // the media server itself not answering must not empty the library: the scan stops and the old one stays
        if (c.id === '0') { var e2 = new Error(T.dlnaDown + ' (' + e.message + ')'); e2.code = 'HH_DLNA_DOWN'; throw e2; }
        failed++; if (window.Diag) Diag.log('warn', 'DLNA folder "' + (c.path || '/') + '" not readable: ' + e.message);
      }).then(next);
    }
    return next();
  }
  function mapLimit(items, n, fn) {
    var i = 0, results = new Array(items.length);
    function worker() { if (i >= items.length) return Promise.resolve(); var k = i++; return Promise.resolve(fn(items[k], k)).then(function (r) { results[k] = r; }, function (e) { results[k] = { error: e }; }).then(worker); }
    var ws = []; for (var j = 0; j < n; j++) ws.push(worker());
    return Promise.all(ws).then(function () { return results; });
  }

  /** Full scan: SMB walk (names, sidecars) + DLNA walk (playback URLs), joined by content fingerprint. */
  function scan(onProgress) {
    var smbFiles = [], subsByDir = {}, dlna = [], failedDirs = [], unread = [];
    var hasShare = settings.share && settings.share.host;
    return (hasShare ? Luna.svc('shareWalk', { cfg: settings.share, dir: '', maxDepth: 8, maxFiles: 20000 }, 300000) : Promise.resolve({ files: [] }))
      .then(function (w) {
        failedDirs = w.failedDirs || [];
        if (failedDirs.length && window.Diag) Diag.log('bad', 'Folders of the stick that did not answer: ' + failedDirs.join('; '));
        w.files.forEach(function (f) {
          var dir = f.path.indexOf('/') >= 0 ? f.path.replace(/\/[^/]*$/, '') : '';
          if (HH.naming.isVideo(f.path)) smbFiles.push(f);
          else (subsByDir[dir] = subsByDir[dir] || []).push(f.path.split('/').pop());
        });
        if (onProgress) onProgress('SMB: ' + smbFiles.length + ' video');
        return walkDlna(onProgress);
      })
      .then(function (d) {
        dlna = d;
        var total = smbFiles.length + dlna.length, done = 0;
        function tick() { done++; if (onProgress && done % 5 === 0) onProgress(T.identifying + ' ' + done + '/' + total); }
        return mapLimit(smbFiles, 2, function (f) {
          return idFor({ kind: 'smb', path: f.path, size: f.size, mtime: f.mtime }, function () { return Luna.svc('shareFingerprint', { cfg: settings.share, path: f.path, size: f.size }).then(function (r) { return r.itemId; }); })
            .then(function (id) { tick(); f.itemId = id; }, function (e) { if (window.Diag) Diag.log('bad', 'SMB fingerprint failed for ' + f.path + ': ' + e.message); unread.push(f.path); throw e; });
        }).then(function () {
          return mapLimit(dlna, 2, function (it) {
            if (!it.size) return null;
            return idFor({ kind: 'dlna', objectId: it.url, size: it.size }, function () { return Luna.svc('fingerprintUrl', { url: it.url, size: it.size }).then(function (r) { return r.itemId; }); })
              .then(function (id) { tick(); it.itemId = id; }, function (e) { if (window.Diag) Diag.log('bad', 'DLNA fingerprint failed for ' + it.title + ': ' + e.message); throw e; });
          });
        });
      })
      .then(function () {
        var byId = {}, files = [], dupes = [], matched = 0;
        smbFiles.forEach(function (f) {
          if (!f.itemId) return;
          var dir = f.path.indexOf('/') >= 0 ? f.path.replace(/\/[^/]*$/, '') : '', name = f.path.split('/').pop();
          var siblings = (subsByDir[dir] || []).concat([name]);
          var subsDirs = [];
          Object.keys(subsByDir).forEach(function (d2) { if (/^(subs?|subtitles|subtitrari|subtitrări)$/i.test(d2.split('/').pop()) && d2.replace(/\/[^/]*$/, '') === dir) subsByDir[d2].forEach(function (n) { subsDirs.push({ dir: d2, name: n }); }); });
          var entry = { itemId: f.itemId, path: f.path, size: f.size, mtime: f.mtime, subs: HH.subtitles.findSidecars(name, siblings, subsDirs).map(function (s) { s.path = (s.dir || dir) ? (s.dir || dir) + '/' + s.name : s.name; return s; }) };
          if (!byId[f.itemId]) { byId[f.itemId] = entry; files.push(entry); } else dupes.push(f.path + ' = ' + byId[f.itemId].path);
        });
        // what the stick did not let read this time stays as it was (it is not deleted)
        (cache.files || []).forEach(function (old) {
          if (old.dlnaOnly || byId[old.itemId]) return;
          if (unread.indexOf(old.path) >= 0 || failedDirs.some(function (d2) { return old.path.indexOf(d2 + '/') === 0; })) { byId[old.itemId] = old; files.push(old); }
        });
        // folders of the media server that could not be read this time keep their playback addresses from the last scan
        if (dlna.failed) {
          var seenNow = {}; dlna.forEach(function (it) { if (it.itemId) seenNow[it.itemId] = 1; });
          (cache.files || []).forEach(function (old) { var e = byId[old.itemId]; if (e && old.dlna && !seenNow[old.itemId]) { e.dlna = old.dlna; e.durationMs = old.durationMs || e.durationMs; } });
        }
        dlna.forEach(function (it) {
          if (!it.itemId) return;
          var e = byId[it.itemId];
          if (e && !e.dlnaOnly) matched++;
          if (!e) { e = byId[it.itemId] = { itemId: it.itemId, path: it.path + guessExt(it.mime), size: it.size, subs: [], dlnaOnly: true }; files.push(e); }
          e.dlna = { url: it.url, captions: it.captions, mime: it.mime, resolution: it.resolution }; e.durationMs = it.durationMs || e.durationMs;
        });
        cache = { files: files, scannedAt: new Date().toISOString(), counts: { smb: smbFiles.length, dlna: dlna.length, dlnaMatchedToSmb: matched, smbWithoutDlna: files.filter(function (f) { return !f.dlna; }).length, dlnaOnly: files.filter(function (f) { return f.dlnaOnly; }).length, sameContentTwice: dupes.length, unread: failedDirs.length + unread.length }, duplicates: dupes };
        if (dupes.length && window.Diag) Diag.log('warn', 'Identical content at several paths (one library entry): ' + dupes.join('; '));
        lsSet('hh.library', cache); lsSet('hh.ids', idCache);
        return loadCorrections().then(function () {
          lib = HH.library.build(cache.files, corrections);
          // Share the index (no URLs: those are per server) so other devices start faster.
          if (hasShare) store.put('index', 'library', { files: files.map(function (f) { return { itemId: f.itemId, path: f.path, size: f.size, mtime: f.mtime || null }; }), scannedBy: settings.deviceLabel || settings.deviceId }).catch(function () {});
          return cache;
        });
      });
  }
  function guessExt(mime) { return /matroska/.test(mime) ? '.mkv' : /mp4/.test(mime) ? '.mp4' : /avi/.test(mime) ? '.avi' : /mp2t|mpeg-?ts/.test(mime) ? '.ts' : /webm/.test(mime) ? '.webm' : '.video'; }

  function loadCorrections() {
    if (!(settings.share && settings.share.host)) return Promise.resolve(corrections);
    return store.getAll('corrections').then(function (all) {
      corrections = {}; Object.keys(all).forEach(function (k) { corrections[k] = all[k]; }); lsSet('hh.corrections', corrections);
      lib = HH.library.build(cache.files, corrections); return corrections;
    }, function () { return corrections; });
  }
  function saveCorrection(itemId, fix) {
    var body = { itemId: itemId }; for (var k in fix) body[k] = fix[k];
    return store.put('corrections', itemId, body).then(function (r) { corrections[itemId] = r.record; lsSet('hh.corrections', corrections); lib = HH.library.build(cache.files, corrections); });
  }
  /** Viewing progress of a profile. Records already on the TV are reused when the stick still has the same version, so a
   *  refresh costs one folder listing plus what really changed. */
  var progressMem = {};
  function progressFor(profileId) {
    var known = progressMem[profileId] || lsGet('hh.progress.' + profileId, {});
    return store.getAll(HH.progress.collectionFor(profileId), { known: known }).then(function (all) {
      progressMem[profileId] = all;
      if (!sameRecords(known, all)) lsSet('hh.progress.' + profileId, all);
      return all;
    }, function () { return known; });
  }
  function sameRecords(a, b) {
    var ka = Object.keys(a || {}), kb = Object.keys(b || {});
    return ka.length === kb.length && ka.every(function (k) { return b[k] && a[k] && b[k].hlc === a[k].hlc; });
  }

  // ---------- keeping the shared folder small ----------
  // Every save is a new small file (nothing is ever overwritten), one every 10 s while a video plays, so a folder grew by
  // hundreds of files per evening and every save and every listing got slower. Once a day the TV deletes all but the
  // newest versions of each record (core Store.compact); it waits while a video starts or the remote is in use.
  var MAINT_MS = 12 * 3600 * 1000;
  function maintain(profileIds, busy) {
    if (!(settings.share && settings.share.host)) return Promise.resolve(0);
    var last = lsGet('hh.maint', {}), now = Date.now(), cols = [];
    profileIds.forEach(function (id) { try { cols.push(HH.progress.collectionFor(id), HH.subtitles.prefCollection(id), 'recs/' + id, 'stats/' + id); } catch (e) { /* not a valid id */ } });   // recs/<id>: "Pentru tine", "Lista mea"; stats/<id>: "Statisticile tale"
    cols.push('meta', 'ratings', 'skips', 'segs');   // every new lookup of a title, weekly IMDb download or intro-time batch is one more version
    cols = cols.filter(function (c) { return !(last[c] > now - MAINT_MS && last[c] <= now); });
    var removed = 0;
    return cols.reduce(function (p, c) {
      return p.then(function () {
        return store.compact(c, HH.store.KEEP, { busy: busy }).then(function (n) { removed += n; last[c] = Date.now(); lsSet('hh.maint', last); },
          function (e) { if (window.Diag) Diag.log('warn', 'clean-up of ' + c + ' failed: ' + e.message); });
      });
    }, Promise.resolve()).then(function () { if (removed && window.Diag) Diag.log('ok', 'Shared folder clean-up: ' + removed + ' old versions removed'); return removed; });
  }

  window.Data = {
    settings: settings, saveSettings: function () { lsSet('hh.settings', settings); },
    store: store, adapter: adapter, profiles: profiles, hlc: hlc,
    lib: function () { return lib; }, cache: function () { return cache; }, scan: scan, walkDlna: walkDlna,
    loadCorrections: loadCorrections, saveCorrection: saveCorrection, progressFor: progressFor, maintain: maintain,
    persistPending: persistPending, flushLeftovers: flushLeftovers, pendingCount: pendingCount,
    lsGet: lsGet, lsSet: lsSet
  };
})();
