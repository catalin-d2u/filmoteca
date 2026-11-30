/* Robustness tests: every parser gets random, cut, shuffled and bit-flipped input, and must answer without throwing
 * (or throw a clean Error), without hanging and without wrong order. The seed is fixed, so a failure always repeats;
 * HH_FUZZ_SEED and HH_FUZZ_N change it. */
var test = require('node:test'), assert = require('assert'), fs = require('fs'), path = require('path');
var core = require('../src'), MKV = core.mkv, S = core.subtitles, X = core.xml, D = core.dlna, N = core.naming, L = core.library;
var MemShare = require('./memfs');

var SEED = +process.env.HH_FUZZ_SEED || 20261123, ROUNDS = +process.env.HH_FUZZ_N || 300;
function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6d2b79f5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
var R = rng(SEED);
function int(n) { return Math.floor(R() * n); }
function pick(a) { return a[int(a.length)]; }
function bytes(n) { var b = new Uint8Array(n); for (var i = 0; i < n; i++) b[i] = int(256); return b; }
function flip(src, count) { var b = new Uint8Array(src); for (var i = 0; i < count; i++) b[int(b.length)] ^= 1 << int(8); return b; }
function text(n, alphabet) { var s = ''; for (var i = 0; i < n; i++) s += alphabet ? alphabet.charAt(int(alphabet.length)) : String.fromCharCode(int(0x3000)); return s; }
function fixture(name) { return new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name))); }
function quick(fn, ms, what) { var t0 = Date.now(); var r = fn(); assert.ok(Date.now() - t0 < ms, what + ' took ' + (Date.now() - t0) + ' ms'); return r; }
/** Only a plain Error with a message is a clean refusal; TypeError/RangeError mean the parser tripped over the input. */
function clean(fn, what) {
  try { return fn(); } catch (e) { assert.ok(!(e instanceof TypeError) && !(e instanceof RangeError), what + ': ' + e.stack); return e; }
}

// ---------------------------------------------------------------- MKV
var SUBS = fixture('subs.mkv'), TINY = fixture('tiny.mkv');

test('mkv.probe: random, cut and bit-flipped headers never trip it', function () {
  var head = SUBS.subarray(0, Math.min(SUBS.length, 262144));
  for (var i = 0; i < ROUNDS; i++) {
    var kind = i % 4, b;
    if (kind === 0) b = bytes(int(4096));
    else if (kind === 1) { b = bytes(64 + int(2048)); b.set([0x1a, 0x45, 0xdf, 0xa3], 0); }   // EBML magic, garbage after
    else if (kind === 2) b = head.subarray(0, int(head.length));                             // cut anywhere
    else b = flip(pick([head, TINY]), 1 + int(40));
    var r = quick(function () { return clean(function () { return MKV.probe(b); }, 'probe #' + i); }, 1000, 'probe');
    if (r && !(r instanceof Error) && r.container) { assert.ok(Array.isArray(r.tracks), 'tracks list'); if (r.chapters) assert.ok(Array.isArray(r.chapters)); }
    clean(function () { return MKV.probe(b, { tracksOnly: true }); }, 'probe tracksOnly #' + i);
    clean(function () { return MKV.probe(b, { chaptersOnly: true }); }, 'probe chaptersOnly #' + i);
  }
});

test('mkv.parseCues: garbage gives a sorted list of numbers', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var b = bytes(12 + int(3000)); if (i % 2) b.set([0x1c, 0x53, 0xbb, 0x6b, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], 0);
    var pts = clean(function () { return MKV.parseCues(b, int(1000), pick([1000000, 0, 1, 1e9])); }, 'cues #' + i);
    if (pts instanceof Error) continue;
    pts.forEach(function (p, k) { assert.ok(isFinite(p.ms) && isFinite(p.pos), 'numbers'); if (k) assert.ok(pts[k - 1].ms <= p.ms, 'sorted'); });
  }
});

