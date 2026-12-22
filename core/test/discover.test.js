/* "Descoperă": what is asked of TMDB for each category, and how the answers become rows. */
var test = require('node:test'), assert = require('assert');
var D = require('../src/discover.js');

var TODAY = '2026-11-27';
function ctx(extra) { return Object.assign({ today: TODAY, lang: 'ro-RO', ids: D.providerIds(null) }, extra || {}); }
function movie(id, title, date, pop, extra) { return Object.assign({ id: id, title: title, original_title: title, release_date: date, popularity: pop, genre_ids: [18], vote_average: 7.5, vote_count: 900, poster_path: '/p' + id + '.jpg', backdrop_path: '/b' + id + '.jpg', overview: 'x' }, extra || {}); }
function show(id, name, date, pop, extra) { return Object.assign({ id: id, name: name, original_name: name, first_air_date: date, popularity: pop, genre_ids: [18], vote_average: 8, vote_count: 500, poster_path: '/p' + id + '.jpg', backdrop_path: null, overview: 'y', origin_country: ['US'] }, extra || {}); }
function answers(chip, c, byId) {
  var res = {};
  D.plan(chip, c).forEach(function (r) { res[r.id] = D.parse(r, { results: byId[r.id] || [] }); });
  return res;
}

test('categories: every chip has a plan, and only TMDB paths the service lets through', function () {
  var recs = require('../src/recs.js');
  assert.deepStrictEqual(D.CHIPS, ['cine', 'new', 'nf', 'pv', 'dp', 'at', 'hb', 'sk', 'cr', 'hu', 'series', 'pop', 'soon', 'top', 'gems']);
  assert.strictEqual(D.plan('cine', ctx()).length, 0, 'the cinemas\' own programme (cinema.js), not TMDB lists');
  D.CHIPS.filter(function (k) { return k !== 'cine'; }).forEach(function (k) {
    var reqs = D.plan(k, ctx());
    assert.ok(reqs.length >= 2, k);
    reqs.forEach(function (r) {
      assert.ok(recs.tmdbPathOk(r.path), k + ' ' + r.path);
      assert.ok(r.type === 'movie' || r.type === 'tv', r.id);
      Object.keys(r.query).forEach(function (f) { assert.ok(D.QUERY_FIELDS.test(f), r.id + ' sends ' + f); });
    });
  });
  assert.strictEqual(D.plan('new', ctx()).length, 16, 'eight services, films and series');
  assert.strictEqual(D.plan('nope', ctx()).length, 0);
});

test('"new on" a service: films of the last half year and series with episodes in the last three weeks, in Romania', function () {
  var reqs = D.plan('pv', ctx()), m = reqs.filter(function (r) { return r.id === 'new:pv:movie'; })[0], t = reqs.filter(function (r) { return r.id === 'new:pv:tv'; })[0];
  assert.strictEqual(m.path, '/discover/movie');
  assert.strictEqual(m.query.watch_region, 'RO');
  assert.strictEqual(m.query.with_watch_providers, '119');
  assert.strictEqual(m.query.with_watch_monetization_types, 'flatrate');
  assert.strictEqual(m.query['primary_release_date.gte'], '2026-05-31');
  assert.strictEqual(m.query['primary_release_date.lte'], TODAY);
  assert.strictEqual(t.query['air_date.gte'], '2026-11-06');
  assert.strictEqual(t.query['air_date.lte'], TODAY);
  assert.ok(/10767/.test(t.query.without_genres), 'no talk shows');
  assert.strictEqual(m.query.language, 'ro-RO');
  // the provider list for Romania adds the ids it names (a service renamed on TMDB keeps working)
  var ids = D.providerIds([{ provider_id: 1899, provider_name: 'Max' }, { provider_id: 9999, provider_name: 'HBO Max' }, { provider_id: 2, provider_name: 'Apple TV' }, { provider_id: 350, provider_name: 'Apple TV Plus' }]);
  assert.deepStrictEqual(ids.hb.sort(function (a, b) { return a - b; }), [384, 1899, 9999]);
  assert.deepStrictEqual(ids.at, [350], 'the Apple TV store is not the Apple TV+ service');
  // Crunchyroll: sold in Romania, asked about in Romania's catalogue; Hulu: the US one
  var roList = [{ provider_id: 9283, provider_name: 'Crunchyroll' }, { provider_id: 1968, provider_name: 'Crunchyroll Amazon Channel' }, { provider_id: 9773, provider_name: 'Sky Showtime' },
    { provider_id: 1789, provider_name: 'SkyShowtime Amazon Channel' }];
  var cr = D.plan('cr', ctx({ ids: D.providerIds(roList) }));
  assert.deepStrictEqual([cr[0].id, cr[0].query.watch_region, cr[0].query.with_watch_providers], ['new:cr:tv', 'RO', '283|9283'], 'a renamed Crunchyroll joins, its Amazon channel does not');
  assert.deepStrictEqual(D.providerIds(roList).sk, [1773, 9773], '"Sky Showtime" is SkyShowtime');
  assert.deepStrictEqual(D.keepProviders(roList).map(function (x) { return x.provider_id; }), [9283, 9773], 'Amazon channels are not kept');
  var hu = D.plan('hu', ctx({ ids: D.providerIds([{ provider_id: 999, provider_name: 'Hulu' }]) }));
  assert.deepStrictEqual([hu[0].id, hu[0].query.watch_region, hu[0].query.with_watch_providers], ['new:hu@US:tv', 'US', '15']);
  assert.strictEqual(D.provider('cr').name, 'Crunchyroll');
  assert.strictEqual(D.plan('hb', ctx({ ids: ids }))[0].query.with_watch_providers, ids.hb.join('|'));
  assert.deepStrictEqual(D.keepProviders([{ provider_id: 8, provider_name: 'Netflix', logo_path: '/x' }, { provider_id: 3, provider_name: 'Google Play Movies' }]), [{ provider_id: 8, provider_name: 'Netflix' }]);
});

