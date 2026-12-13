/* Recommendations: history per profile, what is left out, ranking, rows, "Lista mea". */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), R = core.recs, L = core.library, S = core.store;

var NOW = Date.UTC(2026, 10, 27, 18, 0, 0);
function hlc(daysAgo, dev) { return S.formatHlc(NOW - daysAgo * 864e5, 0, dev || 'tv'); }
var FILES = [
  { itemId: 'f1_a', path: 'Filme/Inception (2010)/Inception.2010.1080p.mkv', size: 1 },
  { itemId: 'f1_b', path: 'Seriale/Breaking Bad/Breaking.Bad.S01E01.mkv', size: 2 },
  { itemId: 'f1_c', path: 'Seriale/Breaking Bad/Breaking.Bad.S01E02.mkv', size: 3 },
  { itemId: 'f1_d', path: 'Seriale/Breaking Bad/Breaking.Bad.S01E03.mkv', size: 4 },
  { itemId: 'f1_e', path: 'Seriale/Bleach/Bleach - S01E01.mkv', size: 5 },
  { itemId: 'f1_f', path: 'Filme/The Matrix (1999).mkv', size: 6 }
];
var LIB = L.build(FILES, {});
var META = {};
META[LIB.byItem.f1_e.titleKey] = { name: 'Bleach', year: 2004, isAnime: true, source: 'anilist', sourceId: '269', malId: 269 };
META[LIB.byItem.f1_a.titleKey] = { name: 'Inception', year: 2010, imdbId: 'tt1375666', source: 'itunes' };
function metaOf(k) { return META[k] || null; }

test('history: films by how much was seen, series by episodes watched, anime with their AniList id', function () {
  var progress = {
    f1_a: { itemId: 'f1_a', positionMs: 0, durationMs: 100, watched: true, hlc: hlc(10) },
    f1_b: { itemId: 'f1_b', positionMs: 0, durationMs: 100, watched: true, hlc: hlc(5) },
    f1_c: { itemId: 'f1_c', positionMs: 0, durationMs: 100, watched: true, hlc: hlc(4) },
    f1_d: { itemId: 'f1_d', positionMs: 50, durationMs: 100, watched: false, hlc: hlc(3) },
    f1_e: { itemId: 'f1_e', positionMs: 0, durationMs: 100, watched: true, hlc: hlc(1) },
    f1_gone: { itemId: 'f1_gone', positionMs: 0, durationMs: 100, watched: true, hlc: hlc(1) }
  };
  var h = R.history(progress, LIB, metaOf);
  var bb = h[LIB.byItem.f1_b.titleKey], inc = h[LIB.byItem.f1_a.titleKey], bl = h[LIB.byItem.f1_e.titleKey];
  assert.strictEqual(Object.keys(h).length, 3, 'a file no longer on the stick is not in the library');
  assert.strictEqual(bb.eps, 2); assert.strictEqual(bb.started, 3); assert.strictEqual(bb.kind, 'show'); assert.strictEqual(bb.at, NOW - 3 * 864e5);
  assert.strictEqual(inc.frac, 1); assert.strictEqual(inc.imdbId, 'tt1375666'); assert.strictEqual(inc.year, 2010);
  assert.strictEqual(bl.kind, 'anime'); assert.strictEqual(bl.anilistId, 269);
});

test('mergeSeen keeps titles deleted from the stick and the ids found earlier', function () {
  var stored = { 'movie:old:2001': { name: 'Old', kind: 'movie', frac: 1, at: 5, tmdb: { type: 'movie', id: 7 } },
    'show:breaking bad': { name: 'Breaking Bad', kind: 'show', eps: 5, at: 100, tmdb: { type: 'tv', id: 1396, genres: ['18', '80'] } } };
  var fresh = { 'show:breaking bad': { name: 'Breaking Bad', kind: 'show', eps: 2, at: 50, firstAt: 10 } };
  var m = R.mergeSeen(stored, fresh);
  assert.ok(m.items['movie:old:2001'], 'a title deleted from the stick is remembered');
  assert.deepStrictEqual(m.items['show:breaking bad'].tmdb, { type: 'tv', id: 1396, genres: ['18', '80'] });
  assert.strictEqual(m.items['show:breaking bad'].eps, 5, 'never fewer episodes than before');
  assert.strictEqual(m.items['show:breaking bad'].at, 100);
  var again = R.mergeSeen(m.items, fresh);
  assert.strictEqual(again.changed, false, 'nothing new: nothing to save');
  var many = {}; for (var i = 0; i < 450; i++) many['k' + i] = { name: 'T' + i, kind: 'movie', frac: 1, at: i };
  var cut = R.mergeSeen({}, many);
  assert.strictEqual(Object.keys(cut.items).length, 400); assert.ok(cut.items.k449 && !cut.items.k0, 'the newest are kept');
});

