/* "Episoade noi": followed series (at least one season seen), the episodes aired after the last one on the stick, arrivals, TVmaze answers. */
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

function W(daysAgo) { return rec(daysAgo, { watched: true }); }
var SPYLIB = core.library.build([34, 35, 36, 37].map(function (n, i) { return { itemId: 'y' + n, path: 'Anime/SPY x FAMILY/SPY x FAMILY - ' + n + '.mkv', size: 50 + i }; }), {});
function ents(l, ids) { return ids.map(function (id) { return l.byItem[id]; }); }

test('seasonSeen: a season seen (or caught up), never a series tried and left', function () {
  var fr = lib.titles[key('f4')].entries;   // Frieren S02E03 + S02E04 on the stick (the earlier ones deleted)
  assert.ok(N.seasonSeen({ f3: W(20), f4: W(19) }, FRIEREN, fr, NOW), 'caught up with the airing season: E05, E06 are new');
  assert.ok(N.seasonSeen({ f3: W(20), f4: rec(19) }, FRIEREN, fr, NOW), 'the last one (aired lately) still being watched');
  assert.ok(!N.seasonSeen({ f4: rec(19) }, FRIEREN, fr, NOW), 'nothing watched to the end');
  var fr5 = fr.concat([{ itemId: 'f5', parsed: { season: 2, episodes: [5] } }]);
  assert.ok(N.seasonSeen({ f3: W(20), f4: W(19) }, FRIEREN, fr5, NOW), 'the new E05 just put on the stick, not watched yet');
  var NEWSHOW = N.parseAired([ep(1, 1, 20), ep(1, 2, 13), ep(1, 3, 6)]), ns = [1, 2, 3].map(function (n) { return { itemId: 'n' + n, parsed: { season: 1, episodes: [n] } }; });
  assert.ok(!N.seasonSeen({ n1: W(19) }, NEWSHOW, ns, NOW), 'a new series: the first episode tried, two more waiting');
  assert.ok(N.seasonSeen({ n1: W(19), n2: W(12) }, NEWSHOW, ns, NOW), 'two seen of a new series: followed');
  var S4 = N.parseAired([ep(3, 1, 400), ep(4, 1, 10), ep(4, 2, 3)]);
  assert.ok(N.seasonSeen({ m1: W(5) }, S4, [{ itemId: 'm1', parsed: { season: 4, episodes: [1] } }], NOW), 'a later season started (the earlier ones seen, deleted from the stick)');
  var S1 = core.library.build([1, 2].map(function (n) { return { itemId: 'a' + n, path: 'Anime/Frieren/Season 1/Frieren.S01E0' + n + '.mkv', size: n }; }), {});
  var s1 = S1.titles[S1.byItem.a1.titleKey].entries;
  assert.ok(N.seasonSeen({ a1: W(300), a2: W(299) }, FRIEREN, s1, NOW), 'a whole season seen long ago: its next season gives news');
  assert.ok(!N.seasonSeen({ a1: W(300) }, FRIEREN, s1, NOW), 'only the first episode watched');
  assert.ok(!N.seasonSeen({ a1: W(300) }, FRIEREN, s1.slice(0, 1), NOW), 'only the first episode was put on the stick (tried and left)');
  // anime numbered 1–37: 34 = S02E09; S02E10–12 aired a year ago and never came to the stick → behind, not followed
  assert.ok(!N.seasonSeen({ y34: W(3) }, SPY, ents(SPYLIB, ['y34']), NOW));
  assert.ok(N.seasonSeen({ y34: W(9), y35: W(8), y36: W(7), y37: W(6) }, SPY, ents(SPYLIB, ['y34', 'y35', 'y36', 'y37']), NOW), 'season 2 finished: season 3 is news');
  assert.ok(!N.seasonSeen({}, FRIEREN, [], NOW));
  // the finale left during the end credits (no next episode to mark it): still a season seen
  var a2stop = rec(299, { positionMs: 1320000 });
  assert.ok(N.seasonSeen({ a1: W(300), a2: a2stop }, FRIEREN, s1, NOW), 'finale stopped in the credits');
  assert.ok(!N.seasonSeen({ a1: W(300), a2: rec(299, { positionMs: 700000 }) }, FRIEREN, s1, NOW), 'finale stopped in the middle');
  // watched ones deleted as the season airs: only the last watched one and the new one on the stick
  var keep = [{ itemId: 'k4', parsed: { season: 1, episodes: [4] } }, { itemId: 'k5', parsed: { season: 1, episodes: [5] } }];
  var AIR1 = N.parseAired([ep(1, 1, 60), ep(1, 2, 53), ep(1, 3, 46), ep(1, 4, 39), ep(1, 5, 4)]);
  assert.ok(N.seasonSeen({ k4: W(30) }, AIR1, keep, NOW), 'E04 watched, the older ones deleted, E05 new');
  assert.ok(!N.seasonSeen({ n1: W(19) }, NEWSHOW, ns.slice(0, 1).concat(ns.slice(1)), NOW), 'still: E01 alone is a taste');
  // a second profile that tasted a later season while the earlier one sits on the stick unwatched by it
  var AIR2 = N.parseAired([ep(1, 1, 300), ep(1, 2, 293), ep(2, 1, 20), ep(2, 2, 13), ep(2, 3, 6)]);
  var two = [[1, 1], [1, 2], [2, 1], [2, 2], [2, 3]].map(function (x) { return { itemId: 'e' + x[0] + x[1], parsed: { season: x[0], episodes: [x[1]] } }; });
  assert.ok(!N.seasonSeen({ e21: W(19) }, AIR2, two, NOW), 'Ana: one episode of season 2, season 1 left on the stick');
  assert.ok(N.seasonSeen({ e11: W(200), e12: W(199), e21: W(19) }, AIR2, two, NOW), 'Cătălin: season 1 seen');
  assert.ok(N.seasonSeen({ e21: W(19) }, AIR2, two.slice(2), NOW), 'season 1 not on the stick (deleted): one episode of season 2 is enough');
});

