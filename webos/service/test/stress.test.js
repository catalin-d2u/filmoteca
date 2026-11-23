/* The service under hostile conditions: a media server that cuts answers short, never answers, lies about ranges or sends
 * garbage; damaged MKV files; nonsense parameters from the app; and the router's SMB server, which must not be left with
 * open folders. Every call has to end with an answer or a clean error, never hang and never crash the service.
 * The SMB parts need HH_SMB_PORT/HH_SMB_USER/HH_SMB_PASS like the integration test. */
process.env.HH_SERVICE_TEST = '1';
var test = require('node:test'), assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
var H = require('../index.js').handlers, httpx = require('../lib/http'), share = require('../lib/share'), core = require('../../../core/src');
var SMB_PORT = +process.env.HH_SMB_PORT;
var SMB = SMB_PORT ? { proto: 'smb', host: '127.0.0.1', port: SMB_PORT, share: 'usb', root: '', username: process.env.HH_SMB_USER, password: process.env.HH_SMB_PASS } : null;
var MKV = fs.readFileSync(path.join(__dirname, '../../../core/test/fixtures/subs.mkv'));

function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6d2b79f5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
var R = rng(4242);
function within(p, ms, what) {
  var t; return Promise.race([p, new Promise(function (_, rej) { t = setTimeout(function () { rej(new Error('HANG: ' + what + ' still waiting after ' + ms + ' ms')); }, ms); })])
    .then(function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; });
}
/** The answer the app would get: what the Luna wrapper sends back. */
function call(name, p) { return new Promise(function (resolve) { require('../index.js').wrap(name)({ payload: p, respond: resolve }); }); }
function serve(handler) {
  return new Promise(function (r) { var s = http.createServer(handler); s.listen(0, '127.0.0.1', function () { r({ s: s, url: 'http://127.0.0.1:' + s.address().port }); }); });
}
/** A file server with proper ranges, used to check the damaged-file reading end to end. */
function rangeServer(buf) {
  return serve(function (req, res) {
    var m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || ''); if (!m) { res.writeHead(200, { 'Content-Length': buf.length }); return res.end(buf); }
    var a = +m[1], b = Math.min(+m[2], buf.length - 1); if (a >= buf.length) { res.writeHead(416); return res.end(); }
    res.writeHead(206, { 'Content-Range': 'bytes ' + a + '-' + b + '/' + buf.length, 'Content-Length': b - a + 1 }); res.end(buf.subarray(a, b + 1));
  });
}

// ---------------------------------------------------------------- HTTP: media server misbehaving
test('http: an answer cut short in the middle ends the call instead of waiting forever', async function () {
  var srv = await serve(function (req, res) { res.writeHead(206, { 'Content-Length': 100000, 'Content-Range': 'bytes 0-99999/1000000' }); res.write(Buffer.alloc(1000)); setTimeout(function () { req.socket.destroy(); }, 50); });
  await assert.rejects(within(httpx.getRange(srv.url + '/v.mkv', 0, 99999), 5000, 'cut answer'), /cut|closed|range|aborted|socket hang up/i);
  srv.s.close();
});

test('http: a server that never answers gives a timeout', async function () {
  var srv = await serve(function () { /* silence */ });
  await assert.rejects(within(httpx.request('GET', srv.url + '/x', {}, null, { timeout: 600 }), 5000, 'silent server'), /timeout/);
  srv.s.close();
});

test('http: a server that stops in the middle of the body gives a timeout', async function () {
  var srv = await serve(function (req, res) { res.writeHead(200, { 'Content-Length': 5000 }); res.write('abc'); });
  await assert.rejects(within(httpx.request('GET', srv.url + '/x', {}, null, { timeout: 600 }), 5000, 'stalled body'), /timeout|cut|closed/);
  srv.s.close();
});