test('seeds: finished and recent titles count most; one episode long ago does not', function () {
  var seen = {
    a: { name: 'Finished film', kind: 'movie', frac: 1, at: NOW - 2 * 864e5 },
    b: { name: 'Half film', kind: 'movie', frac: 0.55, at: NOW - 2 * 864e5 },
    c: { name: 'Barely started', kind: 'movie', frac: 0.1, at: NOW },
    d: { name: 'Long series', kind: 'show', eps: 12, total: 20, at: NOW - 400 * 864e5 },
    e: { name: 'One episode long ago', kind: 'show', eps: 1, at: NOW - 60 * 864e5 },
    f: { name: 'Anime', kind: 'anime', eps: 8, anilistId: 269, at: NOW - 1 * 864e5 }
  };
  var s = R.seeds(seen, NOW);
  var names = s.map(function (x) { return x.name; });
  assert.deepStrictEqual(names.slice(0, 2).sort(), ['Anime', 'Finished film']);
  assert.ok(names.indexOf('Barely started') < 0, 'a film stopped after a few minutes says nothing');
  assert.ok(names.indexOf('Long series') > 0 && names.indexOf('Half film') < names.indexOf('Long series'), 'a series finished a year ago weighs less than a film half seen this week');
  assert.ok(s.filter(function (x) { return x.name === 'One episode long ago'; })[0].weight < 0.1);
  assert.strictEqual(s.filter(function (x) { return x.name === 'Anime'; })[0].src, 'anilist');
  assert.strictEqual(s.filter(function (x) { return x.name === 'Finished film'; })[0].src, 'tmdb');
  assert.ok(R.seeds(seen, NOW, 2).length === 2);
});