test('candidates: played lately, or one season on the stick all watched', function () {
  var c = N.candidates({ b16: W(200), o1: rec(90), f4: rec(2) }, lib, NOW);
  assert.deepStrictEqual(Object.keys(c).sort(), [key('b16'), key('f4')].sort(), 'Breaking Bad finished months ago; Old Show opened only');
  assert.deepStrictEqual(Object.keys(N.candidates({ o1: W(200) }, lib, NOW)), [], 'one first episode tried long ago is not asked about');
});

test('build: per profile, newest first, the followers on each episode', function () {
  var aired = {}; aired[key('f4')] = { eps: FRIEREN }; aired[key('y34')] = { eps: SPY };
  var r = N.build([{ profileId: 'cat', prog: { f3: W(20), f4: W(19), y34: W(3) } }, { profileId: 'ana', prog: { f4: rec(1), m1: rec(1) } }, { profileId: 'kid', prog: {} }], lib, aired, NOW);
  assert.deepStrictEqual(r.byProfile.cat.map(function (x) { return x.title + ' ' + x.label; }), ['Frieren S02E06', 'Frieren S02E05'], 'SPY: behind (old episodes missing)');
  assert.deepStrictEqual(r.byProfile.ana, [], 'Ana only opened an episode');
  assert.deepStrictEqual(r.byProfile.kid, []);
  assert.strictEqual(r.all.length, 2);
  assert.deepStrictEqual(r.all[0].followers, ['cat']);
  assert.strictEqual(r.byProfile.cat[0].id, key('f4') + '|s2e6');
  assert.deepStrictEqual(r.followed, [key('f4')]);
  assert.deepStrictEqual(r.candidates.sort(), [key('f4'), key('y34')].sort(), 'both asked about: the seasons are checked with the dates');
  var both = N.build([{ profileId: 'cat', prog: { f3: W(20), f4: W(19) } }, { profileId: 'ana', prog: { f3: W(10), f4: W(9) } }], lib, aired, NOW);
  assert.deepStrictEqual(both.all.filter(function (x) { return x.label === 'S02E05'; })[0].followers, ['cat', 'ana']);
  var none = N.build([{ profileId: 'cat', prog: { f3: W(20), f4: W(19) } }], lib, {}, NOW);
  assert.deepStrictEqual(none.byProfile.cat, [], 'no air dates yet');
  var spy = {}; spy[SPYLIB.byItem.y34.titleKey] = { eps: SPY };
  var r2 = N.build([{ profileId: 'cat', prog: { y34: W(9), y35: W(8), y36: W(7), y37: W(6) } }], SPYLIB, spy, NOW);
  assert.deepStrictEqual(r2.byProfile.cat.map(function (x) { return x.label; }), ['S03E02', 'S03E01']);
});