/** Reads a whole file the way the TV does (piece after piece, carrying ctx), with pieces of the given size. */
function readAll(file, start, piece, track) {
  var off = start, ctx = null, cues = [], guard = 0;
  while (off < file.length && guard++ < 100000) {
    var b = file.subarray(off, Math.min(file.length, off + piece)), x = MKV.extractBlocks(b, off, [track], ctx);
    x.blocks.forEach(function (bl) { cues.push(bl.ts + '|' + Buffer.from(bl.data).toString('utf8')); });
    if (x.next <= off) { if (off + piece >= file.length) break; piece *= 2; continue; }   // a block longer than the piece
    off = x.next; ctx = x.ctx;
  }
  return cues;
}
test('mkv.extractBlocks: the same subtitle lines whatever the piece size', function () {
  var pr = MKV.probe(SUBS), tracks = pr.tracks.filter(function (t) { return t.type === 'subtitle'; });
  assert.ok(tracks.length >= 2, 'fixture has subtitle tracks');
  tracks.forEach(function (t) {
    var whole = readAll(SUBS, pr.segmentStart, SUBS.length, t.number);
    assert.ok(whole.length > 0, 'track ' + t.number + ' has lines');
    [97, 512, 1000, 4096, 65536].concat([int(3000) + 50, int(20000) + 50]).forEach(function (piece) {
      assert.deepStrictEqual(readAll(SUBS, pr.segmentStart, piece, t.number), whole, 'piece ' + piece + ' track ' + t.number);
    });
  });
});

test('mkv.extractBlocks: garbage and damaged clusters never stall the reading', function () {
  var pr = MKV.probe(SUBS), tn = pr.tracks.filter(function (t) { return t.type === 'subtitle'; })[0].number;
  for (var i = 0; i < ROUNDS; i++) {
    var b = i % 3 === 0 ? bytes(256 + int(8192)) : flip(SUBS.subarray(pr.segmentStart), 1 + int(60));
    var base = 1000 + int(1e6);
    var x = quick(function () { return clean(function () { return MKV.extractBlocks(b, base, [tn], i % 2 ? { ts: int(1e6) } : null); }, 'extract #' + i); }, 1000, 'extract');
    if (x instanceof Error) continue;
    assert.ok(x.next > base, 'progress on damaged data (#' + i + ', ' + b.length + ' bytes): next ' + x.next + ' base ' + base);
    x.blocks.forEach(function (bl) { assert.ok(isFinite(bl.ts), 'timestamp is a number'); });
  }
});

test('mkv.extractBlocks: a damaged stretch in the middle does not hide the lines after it', function () {
  var pr = MKV.probe(SUBS), tn = pr.tracks.filter(function (t) { return t.type === 'subtitle'; }).map(function (t) { return t.number; })
    .sort(function (x, y) { return readAll(SUBS, pr.segmentStart, 65536, y).length - readAll(SUBS, pr.segmentStart, 65536, x).length; })[0];
  var good = readAll(SUBS, pr.segmentStart, 65536, tn);
  var bad = new Uint8Array(SUBS), clusters = [];
  for (var q = pr.segmentStart; q + 3 < bad.length; q++) if (bad[q] === 0x1f && bad[q + 1] === 0x43 && bad[q + 2] === 0xb6 && bad[q + 3] === 0x75) clusters.push(q);
  assert.ok(clusters.length >= 3, 'fixture has several clusters (' + clusters.length + ')');
  var mid = clusters[1];
  for (var k = 0; k < 40; k++) bad[mid + k] = 0;   // a cluster start wiped out (a bad sector): no element can start there
  var got = readAll(bad, pr.segmentStart, 65536, tn);
  var last = good[good.length - 1];
  assert.ok(got.indexOf(last) >= 0, 'the last line is still read after the damage (' + got.length + ' of ' + good.length + ' lines)');
});

test('mkv.readVint and subText: edge values', function () {
  assert.strictEqual(MKV.readVint(new Uint8Array([]), 0), null);
  assert.strictEqual(MKV.readVint(new Uint8Array([0]), 0), null);
  assert.strictEqual(MKV.readVint(new Uint8Array([0x40]), 0), null);   // two-byte length, one byte given
  assert.strictEqual(MKV.readVint(new Uint8Array([0x81]), 0).value, 1);
  assert.ok(MKV.readVint(new Uint8Array([0x01, 255, 255, 255, 255, 255, 255, 255]), 0).unknown);
  for (var i = 0; i < ROUNDS; i++) { var s = text(int(200), 'ab,{}\\Nnh \r\n0123'); assert.strictEqual(typeof MKV.subText(s, i % 2 === 0), 'string'); }
  assert.strictEqual(MKV.subText(null, true), '');
  assert.strictEqual(MKV.subText('0,0,Default,,0,0,0,,{\\i1}Salut\\Nlume', true), 'Salut\nlume');
});