test('http: ranges ignored, short answers, redirect loops, huge bodies and bad addresses are refused', async function () {
  var srv = await serve(function (req, res) {
    if (req.url === '/full') { res.writeHead(200); return res.end(Buffer.alloc(300)); }
    if (req.url === '/short') { res.writeHead(206, { 'Content-Range': 'bytes 100-199/100000' }); return res.end(Buffer.alloc(10)); }
    if (req.url === '/loop') { res.writeHead(302, { Location: '/loop' }); return res.end(); }
    if (req.url === '/huge') { res.writeHead(200); var n = 0; (function more() { if (n++ > 400) return res.end(); res.write(Buffer.alloc(65536), more); })(); return; }
    res.writeHead(404); res.end();
  });
  await assert.rejects(httpx.getRange(srv.url + '/full', 100, 199), /HTTP 200/);
  var first = await httpx.getRange(srv.url + '/full', 0, 99); assert.strictEqual(first.bytes.length, 100); assert.ok(first.rangeIgnored);
  await assert.rejects(httpx.getRange(srv.url + '/short', 100, 199), /10 bytes/);
  await assert.rejects(within(httpx.getRange(srv.url + '/loop', 0, 9), 5000, 'redirect loop'), /302/);
  await assert.rejects(within(httpx.request('GET', srv.url + '/huge', {}, null, { maxBytes: 1024 * 1024 }), 10000, 'huge body'), /too large/);
  for (var bad of ['', 'nonsense', 'ftp://x/y', 'http://', 'file:///etc/passwd', 'javascript:alert(1)']) await assert.rejects(httpx.request('GET', bad, {}), /http/, bad);
  srv.s.close();
});

// ---------------------------------------------------------------- handlers: garbage from the media server
test('every media-server call answers garbage, a cut connection and a 500 with a clean error', async function () {
  var modes = ['garbage', 'cut', '500', 'empty', 'xml'];
  var srv = await serve(function (req, res) {
    var mode = modes[Math.floor(R() * modes.length)];
    if (mode === 'cut') { res.writeHead(200, { 'Content-Length': 9999 }); res.write('<?xml'); return setTimeout(function () { req.socket.destroy(); }, 10); }
    if (mode === '500') { res.writeHead(500); return res.end('Internal error'); }
    if (mode === 'empty') { res.writeHead(206, { 'Content-Range': 'bytes 0-0/1' }); return res.end(); }
    if (mode === 'xml') { res.writeHead(200); return res.end('<s:Envelope><s:Body><u:BrowseResponse><Result>&lt;DIDL-Lite&gt;&lt;item id="1"&gt;&lt;res&gt;&lt;/res&gt;&lt;/item&gt;</Result><NumberReturned>x</NumberReturned></u:BrowseResponse></s:Body></s:Envelope>'); }
    var b = Buffer.alloc(200 + Math.floor(R() * 3000)); for (var i = 0; i < b.length; i++) b[i] = Math.floor(R() * 256);
    var m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
    if (m) { var a = +m[1], z = +m[2]; b = Buffer.alloc(z - a + 1); for (var k = 0; k < b.length; k++) b[k] = Math.floor(R() * 256); res.writeHead(206, { 'Content-Range': 'bytes ' + a + '-' + z + '/' + (z + 1000) }); return res.end(b); }
    res.writeHead(200); res.end(b);
  });
  var u = srv.url + '/MediaItems/1.mkv', calls = [];
  for (var i = 0; i < 12; i++) {
    calls.push(['describe', { location: srv.url + '/rootDesc.xml' }], ['browse', { controlURL: srv.url + '/ctl', objectId: '0' }], ['probeUrl', { url: u, size: 5e6 }],
      ['mkvCues', { url: u, offset: Math.floor(R() * 1e6) }], ['mkvText', { url: u, size: 5e6, offset: Math.floor(R() * 4e6), tracks: [2], bytes: 65536 }],
      ['fingerprintUrl', { url: u, size: Math.floor(R() * 1e7) }], ['fetchText', { url: srv.url + '/s.srt' }], ['httpRange', { url: u, start: 0, end: 1000 }]);
  }
  for (var c of calls) {
    var r = await within(call(c[0], c[1]), 20000, c[0]);
    if (r.returnValue === false) assert.ok(r.errorText && !/TypeError|Cannot read|undefined is not|is not a function/.test(r.errorText), c[0] + ' tripped: ' + r.errorText);
  }
  srv.s.close();
});

