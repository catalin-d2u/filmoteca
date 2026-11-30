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
  assert.deepStrictEqual(K.fromChapters(ch, 1420000), { intro: [95000, 185000], recap: null, credits: 1290000 });
  assert.deepStrictEqual(K.fromChapters([{ start: 0, name: 'Chapter 1' }, { start: 600000, name: 'Chapter 2' }], 1420000), { intro: null, recap: null, credits: null });
  assert.deepStrictEqual(K.fromChapters([{ start: 0, name: 'Intro' }, { start: 30000, name: 'Episode' }, { start: 2500000, name: 'Credits' }], 2600000).intro, [0, 30000]);
  assert.deepStrictEqual(K.fromChapters([{ start: 10000, name: 'OP' }, { start: 100000, name: 'A' }, { start: 1300000, name: 'Next Episode Preview' }], 1400000), { intro: [10000, 100000], recap: null, credits: 1300000 });
  assert.strictEqual(K.fromChapters([{ start: 0, name: 'Opening' }, { start: 900000, name: 'Rest' }], 1400000).intro, null, 'a 15-minute "opening" is not an intro');
});

test('AniSkip: parse, pick the submission made for this cut, episode numbers per MAL entry', function () {
  var list = K.parseAniskip({ found: true, results: [
    { interval: { startTime: 88.5, endTime: 178.5 }, skipType: 'op', episodeLength: 1420.1 },
    { interval: { startTime: 60, endTime: 150 }, skipType: 'op', episodeLength: 1600 },
    { interval: { startTime: 1290.2, endTime: 1380 }, skipType: 'mixed-ed', episodeLength: 1421 },
    { interval: { startTime: 3, endTime: 1 }, skipType: 'op', episodeLength: 1420 }, { interval: { startTime: 1, endTime: 9 }, skipType: 'recap', episodeLength: 1420 },
    { interval: { startTime: 1, endTime: 9 }, skipType: 'mixed-recap', episodeLength: 1420 }, { interval: { startTime: 1, endTime: 9 }, skipType: 'filler' }] });
  assert.deepStrictEqual(list, [['op', 88500, 178500, 1420100], ['op', 60000, 150000, 1600000], ['ed', 1290200, 1380000, 1421000], ['recap', 1000, 9000, 1420000], ['recap', 1000, 9000, 1420000]]);
  assert.deepStrictEqual(K.fromAniskip(list, 1419000), { intro: [88500, 178500], recap: [1000, 9000], credits: 1290200 });
  assert.deepStrictEqual(K.fromAniskip(list, 1610000).intro, [60000, 150000]);
  assert.deepStrictEqual(K.fromAniskip(list, 2700000), { intro: null, recap: null, credits: null }, 'no submission for a much longer cut');
  assert.strictEqual(K.fromAniskip([['recap', 0, 2000, 0]], 1420000).recap, null, 'a 2-second "recap" is not one');
  assert.ok(/types=recap/.test(K.aniskipUrl(6702, 12)), 'recaps are asked for');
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
  var before = { titleKey: 'anime:fairy tail', malId: 6702, eps: { 1: { r: list.slice(0, 3), at: 1000 }, 3: { r: list.slice(0, 1), at: 1000 } } };   // saved before recaps were asked
  assert.deepStrictEqual(K.aniskipTodo(before, 6702, [1, 2, 3], 2000), [1, 2, 3], 'episodes saved before recaps were asked are asked again');
  var after = K.mergeAniskip(before, 'anime:fairy tail', 6702, { 1: list }, 3000);
  assert.deepStrictEqual(after.eps[3], { r: list.slice(0, 1), at: 1000 }, 'one not asked yet keeps its intro meanwhile');
  assert.deepStrictEqual(K.aniskipTodo(after, 6702, [1, 3], 4000), [3], 'only the old one is still to ask');
  // the phone (or an older TV) writes the record without versions: joining keeps what this TV knows
  var phone = { titleKey: 'anime:fairy tail', malId: 6702, eps: { 1: { r: list.slice(0, 3), at: 3500 }, 4: { r: [], at: 3600 } } };
  var joined = K.joinRecords(after, phone, 'malId');
  assert.deepStrictEqual(Object.keys(joined.eps).sort(), ['1', '3', '4']);
  assert.strictEqual(joined.eps[1].v, 2, 'a newer answer from a version that does not ask for recaps does not undo this one');
  assert.strictEqual(K.joinRecords(after, { malId: 1, eps: {} }, 'malId').malId, 1, 'another id on the stick wins');
  assert.strictEqual(K.joinRecords(null, phone, 'malId'), phone); assert.strictEqual(K.joinRecords(after, null, 'malId'), after);
  assert.ok(/^s[0-9a-f]{24}$/.test(K.skipsKey('anime:fairy tail')));
});

