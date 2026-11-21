/* Smoke test runnable on Node 12 (the webOS 23 service runtime): `npx node@12 test/node12-smoke.js`.
 * Exercises the core scenarios and, if HH_SMB_PORT is set, the real SMB path. */
process.env.HH_SERVICE_TEST = '1';
var assert = require('assert');
var core = require('../../../core/src'), run = require('../../../core/test/scenario'), H = require('../index.js').handlers, makeAdapter = require('./adapter');
var scen = require('../../../core/vectors/scenarios.json').scenarios;
var chain = Promise.resolve(), n = 0;
scen.forEach(function (s) { chain = chain.then(function () { return run(s); }).then(function () { n++; }); });
chain.then(function () {
  console.log('node', process.version, 'scenarios ok:', n);
  if (!process.env.HH_SMB_PORT) return;
  var cfg = { proto: 'smb', host: '127.0.0.1', port: +process.env.HH_SMB_PORT, share: 'usb', username: process.env.HH_SMB_USER, password: process.env.HH_SMB_PASS };
  var st1 = new core.store.Store(makeAdapter(H, cfg), 'HouseholdPlayer', new core.store.Hlc('n12a')), st2 = new core.store.Store(makeAdapter(H, cfg), 'HouseholdPlayer', new core.store.Hlc('n12b'));
  return core.probe.create(st1, 'node12-a').then(function (c) { assert.ok(c.code, JSON.stringify(c)); return core.probe.answer(st2, c.code, 'node12-b').then(function () { return core.probe.verify(st1, makeAdapter(H, cfg), c.code); }); })
    .then(function (v) { assert.ok(v.ok, JSON.stringify(v)); return H.shareWalk({ cfg: cfg }); })
    .then(function (w) { console.log('SMB probe ok on', process.version, '- files indexed:', w.files.length); });
}).then(function () { process.exit(0); }, function (e) { console.error('FAIL', e); process.exit(1); });