test('handlers: nonsense parameters from the app get an answer, never a crash', async function () {
  var odd = [{}, { url: null }, { url: 42 }, { url: 'http://127.0.0.1:1/x', size: -5 }, { size: 'abc', offset: 'zz' }, { offset: -1 }, { cfg: null }, { cfg: {} }, { cfg: { host: '' } },
    { cfg: { proto: 'smb', host: '127.0.0.1', port: 1, share: 'x' }, path: '../../etc/passwd' }, { path: '..\\..\\x', dir: '/../' }, { start: 10, end: 1e10 }, { tracks: 'x', ass: 5 }, { seconds: 1e9 }, { malId: 'x', episodes: 'y' }, { title: '' }];
  var names = Object.keys(H).filter(function (n) { return n !== 'discover'; });   // discover listens for 3 s; it is covered by its own test
  for (var n of names) for (var p of odd) {
    var r = await within(call(n, JSON.parse(JSON.stringify(p))), 30000, n + ' ' + JSON.stringify(p));
    assert.ok(r && typeof r.returnValue === 'boolean', n + ' answered');
    if (r.returnValue === false) assert.ok(!/Cannot read|undefined is not|is not a function/.test(r.errorText), n + ' ' + JSON.stringify(p) + ' tripped: ' + r.errorText);
  }
});

test('writes outside HouseholdPlayer are refused, whatever the path tricks', async function () {
  var cfg = { proto: 'smb', host: '127.0.0.1', port: 1, share: 'usb' };
  var tricks = ['Seriale/x.json', '/Seriale/x', 'HouseholdPlayer/../Seriale/x', 'HouseholdPlayer\\..\\Seriale\\x', 'householdplayer/x', 'HouseholdPlayerX/x', './HouseholdPlayer/../x', ''];
  for (var t of tricks) {
    for (var m of [['shareWriteNew', { path: t, text: '{}' }], ['shareRemove', { path: t }], ['shareMkdirp', { dir: t }], ['shareRename', { from: 'HouseholdPlayer/a', to: t }]]) {
      var p = m[1]; p.cfg = cfg; var r = await call(m[0], p);
      assert.strictEqual(r.returnValue, false, m[0] + ' ' + t);
      assert.ok(/only (allowed|created) inside HouseholdPlayer|escapes/.test(r.errorText), m[0] + ' "' + t + '": ' + r.errorText);
    }
  }
});

// ---------------------------------------------------------------- damaged MKV over HTTP, read the way the TV reads it
test('mkvText: a file with damaged stretches is still read to the end', async function () {
  var pr = core.mkv.probe(new Uint8Array(MKV)), tn = pr.tracks.filter(function (t) { return t.type === 'subtitle' && /ASS/.test(t.codecId); })[0].number;
  var bad = Buffer.from(MKV), clusters = [];
  for (var q = pr.segmentStart; q + 3 < bad.length; q++) if (bad[q] === 0x1f && bad[q + 1] === 0x43 && bad[q + 2] === 0xb6 && bad[q + 3] === 0x75) clusters.push(q);
  for (var k = 0; k < 64; k++) bad[clusters[1] + k] = 0xff;   // a wiped cluster start
  for (var j = 0; j < 500; j++) bad[clusters[2] + 30 + j] = Math.floor(R() * 256);   // and noise inside the next one
  async function readAll(buf) {
    var srv = await rangeServer(buf), off = pr.segmentStart, ctx = null, lines = [], n = 0;
    while (off < buf.length && n++ < 200) {
      var r = await within(call('mkvText', { url: srv.url + '/v.mkv', size: buf.length, offset: off, tracks: [tn], ass: { [tn]: true }, ctx: ctx, scale: pr.timestampScale, bytes: 16384 }), 10000, 'mkvText');
      assert.ok(r.returnValue, 'answer at ' + off + ': ' + r.errorText);
      r.cues.forEach(function (c) { lines.push(c.text); });
      if (r.done) break; assert.ok(r.next > off, 'moves on from ' + off); off = r.next; ctx = r.ctx;
    }
    srv.s.close(); return lines;
  }
  var good = await readAll(MKV), got = await readAll(bad);
  assert.ok(good.length >= 2, 'fixture lines: ' + good.length);
  assert.strictEqual(got[got.length - 1], good[good.length - 1], 'the last line is read past the damage (' + got.join(' | ') + ')');
});

