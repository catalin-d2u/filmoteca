/* The share connection must never leave the app waiting: parallel first calls, a router that closes the connection and
 * a router that goes silent. A TCP relay between the service and Samba plays the router. Needs HH_SMB_PORT like the
 * integration test. */
process.env.HH_SERVICE_TEST = '1';
process.env.HH_SMB_OP_MS = '1500';
var test = require('node:test'), assert = require('assert'), net = require('net');
var H = require('../index.js').handlers;
var PORT = +process.env.HH_SMB_PORT, skip = !PORT;

function relay() {
  var socks = [], mode = 'pass';
  var srv = net.createServer(function (a) {
    var b = net.connect(PORT, '127.0.0.1'); socks.push(a, b);
    a.on('data', function (d) { if (mode === 'pass') b.write(d); });
    b.on('data', function (d) { if (mode === 'pass') a.write(d); });
    a.on('error', function () {}); b.on('error', function () {});
    a.on('close', function () { b.destroy(); }); b.on('close', function () { a.destroy(); });
  });
  return {
    srv: srv, connections: function () { return srv._conns || 0; },
    closeAll: function () { socks.forEach(function (s) { s.end(); }); socks = []; },
    silent: function (on) { mode = on ? 'silent' : 'pass'; },
    listen: function () { return new Promise(function (r) { srv.listen(0, '127.0.0.1', function () { r(srv.address().port); }); }); }
  };
}

test('SMB: parallel calls on a new connection, router closing it, router going silent', { skip: skip }, async function () {
  var r = relay(), port = await r.listen(), opened = 0;
  r.srv.on('connection', function () { opened++; });
  var cfg = { proto: 'smb', host: '127.0.0.1', port: port, share: 'usb', root: '', username: process.env.HH_SMB_USER, password: process.env.HH_SMB_PASS };
  function list(dir) { return H.shareList({ cfg: cfg, dir: dir || '' }).then(function (x) { return x.entries.length; }); }
  function within(ms, p) { return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('still waiting after ' + ms + ' ms')); }, ms); })]); }

  // 1. six calls at once on a connection that is not open yet: one login, all answered
  var n = await within(5000, Promise.all([0, 1, 2, 3, 4, 5].map(function (i) { return list(i % 2 ? 'Seriale' : ''); })));
  assert.ok(n.every(function (x) { return x > 0; }), JSON.stringify(n));
  assert.strictEqual(opened, 1, 'one connection for the parallel calls');

  // 2. the router closes the connection while idle: the next calls open a new one instead of waiting forever
  r.closeAll(); await new Promise(function (res) { setTimeout(res, 100); });
  assert.ok(await within(5000, list()) > 0);
  assert.strictEqual(opened, 2);

  // 3. the router stops answering: calls fail within the time limit, reads are retried once, then it works again
  r.silent(true);
  var t0 = Date.now();
  await assert.rejects(within(8000, Promise.all([list(), H.shareWriteNew({ cfg: cfg, path: 'HouseholdPlayer/v1/probe/silent-' + Date.now() + '.json', text: '{}' })])), /did not answer|connection lost/);
  var waited = Date.now() - t0;
  assert.ok(waited < 6000, 'failed after ' + waited + ' ms');
  r.silent(false);
  assert.ok(await within(5000, list()) > 0, 'works again on a new connection');
  r.closeAll(); r.srv.close();
  var share = require('../lib/share'); Object.keys(share._pool).forEach(function (k) { share._pool[k].die('test over'); });
});
