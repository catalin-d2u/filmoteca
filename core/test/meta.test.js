/* Artwork/metadata lookups and subtitle choice, shared by the TV app and (by the same rules) the iOS app. */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), M = core.meta, S = core.subtitles;

var SHOW = { id: 81, name: 'Bleach', premiered: '2004-10-05', ended: '2012-03-27', status: 'Ended', externals: { imdb: 'tt0434665', thetvdb: 74796 }, summary: '<p><b>Bleach</b> follows Ichigo &amp; friends.</p>', genres: ['Action', 'Anime', 'Fantasy'],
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
  assert.deepStrictEqual(Object.keys(m).sort(), ['absoluteOrder', 'backdrop', 'endYear', 'episodeCount', 'episodes', 'fetchedAt', 'genres', 'imdbId', 'isAnime', 'link', 'malId', 'name', 'overview', 'poster', 'running', 'source', 'sourceId', 'v', 'year']);
  assert.strictEqual(m.v, 3); assert.strictEqual(m.endYear, 2012); assert.strictEqual(m.running, false); assert.strictEqual(m.imdbId, 'tt0434665');
  var bb = M.fromTvmaze({ id: 169, premiered: '2008-01-20', ended: '2019-10-11', status: 'Ended' }, null, [{ season: 5, number: 16, airdate: '2013-09-29' }, { season: 1, number: 1, airdate: '2008-01-20' }, { season: 0, number: null, airdate: '2019-10-11' }], 1);
  assert.strictEqual(bb.endYear, 2013, 'the last regular episode, not a later film');
  var running = M.fromTvmaze({ id: 1, premiered: '2021-01-01', ended: null, status: 'Running', externals: { imdb: 'not an id' } }, null, null, 1);
  assert.strictEqual(running.running, true); assert.strictEqual(running.endYear, null); assert.strictEqual(running.imdbId, null);
  assert.strictEqual(M.fromTvmaze({ id: 2, premiered: '2019-01-01', ended: '2020-05-01', status: 'To Be Determined' }, null, null, 1).endYear, null, 'only a finished series gets a last year');
});

test('years and rating labels', function () {
  assert.strictEqual(M.yearsLabel({ year: 2004, endYear: 2012 }), '2004–2012');
  assert.strictEqual(M.yearsLabel({ year: 2021, running: true }), '2021–prezent');
  assert.strictEqual(M.yearsLabel({ year: 2010, endYear: 2010 }), '2010', 'one season, one year');
  assert.strictEqual(M.yearsLabel({ year: 2010 }), '2010');
  assert.strictEqual(M.yearsLabel(null, 1999), '1999', 'the year from the file name when nothing was looked up');
  assert.strictEqual(M.yearsLabel(null, null), '');
  assert.strictEqual(M.ratingText([8.24, 1200]), '8,2'); assert.strictEqual(M.ratingText([7, 3]), '7,0');
  assert.strictEqual(M.ratingText(null), ''); assert.strictEqual(M.ratingText([0, 0]), '');
});