test('Lista mea: a series in the list is followed without the stick or a season seen; films are not', function () {
  var aired = {}; aired[N.LIST + 'tmt42'] = { eps: FRIEREN }; aired[N.LIST + 'al7'] = { eps: SPY }; aired[key('f4')] = { eps: FRIEREN };
  var bear = { id: 'tmt42', name: 'Frieren (list)', kind: 'show', poster: 'https://img/p.jpg' }, film = { id: 'tmm1', name: 'Dune', kind: 'movie' }, amovie = { id: 'al9', name: 'X', kind: 'anime', format: 'MOVIE' };
  var r = N.build([{ profileId: 'cat', prog: {}, listed: [bear, film, amovie, null] }, { profileId: 'ana', prog: {}, listed: [bear, { id: 'al7', name: 'SPY x FAMILY', kind: 'anime' }] }], lib, aired, NOW);
  assert.deepStrictEqual(r.byProfile.cat.map(function (x) { return x.label; }), ['S02E06', 'S02E05', 'S02E04', 'S02E03'], 'everything aired in the last 30 days (nothing of it is on the stick)');
  assert.strictEqual(r.byProfile.cat[0].id, 'list:tmt42|s2e6');
  assert.strictEqual(r.byProfile.cat[0].listId, 'tmt42'); assert.strictEqual(r.byProfile.cat[0].poster, 'https://img/p.jpg'); assert.strictEqual(r.byProfile.cat[0].title, 'Frieren (list)');
  assert.deepStrictEqual(r.byProfile.ana.map(function (x) { return x.label; }), ['S03E02', 'S02E06', 'S03E01', 'S02E05', 'S02E04', 'S02E03']);
  assert.deepStrictEqual(r.all.filter(function (x) { return x.id === 'list:tmt42|s2e5'; })[0].followers, ['cat', 'ana']);
  assert.deepStrictEqual(r.candidates.sort(), ['list:al7', 'list:tmt42'], 'films never asked about');
  assert.ok(r.listed['list:tmt42'] === bear);
  // came on the stick from the list lately: followed there (after the last episode on the stick), no season seen yet
  var r2 = N.build([{ profileId: 'cat', prog: {}, arrived: [key('f4'), key('m1'), 'gone'] }], lib, aired, NOW);
  assert.deepStrictEqual(r2.byProfile.cat.map(function (x) { return x.label; }), ['S02E06', 'S02E05']);
  assert.deepStrictEqual(r2.candidates, [key('f4')]);
  assert.deepStrictEqual(N.build([{ profileId: 'cat', prog: {}, listed: [bear] }], lib, {}, NOW).byProfile.cat, [], 'no air dates yet');
  assert.ok(!N.listSeries({ id: 'tmm3', name: 'Your Name.', kind: 'anime', type: 'movie' }), 'an anime film from TMDB');
  // came on the stick from the list: followed there until the profile plays it, then its seasons decide
  var r3 = N.build([{ profileId: 'cat', prog: { f3: rec(1) }, arrived: [{ key: key('f4'), listId: 'tmt42' }] }], lib, aired, NOW);
  assert.deepStrictEqual(r3.byProfile.cat, [], 'opened an episode, no season seen: no news (the user\'s rule)');
  assert.strictEqual(r3.listToStick['list:tmt42'], key('f4'));
  // in the list under another name, on the stick already: the same TVmaze series → followed as the stick's title, once
  var a4 = {}; a4[key('f4')] = { eps: FRIEREN, tvmazeId: 9 }; a4['list:al5'] = { eps: FRIEREN, tvmazeId: 9 };
  var r4 = N.build([{ profileId: 'cat', prog: {}, listed: [{ id: 'al5', name: 'Frieren: Beyond Journey\'s End', kind: 'anime' }] }], lib, a4, NOW);
  assert.deepStrictEqual(r4.byProfile.cat.map(function (x) { return x.key + ' ' + x.label; }), [key('f4') + ' S02E06', key('f4') + ' S02E05'], 'only what is not on the stick, under the stick title');
  assert.strictEqual(r4.listToStick['list:al5'], key('f4'));
  var a5 = {}; a5['list:al5'] = { eps: FRIEREN, tvmazeId: 9 };
  var r5 = N.build([{ profileId: 'cat', prog: {}, listed: [{ id: 'al5', name: 'Frieren: Beyond Journey\'s End', kind: 'anime' }] }], lib, a5, NOW, { tvmaze: { 9: key('f4') } });
  assert.deepStrictEqual(r5.byProfile.cat, [], 'known from the stick title\'s details: its own dates are asked first');
  assert.ok(r5.candidates.indexOf(key('f4')) >= 0 && !r5.listed['list:al5']);
});

test('arrivals and history: an episode put on the stick leaves the new list and is remembered 30 days', function () {
  var aired = {}; aired[key('f4')] = { eps: FRIEREN };
  var before = N.build([{ profileId: 'cat', prog: { f3: W(2), f4: W(1) } }], lib, aired, NOW).byProfile.cat;
  var files2 = FILES.concat([{ itemId: 'f5', path: 'Anime/Frieren/Season 2/Frieren.S02E05.mkv', size: 99 }]), lib2 = core.library.build(files2, {});
  var got = N.arrivals(before, lib2, aired);
  assert.deepStrictEqual(got.map(function (x) { return x.label; }), ['S02E05']);
  var after = N.build([{ profileId: 'cat', prog: { f3: W(2), f4: W(1) } }], lib2, aired, NOW).byProfile.cat;   // E05 not watched yet: still followed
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
