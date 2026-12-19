/* "Episoade noi": followed series, the episodes aired after the last one on the stick, arrivals, TVmaze answers. */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), N = core.neweps, S = core.store;

var DAY = 86400000, NOW = Date.parse('2026-12-19T19:00:00Z');
var FILES = [
  ['Anime/Frieren/Season 2/Frieren.S02E03.mkv', 'f3'], ['Anime/Frieren/Season 2/Frieren.S02E04.mkv', 'f4'],
  ['Anime/SPY x FAMILY/SPY x FAMILY - 34.mkv', 'y34'],
  ['Seriale/Breaking Bad/Breaking.Bad.S05E16.mkv', 'b16'],
  ['Filme/The Matrix (1999).mkv', 'm1'],
  ['Seriale/Old Show/Old.Show.S01E01.mkv', 'o1']
].map(function (f, i) { return { itemId: f[1], path: f[0], size: i + 1 }; });
var lib = core.library.build(FILES, {});
function key(id) { return lib.byItem[id].titleKey; }
function rec(daysAgo, extra) { var r = { hlc: S.formatHlc(NOW - daysAgo * DAY, 0, 'tv1'), positionMs: 1000, durationMs: 1440000 }; for (var k in extra || {}) r[k] = extra[k]; return r; }
function ep(s, n, daysAgo) { return { season: s, number: n, airstamp: new Date(NOW - daysAgo * DAY).toISOString(), name: 'E' + n }; }

var FRIEREN = N.parseAired([ep(1, 1, 800), ep(1, 2, 790), ep(2, 1, 40), ep(2, 2, 33), ep(2, 3, 26), ep(2, 4, 19), ep(2, 5, 12), ep(2, 6, 5), ep(2, 7, -2), { season: 2, number: null, name: 'Special' }]);
var SPY = N.parseAired([].concat(
  Array.apply(null, Array(25)).map(function (_, i) { return ep(1, i + 1, 900 - i * 7); }),
  Array.apply(null, Array(12)).map(function (_, i) { return ep(2, i + 1, 400 - i * 7); }),
  [ep(3, 1, 10), ep(3, 2, 3)]));

test('followed: series played in the last 60 days, films never', function () {
  var prog = { f4: rec(2), m1: rec(1), b16: rec(90), y34: rec(59) };
  var f = N.followed(prog, lib, NOW);
  assert.deepStrictEqual(Object.keys(f).sort(), [key('f4'), key('y34')].sort());
  assert.strictEqual(f[key('f4')], NOW - 2 * DAY);
  assert.deepStrictEqual(N.followed({ gone: rec(1) }, lib, NOW), {}, 'an item no longer on the stick');
});

test('parseAired: regular episodes with their air time, specials left out', function () {
  assert.strictEqual(FRIEREN.length, 9);
  assert.deepStrictEqual(FRIEREN[2], { s: 2, n: 1, at: NOW - 40 * DAY, name: 'E1' });
  assert.strictEqual(N.parseAired([{ season: 1, number: 1, airdate: '2026-12-01' }])[0].at, Date.parse('2026-12-01T12:00:00Z'));
  assert.strictEqual(N.parseAired([{ season: 1, number: 1 }])[0].at, null);
  assert.deepStrictEqual(N.parseAired(null), []);
});

test('newEpisodes: after the last one on the stick, aired in the last 30 days, not the future', function () {
  var t = lib.titles[key('f4')];
  assert.strictEqual(N.stickIndex(FRIEREN, t.entries), 5);
  assert.deepStrictEqual(N.newEpisodes(FRIEREN, t.entries, NOW).map(N.label), ['S02E05', 'S02E06']);
  // absolute numbers (anime): episode 34 = S02E09
  var y = lib.titles[key('y34')];
  assert.strictEqual(N.stickIndex(SPY, y.entries), 33);
  assert.deepStrictEqual(N.newEpisodes(SPY, y.entries, NOW).map(N.label), ['S03E01', 'S03E02'], 'S02E10–12 aired long ago: not new');
  // "Season 2/Frieren - 03.mkv": numbered inside the season folder, so S02E03 (not S01E03)
  assert.strictEqual(N.stickIndex(FRIEREN, [{ parsed: { absolute: 3, season: 2 } }]), N.stickIndex(FRIEREN, [{ parsed: { season: 2, episodes: [3] } }]));
  assert.deepStrictEqual(N.newEpisodes(FRIEREN, [{ parsed: { absolute: 4, season: 2 } }], NOW).map(N.label), ['S02E05', 'S02E06']);
  // a season folder holding absolute numbers past that season still counts them as absolute
  assert.strictEqual(N.stickIndex(SPY, [{ parsed: { absolute: 34, season: 2 } }]), 33);
  assert.deepStrictEqual(N.newEpisodes(FRIEREN, [], NOW), [], 'nothing on the stick can be placed: nothing is called new');
  assert.deepStrictEqual(N.newEpisodes(FRIEREN, lib.titles[key('o1')].entries.map(function (e) { return { parsed: { season: 9, episodes: [40] } }; }), NOW), []);
});

