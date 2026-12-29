var test = require('node:test'), assert = require('assert'), fs = require('fs'), path = require('path');
var core = require('../src'), MemShare = require('./memfs');

function gen(n, seed) { var b = new Uint8Array(n); for (var i = 0; i < n; i++) b[i] = (i * 31 + seed * 7 + (i >>> 9)) & 255; return b; }
function reader(bytes) { return function (s, e) { return Promise.resolve(bytes.subarray(s, e + 1)); }; }

// ---------- media identity ----------
test('identity vectors (shared with Swift)', function () {
  require('../vectors/identity.json').vectors.forEach(function (v) {
    var b = gen(v.size, v.seed);
    assert.deepStrictEqual(core.identity.fingerprintRanges(v.size), v.ranges);
    assert.strictEqual(core.identity.fingerprint(v.size, v.ranges.map(function (r) { return b.subarray(r.start, r.end + 1); })), v.id);
  });
});
test('same bytes via SMB path and DLNA URL get the same id, whatever the names', function () {
  var file = gen(3000000, 9), map = new core.identity.IdentityMap();
  return Promise.all([
    map.resolve({ kind: 'smb', path: '\\Seriale\\Show\\S01\\Show.S01E01.1080p.mkv', size: file.length }, reader(file)),
    map.resolve({ kind: 'dlna', objectId: '64$1$2$7', url: 'http://192.168.0.1:8200/MediaItems/77.mkv', size: file.length }, reader(file))
  ]).then(function (ids) { assert.strictEqual(ids[0], ids[1]); });
});
test('two unrelated files both named "Episode 01.mkv" stay distinct', function () {
  var a = gen(2000000, 1), b = gen(2000000, 2);
  return Promise.all([core.identity.fingerprintWith(a.length, reader(a)), core.identity.fingerprintWith(b.length, reader(b))])
    .then(function (ids) { assert.notStrictEqual(ids[0], ids[1]); });
});
test('files differing only in the middle beyond the sampled ranges are separated by size or must be corrected', function () {
  // Documented limit of a bounded fingerprint. Same size, same head and tail, different middle => same id.
  // Real releases differ in their container header (muxing app, UID, timestamps), so this is not expected in practice.
  var a = gen(1000000, 3), b = gen(1000000, 3); b[500000] ^= 0xff;
  return Promise.all([core.identity.fingerprintWith(a.length, reader(a)), core.identity.fingerprintWith(b.length, reader(b))])
    .then(function (ids) { assert.strictEqual(ids[0], ids[1]); });
});
test('identity map cache avoids re-reading and keys by size/mtime', function () {
  var file = gen(200000, 5), reads = 0, map = new core.identity.IdentityMap();
  var r = function (s, e) { reads++; return Promise.resolve(file.subarray(s, e + 1)); };
  var loc = { kind: 'smb', path: '/a/b.mkv', size: file.length, mtime: 1 };
  return map.resolve(loc, r).then(function () { return map.resolve(loc, r); }).then(function () {
    assert.strictEqual(reads, 2);   // two ranges, once
    assert.strictEqual(map.get({ kind: 'smb', path: '/a/b.mkv', size: file.length, mtime: 2 }), null);
  });
});
test('candidate pairs use size as prefilter', function () {
  var pairs = core.identity.candidatePairs([{ path: 'a', size: 10 }, { path: 'b', size: 20 }], [{ objectId: 'x', size: 20 }, { objectId: 'y', size: 30 }]);
  assert.strictEqual(pairs.length, 1); assert.strictEqual(pairs[0].smb.path, 'b');
});