// ---------------------------------------------------------------- subtitles
var SRT_OK = '1\n00:00:01,000 --> 00:00:02,500\nPrima\n\n2\n00:00:03,000 --> 00:00:04,000\n<i>A doua</i>\n';
function srtOf(cues) { return cues.map(function (c, i) { return (i + 1) + '\n' + S.fmtVtt(c.start).replace('.', ',') + ' --> ' + S.fmtVtt(c.end).replace('.', ',') + '\n' + c.text + '\n'; }).join('\n'); }

test('subtitles.convert: random bytes in every format', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var fmt = pick(['srt', 'ass', 'ssa', 'vtt']), b;
    var k = i % 4;
    if (k === 0) b = bytes(int(3000));
    else if (k === 1) b = flip(new TextEncoder().encode(SRT_OK), 1 + int(10));
    else if (k === 2) b = new TextEncoder().encode(text(int(2000), '0123456789:,.->\n\r ăț[]Dialogue:Format,'));
    else { var u = new TextEncoder().encode(SRT_OK); b = new Uint8Array(u.length + 2); b.set([pick([0xff, 0xfe, 0xef]), pick([0xfe, 0xff, 0xbb])], 0); b.set(u, 2); }
    var r = quick(function () { return clean(function () { return S.convert(b, fmt, { lang: pick(['ro', 'en', null]) }); }, 'convert ' + fmt + ' #' + i); }, 2000, 'convert');
    if (r instanceof Error) continue;
    r.cues.forEach(function (c, j) {
      assert.ok(isFinite(c.start) && isFinite(c.end), fmt + ' #' + i + ': cue times are numbers (' + c.start + ', ' + c.end + ')');
      assert.ok(c.end > c.start, fmt + ' #' + i + ': cue ends after it starts');
      if (j) assert.ok(r.cues[j - 1].start <= c.start, fmt + ' #' + i + ': cues sorted');
    });
    assert.strictEqual(typeof r.vtt, 'string');
  }
});

test('subtitles: lines out of order in the file are put in order', function () {
  var cues = []; for (var i = 0; i < 40; i++) cues.push({ start: i * 3000, end: i * 3000 + 2000, text: 'Linia ' + i });
  var shuffled = cues.slice().sort(function () { return R() - 0.5; });
  var r = S.convert(new TextEncoder().encode(srtOf(shuffled)), 'srt', { lang: 'ro' });
  assert.deepStrictEqual(r.cues.map(function (c) { return c.text; }), cues.map(function (c) { return c.text; }));
  assert.deepStrictEqual(S.activeCues(r.cues, 30500).map(function (c) { return c.text; }), ['Linia 10']);
});

test('subtitles: ASS lines with broken times are left out instead of breaking the order', function () {
  var ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' +
    'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Bună\nDialogue: 0,zz,0:00:02.00,Default,,0,0,0,,Stricată\n' +
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Prima\nDialogue: 0,0:00:09.00,0:00:08.00,Default,,0,0,0,,Invers\n';
  var r = S.convert(new TextEncoder().encode(ass), 'ass', { lang: 'ro' });
  assert.deepStrictEqual(r.cues.map(function (c) { return c.text; }), ['Prima', 'Bună', 'Invers']);
  assert.ok(r.cues[2].end > r.cues[2].start);
  assert.deepStrictEqual(S.activeCues(r.cues, 5500).map(function (c) { return c.text; }), ['Bună']);
});

test('subtitles: a UTF-8 file cut in the middle of a letter stays UTF-8', function () {
  var b = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\nȘi așa mai departe ț');
  var r = S.decodeText(b.subarray(0, b.length - 1), 'ro');
  assert.strictEqual(r.encoding, 'utf-8');
  assert.ok(/Și așa/.test(r.text), r.text);
});

test('subtitles.toVtt -> parseVtt round trip with tricky text', function () {
  for (var i = 0; i < 60; i++) {
    var cues = [], t = 0;
    for (var j = 0; j < 1 + int(30); j++) { t += 1 + int(5000); var txt = text(1 + int(30), 'ab <>-->&șț').trim() || 'x'; cues.push({ start: t, end: t + 1 + int(4000), text: txt }); }
    var back = S.parseVtt(S.toVtt(cues, { offsetMs: int(2) ? 0 : int(5000) - 2500 }));
    assert.strictEqual(back.length, cues.length, 'all cues come back (#' + i + ')');
  }
});