test('Apple TV+ (not sold in Romania, so TMDB has nothing for it here): asked in the US catalogue, under its own ids', function () {
  var reqs = D.plan('at', ctx());
  assert.deepStrictEqual(reqs.map(function (r) { return r.id; }), ['new:at@US:tv', 'new:at@US:movie', 'pop:at@US:tv', 'pop:at@US:movie', 'all:at@US:tv', 'all:at@US:movie'], 'not the answers kept from Romania');
  reqs.forEach(function (r) { assert.strictEqual(r.query.watch_region, 'US'); assert.strictEqual(r.query.with_watch_providers, '350'); });
  assert.deepStrictEqual(D.providerIds([{ provider_id: 777, provider_name: 'Apple TV+' }]).at, [350], 'the Romanian list says nothing about it');
  assert.strictEqual(D.plan('pv', ctx())[0].query.watch_region, 'RO');
  var nw = D.plan('new', ctx()).filter(function (r) { return /^new:at/.test(r.id); });
  assert.deepStrictEqual(nw.map(function (r) { return r.query.watch_region; }), ['US', 'US']);
  // "În curând": a second call for the US catalogue; the service of a series found there
  var soon = D.plan('soon', ctx()), us = soon.filter(function (r) { return r.id === 'soon2:tv@US'; })[0], ro = soon.filter(function (r) { return r.id === 'soon2:tv'; })[0];
  assert.strictEqual(us.query.watch_region, 'US'); assert.strictEqual(us.query.with_watch_providers, '8|350|15', 'Netflix, Apple TV+ and Hulu');
  assert.ok(ro.query.with_watch_providers.split('|').indexOf('350') < 0 && ro.query.with_watch_providers.split('|').indexOf('8') < 0 && ro.query.watch_region === 'RO');
  var ids = D.providerIds(null);
  assert.strictEqual(D.parseDetails({ 'watch/providers': { results: { RO: {}, US: { flatrate: [{ provider_id: 350, provider_name: 'Apple TV' }] } } } }, ids).prov, 'at');
  assert.strictEqual(D.parseDetails({ 'watch/providers': { results: { RO: { flatrate: [{ provider_id: 1899, provider_name: 'HBO Max' }] }, US: { flatrate: [{ provider_id: 350, provider_name: 'Apple TV' }] } } } }, ids).prov, 'hb', 'Romania first');
  assert.deepStrictEqual(D.parseDetails({ 'watch/providers': { results: { US: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } } }, ids), { next: null, prov: 'nf' }, 'Netflix: the US catalogue');
  var nfHere = { provider_id: 8, provider_name: 'Netflix' }, huUS = { provider_id: 15, provider_name: 'Hulu' };
  assert.deepStrictEqual(D.parseDetails({ 'watch/providers': { results: { RO: { flatrate: [nfHere] }, US: { flatrate: [huUS] } } } }, ids), { next: null, prov: 'nf', here: 1 }, 'on Netflix here: Netflix, not Hulu in the US');
  assert.strictEqual(D.parseDetails({ 'watch/providers': { results: { RO: { flatrate: [nfHere, { provider_id: 1899, provider_name: 'HBO Max' }] } } } }, ids).prov, 'hb', 'a service sold here first');
  // "Unde îl vezi": Apple TV+ with the country
  var w = D.where({ results: { RO: { buy: [{ provider_id: 2, provider_name: 'Apple TV' }] }, US: { flatrate: [{ provider_id: 350, provider_name: 'Apple TV' }, { provider_id: 386, provider_name: 'Peacock' }] } } }, ids);
  assert.deepStrictEqual(w.sub, [{ name: 'Apple TV+', key: 'at', region: 'US' }]);
  assert.deepStrictEqual(w.buy.map(function (x) { return x.name; }), ['Apple TV']);
  assert.strictEqual(D.where({ results: { US: { flatrate: [{ provider_id: 386, provider_name: 'Peacock' }] } } }, ids), null, 'other US services are not listed');
  assert.deepStrictEqual(D.where({ results: { US: { flatrate: [{ provider_id: 15, provider_name: 'Hulu' }] } } }, ids).sub, [{ name: 'Hulu', key: 'hu', region: 'US' }]);
});