// ---------- store ----------
test('store ignores corrupt and foreign files, compacts, and is causal under clock skew', function () {
  var share = new MemShare(), a = share.view('a'), b = share.view('b');
  var sa = new core.store.Store(a, '/HP', new core.store.Hlc('deva', function () { return 5000000; }));          // clock far ahead
  var sb = new core.store.Store(b, '/HP', new core.store.Hlc('devb', function () { return 1000; }));            // clock far behind
  return sa.put('progress/profilea', 'f1_k', { positionMs: 1 })
    .then(function () { return sb.put('progress/profilea', 'f1_k', { positionMs: 2 }); })
    .then(function () { return sa.get('progress/profilea', 'f1_k'); })
    .then(function (r) {
      assert.strictEqual(r.positionMs, 2, 'b observed a and wrote after it despite slow clock');
      share.files.set('/HP/v1/progress/profilea/f1_k~999999999999999-0000-zzz.json', '{"broken');
      share.files.set('/HP/v1/progress/profilea/notes.txt', 'x');
      return sb.get('progress/profilea', 'f1_k');
    })
    .then(function (r) { assert.strictEqual(r.positionMs, 2, 'corrupt newest file skipped');
      var chain = Promise.resolve(); for (var i = 0; i < 6; i++) chain = chain.then(function () { return sa.put('progress/profilea', 'f1_k', { positionMs: 3 }); });
      return chain; })
    .then(function () { return sa.compact('progress/profilea'); })
    .then(function (n) { assert.ok(n >= 4); return sa.index('progress/profilea'); })
    .then(function (idx) { assert.strictEqual(idx.f1_k.length, core.store.KEEP); });
});
test('records are tamper-evident (crc)', function () {
  var t = core.store.encode({ a: 1, key: 'k', hlc: 'x' });
  assert.ok(core.store.decode(t));
  assert.strictEqual(core.store.decode(t.replace('"a":1', '"a":2')), null);
  // a field left undefined is not in the file, and the record still reads back (it used to be taken for a damaged one)
  var u = core.store.encode({ a: 1, b: undefined, c: [1, undefined], d: { e: undefined, f: 2 }, key: 'k', hlc: 'x' });
  assert.deepStrictEqual(core.store.decode(u), JSON.parse(u));
  assert.ok(!/"b"|"e"/.test(u));
});
test('profile isolation: progress collections are per profile', function () {
  var share = new MemShare(), v = share.view('x'), st = new core.store.Store(v, '/HP', new core.store.Hlc('tv'));
  var sa = new core.progress.ProgressSession({ store: st }, 'profilea', 'f1_e', 1000000);
  var sb = new core.progress.ProgressSession({ store: st }, 'profileb', 'f1_e', 1000000);
  return sa.start().then(function () { return sa.pause(300000); }).then(function () { return sb.start(); })
    .then(function (r) { assert.strictEqual(r.resumeMs, 0); assert.throws(function () { core.progress.collectionFor('../x'); }); });
});
test('profiles: create, list, rename, delete', function () {
  var share = new MemShare(), st = new core.store.Store(share.view('x'), '/HP', new core.store.Hlc('tv')), ps = new core.profiles.ProfileStore(st);
  var p1;
  return ps.create('Cătălin', 'owl').then(function (p) { p1 = p; assert.strictEqual(p.avatar, 'glasses'); assert.strictEqual(p.color, core.profiles.COLORS[0]); return ps.create('Ana', 'cat', '#3e63dd'); })
    .then(function (p) { assert.strictEqual(p.avatar, 'cat'); assert.strictEqual(p.color, '#3e63dd'); })
    .then(function () { return ps.update(p1, { name: 'Tata' }); })
    .then(function (p) { assert.strictEqual(p.avatar, 'glasses'); return ps.update(p1, { avatar: 'fox', color: '#46a758' }); })   // p1 is the old copy: the new name stays
    .then(function (p) { assert.strictEqual(p.name, 'Tata'); assert.strictEqual(p.avatar, 'smile'); assert.strictEqual(p.color, '#46a758');
      return ps.update(p1, { name: '   ' }).then(function () { assert.fail('empty name saved'); }, function (e) { assert.match(e.message, /name/); }); })
    .then(function () { return ps.list(); })
    .then(function (l) { assert.deepStrictEqual(l.map(function (p) { return p.name; }).sort(), ['Ana', 'Tata']); return ps.remove(l[0]); })
    .then(function () { return ps.list(); }).then(function (l) { assert.strictEqual(l.length, 1); });
});
test('avatars: faces, old animal ids, a new profile gets an unused face and colour', function () {
  var A = core.avatars, P = core.profiles;
  assert.strictEqual(A.IDS.length, 24); assert.deepStrictEqual(P.AVATARS, A.IDS);
  assert.deepStrictEqual(A.IDS.slice(0, 12), A.PICS, 'the pictures come first'); assert.deepStrictEqual(A.IDS.slice(12), A.DRAWN);
  A.IDS.forEach(function (id) {
    assert.strictEqual(A.resolve(id), id); assert.ok(A.NAMES[id], id);
    var svg = A.svg(id, 'x'), stack = [], tags = svg.match(/<[^>]*>/g);   // well-formed: every tag closed, one <svg> around the drawing
    tags.forEach(function (t) { if (/^<\//.test(t)) assert.strictEqual(stack.pop(), t.slice(2, -1), id); else if (!/\/>$/.test(t)) stack.push(t.match(/^<(\w+)/)[1]); });
    assert.deepStrictEqual(stack, []); assert.ok(/^<svg viewBox="0 0 100 100" class="x"/.test(svg) && /<\/svg>$/.test(svg) && tags.length > (A.isPic(id) ? 2 : 4), id);
    if (A.isPic(id)) { assert.ok(svg.indexOf('<image href="img/av/' + A.picFile(id) + '"') > 0, id); assert.ok(/^<svg viewBox="17 3 66 66"/.test(A.svg(id, '', true)), 'head only'); }
    else assert.strictEqual(A.svg(id, '', true), A.svg(id, ''), 'a drawn face is whole anyway');
    assert.ok(!/NaN|undefined/.test(svg), id);
  });
  assert.deepStrictEqual(['fox', 'owl', 'cat', 'panda', 'robot', 'rocket', 'star', 'wave', 'leaf', 'moon'].map(A.resolve),
    ['smile', 'glasses', 'cat', 'bear', 'robot', 'cool', 'stars', 'grin', 'wink', 'sleepy']);
  ['', null, undefined, 'toString', '__proto__', '<b>', 'hasOwnProperty'].forEach(function (x) { assert.strictEqual(A.resolve(x), 'smile', String(x)); });
  assert.strictEqual(A.svg('<script>'), A.svg('smile'));
  assert.deepStrictEqual(P.suggest([]), { avatar: 'cozy-cat', color: P.COLORS[0] });
  assert.deepStrictEqual(P.suggest([{ avatar: 'cozy-cat', color: P.COLORS[0] }, { avatar: 'fox', color: P.COLORS[2] }, { avatar: 'cozy-fox', color: P.COLORS[1], deleted: true }, null]),
    { avatar: 'cozy-fox', color: P.COLORS[1] }, 'a deleted profile frees its picture');
  var all = A.IDS.map(function (id, i) { return { avatar: id, color: P.COLORS[i % P.COLORS.length] }; }).concat([{ avatar: 'cozy-cat', color: P.COLORS[0] }, { avatar: 'smile', color: P.COLORS[4] }]);
  assert.deepStrictEqual(P.suggest(all), { avatar: 'cozy-fox', color: P.COLORS[1] }, 'all taken: the one used least');
  assert.strictEqual(A.resolve('cozy-nope'), 'smile', 'an unknown picture');
  // winter versions: 1 December – 15 January, only for the pictures that have one
  var dec1 = new Date(2026, 11, 1, 0, 1), jan15 = new Date(2027, 0, 15, 23, 59), jan16 = new Date(2027, 0, 16, 0, 1), nov30 = new Date(2026, 10, 30, 23, 59);
  assert.deepStrictEqual([dec1, jan15, jan16, nov30].map(A.winterOn), [true, true, false, false]);
  assert.ok(A.svg('cozy-cat', '', false, dec1).indexOf('img/av/cozy-cat-winter.jpg') > 0);
  assert.ok(A.svg('cozy-cat', '', false, jan16).indexOf('img/av/cozy-cat.jpg') > 0);
  A.PICS.filter(function (id) { return A.WINTER.indexOf(id) < 0; }).forEach(function (id) { assert.strictEqual(A.picFile(id, dec1), id + '.jpg'); });
  assert.deepStrictEqual(A.WINTER, A.PICS, 'every picture has its winter version');
  assert.ok(A.svg('cozy-hamster', 'x', true, jan15).indexOf('img/av/cozy-hamster-winter.jpg') > 0, 'the corner (head only) too');
  assert.ok(A.svg('cozy-fox', '', false, nov30).indexOf('img/av/cozy-fox.jpg') > 0);
  A.WINTER.forEach(function (id) { assert.ok(A.isPic(id), id); assert.ok(fs.existsSync(path.join(__dirname, '../../webos/app/img/av', id + '-winter.jpg')), id); });
  A.PICS.forEach(function (id) { assert.ok(fs.existsSync(path.join(__dirname, '../../webos/app/img/av', id + '.jpg')), id); });
});

// ---------- naming ----------
test('naming vectors (shared with Swift)', function () {
  require('../vectors/naming.json').vectors.forEach(function (v) { assert.deepStrictEqual(core.naming.parse(v.path), v.expect, v.path); });
});

test('library grouping vectors (shared with Swift): loose episode names, films that stay films', function () {
  require('../vectors/naming.json').libraries.forEach(function (g) {
    var paths = Object.keys(g.keys), lib = core.library.build(paths.map(function (p) { return { itemId: p, path: p }; }), {});
    paths.forEach(function (p) { var e = lib.byItem[p]; assert.strictEqual(e.titleKey + ' ' + e.sortKey, g.keys[p], g.name + ': ' + p); });
  });
});

// ---------- library ----------
test('library groups, keeps unmatched files, applies corrections, finds next episode', function () {
  var files = [
    { itemId: 'f1_a', path: 'TV Shows/Lost/Season 1/Episode 01.mkv', size: 1 },
    { itemId: 'f1_b', path: 'TV Shows/Lost/Season 1/Episode 02.mkv', size: 1 },
    { itemId: 'f1_c', path: 'TV Shows/Other/Season 1/Episode 01.mkv', size: 1 },
    { itemId: 'f1_d', path: 'Seriale/Show.S01E01E02.mkv', size: 1 },
    { itemId: 'f1_e', path: 'Seriale/Show.S01E03.mkv', size: 1 },
    { itemId: 'f1_f', path: 'Movies/clip0001.mp4', size: 1 },
    { itemId: 'f1_a', path: '/dlna/Episode 01.mkv', size: 1 },
    { itemId: 'f1_g', path: 'Anime/Frieren - 01.mkv', size: 1 }
  ];
  var lib = core.library.build(files, { f1_g: { title: 'Frieren: Beyond Journey\'s End', season: 1 } });
  assert.strictEqual(lib.byItem.f1_a.locators.length, 2, 'SMB path and DLNA item reconciled to one entry');
  assert.notStrictEqual(lib.byItem.f1_a.titleKey, lib.byItem.f1_c.titleKey);
  assert.strictEqual(core.library.nextEpisode(lib, 'f1_a').itemId, 'f1_b');
  assert.strictEqual(core.library.nextEpisode(lib, 'f1_d').itemId, 'f1_e', 'multi-episode file skips to E03');
  assert.strictEqual(core.library.previousEpisode(lib, 'f1_b').itemId, 'f1_a');
  assert.strictEqual(core.library.previousEpisode(lib, 'f1_a'), null, 'nothing before the first episode');
  assert.strictEqual(core.library.previousEpisode(lib, 'f1_e').itemId, 'f1_d', 'E03 goes back to the E01–E02 file');
  assert.strictEqual(core.library.previousEpisode(lib, 'f1_f'), null, 'films have no previous episode');
  assert.strictEqual(core.library.episodeLabel(lib.byItem.f1_d), 'S01E01–E02');
  assert.ok(lib.movies.some(function (t) { return t.entries[0].itemId === 'f1_f'; }), 'unmatched file browsable');
  assert.strictEqual(lib.anime[0].title, 'Frieren: Beyond Journey\'s End');
  assert.ok(lib.byItem.f1_g.corrected);
});

// ---------- subtitles ----------
test('sidecar subtitles: Movie.srt, Movie.ro.srt, Movie.en.srt, Subs folder, bitmap labelled', function () {
  var s = core.subtitles.findSidecars('Movie.mkv', ['Movie.mkv', 'Movie.srt', 'Movie.ro.srt', 'Movie.en.srt', 'Movie.en.forced.srt', 'Movie 2.srt', 'Other.srt', 'Movie.sup'],
    [{ dir: 'Subs', name: '2_Romanian.srt' }]);
  var names = s.map(function (x) { return x.name; });
  ['Movie.srt', 'Movie.ro.srt', 'Movie.en.srt', 'Movie.en.forced.srt', 'Movie.sup', '2_Romanian.srt'].forEach(function (n) { assert.ok(names.indexOf(n) >= 0, n); });
  assert.ok(names.indexOf('Other.srt') < 0); assert.ok(names.indexOf('Movie 2.srt') < 0 || s[names.indexOf('Movie 2.srt')].lang === null);
  assert.strictEqual(s[core.subtitles.pickDefault(s, ['ro', 'en'])].name, 'Movie.ro.srt');
  assert.strictEqual(s[names.indexOf('Movie.sup')].kind, 'bitmap');
  assert.strictEqual(s[names.indexOf('2_Romanian.srt')].lang, 'ro');
  assert.strictEqual(core.subtitles.pickDefault(s, ['de']), -1, 'subtitles off when no preferred language');
});
test('Romanian decoding: UTF-8, UTF-8 BOM, UTF-16LE, Windows-1250, ISO-8859-16, cedilla fix', function () {
  var txt = 'Și țara, în câmpul ăsta';
  var u8 = new Uint8Array(Buffer.from(txt, 'utf8'));
  assert.strictEqual(core.subtitles.decodeText(u8).encoding, 'utf-8');
  var bom = new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(txt)]));
  assert.strictEqual(core.subtitles.decodeText(bom).text, txt);
  var u16 = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(txt, 'utf16le')]));
  assert.strictEqual(core.subtitles.decodeText(u16).text, txt);
  // Windows-1250 bytes (cedilla letters ş ţ as commonly found in old Romanian .srt files)
  var cp1250 = new Uint8Array([0xAA, 0x69, 0x20, 0xFE, 0x61, 0x72, 0x61, 0x2C, 0x20, 0xEE, 0x6E, 0x20, 0x63, 0xE2, 0x6D, 0x70, 0x75, 0x6C, 0x20, 0xE3, 0x73, 0x74, 0x61]);
  var d = core.subtitles.decodeText(cp1250, 'ro');
  assert.strictEqual(d.encoding, 'windows-1250');
  assert.strictEqual(core.subtitles.fixRomanianCedilla(d.text), txt);
  // ISO-8859-16 encodes comma-below letters directly: Ș=0xAA ț=0xFE
  var iso16 = core.subtitles.decodeText(cp1250, 'ro');
  assert.ok(/[ș|ş]/i.test(iso16.text.toLowerCase()));
});
test('SRT -> WebVTT keeps timing, italics and line breaks; ASS -> labelled plain-text fallback', function () {
  var srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Salut</i>\r\nlume {\\an8}\r\n\r\n2\r\n00:01:02,03 --> 00:01:04,000\r\nA & B <3\r\n';
  var out = core.subtitles.convert(new Uint8Array(Buffer.from(srt)), 'srt', { lang: 'ro', offsetMs: 0 });
  assert.strictEqual(out.cues.length, 2);
  assert.ok(out.vtt.indexOf('WEBVTT') === 0);
  assert.ok(out.vtt.indexOf('00:00:01.000 --> 00:00:02.500\n<i>Salut</i>\nlume') > 0);
  assert.ok(out.vtt.indexOf('00:01:02.030') > 0);
  assert.ok(out.vtt.indexOf('A &amp; B &lt;3') > 0);
  var ass = '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, Bold, Italic, Alignment\nStyle: Default,Arial,48,&H00FFFFFF,0,0,2\nStyle: Sign,Arial,40,&H0000FFFF,-1,0,8\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:03.50,0:00:05.00,Default,,0,0,0,,{\\i1}Bună,{\\i0} lume\\Nrândul doi\nDialogue: 0,0:00:04.00,0:00:06.00,Sign,,0,0,0,,{\\an8\\pos(10,10)}Semn\nDialogue: 0,0:00:04.00,0:00:06.00,Sign,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}\n';
  var a = core.subtitles.convert(new Uint8Array(Buffer.from(ass)), 'ass', { lang: 'ro' });
  assert.strictEqual(a.cues.length, 2, 'drawing command dropped');
  assert.strictEqual(a.cues[0].text, '<i>Bună, lume\nrândul doi</i>');
  assert.ok(a.plainFallback && a.styled); assert.ok(a.vtt.indexOf('NOTE plain-text fallback') > 0);
  assert.ok(a.vtt.indexOf('line:0') > 0, 'top-positioned sign kept');
  assert.strictEqual(a.styles.Sign.primary, '#FFFF00');
  assert.deepStrictEqual(core.subtitles.activeCues(a.cues, 4500).map(function (c) { return c.style; }), ['Default', 'Sign']);
});