test('subtitles.activeCues matches a plain search (overlapping lines included)', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var cues = [], n = int(60);
    for (var j = 0; j < n; j++) { var s = int(100000); cues.push({ start: s, end: s + 1 + int(8000), text: String(j) }); }
    cues.sort(function (a, b) { return a.start - b.start; });
    var at = int(110000), want = cues.filter(function (c) { return c.start <= at && c.end > at; }).map(function (c) { return c.text; });
    var got = S.activeCues(cues, at).map(function (c) { return c.text; });
    assert.deepStrictEqual(got.slice().sort(), want.slice().sort(), 'at ' + at);
  }
  assert.deepStrictEqual(S.activeCues([], 5), []);
});

test('subtitles.chooseTrack: always a usable track or none', function () {
  var langs = ['ro', 'en', 'rum', 'ron', 'eng', 'en-US', 'ro-RO', 'und', '', null, 'fr', 'zz-Latn-XX', 'pt-BR'];
  for (var i = 0; i < ROUNDS; i++) {
    var tracks = []; for (var j = 0; j < int(8); j++) tracks.push({ label: text(int(20)), lang: S.langOf(pick(langs)), format: pick(['srt', 'ass', null]), disabled: int(4) === 0, flags: int(3) ? [] : ['forced'], embedded: !!int(2) });
    var rem = pick([null, 'ro', 'en', 'off', 'name:' + text(5), 'zz', undefined]);
    var idx = clean(function () { return S.chooseTrack(tracks, rem, pick([['ro', 'en'], [], ['en'], undefined])); }, 'chooseTrack');
    assert.ok(idx === -1 || (idx >= 0 && idx < tracks.length && !tracks[idx].disabled), 'index ' + idx + ' of ' + tracks.length);
  }
  langs.concat([undefined, 42, {}, 'x'.repeat(500)]).forEach(function (l) { clean(function () { return S.langOf(l); }, 'langOf ' + l); clean(function () { return S.langOfTrackName(l); }, 'langOfTrackName'); });
});

test('subtitles: remembered choice and newest preference with odd records', function () {
  var odd = [null, undefined, {}, { sub: 5 }, { sub: 'ro', at: 'x' }, { sub: 'off', at: 1 }, { sub: 'off', at: Date.UTC(2027, 0, 1) }, { at: Date.now() }, 'ro', 7];
  odd.forEach(function (a) {
    clean(function () { return S.rememberedChoice(a); }, 'rememberedChoice');
    odd.forEach(function (b) { clean(function () { return S.newerPref(a, b); }, 'newerPref'); });
  });
  assert.strictEqual(S.rememberedChoice({ sub: 'off', at: 1 }), null);   // old "off" from before the fix
  assert.strictEqual(S.rememberedChoice({ sub: 'off', at: Date.UTC(2027, 0, 1) }), 'off');
});

test('subtitles.findSidecars: odd names', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var name = text(1 + int(40), 'ab .-_[]()ș') + pick(['.mkv', '.mp4', '', '.']);
    var sibs = []; for (var j = 0; j < int(10); j++) sibs.push(text(1 + int(40), 'ab .-_[]ș') + pick(['.srt', '.ro.srt', '.ass', '.en.forced.srt', '.sub', '.idx', '.txt', '']));
    var r = clean(function () { return S.findSidecars(name, sibs, []); }, 'findSidecars');
    if (!(r instanceof Error)) assert.ok(Array.isArray(r));
  }
});

// ---------------------------------------------------------------- XML / DLNA
var BROWSE = fs.readFileSync(path.join(__dirname, 'fixtures', 'browse.xml'), 'utf8'), DESC = fs.readFileSync(path.join(__dirname, 'fixtures', 'rootDesc.xml'), 'utf8');
function mutate(s) {
  var a = s.split('');
  for (var i = 0; i < 1 + int(12); i++) {
    var p = int(a.length), op = int(4);
    if (op === 0) a.splice(p, 1 + int(20));
    else if (op === 1) a.splice(p, 0, pick(['<', '>', '"', "'", '&', '&#x110000;', '&#99999999;', '<![CDATA[', ']]>', '<!--', '</', '/>', '<item>', '</Result>']));
    else if (op === 2) a[p] = String.fromCharCode(int(0x500));
    else a.length = p;   // cut short
  }
  return a.join('');
}
test('xml.parse: random and mutated documents', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var src = i % 3 === 0 ? text(int(2000), '<>/="\' abc&;!?[]-') : mutate(pick([BROWSE, DESC]));
    var doc = quick(function () { return clean(function () { return X.parse(src); }, 'xml #' + i); }, 1000, 'xml');
    if (!(doc instanceof Error)) { X.find(doc, 'Result'); X.findAll(doc, 'item'); }
  }
  var deep = ''; for (var d = 0; d < 3000; d++) deep += '<a>'; clean(function () { return X.find(X.parse(deep), 'zz'); }, 'deep nesting');
  assert.strictEqual(X.decodeEntities('&#x110000;&#0;&amp;').slice(-1), '&');
});