// ---------------------------------------------------------------- the router's SMB server
function openHandles() {
  try { return cp.execSync('smbstatus -s ' + (process.env.HH_SMB_CONF || '/tmp/claude-0/smbtest/smb.conf') + ' -L 2>/dev/null', { encoding: 'utf8' }).split('\n').filter(function (l) { return /DENY_/.test(l); }).length; }
  catch (e) { return -1; }
}
test('SMB: listings, reads, writes and errors leave no folder or file open on the router', { skip: !SMB }, async function () {
  var o = share.ops(SMB);
  await o.mkdirp(SMB, 'HouseholdPlayer/v1/stress');
  for (var i = 0; i < 40; i++) await o.list(SMB, i % 2 ? 'HouseholdPlayer/v1/stress' : 'HouseholdPlayer/v1/does-not-exist');
  for (var k = 0; k < 10; k++) { await o.writeNew(SMB, 'HouseholdPlayer/v1/stress/r' + k + '.json', Buffer.from('{"n":' + k + '}')); await o.read(SMB, 'HouseholdPlayer/v1/stress/r' + k + '.json'); }
  for (var m = 0; m < 10; m++) await o.read(SMB, 'HouseholdPlayer/v1/stress/missing' + m).catch(function () {});
  await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map(function (x) { return o.list(SMB, 'HouseholdPlayer/v1/stress'); }));
  var n = openHandles();
  if (n < 0) return;   // smbstatus not available here
  assert.strictEqual(n, 0, n + ' handles left open on the SMB server');
  for (var d = 0; d < 10; d++) await o.remove(SMB, 'HouseholdPlayer/v1/stress/r' + d + '.json');
});

test('SMB: a store with hundreds of versions lists and reads in one go', { skip: !SMB }, async function () {
  var makeAdapter = require('./adapter'), clock = 1795400000000;
  var st = new core.store.Store(makeAdapter(H, SMB), 'HouseholdPlayer', new core.store.Hlc('stress', function () { return clock; }));
  var col = 'stresstest/c' + Date.now().toString(36);
  for (var i = 0; i < 120; i++) { clock += 1000; await st.put(col, 'k' + (i % 4), { n: i }); }
  var t0 = Date.now(), all = await st.getAll(col);
  assert.deepStrictEqual(Object.keys(all).sort(), ['k0', 'k1', 'k2', 'k3']);
  assert.strictEqual(all.k3.n, 119);
  var removed = await st.compact(col);
  assert.strictEqual(removed, 120 - 4 * core.store.KEEP);
  assert.strictEqual((await st.get(col, 'k1')).n, 117);
  console.log('# getAll over 120 versions: ' + (Date.now() - t0) + ' ms; compacted ' + removed);
  var left = await st.index(col); for (var k in left) for (var v of left[k]) await H.shareRemove({ cfg: SMB, path: 'HouseholdPlayer/v1/' + col + '/' + core.store.fileName(k, v) });
});