// ---------- DLNA ----------
test('DLNA: SSDP, description with relative URLs, Browse result with sizes, captions', function () {
  var fx = path.join(__dirname, 'fixtures');
  var ssdp = core.dlna.parseSsdp('HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nLOCATION: http://192.168.0.1:8200/rootDesc.xml\r\nST: urn:schemas-upnp-org:device:MediaServer:1\r\nUSN: uuid:abc::urn:schemas-upnp-org:device:MediaServer:1\r\n\r\n');
  assert.strictEqual(ssdp.location, 'http://192.168.0.1:8200/rootDesc.xml');
  var desc = core.dlna.parseDescription(fs.readFileSync(path.join(fx, 'rootDesc.xml'), 'utf8'), ssdp.location);
  assert.strictEqual(desc.contentDirectory.controlURL, 'http://192.168.0.1:8200/ctl/ContentDir');
  var br = core.dlna.parseBrowseResponse(fs.readFileSync(path.join(fx, 'browse.xml'), 'utf8'));
  assert.strictEqual(br.containers.length, 1);
  assert.strictEqual(br.items.length, 2);
  assert.strictEqual(br.items[0].primary.size, 734003200);
  assert.strictEqual(br.items[0].primary.durationMs, 1421500);
  assert.strictEqual(br.items[0].title, 'Episodul 1 – Început');
  assert.strictEqual(br.items[0].captions[0].url, 'http://192.168.0.1:8200/Captions/22.srt');
  assert.strictEqual(core.dlna.supportsRange(br.items[0].primary), true);
  assert.ok(core.dlna.browseEnvelope('0').indexOf('<ObjectID>0</ObjectID>') > 0);
  assert.throws(function () { core.dlna.parseBrowseResponse('<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>701</errorCode><errorDescription>No such object</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>'); }, /No such object/);
});

