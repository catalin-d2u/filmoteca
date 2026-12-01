/* The TV's skips.js against stubs (no browser): which series episodes go to the segdb service, that the stick's record is
 * joined with what comes back, and what the player gets. Run: node tools/dev/check-skips-app.js */
'use strict';
var vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert'), root = path.join(__dirname, '..', '..'), core = require(path.join(root, 'core', 'src'));
var ls = {}, puts = [], calls = [];
var win = { HH: { skips: core.skips } };
win.window = win;
win.Data = { lsGet: function (k, d) { return k in ls ? JSON.parse(ls[k]) : d; }, lsSet: function (k, v) { ls[k] = JSON.stringify(v); },
  settings: { share: { host: 'x' } },
  store: { getAll: function (c) { return Promise.resolve(c === 'segs' ? { a: { titleKey: 'show:got', imdbId: 'tt0944947', hlc: 'x', eps: { s2e2: { i: { r: [['recap', 0, 40000]], at: 5 }, v: 1, at: 5 } } } } : {}); },
    put: function (c, k, v) { puts.push([c, k, v]); return Promise.resolve(); } } };
win.Meta = { get: function (k) { return k === 'show:got' ? { imdbId: 'tt0944947' } : k === 'movie:x' ? { imdbId: 'tt0000001' } : null; } };
win.Luna = { svc: function (m, p) { calls.push([m, p]); return Promise.resolve({ found: { s2e1: { t: [['intro', 0, 114087, 'from-start'], ['recap', 0, 62000]], i: [['intro', 6000, 109000]] } } }); } };
win.Diag = { log: function () {} };
vm.createContext(win);
vm.runInContext(fs.readFileSync(path.join(root, 'webos', 'app', 'js', 'skips.js'), 'utf8'), win);
var e1 = { itemId: 'a', titleKey: 'show:got', kind: 'show', parsed: { season: 2, episodes: [1] } }, e2 = { itemId: 'b', titleKey: 'show:got', kind: 'show', parsed: { season: 2, episodes: [2] } };
var lib = { titles: { 'show:got': { kind: 'show', entries: [e1, e2, { parsed: { season: 0, episodes: [1] } }] }, 'movie:x': { kind: 'movie', entries: [{ parsed: {} }] } } };
win.Skips.prefetch(lib).then(function () {
  function plain(x) { return JSON.parse(JSON.stringify(x)); }   // objects made inside the vm have other prototypes
  assert.deepStrictEqual(plain(calls), [['segdb', { imdbId: 'tt0944947', episodes: [[2, 1, 'ti'], [2, 2, 't']] }]], 'films and season 0 left out; for s2e2 only the database not known yet');
  assert.deepStrictEqual(puts.map(function (p) { return [p[0], Object.keys(p[2].eps).sort()]; }), [['segs', ['s2e1', 's2e2']]], 'the stick record kept, the new answers added');
  assert.deepStrictEqual(plain(win.Skips.forEntry(e1, null, 3165000)), { intro: { start: 6000, end: 109000, source: 'db' }, recap: null, credits: null });
  assert.deepStrictEqual(plain(win.Skips.forEntry(e2, null, 3165000)), { intro: null, recap: { start: 0, end: 40000, source: 'db' }, credits: null });
  console.log('check-skips-app: ok');
}).catch(function (e) { console.error(e); process.exit(1); });
