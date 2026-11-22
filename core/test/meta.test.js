/* Artwork/metadata lookups and subtitle choice, shared by the TV app and (by the same rules) the iOS app. */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), M = core.meta, S = core.subtitles;

var SHOW = { id: 81, name: 'Bleach', premiered: '2004-10-05', summary: '<p><b>Bleach</b> follows Ichigo &amp; friends.</p>', genres: ['Action', 'Anime', 'Fantasy'],
  image: { original: 'https://static.tvmaze.com/p/81.jpg' }, url: 'https://www.tvmaze.com/shows/81/bleach' };
var OTHER = { id: 9, name: 'Bleach', premiered: '2022-01-01', genres: [], image: null };
var IMAGES = [{ type: 'poster', main: true, resolutions: { original: { url: 'x' } } }, { type: 'background', main: false, resolutions: { original: { url: 'https://static.tvmaze.com/bg2.jpg' } } },
  { type: 'background', main: true, resolutions: { original: { url: 'https://static.tvmaze.com/bg1.jpg' } } }];
var EPISODES = [{ season: 1, number: 1, name: 'The Day I Became a Shinigami', image: { original: 'https://static.tvmaze.com/e1.jpg' }, summary: '<p>Ichigo meets Rukia.</p>', runtime: 24 },
  { season: 1, number: 2, name: "A Shinigami's Work", image: null, summary: null, runtime: 24 }, { season: 2, number: 1, name: 'S2 opener' }];

test('TVmaze: show, main background and episodes in broadcast order', function () {
  assert.strictEqual(M.pickShow([{ show: OTHER }, { show: SHOW }], 2004).id, 81);
  assert.strictEqual(M.pickShow([{ show: OTHER }, { show: SHOW }], null).id, 9);
  var m = M.fromTvmaze(SHOW, IMAGES, EPISODES, 1000);
  assert.strictEqual(m.overview, 'Bleach follows Ichigo & friends.');
  assert.strictEqual(m.backdrop, 'https://static.tvmaze.com/bg1.jpg');
  assert.strictEqual(m.isAnime, true); assert.strictEqual(m.year, 2004);
  assert.deepStrictEqual(m.absoluteOrder, ['s1e1', 's1e2', 's2e1']);
  assert.strictEqual(m.episodes.s1e1.still, 'https://static.tvmaze.com/e1.jpg');
  // record keys match the iOS TitleMeta fields, so both apps read each other's lookups
  assert.deepStrictEqual(Object.keys(m).sort(), ['absoluteOrder', 'backdrop', 'episodeCount', 'episodes', 'fetchedAt', 'genres', 'isAnime', 'link', 'malId', 'name', 'overview', 'poster', 'source', 'sourceId', 'v', 'year']);
});

test('episode lookup by season/number and by absolute number', function () {
  var m = M.fromTvmaze(SHOW, null, EPISODES, 1);
  assert.strictEqual(M.episodeFor(m, { parsed: { season: 1, episodes: [2] } }).name, "A Shinigami's Work");
  assert.strictEqual(M.episodeFor(m, { parsed: { absolute: 3 } }).name, 'S2 opener');
  assert.strictEqual(M.episodeFor(m, { parsed: { episodes: [3] } }).name, 'S2 opener');   // "Bleach - 003" style
  assert.strictEqual(M.episodeFor(m, { parsed: { season: 5, episodes: [9] } }), null);
});