// ---------- MKV probe ----------
test('MKV probe reads tracks from the first bytes', { skip: !fs.existsSync(path.join(__dirname, 'fixtures', 'tiny.mkv')) }, function () {
  var b = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'tiny.mkv')));
  var p = core.mkv.probe(b.subarray(0, Math.min(b.length, 65536)));
  assert.strictEqual(p.container, 'matroska');
  var types = p.tracks.map(function (t) { return t.type + ':' + t.codec + (t.subKind ? ':' + t.subKind : ''); });
  assert.deepStrictEqual(types, ['video:H.264', 'audio:AAC', 'audio:MP3', 'subtitle:SRT (text):text', 'subtitle:ASS (styled):styled']);
  assert.strictEqual(p.tracks[1].lang, 'rum'); assert.strictEqual(p.tracks[4].lang, 'eng');
});

// ---------- redaction ----------
test('redaction removes credentials from URLs and key/values', function () {
  var r = core.redact.redact('smb://admin:s3cret@192.168.0.1/share ftp://visit:visit@host/ password=hunter2 {"apiKey":"abcd1234"} https://api.themoviedb.org/3/x?api_key=XYZ&q=1');
  assert.ok(r.indexOf('s3cret') < 0 && r.indexOf('hunter2') < 0 && r.indexOf('abcd1234') < 0 && r.indexOf('XYZ') < 0 && r.indexOf('visit:visit') < 0, r);
  assert.strictEqual(core.redact.redactHost('192.168.0.1'), '192.168.x.1');
});

