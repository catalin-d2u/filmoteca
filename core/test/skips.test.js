/* Intro / end-credits times (skip intro and the next-episode countdown), shared by the TV app and the iOS app. */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), K = core.skips;

// minimal EBML writer for chapter fixtures
function vint(n) { if (n < 0x7f) return [0x80 | n]; if (n < 0x3fff) return [0x40 | (n >> 8), n & 0xff]; return [0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff]; }
function idBytes(id) { var o = []; while (id > 0) { o.unshift(id & 0xff); id = Math.floor(id / 256); } return o; }
function el(id, body) { return idBytes(id).concat(vint(body.length), body); }
function u(n, len) { var o = []; for (var i = 0; i < len; i++) { o.unshift(n % 256); n = Math.floor(n / 256); } return o; }
function s(t) { return Array.from(Buffer.from(t, 'utf8')); }
function atom(startMs, name, endMs) {
  return el(0xb6, el(0x91, u(startMs * 1e6, 8)).concat(endMs ? el(0x92, u(endMs * 1e6, 8)) : [], el(0x80, el(0x85, s(name)))));
}
var CHAPTERS = el(0x1043a770, el(0x45b9, atom(0, 'Prologue').concat(atom(95000, 'Opening'), atom(185000, 'Part A'), atom(1290000, 'Ending'), atom(1380000, 'Preview')))
  .concat(el(0x45b9, atom(0, 'Other edition'))));

test('MKV chapters: read inline, or from the offset SeekHead gives', function () {
  var header = el(0x1a45dfa3, el(0x4282, s('matroska')));
  var seg = el(0x18538067, el(0x1654ae6b, el(0xae, el(0xd7, [1]).concat(el(0x83, [1]), el(0x86, s('V_MPEGH/ISO/HEVC'))))).concat(CHAPTERS));
  var r = core.mkv.probe(new Uint8Array(header.concat(seg)));
  assert.deepStrictEqual(r.chapters.map(function (c) { return c.name + '@' + c.start; }), ['Prologue@0', 'Opening@95000', 'Part A@185000', 'Ending@1290000', 'Preview@1380000']);
  assert.strictEqual(r.tracks.length, 1);
  var only = core.mkv.probe(new Uint8Array(CHAPTERS), { chaptersOnly: true });
  assert.strictEqual(only.chapters.length, 5);
  // chapters stored far away: SeekHead points at them
  var seekHead = el(0x114d9b74, el(0x4dbb, el(0x53ab, [0x10, 0x43, 0xa7, 0x70]).concat(el(0x53ac, u(5000000, 4)))));
  var far = core.mkv.probe(new Uint8Array(header.concat(idBytes(0x18538067), [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], seekHead)));
  assert.strictEqual(far.chapters, null);
  assert.strictEqual(far.chaptersOffset, header.length + 12 + 5000000);
});

test('chapters named Opening / Ending give the intro and the credits', function () {
  var ch = core.mkv.probe(new Uint8Array(CHAPTERS), { chaptersOnly: true }).chapters;
  assert.deepStrictEqual(K.fromChapters(ch, 1420000), { intro: [95000, 185000], credits: 1290000 });
  assert.deepStrictEqual(K.fromChapters([{ start: 0, name: 'Chapter 1' }, { start: 600000, name: 'Chapter 2' }], 1420000), { intro: null, credits: null });
  assert.deepStrictEqual(K.fromChapters([{ start: 0, name: 'Intro' }, { start: 30000, name: 'Episode' }, { start: 2500000, name: 'Credits' }], 2600000).intro, [0, 30000]);
  assert.deepStrictEqual(K.fromChapters([{ start: 10000, name: 'OP' }, { start: 100000, name: 'A' }, { start: 1300000, name: 'Next Episode Preview' }], 1400000), { intro: [10000, 100000], credits: 1300000 });
  assert.strictEqual(K.fromChapters([{ start: 0, name: 'Opening' }, { start: 900000, name: 'Rest' }], 1400000).intro, null, 'a 15-minute "opening" is not an intro');
});

