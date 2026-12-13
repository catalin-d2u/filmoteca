/* "Caută": the titles on the stick and TMDB's answers for the text typed, and the last searches. */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), S = core.search;

var FILES = [
  ['Anime/SPY x FAMILY/SPY x FAMILY - 01.mkv', 'a1'], ['Filme/Bridge of Spies (2015).mkv', 'm1'], ['Seriale/Breaking Bad/Breaking.Bad.S01E01.mkv', 's1'],
  ['Filme/Pădurea spânzuraților (1965).mkv', 'm2'], ['Filme/The Matrix (1999).mkv', 'm3'], ['Seriale/Desperate Housewives/Desperate.Housewives.S01E01.mkv', 's2']
].map(function (f, i) { return { itemId: f[1], path: f[0], size: i + 1 }; });
var lib = core.library.build(FILES, {});
function keyOf(id) { return lib.byItem[id].titleKey; }
var META = {}; META[keyOf('s2')] = { name: 'Neveste disperate', original: 'Desperate Housewives' };
function metaOf(k) { return META[k] || null; }
function names(q) { return S.stick(lib, metaOf, q).map(function (x) { return x.t.title; }); }

test('stick: words from their start, the whole name first, case and accents aside', function () {
  assert.deepStrictEqual(names('spy'), ['SPY x FAMILY']);
  assert.deepStrictEqual(names('spi'), ['Bridge of Spies']);
  assert.deepStrictEqual(names('b'), ['Breaking Bad', 'Bridge of Spies']);
  assert.deepStrictEqual(names('SPY X'), ['SPY x FAMILY']);
  assert.deepStrictEqual(names('padurea'), [lib.titles[keyOf('m2')].title]);
  assert.deepStrictEqual(names('spânz'), [lib.titles[keyOf('m2')].title]);
  assert.deepStrictEqual(names('matrix'), ['The Matrix']);
  assert.deepStrictEqual(names('atrix'), [], 'not from the middle of a word');
});
test('stick: letters without the spaces, names found for the pictures, nothing for nothing', function () {
  assert.deepStrictEqual(names('spyx'), ['SPY x FAMILY']);
  assert.deepStrictEqual(names('neveste'), ['Desperate Housewives']);
  assert.deepStrictEqual(names('   '), []);
  assert.deepStrictEqual(names(''), []);
  assert.deepStrictEqual(names('!!'), []);
  assert.deepStrictEqual(S.stick(null, null, 'x'), []);
});
test('score: exact, start, later word, inside without spaces', function () {
  assert.strictEqual(S.score('Spy', 'spy'), 0);
  assert.strictEqual(S.score('Spy Kids', 'spy'), 1);
  assert.strictEqual(S.score('Bridge of Spies', 'spy'), -1);
  assert.strictEqual(S.score('Bridge of Spies', 'spi'), 2);
  assert.strictEqual(S.score('SPY x FAMILY', 'spyxf'), 3);
  assert.strictEqual(S.score('SPY x FAMILY', 'xfamily'), 3);
  assert.strictEqual(S.score('SPY x FAMILY', 'yxf'), -1);
  assert.strictEqual(S.score('SPY x FAMILY', 'yx'), -1);
});
test('request: /search/multi in English, no adult titles, nothing for blank text', function () {
  var r = S.request('  spy  ');
  assert.strictEqual(r.path, '/search/multi');
  assert.deepStrictEqual(r.query, { query: 'spy', language: 'en-US', include_adult: 'false', page: 1 });
  assert.strictEqual(S.request(' '), null);
  assert.strictEqual(S.request('?!'), null);
  assert.strictEqual(S.request('x'.repeat(200)).query.query.length, S.MAX_QUERY);
});
test('fromTmdb: films and series only, no people, nothing on the stick, no unknown title without a picture', function () {
  var ans = { results: [
    { media_type: 'tv', id: 1, name: 'SPY x FAMILY', first_air_date: '2022-04-09', poster_path: '/a.jpg', genre_ids: [16], origin_country: ['JP'], original_language: 'ja', vote_count: 900 },
    { media_type: 'movie', id: 2, title: 'Spy', release_date: '2015-05-06', poster_path: '/b.jpg', genre_ids: [35], vote_count: 5000 },
    { media_type: 'person', id: 3, name: 'Spy Person', known_for: [] },
    { media_type: 'movie', id: 4, title: 'Spy Something', release_date: '1990-01-01', poster_path: null, vote_count: 2 },
    { media_type: 'movie', id: 5, title: 'Spy Classic', release_date: '1960-01-01', poster_path: null, vote_count: 40 },
    { media_type: 'movie', id: 2, title: 'Spy', release_date: '2015-05-06', poster_path: '/b.jpg', vote_count: 5000 },
    { media_type: 'movie', id: 6, title: 'Adult', adult: true, poster_path: '/c.jpg', vote_count: 100 },
    null
  ] };
  var onStick = function (c) { return c.name === 'SPY x FAMILY'; };
  var out = S.fromTmdb(ans, onStick);
  assert.deepStrictEqual(out.map(function (c) { return c.id; }), ['tmm2', 'tmm5']);
  assert.strictEqual(out[0].kind, 'movie'); assert.strictEqual(out[0].year, 2015);
  assert.deepStrictEqual(S.fromTmdb(ans).map(function (c) { return c.id; }), ['tmt1', 'tmm2', 'tmm5']);
  assert.strictEqual(S.fromTmdb(ans)[0].kind, 'anime');
  assert.deepStrictEqual(S.fromTmdb(null), []);
  assert.strictEqual(S.fromTmdb({ results: Array.apply(null, Array(40)).map(function (_, i) { return { media_type: 'movie', id: i + 1, title: 'T' + i, poster_path: '/p.jpg' }; }) }).length, 20);
});
test('remember: newest first, one per text, at most six, blanks ignored', function () {
  var l = [];
  ['spy', 'Frieren', 'SPY ', 'a', 'b', 'c', 'd', 'e', ''].forEach(function (q) { l = S.remember(l, q); });
  assert.deepStrictEqual(l, ['e', 'd', 'c', 'b', 'a', 'SPY']);
  assert.deepStrictEqual(S.remember('junk', 'x'), ['x']);
  assert.deepStrictEqual(S.remember(['Pădure', 7, null], 'padure'), ['padure']);
});