test('marks: this episode first, then chapters, AniSkip, then the season mark', function () {
  var e1 = { itemId: 'f1_a', titleKey: 'show:x', parsed: { season: 2, episodes: [1] } }, e2 = { itemId: 'f1_b', titleKey: 'show:x', parsed: { season: 2, episodes: [2] } };
  var rec = K.applyMark(null, e1, 'intro', [61000.4, 151000], 1400000);
  rec = K.applyMark(rec, e1, 'credits', 1330000, 1400000);
  assert.strictEqual(rec.season, 2); assert.deepStrictEqual(rec.intro, [61000, 151000]); assert.strictEqual(rec.creditsLeft, 70000);
  assert.deepStrictEqual(K.resolve(e1, { marks: rec, durationMs: 1400000 }), { intro: { start: 61000, end: 151000, source: 'mark' }, recap: null, credits: { start: 1330000, source: 'mark' } });
  // another episode of the season: the season mark, credits counted back from its own end
  assert.deepStrictEqual(K.resolve(e2, { marks: rec, durationMs: 1300000 }), { intro: { start: 61000, end: 151000, source: 'season' }, recap: null, credits: { start: 1230000, source: 'season' } });
  // chapters and AniSkip beat the season mark, but not a mark made on the file itself
  var ch = [{ start: 5000, name: 'Opening' }, { start: 95000, name: 'Main' }];
  assert.strictEqual(K.resolve(e2, { marks: rec, chapters: ch, durationMs: 1300000 }).intro.source, 'chapters');
  assert.strictEqual(K.resolve(e2, { marks: rec, aniskip: [['op', 1000, 91000, 0]], durationMs: 1300000 }).intro.source, 'aniskip');
  assert.strictEqual(K.resolve(e1, { marks: rec, chapters: ch, durationMs: 1400000 }).intro.source, 'mark');
  rec = K.applyMark(rec, e1, 'clear');
  assert.deepStrictEqual(rec.items, {}); assert.strictEqual(rec.intro, null); assert.strictEqual(rec.creditsLeft, null);
  assert.deepStrictEqual(K.resolve(e2, { marks: rec, durationMs: 1300000 }), { intro: null, recap: null, credits: null });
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

test('recap: chapters named Recap / Previously / Rezumat, in the first third, 5 s to 6 min', function () {
  var ch = [{ start: 0, name: 'Previously on' }, { start: 45000, name: 'Opening' }, { start: 135000, name: 'Part A' }, { start: 1300000, name: 'Credits' }];
  assert.deepStrictEqual(K.fromChapters(ch, 1400000), { intro: [45000, 135000], recap: [0, 45000], credits: 1300000 });
  ['Recap', 'Rezumat', 'Anterior în serial', 'Récapitulatif', "Résumé de l'épisode", 'Was bisher geschah', 'Story so far', 'Recapitulation', 'Last time on Show'].forEach(function (n) {
    assert.deepStrictEqual(K.fromChapters([{ start: 0, name: n }, { start: 30000, name: 'Episode' }], 1400000).recap, [0, 30000], n);
  });
  ['Prologue', 'Chapter 1', 'Opening', 'Capitolul 1', 'Escape', 'The Last Time', 'Resume', 'Anterior'].forEach(function (n) {
    assert.strictEqual(K.fromChapters([{ start: 0, name: n }, { start: 30000, name: 'Episode' }], 1400000).recap, null, n);
  });
  assert.strictEqual(K.fromChapters([{ start: 0, name: 'Recap' }, { start: 3000, name: 'A' }], 1400000).recap, null, 'too short');
  assert.strictEqual(K.fromChapters([{ start: 0, name: 'Recap' }, { start: 600000, name: 'A' }], 1400000).recap, null, 'too long');
  assert.strictEqual(K.fromChapters([{ start: 900000, name: 'Recap' }, { start: 960000, name: 'A' }], 1400000).recap, null, 'late in the episode');
});

test('TheIntroDB and IntroDB: parse, check, and the order of sources', function () {
  var urls = K.segUrls('tt0903747', 2, 3);
  assert.strictEqual(urls[0], 'https://api.theintrodb.org/v4/media?imdb_id=tt0903747&season=2&episode=3');
  assert.strictEqual(urls[1], 'https://api.introdb.app/segments?imdb_id=tt0903747&season=2&episode=3');
  // answers as they come (Game of Thrones S02E01 on both, 2026-11-30), plus a recap
  var a = K.parseTheIntroDb({ tvdb_id: 121361, type: 'tv', season: 2, episode: 1, intro: [{ start_ms: null, end_ms: 114087 }], credits: [{ start_ms: 3081451, end_ms: null }],
    recap: [{ start_ms: 0, end_ms: 62000 }, { start_ms: 5, end_ms: 2 }] });
  assert.deepStrictEqual(a, [['intro', 0, 114087, 'from-start'], ['recap', 0, 62000], ['credits', 3081451, null]]);
  var b = K.parseIntroDb({ imdb_id: 'tt0944947', media_type: 'tv', intro: { start_sec: 6, end_sec: 109, start_ms: 6000, end_ms: 109000, confidence: 1 }, recap: null,
    outro: { start_ms: 3080000, end_ms: 3164000 }, post_credits: null, no_recap: false });
  assert.deepStrictEqual(b, [['intro', 6000, 109000], ['credits', 3080000, 3164000]]);
  assert.deepStrictEqual(K.parseIntroDb({ recap: { start_sec: 0, end_sec: 40 } }), [['recap', 0, 40000]], 'seconds when ms are missing');
  [null, 'x', [], { intro: 'x' }, { intro: [null, { start_ms: 'a' }] }].forEach(function (o) { assert.deepStrictEqual(K.parseTheIntroDb(o), []); assert.deepStrictEqual(K.parseIntroDb(o), []); });
  var ep = { t: { r: a, at: 1 }, i: { r: b, at: 1 } }, both = K.segsList(ep);
  assert.deepStrictEqual(both[0], ['intro', 0, 114087, 'from-start', 't']);
  // IntroDB's intro has a real start: it beats TheIntroDB's "from the beginning"; IntroDB's credits end at this file's end
  assert.deepStrictEqual(K.fromSegDb(both, 3165000), { intro: [6000, 109000], recap: [0, 62000], credits: 3080000 });
  // credits start the countdown, so only for the same cut
  assert.strictEqual(K.fromSegDb(both, 3230000).credits, null, 'IntroDB credits end 66 s before this file ends: another cut');
  assert.strictEqual(K.fromSegDb([['credits', 3081451, null, null, 't']], 3200000).credits, null, 'no end and nobody to agree');
  assert.strictEqual(K.fromSegDb([['credits', 3081451, null, null, 't'], ['credits', 3084000, null, null, 'i']], 3200000).credits, 3084000, 'both agree: the later time');
  assert.strictEqual(K.fromSegDb([['credits', 3081451, null, null, 't'], ['credits', 3070000, null, null, 'i']], 3200000).credits, null, 'they disagree');
  assert.strictEqual(K.fromSegDb([['credits', 3150000, 3200000, null, 't'], ['credits', 3160000, 3190000, null, 'i']], 3200000).credits, 3160000, 'the latest wins');
  assert.strictEqual(K.fromSegDb([['credits', 1500000, 3200000, null, 't']], 3200000).credits, null, 'not in the last quarter');
  assert.strictEqual(K.fromSegDb([['credits', 2500000, 3200000, null, 't']], 3200000).credits, null, 'more than 10 minutes of credits');
  assert.strictEqual(K.fromSegDb([['credits', 3081451, 3200000]], 0).credits, null, 'no credits without a length');
  assert.strictEqual(K.fromSegDb([['intro', 3300000, 3390000]], 3200000).intro, null, 'past the end of this file');
  // chapters and AniSkip win over the databases; the databases win over the season mark
  var e = { itemId: 'f1_a', titleKey: 'show:x', parsed: { season: 2, episodes: [1] } }, dur = 3165000;
  var r = K.resolve(e, { segs: K.segsList({ t: { r: a, at: 1 } }), durationMs: dur });
  assert.deepStrictEqual(r, { intro: { start: 62000, end: 114087, source: 'db' }, recap: { start: 0, end: 62000, source: 'db' }, credits: null },
    '"Previously on" then the titles timed as one intro from the beginning: recap first, then the intro');
  r = K.resolve(e, { segs: [['recap', 0, 50000], ['intro', 40000, 120000]], durationMs: dur });
  assert.deepStrictEqual(r.recap, { start: 0, end: 40000, source: 'db' }, 'a recap running into the intro ends where the intro starts');
  r = K.resolve(e, { segs: [['recap', 30000, 50000], ['intro', 20000, 120000]], durationMs: dur });
  assert.strictEqual(r.recap, null, 'a recap inside the intro is not one');
  r = K.resolve(e, { segs: K.segsList({ t: { r: [['recap', 0, 62000]], at: 1 }, i: { r: [['intro', 6000, 109000]], at: 1 } }), durationMs: dur });
  assert.deepStrictEqual([r.recap, r.intro.start], [null, 6000], 'the intro would cut away most of the recap: they disagree, the intro is kept');
  r = K.resolve(e, { segs: [['recap', 0, 20000], ['intro', 60000, 120000]], durationMs: dur });
  assert.deepStrictEqual([r.recap.end, r.intro.start], [20000, 60000], 'apart: both as they are');
  r = K.resolve(e, { chapters: [{ start: 0, name: 'Recap' }, { start: 20000, name: 'Opening' }, { start: 100000, name: 'A' }], segs: [['recap', 0, 50000], ['intro', 40000, 120000]], durationMs: dur });
  assert.deepStrictEqual([r.recap, r.intro.source], [{ start: 0, end: 20000, source: 'chapters' }, 'chapters']);
  var marks = K.applyMark(null, { itemId: 'f1_b', titleKey: 'show:x', parsed: { season: 2, episodes: [2] } }, 'intro', [1000, 60000], dur);
  assert.strictEqual(K.resolve(e, { marks: marks, segs: b, durationMs: dur }).intro.source, 'db');
});

test('series lookups: which episodes, what is asked again', function () {
  assert.strictEqual(K.segEpisode({ parsed: { season: 2, episodes: [5, 6] } }), 's2e5');
  assert.strictEqual(K.segEpisode({ parsed: { episodes: [3] } }), 's1e3');
  assert.strictEqual(K.segEpisode({ parsed: { season: 0, episodes: [1] } }), null, 'specials are numbered differently everywhere');
  assert.strictEqual(K.segEpisode({ parsed: { absolute: 120, episodes: [120] } }), null, 'anime by absolute number');
  assert.strictEqual(K.segEpisode({ parsed: {} }), null); assert.strictEqual(K.segEpisode(null), null);
  assert.ok(K.imdbOk('tt0944947')); assert.ok(!K.imdbOk('0944947')); assert.ok(!K.imdbOk('tt1 OR 1'));
  var rec = K.mergeSegs(null, 'show:x', 'tt0944947', { s1e1: { t: [['intro', 0, 60000]], i: [] }, s1e2: { t: [] } }, 1000);
  assert.deepStrictEqual(K.segsTodo(rec, 'tt0944947', ['s1e1', 's1e2', 's1e3', 's1e3', null], 2000), [{ key: 's1e2', ask: 'i' }, { key: 's1e3', ask: 'ti' }],
    'IntroDB did not answer for s1e2: only it is asked again');
  assert.deepStrictEqual(K.segsTodo(rec, 'tt0944947', ['s1e1'], 1000 + 15 * 86400000), [{ key: 's1e1', ask: 'i' }], 'an empty answer is asked again after two weeks');
  assert.deepStrictEqual(K.segsTodo(rec, 'tt0000001', ['s1e1'], 2000), [{ key: 's1e1', ask: 'ti' }], 'another IMDb id starts over');
  rec = K.mergeSegs(rec, 'show:x', 'tt0944947', { s1e2: { i: [['recap', 0, 30000]] } }, 3000);
  assert.deepStrictEqual(rec.eps.s1e2.t, { r: [], at: 1000 }, 'the side already known is kept');
  assert.deepStrictEqual(K.segsList(rec.eps.s1e2), [['recap', 0, 30000, null, 'i']]);
  assert.strictEqual(rec.eps.s1e2.v, 1);
  assert.ok(/^g[0-9a-f]{24}$/.test(K.segsKey('show:x')));
});

test('recap button window', function () {
  var r = { recap: { start: 0, end: 40000 }, intro: { start: 40000, end: 100000 } };
  assert.strictEqual(K.inRecap(r, 0), true); assert.strictEqual(K.inRecap(r, 39500), false); assert.strictEqual(K.inIntro(r, 39500), false); assert.strictEqual(K.inIntro(r, 40000), true);
  assert.strictEqual(K.inRecap({ recap: null }, 0), false); assert.strictEqual(K.inRecap(null, 0), false);
});