test('"Seriale noi": new series on our services, older series with new episodes, then new series shown anywhere', function () {
  var c = ctx(), reqs = D.plan('series', c), prem = reqs.filter(function (r) { return r.id === 'prem:tv'; })[0], nfPrem = reqs.filter(function (r) { return r.id === 'prem:nf@US:tv'; })[0];
  assert.strictEqual(reqs.length, 17, 'per service: first shown lately, and new episodes (shared with "Nou pe streaming"); one call for anywhere');
  assert.ok(reqs.some(function (r) { return r.id === 'new:nf@US:tv'; }) && reqs.some(function (r) { return r.id === 'prem:at@US:tv' && r.query.watch_region === 'US'; }));
  assert.deepStrictEqual([nfPrem.query.watch_region, nfPrem.query.with_watch_providers, nfPrem.query['first_air_date.gte'], nfPrem.query['first_air_date.lte']], ['US', '8', '2026-09-28', TODAY]);
  assert.strictEqual(prem.query['first_air_date.gte'], '2026-09-28'); assert.strictEqual(prem.query['first_air_date.lte'], TODAY);
  assert.ok(!prem.query.watch_region && /10764/.test(prem.query.without_genres));
  var res = answers('series', c, {
    // a whole season out on Netflix a month ago: no episode in the last three weeks, still a new series on Netflix
    'prem:nf@US:tv': [show(2, 'Slow Burn', '2026-11-08', 90), show(6, 'Binge', '2026-10-28', 120)],
    'prem:at@US:tv': [show(3, 'Pluribus', '2026-11-07', 250), show(7, 'Both', '2026-11-01', 60)],
    'prem:hb:tv': [show(7, 'Both', '2026-11-01', 60)],
    'new:nf@US:tv': [show(1, 'The Night Agent', '2023-03-23', 300), show(2, 'Slow Burn', '2026-11-08', 90)],
    'prem:tv': [show(2, 'Slow Burn', '2026-11-08', 90), show(6, 'Binge', '2026-10-28', 120), show(4, 'Elsewhere', '2026-10-20', 70), show(5, 'Too old', '2026-08-01', 99)]
  });
  var out = D.rows('series', res, c);
  assert.deepStrictEqual(out.rows.map(function (r) { return [r.name, r.ids]; }), [['premieresOn', ['tmt3', 'tmt6', 'tmt2', 'tmt7']], ['returning', ['tmt1']], ['premieres', ['tmt4']]]);
  assert.deepStrictEqual([out.items.tmt6.prov, out.items.tmt6.note], ['nf', 'newSeries'], 'the binge release keeps its service');
  assert.strictEqual(out.items.tmt7.prov, 'hb', 'on HBO Max here and on Apple TV+ in the US: shown with the one from here');
  assert.deepStrictEqual(out.items.tmt4.dsrc, { t: 'premiere', date: '2026-10-20' });
  assert.strictEqual(out.items.tmt4.prov, undefined);
  assert.strictEqual(out.items.tmt4.date, undefined, 'no date badge: it is for coming dates');
});

test('"În curând": the Romanian and the US series together, the most popular ten asked about', function () {
  var c = ctx(), many = [];
  for (var i = 0; i < 9; i++) many.push(show(100 + i, 'RO ' + i, '2020-01-01', 50 + i));
  var res = answers('soon', c, { 'soon2:tv': many.concat([show(200, 'On both', '2019-01-01', 10)]), 'soon2:tv@US': [show(300, 'Apple only', '2021-01-01', 500), show(200, 'On both', '2019-01-01', 10)] });
  var follow = D.followUps('soon', res, c);
  assert.strictEqual(follow.length, 10);
  assert.strictEqual(follow[0].path, '/tv/300', 'the US series by popularity, with the others');
  assert.ok(!follow.some(function (f) { return f.path === '/tv/200'; }), 'the least popular is left out');
  res['tvd:300'] = D.parseDetails({ next_episode_to_air: { air_date: '2026-12-05', season_number: 2, episode_number: 1 }, 'watch/providers': { results: { US: { flatrate: [{ provider_id: 350, provider_name: 'Apple TV' }] } } } }, c.ids);
  var out = D.rows('soon', res, c);
  assert.deepStrictEqual(out.rows[0].ids, ['tmt300']);
  assert.deepStrictEqual([out.items.tmt300.prov, out.items.tmt300.date], ['at', '2026-12-05']);
});

test('"Nou pe streaming": series and films from every service, most popular first, each with its service, once', function () {
  var c = ctx(), res = answers('new', c, {
    'new:nf@US:tv': [show(1, 'The Night Agent', '2023-03-23', 300), show(2, 'Slow Burn', '2026-11-08', 90)],
    'new:at@US:tv': [show(3, 'Slow Horses', '2022-04-01', 200), show(1, 'The Night Agent', '2023-03-23', 300)],
    'new:pv:movie': [movie(10, 'Wicked', '2026-09-01', 150), movie(11, 'No Poster', '2026-09-01', 999, { poster_path: null })],
    'new:hb:movie': [movie(12, 'Dune: Part Two', '2026-07-01', 400)]
  });
  var out = D.rows('new', res, c);
  assert.deepStrictEqual(out.rows.map(function (r) { return r.name; }), ['newShows', 'newMovies']);
  assert.deepStrictEqual(out.rows[0].ids, ['tmt1', 'tmt3', 'tmt2']);
  assert.deepStrictEqual(out.rows[1].ids, ['tmm12', 'tmm10'], 'a title without a poster is left out');
  assert.strictEqual(out.items.tmt1.prov, 'nf');
  assert.strictEqual(out.items.tmt3.prov, 'at');
  assert.deepStrictEqual(out.items.tmt1.dsrc, { t: 'newOn', p: 'nf' });
  assert.strictEqual(out.items.tmt2.note, 'newSeries');
  assert.strictEqual(out.items.tmt1.note, 'newEpisodes');
  assert.strictEqual(out.items.tmm10.note, 'film');
});