// ---------- cross-device write probe ----------
test('write probe: create on device 1, answer on device 2, verify and clean up on device 1', function () {
  var share = new MemShare(), v1 = share.view('ipad'), v2 = share.view('tv');
  var s1 = new core.store.Store(v1, '/HP', new core.store.Hlc('ipad')), s2 = new core.store.Store(v2, '/HP', new core.store.Hlc('tv'));
  var c;
  return core.probe.create(s1, 'iPad').then(function (r) { assert.ok(r.code, JSON.stringify(r)); c = r.code; return core.probe.verify(s1, v1, c); })
    .then(function (r) { assert.strictEqual(r.ok, false, 'not yet answered'); return core.probe.answer(s2, c, 'LG B3'); })
    .then(function (r) { assert.ok(r.ok); return core.probe.verify(s1, v1, c); })
    .then(function (r) { assert.ok(r.ok); assert.strictEqual(r.answeredBy, 'LG B3');
      var left = 0; share.files.forEach(function (_, p) { if (p.indexOf('/probe/') > 0) left++; }); assert.strictEqual(left, 0); });
});
test('rename semantics probe reports replace vs fail', function () {
  var share = new MemShare(), v = share.view('x');
  v.rename = function (a, b, replace) { if (share.files.has(b) && !replace) return Promise.reject(new Error('EEXIST')); share.files.set(b, share.files.get(a)); share.files.delete(a); return Promise.resolve(); };
  return core.probe.renameSemantics(v, '/HP/v1/probe').then(function (r) { assert.ok(/^fails-if-exists/.test(r.plain), JSON.stringify(r)); assert.strictEqual(r.replace, 'replaces'); assert.strictEqual(share.files.size, 0); });
});