test('dlna: mutated description and browse answers are refused cleanly', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var d = clean(function () { return D.parseDescription(mutate(DESC), 'http://192.168.0.1:8200/rootDesc.xml'); }, 'description #' + i);
    if (d && !(d instanceof Error) && d.contentDirectory) assert.ok(/^https?:\/\//.test(d.contentDirectory.controlURL), 'absolute control URL');
    var b = clean(function () { return D.parseBrowseResponse(mutate(BROWSE)); }, 'browse #' + i);
    if (b && !(b instanceof Error)) {
      assert.ok(isFinite(b.numberReturned) && isFinite(b.totalMatches), 'counts are numbers');
      b.items.forEach(function (it) { assert.ok(Array.isArray(it.captions)); if (it.primary) assert.strictEqual(typeof it.primary.url, 'string'); });
    }
  }
  ['', 'x', 'HTTP/1.1 200 OK', 'HTTP/1.1 200 OK\r\nLOCATION: http://a/b\r\n', 'NOTIFY * HTTP/1.1\r\nLoCaTiOn:  http://x/\r\nNT: urn:x\r\n', null, undefined, 42].forEach(function (s) { clean(function () { return D.parseSsdp(s); }, 'ssdp'); });
  ['', null, '//x', 'ftp://a', 'http://', '../x', '?q'].forEach(function (rel) { clean(function () { return D.resolveUrl('http://1.2.3.4:80/a/b.xml', rel); }, 'resolveUrl ' + rel); });
  assert.strictEqual(D.resolveUrl('http://1.2.3.4:80/a/b.xml', 'c/d'), 'http://1.2.3.4:80/a/c/d');
});

test('dlna: a description without a control URL is refused with a message', function () {
  var desc = DESC.replace(/<controlURL>[^<]*<\/controlURL>/g, '');
  var r = clean(function () { return D.parseDescription(desc, 'http://192.168.0.1:8200/rootDesc.xml'); }, 'no controlURL');
  assert.ok(r instanceof Error || r.contentDirectory === null, 'no control URL gives no ContentDirectory');
});

// ---------------------------------------------------------------- names and library
test('naming.parse and library.build: odd file names and paths', function () {
  var parts = ['Seriale', 'Anime', 'Filme', 'Season 1', 'S02', 'Sezonul 3', '', '..', '[Group]', '日本', 'Șoimii', 'x'.repeat(300)];
  var names = ['Show.S01E02.mkv', 'Show - 003 [1080p].mkv', 'Film (2001).mp4', '.mkv', 'S01E01.mkv', 'E07.mkv', '01.mkv', 'Show.S01E01E02E03.mkv', 'Show.2x05.avi',
    'Movie.2001.2002.1080p.mkv', 'a.b.c.d.e.f.mkv', 'S99E999.mkv', 'S01E00.mkv', '   .mkv', 'film.MKV', '-.mkv', 'Ep 1 - Ep 2.mkv'];
  var files = [];
  for (var i = 0; i < ROUNDS; i++) {
    var p = []; for (var j = 0; j < int(4); j++) p.push(pick(parts));
    p.push(i % 5 ? pick(names) : text(1 + int(60), 'aZ09 .-_[]()ș') + '.mkv');
    var full = p.filter(Boolean).join('/');
    var r = clean(function () { return N.parse(full); }, 'parse "' + full + '"');
    if (!(r instanceof Error)) assert.strictEqual(typeof r.title, 'string', full);
    files.push({ itemId: 'f1_' + i, path: full, size: int(1e9), mtime: pick([Date.now(), null, '2026-01-01T00:00:00Z', 'garbage']), subs: [] });
  }
  files.push({ itemId: 'f1_0', path: 'dup.mkv', size: 1, subs: [] });   // the same id twice
  var lib = clean(function () { return L.build(files, { f1_3: { kind: 'anime', title: '', season: -1, episodes: [0] }, f1_9: { kind: 'zzz' } }); }, 'library.build');
  assert.ok(lib && lib.titles, 'library built');
  Object.keys(lib.byItem).forEach(function (id) {
    var nx = L.nextEpisode(lib, id); assert.ok(!nx || nx.itemId !== id, 'next episode is another file');
    clean(function () { return L.episodeLabel(lib.byItem[id]); }, 'episodeLabel');
  });
  Object.keys(lib.titles).forEach(function (k) { var ss = L.seasons(lib.titles[k]); assert.ok(ss.length >= 1); });
});