test('iTunes, AniList and Wikipedia parsers', function () {
  var it = M.fromItunes([{ trackName: 'Inception', releaseDate: '2010-07-16T07:00:00Z', artworkUrl100: 'https://is1.mzstatic.com/a/100x100bb.jpg', primaryGenreName: 'Thriller', trackId: 1 },
    { trackName: 'Inception 2', releaseDate: '2030-01-01', artworkUrl100: 'z' }], 'Inception', 2010, 1);
  assert.strictEqual(it.poster, 'https://is1.mzstatic.com/a/600x900bb.jpg'); assert.deepStrictEqual(it.genres, ['Thriller']);
  assert.strictEqual(M.fromItunes([], 'x', null, 1), null);
  var al = M.fromAnilist({ id: 6702, idMal: 6702, episodes: 175, title: { romaji: 'Fairy Tail', english: null }, coverImage: { extraLarge: 'c.jpg' }, bannerImage: 'b.jpg', description: 'A<br>B', genres: ['Action'], startDate: { year: 2009 } }, 1);
  assert.strictEqual(al.name, 'Fairy Tail'); assert.strictEqual(al.overview, 'A\nB'); assert.strictEqual(al.isAnime, true);
  assert.strictEqual(al.malId, 6702); assert.strictEqual(al.episodeCount, 175);
  assert.strictEqual(M.needsLookup({ v: 1, source: 'tvmaze', isAnime: true, malId: null, fetchedAt: 1 }, 2), true, 'anime from before MAL ids is looked up once more');
  assert.strictEqual(M.needsLookup({ v: 2, source: 'tvmaze', isAnime: true, malId: null, fetchedAt: 1 }, 2), false);
  assert.strictEqual(M.fromWikipedia({ type: 'disambiguation' }, null, 1), null);
  assert.strictEqual(M.fromWikipedia({ type: 'standard', title: 'Monster (2004 film)', extract: 'x', originalimage: { source: 'w.jpg' } }, 2004, 1).name, 'Monster');
});

test('lookup order per kind, "none" when nothing matched, null when a service is down', function () {
  var calls = [];
  function fake(routes) {
    return function (url, body) {
      calls.push(url + (body ? ' ' + JSON.parse(body).variables.s : ''));
      for (var k in routes) if (url.indexOf(k) >= 0) { var v = routes[k]; return v instanceof Error ? Promise.reject(v) : Promise.resolve(v); }
      return Promise.resolve(null);
    };
  }
  return M.fetchTitle({ kind: 'movie', title: 'The.Matrix 1999' }, fake({ 'itunes.apple.com': { results: [] }, 'The_Matrix_(1999_film)': { type: 'standard', title: 'The Matrix', originalimage: { source: 'm.jpg' } } }), 5)
    .then(function (m) {
      assert.strictEqual(m.source, 'wikipedia'); assert.strictEqual(m.year, 1999);
      assert.ok(/term=The%20Matrix&/.test(calls[0]), calls[0]);
      calls = [];
      return M.fetchTitle({ kind: 'anime', title: 'Fairy Tail' }, fake({ 'graphql.anilist.co': { data: { Media: { id: 1, title: { english: 'Fairy Tail' } } } }, 'search/shows': [{ show: SHOW }], '/episodes': EPISODES }), 5);
    })
    .then(function (m) {
      assert.strictEqual(m.source, 'anilist'); assert.strictEqual(m.absoluteOrder.length, 3, 'episode names come from TVmaze');
      assert.ok(calls.every(function (c) { return c.indexOf('/images') < 0; }), 'no TVmaze images needed for anime');
      return M.fetchTitle({ kind: 'show', title: 'Nothing Here' }, fake({ 'search/shows': [], 'graphql.anilist.co': { data: { Media: null } } }), 5);
    })
    .then(function (m) {
      assert.strictEqual(m.source, 'none'); assert.strictEqual(M.usable(m), null);
      assert.strictEqual(M.needsLookup(m, 5 + 3600000), false); assert.strictEqual(M.needsLookup(m, 5 + 4 * 86400000), true);
      return M.fetchTitle({ kind: 'show', title: 'Bleach' }, fake({ 'search/shows': new Error('HTTP 429') }), 5);
    })
    .then(function (m) { assert.strictEqual(m, null); });
});

test('shared record round trip, store key and art file name', function () {
  var m = M.fromTvmaze(SHOW, IMAGES, EPISODES, 42), r = M.toRecord(m, 'show:bleach');
  assert.strictEqual(r.titleKey, 'show:bleach'); assert.ok(!('sourceId' in r) || r.sourceId === '81');
  var back = M.fromRecord(Object.assign({ hlc: 'h', key: 'k', device: 'd', schema: 1 }, r));
  assert.deepStrictEqual(back, m);
  assert.ok(/^m[0-9a-f]{24}$/.test(M.storeKey('show:bleach')));
  assert.strictEqual(M.artName('https://static.tvmaze.com/p/81.jpg'), core.sha256.sha256Hex('https://static.tvmaze.com/p/81.jpg').slice(0, 32) + '.jpg');
  assert.strictEqual(M.displayKind({ kind: 'show' }, m), 'anime');
});