test('build: per profile, newest first, the followers on each episode', function () {
  var aired = {}; aired[key('f4')] = { eps: FRIEREN }; aired[key('y34')] = { eps: SPY };
  var r = N.build([{ profileId: 'cat', prog: { f4: rec(1), y34: rec(3) } }, { profileId: 'ana', prog: { f3: rec(20), m1: rec(1) } }, { profileId: 'kid', prog: {} }], lib, aired, NOW);
  assert.deepStrictEqual(r.byProfile.cat.map(function (x) { return x.title + ' ' + x.label; }), ['SPY x FAMILY S03E02', 'Frieren S02E06', 'SPY x FAMILY S03E01', 'Frieren S02E05']);
  assert.deepStrictEqual(r.byProfile.ana.map(function (x) { return x.label; }), ['S02E06', 'S02E05']);
  assert.deepStrictEqual(r.byProfile.kid, []);
  assert.strictEqual(r.all.length, 4);
  assert.deepStrictEqual(r.all.filter(function (x) { return x.label === 'S02E05'; })[0].followers, ['cat', 'ana']);
  assert.strictEqual(r.byProfile.cat[1].id, key('f4') + '|s2e6');
  var none = N.build([{ profileId: 'cat', prog: { f4: rec(1) } }], lib, {}, NOW);
  assert.deepStrictEqual(none.byProfile.cat, [], 'no air dates yet');
});

test('arrivals and history: an episode put on the stick leaves the new list and is remembered 30 days', function () {
  var aired = {}; aired[key('f4')] = { eps: FRIEREN };
  var before = N.build([{ profileId: 'cat', prog: { f4: rec(1) } }], lib, aired, NOW).byProfile.cat;
  var files2 = FILES.concat([{ itemId: 'f5', path: 'Anime/Frieren/Season 2/Frieren.S02E05.mkv', size: 99 }]), lib2 = core.library.build(files2, {});
  var got = N.arrivals(before, lib2, aired);
  assert.deepStrictEqual(got.map(function (x) { return x.label; }), ['S02E05']);
  var after = N.build([{ profileId: 'cat', prog: { f4: rec(1) } }], lib2, aired, NOW).byProfile.cat;
  assert.deepStrictEqual(after.map(function (x) { return x.label; }), ['S02E06']);
  var h = N.keepHistory([{ id: 'old', arrivedAt: NOW - 31 * DAY }, { id: 'x', arrivedAt: NOW - DAY }], got.map(function (x) { return { id: x.id, arrivedAt: NOW }; }).concat([{ id: 'x', arrivedAt: NOW }]), NOW);
  assert.deepStrictEqual(h.map(function (x) { return x.id; }), [key('f4') + '|s2e5', 'x']);
  assert.deepStrictEqual(N.keepHistory(null, [null, { id: 3 }], NOW), []);
});

test('stale: asked again after 12 h, a failure after an hour', function () {
  assert.ok(N.stale(null, NOW));
  assert.ok(!N.stale({ at: NOW - 3600000 }, NOW));
  assert.ok(N.stale({ at: NOW - 13 * 3600000 }, NOW));
  assert.ok(N.stale({ at: NOW - 2 * 3600000, failed: true }, NOW));
  assert.ok(N.stale({ at: NOW + DAY }, NOW), 'a clock that was wrong');
});

test('fetchAired: by TVmaze id, else by name and year; unknown series; no internet', function () {
  var asked = [];
  function getJson(u) {
    asked.push(u);
    if (/search\/shows/.test(u)) return Promise.resolve(/nothing/.test(u) ? [] : [{ show: { id: 7, premiered: '2019-01-01' } }, { show: { id: 9, premiered: '2023-09-29' } }]);
    if (/shows\/9\/episodes/.test(u)) return Promise.resolve([ep(1, 1, 5)]);
    if (/shows\/5\/episodes/.test(u)) return Promise.resolve(null);
    return Promise.reject(new Error('offline'));
  }
  return N.fetchAired({ title: 'Frieren (2023)' }, getJson).then(function (r) {
    assert.strictEqual(r.tvmazeId, 9); assert.strictEqual(r.eps.length, 1);
    assert.ok(/q=Frieren$/.test(asked[0]), asked[0]);
    return N.fetchAired({ title: 'x', tvmazeId: 5 }, getJson);
  }).then(function (r) {
    assert.deepStrictEqual(r, { tvmazeId: 5, eps: null });
    return N.fetchAired({ title: 'nothing' }, getJson);
  }).then(function (r) {
    assert.deepStrictEqual(r, { tvmazeId: null, eps: null });
    return N.fetchAired({ title: 'y', tvmazeId: 77 }, getJson).then(function () { assert.fail('should reject'); }, function (e) { assert.strictEqual(e.message, 'offline'); });
  });
});