test('library.nextEpisode: following "next" from any episode ends', function () {
  var files = [];
  for (var i = 0; i < 200; i++) files.push({ itemId: 'f1_' + i, path: 'Seriale/Show ' + (i % 3) + '/Season ' + (1 + (i % 4)) + '/Show.S0' + (1 + (i % 4)) + 'E' + (10 + (i % 7)) + '.mkv', size: i, subs: [] });
  var lib = L.build(files, {});
  Object.keys(lib.byItem).forEach(function (id) {
    var seen = {}, cur = id, n = 0;
    while (cur && n < 500) { assert.ok(!seen[cur], 'no loop from ' + id); seen[cur] = 1; var nx = L.nextEpisode(lib, cur); cur = nx && nx.itemId; n++; }
    seen = {}; cur = id; n = 0;   // and "previous" only ever moves back
    while (cur && n < 500) { assert.ok(!seen[cur], 'no loop back from ' + id); seen[cur] = 1; var pv = L.previousEpisode(lib, cur); if (pv) assert.ok(pv.sortKey < lib.byItem[cur].sortKey); cur = pv && pv.itemId; n++; }
  });
});

// ---------------------------------------------------------------- store on a share that fails at random
function chaos(view, p) {
  var c = {}; ['list', 'read', 'writeNew', 'remove', 'mkdirp'].forEach(function (m) {
    c[m] = function () { var args = arguments; if (R() < p) return Promise.reject(new Error('router did not answer')); return view[m].apply(view, args); };
  });
  return c;
}
test('store: random failures and cut writes never return a broken or older record', async function () {
  var share = new MemShare(), clock = 1795400000000;
  var a = new core.store.Store(chaos(share.view('tv'), 0.25), 'HouseholdPlayer', new core.store.Hlc('tv', function () { return clock; }));
  var b = new core.store.Store(chaos(share.view('ipad'), 0.25), 'HouseholdPlayer', new core.store.Hlc('ipad', function () { return clock - 5000; }));
  var last = null;
  for (var i = 0; i < ROUNDS; i++) {
    clock += 1 + int(3000);
    var who = int(2) ? a : b, v = share.view('x');
    if (int(10) === 0) { /* a write cut short: half a file is left */ var hl = who.hlc.tick(); await v.writeNew('HouseholdPlayer/v1/c/k~' + hl + '.json', core.store.encode({ key: 'k', hlc: hl, n: -1 }).slice(0, 20)).catch(function () {}); }
    var r = await who.put('c', 'k', { n: i }).catch(function () { return null; });
    if (r && r.written) last = r.record;
    var got = await (int(2) ? a : b).get('c', 'k').catch(function () { return undefined; });
    if (got === undefined || !last) continue;
    assert.ok(got && got.n >= 0, 'never a damaged record');
    assert.ok(core.store.compareHlc(got.hlc, last.hlc) >= 0, 'never older than the last write that succeeded');
  }
});

test('store.decode and parseHlc: garbage is refused', function () {
  for (var i = 0; i < ROUNDS; i++) {
    var s = i % 2 ? text(int(300)) : JSON.stringify({ key: 'k', hlc: text(20, '0123456789-ab'), crc: text(16, '0123456789abcdef') });
    assert.strictEqual(clean(function () { return core.store.decode(s); }, 'decode'), null);
    clean(function () { return core.store.parseHlc(s); }, 'parseHlc');
  }
  [null, undefined, '', '{}', '[]', 'null', '{"crc":5}', '{"crc":"x"}'].forEach(function (s) { assert.strictEqual(core.store.decode(s), null, String(s)); });
});

