/* Integration tests for the webOS JS service against a REAL SMB server (Samba) and a local
 * DLNA-like HTTP server. Run with HH_SMB_PORT=4450 HH_SMB_USER=... HH_SMB_PASS=... */
process.env.HH_SERVICE_TEST = '1';
var test = require('node:test'), assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
var svc = require('../index.js'), H = svc.handlers, core = require('../../../core/src'), makeAdapter = require('./adapter');
var PORT = +process.env.HH_SMB_PORT, skip = !PORT;
var cfg = { proto: 'smb', host: '127.0.0.1', port: PORT, share: 'usb', root: '', username: process.env.HH_SMB_USER, password: process.env.HH_SMB_PASS };

test('SMB: connect, list, exclusive create, read, range read, rename semantics, remove, walk', { skip: skip }, async function () {
  var t = await H.shareTest({ cfg: cfg }); assert.ok(t.ok);
  await H.shareMkdirp({ cfg: cfg, dir: 'HouseholdPlayer/v1/probe' });
  var name = 'HouseholdPlayer/v1/probe/it-' + Date.now() + '.json';
  await H.shareWriteNew({ cfg: cfg, path: name, text: '{"t":"ăîșț"}' });
  await assert.rejects(async function () { return H.shareWriteNew({ cfg: cfg, path: name, text: 'x' }); }, 'exclusive create must fail on existing file');
  assert.strictEqual((await H.shareRead({ cfg: cfg, path: name, encoding: 'utf8' })).text, '{"t":"ăîșț"}');
  var part = Buffer.from((await H.shareRead({ cfg: cfg, path: name, start: 2, end: 4 })).base64, 'base64').toString();
  assert.strictEqual(part, 't":');
  await assert.rejects(async function () { return H.shareWriteNew({ cfg: cfg, path: 'Movies/evil.txt', text: 'x' }); }, /only allowed inside HouseholdPlayer/);
  var sem = await core.probe.renameSemantics(makeAdapter(H, cfg), 'HouseholdPlayer/v1/probe');
  console.log('rename semantics on Samba via @marsaud/smb2:', sem);
  await H.shareRemove({ cfg: cfg, path: name });
  // Needs the synthetic clips (tools/make-test-clips.sh <share folder>) and HH_MEDIA_DIR = the share's local folder.
  var MEDIA = process.env.HH_MEDIA_DIR || '/srv/hhsmb';
  var w = await H.shareWalk({ cfg: cfg, dir: '' });
  var paths = w.files.map(function (f) { return f.path; });
  ['Filme/Proba Film (2024).mp4', 'Filme/Proba Film (2024).srt', 'Seriale/Proba/Season 1/Proba.S01E01.ro.srt', 'Anime/[Test] Proba Anime - 01.mkv'].forEach(function (p) { assert.ok(paths.indexOf(p) >= 0, p); });
  assert.ok(!paths.some(function (p) { return /^HouseholdPlayer\//.test(p); }), 'app folder is not indexed');
  var film = w.files.filter(function (f) { return f.path === 'Filme/Proba Film (2024).mp4'; })[0];
  var fp = await H.shareFingerprint({ cfg: cfg, path: film.path, size: film.size });
  var local = fs.readFileSync(path.join(MEDIA, film.path));
  var expect = await core.identity.fingerprintWith(local.length, function (s, e) { return Promise.resolve(new Uint8Array(local.subarray(s, e + 1))); });
  assert.strictEqual(fp.itemId, expect);
  var srt = Buffer.from((await H.shareRead({ cfg: cfg, path: 'Seriale/Proba/Season 1/Proba.S01E01.ro.srt' })).base64, 'base64');
  var conv = core.subtitles.convert(new Uint8Array(srt), 'srt', { lang: 'ro' });
  assert.strictEqual(conv.cues[0].text, 'Secunda 0 – Și țară, în câmpul ăsta'); assert.strictEqual(conv.encoding, 'windows-1250');
});

test('SMB: full cross-device probe + resume scenario through the service adapter', { skip: skip }, async function () {
  var a = makeAdapter(H, cfg), b = makeAdapter(H, cfg);
  var s1 = new core.store.Store(a, 'HouseholdPlayer', new core.store.Hlc('ipad')), s2 = new core.store.Store(b, 'HouseholdPlayer', new core.store.Hlc('lgb3'));
  var c = await core.probe.create(s1, 'iPad'); assert.ok(c.code, JSON.stringify(c));
  assert.ok((await core.probe.answer(s2, c.code, 'LG')).ok);
  var v = await core.probe.verify(s1, a, c.code); assert.ok(v.ok, JSON.stringify(v));
  var pid = 'it' + Date.now().toString(36);
  var ip = new core.progress.ProgressSession({ store: s1 }, pid, 'f1_itest', 1440000);
  await ip.start(); assert.ok(await ip.pause(102000));
  var tv = new core.progress.ProgressSession({ store: s2 }, pid, 'f1_itest', 1440000);
  assert.strictEqual((await tv.start()).resumeMs, 102000);
  await tv.seeked(45000); await tv.pause(50000);
  var ph = new core.progress.ProgressSession({ store: s1 }, pid, 'f1_itest', 1440000);
  assert.strictEqual((await ph.start()).resumeMs, 50000);
  // cleanup this profile's test records
  var idx = await s1.index(core.progress.collectionFor(pid));
  for (var v2 of idx.f1_itest) await H.shareRemove({ cfg: cfg, path: s1.dir(core.progress.collectionFor(pid)) + '/f1_itest~' + v2 + '.json' });
});

test('DLNA: describe, browse, range fingerprint, probe and caption fetch against a local UPnP-like server', async function () {
  var fx = path.join(__dirname, '../../../core/test/fixtures'), media = fs.readFileSync(path.join(fx, 'tiny.mkv'));
  var server = http.createServer(function (req, res) {
    if (req.url === '/rootDesc.xml') { res.setHeader('Content-Type', 'text/xml'); return res.end(fs.readFileSync(path.join(fx, 'rootDesc.xml'))); }
    if (req.url === '/ctl/ContentDir' && req.method === 'POST') {
      var body = ''; req.on('data', function (d) { body += d; });
      return req.on('end', function () {
        assert.ok(/#Browse"/.test(req.headers.soapaction)); assert.ok(/<ObjectID>64\$2<\/ObjectID>/.test(body));
        res.setHeader('Content-Type', 'text/xml'); res.end(fs.readFileSync(path.join(fx, 'browse.xml'), 'utf8').replace(/192\.168\.0\.1:8200/g, '127.0.0.1:' + server.address().port));
      });
    }
    if (req.url === '/MediaItems/22.mkv') {
      var m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
      if (!m) { res.setHeader('Content-Length', media.length); return res.end(media); }
      var s = +m[1], e = Math.min(+m[2], media.length - 1);
      res.writeHead(206, { 'Content-Range': 'bytes ' + s + '-' + e + '/' + media.length, 'Content-Length': e - s + 1 });
      return res.end(media.subarray(s, e + 1));
    }
    if (req.url === '/Captions/22.srt') return res.end('1\n00:00:01,000 --> 00:00:02,000\nSalut\n');
    res.statusCode = 404; res.end();
  });
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  var base = 'http://127.0.0.1:' + server.address().port;
  try {
    var d = await H.describe({ location: base + '/rootDesc.xml' });
    assert.strictEqual(d.device.contentDirectory.controlURL, base + '/ctl/ContentDir');
    var br = await H.browse({ controlURL: d.device.contentDirectory.controlURL, serviceType: d.device.contentDirectory.serviceType, objectId: '64$2' });
    var it = br.items[0]; assert.strictEqual(it.primary.url, base + '/MediaItems/22.mkv');
    var fp = await H.fingerprintUrl({ url: it.primary.url, size: media.length });
    var expect = await core.identity.fingerprintWith(media.length, function (s, e) { return Promise.resolve(new Uint8Array(media.subarray(s, e + 1))); });
    assert.strictEqual(fp.itemId, expect, 'DLNA route gives the same id as the SMB route');
    var pr = await H.probeUrl({ url: it.primary.url, size: media.length });
    assert.strictEqual(pr.tracks.length, 5);
    var cap = await H.fetchText({ url: it.captions[0].url }); assert.ok(/Salut/.test(Buffer.from(cap.base64, 'base64').toString()));
  } finally { server.close(); }
});

test('Luna wrapper responds with returnValue and redacts errors', async function () {
  var got = await new Promise(function (resolve) { svc.wrap('describe')({ payload: { location: 'http://admin:secret@127.0.0.1:1/x' }, respond: resolve }); });
  assert.strictEqual(got.returnValue, false); assert.ok(got.errorText.indexOf('secret') < 0, got.errorText);
});

test('IMDb ratings: the gzip file is read as it downloads and only the asked ids are kept', async function () {
  var zlib = require('zlib'), lines = ['tconst\taverageRating\tnumVotes'];
  for (var i = 1; i <= 120000; i++) lines.push('tt' + String(i).padStart(7, '0') + '\t' + (1 + (i % 90) / 10).toFixed(1) + '\t' + i * 3);
  var gz = zlib.gzipSync(Buffer.from(lines.join('\n') + '\n', 'latin1')), mode = 'ok';
  var server = http.createServer(function (req, res) {
    if (mode === 'missing') { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    var body = mode === 'cut' ? gz.slice(0, gz.length >> 1) : gz;
    for (var o = 0; o < body.length; o += 65536) res.write(body.slice(o, o + 65536));   // in pieces, like the real download
    res.end();
  });
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  process.env.HH_RATINGS_URL = 'http://127.0.0.1:' + server.address().port + '/title.ratings.tsv.gz';
  try {
    var r = await H.imdbRatings({ ids: ['tt0000042', 'tt0119999', 'tt9999999', 'not-an-id'] });
    assert.deepStrictEqual(r.values, { tt0000042: [5.2, 126], tt0119999: [3.9, 359997], tt9999999: null });
    assert.deepStrictEqual((await H.imdbRatings({ ids: [] })).values, {});
    mode = 'cut'; await assert.rejects(H.imdbRatings({ ids: ['tt0000042'] }), /incomplete|unpacked|unexpected end/i);
    mode = 'missing'; await assert.rejects(H.imdbRatings({ ids: ['tt0000042'] }), /HTTP 404/);
  } finally { delete process.env.HH_RATINGS_URL; server.close(); }
});