test('one service: "Nou pe" and "Populare acum pe", a title only once on the page', function () {
  var c = ctx(), res = answers('nf', c, {
    'new:nf@US:tv': [show(1, 'Wednesday', '2022-11-23', 100)], 'new:nf@US:movie': [movie(20, 'Frankenstein', '2026-11-07', 120)],
    'pop:nf@US:tv': [show(5, 'Squid Game', '2021-09-17', 500), show(1, 'Wednesday', '2022-11-23', 100)], 'pop:nf@US:movie': [movie(21, 'Adolescence', '2025-03-13', 50)]
  });
  var out = D.rows('nf', res, c);
  assert.deepStrictEqual(out.rows.map(function (r) { return [r.name, r.p, r.ids]; }), [['newOn', 'nf', ['tmm20', 'tmt1']], ['popularOn', 'nf', ['tmt5', 'tmm21']]]);
  assert.deepStrictEqual(out.items.tmt5.dsrc, { t: 'on', p: 'nf' });
});

test('"În curând": films coming to cinemas and series with a new episode on a service, by date', function () {
  var c = ctx(), res = answers('soon', c, {
    'cin:soon': [movie(30, 'Avatar: Fire and Ash', '2026-12-19', 300), movie(31, 'Already out', '2026-11-20', 400), movie(32, 'The Bride!', '2027-03-06', 80)],
    'soon2:tv@US': [show(40, 'Stranger Things', '2016-07-15', 500)], 'soon2:tv': [show(41, 'The Rookie', '2018-10-16', 90), show(42, 'Nothing known', '2020-01-01', 10)],
    'cin:now': [movie(50, 'Zootopia 2', '2026-11-26', 200)]
  });
  var follow = D.followUps('soon', res, c);
  assert.deepStrictEqual(follow.map(function (f) { return f.path; }), ['/tv/40', '/tv/41', '/tv/42']);
  assert.strictEqual(follow[0].query.append_to_response, 'watch/providers');
  var ids = c.ids;
  res[follow[0].id] = D.parseDetails({ next_episode_to_air: { air_date: '2026-12-25', season_number: 5, episode_number: 5 }, 'watch/providers': { results: { RO: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] }, US: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } } }, ids);
  res[follow[1].id] = D.parseDetails({ next_episode_to_air: { air_date: '2027-01-07', season_number: 8, episode_number: 1 }, 'watch/providers': { results: { RO: { flatrate: [{ provider_id: 1899, provider_name: 'HBO Max' }, { provider_id: 337, provider_name: 'Disney Plus' }] } } } }, ids);
  res[follow[2].id] = D.parseDetails({ next_episode_to_air: null }, ids);
  var out = D.rows('soon', res, c);
  assert.deepStrictEqual(out.rows.map(function (r) { return r.name; }), ['soon', 'inCinema']);
  assert.deepStrictEqual(out.rows[0].ids, ['tmm30', 'tmt40', 'tmt41', 'tmm32'], 'by date; past films and series without a date are left out');
  assert.strictEqual(out.items.tmm30.date, '2026-12-19');
  assert.strictEqual(out.items.tmm30.prov, 'cin');
  assert.deepStrictEqual(out.items.tmt40.dsrc, { t: 'episodeOn', p: 'nf', here: 1, date: '2026-12-25', s: 5, e: 5 }, 'on Netflix here: plain "Netflix"');
  assert.strictEqual(out.items.tmt41.prov, 'hb');
  assert.deepStrictEqual(out.items.tmt41.note, { s: 8 }, 'first episode of a season: "Sezonul 8"');
  assert.strictEqual(out.items.tmt40.note, 'newEpisodes');
});

test('the other categories: popular this week, in cinemas, top rated, hidden gems', function () {
  var c = ctx();
  var pop = D.rows('pop', answers('pop', c, { 'trend:movie': [movie(1, 'A', '2026-01-01', 1)], 'trend:tv': [show(2, 'B', '2026-01-01', 1)] }), c);
  assert.deepStrictEqual(pop.rows.map(function (r) { return r.name; }), ['trendMovies', 'trendShows']);
  assert.strictEqual(pop.items.tmm1.dsrc.t, 'popular');
  var cin = D.rows('cin', answers('cin', c, { 'cin:now': [movie(3, 'C', '2026-11-20', 5)], 'cin:soon': [movie(4, 'D', '2026-12-05', 5)] }), c);
  assert.deepStrictEqual(cin.rows.map(function (r) { return r.name; }), ['inCinema', 'cinemaSoon']);
  assert.deepStrictEqual(cin.items.tmm4.dsrc, { t: 'cinemaOn', p: 'cin', date: '2026-12-05' });
  var top = D.rows('top', answers('top', c, { 'top:movie': [movie(5, 'E', '1994-01-01', 5)], 'top:tv': [show(6, 'F', '2008-01-01', 5)] }), c);
  assert.deepStrictEqual(top.rows.map(function (r) { return r.name; }), ['topMovies', 'topShows']);
  var gems = D.plan('gems', c);
  assert.ok(+gems[0].query['vote_count.lte'] > +gems[0].query['vote_count.gte']);
  assert.strictEqual(D.rows('gems', {}, c).rows.length, 0, 'nothing answered: no rows');
});