test('store.compact keeps the newest versions and only touches the collection', async function () {
  var share = new MemShare(), v = share.view('tv'), clock = 1795400000000;
  share.files.set('Seriale/Film.mkv', 'video bytes');
  var st = new core.store.Store(v, 'HouseholdPlayer', new core.store.Hlc('tv', function () { return clock; }));
  for (var i = 0; i < 30; i++) { clock += 1000; await st.put('progress/abcd1234', 'item' + (i % 3), { n: i }); }
  var removed = await st.compact('progress/abcd1234');
  assert.strictEqual(removed, 30 - 3 * core.store.KEEP);
  for (var k = 0; k < 3; k++) assert.strictEqual((await st.get('progress/abcd1234', 'item' + k)).n, 27 + k);
  assert.strictEqual(share.files.get('Seriale/Film.mkv'), 'video bytes');
});

// ---------------------------------------------------------------- progress sessions on a share that fails at random
test('progress: any sequence of player events on a flaky share ends with the last position saved', async function () {
  for (var round = 0; round < 25; round++) {
    var share = new MemShare(), clock = 1795400000000 + round * 1e7, view = share.view('tv'), fail = 0.3;
    var flaky = {}; ['list', 'read', 'writeNew', 'remove', 'mkdirp'].forEach(function (m) { flaky[m] = function () { var a = arguments; return R() < fail ? Promise.reject(new Error('timeout')) : view[m].apply(view, a); }; });
    var store = new core.store.Store(flaky, 'HouseholdPlayer', new core.store.Hlc('tv', function () { return clock; }));
    var s = new core.progress.ProgressSession({ store: store, now: function () { return clock; } }, 'abcd1234', 'f1_x', 1800000), pos = 0;
    await s.start().catch(function () {});
    for (var i = 0; i < 40; i++) {
      clock += int(15000); pos = Math.max(0, Math.min(1800000, pos + int(60000) - 15000));
      var ev = pick(['tick', 'tick', 'tick', 'pause', 'seeked', 'background']);
      await s[ev](pos).catch(function () {});
      assert.ok(s.pending.length <= 1, 'one pending save at most');
    }
    await s.stop(pos).catch(function () {});
    fail = 0;
    for (var k = 0; k < 3 && s.pending.length; k++) await s.flush().catch(function () {});
    var rec = await store.get('progress/abcd1234', 'f1_x');
    assert.ok(rec, 'a record exists');
    assert.strictEqual(rec.positionMs, Math.round(pos), 'round ' + round + ': the last position is on the share');
    assert.strictEqual(s.pending.length, 0);
  }
});

// ---------------------------------------------------------------- skips with odd chapters
test('skips: odd chapter lists and durations', function () {
  var K = core.skips;
  for (var i = 0; i < ROUNDS; i++) {
    var ch = []; for (var j = 0; j < int(8); j++) ch.push({ start: pick([int(3e6), -5, NaN, null, 0, 1e15]), end: pick([null, int(3e6), -1]), name: pick(['Opening', 'OP', 'Intro', 'Ending', 'ED', 'Preview', 'Chapter 1', '', null, 'Generic']) });
    var dur = pick([0, null, NaN, 1440000, 2700000, -1, 1e12]);
    var segs = []; for (var q = 0; q < int(5); q++) segs.push([pick(['intro', 'recap', 'credits', 'x', null]), pick([int(3e6), -5, NaN, null, 0]), pick([null, int(3e6), -1, 1e15]), pick([null, 'from-start']), pick(['t', 'i', null])]);
    ch.forEach(function (c) { if (Math.random() < 0.3) c.name = pick(['Recap', 'Previously', 'Rezumat', 'Résumé de l\'épisode']); });
    var res = clean(function () { return K.resolve({ parsed: {} }, { chapters: ch, aniskip: pick([null, [['recap', int(3e5), int(6e5), 0]]]), segs: pick([null, segs]), marks: null, durationMs: dur }); }, 'resolve #' + i);
    if (res instanceof Error || !res) continue;
    if (res.intro) assert.ok(res.intro.end > res.intro.start, 'intro ends after it starts');
    if (res.recap) assert.ok(res.recap.end - res.recap.start >= 5000, 'recap at least 5 s');
    if (res.recap && res.intro) assert.ok(res.recap.end <= res.intro.start || res.recap.start >= res.intro.end, 'recap and intro do not overlap: ' + JSON.stringify(res));
    clean(function () { return K.inRecap(res, int(3e6)); }, 'inRecap');
    clean(function () { return K.inIntro(res, int(3e6)); }, 'inIntro');
    var at = clean(function () { return K.upNextAt(res, dur); }, 'upNextAt');
    assert.ok(at === null || isFinite(at), 'up-next time is a number or none: ' + at);
  }
});

