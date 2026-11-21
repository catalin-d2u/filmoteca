/* Cross-device write-path probe, run from each client's Diagnostics screen.
 *
 *  Device 1: create()  -> creates v1/probe/<code>~<hlc>.json and shows the code (e.g. "K7Q2M")
 *  Device 2: answer(code) -> reads it, then appends an update signed by device 2
 *  Device 1: verify(code) -> sees device 2's update, then cleans up every version of that record
 *
 *  renameSemantics(adapter, dir) checks rename-onto-existing with and without the replace flag:
 *  replaces, fails, or unsupported. The store never depends on this. It is reported for the compatibility notes. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var P = isNode ? require('./progress') : g.HH.progress;
  var COL = 'probe';
  function code() { return P.randId(5).toUpperCase().replace(/[01OI]/g, 'X'); }
  function key(c) { return 'probe-' + String(c).toLowerCase(); }
  function step(log, name, fn) {
    var t0 = Date.now();
    return Promise.resolve().then(fn).then(function (v) { log.push({ op: name, ok: true, ms: Date.now() - t0 }); return v; },
      function (e) { log.push({ op: name, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 200) }); throw e; });
  }
  function create(store, deviceLabel) {
    var c = code(), log = [];
    return step(log, 'create', function () { return store.put(COL, key(c), { stage: 'created', by: deviceLabel, at: new Date().toISOString() }); })
      .then(function () { return step(log, 'reread', function () { return store.get(COL, key(c)); }); })
      .then(function (r) { if (!r || r.stage !== 'created') throw new Error('reread mismatch'); return { code: c, log: log }; },
        function (e) { return { code: null, log: log, error: String(e.message || e) }; });
  }
  function answer(store, c, deviceLabel) {
    var log = [];
    return step(log, 'read-from-second-device', function () { return store.get(COL, key(c)); })
      .then(function (r) { if (!r) throw new Error('probe record ' + c + ' not found'); return step(log, 'update', function () {
        return store.put(COL, key(c), { stage: 'answered', by: deviceLabel, firstBy: r.by, at: new Date().toISOString() }); }); })
      .then(function () { return { ok: true, log: log }; }, function (e) { return { ok: false, log: log, error: String(e.message || e) }; });
  }
  function verify(store, adapter, c) {
    var log = [];
    return step(log, 'verify-update-on-first-device', function () { return store.get(COL, key(c)); })
      .then(function (r) { if (!r || r.stage !== 'answered') throw new Error('update from second device not visible yet'); return r; })
      .then(function (r) { return step(log, 'cleanup', function () {
        return store.index(COL).then(function (idx) {
          var dir = store.dir(COL);
          return (idx[key(c)] || []).reduce(function (pr, v) { return pr.then(function () { return adapter.remove(dir + '/' + key(c) + '~' + v + '.json'); }); }, Promise.resolve());
        }); }).then(function () { return r; }); })
      .then(function (r) { return { ok: true, answeredBy: r.by, log: log }; }, function (e) { return { ok: false, log: log, error: String(e.message || e) }; });
  }
  /** adapter.rename(from, to) optional. Result: 'replaces' | 'fails-if-exists' | 'unsupported' | 'error: ...' */
  function renameSemantics(adapter, dir) {
    if (!adapter.rename) return Promise.resolve({ plain: 'unsupported', replace: 'unsupported' });
    var a = dir + '/rename-a-' + code() + '.tmp', b = dir + '/rename-b-' + code() + '.json', out = {};
    function attempt(label, replace) {
      return adapter.writeNew(a, 'new').then(function () { return adapter.rename(a, b, replace); })
        .then(function () { return adapter.read(b); })
        .then(function (txt) { out[label] = txt === 'new' ? 'replaces' : 'renamed-but-content-' + txt; },
          function (e) { out[label] = 'fails-if-exists (' + String(e.message || e).slice(0, 80) + ')'; })
        .then(function () { return adapter.remove(a).catch(function () {}); })
        .then(function () { return adapter.remove(b).catch(function () {}); })
        .then(function () { return adapter.writeNew(b, 'old'); });
    }
    return adapter.mkdirp(dir).then(function () { return adapter.writeNew(b, 'old'); })
      .then(function () { return attempt('plain', false); }).then(function () { return attempt('replace', true); })
      .then(function () { return adapter.remove(b).catch(function () {}); })
      .then(function () { return out; }, function (e) { out.error = String(e.message || e); return out; });
  }
  var api = { create: create, answer: answer, verify: verify, renameSemantics: renameSemantics, key: key };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.probe = api; }
})(this);