test('AniSkip: parse, pick the submission made for this cut, episode numbers per MAL entry', function () {
  var list = K.parseAniskip({ found: true, results: [
    { interval: { startTime: 88.5, endTime: 178.5 }, skipType: 'op', episodeLength: 1420.1 },
    { interval: { startTime: 60, endTime: 150 }, skipType: 'op', episodeLength: 1600 },
    { interval: { startTime: 1290.2, endTime: 1380 }, skipType: 'mixed-ed', episodeLength: 1421 },
    { interval: { startTime: 3, endTime: 1 }, skipType: 'op', episodeLength: 1420 }, { interval: { startTime: 1, endTime: 9 }, skipType: 'recap', episodeLength: 1420 }] });
  assert.deepStrictEqual(list, [['op', 88500, 178500, 1420100], ['op', 60000, 150000, 1600000], ['ed', 1290200, 1380000, 1421000]]);
  assert.deepStrictEqual(K.fromAniskip(list, 1419000), { intro: [88500, 178500], credits: 1290200 });
  assert.deepStrictEqual(K.fromAniskip(list, 1610000).intro, [60000, 150000]);
  assert.deepStrictEqual(K.fromAniskip(list, 2700000), { intro: null, credits: null }, 'no submission for a much longer cut');
  assert.deepStrictEqual(K.parseAniskip(null), []);
  assert.ok(/skip-times\/6702\/12\?types=op&types=ed/.test(K.aniskipUrl(6702, 12)));
  var meta = { malId: 269, episodeCount: 366, absoluteOrder: ['s1e1', 's1e2', 's2e1', 's2e2'] };
  assert.strictEqual(K.aniskipEpisode(meta, { parsed: { absolute: 12 } }), 12);
  assert.strictEqual(K.aniskipEpisode(meta, { parsed: { season: 2, episodes: [2] } }), 4);
  assert.strictEqual(K.aniskipEpisode(meta, { parsed: { season: 1, episodes: [400] } }), null, 'beyond this MAL entry');
  assert.strictEqual(K.aniskipEpisode({ episodeCount: 12 }, { parsed: { absolute: 1 } }), null, 'no MAL id');
  var rec = K.mergeAniskip(null, 'anime:fairy tail', 6702, { 1: list, 2: [] }, 1000);
  assert.deepStrictEqual(K.aniskipTodo(rec, 6702, [1, 2, 3, 3], 2000), [3]);
  assert.deepStrictEqual(K.aniskipTodo(rec, 6702, [1, 2, 3], 1000 + 15 * 86400000), [2, 3], 'empty answers are asked again after two weeks');
  assert.deepStrictEqual(K.aniskipTodo(rec, 999, [1], 2000), [1], 'another MAL id starts over');
  assert.ok(/^s[0-9a-f]{24}$/.test(K.skipsKey('anime:fairy tail')));
});

test('marks: this episode first, then chapters, AniSkip, then the season mark', function () {
  var e1 = { itemId: 'f1_a', titleKey: 'show:x', parsed: { season: 2, episodes: [1] } }, e2 = { itemId: 'f1_b', titleKey: 'show:x', parsed: { season: 2, episodes: [2] } };
  var rec = K.applyMark(null, e1, 'intro', [61000.4, 151000], 1400000);
  rec = K.applyMark(rec, e1, 'credits', 1330000, 1400000);
  assert.strictEqual(rec.season, 2); assert.deepStrictEqual(rec.intro, [61000, 151000]); assert.strictEqual(rec.creditsLeft, 70000);
  assert.deepStrictEqual(K.resolve(e1, { marks: rec, durationMs: 1400000 }), { intro: { start: 61000, end: 151000, source: 'mark' }, credits: { start: 1330000, source: 'mark' } });
  // another episode of the season: the season mark, credits counted back from its own end
  assert.deepStrictEqual(K.resolve(e2, { marks: rec, durationMs: 1300000 }), { intro: { start: 61000, end: 151000, source: 'season' }, credits: { start: 1230000, source: 'season' } });
  // chapters and AniSkip beat the season mark, but not a mark made on the file itself
  var ch = [{ start: 5000, name: 'Opening' }, { start: 95000, name: 'Main' }];
  assert.strictEqual(K.resolve(e2, { marks: rec, chapters: ch, durationMs: 1300000 }).intro.source, 'chapters');
  assert.strictEqual(K.resolve(e2, { marks: rec, aniskip: [['op', 1000, 91000, 0]], durationMs: 1300000 }).intro.source, 'aniskip');
  assert.strictEqual(K.resolve(e1, { marks: rec, chapters: ch, durationMs: 1400000 }).intro.source, 'mark');
  rec = K.applyMark(rec, e1, 'clear');
  assert.deepStrictEqual(rec.items, {}); assert.strictEqual(rec.intro, null); assert.strictEqual(rec.creditsLeft, null);
  assert.deepStrictEqual(K.resolve(e2, { marks: rec, durationMs: 1300000 }), { intro: null, credits: null });
  assert.ok(/^k[0-9a-f]{24}$/.test(K.marksKey('show:x', 2)));
});