test('TMDB and AniList answers become suggestions; anime series are told apart', function () {
  var m = R.fromTmdb({ id: 27205, title: 'Inception', original_title: 'Inception', release_date: '2010-07-15', poster_path: '/p.jpg', backdrop_path: '/b.jpg', genre_ids: [28, 878, 12], vote_average: 8.369, vote_count: 36000, overview: 'Cobb…' }, 'movie');
  assert.strictEqual(m.id, 'tmm27205'); assert.strictEqual(m.kind, 'movie'); assert.strictEqual(m.year, 2010); assert.strictEqual(m.vote, 8.4);
  assert.strictEqual(m.poster, 'https://image.tmdb.org/t/p/w342/p.jpg'); assert.deepStrictEqual(m.genres, ['28', '878', '12']);
  var tv = R.fromTmdb({ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', genre_ids: [18, 10765], origin_country: ['US'] }, 'tv');
  assert.strictEqual(tv.kind, 'show'); assert.deepStrictEqual(tv.genres, ['18', '878', '14'], 'series genres folded into film genres');
  var an = R.fromTmdb({ id: 95479, name: 'Jujutsu Kaisen', first_air_date: '2020-10-03', genre_ids: [16, 10759], origin_country: ['JP'], original_language: 'ja' }, 'tv');
  assert.strictEqual(an.kind, 'anime');
  assert.strictEqual(R.fromTmdb({ id: 1, title: 'X', adult: true }, 'movie'), null);
  var al = R.fromAnilist({ id: 113415, idMal: 40748, type: 'ANIME', format: 'TV', title: { romaji: 'Jujutsu Kaisen', english: 'JUJUTSU KAISEN' }, coverImage: { large: 'c.jpg' }, description: 'Idk<br>more (Source: Crunchyroll)', genres: ['Action', 'Supernatural'], averageScore: 85, seasonYear: 2020, episodes: 24 });
  assert.strictEqual(al.id, 'al113415'); assert.strictEqual(al.vote, 8.5); assert.deepStrictEqual(al.genres, ['28', 'a:Supernatural']); assert.strictEqual(al.overview, 'Idk\nmore');
  assert.strictEqual(R.fromAnilist({ id: 1, isAdult: true, title: { romaji: 'x' } }), null);
  assert.strictEqual(R.genreLabel('878', 'ro'), 'SF'); assert.strictEqual(R.genreLabel('a:Supernatural', 'en'), 'Supernatural');
});

test('pickTmdb: the result of the right year; an IMDb id of the other kind still found', function () {
  var ans = { results: [{ id: 1, name: 'Dune', first_air_date: '2000-12-03' }, { id: 2, name: 'Dune', first_air_date: '2021-10-01' }] };
  assert.strictEqual(R.pickTmdb(ans, 'tv', 2021).id, 2);
  assert.strictEqual(R.pickTmdb(ans, 'tv', null).id, 1);
  var find = { movie_results: [], tv_results: [{ id: 1396, genre_ids: [18] }] };
  assert.deepStrictEqual(R.pickTmdb(find, 'movie', null), { type: 'tv', id: 1396, genres: ['18'] });
  assert.strictEqual(R.pickTmdb({ results: [] }, 'movie', 2000), null);
});

test('left out: on the stick, already watched (even deleted), in the list, turned down', function () {
  var seen = { 'show:the wire': { name: 'The Wire', year: 2002, kind: 'show' }, 'movie:x': { name: 'X', tmdb: { type: 'movie', id: 99 } } };
  var list = R.listAdd(null, { id: 'tmm5', name: 'Five' }, 'Inception', 1);
  var nope = R.nopeAdd(null, { id: 'tmt6', name: 'Six' }, 1);
  var ex = R.excluder({ lib: LIB, metaOf: metaOf, seen: seen, list: list, nope: nope });
  assert.ok(ex({ id: 'tmm603', name: 'The Matrix', year: 1999 }), 'on the stick');
  assert.ok(!ex({ id: 'tmm604', name: 'The Matrix Reloaded', year: 2003 }));
  assert.ok(!ex({ id: 'tmm9', name: 'The Matrix', year: 2021 }), 'same name, another year: a different film');
  assert.ok(ex({ id: 'tmt1438', name: 'The Wire', year: 2002 }), 'watched before, file deleted since');
  assert.ok(ex({ id: 'tmm99', name: 'Whatever' }), 'watched, known by its TMDB id');
  assert.ok(ex({ id: 'tmm5', name: 'Five' }) && ex({ id: 'tmt6', name: 'Six' }));
  assert.ok(ex({ id: 'tmt7', name: 'Bleach', year: 2004 }), 'by the name the artwork lookup found');
  assert.ok(ex({ id: 'al1', name: 'BLEACH', original: 'Bleach', year: 2004 }));
});

test('rank: suggested by several seeds, of the profile\'s genres and well rated first; the same title from two sources once', function () {
  var sA = { key: 'a', name: 'Inception', weight: 1 }, sB = { key: 'b', name: 'Interstellar', weight: 0.8 };
  function c(id, name, genres, vote, kind) { return { id: id, name: name, genres: genres, vote: vote, votes: 1000, kind: kind || 'movie', src: 'tmdb' }; }
  var res = [
    { seed: sA, genres: ['878', '28'], items: [c('m1', 'Tenet', ['878', '28'], 7.2), c('m2', 'Memento', ['53'], 8.4), c('m3', 'Shared', ['878'], 7.5), c('m9', 'Rom-com', ['35'], 6)] },
    { seed: sB, genres: ['878', '18'], items: [c('m3', 'Shared', ['878'], 7.5), c('m4', 'Arrival', ['878', '18'], 7.9)] },
    { seed: { key: 'c', name: 'Bleach', weight: 0.5 }, items: [{ id: 'al5', name: 'Jujutsu Kaisen', kind: 'anime', genres: ['28'], vote: 8.5, src: 'anilist' }, { id: 'tmt5', name: 'Jujutsu Kaisen', kind: 'anime', genres: ['28'], vote: 8.6, votes: 4000, src: 'tmdb' }] }
  ];
  var r = R.rank(res, function (x) { return x.id === 'm9'; });
  assert.strictEqual(r[0].id, 'm3', 'suggested after two titles');
  assert.deepStrictEqual(r[0].because, ['Inception', 'Interstellar']);
  assert.ok(r.every(function (x) { return x.id !== 'm9'; }), 'left out');
  assert.strictEqual(r.filter(function (x) { return /Jujutsu/.test(x.name); }).length, 1, 'one card for the same anime from AniList and TMDB');
  assert.ok(r.every(function (x) { return x.pct >= 60 && x.pct <= 98; }));
  assert.ok(r[0].pct > r[r.length - 1].pct);
  var tenet = r.filter(function (x) { return x.id === 'm1'; })[0];
  assert.deepStrictEqual(tenet.shared.slice(0, 1), ['878']); assert.strictEqual(tenet.seed, 'a');
  // the page: one row per strong seed, then by kind; a title in one row only
  var many = []; for (var i = 0; i < 6; i++) many.push(c('x' + i, 'X' + i, ['878'], 7));
  var r2 = R.rank([{ seed: sA, items: many }, { seed: sB, items: [c('y1', 'Y1', ['18'], 7), c('y2', 'Y2', ['18'], 7)] }]);
  var rows = R.rows(r2, [sA, sB]);
  assert.strictEqual(rows[0].type, 'seed'); assert.strictEqual(rows[0].name, 'Inception'); assert.strictEqual(rows[0].ids.length, 6);
  assert.strictEqual(rows[1].type, 'kind', 'two suggestions are too few for a row of their own'); assert.deepStrictEqual(rows[1].ids.sort(), ['y1', 'y2']);
  var all = []; rows.forEach(function (x) { all = all.concat(x.ids); });
  assert.strictEqual(all.length, new Set(all).size);
});

test('stale: after a day, or when what was watched changed', function () {
  var seen = { a: { name: 'A', kind: 'movie', frac: 1, at: NOW } };
  var sd = R.seeds(seen, NOW), cache = { at: NOW, basis: R.basis(sd) };
  assert.strictEqual(R.stale(cache, sd, NOW + 3600e3), false);
  assert.strictEqual(R.stale(cache, sd, NOW + 25 * 3600e3), true);
  seen.b = { name: 'B', kind: 'show', eps: 4, at: NOW };
  assert.strictEqual(R.stale(cache, R.seeds(seen, NOW), NOW + 60e3), true);
  assert.strictEqual(R.stale(null, sd, NOW), true);
  assert.strictEqual(R.needsTmdbLookup({ tmdb: { none: true, at: NOW } }, NOW + 864e5), false);
  assert.strictEqual(R.needsTmdbLookup({ tmdb: { none: true, at: NOW } }, NOW + 8 * 864e5), true);
  assert.strictEqual(R.needsTmdbLookup({ tmdb: { type: 'tv', id: 1 } }, NOW), false);
});

test('Lista mea: newest change of each title wins on every device; titles that reach the stick leave the list', function () {
  var a = R.listAdd(null, { id: 'tmm1', name: 'Dune', year: 2021, overview: 'x' }, 'Inception', 10);
  var b = R.listAdd(a, { id: 'tmm2', name: 'The Matrix', year: 1999, type: 'movie' }, null, 20);
  var tv2 = R.listRemove(b, 'tmm1', 'user', 30);              // removed on the other TV
  var phone = R.listAdd(b, { id: 'tmt3', name: 'Fargo', year: 2014 }, null, 25);   // added on the phone meanwhile
  var m = R.mergeItems(tv2, phone);
  assert.deepStrictEqual(R.listItems(m).map(function (x) { return x.c.name; }), ['Fargo', 'The Matrix']);
  assert.deepStrictEqual(R.listItems(R.mergeItems(phone, tv2)).map(function (x) { return x.c.name; }), ['Fargo', 'The Matrix'], 'same in either order');
  assert.strictEqual(R.listItems(R.listAdd(m, { id: 'tmm1', name: 'Dune', year: 2021 }, null, 40)).length, 3, 'added again later');
  assert.deepStrictEqual(R.arrived(m, LIB, metaOf).map(function (x) { return x.c.name; }), ['The Matrix'], 'The Matrix (1999) is on the stick now');
  assert.strictEqual(R.onStick({ name: 'Inception', year: 2010, type: 'movie' }, LIB, metaOf).title, 'Inception');
  assert.strictEqual(R.onStick({ name: 'Inception', year: 2010, type: 'tv' }, LIB, metaOf), null, 'a series of the same name is not the film');
  assert.strictEqual(R.onStick({ name: 'Bleach', original: 'BLEACH', year: 2004, type: 'anime' }, LIB, metaOf).key, LIB.byItem.f1_e.titleKey);
  assert.strictEqual(R.onStick({ name: 'Bleach', year: 2004, type: 'anime', format: 'MOVIE' }, LIB, metaOf), null, 'an anime film is not the series on the stick');
  assert.strictEqual(R.onStick({ name: 'Dune', year: 2021, type: 'movie' }, LIB, metaOf), null);
  var idx = R.stickIndex(LIB, metaOf);
  assert.strictEqual(R.onStick({ name: 'The Matrix', year: 1999, type: 'movie' }, null, null, idx).title, 'The Matrix', 'one index for many lookups');
  // a removed title keeps only a short note; a device whose clock is behind still changes it
  assert.strictEqual(tv2.items.tmm1.c.overview, undefined); assert.strictEqual(tv2.items.tmm1.c.name, 'Dune');
  var late = R.listAdd(tv2, { id: 'tmm1', name: 'Dune', year: 2021 }, { t: 'because', name: 'Inception' }, 5);
  assert.ok(late.items.tmm1.at > 30 && !late.items.tmm1.removed, 'added again with a clock 25 ms behind');
  assert.deepStrictEqual(late.items.tmm1.from, { t: 'because', name: 'Inception' });
  // a title kept with its Romanian name (0.3.13) gets its English one: same place in the list, same "added from", on every device
  var ro = R.listAdd(phone, { id: 'tmm7', name: 'Dune: Partea a doua', year: 2024, type: 'movie', poster: '/ro.jpg' }, { t: 'because', name: 'Inception' }, 26);
  var named = R.listRefresh(ro, 'tmm7', { name: 'Dune: Part Two', poster: '/en.jpg', backdrop: null, names: 'en' });
  assert.deepStrictEqual([named.items.tmm7.c.name, named.items.tmm7.c.poster, named.items.tmm7.c.year, named.items.tmm7.c.names, named.items.tmm7.at, named.items.tmm7.from],
    ['Dune: Part Two', '/en.jpg', 2024, 'en', 27, { t: 'because', name: 'Inception' }]);
  assert.strictEqual(R.listItems(R.mergeItems(ro, named)).filter(function (x) { return x.c.id === 'tmm7'; })[0].c.name, 'Dune: Part Two', 'the new name wins the join');
  var gone = R.listRemove(ro, 'tmm7', 'user', 40);
  assert.strictEqual(R.listRefresh(gone, 'tmm7', { name: 'Dune: Part Two' }), gone, 'a removed title stays removed');
  assert.strictEqual(R.listItems(R.mergeItems(gone, named)).filter(function (x) { return x.c.id === 'tmm7'; }).length, 0, 'a removal made after it still wins');
  var n1 = R.nopeAdd(null, { id: 'tmm9', name: 'Nine' }, 50), n2 = R.nopeAdd(n1, { id: 'tmm9', name: 'Nine' }, 10);
  assert.strictEqual(n2.items.tmm9.at, 51);
});

test('TMDB details: director, creators, cast, seasons, similar; only safe paths asked', function () {
  var d = { id: 60622, name: 'Fargo', first_air_date: '2014-04-15', last_air_date: '2024-01-16', status: 'Ended', number_of_seasons: 5, number_of_episodes: 51,
    genres: [{ id: 80, name: 'Crimă' }, { id: 18, name: 'Dramă' }], created_by: [{ name: 'Noah Hawley' }], episode_run_time: [53],
    aggregate_credits: { cast: [{ name: 'Billy Bob Thornton' }, { name: 'Martin Freeman' }] },
    seasons: [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 10, air_date: '2014-04-15', vote_average: 8.1 }, { season_number: 2, episode_count: 10, air_date: '2015-10-12', vote_average: 0 }],
    recommendations: { results: [{ id: 1405, name: 'Dexter', first_air_date: '2006-10-01', genre_ids: [80] }] },
    last_episode_to_air: { air_date: '2024-01-16', season_number: 5, episode_number: 10 }, next_episode_to_air: null };
  var c = R.tmdbDetails(d, 'tv', 'ro');
  assert.deepStrictEqual(c.lastEp, { date: '2024-01-16', s: 5, e: 10 }); assert.strictEqual(c.nextEp, null);
  // asked in English: the name stays English, the text comes from the Romanian translation, genres are named by the app
  var en = R.tmdbDetails({ id: 66732, name: 'Stranger Things', first_air_date: '2016-07-15', overview: 'When a young boy vanishes…', genres: [{ id: 18, name: 'Drama' }],
    translations: { translations: [{ iso_639_1: 'de', data: { name: 'Stranger Things', overview: 'Als ein Junge…' } }, { iso_639_1: 'ro', data: { name: 'Lucruri ciudate', overview: 'Când un băiat dispare…' } }] } }, 'tv', 'ro');
  assert.strictEqual(en.name, 'Stranger Things'); assert.strictEqual(en.overview, 'Când un băiat dispare…'); assert.deepStrictEqual(en.genreNames, []);
  var noRo = R.tmdbDetails({ id: 1, title: 'Source Code', overview: 'A soldier wakes up…', genres: [{ id: 53, name: 'Thriller' }], translations: { translations: [{ iso_639_1: 'ro', data: { title: '', overview: '' } }] } }, 'movie', 'ro');
  assert.strictEqual(noRo.overview, 'A soldier wakes up…', 'no Romanian text: the English one');
  var md = R.tmdbDetails({ id: 2, title: 'Y', overview: 'English.', translations: { translations: [{ iso_639_1: 'ro', iso_3166_1: 'MD', data: { overview: 'Din Moldova.' } },
    { iso_639_1: 'ro', iso_3166_1: 'RO', data: { overview: 'Din România.' } }, { iso_639_1: 'ro', iso_3166_1: 'RO', data: { overview: '' } }] } }, 'movie', 'ro');
  assert.strictEqual(md.overview, 'Din România.', 'the Romanian text of Romania first, a translation with a text before an empty one');
  assert.deepStrictEqual(R.tmdbDetails({ id: 1, title: 'X', genres: [{ id: 53, name: 'Thriller' }] }, 'movie', 'en').genreNames, ['Thriller']);
  assert.strictEqual(c.seasonCount, 5); assert.strictEqual(c.ended, true); assert.strictEqual(c.endYear, 2024); assert.deepStrictEqual(c.creators, ['Noah Hawley']);
  assert.deepStrictEqual(c.cast, ['Billy Bob Thornton', 'Martin Freeman']); assert.strictEqual(c.runtime, 53);
  assert.deepStrictEqual(c.seasons, [{ n: 1, year: 2014, eps: 10, vote: 8.1 }, { n: 2, year: 2015, eps: 10, vote: null }]);
  assert.strictEqual(c.similar[0].id, 'tmt1405');
  var f = R.tmdbDetails({ id: 438631, title: 'Dune', release_date: '2021-09-15', runtime: 155, genres: [{ id: 878, name: 'SF' }], belongs_to_collection: { name: 'Dune - Colecția' },
    credits: { crew: [{ job: 'Director', name: 'Denis Villeneuve' }, { job: 'Writer', name: 'X' }], cast: [{ name: 'Timothée Chalamet' }] } }, 'movie');
  assert.deepStrictEqual(f.directors, ['Denis Villeneuve']); assert.strictEqual(f.runtime, 155); assert.strictEqual(f.collection, 'Dune - Colecția');
  ['/search/movie', '/search/tv', '/find/tt1375666', '/movie/27205', '/tv/1396/recommendations', '/discover/tv', '/trending/movie/week', '/movie/now_playing',
    '/movie/upcoming', '/movie/top_rated', '/tv/top_rated', '/watch/providers/movie',
    '/search/multi', '/trending/all/week', '/tv/1/watch/providers', '/movie/27205/watch/providers'].forEach(function (p) { assert.ok(R.tmdbPathOk(p), p); });   // the last four: "Caută"
  // the next ones stay out: "Caută" asks /search/multi but never for people, nor someone's page
  ['/search/person', '/person/1', '/trending/all/day', '/tv/1/watch/providers/x'].forEach(function (p) { assert.ok(!R.tmdbPathOk(p), p); });
  ['/account', '/movie/1/account_states', '/search/movie/../x', 'https://evil', '/movie/abc', '/find/123', '/discover/person', '/trending/person/week', '/movie/latest',
    '/watch/providers/regions'].forEach(function (p) { assert.ok(!R.tmdbPathOk(p), p); });
  var an = R.anilistDetails({ id: 5, type: 'ANIME', title: { romaji: 'A' }, status: 'FINISHED', endDate: { year: 2010 }, studios: { nodes: [{ name: 'Pierrot' }] }, recommendations: { nodes: [{ mediaRecommendation: { id: 6, type: 'ANIME', title: { romaji: 'B' } } }, { mediaRecommendation: null }] } });
  assert.deepStrictEqual(an.studios, ['Pierrot']); assert.strictEqual(an.similar.length, 1); assert.strictEqual(an.ended, true);
});

test('trailers: the best YouTube trailer from TMDB, the AniList one, odd ids refused', function () {
  var v = function (key, type, lang, official, at, site) { return { key: key, type: type, iso_639_1: lang, official: official, published_at: at, site: site || 'YouTube' }; };
  assert.strictEqual(R.pickTrailer([v('teaserEN01', 'Teaser', 'en', true, '2024'), v('trailerJA1', 'Trailer', 'ja', true, '2024'), v('clipEN0001', 'Clip', 'en', true, '2025')]), 'trailerJA1', 'a trailer in any language before a teaser; clips are not trailers');
  assert.strictEqual(R.pickTrailer([v('fanTrlEN01', 'Trailer', 'en', false, '2025'), v('offTrlEN01', 'Trailer', 'en', true, '2023')]), 'offTrlEN01', "the studio's own first");
  assert.strictEqual(R.pickTrailer([v('trailerEN1', 'Trailer', 'en', true, '2023'), v('trailerRO1', 'Trailer', 'ro', true, '2022'), v('trailerXX1', 'Trailer', null, true, '2025')]), 'trailerRO1', 'Romanian, then English, then none');
  assert.strictEqual(R.pickTrailer([v('trailerEN1', 'Trailer', 'en', true, '2023-01-01'), v('trailerEN2', 'Trailer', 'en', true, '2024-05-01')]), 'trailerEN2', 'the newest of equals');
  assert.strictEqual(R.pickTrailer([v('vimeo00001', 'Trailer', 'en', true, '2024', 'Vimeo'), v('bad key!', 'Trailer', 'en', true, '2024'), v('x', 'Trailer', 'en', true, '2024')]), null, 'only YouTube, only real ids');
  assert.strictEqual(R.pickTrailer(null), null); assert.strictEqual(R.pickTrailer([]), null);
  var d = R.tmdbDetails({ id: 7, name: 'S', first_air_date: '2020-01-01', genres: [], videos: { results: [v('dQw4w9WgXcQ', 'Trailer', 'en', true, '2020')] } }, 'tv', 'ro');
  assert.strictEqual(d.trailer, 'dQw4w9WgXcQ');
  assert.strictEqual(R.tmdbDetails({ id: 7, name: 'S', genres: [] }, 'tv', 'ro').trailer, null, 'no videos: no trailer');
  assert.strictEqual(R.anilistTrailer({ trailer: { id: 'abcDEF12345', site: 'youtube' } }), 'abcDEF12345');
  assert.strictEqual(R.anilistTrailer({ trailer: { id: 'x2abcd', site: 'dailymotion' } }), null, 'only YouTube');
  assert.strictEqual(R.anilistTrailer({ trailer: null }), null); assert.strictEqual(R.anilistTrailer(null), null);
  assert.strictEqual(R.anilistDetails({ id: 5, type: 'ANIME', title: { romaji: 'A' }, trailer: { id: 'abcDEF12345', site: 'youtube' } }).trailer, 'abcDEF12345');
  assert.ok(/trailer\{id site\}/.test(R.ANILIST_DETAILS) && /trailer\{id site\}/.test(R.ANILIST_TRAILER));
  ['/movie/27205/videos', '/tv/1396/videos'].forEach(function (p) { assert.ok(R.tmdbPathOk(p), p); });
  ['/movie/1/videos/2', '/person/1/videos'].forEach(function (p) { assert.ok(!R.tmdbPathOk(p), p); });
});