test('anime from TMDB lists are kept as anime; adult titles never', function () {
  var c = ctx(), res = answers('pop', c, { 'trend:tv': [show(7, 'Frieren', '2023-09-29', 50, { genre_ids: [16, 18], original_language: 'ja', origin_country: ['JP'] }), show(8, 'X', '2020-01-01', 99, { adult: true })] });
  var out = D.rows('pop', res, c);
  assert.strictEqual(out.items.tmt7.kind, 'anime');
  assert.ok(!out.items.tmt8);
});

test('where to watch in Romania: subscription, free, then buy or rent, with the services\' usual names', function () {
  var w = D.where({ results: { US: { flatrate: [{ provider_id: 386, provider_name: 'Peacock' }] }, RO: {
    flatrate: [{ provider_id: 350, provider_name: 'Apple TV Plus', display_priority: 3 }, { provider_id: 8, provider_name: 'Netflix', display_priority: 1 }],
    buy: [{ provider_id: 2, provider_name: 'Apple TV', display_priority: 2 }, { provider_id: 3, provider_name: 'Google Play Movies', display_priority: 4 }],
    rent: [{ provider_id: 2, provider_name: 'Apple TV', display_priority: 2 }]
  } } }, D.providerIds(null));
  assert.deepStrictEqual(w.sub.map(function (x) { return [x.name, x.key]; }), [['Netflix', 'nf'], ['Apple TV+', 'at']]);
  assert.deepStrictEqual(w.buy.map(function (x) { return x.name; }), ['Apple TV', 'Google Play']);
  assert.deepStrictEqual(w.free, []);
  var fr = D.where({ results: { RO: { free: [{ provider_id: 300, provider_name: 'Pluto TV' }], ads: [{ provider_id: 300, provider_name: 'Pluto TV' }] } } }, D.providerIds(null));
  assert.deepStrictEqual([fr.sub, fr.free.map(function (x) { return x.name; }), fr.buy], [[], ['Pluto TV'], []], 'free services are not "with a subscription"');
  assert.strictEqual(D.where({ results: { US: {} } }, D.providerIds(null)), null);
  assert.strictEqual(D.where(null), null);
});

test('dates on the badges, in the TV\'s language', function () {
  assert.strictEqual(D.dayMonth('2026-12-19', 'ro'), '19 dec');
  assert.strictEqual(D.dayMonth('2026-12-19', 'ro', true), '19 decembrie');
  assert.strictEqual(D.dayMonth('2027-01-07', 'en'), 'Jan 7');
  assert.strictEqual(D.dayMonth('2027-01-07', 'en', true), 'January 7');
  assert.strictEqual(D.dayMonth('nope', 'ro'), '');
  assert.strictEqual(D.addDays('2026-12-31', 1), '2027-01-01');
});

test('Netflix: the US catalogue (the household knows the Romanian one); "Unde îl vezi" still says when it is on Netflix here', function () {
  var reqs = D.plan('nf', ctx({ ids: D.providerIds([{ provider_id: 1796, provider_name: 'Netflix' }]) }));
  assert.deepStrictEqual(reqs.map(function (r) { return r.id; }), ['new:nf@US:tv', 'new:nf@US:movie', 'pop:nf@US:tv', 'pop:nf@US:movie', 'all:nf@US:tv', 'all:nf@US:movie'], 'not the answers kept from Romania');
  reqs.forEach(function (r) { assert.strictEqual(r.query.watch_region, 'US'); assert.strictEqual(r.query.with_watch_providers, '8', 'not the ids of Romania\'s list'); });
  assert.strictEqual(D.regionOf('nf'), 'US');
  D.plan('new', ctx()).concat(D.plan('series', ctx())).forEach(function (r) { if (/^(new|prem):nf/.test(r.id)) assert.strictEqual(r.query.watch_region, 'US', r.id); });
  var ids = D.providerIds(null), nf = { provider_id: 8, provider_name: 'Netflix' };
  assert.deepStrictEqual(D.where({ results: { US: { flatrate: [nf] } } }, ids).sub, [{ name: 'Netflix', key: 'nf', region: 'US' }], 'only in the US: "Netflix (SUA)"');
  assert.deepStrictEqual(D.where({ results: { RO: { flatrate: [nf] }, US: { flatrate: [nf] } } }, ids).sub, [{ name: 'Netflix', key: 'nf' }], 'on Netflix here: plain "Netflix", once');
  assert.deepStrictEqual(D.where({ results: { RO: { flatrate: [nf] } } }, ids).sub, [{ name: 'Netflix', key: 'nf' }]);
});