test('skip button window and when the next-episode card shows', function () {
  var r = { intro: { start: 60000, end: 150000 }, credits: { start: 1290000 } };
  assert.strictEqual(K.inIntro(r, 59000), false); assert.strictEqual(K.inIntro(r, 60000), true); assert.strictEqual(K.inIntro(r, 149500), false);
  assert.strictEqual(K.upNextAt(r, 1420000), 1290000);
  assert.strictEqual(K.upNextAt({ intro: null, credits: null }, 1420000), 1400000);
  assert.strictEqual(K.upNextAt({ credits: { start: 100000 } }, 1420000), 1400000, 'credits in the first half are not credits');
  assert.strictEqual(K.upNextAt(null, 0), null);
});

test('mkv: embedded SRT and ASS subtitles are read from any point of the file, skipping video, fonts and index', function () {
  var M = require('../src/mkv'), fs = require('fs'), path = require('path');
  var buf = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'subs.mkv')));   // ffmpeg: H.264 + Forced/en SRT + ro ASS + a 100 KB attachment
  var pr = M.probe(buf.subarray(0, 65536));
  var subs = pr.tracks.filter(function (t) { return t.type === 'subtitle'; });
  assert.deepStrictEqual(subs.map(function (t) { return [t.number, t.subKind, t.lang, t.forced]; }), [[2, 'text', 'eng', true], [3, 'text', 'eng', false], [4, 'styled', 'rum', false]]);
  assert.ok(pr.cuesOffset > 0 && pr.segmentStart > 0 && pr.timestampScale === 1000000);
  function scan(from, chunk) {
    var off = from, ctx = null, out = [];
    for (var n = 0; off < buf.length && n < 2000; n++) {
      var x = M.extractBlocks(buf.subarray(off, Math.min(buf.length, off + chunk)), off, [2, 3, 4], ctx);
      assert.ok(x.next > off, 'progress at ' + off);
      x.blocks.forEach(function (b) { out.push([b.track, b.ts, b.dur, M.subText(Buffer.from(b.data).toString('utf8'), b.track === 4)]); });
      off = x.next; ctx = x.ctx;
    }
    return out;
  }
  var all = scan(pr.segmentStart, 4096);   // small pieces: blocks cut at the edges are read again, big elements skipped
  assert.deepStrictEqual(all, [[3, 1000, 2500, 'Hello <i>world</i>'], [4, 2000, 2000, 'Stilizat\nRând doi'], [2, 5000, 1000, '[SIGN] Forced'],
    [3, 10000, 2000, 'Second line\nwith two rows'], [4, 20000, 2000, 'Mai târziu'], [3, 25250, 1750, 'Third']]);
  assert.deepStrictEqual(scan(pr.segmentStart, 1 << 20), all, 'one big piece gives the same result');
  var pts = M.parseCues(buf.subarray(pr.cuesOffset), pr.segmentStart, pr.timestampScale);
  var at15 = pts.filter(function (p) { return p.ms <= 15000; }).pop();
  assert.deepStrictEqual(scan(at15.pos, 8192).map(function (c) { return c[1]; }), [20000, 25250], 'starting at the cluster for 0:15 finds what follows');
});