test('store.getAll: records already known are not read again, and reads run a few at a time', async function () {
  var share = new MemShare(), v = share.view('tv'), clock = 1795400000000, reads = 0, inFlight = 0, most = 0;
  var counted = { list: v.list, writeNew: v.writeNew, remove: v.remove, mkdirp: v.mkdirp,
    read: function (p) { reads++; inFlight++; most = Math.max(most, inFlight); return new Promise(function (r) { setTimeout(r, 2); }).then(function () { return v.read(p); }).then(function (t) { inFlight--; return t; }, function (e) { inFlight--; throw e; }); } };
  var st = new core.store.Store(counted, 'HouseholdPlayer', new core.store.Hlc('tv', function () { return clock; }));
  for (var i = 0; i < 40; i++) { clock += 10; await st.put('progress/abcd1234', 'item' + i, { n: i }); }
  reads = 0; var all = await st.getAll('progress/abcd1234');
  assert.strictEqual(Object.keys(all).length, 40); assert.strictEqual(reads, 40); assert.ok(most <= 6, 'at most 6 reads at once, saw ' + most);
  clock += 10; await st.put('progress/abcd1234', 'item7', { n: 700 });
  reads = 0; var again = await st.getAll('progress/abcd1234', { known: all });
  assert.strictEqual(reads, 1, 'only the changed record is read'); assert.strictEqual(again.item7.n, 700); assert.strictEqual(again.item8.n, 8);
});

test('store.compact waits while the device is busy', async function () {
  var share = new MemShare(), v = share.view('tv'), clock = 1795400000000, busy = true;
  var st = new core.store.Store(v, 'HouseholdPlayer', new core.store.Hlc('tv', function () { return clock; }));
  for (var i = 0; i < 10; i++) { clock += 10; await st.put('progress/abcd1234', 'k', { n: i }); }
  var done = false, p = st.compact('progress/abcd1234', 4, { busy: function () { return busy; }, waitMs: 20 }).then(function (n) { done = n; });
  await new Promise(function (r) { setTimeout(r, 120); });
  assert.strictEqual(done, false, 'nothing removed while busy'); assert.strictEqual(share.files.size, 10);
  busy = false; await p; assert.strictEqual(done, 6); assert.strictEqual((await st.get('progress/abcd1234', 'k')).n, 9);
});

test('progress: a viewing made while the share did not answer is saved when it is back (same device), but never over another device', async function () {
  var share = new MemShare(), clock = 1795400000000, tvView = share.view('tv'), padView = share.view('ipad');
  var tvStore = new core.store.Store(tvView, 'HouseholdPlayer', new core.store.Hlc('tv', function () { return clock; }));
  var padStore = new core.store.Store(padView, 'HouseholdPlayer', new core.store.Hlc('ipad', function () { return clock; }));
  function session(store) { return new core.progress.ProgressSession({ store: store, now: function () { return clock; } }, 'abcd1234', 'f1_ep', 1500000); }
  // yesterday on the TV: stopped at 1 min
  var a = session(tvStore); await a.start(); clock += 60000; await a.stop(60000);
  // today the stick does not answer when the TV starts, the viewer watches to 20 min, then the stick is back
  clock += 3600000; tvView.online = false;
  var b = session(tvStore); await b.start().catch(function () {});
  for (var t = 0; t < 10; t++) { clock += 120000; await b.tick(60000 + t * 120000).catch(function () {}); }
  await b.stop(1200000).catch(function () {});
  clock += 60000; tvView.online = true; await b.flush();
  assert.strictEqual((await tvStore.get('progress/abcd1234', 'f1_ep')).positionMs, 1200000, 'the offline viewing is kept');
  // the same, but the iPad watched further meanwhile: the TV's queued save must not overwrite it
  clock += 3600000; tvView.online = false;
  var c = session(tvStore); await c.start().catch(function () {});
  clock += 60000; var d = session(padStore); await d.start(); await d.stop(1400000);
  clock += 120000; await c.stop(300000).catch(function () {});
  clock += 60000; tvView.online = true; await c.flush();
  assert.strictEqual((await tvStore.get('progress/abcd1234', 'f1_ep')).positionMs, 1400000, "the iPad's newer position stays");
  assert.ok(c.superseded, 'the TV session knows it was overtaken');
});
