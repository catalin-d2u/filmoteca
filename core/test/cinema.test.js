/* "Cinema Craiova": the answers of Inspire and Cineplexx (cut-down copies of real ones, 2026-12-22) and the page made of them. */
var test = require('node:test'), assert = require('assert'), fs = require('fs'), path = require('path');
var C = require('../src/cinema.js'), R = require('../src/recs.js');
function fx(n) { return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/cinema', n + '.json'), 'utf8')); }
var NOW = { date: '2026-12-22', time: '19:05' };
function data() {
  var d = { days: {}, soon: { soonI: C.parse('soonI', fx('inspire-soon')), soonC: C.parse('soonC', fx('cineplexx-soon')) } };
  ['2026-12-22', '2026-12-23'].forEach(function (x) { d.days[x] = { ie: C.parse('ie', fx('inspire-3-' + x)), im: C.parse('im', fx('inspire-1-' + x)), cx: C.parse('cx', fx('cineplexx-' + x)) }; });
  return d;
}
function byName(b, n) { return Object.keys(b.items).map(function (k) { return b.items[k]; }).filter(function (c) { return c.name === n; })[0]; }

test('only the cinemas\' own programme addresses can be asked', function () {
  assert.strictEqual(C.url('ie', '2026-12-23'), 'https://inspirecinema.ro/api/event/getEventsByDate?cinemaId=3&date=2026-12-23');
  assert.strictEqual(C.url('im', '2026-12-23'), 'https://inspirecinema.ro/api/event/getEventsByDate?cinemaId=1&date=2026-12-23');
  assert.strictEqual(C.url('cx', '2026-12-23'), 'https://app.cineplexx.ro/api/v1/cinemasweb/1196/movies?date=2026-12-23');
  assert.ok(/IN_CURAND$/.test(C.url('soonI')) && /coming-soon/.test(C.url('soonC')));
  [['ie', '2026-12-23&x=1'], ['ie'], ['toString', '2026-12-23'], ['', ''], ['../x', '2026-12-23']].forEach(function (a) { assert.strictEqual(C.url(a[0], a[1]), null, a.join()); });
});
test('Romania\'s day and hour, winter and summer time, whatever the device\'s zone', function () {
  assert.deepStrictEqual(C.roNow(Date.parse('2026-12-22T17:05:00Z')), NOW);
  assert.deepStrictEqual(C.roNow(Date.parse('2026-12-22T22:30:00Z')), { date: '2026-12-23', time: '00:30' });
  assert.strictEqual(C.roNow(Date.parse('2027-03-28T00:59:00Z')).time, '02:59');
  assert.strictEqual(C.roNow(Date.parse('2027-03-28T01:00:00Z')).time, '04:00');
  assert.strictEqual(C.roNow(Date.parse('2027-10-31T00:59:00Z')).time, '03:59');
  assert.strictEqual(C.roNow(Date.parse('2027-10-31T01:00:00Z')).time, '03:00');
});
test('names without what the cinemas add', function () {
  [['Avengers: Doomsday VIP+ 3D', 'Avengers: Doomsday'], ['Dune: Part Three MX4D 2D', 'Dune: Part Three'], ['The Angry Birds Movie 3 3D DUB', 'The Angry Birds Movie 3'], ['SpiderMan: O Noua Noua Zi Relansare', 'SpiderMan: O Noua Noua Zi'],
    ['+ROU The Nutcracker', 'The Nutcracker'], [' Fjord', 'Fjord'], ['K-Pop Superstar - The Movie  ', 'K-Pop Superstar - The Movie'], ['3D', '3D'], ['Dub', 'Dub'], ['Redub', 'Redub']]
    .forEach(function (x) { assert.strictEqual(C.cleanTitle(x[0]), x[1]); });
});
test('an answer of another shape is an error, not an empty cinema; odd entries are left out', function () {
  [['ie', {}], ['ie', null], ['cx', { code: 400 }], ['soonI', []], ['soonC', { a: 1 }], ['nope', []]].forEach(function (x) { assert.throws(function () { C.parse(x[0], x[1]); }); });
  assert.deepStrictEqual(C.parse('ie', { events: [] }), { films: {}, ses: [] });
  var p = C.parse('ie', { events: [null, { title: 'X' }, { title: '', hour: '10:00' }, { title: 'Y', hour: '10:00', id_cinema: 1 }, { title: 'Z 3D', hour: '10:00', poster: 'javascript:1', trailer: 'https://evil.example/watch?v=abcdefgh' }] });
  assert.deepStrictEqual(p.ses, [['z', '10:00', '3D']]); assert.strictEqual(p.films.z.poster, undefined); assert.strictEqual(p.films.z.yt, undefined);
  assert.doesNotThrow(function () { C.parse('cx', [null, {}, { title: 'A', sessions: [null, { showtime: 'x' }, { showtime: '2026-12-23T10:00:00+02:00' }] }]); });
});
test('now: one film from three cinemas, its formats, the next showings', function () {
  var b = C.build(data(), {}, {}, NOW), av = byName(b, 'Avengers: Doomsday');
  assert.deepStrictEqual(av.cine.at, ['ie', 'im', 'cx']);
  assert.strictEqual(av.yt, '-BHeOOlLJys'); assert.ok(/^https:\/\/www\.inspirecinema\.ro\//.test(av.poster)); assert.strictEqual(av.src, 'cinema');
  assert.ok(/^Eroi din trei lumi.*pentru a înfrunta/.test(av.overview), 'the two halves of the sentence are joined');
  assert.strictEqual(av.date, undefined, 'out already: no date on its poster');
  var nx = C.next(av, NOW, 3);
  assert.strictEqual(nx.date, NOW.date); assert.deepStrictEqual(nx.list.map(function (x) { return x[1]; }).sort(), ['cx', 'ie', 'im'], 'one per cinema first');
  assert.ok(nx.list.every(function (x) { return x[0] >= NOW.time; }));
  var day = C.dayOf(av, '2026-12-23', NOW), ie = day[0];
  assert.deepStrictEqual(day.map(function (x) { return x.key; }), ['ie', 'im', 'cx']);
  assert.deepStrictEqual(ie.lines.map(function (l) { return l.format; }), ['3D', 'MX4D', 'VIP+']);
  assert.ok(byName(b, 'Hexed') && C.dayOf(byName(b, 'Hexed'), '2026-12-23', NOW)[0].lines[0].format === '3D dublat');
  assert.deepStrictEqual(byName(b, 'Hexed').genres.slice(0, 2), ['35', '14'], 'Inspire gives no genre: Cineplexx\'s');
  assert.ok(b.now.indexOf(av.id) === 0 && !b.soon.some(function (id) { return b.now.indexOf(id) >= 0; }));
  // later that evening, and after the last showing of all
  assert.strictEqual(C.next(av, { date: '2026-12-22', time: '23:30' }, 3).date, '2026-12-23');
  var past = C.dayOf(av, '2026-12-22', { date: '2026-12-22', time: '20:10' }).map(function (x) { return x.lines[0].times.map(function (t) { return t.past; }); });
  assert.ok(past[0][0] === true && past[2][past[2].length - 1] === false);
  assert.strictEqual(C.build(data(), {}, {}, { date: '2026-12-23', time: '23:59' }).now.length, 0, 'nothing left to see: not "now"');
  assert.strictEqual(C.next(av, { date: '2026-12-23', time: '23:59' }, 3), null);
});
test('a film shown before its release has the day on its poster', function () {
  var z = byName(C.build(data(), {}, {}, NOW), 'Zero A.D.: The Birth of Christ');
  assert.strictEqual(z.cine.first, '2026-12-23'); assert.strictEqual(z.date, '2026-12-23'); assert.ok(!z.cine.soon);
});
test('soon: by date, both networks joined, other cities\' versions left out, in half-months', function () {
  var b = C.build(data(), {}, {}, NOW), names = b.soon.map(function (id) { return b.items[id].name; });
  assert.ok(names.indexOf('Jumanji: Open World') >= 0 && !names.some(function (n) { return /^HU /.test(n); }) && names.indexOf('Manon') < 0);
  assert.strictEqual(names.filter(function (n) { return n === 'Fjord'; }).length, 1);
  var fj = byName(b, 'Fjord'); assert.deepStrictEqual([fj.date, fj.cine.at.join(), fj.cine.soon], ['2027-01-08', 'ie,im,cx', true]);
  var dates = b.soon.map(function (id) { return b.items[id].date; }); assert.deepStrictEqual(dates, dates.slice().sort()); assert.ok(dates[0] > NOW.date);
  var g = C.groups(b.soon, b.items);
  assert.ok(g.some(function (x) { return x.from === '2027-01-01' && x.to === '2027-01-08'; }));
  assert.strictEqual(g.reduce(function (n, x) { return n + x.ids.length; }, 0), b.soon.length);
});
test('TMDB: the right film of that name, or none', function () {
  function f(t, rel, extra) { return Object.assign({ t: t, rel: rel }, extra || {}); }
  function r(id, t, date, votes, extra) { return Object.assign({ id: id, title: t, original_title: t, release_date: date, vote_count: votes || 0, popularity: 1 }, extra || {}); }
  function pick(list, film) { var x = C.pickFilm({ results: list }, film); return x && x.id; }
  assert.strictEqual(pick([r(1, 'River', '2015-01-01', 100), r(2, 'River', '2026-09-01')], f('River', '2027-01-22')), 2);
  assert.strictEqual(pick([r(1, 'River', '2015-01-01', 100)], f('River', '2027-01-22')), null, 'an old, little known film of the same name is not it');
  assert.strictEqual(pick([r(3, 'Eyes Wide Shut', '1999-07-16', 6000)], f('Eyes Wide Shut', '2027-01-25')), 3, 'a classic shown again');
  assert.strictEqual(pick([r(3, 'Otello', '1986-07-16', 6000)], f('Otello', '2027-04-24', { ev: 1 })), null, 'an opera is not a film');
  assert.strictEqual(pick([r(4, 'Star Wars', '1977-05-25', 20000)], f('Star Wars: A New Hope', '2027-02-19')), null);
  assert.strictEqual(pick([r(5, 'The Phantom of the Opera', '2027-01-06', 0, { original_title: 'Le Fantôme de l\'Opéra' })], f('Le Fantôme de l\'Opéra', '2027-01-08')), 5);
  assert.strictEqual(pick([r(6, 'Focker-In-Law', '2026-11-25')], f('Focker in Law', '2026-11-27')), 6);
  assert.strictEqual(pick([r(7, 'Something Else', '2026-11-25')], f('Focker in Law', '2026-11-27')), null);
  assert.strictEqual(C.pickFilm(null, f('X', null)), null);
});
test('with TMDB: English name and picture, IMDb rating only once it plays, two names of one film joined', function () {
  function m(id, t, date) { return { c: R.fromTmdb({ id: id, title: t, release_date: date, poster_path: '/p.jpg', backdrop_path: '/b.jpg', genre_ids: [27] }, 'movie'), imdb: 'tt000000' + id }; }
  var match = {}; match[C.keyOf('Avengers: Doomsday')] = m(1, 'Avengers: Doomsday', '2026-12-16');
  match[C.keyOf('The Phantom of the Opera')] = m(2, 'The Phantom of the Opera', '2027-01-06'); match[C.keyOf('Le Fantôme de l\'Opéra')] = m(2, 'The Phantom of the Opera', '2027-01-06');
  var b = C.build(data(), match, { tt0000001: [8.3, 1000], tt0000002: [9, 5] }, NOW);
  var av = b.items.tmm1, ph = b.items.tmm2;
  assert.strictEqual(av.imdb, 8.3); assert.ok(/image\.tmdb\.org/.test(av.poster) && av.backdrop && av.runtime === 150 && av.yt);
  assert.deepStrictEqual(ph.cine.at, ['ie', 'im', 'cx']); assert.strictEqual(ph.imdb, undefined);
  assert.strictEqual(b.soon.filter(function (id) { return id === 'tmm2'; }).length, 1);
  var kept = R.slim(av); assert.ok(!kept.cine && kept.yt && kept.tmdbId === 1, 'in "Lista mea": without the programme');
});