test('Netflix from the US in the mixed rows and "Unde îl vezi": a service from here wins, Netflix here is never "(SUA)"', function () {
  var c = ctx(), res = answers('new', c, { 'new:nf@US:tv': [show(1, 'Both', '2024-01-01', 300), show(2, 'US only', '2024-01-01', 100)], 'new:pv:tv': [show(1, 'Both', '2024-01-01', 300)] });
  var out = D.rows('new', res, c);
  assert.deepStrictEqual([out.items.tmt1.prov, out.items.tmt2.prov], ['pv', 'nf']);
  // Netflix sixth of the Romanian services (only five are shown): still not added again as "Netflix (SUA)"
  var ro = [119, 337, 1899, 1773, 283].map(function (id, i) { return { provider_id: id, provider_name: 'S' + id, display_priority: i }; }).concat([{ provider_id: 8, provider_name: 'Netflix', display_priority: 9 }]);
  var w = D.where({ results: { RO: { flatrate: ro }, US: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } }, D.providerIds(null));
  assert.strictEqual(w.sub.length, 5);
  assert.ok(!w.sub.some(function (x) { return x.region; }));
});

test('a genre: the /discover calls ask for it under ids of their own; "Populare" and "Top" come from /discover; cinema lists stay', function () {
  var recs = require('../src/recs.js');
  assert.strictEqual(D.GENRES.length, 13);
  assert.strictEqual(D.genre('nope'), null);
  var c = ctx({ genre: 'mys' });
  var nf = D.plan('nf', c);
  assert.deepStrictEqual(nf.map(function (r) { return r.id; }), ['new:nf@US:tv#mys', 'new:nf@US:movie#mys', 'pop:nf@US:tv#mys', 'pop:nf@US:movie#mys', 'all:nf@US:tv#mys', 'all:nf@US:movie#mys']);
  nf.forEach(function (r) { assert.strictEqual(r.query.with_genres, '9648'); assert.strictEqual(r.query.watch_region, 'US'); });
  assert.ok(!D.plan('nf', ctx()).some(function (r) { return r.query.with_genres; }), 'no genre: as before');
  var act = D.plan('new', ctx({ genre: 'act' }));
  assert.strictEqual(act.length, 16);
  assert.strictEqual(act.filter(function (r) { return r.type === 'movie'; })[0].query.with_genres, '28|12', 'action or adventure');
  assert.strictEqual(act.filter(function (r) { return r.type === 'tv'; })[0].query.with_genres, '10759', 'the series genre');
  var pop = D.plan('pop', c);
  assert.deepStrictEqual(pop.map(function (r) { return [r.id, r.path, r.query.sort_by]; }), [['trend:movie#mys', '/discover/movie', 'popularity.desc'], ['trend:tv#mys', '/discover/tv', 'popularity.desc']]);
  var top = D.plan('top', c);
  assert.deepStrictEqual(top.map(function (r) { return [r.id, r.path, r.query.sort_by]; }), [['top:movie#mys', '/discover/movie', 'vote_average.desc'], ['top:tv#mys', '/discover/tv', 'vote_average.desc']]);
  assert.ok(+top[0].query['vote_count.gte'] >= 1000 && /10767/.test(top[1].query.without_genres));
  var cin = D.plan('cin', c);
  assert.deepStrictEqual(cin.map(function (r) { return [r.id, r.path, r.query.region, r.query.with_release_type, r.query['release_date.gte'], r.query['release_date.lte']]; }),
    [['cin:now#mys', '/discover/movie', 'RO', '2|3', '2026-10-16', TODAY], ['cin:soon#mys', '/discover/movie', 'RO', '2|3', '2026-11-28', '2027-03-27']], 'cinema in Romania, by release date');
  var soon = D.plan('soon', c).map(function (r) { return r.id; });
  assert.deepStrictEqual(soon, ['cin:soon#mys', 'soon2:tv#mys', 'soon2:tv@US#mys', 'cin:now#mys']);
  // every genre, every category: only allowed paths and fields, the language kept
  D.GENRES.forEach(function (g) {
    D.CHIPS.forEach(function (k) {
      D.plan(k, ctx({ genre: g.key })).forEach(function (r) {
        assert.ok(recs.tmdbPathOk(r.path), r.id);
        Object.keys(r.query).forEach(function (f) { assert.ok(D.QUERY_FIELDS.test(f), r.id + ' sends ' + f); });
        assert.strictEqual(r.query.language, 'ro-RO', r.id);
        if (/^\/discover\//.test(r.path)) assert.ok(r.query.with_genres, r.id + ' without the genre');
      });
    });
  });
});

test('a genre for films only (horror, romance): no series calls; "Seriale noi" has nothing to ask', function () {
  var c = ctx({ genre: 'horror' });
  assert.ok(D.plan('nf', c).every(function (r) { return r.type === 'movie' && r.query.with_genres === '27'; }));
  assert.strictEqual(D.plan('nf', c).length, 3, 'new, popular and all: films only');
  assert.strictEqual(D.plan('series', c).length, 0);
  assert.deepStrictEqual(D.plan('soon', c).map(function (r) { return r.id; }), ['cin:soon#horror', 'cin:now#horror']);
  assert.deepStrictEqual(D.rows('series', {}, c).rows, []);
});

test('a genre: rows read its answers and keep only titles of the genre; "popular now" instead of this week', function () {
  var c = ctx({ genre: 'mys', today: TODAY });
  var res = answers('cin', c, {
    'cin:now#mys': [movie(1, 'Knives Out 3', '2026-11-20', 50, { genre_ids: [35, 80, 9648] }), movie(2, 'Zootopia 2', '2026-11-26', 200, { genre_ids: [16, 35] })],
    'cin:soon#mys': [movie(3, 'Mystery soon', '2026-12-20', 10, { genre_ids: [9648] })]
  });
  var out = D.rows('cin', res, c);
  assert.deepStrictEqual(out.rows.map(function (r) { return [r.name, r.ids]; }), [['inCinema', ['tmm1']], ['cinemaSoon', ['tmm3']]]);
  // a service: the genre's answers, not the ones without a genre
  var nf = {}; nf['new:nf@US:tv#mys'] = D.parse({ type: 'tv' }, { results: [show(5, 'Dark', '2017-12-01', 90, { genre_ids: [80, 18, 9648, 10765] })] });
  nf['new:nf@US:tv'] = D.parse({ type: 'tv' }, { results: [show(6, 'Not asked for the genre', '2024-01-01', 900, { genre_ids: [9648] })] });
  var page = D.rows('nf', nf, c);
  assert.deepStrictEqual(page.rows.map(function (r) { return r.ids; }), [['tmt5']]);
  // a series of a TV-only genre id folded into the film ones (Action & Adventure → action, adventure)
  var act = {}; act['trend:tv#act'] = D.parse({ type: 'tv' }, { results: [show(7, 'Reacher', '2022-02-04', 80, { genre_ids: [10759, 80] })] });
  var popAct = D.rows('pop', act, ctx({ genre: 'act' }));
  assert.deepStrictEqual(popAct.rows.map(function (r) { return [r.name, r.ids]; }), [['popShows', ['tmt7']]]);
  assert.strictEqual(popAct.items.tmt7.dsrc.t, 'popularNow');
  assert.strictEqual(D.rows('pop', answers('pop', ctx(), { 'trend:tv': [show(9, 'X', '2020-01-01', 1)] }), ctx()).rows[0].name, 'trendShows', 'no genre: this week\'s');
  // "În curând": the series asked for the genre, their details shared
  var s = {}; s['soon2:tv#mys'] = D.parse({ type: 'tv' }, { results: [show(8, 'Mystery show', '2020-01-01', 10, { genre_ids: [9648] })] });
  var f = D.followUps('soon', s, c);
  assert.deepStrictEqual(f.map(function (x) { return x.id; }), ['tvd:8']);
  s['tvd:8'] = { next: { date: '2026-12-02', s: 2, e: 3 }, prov: 'pv' };
  assert.deepStrictEqual(D.rows('soon', s, c).rows[0].ids, ['tmt8']);
});

test('"Încarcă mai multe": the next pages of only that row\'s calls, read as one list after the first page', function () {
  var base = D.plan('top', ctx()), more = D.plan('top', ctx({ more: { topMovies: 3 } }));
  var extra = more.filter(function (r) { return /~p\d+$/.test(r.id); });
  assert.deepStrictEqual(extra.map(function (r) { return r.id; }).sort(), base.filter(function (r) { return /^top:movie/.test(r.id); })
    .reduce(function (a, r) { return a.concat([r.id + '~p2', r.id + '~p3']); }, []).sort());
  extra.forEach(function (r) { assert.ok(r.query.page === 2 || r.query.page === 3); assert.ok(D.QUERY_FIELDS.test('page')); });
  assert.strictEqual(D.plan('top', ctx({ more: { topMovies: 99 } })).filter(function (r) { return /~p/.test(r.id); }).length,
    base.filter(function (r) { return /^top:movie/.test(r.id); }).length * (D.MAX_PAGES - 1), 'never past MAX_PAGES');
  assert.strictEqual(D.plan('top', ctx({ more: { nope: 3 } })).length, base.length, 'an unknown row asks nothing more');
  var id = base.filter(function (r) { return /^top:movie/.test(r.id); })[0];
  var byId = {}; byId[id.id] = [movie(1, 'A', '2020-01-01', 9)]; byId[id.id + '~p2'] = [movie(2, 'B', '2020-01-01', 8)];
  var res = {}; more.forEach(function (r) { res[r.id] = D.parse(r, { results: byId[r.id] || [] }); });
  var out = D.rows('top', res, ctx({ more: { topMovies: 3 } })), list = out.rows || out;
  var row = list.filter(function (r) { return r.name === 'topMovies'; })[0];
  assert.ok(row, 'topMovies row');
  assert.strictEqual(row.ids.length, 2, 'page 1 and page 2 in one row: ' + row.ids);
});

test('"Toate pe X": the whole catalogue of a service, films and/or series, in the order chosen, with how many titles TMDB has', function () {
  // the calls: no vote or date limits for the most popular, one id per order (kept apart), the type picks the calls
  var all = D.plan('pv', ctx()).filter(function (r) { return /^all:/.test(r.id); });
  assert.deepStrictEqual(all.map(function (r) { return r.id; }), ['all:pv:tv', 'all:pv:movie']);
  all.forEach(function (r) {
    assert.strictEqual(r.path, '/discover/' + r.type); assert.strictEqual(r.query.sort_by, 'popularity.desc');
    assert.strictEqual(r.query.watch_region, 'RO'); assert.strictEqual(r.query.with_watch_providers, '119'); assert.strictEqual(r.query.with_watch_monetization_types, 'flatrate');
    assert.ok(!r.query['vote_count.gte'] && !r.query.without_genres && !r.query['air_date.gte'], 'everything on the service');
  });
  function q(type, sort) { return D.plan('nf', ctx({ all: { type: type, sort: sort } })).filter(function (r) { return /^all:/.test(r.id); }); }
  assert.deepStrictEqual(q('movie', 'pop').map(function (r) { return r.id; }), ['all:nf@US:movie']);
  assert.deepStrictEqual(q('tv', 'new').map(function (r) { return r.id; }), ['all:nf@US:tv!new']);
  var nw = q('all', 'new');
  assert.deepStrictEqual(nw.map(function (r) { return [r.query.sort_by, r.query['first_air_date.lte'] || r.query['primary_release_date.lte']]; }), [['first_air_date.desc', TODAY], ['primary_release_date.desc', TODAY]], 'nothing not out yet');
  assert.deepStrictEqual(q('all', 'top').map(function (r) { return [r.query.sort_by, r.query['vote_count.gte']]; }), [['vote_average.desc', 100], ['vote_average.desc', 300]]);
  assert.deepStrictEqual(q('all', 'az').map(function (r) { return r.query.sort_by; }), ['name.asc', 'title.asc']);
  assert.deepStrictEqual(D.allOpts({ all: { type: 'x', sort: 'y' } }), { type: 'all', sort: 'pop' }, 'unknown choices: the defaults');
  var hor = ctx({ genre: 'horror', all: { type: 'tv', sort: 'pop' } });
  assert.deepStrictEqual(D.allOpts(hor).type, 'movie', 'series picked, then a genre for films only: its films');
  assert.deepStrictEqual(D.plan('nf', hor).filter(function (r) { return /^all:/.test(r.id); }).map(function (r) { return r.id; }), ['all:nf@US:movie#horror']);
  q('all', 'az').concat(q('all', 'new'), q('all', 'top')).forEach(function (r) { Object.keys(r.query).forEach(function (f) { assert.ok(D.QUERY_FIELDS.test(f), f); }); });
  // the row: films and series together, in the order chosen, with the count; one type: no film/series note
  var c = ctx(), res = answers('pv', c, {
    'all:pv:tv': [show(1, 'Bosch', '2014-02-06', 40), show(2, 'Andor', '2022-09-21', 90)],
    'all:pv:movie': [movie(3, 'Cinderella', '2021-09-03', 60), movie(2, 'Same id other type', '2020-01-01', 10)]
  });
  res['n:all:pv:tv'] = 1200; res['n:all:pv:movie'] = 3400;
  res['pop:pv:tv'] = D.parse({ type: 'tv' }, { results: [show(1, 'Bosch', '2014-02-06', 40)] });
  var row = D.rows('pv', res, c).rows.filter(function (r) { return r.name === 'allOn'; })[0], items = D.rows('pv', res, c).items;
  assert.deepStrictEqual(row.ids, ['tmt2', 'tmm3', 'tmt1', 'tmm2'], 'most popular first; a title in "Populare acum" too is listed here as well');
  assert.deepStrictEqual(D.rows('pv', res, c).rows.filter(function (r) { return r.name === 'popularOn'; })[0].ids, ['tmt1']);
  assert.strictEqual(row.total, 4600); assert.strictEqual(row.p, 'pv');
  assert.strictEqual(items.tmt2.note, 'series'); assert.strictEqual(items.tmm3.note, 'film'); assert.deepStrictEqual(items.tmm3.dsrc, { t: 'on', p: 'pv' });
  function order(sort) { var cc = ctx({ all: { type: 'all', sort: sort } }), r2 = {}; Object.keys(res).forEach(function (k) { r2[k.replace(/^(n:)?(all:pv:(tv|movie))$/, function (m0, n, id) { return (n || '') + id + (sort === 'pop' ? '' : '!' + sort); })] = res[k]; }); return D.rows('pv', r2, cc).rows.filter(function (r) { return r.name === 'allOn'; })[0].ids; }
  assert.deepStrictEqual(order('new'), ['tmt2', 'tmm3', 'tmm2', 'tmt1']);
  assert.deepStrictEqual(order('az'), ['tmt2', 'tmt1', 'tmm3', 'tmm2']);
  var one = ctx({ all: { type: 'tv', sort: 'pop' } }), r1 = D.rows('pv', { 'all:pv:tv': res['all:pv:tv'], 'n:all:pv:tv': 1200 }, one);
  assert.strictEqual(r1.rows[0].name, 'allOn'); assert.strictEqual(r1.rows[0].total, 1200); assert.strictEqual(r1.items.tmt2.note, null);
  assert.strictEqual(D.rows('pv', { 'all:pv:tv': res['all:pv:tv'] }, one).rows[0].total, undefined, 'no count known: none shown');
  // further pages: up to 50 for "Toate", 10 for the other lists
  assert.strictEqual(D.maxPages('allOn'), 50); assert.strictEqual(D.maxPages('popularOn'), 10);
  var paged = D.plan('pv', ctx({ more: { allOn: 60 } })).filter(function (r) { return /^all:pv:tv/.test(r.id); });
  assert.strictEqual(paged.length, 50); assert.strictEqual(paged[49].query.page, 50);
});