test('IMDb ratings: scanned from the file in pieces, kept in one shared record, downloaded again weekly', function () {
  var file = 'tconst\taverageRating\tnumVotes\ntt0000001\t5.7\t2100\ntt0434665\t8.2\t98765\ntt1375666\t8.8\t2600000\ntt9999999\t6.1\t12';
  var sc = M.ratingsScanner(['tt0434665', 'tt1375666', 'tt9999999', 'tt0000404']);
  for (var i = 0; i < file.length; i += 7) sc.push(file.slice(i, i + 7));   // lines cut anywhere, last one without a newline
  var v = sc.end();
  assert.deepStrictEqual(v, { tt0434665: [8.2, 98765], tt1375666: [8.8, 2600000], tt9999999: [6.1, 12], tt0000404: null });
  var ids = M.imdbIds([{ imdbId: 'tt0434665' }, null, { imdbId: 'tt0434665' }, { imdbId: 'bad' }, { imdbId: 'tt1375666' }]);
  assert.deepStrictEqual(ids, ['tt0434665', 'tt1375666']);
  var rec = M.ratingsRecord({ fetchedAt: 1, values: { tt0000001: [5, 1], tt0434665: [7, 1] } }, v, 1000);
  assert.deepStrictEqual(rec.values.tt0434665, [8.2, 98765]); assert.deepStrictEqual(rec.values.tt0000001, [5, 1]); assert.strictEqual(rec.fetchedAt, 1000);
  var H = 3600000, D = 24 * H;
  assert.strictEqual(M.ratingsStale(null, ids, 5), true);
  assert.strictEqual(M.ratingsStale(null, [], 5), false, 'nothing to rate, nothing to download');
  assert.strictEqual(M.ratingsStale(rec, ids, 1000 + 6 * D), false);
  assert.strictEqual(M.ratingsStale(rec, ids, 1000 + 8 * D), true, 'a week old');
  assert.strictEqual(M.ratingsStale(rec, ids.concat(['tt7777777']), 1000 + 10 * 60000), false, 'a new title waits an hour after the last download');
  assert.strictEqual(M.ratingsStale(rec, ids.concat(['tt7777777']), 1000 + 2 * H), true);
  assert.strictEqual(M.ratingsStale(rec, ['tt0000404'], 1000 + 2 * H), false, 'a title IMDb has no rating for is not asked again');
  assert.deepStrictEqual(M.ratingFor(rec, { imdbId: 'tt1375666' }), [8.8, 2600000]); assert.strictEqual(M.ratingFor(rec, { imdbId: null }), null);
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
  var al = M.fromAnilist({ id: 6702, idMal: 6702, episodes: 175, title: { romaji: 'Fairy Tail', english: null }, coverImage: { extraLarge: 'c.jpg' }, bannerImage: 'b.jpg', description: 'A<br>B', genres: ['Action'], startDate: { year: 2009 }, endDate: { year: 2013 }, status: 'FINISHED' }, 1);
  assert.strictEqual(al.name, 'Fairy Tail'); assert.strictEqual(al.overview, 'A\nB'); assert.strictEqual(al.isAnime, true);
  assert.strictEqual(al.malId, 6702); assert.strictEqual(al.episodeCount, 175); assert.strictEqual(al.endYear, 2013); assert.strictEqual(al.running, false);
  var airing = M.fromAnilist({ id: 7, title: { romaji: 'X' }, startDate: { year: 2024 }, endDate: { year: null }, status: 'RELEASING' }, 1);
  assert.strictEqual(airing.running, true); assert.strictEqual(airing.endYear, null);
  assert.strictEqual(M.needsLookup({ v: 1, source: 'tvmaze', isAnime: true, malId: null, fetchedAt: 1 }, 2), true, 'anime from before MAL ids is looked up once more');
  assert.strictEqual(M.needsLookup({ v: 2, source: 'itunes', fetchedAt: 1 }, 2), true, 'found before the years and IMDb ids were kept: looked up once more');
  assert.strictEqual(M.needsLookup({ v: 3, source: 'itunes', fetchedAt: 1 }, 2), false);
  var old = { v: 2, source: 'itunes', name: 'Monster', fetchedAt: 1 };
  assert.deepStrictEqual(M.merge(old, M.newMeta('none', 9)), { v: 3, source: 'itunes', name: 'Monster', fetchedAt: 1 }, 'a lookup that now finds nothing keeps what was found before');
  assert.strictEqual(M.merge(old, al), al);
  assert.strictEqual(M.filmItem({ type: 'standard', wikibase_item: 'Q25188', description: '2010 film by Christopher Nolan' }, 2010), 'Q25188');
  assert.strictEqual(M.filmItem({ type: 'standard', wikibase_item: 'Q1', description: 'American rock band' }, null), null, 'not a film');
  assert.strictEqual(M.filmItem({ type: 'standard', wikibase_item: 'Q2', description: '1987 film' }, 2004), null, 'another film of that name');
  assert.strictEqual(M.imdbFromClaims({ claims: { P345: [{ mainsnak: { datavalue: { value: 'tt1375666', type: 'string' } } }] } }), 'tt1375666');
  assert.strictEqual(M.imdbFromClaims({ claims: {} }), null);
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
  var MATRIX = { type: 'standard', title: 'The Matrix', originalimage: { source: 'm.jpg' }, wikibase_item: 'Q83495', description: '1999 film by the Wachowskis' };
  var CLAIMS = { claims: { P345: [{ mainsnak: { datavalue: { value: 'tt0133093' } } }] } };
  return M.fetchTitle({ kind: 'movie', title: 'The.Matrix 1999' }, fake({ 'itunes.apple.com': { results: [] }, 'The_Matrix_(1999_film)': MATRIX, 'entity=Q83495': CLAIMS }), 5)
    .then(function (m) {
      assert.strictEqual(m.source, 'wikipedia'); assert.strictEqual(m.year, 1999); assert.strictEqual(m.imdbId, 'tt0133093');
      assert.ok(/term=The%20Matrix&/.test(calls[0]), calls[0]);
      assert.strictEqual(calls.filter(function (c) { return c.indexOf('wikipedia.org') >= 0; }).length, 1, 'the Wikipedia page is asked for once');
      calls = [];
      return M.fetchTitle({ kind: 'movie', title: 'Inception', year: 2010 }, fake({ 'itunes.apple.com': { results: [{ trackName: 'Inception', releaseDate: '2010-07-16', artworkUrl100: 'a/100x100bb.jpg' }] },
        'Inception_(2010_film)': { type: 'standard', wikibase_item: 'Q25188', description: '2010 film by Christopher Nolan' }, 'wikidata.org': new Error('HTTP 503') }), 5);
    })
    .then(function (m) {
      assert.strictEqual(m.source, 'itunes'); assert.strictEqual(m.imdbId, null, 'Wikidata down: the film is still found, without its IMDb id');
      calls = [];
      return M.fetchTitle({ kind: 'anime', title: 'Fairy Tail' }, fake({ 'graphql.anilist.co': { data: { Media: { id: 1, title: { english: 'Fairy Tail' }, startDate: { year: 2004 }, endDate: { year: 2005 }, status: 'FINISHED' } } }, 'search/shows': [{ show: OTHER }, { show: SHOW }], '/episodes': EPISODES }), 5);
    })
    .then(function (m) {
      assert.strictEqual(m.source, 'anilist'); assert.strictEqual(m.absoluteOrder.length, 3, 'episode names come from TVmaze');
      assert.strictEqual(m.endYear, 2012, 'the whole series, as TVmaze has it'); assert.strictEqual(m.imdbId, 'tt0434665', 'the TVmaze series that started the same year (not a newer remake listed first)');
      assert.ok(calls.every(function (c) { return c.indexOf('/images') < 0; }), 'no TVmaze images needed for anime');
      return M.fetchTitle({ kind: 'anime', title: 'Fairy Tail' }, fake({ 'graphql.anilist.co': { data: { Media: { id: 1, title: { english: 'Fairy Tail' }, startDate: { year: 2018 }, endDate: { year: 2019 }, status: 'FINISHED' } } }, 'search/shows': [{ show: SHOW }], '/episodes': EPISODES }), 5);
    })
    .then(function (m) {
      assert.strictEqual(m.endYear, 2019, 'TVmaze found another series (2004): its years and IMDb id are not used'); assert.strictEqual(m.imdbId, null);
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

test('attribution: Romanian by default, English when the app is in English', function () {
  assert.strictEqual(M.attribution({ source: 'tvmaze' }), 'Imagini și descrieri: TVmaze (CC BY-SA 4.0)');
  assert.strictEqual(M.attribution({ source: 'tvmaze' }, 'en'), 'Pictures and descriptions: TVmaze (CC BY-SA 4.0)');
  assert.strictEqual(M.attribution({ source: 'itunes' }, 'en'), 'Picture and description: Apple iTunes');
  assert.strictEqual(M.attribution(null, 'en'), '');
});