test('xml vectors (shared with Swift) match core/src/xml.js', function () {
  var fresh = require('../tools/gen-xml-vectors').build();
  var saved = require('../vectors/xml.json');
  assert.ok(saved.cases.length > 300);
  assert.deepStrictEqual(saved, JSON.parse(JSON.stringify(fresh)), 'run: node core/tools/gen-xml-vectors.js');
});

test('continue watching: one card per series, the episode watched last; movies and unknown items', function () {
  var P = core.progress, h = function (n) { return '00179530000000' + n + '-0000-tv'; };
  var recs = {
    e1: { itemId: 'e1', positionMs: 600000, durationMs: 1400000, watched: false, hlc: h(1) },
    e2: { itemId: 'e2', positionMs: 300000, durationMs: 1400000, watched: false, hlc: h(3) },
    e3: { itemId: 'e3', positionMs: 900000, durationMs: 1400000, watched: true, hlc: h(5) },   // finished
    e4: { itemId: 'e4', positionMs: 1000, durationMs: 1400000, watched: false, hlc: h(6) },    // barely started: decides nothing
    m1: { itemId: 'm1', positionMs: 500000, durationMs: 7000000, watched: false, hlc: h(2) },
    a1: { itemId: 'a1', positionMs: 200000, durationMs: 1400000, watched: false, hlc: h(4) },
    gone: { itemId: 'gone', positionMs: 200000, durationMs: 1400000, watched: false, hlc: h(7) }
  };
  var title = { e1: 'show:bleach', e2: 'show:bleach', e3: 'show:bleach', e4: 'show:bleach', m1: 'movie:matrix', a1: 'anime:fairy tail' };
  var ids = function (l) { return l.map(function (r) { return r.itemId; }); };
  var order = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'], next = function (id) { var i = order.indexOf(id); return i >= 0 && i < order.length - 1 ? order[i + 1] : null; };
  // e3 was finished last (e4 only opened): the series offers e4, not the older unfinished e1/e2 (user, 2026-11-29)
  var row = P.continueWatching(recs, 20, function (id) { return title[id]; }, next);
  assert.deepStrictEqual(ids(row), ['e4', 'a1', 'm1']);
  assert.deepStrictEqual(row[0], { itemId: 'e4', positionMs: 1000, durationMs: 1400000, watched: false, hlc: h(5), upNext: true }, 'the next one keeps its spot and sorts by the finished one');
  assert.deepStrictEqual(ids(P.continueWatching(recs, 1, function (id) { return title[id]; }, next)), ['e4']);
  assert.deepStrictEqual(ids(P.continueWatching(recs, 20, function (id) { return title[id]; })), ['a1', 'm1'], 'no nextOf: a finished series has no card');
  // the last episode on the stick finished: no card
  assert.deepStrictEqual(ids(P.continueWatching(recs, 20, function (id) { return title[id]; }, function () { return null; })), ['a1', 'm1']);
  // an episode watched again after a later one: the first one not watched yet (e4 seen already → e5); none left: no card
  var w4 = Object.assign({}, recs, { e4: Object.assign({}, recs.e4, { watched: true, hlc: h(4) }) });
  assert.deepStrictEqual(ids(P.continueWatching(w4, 20, function (id) { return title[id]; }, next)), ['e5', 'a1', 'm1']);
  var w6 = Object.assign({}, w4, { e5: { itemId: 'e5', positionMs: 0, durationMs: 1, watched: true, hlc: h(1) }, e6: { itemId: 'e6', positionMs: 0, durationMs: 1, watched: true, hlc: h(1) } });
  assert.deepStrictEqual(ids(P.continueWatching(w6, 20, function (id) { return title[id]; }, next)), ['a1', 'm1']);
  // an older episode watched again partway after a newer one: the series offers the one played last
  var back = Object.assign({}, recs, { e1: Object.assign({}, recs.e1, { hlc: h(9) }) });
  assert.deepStrictEqual(ids(P.continueWatching(back, 20, function (id) { return title[id]; }, next)), ['e1', 'a1', 'm1']);
  // only e4 opened, nothing before it: nothing to offer for the series
  assert.deepStrictEqual(ids(P.continueWatching({ e4: recs.e4 }, 20, function (id) { return title[id]; }, next)), []);
  assert.deepStrictEqual(ids(P.continueWatching(recs, 20)), ['gone', 'a1', 'e2', 'm1', 'e1'], 'without groupOf: every open item, as before');
  // "Scoate din Continuă vizionarea": the series' newest record is hidden, so its older open episode stays out too
  var hid = Object.assign({}, recs, { e2: Object.assign({}, recs.e2, { hidden: true }) });
  hid.e3 = Object.assign({}, recs.e3, { hlc: h(1) }); hid.e4 = Object.assign({}, recs.e4, { hlc: h(1) });
  assert.deepStrictEqual(ids(P.continueWatching(hid, 20, function (id) { return title[id]; }, next)), ['a1', 'm1']);
  assert.deepStrictEqual(ids(P.continueWatching(hid, 20)), ['gone', 'a1', 'm1', 'e1']);
  // the next-episode card hidden: the hide record (spot 0) is the newest and keeps the series out
  var hn = Object.assign({}, recs, { e4: { itemId: 'e4', positionMs: 0, durationMs: 1400000, watched: false, hidden: true, hlc: h(7) } });
  assert.deepStrictEqual(ids(P.continueWatching(hn, 20, function (id) { return title[id]; }, next)), ['a1', 'm1']);
  // playing another episode afterwards brings the series back with that one
  hid.e5 = { itemId: 'e5', positionMs: 400000, durationMs: 1400000, watched: false, hlc: h(8) }; title.e5 = 'show:bleach';
  assert.deepStrictEqual(ids(P.continueWatching(hid, 20, function (id) { return title[id]; }, next)), ['e5', 'a1', 'm1']);
});
test('continue watching: a save that reached the stick late does not count as played last (iPad/TV, 2026-12-10)', function () {
  // E18 stopped at 3:32 on the tablet while the stick did not answer: the save stays queued. E19 is then played to 15:23 on
  // the TV. The tablet opens later and delivers its leftover: that must not put E18 back in front of E19.
  var share = new MemShare(), tab = share.view('tab'), tv = share.view('tv'), clock = 1795300000000;
  function now() { return clock; }
  var stTab = new core.store.Store(tab, '/HP', new core.store.Hlc('ipad', now)), stTv = new core.store.Store(tv, '/HP', new core.store.Hlc('tv', now));
  var P = core.progress, col = P.collectionFor('profilea'), kept = null;
  var s18 = new P.ProgressSession({ store: stTab, now: now, persistQueue: function (l) { kept = l.length ? l : null; } }, 'profilea', 'e18', 2600000);
  var title = function () { return 'show:dh'; }, next = function (id) { return { e17: 'e18', e18: 'e19', e19: 'e20' }[id] || null; };
  return s18.start().then(function () { clock += 200000; return s18.tick(200000); })
    .then(function () { clock += 12000; tab.online = false; return s18.stop(212000).catch(function () {}); })
    .then(function () {
      assert.ok(kept, 'the stop is queued');
      clock += 3600000;   // an hour later on the TV
      var s19 = new P.ProgressSession({ store: stTv, now: now }, 'profilea', 'e19', 2600000);
      return s19.start().then(function () { clock += 923000; return s19.stop(923000); });
    })
    .then(function () {
      clock += 600000; tab.online = true;   // the tablet opens: its leftover is delivered now
      var left = new P.ProgressSession({ store: stTab, now: now, sessionId: s18.sessionId }, 'profilea', 'e18');
      left.restoreQueue(kept, s18.observed);
      return left.flush();
    })
    .then(function (written) {
      assert.strictEqual(written, true, 'the spot in E18 is still kept');
      return stTab.getAll(col);
    })
    .then(function (all) {
      assert.strictEqual(all.e18.positionMs, 212000);
      assert.deepStrictEqual(P.continueWatching(all, 20, title, next).map(function (r) { return r.itemId; }), ['e19'], 'E19 was played last');
      assert.ok(P.playedAt(all.e19) > P.playedAt(all.e18));
      assert.ok(core.store.parseHlc(all.e18.hlc).wall - all.e18.at >= 3600000, 'it keeps when it was made');
      // records from before this version (no "at"): the clock in the version name, as before; a leftover queued by an older
      // version says how long it waited
      assert.strictEqual(P.playedAt({ hlc: '001795300000123-0000-tv' }), 1795300000123);
      assert.strictEqual(P.playedAt({ hlc: '001795300000123-0000-tv', late: 123 }), 1795300000000);
      assert.strictEqual(P.playedAt({ hlc: '001795300000123-0000-tv', at: 1795300000100 }), 1795300000100);
      assert.strictEqual(P.playedAt({ hlc: '001795300000123-0000-tv', at: 1795300009999 }), 1795300000123, 'never after its version name');
      assert.strictEqual(P.playedAt({ hlc: '001795300000123-0000-tv', late: 'x', at: -5 }), 1795300000123, 'damaged values are ignored');
    });
});
test('continue watching: a late save still sorts right when another device\'s clock is ahead', function () {
  // the tablet has read a record from a TV whose clock is an hour ahead: its version clock stays there for an hour, so
  // its own saves all carry that hour; an on-time E18 and a late E19 must still come out E19 first
  var share = new MemShare(), tab = share.view('tab'), clock = 1795300000000, ahead = clock + 3600000;
  function now() { return clock; }
  var hlc = new core.store.Hlc('ipad', now), st = new core.store.Store(tab, '/HP', hlc), P = core.progress, col = P.collectionFor('profilea');
  hlc.observe(core.store.formatHlc(ahead, 0, 'tv'));
  var s18 = new P.ProgressSession({ store: st, now: now }, 'profilea', 'e18', 2600000), s19;
  return s18.start().then(function () { clock += 100000; return s18.stop(100000); })
    .then(function () { clock += 600000; s19 = new P.ProgressSession({ store: st, now: now }, 'profilea', 'e19', 2600000); return s19.start(); })
    .then(function () { clock += 300000; tab.online = false; return s19.stop(300000).catch(function () {}); })
    .then(function () { clock += 30000; tab.online = true; return s19.flush(); })
    .then(function () { return st.getAll(col); })
    .then(function (all) {
      assert.deepStrictEqual(P.continueWatching(all, 20, function () { return 'show:dh'; }, function () { return null; }).map(function (r) { return r.itemId; }), ['e19']);
    });
});
test('continue watching: a leftover queued by an older version (no "at") says how long it waited', function () {
  var share = new MemShare(), v = share.view('x'), clock = 1795300000000;
  function now() { return clock; }
  var st = new core.store.Store(v, '/HP', new core.store.Hlc('ipad', now)), P = core.progress;
  var s = new P.ProgressSession({ store: st, now: now }, 'profilea', 'e18', 2600000);
  return s.start().then(function () {
    clock += 600000;
    var body = { profileId: 'profilea', itemId: 'e18', positionMs: 212000, durationMs: 2600000, event: 'stop', watched: false, sessionId: 'old', basis: '' };
    var left = new P.ProgressSession({ store: st, now: now, sessionId: 'old' }, 'profilea', 'e18');
    left.restoreQueue([{ body: body, createdAt: clock - 500000 }], '');
    return left.flush();
  }).then(function () { return st.get(P.collectionFor('profilea'), 'e18'); })
    .then(function (r) { assert.strictEqual(r.late, 500000); assert.strictEqual(r.at, undefined); assert.ok(P.playedAt(r) <= clock - 500000); });
});
test('hlc: peek is the clock now on its own scale and does not advance it', function () {
  var t = 1000, h = new core.store.Hlc('a', function () { return t; });
  assert.strictEqual(h.peek(), 1000); h.observe(core.store.formatHlc(5000, 3, 'b')); assert.strictEqual(h.peek(), 5000);
  assert.strictEqual(h.tick(), core.store.formatHlc(5000, 4, 'a'));
  t = 9000; assert.strictEqual(h.peek(), 9000);
});
test('progress: "hide" keeps the spot and leaves the row; the next save of any kind shows it again', function () {
  var share = new MemShare(), st = new core.store.Store(share.view('x'), '/HP', new core.store.Hlc('tv'));
  var s = new core.progress.ProgressSession({ store: st }, 'profilea', 'f1_h', 1400000), rec;
  return s.start().then(function () { return s.pause(500000); }).then(function () { return s.save('hide', 500000); })
    .then(function () { return st.get(core.progress.collectionFor('profilea'), 'f1_h'); })
    .then(function (r) { rec = r; assert.strictEqual(r.hidden, true); assert.strictEqual(r.watched, false); assert.strictEqual(core.progress.resumePointMs(r) > 0, true);
      assert.deepStrictEqual(core.progress.continueWatching({ f1_h: r }), []); return s.pause(520000); })
    .then(function () { return st.get(core.progress.collectionFor('profilea'), 'f1_h'); })
    .then(function (r) { assert.ok(!r.hidden, 'playing again shows it'); assert.strictEqual(core.progress.continueWatching({ f1_h: r }).length, 1); });
});