test('subtitles: Romanian by default, remembered choice per title wins', function () {
  var tracks = [{ label: 'English', lang: 'en', kind: 'text', flags: [] }, { label: 'Română (forțate)', lang: 'ro', kind: 'text', flags: ['forced'] },
    { label: 'Română · stilizate', lang: 'ro', kind: 'styled', flags: [] }, { label: 'DLNA · SRT', lang: null, kind: 'text', flags: [] },
    { label: 'rum · ASS · încorporată', lang: 'ro', kind: 'styled', disabled: true }];
  assert.strictEqual(S.chooseTrack(tracks, null), 2);
  assert.strictEqual(S.chooseTrack(tracks, 'en'), 0);
  assert.strictEqual(S.chooseTrack(tracks, 'off'), -1);
  assert.strictEqual(S.chooseTrack(tracks, 'name:DLNA · SRT'), 3);
  assert.strictEqual(S.chooseTrack(tracks, 'fr'), 2, 'missing remembered language falls back to Romanian');
  assert.strictEqual(S.chooseTrack([tracks[4]], null), -1, 'tracks the TV cannot show are never picked');
  assert.strictEqual(S.preference(null), 'off'); assert.strictEqual(S.preference(tracks[0]), 'en'); assert.strictEqual(S.preference(tracks[3]), 'name:DLNA · SRT');
  assert.strictEqual(S.langOfTrackName('Track 2 - [Romanian]'), 'ro'); assert.strictEqual(S.langOfTrackName('Subtitrare de Ion - [Romanian]'), 'ro');
  assert.strictEqual(S.langOfTrackName('Track 1'), null);
});

test('subtitles: English when there is no Romanian; the choice is shared per profile and title', function () {
  assert.strictEqual(S.chooseTrack([{ label: 'English (Forced)', lang: 'en', kind: 'text', flags: ['forced'] }, { label: 'English', lang: 'en', kind: 'text', flags: [] }], null), 1);
  assert.strictEqual(S.chooseTrack([{ label: 'Français', lang: 'fr', kind: 'text', flags: [] }], null), -1);
  assert.strictEqual(S.prefCollection('profilea'), 'prefs/profilea');
  assert.throws(function () { S.prefCollection('../x'); });
  assert.strictEqual(S.prefKey('anime:fairy tail'), 'u048962be237052a4984ab38f');   // same value in SubtitleChoiceTests.swift
  assert.deepStrictEqual(S.newerPref('ro', { sub: 'en', at: 5 }), { sub: 'en', at: 5 }, 'any shared choice beats an old local string');
  assert.deepStrictEqual(S.newerPref({ sub: 'off', at: 9 }, { sub: 'en', at: 5 }), { sub: 'off', at: 9 });
  assert.strictEqual(S.newerPref(null, null), null);
  // MKV language tags with a region, a file whose only English track is marked forced, and "off" saved before 0.3.2
  assert.strictEqual(S.langOf('en-US'), 'en'); assert.strictEqual(S.langOf('ro-RO'), 'ro'); assert.strictEqual(S.langOf('pt-BR'), null);
  assert.strictEqual(S.chooseTrack([{ label: 'Forced (eng)', lang: 'en', kind: 'text', flags: ['forced'] }], null, ['ro', 'en']), 0);
  assert.strictEqual(S.chooseTrack([{ label: 'Forced (eng)', lang: 'en', kind: 'text', flags: ['forced'] }, { label: 'eng', lang: 'en', kind: 'text', flags: [] }], null, ['ro', 'en']), 1);
  assert.strictEqual(S.chooseTrack([{ label: 'Forced (eng)', lang: 'en', flags: ['forced'] }, { label: 'rum', lang: 'ro', flags: [] }], null, ['ro', 'en']), 1);
  assert.strictEqual(S.rememberedChoice({ sub: 'off', at: Date.UTC(2026, 10, 22, 21) }), null, 'off from the 0.3.1 days is not used');
  assert.strictEqual(S.rememberedChoice({ sub: 'off', at: Date.UTC(2026, 10, 23) }), 'off');
  assert.strictEqual(S.rememberedChoice({ sub: 'en', at: 1 }), 'en');
  assert.strictEqual(S.rememberedChoice('off'), null); assert.strictEqual(S.rememberedChoice(null), null);
});
