/* "Pentru tine", "Descoperă" and "Lista mea" on the TV app, against a fake TMDB and AniList (no internet, no stick):
 *   - nothing is asked when the app starts, only when the page is opened, and a video starting stops the work;
 *   - nothing on the stick, nothing watched (even a title whose files are gone) is suggested;
 *   - the list: add, the count in the menu, remove, a title put on the stick leaves it by itself;
 *   - "Nu mă interesează", "Mai multe" (film and series), a key TMDB refuses, no key at all;
 *   - titles in English, text in Romanian;
 *   - "Descoperă": categories asked only when opened, services on the cards, what is on the stick, "În curând" by date,
 *     "Unde îl vezi", answers kept, a video stopping the work.
 * Usage: node tools/dev/e2e-recs.js [outDir]   (screenshots of each step go to outDir) */
'use strict';
var fs = require('fs'), path = require('path'), http = require('http');
var out = process.argv[2] || path.join(__dirname, '../../dist/e2e-recs');
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
var failed = 0, step = 0;
function check(ok, what) { step++; console.log((ok ? 'ok ' : 'FAIL ') + step + ' - ' + what); if (!ok) { failed++; process.exitCode = 1; } }

// ---------- the fake TMDB ----------
var KEY = 'e2efake0123456789abcdef01234567';
var G = { 28: 'Acțiune', 12: 'Aventură', 18: 'Dramă', 80: 'Crimă', 878: 'SF', 53: 'Thriller', 9648: 'Mister', 10765: 'SF și fantezie', 14: 'Fantezie', 35: 'Comedie', 37: 'Western' };
function M(id, title, year, g, vote, ro, extra) { return Object.assign({ id: id, title: title, original_title: title, release_date: year + '-05-01', genre_ids: g, vote_average: vote, vote_count: 9000, overview: ro || '' }, extra || {}); }
function T(id, name, year, g, vote, ro, extra) { return Object.assign({ id: id, name: name, original_name: name, first_air_date: year + '-01-20', genre_ids: g, vote_average: vote, vote_count: 6000, overview: ro || '', origin_country: ['US'] }, extra || {}); }
var MOVIES = [
  M(157336, 'Interstellar', 2014, [12, 18, 878], 8.4, 'Un grup de exploratori trece printr-o gaură de vierme ca să găsească o nouă casă pentru omenire, în timp ce Pământul moare încet.', { runtime: 169, director: 'Christopher Nolan', cast: ['Matthew McConaughey', 'Anne Hathaway', 'Jessica Chastain', 'Michael Caine'] }),
  M(1124, 'The Prestige', 2006, [18, 9648, 878], 8.2, 'Doi magicieni rivali din Londra secolului XIX se întrec în trucuri tot mai periculoase, până la obsesie.', { runtime: 130, director: 'Christopher Nolan', cast: ['Hugh Jackman', 'Christian Bale', 'Scarlett Johansson'] }),
  M(577922, 'Tenet', 2020, [28, 53, 878], 7.2, 'Un agent învață să inverseze curgerea timpului ca să oprească un război care vine din viitor.', { runtime: 150, director: 'Christopher Nolan', cast: ['John David Washington', 'Robert Pattinson', 'Elizabeth Debicki'] }),
  M(11324, 'Shutter Island', 2010, [18, 53, 9648], 8.2, 'Doi agenți federali investighează dispariția unei paciente dintr-un spital de psihiatrie aflat pe o insulă izolată.', { runtime: 138, director: 'Martin Scorsese', cast: ['Leonardo DiCaprio', 'Mark Ruffalo', 'Ben Kingsley'] }),
  M(603, 'The Matrix', 1999, [28, 878], 8.2, 'Un hacker află că lumea în care trăiește e o simulare.'),
  M(77, 'Memento', 2000, [9648, 53], 8.2, 'Un bărbat care nu-și mai poate forma amintiri noi își caută ucigașul soției cu ajutorul unor bilețele și tatuaje.', { runtime: 113, director: 'Christopher Nolan', cast: ['Guy Pearce', 'Carrie-Anne Moss'] }),
  M(155, 'The Dark Knight', 2008, [18, 28, 80, 53], 8.5, 'Batman, Gordon și Harvey Dent încearcă să curețe Gotham-ul, dar Jokerul aruncă orașul în haos.', { runtime: 152, director: 'Christopher Nolan', cast: ['Christian Bale', 'Heath Ledger', 'Aaron Eckhart'], collection: 'The Dark Knight – colecția' }),
  M(45612, 'Source Code', 2011, [53, 9648, 878], 7.3, '', { runtime: 93, director: 'Duncan Jones', cast: ['Jake Gyllenhaal', 'Michelle Monaghan'], en: 'A soldier wakes up in the body of a stranger on a commuter train, eight minutes before it explodes.' }),
  M(59967, 'Looper', 2012, [28, 53, 878], 6.9, 'Un asasin care ucide oameni trimiși din viitor ajunge față în față cu el însuși, mai bătrân.', { runtime: 119, director: 'Rian Johnson', cast: ['Joseph Gordon-Levitt', 'Bruce Willis', 'Emily Blunt'] }),
  M(137113, 'Edge of Tomorrow', 2014, [28, 878], 7.6, 'Un ofițer prins într-o buclă a timpului retrăiește aceeași zi de luptă cu extratereștrii, de fiecare dată mai pregătit.', { runtime: 113, director: 'Doug Liman', cast: ['Tom Cruise', 'Emily Blunt'] }),
  M(329865, 'Arrival', 2016, [18, 878, 9648], 7.6, 'O lingvistă încearcă să înțeleagă limba unor extratereștri ajunși pe Pământ, înainte ca lumea să intre în război.', { runtime: 116, director: 'Denis Villeneuve', cast: ['Amy Adams', 'Jeremy Renner', 'Forest Whitaker'] }),
  M(693134, 'Dune: Partea a doua', 2024, [878, 12], 8.1, 'Paul Atreides se aliază cu Chani și fremenii ca să se răzbune pe cei care i-au distrus familia.', { original_title: 'Dune: Part Two', runtime: 167, director: 'Denis Villeneuve', cast: ['Timothée Chalamet', 'Zendaya', 'Rebecca Ferguson', 'Javier Bardem'], collection: 'Dune – colecția' }),
  M(335984, 'Blade Runner 2049', 2017, [878, 18], 7.6, 'Un tânăr blade runner descoperă un secret îngropat de mult, care îl duce pe urmele lui Rick Deckard.', { runtime: 164, director: 'Denis Villeneuve', cast: ['Ryan Gosling', 'Harrison Ford', 'Ana de Armas'] })
];
var SHOWS = [
  T(60059, 'Better Call Saul', 2015, [80, 18], 8.7, 'Cu șase ani înainte să-l cunoască pe Walter White, avocatul Jimmy McGill încearcă să-și facă un nume în Albuquerque.', { seasons: [10, 10, 10, 10, 10, 13], status: 'Ended', creators: ['Vince Gilligan', 'Peter Gould'], cast: ['Bob Odenkirk', 'Rhea Seehorn', 'Jonathan Banks'] }),
  T(69740, 'Ozark', 2017, [80, 18], 8.2, 'Un consilier financiar își mută familia în munții Ozark ca să spele bani pentru un cartel mexican.', { seasons: [10, 10, 14], status: 'Ended', creators: ['Bill Dubuque', 'Mark Williams'], cast: ['Jason Bateman', 'Laura Linney', 'Julia Garner'] }),
  T(63351, 'Narcos', 2015, [80, 18], 8.1, 'Povestea adevărată a lui Pablo Escobar și a agenților DEA care l-au vânat.', { seasons: [10, 10, 10], status: 'Ended', creators: ['Chris Brancato', 'Carlo Bernard'], cast: ['Wagner Moura', 'Pedro Pascal', 'Boyd Holbrook'] }),
  T(67744, 'Mindhunter', 2017, [80, 18], 8.4, 'Doi agenți FBI intervievează criminali în serie ca să înțeleagă cum gândesc.', { seasons: [10, 9], status: 'Canceled', creators: ['Joe Penhall'], cast: ['Jonathan Groff', 'Holt McCallany', 'Anna Torv'] }),
  T(1398, 'The Sopranos', 1999, [18, 80], 8.6, 'Tony Soprano conduce o familie mafiotă din New Jersey și merge, în secret, la psihiatru.', { seasons: [13, 13, 13, 13, 13, 21], status: 'Ended', creators: ['David Chase'], cast: ['James Gandolfini', 'Edie Falco', 'Lorraine Bracco'] }),
  T(1438, 'The Wire', 2002, [80, 18], 8.6, 'Traficul de droguri din Baltimore, văzut deopotrivă de polițiști și de traficanți.', { seasons: [13, 12, 12, 13, 10], status: 'Ended', creators: ['David Simon'], cast: ['Dominic West', 'Idris Elba', 'Lance Reddick'] }),
  T(60574, 'Peaky Blinders', 2013, [18, 80], 8.5, 'Familia Shelby conduce o bandă din Birminghamul de după Primul Război Mondial.', { seasons: [6, 6, 6, 6, 6, 6], status: 'Ended', creators: ['Steven Knight'], cast: ['Cillian Murphy', 'Paul Anderson', 'Helen McCrory'] }),
  T(46648, 'True Detective', 2014, [18, 80, 9648], 8.3, 'Fiecare sezon, alți detectivi și o altă crimă care îi schimbă pentru totdeauna.', { seasons: [8, 8, 8, 6], status: 'Returning Series', creators: ['Nic Pizzolatto'], cast: ['Matthew McConaughey', 'Woody Harrelson'] }),
  T(60622, 'Fargo', 2014, [80, 18], 8.3, 'Crime mărunte care scapă de sub control în vestul mijlociu înzăpezit al Americii.', { seasons: [10, 10, 10, 11, 10], status: 'Returning Series', creators: ['Noah Hawley'], cast: ['Billy Bob Thornton', 'Martin Freeman'] }),
  T(693, 'Desperate Housewives', 2004, [35, 18, 9648], 7.9, 'Vecinele de pe Wisteria Lane.'),
  T(70523, 'Dark', 2017, [80, 18, 9648, 10765], 8.4, 'Dispariția a doi copii scoate la iveală legăturile a patru familii dintr-un orășel german.'),
  T(90669, '1899', 2022, [18, 9648, 10765], 7.4, 'Emigranți europeni pe un vapor spre New York dau peste un alt vapor, dispărut de luni de zile.', { seasons: [8], status: 'Canceled', creators: ['Baran bo Odar', 'Jantje Friese'], cast: ['Emily Beecham', 'Andreas Pietschmann'] }),
  T(66732, 'Stranger Things', 2016, [18, 10765, 9648], 8.6, 'Când un băiat dispare, prietenii lui, familia și poliția dau peste forțe supranaturale și experimente secrete.', { seasons: [8, 9, 8, 9, 8], status: 'Ended', creators: ['Matt Duffer', 'Ross Duffer'], cast: ['Millie Bobby Brown', 'Winona Ryder', 'David Harbour'] }),
  T(95396, 'Severance', 2022, [18, 9648, 10765], 8.4, 'Angajații unei firme își despart, printr-o operație, amintirile de la muncă de cele de acasă.', { seasons: [9, 10], status: 'Returning Series', creators: ['Dan Erickson'], cast: ['Adam Scott', 'Britt Lower', 'Patricia Arquette'] }),
  T(42009, 'Black Mirror', 2011, [10765, 18, 53], 8.3, 'Povești de sine stătătoare despre partea întunecată a tehnologiei.', { seasons: [3, 3, 6, 6, 3, 5, 6], status: 'Returning Series', creators: ['Charlie Brooker'], cast: ['Bryce Dallas Howard', 'Jesse Plemons'] }),
  T(54344, 'The Leftovers', 2014, [18, 9648, 10765], 7.9, 'Trei ani după ce 2% din oameni au dispărut fără urmă, cei rămași încearcă să-și continue viața.', { seasons: [10, 10, 8], status: 'Ended', creators: ['Damon Lindelof', 'Tom Perrotta'], cast: ['Justin Theroux', 'Carrie Coon'] }),
  T(62560, 'Mr. Robot', 2015, [80, 18, 9648], 8.5, 'Un programator anxios e recrutat de un hacker misterios ca să distrugă cea mai mare firmă din lume.', { seasons: [10, 12, 10, 13], status: 'Ended', creators: ['Sam Esmail'], cast: ['Rami Malek', 'Christian Slater', 'Carly Chaikin'] }),
  T(1396, 'Breaking Bad', 2008, [18, 80], 8.9, 'Un profesor de chimie bolnav de cancer începe să facă metamfetamină.'),
  T(31910, 'Naruto Shippūden', 2007, [16, 10759], 8.5, 'Naruto se întoarce după doi ani de antrenament.', { origin_country: ['JP'], original_language: 'ja' })
];
var REC = {
  'movie/27205': [157336, 1124, 577922, 11324, 603, 77, 155, 45612, 59967, 137113, 329865, 693134, 335984],
  'tv/1396': [60059, 69740, 63351, 67744, 1398, 1438, 60574, 693, 70523, 46648, 60622],
  'tv/70523': [90669, 66732, 95396, 42009, 54344, 62560, 1396, 60059]
};
function byId(type, id) { return (type === 'movie' ? MOVIES : SHOWS).filter(function (x) { return x.id === id; })[0]; }
function art(x) { return { poster_path: '/p-' + x.id + '.jpg', backdrop_path: '/b-' + x.id + '.jpg' }; }
// TMDB answers in the language asked: English names (and English text) for en-US, the Romanian ones for ro-RO
function enText(x) { return x.en || 'In English: ' + (x.original_title || x.original_name) + '.'; }
function result(x, en) {
  var r = Object.assign({}, x, art(x), { popularity: Math.round(x.vote_average * 10 + (x.id % 37)) });
  ['seasons', 'status', 'creators', 'cast', 'director', 'runtime', 'collection', 'en', 'next', 'where'].forEach(function (k) { delete r[k]; });
  if (en) { r.overview = enText(x); if (r.title) r.title = x.original_title; if (r.name) r.name = x.original_name; }
  return r;
}
function details(type, x, lang, append) {
  var r = result(x, lang === 'en-US');
  if (/translations/.test(append || '')) r.translations = { translations: [{ iso_639_1: 'en', data: { overview: enText(x) } }, { iso_639_1: 'ro', iso_3166_1: 'RO', data: { title: x.title || '', name: x.name || '', overview: x.overview || '' } }] };
  if (/watch\/providers/.test(append || '')) r['watch/providers'] = { results: { US: x.whereUS || { flatrate: [{ provider_id: 386, provider_name: 'Peacock' }] }, RO: x.where || {} } };
  if (x.next) r.next_episode_to_air = x.next;
  if (/videos/.test(append || '')) r.videos = { results: VIDEOS[type + '/' + x.id] || [] };
  r.genres = x.genre_ids.map(function (g) { return { id: g, name: G[g] || 'Gen ' + g }; }); delete r.genre_ids;
  var recIds = REC[type + '/' + x.id] || (type === 'movie' ? MOVIES : SHOWS).filter(function (y) { return y.id !== x.id && y.genre_ids.some(function (g) { return x.genre_ids.indexOf(g) >= 0; }); }).map(function (y) { return y.id; });
  r.recommendations = { results: recIds.map(function (id) { return result(byId(type, id), lang === 'en-US'); }) };
  if (type === 'movie') {
    r.runtime = x.runtime || 120; r.belongs_to_collection = x.collection ? { name: x.collection } : null;
    r.credits = { crew: x.director ? [{ job: 'Director', name: x.director }] : [], cast: (x.cast || []).map(function (n) { return { name: n }; }) };
  } else {
    var ss = x.seasons || [8];
    r.number_of_seasons = ss.length; r.number_of_episodes = ss.reduce(function (a, b) { return a + b; }, 0); r.status = x.status || 'Ended';
    r.last_air_date = (parseInt(x.first_air_date, 10) + ss.length - 1 + (x.id === 60059 ? 1 : 0)) + '-08-15';
    r.seasons = ss.map(function (n, i) { return { season_number: i + 1, episode_count: n, air_date: (parseInt(x.first_air_date, 10) + i) + '-02-08', vote_average: 7.6 + ((x.id + i) % 14) / 10 }; });
    r.created_by = (x.creators || []).map(function (n) { return { name: n }; });
    r.aggregate_credits = { cast: (x.cast || []).map(function (n) { return { name: n }; }) };
  }
  return r;
}
// "Descoperă": which service has what in Romania, what comes next
function day(n) { var d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
var SERVICES = [{ provider_id: 8, provider_name: 'Netflix' }, { provider_id: 119, provider_name: 'Amazon Prime Video' }, { provider_id: 337, provider_name: 'Disney Plus' },
  { provider_id: 350, provider_name: 'Apple TV Plus' }, { provider_id: 1899, provider_name: 'HBO Max' }, { provider_id: 1773, provider_name: 'SkyShowtime' }, { provider_id: 2, provider_name: 'Apple TV' },
  { provider_id: 283, provider_name: 'Crunchyroll' }, { provider_id: 15, provider_name: 'Hulu' }];
var ON = { 8: { tv: [66732, 90669, 69740], movie: [45612, 137113] }, 119: { tv: [54344], movie: [59967] }, 337: { tv: [], movie: [329865] }, 350: { tv: [95396], movie: [] },
  1899: { tv: [1398, 1438, 46648], movie: [693134] }, 1773: { tv: [60622], movie: [] }, 283: { tv: [31910], movie: [] }, 15: { tv: [60574], movie: [] } };
function where(sub, buy) { return { flatrate: sub.map(function (id) { return SERVICES.filter(function (x) { return x.provider_id === id; })[0]; }), buy: (buy || []).map(function (id) { return SERVICES.filter(function (x) { return x.provider_id === id; })[0]; }) }; }
var REGION_OF = { 8: 'US', 350: 'US', 15: 'US' };   // Apple TV+ and Hulu are not sold in Romania; Netflix is asked in the US catalogue by choice
var ALSO_HERE = { 8: [66732, 90669, 69740, 45612] };   // on Netflix in Romania too (Edge of Tomorrow only in the US)
Object.keys(ON).forEach(function (pid) { ['tv', 'movie'].forEach(function (t) { ON[pid][t].forEach(function (id) {
  var x = byId(t, id), w = where([+pid], t === 'movie' ? [2] : []);
  if (REGION_OF[pid]) { x.whereUS = w; x.where = (ALSO_HERE[pid] || []).indexOf(id) >= 0 ? w : {}; } else x.where = w;
}); }); });
var RECENT = { 90669: day(-30), 42009: day(-20) };   // 1899 (on Netflix) and Black Mirror (on none of ours) first shown lately
byId('tv', 66732).next = { air_date: day(28), season_number: 5, episode_number: 5 };
byId('tv', 95396).next = { air_date: day(10), season_number: 3, episode_number: 1 };
var POP = { 8: { tv: [70523, 63351], movie: [11324] } };   // "Populare acum pe Netflix"
var UPCOMING = [[335984, 20], [157336, 5], [1124, -6]];   // Blade Runner 2049 in 20 days, Interstellar in 5, The Prestige came out last week
// "Toate pe Netflix": the whole catalogue (no date or popularity limits); TMDB says how many titles there are
var ALL = { 8: { tv: [66732, 70523, 63351, 90669, 69740], movie: [11324, 45612, 603] } }, ALL_N = { tv: 2345, movie: 4497 };
function isAll(q) { return !!q.get('with_watch_providers') && !q.get('air_date.gte') && !q.get('primary_release_date.gte') && !q.get('first_air_date.gte') && !(q.get('vote_count.gte') && q.get('sort_by') === 'popularity.desc'); }
function discover(type, q) {
  var ids = [];
  if (isAll(q)) {
    q.get('with_watch_providers').split('|').forEach(function (p) { if ((REGION_OF[p] || 'RO') === q.get('watch_region')) ((ALL[p] || {})[type] || []).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); }); });
    if (/^(name|title)\.asc$/.test(q.get('sort_by'))) ids.sort(function (a, b) { var x = (byId(type, a).title || byId(type, a).name), y = (byId(type, b).title || byId(type, b).name); return x < y ? -1 : 1; });
  } else if (q.get('air_date.gte') && q.get('air_date.gte') > day(0)) ids = type === 'tv' ? [66732, 95396, 42009] : [];
  else if (q.get('with_watch_providers')) q.get('with_watch_providers').split('|').forEach(function (p) {
    if ((REGION_OF[p] || 'RO') !== q.get('watch_region')) return;   // a service answers only in its own country
    (((q.get('vote_count.gte') ? POP : ON)[p] || {})[type] || []).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
  });
  else if (q.get('first_air_date.gte')) ids = type === 'tv' ? [90669, 42009] : [];
  else if (q.get('sort_by') === 'vote_average.desc') ids = type === 'tv' ? [62560, 54344] : [77, 1124];
  else if (q.get('sort_by') === 'popularity.desc') ids = (type === 'tv' ? SHOWS : MOVIES).map(function (x) { return x.id; });
  if (q.get('with_genres')) {   // a genre asked for (any of them)
    var gs = q.get('with_genres').split('|').map(Number);
    ids = ids.filter(function (id) { return byId(type, id).genre_ids.some(function (g) { return gs.indexOf(g) >= 0; }); });
  }
  return ids.map(function (id) { return Object.assign(result(byId(type, id), q.get('language') === 'en-US'), RECENT[id] ? { first_air_date: RECENT[id] } : {}); });
}
// trailers: Severance (a teaser, the trailer, one not on YouTube), Breaking Bad (on the stick, found by its IMDb id)
var VIDEOS = {
  'tv/95396': [{ site: 'YouTube', key: 'sevTeaser01', type: 'Teaser', official: true, iso_639_1: 'en', published_at: '2021-11-01T00:00:00.000Z' },
    { site: 'YouTube', key: 'xEQP4VVuyrY', type: 'Trailer', official: true, iso_639_1: 'en', published_at: '2022-01-13T00:00:00.000Z' },
    { site: 'Vimeo', key: '123456789', type: 'Trailer', official: true, iso_639_1: 'en', published_at: '2022-02-01T00:00:00.000Z' }],
  'tv/1396': [{ site: 'YouTube', key: 'HhesaQXLuRY', type: 'Trailer', official: true, iso_639_1: 'en', published_at: '2008-01-01T00:00:00.000Z' }],
  'movie/693134': [{ site: 'YouTube', key: 'duneTwoTrl1', type: 'Trailer', official: true, iso_639_1: 'en', published_at: '2023-05-03T00:00:00.000Z' }]
};
var tmdbLog = [], tmdbUrls = [], aniLog = [], delayMs = 0, offline = false;
var tmdbServer = http.createServer(function (req, res) {
  var u = new URL(req.url, 'http://x'), p = u.pathname, q = u.searchParams;
  tmdbLog.push(p + (q.get('append_to_response') ? '+details' : '')); tmdbUrls.push(req.url);
  function send(code, body) { setTimeout(function () { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); }, delayMs); }
  if (offline) return send(503, { status_code: 0 });   // the router is up, the internet is not
  if (q.get('api_key') !== KEY) return send(401, { status_code: 7, status_message: 'Invalid API key' });
  var m;
  if (p === '/find/tt0903747') return send(200, { movie_results: [], tv_results: [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', genre_ids: [18, 80] }] });
  if (p === '/find/tt0410975') return send(200, { movie_results: [], tv_results: [{ id: 693, name: 'Desperate Housewives', first_air_date: '2004-10-03', genre_ids: [35, 18, 9648] }] });
  if (p === '/find/tt1375666') return send(200, { movie_results: [{ id: 27205, title: 'Inception', release_date: '2010-07-15', genre_ids: [28, 878, 12] }], tv_results: [] });
  if ((m = /^\/(movie|tv)\/(\d+)\/videos$/.exec(p))) return send(200, { id: +m[2], results: VIDEOS[m[1] + '/' + m[2]] || [] });
  if ((m = /^\/(movie|tv)\/(\d+)\/recommendations$/.exec(p))) return send(200, { page: 1, results: (REC[m[1] + '/' + m[2]] || []).map(function (id) { return result(byId(m[1], id), q.get('language') === 'en-US'); }) });
  if ((m = /^\/(movie|tv)\/(\d+)$/.exec(p))) { var x = byId(m[1], +m[2]); return x ? send(200, details(m[1], x, q.get('language'), q.get('append_to_response'))) : send(404, { status_code: 34 }); }
  var en = q.get('language') === 'en-US';
  if (p === '/watch/providers/movie') return send(200, { results: SERVICES });
  if ((m = /^\/discover\/(movie|tv)$/.exec(p))) {   // "Încarcă mai multe": page 2 has other titles (made from the same, ids moved), page 3 none
    var pg = +(q.get('page') || 1), list = discover(m[1], q);
    if (pg === 2) list = list.map(function (x) { var y = Object.assign({}, x, { id: x.id + 500000 }); if (y.title) y.title += ' II'; if (y.name) y.name += ' II'; return y; });
    return send(200, Object.assign({ page: pg, results: pg > 2 ? [] : list }, isAll(q) && q.get('with_watch_providers') === '8' ? { total_results: ALL_N[m[1]] } : {}));
  }
  if ((m = /^\/trending\/(movie|tv)\/week$/.exec(p))) return send(200, { results: (m[1] === 'movie' ? MOVIES : SHOWS).slice(0, 8).map(function (x) { return result(x, en); }) });
  if ((m = /^\/(movie|tv)\/top_rated$/.exec(p))) return send(200, { results: (m[1] === 'movie' ? MOVIES : SHOWS).slice(4, 12).map(function (x) { return result(x, en); }) });
  if (p === '/movie/now_playing') return send(200, { results: [577922, 137113].map(function (id) { return result(byId('movie', id), en); }) });
  if (p === '/movie/upcoming') return send(200, { results: UPCOMING.map(function (u) { return Object.assign(result(byId('movie', u[0]), en), { release_date: day(u[1]) }); }) });
  // "Caută" (tools/dev/ios-js-check.js): titles whose words start with the text, the popular ones, the service of one
  if (p === '/search/multi') {
    var sq = ' ' + (q.get('query') || '').toLowerCase();
    return send(200, { results: MOVIES.map(function (x) { return Object.assign(result(x, en), { media_type: 'movie' }); }).concat(SHOWS.map(function (x) { return Object.assign(result(x, en), { media_type: 'tv' }); }))
      .filter(function (x) { return (' ' + (x.title || x.name).toLowerCase()).indexOf(sq) >= 0; }).concat([{ media_type: 'person', id: 9, name: q.get('query') }]) });
  }
  if (p === '/trending/all/week') return send(200, { results: [Object.assign(result(byId('movie', 157336), en), { media_type: 'movie' }), Object.assign(result(byId('tv', 1396), en), { media_type: 'tv' })] });
  if ((m = /^\/(movie|tv)\/(\d+)\/watch\/providers$/.exec(p))) return send(200, { id: +m[2], results: +m[2] === 60059 ? { RO: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', display_priority: 1 }] } } : {} });
  if (/^\/search\//.test(p)) return send(200, { results: [] });
  send(404, { status_code: 34 });
});
// ---------- the fake AniList ----------
function A(id, en, romaji, year, genres, score, eps, ro) {
  return { id: id, idMal: id + 1, type: 'ANIME', format: 'TV', isAdult: false, title: { english: en, romaji: romaji }, coverImage: { large: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx' + id + '.jpg' },
    bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/' + id + '.jpg', description: ro, genres: genres, averageScore: score, popularity: 300000, seasonYear: year, startDate: { year: year }, episodes: eps, status: 'FINISHED' };
}
var ANIME = [
  A(20, 'Naruto', 'Naruto', 2002, ['Action', 'Adventure', 'Comedy'], 79, 220, 'Naruto Uzumaki, un ninja tânăr și gălăgios, vrea să devină Hokage, cel mai puternic ninja din satul lui.'),
  A(11061, 'Hunter x Hunter (2011)', 'HUNTER×HUNTER (2011)', 2011, ['Action', 'Adventure', 'Fantasy'], 89, 148, 'Gon pleacă de acasă ca să devină Hunter și să-și găsească tatăl.'),
  A(21, 'One Piece', 'ONE PIECE', 1999, ['Action', 'Adventure', 'Comedy'], 88, 1100, 'Luffy și echipajul lui caută comoara legendară One Piece.'),
  A(16498, 'Attack on Titan', 'Shingeki no Kyojin', 2013, ['Action', 'Drama', 'Fantasy'], 85, 25, 'Omenirea trăiește după ziduri uriașe, ascunsă de titanii care o vânează.'),
  A(97940, 'Black Clover', 'Black Clover', 2017, ['Action', 'Comedy', 'Fantasy'], 79, 170, 'Asta s-a născut fără magie într-o lume în care toată lumea are, dar vrea să devină Împăratul Magilor.'),
  A(5114, 'Fullmetal Alchemist: Brotherhood', 'Hagane no Renkinjutsushi: FULLMETAL ALCHEMIST', 2009, ['Action', 'Adventure', 'Drama', 'Fantasy'], 90, 64, 'Doi frați alchimiști caută Piatra Filosofală ca să-și recapete trupurile.'),
  A(101922, 'Demon Slayer', 'Kimetsu no Yaiba', 2019, ['Action', 'Adventure', 'Drama', 'Fantasy', 'Supernatural'], 84, 26, 'Tanjiro devine vânător de demoni ca să-și salveze sora.'),
  Object.assign(A(269, 'Bleach', 'BLEACH', 2004, ['Action', 'Adventure', 'Supernatural'], 76, 366, 'Ichigo primește puterile unui Shinigami.'), { trailer: { id: 'bleachTrl269', site: 'youtube' } }),
  A(113415, 'JUJUTSU KAISEN', 'Jujutsu Kaisen', 2020, ['Action', 'Drama', 'Supernatural'], 85, 24, 'Yuji Itadori înghite un deget blestemat și intră în lumea vrăjitorilor jujutsu.')
];
var aniServer = http.createServer(function (req, res) {
  var body = ''; req.on('data', function (c) { body += c; });
  req.on('end', function () {
    var b = JSON.parse(body || '{}'), id = b.variables && b.variables.id, isDetails = /studios/.test(b.query || ''), isTrailer = !isDetails && /trailer/.test(b.query || '');
    aniLog.push((isDetails ? 'details/' : isTrailer ? 'trailer/' : 'recs/') + id);
    var media;
    if (id === 6702) media = { id: 6702, genres: ['Action', 'Adventure', 'Comedy', 'Fantasy'], recommendations: { nodes: ANIME.map(function (a, i) { return { rating: 300 - i * 20, mediaRecommendation: a }; }) } };
    else {
      var a = ANIME.filter(function (x) { return x.id === id; })[0];
      media = a && Object.assign({}, a, { duration: 24, endDate: { year: a.startDate.year + 3 }, studios: { nodes: [{ name: id === 16498 ? 'WIT STUDIO' : 'Studio Pierrot' }] },
        recommendations: { nodes: ANIME.filter(function (x) { return x.id !== id; }).slice(0, 6).map(function (x) { return { mediaRecommendation: x }; }) } });
    }
    setTimeout(function () { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: { Media: media || null } })); }, delayMs);
  });
});

// ---------- pictures (made up: no internet here) ----------
var NAMES = {};
MOVIES.forEach(function (x) { NAMES['tm' + x.id] = x.title; }); SHOWS.forEach(function (x) { NAMES['tt' + x.id] = x.name; }); ANIME.forEach(function (x) { NAMES['al' + x.id] = x.title.english; });
function svg(url) {
  var m = /\/([pb])-(\d+)\.jpg$/.exec(url), a = /\/(cover\/large\/bx|banner\/)(\d+)\.jpg$/.exec(url), id = m ? +m[2] : a ? +a[2] : url.length * 7;
  var poster = m ? m[1] === 'p' : a ? /cover/.test(a[1]) : /poster|cover/.test(url);
  var name = m ? NAMES['tm' + id] || NAMES['tt' + id] || '' : a ? NAMES['al' + id] || '' : '';
  var h = (id * 47) % 360, w = poster ? 342 : 1280, ht = poster ? 513 : 720;
  var words = String(name).split(' '), lines = [], cur = '';
  words.forEach(function (wd) { if ((cur + ' ' + wd).trim().length > 13) { if (cur) lines.push(cur); cur = wd; } else cur = (cur + ' ' + wd).trim(); }); if (cur) lines.push(cur);
  var text = poster ? lines.slice(0, 4).map(function (l, i) { return '<text x="24" y="' + (ht - 40 - (Math.min(lines.length, 4) - 1 - i) * 40) + '" font-family="Arial" font-weight="800" font-size="36" fill="#fff">' + l.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</text>'; }).join('') : '';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + ht + '"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + h + ',45%,38%)"/><stop offset="1" stop-color="hsl(' + ((h + 40) % 360) + ',50%,9%)"/></linearGradient>' +
    '<radialGradient id="r" cx="' + (poster ? '.65' : '.72') + '" cy=".35" r=".6"><stop offset="0" stop-color="hsla(' + ((h + 20) % 360) + ',70%,70%,.55)"/><stop offset="1" stop-color="hsla(0,0%,0%,0)"/></radialGradient></defs>' +
    '<rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#r)"/>' +
    (poster ? '' : '<circle cx="' + (w * 0.78) + '" cy="' + (ht * 0.42) + '" r="' + (ht * 0.22) + '" fill="hsla(' + h + ',60%,80%,.18)"/><path d="M0 ' + (ht * 0.8) + ' Q ' + (w * 0.5) + ' ' + (ht * 0.6) + ' ' + w + ' ' + (ht * 0.78) + ' V ' + ht + ' H 0 Z" fill="hsla(' + h + ',40%,6%,.6)"/>') + text + '</svg>';
}

// ---------- the library on the "stick" ----------
var FILES = [
  ['Seriale/Breaking Bad/Breaking.Bad.S01E01.mkv', 'f1_bb1'], ['Seriale/Breaking Bad/Breaking.Bad.S01E02.mkv', 'f1_bb2'], ['Seriale/Breaking Bad/Breaking.Bad.S01E03.mkv', 'f1_bb3'],
  ['Seriale/Breaking Bad/Breaking.Bad.S01E04.mkv', 'f1_bb4'], ['Seriale/Breaking Bad/Breaking.Bad.S01E05.mkv', 'f1_bb5'], ['Seriale/Breaking Bad/Breaking.Bad.S01E06.mkv', 'f1_bb6'],
  ['Seriale/Desperate Housewives/Desperate.Housewives.S01E01.mkv', 'f1_dh1'],
  ['Anime/[Shinobi] Fairy Tail [720p]/[Shinobi] Fairy Tail - 001 [720p].mkv', 'f1_ft1'], ['Anime/[Shinobi] Fairy Tail [720p]/[Shinobi] Fairy Tail - 002 [720p].mkv', 'f1_ft2'],
  ['Anime/[Shinobi] Fairy Tail [720p]/[Shinobi] Fairy Tail - 003 [720p].mkv', 'f1_ft3'], ['Anime/Bleach/Bleach - 001.mkv', 'f1_bl1'],
  ['Filme/Inception (2010)/Inception.2010.1080p.mkv', 'f1_inc'], ['Filme/The Matrix (1999).mkv', 'f1_mx']
];
function files(list) {
  return list.map(function (f, i) {
    return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: Date.UTC(2026, 10, 20 - i), durationMs: 2700000, dlna: { url: 'http://127.0.0.1:9/' + f[1] + '.mkv', mime: 'video/x-matroska' }, subs: [] };
  });
}
var META = {
  'breaking bad': { source: 'tvmaze', sourceId: '169', name: 'Breaking Bad', year: 2008, imdbId: 'tt0903747', genres: ['Drama', 'Crime'] },
  'desperate housewives': { source: 'tvmaze', sourceId: '178', name: 'Desperate Housewives', year: 2004, imdbId: 'tt0410975' },
  'fairy tail': { source: 'anilist', sourceId: '6702', name: 'Fairy Tail', year: 2009, isAnime: true },
  'bleach': { source: 'anilist', sourceId: '269', name: 'Bleach', year: 2004, isAnime: true },
  'inception': { source: 'itunes', sourceId: '1', name: 'Inception', year: 2010, imdbId: 'tt1375666' },
  'the matrix': { source: 'itunes', sourceId: '2', name: 'The Matrix', year: 1999, imdbId: 'tt0133093' }
};

async function main() {
  var { chromium } = require('playwright');
  fs.mkdirSync(out, { recursive: true });
  tmdbServer.listen(0, '127.0.0.1'); aniServer.listen(0, '127.0.0.1'); await listen(tmdbServer); await listen(aniServer);
  process.env.HH_TMDB_URL = 'http://127.0.0.1:' + tmdbServer.address().port;
  process.env.HH_ANILIST_URL = 'http://127.0.0.1:' + aniServer.address().port;
  var dev = require('./dev-server')(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch();
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  // "Descoperă" shows one list at a time (tabs under the cover, 2026-11-29): these look through every tab, and put back
  // the tab and the focus as they were
  await page.addInitScript(function () {
    function tabs() { return Array.prototype.map.call(document.querySelectorAll('#dc-body [data-tab]'), function (t) { return t.getAttribute('data-tab'); }); }
    function pick(n) { var t = document.querySelector('#dc-body [data-tab="' + n + '"]'); if (t) t.click(); }
    function each(fn) {
      var names = tabs(), sel = document.querySelector('#dc-body .dtab.sel'), was = sel && sel.getAttribute('data-tab'), cur = Nav.current(), out;
      if (!names.length) return fn();
      for (var i = 0; i < names.length && out === undefined; i++) { pick(names[i]); out = fn(names[i]); }
      return out;
    }
    window.__discAll = function () {
      var names = tabs(), sel = document.querySelector('#dc-body .dtab.sel'), was = sel && sel.getAttribute('data-tab'), cur = Nav.current(), out = [];
      if (!names.length) return Array.prototype.slice.call(document.querySelectorAll('.disc .card.rec'));
      names.forEach(function (n) { pick(n); Array.prototype.forEach.call(document.querySelectorAll('.disc .card.rec'), function (c) { out.push(c.cloneNode(true)); }); });
      if (was) pick(was); if (cur && document.body.contains(cur)) Nav.focus(cur, { noScroll: true });
      return out;
    };
    window.__discRows = function () {   // {list name: the names on its cards}
      var out = {}, sel = document.querySelector('#dc-body .dtab.sel'), was = sel && sel.getAttribute('data-tab'), cur = Nav.current();
      tabs().forEach(function (n) { pick(n); out[document.querySelector('#dc-body .dtab.sel').textContent] = Array.prototype.map.call(document.querySelectorAll('.disc .dgrid .card .cap'), function (e) { return e.textContent; }); });
      if (was) pick(was); if (cur && document.body.contains(cur)) Nav.focus(cur, { noScroll: true });
      return out;
    };
    window.__discShow = function (id) {   // the tab that has this title, and its card
      var q = '.disc .card[data-rec="' + id + '"]';
      return document.querySelector(q) || each(function () { return document.querySelector(q) || undefined; }) || null;
    };
  });
  var errors = [];
  page.on('pageerror', function (e) { errors.push(e.message); console.log('PAGE ERROR', e.message); });
  if (process.env.HH_DEBUG) page.on('console', function (m) { console.log('console:', m.text()); });
  await page.route(/^https:\/\//, function (route) {
    var r = route.request();
    if (r.resourceType() === 'image') return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg(r.url()) });
    return route.abort();
  });
  var n = 0;
  async function shot(name) { var f = path.join(out, (++n < 10 ? '0' : '') + n + '-' + name + '.jpg'); await page.screenshot({ path: f, type: 'jpeg', quality: 80 }); }
  async function key(k, times, wait) { for (var i = 0; i < (times || 1); i++) { await page.keyboard.press(k); await sleep(wait || 220); } }
  async function heroName() { return page.evaluate(function () { var h = document.querySelector('.rec-hero h1'); return h ? h.textContent : null; }); }
  async function cards() { return page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.card.rec .cap'), function (e) { return e.textContent; }); }); }
  async function boot(list, extraLs) {
    await page.goto(url);
    await page.evaluate(function (a) {
      localStorage.clear();
      var hlc = new HH.store.Hlc('demo'), now = Date.now();
      localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' } }));
      localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
      localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demo', name: 'Cătălin', avatar: 'star', color: '#d0453a' }]));
      var p = {};
      function rec(id, watched, pos) { p[id] = { itemId: id, positionMs: pos || 0, durationMs: 2700000, watched: watched, hlc: hlc.tick(), device: 'lgdemo' }; }
      ['f1_bb1', 'f1_bb2', 'f1_bb3', 'f1_bb4', 'f1_bb5', 'f1_bb6', 'f1_ft1', 'f1_ft2', 'f1_ft3', 'f1_inc'].forEach(function (id) { rec(id, true); });
      rec('f1_dh1', false, 60000);   // a minute of Desperate Housewives: too little to say anything
      localStorage.setItem('hh.progress.demo', JSON.stringify(p));
      // the library's lookups (as another device left them on the stick)
      localStorage.setItem('hh.meta.pending', JSON.stringify(a.meta));
      localStorage.setItem('hh.tmdbKey', JSON.stringify(a.key));
      // Dark was watched on this profile, and its files were deleted since: only the stored history knows it
      localStorage.setItem('hh.recs.demo', JSON.stringify({ seen: { items: { 'show|dark': { name: 'Dark', year: 2017, kind: 'show', imdbId: 'tt5753856', anilistId: null, malId: null, eps: 10, started: 10, frac: 1, total: 10, at: now - 12 * 864e5, firstAt: now - 30 * 864e5, tmdb: { type: 'tv', id: 70523, genres: ['80', '18', '9648', '878', '14'] } } } } }));
      Object.keys(a.ls || {}).forEach(function (k) { localStorage.setItem(k, a.ls[k]); });
    }, { files: files(list), meta: META, key: KEY, ls: extraLs || {} });
    await page.reload();
    // lookups for the library's titles, by the app's own title keys
    await page.evaluate(function () {
      var want = JSON.parse(localStorage.getItem('hh.meta.pending') || '{}'), lib = Data.lib(), meta = {};
      Object.keys(lib.titles).forEach(function (k) {
        var t = lib.titles[k], m = want[t.title.toLowerCase()]; if (!m) return;
        meta[k] = Object.assign({ v: 3, endYear: null, running: false, overview: null, genres: [], poster: null, backdrop: null, isAnime: false, episodes: {}, absoluteOrder: [], link: null, malId: null, episodeCount: null, fetchedAt: Date.now() }, m);
      });
      localStorage.setItem('hh.meta', JSON.stringify(meta));
    });
    await page.reload();
    await page.waitForSelector('[data-pid="demo"]');
    await page.click('[data-pid="demo"]');
    await page.waitForSelector('.home .hero');
  }

  // 1. nothing is asked when the app starts
  await boot(FILES);
  await sleep(3000);
  check(tmdbLog.length === 0 && aniLog.length === 0, 'nothing asked of TMDB/AniList when the app starts (' + (tmdbLog.length + aniLog.length) + ' requests)');
  var menu = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.home .tb-item'), function (e) { return e.textContent; }); });
  check(menu.indexOf('Pentru tine') >= 0 && menu.indexOf('Lista mea') >= 0, 'menu has "Pentru tine" and "Lista mea": ' + menu.join(' · '));
  await shot('acasa-meniu');
  var fit = await page.evaluate(function () {   // the longest label at the top right ("Caut episoade noi…") next to six menu items
    var r = document.querySelector('.topbar .tb-right'); r.insertAdjacentHTML('afterbegin', '<span class="tb-busy">' + Icon.x('refresh') + '<span class="t">' + T.autoScanning + '</span></span>');
    document.querySelector('[data-menu="mylist"]').insertAdjacentHTML('beforeend', '<span class="tb-count tmp">12</span>');
    document.querySelector('.tb-name').textContent = 'Cătălin Florin Popescu';
    var items = document.querySelectorAll('.tb-menu .tb-item'), a = items[items.length - 1].getBoundingClientRect().right, kids = r.children, b = kids[0].getBoundingClientRect().left, c = kids[kids.length - 1].getBoundingClientRect().right;
    r.removeChild(r.querySelector('.tb-busy')); var tmp = document.querySelector('.tb-count.tmp'); tmp.parentNode.removeChild(tmp); document.querySelector('.tb-name').textContent = 'Cătălin';
    return { menuEnd: Math.round(a), rightStart: Math.round(b), rightEnd: Math.round(c) };
  });
  check(fit.menuEnd + 20 < fit.rightStart && fit.rightEnd <= 1920 - 90, 'the menu fits next to "Caut episoade noi…", a list count and a long name (' + JSON.stringify(fit) + ')');
  var nameFits = await page.evaluate(function () { var n = document.querySelector('.tb-name'); return n.scrollWidth <= n.clientWidth + 1; });
  check(nameFits, 'next to seven menu items the profile\'s name shows whole ("Cătălin"), rescan is its icon');

  // 2. the first time: the placeholder while the suggestions are worked out
  delayMs = 700;
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-menu="foryou"]')); });
  await key('Enter', 1, 300);
  check(await page.evaluate(function () { return !!document.querySelector('.sk-hero') && /Caut recomandări/.test(document.body.textContent); }), 'first visit shows the placeholder "Caut recomandări pentru tine…"');
  await shot('pentru-tine-se-incarca');
  await page.waitForSelector('.rec-hero', { timeout: 30000 });
  delayMs = 0;
  await sleep(2500);
  check(await page.evaluate(function () { return Nav.current() && Nav.current().id; }) === 'fy-add', 'when the suggestions show, the focus moves from the menu to "Adaugă în listă"');
  var calls = tmdbLog.length + aniLog.length;
  console.log('   requests: ' + tmdbLog.join(', ') + ' | AniList: ' + aniLog.join(', '));
  check(calls <= 10, 'worked out with ' + calls + ' requests (at most 10 expected, details of the hero included)');
  var names = await cards(), bad = ['The Matrix', 'Inception', 'Breaking Bad', 'Dark', 'Desperate Housewives', 'Bleach', 'Fairy Tail'].filter(function (x) { return names.indexOf(x) >= 0; });
  check(names.length >= 20 && !bad.length, names.length + ' suggestions, none on the stick or watched' + (bad.length ? ' (shown: ' + bad.join(', ') + ')' : ''));
  check(names.indexOf('Dune: Part Two') >= 0 && names.indexOf('Dune: Partea a doua') < 0, 'titles keep their English names (Dune: Part Two)');
  var rows = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.foryou .rowname'), function (e) { return e.textContent; }); });
  console.log('   rows: ' + rows.join(' | '));
  check(rows.some(function (r) { return /Pentru că ai văzut Breaking Bad/.test(r); }) && rows.some(function (r) { return /Pentru că ai văzut Dark/.test(r); }), 'rows "Pentru că ai văzut …", Dark too (watched, files gone)');
  await shot('pentru-tine');

  // 2b. "Statisticile tale" (2026-12-05): a row under the big picture, OK opens the panel with two tabs, Back comes back
  await key('ArrowDown', 1, 400);
  var onStats = await page.evaluate(function () { var c = Nav.current(); return c && c.getAttribute('data-id'); });
  var statTiles = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#fy-stats .card.stl .k'), function (e) { return e.textContent; }); });
  check(onStats === 'st:month' && statTiles.length >= 4 && /Tot timpul/i.test(statTiles.join('|')), 'Down from the big picture goes to "Statisticile tale" (' + statTiles.join(' · ') + ')');
  await shot('pentru-tine-statistici');
  var heroBefore = await heroName();
  check(heroBefore === await heroName(), 'the big picture stays when a statistics card has the focus');
  await key('Enter', 1, 700);
  var panel = await page.evaluate(function () {
    var on = document.querySelector('.st-seg .on'), nm = Array.prototype.map.call(document.querySelectorAll('.st-nm'), function (e) { return e.textContent; });
    return { tab: on && on.getAttribute('data-stab'), focus: Nav.current() && Nav.current().getAttribute('data-stab'), nums: nm, top: document.querySelectorAll('.st-top .t5').length, title: (document.querySelector('.st-hd h1') || {}).textContent };
  });
  console.log('   panel: ' + JSON.stringify(panel));
  var monthEmpty = await page.evaluate(function () { var e = document.querySelector('.st-empty'); return e ? e.textContent : ''; });
  // everything here was watched this month: last month's tab says so (the numbers themselves: core/test/stats.test.js)
  check(panel.tab === 'month' && panel.focus === 'month' && /Cătălin/.test(panel.title || '') && (panel.nums.length === 4 || /Nimic văzut în/.test(monthEmpty)), 'OK opens the panel on last month\'s tab (' + (monthEmpty || panel.nums.join(' | ')) + ')');
  await shot('statistici-luna-trecuta');
  await key('ArrowRight', 1, 500);
  var allTab = await page.evaluate(function () {
    var on = document.querySelector('.st-seg .on');
    return { tab: on && on.getAttribute('data-stab'), time: (document.querySelector('.st-nm b') || {}).textContent, note: (document.querySelector('.st-note') || {}).textContent, top: Array.prototype.map.call(document.querySelectorAll('.st-top .t5 b'), function (e) { return e.textContent; }) };
  });
  console.log('   all time: ' + JSON.stringify(allTab));
  check(allTab.tab === 'all' && /h|min/.test(allTab.time || '') && allTab.top.length >= 3 && allTab.top.indexOf('Breaking Bad') >= 0, 'Right shows "Tot timpul" with the top titles (' + allTab.top.join(', ') + ')');
  check(/estimat/.test(allTab.note || ''), 'what was watched before the log says it is estimated (' + allTab.note + ')');
  await shot('statistici-tot-timpul');
  await key('Escape', 1, 800);
  var backOn = await page.evaluate(function () { var c = Nav.current(); return { scr: !!document.querySelector('.foryou'), id: c && c.getAttribute('data-id') }; });
  check(backOn.scr && backOn.id === 'st:month', 'Back returns to "Pentru tine", on the same card (' + backOn.id + ')');

  // 3. the big picture follows the card in focus
  await key('ArrowDown', 1, 300); await key('ArrowRight', 2, 300);
  await sleep(1600);
  var focused = await page.evaluate(function () { var c = Nav.current(); return c && c.querySelector('.cap') && c.querySelector('.cap').textContent; });
  check(focused && await heroName() === focused, 'the big picture follows the card in focus (' + focused + ')');
  await shot('pentru-tine-card-in-focus');

  // 4. add to the list: it leaves the page, the menu counts it
  var first = await heroName();
  await key('ArrowUp', 2, 400);   // over "Statisticile tale"
  var upTo = await page.evaluate(function () { return Nav.current() && Nav.current().id; });
  check(/^fy-/.test(upTo), 'Up from the row goes to the big picture\'s buttons (' + upTo + ')');
  await page.evaluate(function () { Nav.focus(document.getElementById('fy-add')); });
  var onAdd = await page.evaluate(function () { return Nav.current() && Nav.current().id; });
  await key('Enter', 1, 600);
  names = await cards();
  var count = await page.evaluate(function () { var c = document.querySelector('[data-menu="mylist"] .tb-count'); return c ? c.textContent : ''; });
  check(onAdd === 'fy-add' && names.indexOf(first) < 0 && count === '1', '"Adaugă în listă": ' + first + ' left the page, menu shows ' + count);
  await shot('adaugat-in-lista');

  // 5. "Nu mă interesează"
  var second = await heroName();
  await page.evaluate(function () { Nav.focus(document.getElementById('fy-nope')); });
  await key('Enter', 1, 600);
  check((await cards()).indexOf(second) < 0, '"Nu mă interesează": ' + second + ' is gone');

  // 6. "Mai multe" on a series and a film
  var bcs = await page.evaluate(function () { var el = document.querySelector('[data-rec="tmt60059"]'); return !!el; });
  if (bcs) await page.evaluate(function () { App.go('rec', { id: 'tmt60059', from: 'foryou' }); });
  await page.waitForSelector('.rec-detail .rseason', { timeout: 10000 }).catch(function () {});
  await sleep(1500);
  var det = await page.evaluate(function () { return { h: document.querySelector('.rec-detail h1').textContent, seasons: document.querySelectorAll('.rseason').length, crew: (document.querySelector('.crew') || {}).textContent || '', sim: Array.prototype.map.call(document.querySelectorAll('.rec-detail .card .cap'), function (e) { return e.textContent; }) }; });
  var blurb = await page.evaluate(function () { return document.querySelector('.rec-detail .blurb').textContent; });
  check(/^Cu șase ani înainte/.test(blurb), 'the text is in Romanian (TMDB asked in English, the Romanian text from its translations): ' + blurb.slice(0, 40) + '…');
  check(det.h === 'Better Call Saul' && det.seasons === 6 && /Vince Gilligan/.test(det.crew) && det.sim.indexOf('Breaking Bad') < 0, '"Mai multe" (series): 6 seasons, creators, cast; "Asemănătoare" without watched titles (' + det.sim.join(', ') + ')');
  await shot('mai-multe-serial');
  await page.evaluate(function () { Nav.focus(document.getElementById('rc-list')); });
  await key('Enter', 1, 500);
  await key('Escape', 1, 800);
  await page.evaluate(function () { App.go('rec', { id: 'tmm45612', from: 'foryou' }); });
  await sleep(1800);
  det = await page.evaluate(function () { return { h: document.querySelector('.rec-detail h1').textContent, blurb: document.querySelector('.rec-detail .blurb').textContent, crew: (document.querySelector('.crew') || {}).textContent || '' }; });
  check(det.h === 'Source Code' && /eight minutes/.test(det.blurb) && /Duncan Jones/.test(det.crew), '"Mai multe" (film without a Romanian text): English text shown, director, cast');
  await key('Escape', 1, 800);
  await page.evaluate(function () { App.go('rec', { id: 'tmm693134', from: 'foryou' }); });
  await sleep(1800);
  await shot('mai-multe-film');
  await page.evaluate(function () { Nav.focus(document.getElementById('rc-list')); });
  await key('Enter', 1, 500);
  await key('Escape', 1, 800);

  // 7. the page again: no new requests (kept for a day)
  await key('Escape', 1, 600);
  var before = tmdbLog.length + aniLog.length;
  await page.evaluate(function () { App.go('foryou'); });
  await sleep(1200);
  check(tmdbLog.length + aniLog.length - before <= 2, 'opened again: shown at once from the kept result (' + (tmdbLog.length + aniLog.length - before) + ' requests, the hero\'s details at most)');

  // 8. "Lista mea"
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-menu="mylist"]')); });
  await key('Enter', 1, 1500);
  var list = await page.evaluate(function () { return { rows: Array.prototype.map.call(document.querySelectorAll('.mylist .rowname'), function (e) { return e.textContent; }), hero: (document.querySelector('.list-hero h1') || {}).textContent, from: (document.querySelector('.list-hero .chip') || {}).textContent || '', count: (document.querySelector('[data-menu="mylist"] .tb-count') || {}).textContent }; });
  console.log('   list: ' + JSON.stringify(list));
  // the first title added is the one the big picture showed first: a film or an anime, by which answer came first
  var inRows = list.rows.reduce(function (n, r) { var m = /^(Filme|Seriale|Anime) (\d+)$/.exec(r); return m ? n + +m[2] : NaN; }, 0);
  check(list.count === '3' && inRows === 3 && list.rows.length >= 2 && /L-ai adăugat din/.test(list.from), '"Lista mea": 3 titles in rows by kind (' + list.rows.join(', ') + '), "L-ai adăugat din: …"');
  await shot('lista-mea');

  // 9. a video starting stops the work at once
  await page.evaluate(function () { var L = Recs.local('demo'); L.cache.at = 1; });
  delayMs = 800;
  var pre = tmdbLog.length + aniLog.length;
  await page.evaluate(function () { App.go('foryou'); });
  await sleep(300);
  var mid = tmdbLog.length + aniLog.length;
  check(mid > pre, 'a day later the page is worked out again in the background (' + (mid - pre) + ' requests started)');
  await page.evaluate(function () { var e = Data.lib().byItem.f1_dh1; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  await sleep(4000);
  var after = tmdbLog.length + aniLog.length;
  check(after - mid <= 3, 'a video started: the work stopped (' + (after - mid) + ' requests already on their way, none after)');
  await page.evaluate(function () { Player.close && Player.close(); });
  delayMs = 0;
  await sleep(800);

  // 10. a title of the list put on the stick leaves the list by itself
  var keepLs = await page.evaluate(function () { return { 'hh.recs.demo': localStorage.getItem('hh.recs.demo') }; });
  await boot(FILES.concat([['Filme/Dune Part Two (2024)/Dune.Part.Two.2024.1080p.mkv', 'f1_dune']]), keepLs);
  await sleep(800);
  var toast = await page.evaluate(function () { return document.getElementById('toast').textContent; });
  var left = await page.evaluate(function () { return Recs.list('demo').map(function (x) { return x.c.name; }); });
  check(/A apărut pe stick: Dune: Part Two/.test(toast) && left.indexOf('Dune: Part Two') < 0, 'put on the stick: "' + toast + '" and it left the list (' + left.join(', ') + ')');
  await shot('a-aparut-pe-stick');

  // 11. "Descoperă"
  var dLog = function () { return tmdbLog.filter(function (x) { return /^\/(discover|trending|movie\/(now_playing|upcoming|top_rated)|tv\/top_rated|watch\/providers)/.test(x); }); };
  check(dLog().length === 0, 'Descoperă: nothing asked before it is opened (' + dLog().length + ' requests)');
  var menu2 = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.home .tb-item'), function (e) { return e.textContent.replace(/\d+$/, ''); }); });
  check(menu2.join('|').indexOf('Pentru tine|Descoperă|Lista mea') >= 0, 'menu: ' + menu2.join(' · '));
  delayMs = 500;
  var b0 = tmdbLog.length;
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-menu="discover"]')); });
  await key('Enter', 1, 300);
  check(await page.evaluate(function () { return !!document.querySelector('.disc .sk-hero') && /Caut ce e nou/.test(document.body.textContent); }), 'first visit: the placeholder "Caut ce e nou…"');
  await shot('descopera-se-incarca');
  await page.waitForSelector('.disc .rec-hero', { timeout: 30000 });
  delayMs = 0;
  await sleep(1500);
  var disc = await page.evaluate(function () {
    function caps(sel) { return Array.prototype.map.call(document.querySelectorAll(sel), function (e) { return e.textContent; }); }
    var cardsOf = {}; __discAll().forEach(function (c) { cardsOf[c.querySelector('.cap').textContent] = { prov: (c.querySelector('.prov') || {}).textContent || '', stick: !!c.querySelector('.onstick'), sub: c.querySelector('.cap2').textContent }; });
    return { rows: caps('.disc .dtab'), focus: Nav.current() && Nav.current().getAttribute('data-chip'), chips: caps('.dchips .dchip'), cards: cardsOf, src: (document.querySelector('#dc-hero .src') || {}).textContent || '', blurb: (document.querySelector('#dc-hero .blurb') || {}).textContent || '' };
  });
  var asked = tmdbLog.length - b0;
  console.log('   rows: ' + disc.rows.join(' | ') + '; ' + asked + ' requests; hero: ' + disc.src);
  check(disc.rows.join('|') === 'Seriale noi pe streaming|Filme noi pe streaming' && disc.focus === 'new' && disc.chips.length === 16 && disc.chips[0] === 'Gen: Toate' && asked <= 18,
    '"Nou pe streaming": series and films of every service (' + asked + ' requests, details of the big picture included), the focus on the category');
  var st = disc.cards['Stranger Things'] || {}, dune = disc.cards['Dune: Part Two'] || {};
  check(st.prov === 'Netflix' && dune.prov === 'HBO Max' && dune.stick && (disc.cards['Severance'] || {}).prov === 'Apple TV+', 'cards say their service; a title on the stick says "✓ pe stick" (Dune: Part Two)');
  check(/^Nou pe /.test(disc.src) && !/In English/.test(disc.blurb), 'the big picture: "' + disc.src + '", text in Romanian or none yet');
  await page.evaluate(function () { document.getElementById('toast').classList.add('hidden'); });
  await shot('descopera-nou-pe-streaming');
  // one service: the "new" answers are reused, only "Populare acum pe Netflix" is asked
  var b1 = tmdbLog.length;
  await key('ArrowRight', 1, 1400);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /Netflix/.test(r.textContent); }, null, { timeout: 15000 });
  await sleep(500);
  var nf = await page.evaluate(function () { return { rows: Array.prototype.map.call(document.querySelectorAll('.disc .dtab'), function (e) { return e.textContent; }), sel: document.querySelector('.dchip.sel').textContent }; });
  var nfAsked = tmdbLog.slice(b1).filter(function (x) { return /^\/discover/.test(x); }).length;
  var nfCalls = tmdbUrls.filter(function (u) { return /with_watch_providers=8(&|$)/.test(u); });
  check(nf.rows.join('|') === 'Nou pe Netflix (SUA)|Populare acum pe Netflix (SUA)|Toate pe Netflix (SUA)' && nf.sel === 'Netflix' && nfAsked === 4 && nfCalls.length >= 4 && nfCalls.every(function (u) { return /watch_region=US/.test(u); }),
    'Netflix (the focus rested on it): "Nou pe Netflix (SUA)", "Populare acum pe Netflix (SUA)", "Toate pe Netflix (SUA)", every Netflix call in the US catalogue (' + nfAsked + ' new requests, the rest kept)');
  await shot('descopera-netflix');
  // "Toate pe Netflix" (2026-12-02, variant B): the whole catalogue, films and series together, most popular first, how
  // many there are; "Seriale" from the answers kept; "Ordine" → A–Z asks again, kept in memory only; the focus stays
  await page.evaluate(function () { document.querySelector('#dc-body [data-tab="allOn"]').click(); });
  await sleep(400);
  function allView() {
    return page.evaluate(function () {
      function txt(sel) { return Array.prototype.map.call(document.querySelectorAll(sel), function (e) { return e.textContent; }); }
      return { tab: (document.querySelector('#dc-body .dtab.sel') || {}).textContent, segs: txt('#dc-body .dseg'), sel: txt('#dc-body .dseg.sel').join(), sort: txt('#dc-body .dsort').join(),
        count: txt('#dc-body .dcount').join(), names: Array.prototype.map.call(document.querySelectorAll('.disc .dgrid .card'), function (c) { return c.querySelector('.cap').textContent + ' / ' + c.querySelector('.cap2').textContent; }),
        focus: Nav.current() && Nav.current().getAttribute('data-id'), wait: !!document.querySelector('#dc-body .dwait') };
    });
  }
  var av = await allView();
  console.log('   Toate: ' + av.count + ' · ' + av.names.join(', '));
  check(av.tab === 'Toate pe Netflix (SUA)' && av.segs.join('|') === 'Filme și seriale|Filme|Seriale' && av.sel === 'Filme și seriale' && av.sort === 'Ordine: Populare ▾' && av.count === '6.842 titluri' &&
    av.names.length === 8 && av.names.indexOf('The Matrix / Film · 1999') >= 0 && av.names.indexOf('Stranger Things / Episoade noi') >= 0 && av.names.some(function (n) { return /^Shutter Island \//.test(n); }) && av.names.some(function (n) { return /^Source Code /.test(n); }),
    '"Toate pe Netflix (SUA)": films and series together (titles from "Nou pe" and "Populare acum" too), "Filme și seriale", "Ordine: Populare", "6.842 titluri"');
  await shot('descopera-toate');
  var bT = tmdbLog.length;
  await page.evaluate(function () { var b = document.querySelector('#dc-body [data-id="da-tv"]'); Nav.focus(b); b.click(); });
  await sleep(400);
  av = await allView();
  check(av.sel === 'Seriale' && av.count === '2.345 seriale' && av.names.length === 5 && av.names.every(function (n) { return !/^(Source Code|The Matrix|Shutter Island) /.test(n); }) && av.focus === 'da-tv' && tmdbLog.length === bT,
    '"Seriale": only the series, "2.345 seriale", from the answers kept (' + (tmdbLog.length - bT) + ' new requests), the focus stays on the button');
  await page.evaluate(function () { var b = document.querySelector('#dc-body [data-id="da-sort"]'); Nav.focus(b); b.click(); });
  await sleep(300);
  var sp = await page.evaluate(function () { return { pills: Array.prototype.map.call(document.querySelectorAll('#dc-gpanel [data-allsort]'), function (e) { return e.textContent; }), focus: Nav.current() && Nav.current().getAttribute('data-allsort') }; });
  check(sp.pills.join('|') === 'Populare|Cele mai noi|Nota cea mai mare|Alfabetic (A–Z)' && sp.focus === 'pop', '"Ordine" opens the four orders, the one in use in focus');
  await shot('descopera-toate-ordine');
  await page.evaluate(function () { document.querySelector('#dc-gpanel [data-allsort="az"]').click(); });
  await page.waitForFunction(function () { var s = document.querySelector('#dc-body .dsort'); return s && /Alfabetic/.test(s.textContent) && !document.querySelector('#dc-body .dwait'); }, null, { timeout: 15000 });
  await sleep(300);
  av = await allView();
  var azUrl = tmdbUrls.filter(function (u) { return /sort_by=name\.asc/.test(u); });
  var keptIds = await page.evaluate(function () { return Object.keys((Data.lsGet('hh.disc', {}) || {}).ans || {}).filter(function (k) { return /^all:/.test(k); }); });
  check((av.sort === 'Ordine: Alfabetic (A–Z) ▾' && av.names.map(function (n) { return n.split(' / ')[0]; }).join('|') === '1899|Dark|Narcos|Ozark|Stranger Things' &&
    azUrl.length === 1 && /watch_region=US/.test(azUrl[0]) && av.focus === 'da-sort' && keptIds.indexOf('all:nf@US:tv') >= 0 && keptIds.every(function (k) { return k.indexOf('!') < 0; })),
    '"Alfabetic (A–Z)": asked again (name.asc), the series by name, the focus back on "Ordine"; only the most popular order is kept on the TV (' + keptIds.join(', ') + ')');
  await page.evaluate(function () { document.querySelector('#dc-body [data-id="da-all"]').click(); });
  await page.waitForFunction(function () { var s = document.querySelector('#dc-body .dseg.sel'); return s && s.textContent === 'Filme și seriale' && !document.querySelector('#dc-body .dwait'); }, null, { timeout: 15000 });
  await page.evaluate(function () { document.querySelector('#dc-body [data-id="da-sort"]').click(); });
  await sleep(200);
  await page.evaluate(function () { document.querySelector('#dc-gpanel [data-allsort="pop"]').click(); });
  await sleep(400);
  await page.evaluate(function () { document.querySelector('#dc-body [data-tab="newOn"]').click(); });
  await sleep(300);
  av = await allView();
  check(av.tab === 'Nou pe Netflix (SUA)' && av.segs.length === 0, 'back to "Nou pe": no filters there');
  // Apple TV+: from the US catalogue (TMDB has nothing for it in Romania), and it says so
  var bA = tmdbUrls.length;
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="at"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /Apple TV\+/.test(r.textContent); }, null, { timeout: 15000 });
  await sleep(500);
  var ap = await page.evaluate(function () { return { rows: Array.prototype.map.call(document.querySelectorAll('.disc .dtab'), function (e) { return e.textContent; }), cards: __discAll().map(function (c) { return c.querySelector('.cap').textContent; }), src: (document.querySelector('#dc-hero .src') || {}).textContent || '' }; });
  var apple = tmdbUrls.filter(function (u) { return /with_watch_providers=350\b/.test(u); });
  console.log('   Apple TV+: ' + ap.rows.join(' | ') + ' · ' + ap.cards.join(', ') + ' · ' + ap.src);
  check(ap.rows[0] === 'Nou pe Apple TV+ (SUA)' && ap.cards.indexOf('Severance') >= 0 && /\(SUA\)/.test(ap.src) && apple.length >= 2 && apple.every(function (u) { return /watch_region=US/.test(u); }) && tmdbUrls.length - bA <= 5,
    'Apple TV+: "Nou pe Apple TV+ (SUA)" with Severance, every Apple TV+ call in the US catalogue (' + (tmdbUrls.length - bA) + ' new requests, the big picture\'s details included)');
  await shot('descopera-apple-tv-sua');
  // "Seriale noi", right after SkyShowtime: new series on our services, new episodes, new series anywhere
  var bS = tmdbLog.length;
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="series"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && r.textContent === 'Seriale apărute de curând pe streaming'; }, null, { timeout: 15000 });
  await sleep(500);
  var sn = await page.evaluate(function () {
    var chips = Array.prototype.map.call(document.querySelectorAll('.dchips .dchip'), function (e) { return e.textContent; });
    var rows = __discRows();
    return { chips: chips, rows: rows };
  });
  console.log('   Seriale noi: ' + JSON.stringify(sn.rows));
  check(sn.chips.indexOf('Crunchyroll') === sn.chips.indexOf('SkyShowtime') + 1 && sn.chips.indexOf('Hulu') === sn.chips.indexOf('Crunchyroll') + 1 && sn.chips.indexOf('Seriale noi') === sn.chips.indexOf('Hulu') + 1 && Object.keys(sn.rows).join('|') === 'Seriale apărute de curând pe streaming|Sezoane și episoade noi|Alte seriale noi, din ultimele două luni' &&
    sn.rows['Seriale apărute de curând pe streaming'].indexOf('1899') >= 0 && sn.rows['Alte seriale noi, din ultimele două luni'].join() === 'Black Mirror' && sn.rows['Sezoane și episoade noi'].indexOf('Stranger Things') >= 0 && tmdbLog.length - bS <= 10,
    '"Seriale noi" right after the services (SkyShowtime, Crunchyroll, Hulu): just released on streaming, new episodes, other new series (' + (tmdbLog.length - bS) + ' new requests, the new-episode answers kept)');
  await shot('descopera-seriale-noi');
  // Crunchyroll: Romania's catalogue, anime
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="cr"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /Crunchyroll/.test(r.textContent); }, null, { timeout: 15000 });
  await sleep(500);
  var crn = await page.evaluate(function () { return { row: document.querySelector('.disc .dtab').textContent, card: (document.querySelector('.disc .card.rec .cap') || {}).textContent, prov: (document.querySelector('.disc .card.rec .prov') || {}).textContent }; });
  var crCalls = tmdbUrls.filter(function (u) { return /with_watch_providers=283\b/.test(u); });
  check(crn.row === 'Nou pe Crunchyroll' && crn.card === 'Naruto Shippūden' && crn.prov === 'Crunchyroll' && crCalls.length >= 2 && crCalls.every(function (u) { return /watch_region=RO/.test(u); }),
    'Crunchyroll: "Nou pe Crunchyroll" from Romania\'s catalogue (' + JSON.stringify(crn) + ')');
  await shot('descopera-crunchyroll');
  // Hulu: from the US catalogue, like Apple TV+
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="hu"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /Hulu/.test(r.textContent); }, null, { timeout: 15000 });
  await sleep(500);
  var hun = await page.evaluate(function () { return { row: document.querySelector('.disc .dtab').textContent, card: (document.querySelector('.disc .card.rec .cap') || {}).textContent, prov: (document.querySelector('.disc .card.rec .prov') || {}).textContent }; });
  var huCalls = tmdbUrls.filter(function (u) { return /with_watch_providers=15\b/.test(u); });
  check(hun.row === 'Nou pe Hulu (SUA)' && hun.card === 'Peaky Blinders' && hun.prov === 'Hulu' && huCalls.length >= 2 && huCalls.every(function (u) { return /watch_region=US/.test(u); }),
    'Hulu: "Nou pe Hulu (SUA)" from the US catalogue (' + JSON.stringify(hun) + ')');
  await shot('descopera-hulu-sua');
  // the "Gen" button: a list of genres over the page; the pages keep to the genre picked, in every category
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-gen')); });
  await sleep(900);
  var notOpened = await page.evaluate(function () { return !document.getElementById('dc-gpanel') && document.querySelector('.dchip.sel').textContent === 'Hulu'; });
  await key('Enter', 1, 400);
  var gp = await page.evaluate(function () { var p = document.getElementById('dc-gpanel'); return { open: !!p, focus: Nav.current() && Nav.current().getAttribute('data-gen'), pills: p ? p.querySelectorAll('.gpill').length : 0, films: p ? p.querySelectorAll('.gpill small').length : 0 }; });
  await key('ArrowRight', 2, 200); await key('ArrowUp', 3, 150); await key('ArrowLeft', 4, 150);
  var inPanel = await page.evaluate(function () { var c = Nav.current(); return !!(c && c.closest('#dc-gpanel')); });
  check(notOpened && gp.open && gp.focus === '' && gp.pills === 14 && gp.films === 2 && inPanel,
    'the "Gen" button: nothing on focus alone; OK opens the list (focus on "Toate genurile", 13 genres, 2 for films only), the remote stays in it');
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-gen="mys"]')); });
  await sleep(500);
  await shot('descopera-gen-lista');
  await key('Escape', 1, 400);
  var closed = await page.evaluate(function () { return { panel: !!document.getElementById('dc-gpanel'), focus: Nav.current() && Nav.current().id, disc: !!document.querySelector('.home.disc') }; });
  check(!closed.panel && closed.focus === 'dc-gen' && closed.disc, 'Înapoi closes the list and stays on the page');
  var bG = tmdbUrls.length;
  await key('Enter', 1, 400);
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-gen="mys"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var m = document.querySelector('#dc-body .rec-msg'); return m && /Mister/.test(m.textContent); }, null, { timeout: 15000 });
  var gh = await page.evaluate(function () { var b = document.getElementById('dc-gen'); return { btn: b.textContent, on: b.classList.contains('on'), focus: Nav.current() && Nav.current().id, msg: document.querySelector('#dc-body .rec-msg').textContent }; });
  check(gh.btn === 'Gen: Mister ✕' && gh.on && gh.focus === 'dc-gen' && /nimic din genul „Mister”/.test(gh.msg) && tmdbUrls.slice(bG).every(function (u) { return /with_genres=9648/.test(u); }) && tmdbUrls.length > bG,
    '"Mister" picked: the button says so, Hulu has no mystery here, every call asked for the genre (' + gh.msg + ')');
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="nf"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /Netflix .* · Mister$/.test(r.textContent); }, null, { timeout: 15000 });
  await sleep(500);
  var gn = await page.evaluate(function () { return { rows: Array.prototype.map.call(document.querySelectorAll('.disc .dtab'), function (e) { return e.textContent; }), cards: __discAll().map(function (c) { return c.querySelector('.cap').textContent; }), btn: document.getElementById('dc-gen').textContent }; });
  console.log('   Netflix · Mister: ' + gn.rows.join(' | ') + ' · ' + gn.cards.join(', '));
  check(gn.rows[0] === 'Nou pe Netflix (SUA) · Mister' && gn.cards.indexOf('Stranger Things') >= 0 && gn.cards.indexOf('Source Code') >= 0 && gn.cards.indexOf('Ozark') < 0 && gn.cards.indexOf('Edge of Tomorrow') < 0 && gn.btn === 'Gen: Mister ✕',
    'the genre stays when the category changes: "Nou pe Netflix (SUA) · Mister", only mysteries (' + gn.cards.join(', ') + ')');
  var bM = tmdbUrls.length;
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="hu"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var m = document.querySelector('#dc-body .rec-msg'); return m && /Mister/.test(m.textContent); }, null, { timeout: 15000 });
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="nf"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /Netflix .* · Mister$/.test(r.textContent); }, null, { timeout: 15000 });
  var keptG = await page.evaluate(function () { var d = JSON.parse(localStorage.getItem('hh.disc') || '{}'), ids = Object.keys(d.ans || {}); return { genre: ids.filter(function (id) { return id.indexOf('#') > 0; }).length, all: ids.length }; });
  check(keptG.genre === 0 && keptG.all > 10 && tmdbUrls.length === bM, 'the answers for the genre stay in memory only (none of ' + keptG.all + ' on the TV\'s storage), going back asks nothing (' + (tmdbUrls.length - bM) + ')');
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="nf"]')); });
  await sleep(400);
  await shot('descopera-gen-mister');
  // a genre for films only on a page of series: says so, asks nothing
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-gen')); });
  await key('Enter', 1, 400);
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-gen="horror"]')); });
  await key('Enter', 1, 300);
  var bH = tmdbUrls.length;
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="series"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var m = document.querySelector('#dc-body .rec-msg'); return m && /doar la filme/.test(m.textContent); }, null, { timeout: 15000 });
  await sleep(300);
  check(tmdbUrls.length === bH, '"Horror" on "Seriale noi": "doar la filme", nothing asked');
  // "Toate genurile": back to every genre
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-gen')); });
  await key('Enter', 1, 400);
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && r.textContent === 'Seriale apărute de curând pe streaming'; }, null, { timeout: 15000 });
  var ga = await page.evaluate(function () { var b = document.getElementById('dc-gen'); return { btn: b.textContent, on: b.classList.contains('on') }; });
  check(ga.btn === 'Gen: Toate' && !ga.on, '"Toate genurile": every genre again, the rows as before');
  // with the Magic Remote pointer: a click opens the list, a click on a genre picks it, the focus stays usable
  await page.click('#dc-gen'); await sleep(400);
  var pc1 = await page.evaluate(function () { return !!document.getElementById('dc-gpanel') && Nav.current() && Nav.current().getAttribute('data-gen') === ''; });
  await page.click('[data-gen="com"]'); await sleep(500);
  var pc2 = await page.evaluate(function () { var c = Nav.current(); return !document.getElementById('dc-gpanel') && !!c && c.id === 'dc-gen' && document.body.contains(c) && c.textContent === 'Gen: Comedie ✕'; });
  await page.click('#dc-gen'); await sleep(400); await page.click('[data-gen=""]'); await sleep(500);
  var pc3 = await page.evaluate(function () { return document.getElementById('dc-gen').textContent === 'Gen: Toate'; });
  await page.mouse.move(5, 5); await key('ArrowDown', 1, 200); await key('ArrowUp', 1, 200);
  check(pc1 && pc2 && pc3, 'with the pointer: a click opens the list (focus on "Toate genurile"), a click on "Comedie" picks it, focus back on the button');
  // "În curând": by date, with the date on the card and the service or the cinema
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="soon"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && r.textContent === 'În curând'; }, null, { timeout: 15000 });
  await sleep(800);
  var soon = await page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.disc .dgrid .card'), function (c) { return [c.querySelector('.cap').textContent, (c.querySelector('.date') || {}).textContent || '', (c.querySelector('.prov') || {}).textContent || '', c.querySelector('.cap2').textContent]; });
  });
  console.log('   În curând: ' + soon.map(function (x) { return x.join(' / '); }).join(' | '));
  var order = soon.map(function (x) { return x[0]; });
  check(order.join('|') === 'Interstellar|Severance|Blade Runner 2049|Stranger Things' && soon[1][2] === 'Apple TV+' && soon[1][3] === 'Sezonul 3' && soon[0][2] === 'În cinema' && !!soon[0][1],
    '"În curând": by date (a film already out and a series without a date left out), dates on the cards, "Sezonul 3" for a new season');
  await shot('descopera-in-curand');
  await page.evaluate(function () { Nav.focus(__discShow('tmt66732')); });
  await sleep(900);
  var stSrc = await page.evaluate(function () { return document.querySelector('#dc-hero .src').textContent; });
  check(/pe Netflix/.test(stSrc) && !/SUA/.test(stSrc), '"În curând": a series on Netflix here says plain "Netflix" (' + stSrc + ')');
  // add to "Lista mea" from here: the card says so, the list says where it came from
  await page.evaluate(function () { Nav.focus(__discShow('tmt95396')); });
  await sleep(900);
  var hsrc = await page.evaluate(function () { return document.querySelector('#dc-hero .src').textContent; });
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-add')); });
  var cnt0 = await page.evaluate(function () { return Recs.listCount('demo'); });
  await key('Enter', 1, 600);
  var added = await page.evaluate(function () { var x = Recs.list('demo').filter(function (i) { return i.c.id === 'tmt95396'; })[0]; return { n: Recs.listCount('demo'), from: x && x.from, badge: !!document.querySelector('.card[data-rec="tmt95396"] .inlist'), btn: document.getElementById('dc-add').textContent }; });
  check(/^Sezonul 3 pe Apple TV\+ \(SUA\), din /.test(hsrc) && added.n === cnt0 + 1 && added.from && added.from.t === 'disc' && added.from.name === 'În curând' && added.badge && /Scoate/.test(added.btn),
    '"Adaugă în listă": in the list (from "Descoperă · În curând"), the card says "în listă" (big picture: ' + hsrc + ')');
  // "Mai multe": where it can be watched
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="hb"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && /HBO Max/.test(r.textContent); }, null, { timeout: 15000 });
  await sleep(600);
  await page.evaluate(function () { App.go('rec', { id: 'tmt1398', from: 'discover', via: 'Nou pe HBO Max' }); });
  await page.waitForSelector('.rec-detail .where', { timeout: 10000 }).catch(function () {});
  await sleep(600);
  var wh = await page.evaluate(function () { return { where: (document.querySelector('.rec-detail .where') || {}).textContent || '', attrib: document.querySelector('.rec-detail .attrib').textContent, h: document.querySelector('.rec-detail h1').textContent }; });
  check(wh.h === 'The Sopranos' && /Cu abonament/.test(wh.where) && /HBO Max/.test(wh.where) && !/Peacock/.test(wh.where) && /JustWatch/.test(wh.attrib), '"Mai multe": "Unde îl vezi" in Romania (' + wh.where + '), JustWatch named');
  await page.evaluate(function () { document.getElementById('toast').classList.add('hidden'); });
  await shot('descopera-mai-multe');
  await page.evaluate(function () { App.go('rec', { id: 'tmt95396', from: 'discover' }); });
  await page.waitForSelector('.rec-detail .where', { timeout: 10000 }).catch(function () {});
  var whA = await page.evaluate(function () { return (document.querySelector('.rec-detail .where') || {}).textContent || ''; });
  check(/Cu abonamentApple TV\+ \(SUA\)/.test(whA) && !/Peacock/.test(whA), '"Unde îl vezi" for an Apple TV+ series: "Apple TV+ (SUA)" (' + whA + ')');
  await key('Escape', 1, 500);
  await page.evaluate(function () { App.go('rec', { id: 'tmm137113', from: 'discover' }); });
  await page.waitForSelector('.rec-detail .where', { timeout: 10000 }).catch(function () {});
  var whN = await page.evaluate(function () { return (document.querySelector('.rec-detail .where') || {}).textContent || ''; });
  await key('Escape', 1, 500);
  await page.evaluate(function () { App.go('rec', { id: 'tmt66732', from: 'discover' }); });
  await page.waitForSelector('.rec-detail .where', { timeout: 10000 }).catch(function () {});
  var whS = await page.evaluate(function () { return (document.querySelector('.rec-detail .where') || {}).textContent || ''; });
  check(/Cu abonamentNetflix \(SUA\)/.test(whN) && /Cu abonamentNetflix/.test(whS) && !/SUA/.test(whS),
    '"Unde îl vezi": "Netflix (SUA)" for a film only on Netflix in the US (' + whN + '), plain "Netflix" for a series on Netflix here too (' + whS + ')');
  await key('Escape', 1, 500);
  await page.evaluate(function () { App.go('rec', { id: 'tmm693134', from: 'discover' }); });
  await sleep(1200);
  var onSt = await page.evaluate(function () { return { tag: document.querySelector('.rec-detail .tag').textContent, btn: (document.getElementById('rc-open') || {}).textContent || '', add: !!document.getElementById('rc-list') }; });
  check(/pe stick/.test(onSt.tag) && /Deschide/.test(onSt.btn) && !onSt.add, 'a title already on the stick: "' + onSt.tag + '" and "Deschide" instead of "Adaugă în listă"');
  await key('Escape', 1, 500); await key('Escape', 1, 900);
  // back on the page: from what was kept, nothing asked; a video starting stops the work
  var b2 = tmdbLog.length;
  await page.evaluate(function () { App.go('discover'); });
  await sleep(1000);
  check(tmdbLog.length - b2 <= 1, 'opened again: shown at once from the kept answers (' + (tmdbLog.length - b2) + ' requests, the big picture\'s details at most)');
  delayMs = 700;
  await page.evaluate(function () { Disc.forget(); Nav.focus(document.querySelector('[data-chip="new"]')); });
  await key('Enter', 1, 100);
  await page.evaluate(function () { var e = Data.lib().byItem.f1_dh1; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  var b3 = tmdbLog.length;
  await sleep(3000);
  check(tmdbLog.length - b3 <= 3, 'a video started while "Nou pe streaming" loaded again: the work stopped (' + (tmdbLog.length - b3) + ' requests already on their way, none after)');
  await page.evaluate(function () { Player.close && Player.close(); });
  delayMs = 0;
  await sleep(800);

  // 11b. Up from the big picture goes to the category shown, and resting there does not change it
  await page.evaluate(function () { App.go('discover'); });
  await page.waitForSelector('.disc .rec-hero', { timeout: 30000 });
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="soon"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && r.textContent === 'În curând'; }, null, { timeout: 15000 });
  await sleep(600);
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-more')); });
  await key('ArrowUp', 1, 1400);
  var up = await page.evaluate(function () { return { focus: Nav.current().getAttribute('data-chip'), sel: document.querySelector('.dchip.sel').getAttribute('data-chip'), row: document.querySelector('.disc .dtab').textContent }; });
  check(up.focus === 'soon' && up.sel === 'soon' && up.row === 'În curând', 'Up from the big picture: on "În curând", the category shown, and it stays (' + JSON.stringify(up) + ')');

  // 11c. no internet, answers kept for days: the old rows and a note; a title kept with its Romanian name (0.3.13)
  var keep2 = await page.evaluate(function () {
    var d = JSON.parse(localStorage.getItem('hh.disc')); Object.keys(d.ans).forEach(function (k) { d.ans[k].at = Date.now() - 5 * 864e5; });
    var r = JSON.parse(localStorage.getItem('hh.recs.demo'));
    r.list.items.tmm335984 = { c: { id: 'tmm335984', src: 'tmdb', type: 'movie', tmdbId: 335984, name: 'Vânătorul de recompense 2049', year: 2017, kind: 'movie', poster: 'https://image.tmdb.org/t/p/w342/ro.jpg' }, at: Date.now() - 2 * 864e5, from: { t: 'because', name: 'Inception' } };
    return { 'hh.disc': JSON.stringify(d), 'hh.disc.chip': JSON.stringify('soon'), 'hh.recs.demo': JSON.stringify(r) };
  });
  offline = true;
  await boot(FILES.concat([['Filme/Dune Part Two (2024)/Dune.Part.Two.2024.1080p.mkv', 'f1_dune']]), keep2);
  var b4 = tmdbLog.length;
  await page.evaluate(function () { App.go('discover'); });
  await page.waitForSelector('#dc-note', { timeout: 30000 }).catch(function () {});
  var off = await page.evaluate(function () { return { row: (document.querySelector('.disc .dtab') || {}).textContent, note: (document.getElementById('dc-note') || {}).textContent || '', cards: __discAll().length }; });
  check(off.row === 'În curând' && off.cards > 0 && /ce am găsit ultima dată/.test(off.note) && tmdbLog.length - b4 <= 4,
    'no internet: the rows found 5 days ago, and "' + off.note + '" (' + (tmdbLog.length - b4) + ' requests, then it stopped)');
  await sleep(1200);
  await shot('descopera-fara-internet');
  await page.evaluate(function () { App.go('mylist'); });
  await sleep(1500);
  await page.evaluate(function () { App.go('discover'); });
  await sleep(1500);
  var off2 = await page.evaluate(function () { return __discAll().length; });
  check(off2 > 0 && off2 === off.cards, 'still no internet, opened again: the old rows are still there (' + off2 + ' cards)');
  // TMDB refuses the key: the rows stay, the note says so; OK on the category tries again
  offline = false;
  await page.evaluate(function () { localStorage.setItem('hh.tmdbKey', JSON.stringify('wrongkey0123456789abcdef01234567')); Nav.focus(document.querySelector('[data-chip="soon"]')); });
  await page.evaluate(function () { var n = document.getElementById('dc-note'); if (n) n.parentNode.removeChild(n); });
  var b5 = tmdbLog.length;
  await key('Enter', 1, 2500);
  var bad = await page.evaluate(function () { return { note: (document.getElementById('dc-note') || {}).textContent || '', cards: __discAll().length }; });
  check(tmdbLog.length > b5 && /nu a acceptat cheia/.test(bad.note) && bad.cards === off.cards, 'OK on the category tries again; a key TMDB refuses: "' + bad.note + '", the rows stay');
  // the key is good again: the list's title gets its English name, in the same place
  await page.evaluate(function (k) { localStorage.setItem('hh.tmdbKey', JSON.stringify(k)); }, KEY);
  var b6 = tmdbLog.length;
  await page.evaluate(function () { App.go('mylist'); });
  await page.waitForFunction(function () { return Array.prototype.some.call(document.querySelectorAll('.mylist .card .cap'), function (e) { return e.textContent === 'Blade Runner 2049'; }); }, null, { timeout: 15000 }).catch(function () {});
  var ren = await page.evaluate(function () {
    var x = Recs.list('demo').filter(function (i) { return i.c.id === 'tmm335984'; })[0];
    return { caps: Array.prototype.map.call(document.querySelectorAll('.mylist .card .cap'), function (e) { return e.textContent; }), name: x && x.c.name, names: x && x.c.names, poster: x && x.c.poster, from: x && x.from, ago: Math.round((Date.now() - (x && x.at)) / 864e5) };
  });
  console.log('   list: ' + JSON.stringify(ren));
  check(ren.caps.indexOf('Blade Runner 2049') >= 0 && ren.caps.indexOf('Vânătorul de recompense 2049') < 0 && ren.names === 'en' && /p-335984/.test(ren.poster) && ren.from && ren.from.name === 'Inception' && ren.ago === 2,
    '"Lista mea": a title kept with its Romanian name now has its English name and cover, still added 2 days ago from "Inception"');
  check(tmdbLog.slice(b6).indexOf('/movie/335984') >= 0, 'one short request for it (' + tmdbLog.slice(b6).join(', ') + ')');
  await shot('lista-mea-titluri-in-engleza');

  // 13. 0.3.18: no small text under the pages (it is in Setări › Despre), the thin strip from the second row of
  //     "Descoperă", and trailers (the cover, "Mai multe", a title on the stick) opened in the TV's YouTube app
  var launches = [], launchFails = 0;
  await page.route(/\/luna-sys\//, function (route) {
    var r = route.request(), body = {}; try { body = JSON.parse(r.postData() || '{}'); } catch (e) { /* none */ }
    var isLaunch = /applicationManager\/launch$/.test(decodeURIComponent(r.url()));
    if (isLaunch) launches.push(body);
    var fail = isLaunch && launchFails > 0; if (fail) launchFails--;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fail ? { returnValue: false, errorCode: -101, errorText: 'The application cannot be found' } : { returnValue: true }) });
  });
  var notes = {};
  for (var pg of ['home', 'foryou', 'discover', 'mylist']) {
    await page.evaluate(function (p) { App.go(p); }, pg);
    await sleep(1500);
    notes[pg] = await page.evaluate(function () { return document.querySelectorAll('.footnote').length + (/TMDB API|API-ul TMDB/.test(document.body.textContent) ? 10 : 0); });
  }
  check(Object.keys(notes).every(function (k) { return notes[k] === 0; }), 'the small text under Acasă, Pentru tine, Descoperă and Lista mea is gone (' + JSON.stringify(notes) + ')');
  // the strip: on the second row, under the menu, with the title in focus; the first row keeps the big cover
  await page.evaluate(function () { Disc.setChip('new'); App.go('discover'); });
  await page.waitForFunction(function () { return document.querySelectorAll('.disc .dgrid + .dgrid .card').length > 0; }, null, { timeout: 15000 });
  await page.mouse.move(960, 1);
  await page.evaluate(function () { Nav.focus(document.querySelector('.disc .dgrid .card')); });
  await sleep(900);
  var row1 = await page.evaluate(function () {
    window.__dcBd = document.querySelector('#dc-hero .bd');
    return { on: document.getElementById('dc-strip').classList.contains('on'), top: Math.round(document.querySelector('.disc .row-block').getBoundingClientRect().top), hero: document.querySelector('#dc-hero h1').textContent };
  });
  await key('ArrowDown', 1, 1600);
  var row2 = await page.evaluate(function () {
    var s = document.getElementById('dc-strip'), cur = Nav.current(), blocks = document.querySelectorAll('.disc #dc-body .row-block'), st = s.querySelector('.dstrip');
    var r = st ? st.getBoundingClientRect() : {}, tb = document.querySelector('.disc .topbar').getBoundingClientRect();
    return { on: s.classList.contains('on'), focus: cur.getAttribute('data-id'), t: (s.querySelector('.t') || {}).textContent, hero: document.querySelector('#dc-hero h1').textContent,
      cap: cur.querySelector('.cap').textContent, sameBd: document.querySelector('#dc-hero .bd') === window.__dcBd, src: (s.querySelector('.src') || {}).textContent || '', meta: (s.querySelector('.metaline') || {}).textContent || '', top: Math.round(blocks[1].getBoundingClientRect().top),
      stripTop: Math.round(r.top), stripBottom: Math.round(r.bottom), menuBottom: Math.round(tb.bottom), poster: !!s.querySelector('.sp img') };
  });
  console.log('   strip: ' + JSON.stringify(row2) + ' row 1: ' + JSON.stringify(row1));
  check(!row1.on && row2.on && /^g:/.test(row2.focus) && row2.t === row2.cap && /^Nou pe /.test(row2.src) && /★|TMDB/.test(row2.meta) && row2.poster,
    'second row: the strip shows the title in focus ("' + row2.t + '", ' + row2.src + '); not on the first row');
  check(row2.cap !== row1.hero && row2.hero === row1.hero && row2.sameBd, 'the cover out of sight is not drawn again while the strip is shown (still "' + row2.hero + '")');
  check(row2.stripTop >= row2.menuBottom && Math.abs(row2.top - 250) <= 2 && row2.stripBottom < row2.top, 'the strip sits under the menu and the second row right under it (row at ' + row2.top + ' px)');
  await key('ArrowRight', 1, 40);
  var row2b = await page.evaluate(function () { var s = document.getElementById('dc-strip'); return { on: s.classList.contains('on'), t: (s.querySelector('.t') || {}).textContent, focus: Nav.current().querySelector('.cap').textContent }; });
  check(row2b.on && row2b.t === row2b.focus, 'the strip follows the focus along the row, at once (' + row2b.t + ')');
  await sleep(900);
  await shot('descopera-banda-randul-2');
  // Back from the second row: up to the menu, the page back at the top, no strip over the categories
  await key('Escape', 1, 900);
  var bk = await page.evaluate(function () {
    var s = document.getElementById('dc-strip'), chip = document.querySelector('.dchip.sel').getBoundingClientRect(), hit = document.elementFromPoint(chip.left + chip.width / 2, chip.top + chip.height / 2);
    return { on: s.classList.contains('on'), focus: Nav.current().getAttribute('data-id'), chipHit: !!(hit && hit.closest('.dchip')) };
  });
  check(!bk.on && bk.focus === 'm-discover' && bk.chipHit, 'Back from the second row: on the menu, the categories visible and clickable, no strip (' + JSON.stringify(bk) + ')');
  // the wheel (Magic Remote): the strip comes with the page, not with the focus
  await page.evaluate(function () { Nav.focus(document.querySelector('.disc .dgrid .card')); });
  await sleep(700);
  await page.evaluate(function () { var sc = document.getElementById('dc-scroll'), b = sc.querySelectorAll('#dc-body .row-block')[1]; Nav.scrollBy(sc, 'y', Math.round(b.getBoundingClientRect().top - 250)); });
  await sleep(700);
  var wh1 = await page.evaluate(function () { var s = document.getElementById('dc-strip'); return { on: s.classList.contains('on'), t: (s.querySelector('.t') || {}).textContent, hero: document.querySelector('#dc-hero h1').textContent }; });
  await page.evaluate(function () { var sc = document.getElementById('dc-scroll'); Nav.scrollBy(sc, 'y', -Nav.offset(sc, 'y')); });
  await sleep(700);
  var wh2 = await page.evaluate(function () { return document.getElementById('dc-strip').classList.contains('on'); });
  check(wh1.on && wh1.t === wh1.hero && !wh2, 'moved by the wheel: the strip at the second row (' + wh1.t + '), gone at the top');
  // down from the second card, two steps along the second row, then up: the focus lands on another card of the first row
  await page.evaluate(function () { Nav.focus(document.querySelectorAll('.disc .dgrid')[0].querySelectorAll('.card')[1]); });
  await sleep(900);
  await key('ArrowDown', 1, 700);
  await key('ArrowRight', 2, 400);
  var upBefore = await page.evaluate(function () { return document.querySelector('#dc-hero h1').textContent; });
  await key('ArrowUp', 1, 30);
  var up0 = await page.evaluate(function () { return { hero: document.querySelector('#dc-hero h1').textContent, cap: Nav.current().querySelector('.cap').textContent }; });
  console.log('   up: cover before "' + upBefore + '", ' + JSON.stringify(up0));
  await sleep(1400);
  var back1 = await page.evaluate(function () { return { on: document.getElementById('dc-strip').classList.contains('on'), top: Math.round(document.querySelector('.disc #dc-body .row-block').getBoundingClientRect().top), focus: Nav.current().getAttribute('data-id'), hero: document.querySelector('#dc-hero h1').textContent }; });
  check(!back1.on && /^g:/.test(back1.focus) && back1.top >= 168, 'back on the first row: no strip, the cover above it as before (row at ' + back1.top + ' px; ' + row1.top + ' coming from the cover)');
  check(upBefore !== up0.cap && up0.hero === up0.cap && back1.hero === up0.cap, 'going up, the cover is already the card the focus lands on ("' + up0.hero + '") before it comes into sight');
  // down and straight back up to the same card: the cover already shows it, with its details, so nothing is drawn
  await page.evaluate(function () { Nav.focus(document.querySelector('.disc .dgrid .card')); });
  await sleep(1600);
  await page.evaluate(function () { Nav.focus(document.querySelector('.disc .dgrid + .dgrid .card')); });
  await sleep(900);
  await page.evaluate(function () {
    window.__dcMut = 0; window.__dcObs = new MutationObserver(function (l) { window.__dcMut += l.length; });
    window.__dcObs.observe(document.getElementById('dc-hero'), { subtree: true, childList: true, attributes: true, characterData: true });
    Nav.focus(document.querySelector('.disc .dgrid .card'));
  });
  await sleep(1400);
  var du = await page.evaluate(function () { window.__dcObs.disconnect(); return { mut: window.__dcMut, hero: document.querySelector('#dc-hero h1').textContent, cap: Nav.current().querySelector('.cap').textContent, blurb: !!document.querySelector('#dc-hero .blurb') }; });
  check(du.mut === 0 && du.hero === du.cap && du.blurb, 'down and back up to the same card: the cover is not drawn again (' + du.mut + ' changes, "' + du.hero + '")');
  // up from the second row straight onto a button of a cover that is out of date: the focus stays on the cover
  await page.evaluate(function () { Nav.focus(document.querySelector('.disc .dgrid .card')); });
  await sleep(1400);
  var stale = await page.evaluate(function () {
    var two = document.querySelector('.disc .dgrid + .dgrid .card'); if (!two || !document.querySelector('#dc-hero .actions .btn')) return null;
    Nav.focus(two); return two.querySelector('.cap').textContent;
  });
  await sleep(900);
  if (stale) stale = await page.evaluate(function (name) {
    Nav.focus(document.querySelector('#dc-hero .actions .btn'));   // the cover still shows the title of the first line
    var cur = Nav.current(), first = document.querySelector('#dc-hero .actions .btn');
    return { inPage: document.body.contains(cur), id: cur.id, first: first && first.id, hero: document.querySelector('#dc-hero h1').textContent, want: name, ring: cur.classList.contains('focus') };
  }, stale);
  check(stale && stale.inPage && stale.ring && stale.id === stale.first && stale.hero === stale.want, 'up onto a button of an out-of-date cover: the focus lands on the new cover\'s button in the same place (' + JSON.stringify(stale) + ')');
  // a trailer on the cover: third, after "Mai multe", only when the title has one (Severance has; the YouTube one is used)
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="soon"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var r = document.querySelector('.disc .dtab'); return r && r.textContent === 'În curând'; }, null, { timeout: 15000 });
  await page.evaluate(function () { Nav.focus(__discShow('tmt95396')); });
  await page.waitForSelector('#dc-trailer', { timeout: 5000 }).catch(function () {});
  var tr = await page.evaluate(function () { var b = document.getElementById('dc-trailer'); return b ? { yt: b.getAttribute('data-yt'), order: Array.prototype.map.call(document.querySelectorAll('#dc-hero .actions .btn'), function (x) { return x.id; }).join(','), text: b.textContent.trim() } : null; });
  check(tr && tr.yt === 'xEQP4VVuyrY' && tr.order === 'dc-add,dc-more,dc-trailer' && tr.text === 'Trailer',
    'the cover has "Trailer" after "Mai multe" (' + (tr && tr.order) + '), the YouTube trailer, not the teaser or the one elsewhere');
  check(tmdbUrls.some(function (u) { return /\/tv\/95396\?/.test(u) && /append_to_response=[^&]*videos/.test(u) && /include_video_language=/.test(u); }), 'the trailer comes with the details already asked (one request)');
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-trailer')); });
  await key('Enter', 1, 700);
  var toast1 = await page.evaluate(function () { return document.getElementById('toast').textContent; });
  check(launches.length === 1 && launches[0].id === 'youtube.leanback.v4' && launches[0].params && launches[0].params.contentTarget === 'v=xEQP4VVuyrY' && /Se deschide trailerul/.test(toast1),
    'OK on "Trailer": the YouTube app opens on it (' + JSON.stringify(launches[0]) + '), "' + toast1 + '"');
  await shot('descopera-trailer');
  launchFails = 1;
  await key('Enter', 1, 900);
  check(launches.length === 3 && launches[2].id === 'com.webos.app.browser' && launches[2].params.target === 'https://www.youtube.com/watch?v=xEQP4VVuyrY', 'no YouTube app: the browser opens the trailer instead');
  launchFails = 2;
  await key('Enter', 1, 900);
  var toast2 = await page.evaluate(function () { return document.getElementById('toast').textContent; });
  check(launches.length === 5 && /Nu am putut deschide YouTube/.test(toast2), 'neither starts: "' + toast2 + '"');
  // a title without a trailer: no button; "Mai multe": after "Adaugă în listă"
  var noTr = await page.evaluate(function () { Nav.focus(__discShow('tmm157336')); return true; });
  await sleep(1500);
  noTr = await page.evaluate(function () { return { h: document.querySelector('#dc-hero h1').textContent, btn: !!document.getElementById('dc-trailer') }; });
  check(noTr.h === 'Interstellar' && !noTr.btn, 'a title without a trailer: no button (' + noTr.h + ')');
  // one list at a time (tabs under the cover), filled downwards; "Încarcă mai multe" asks TMDB's next page (2026-11-29)
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-chip="nf"]')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { var t = document.querySelector('.disc .dtab.sel'); return t && /Netflix/.test(t.textContent); }, null, { timeout: 15000 });
  await sleep(600);
  var g1 = await page.evaluate(function () {
    var lines = document.querySelectorAll('.disc .dgrid');
    return { tabs: Array.prototype.map.call(document.querySelectorAll('.disc .dtab'), function (t) { return t.textContent; }), sel: document.querySelector('.disc .dtab.sel').textContent,
      n: document.querySelectorAll('.disc .dgrid .card').length, perLine: lines.length ? lines[0].querySelectorAll('.card').length : 0, btn: !!document.getElementById('dc-loadmore'),
      first: document.querySelector('.disc .dgrid .card .cap').textContent };
  });
  await page.evaluate(function () { Nav.focus(document.querySelectorAll('.disc .dtab')[1]); });
  await key('Enter', 1, 500);
  var g2 = await page.evaluate(function () { return { sel: document.querySelector('.disc .dtab.sel').textContent, focus: Nav.current() && Nav.current().getAttribute('data-tab'), first: document.querySelector('.disc .dgrid .card .cap').textContent }; });
  check(g1.tabs.join('|') === 'Nou pe Netflix (SUA)|Populare acum pe Netflix (SUA)|Toate pe Netflix (SUA)' && g1.sel === g1.tabs[0] && g1.n > 0 && g1.perLine <= 7 && g1.btn && g2.sel === g1.tabs[1] && g2.focus === 'popularOn' && g2.first !== g1.first,
    'Descoperă: the lists are tabs under the cover, the one chosen fills the page 7 a line; OK on another tab shows it (' + JSON.stringify([g1, g2]) + ')');
  var u0 = tmdbUrls.length, n0 = await page.evaluate(function () { return document.querySelectorAll('.disc .dgrid .card').length; });
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-loadmore')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function (n) { return document.querySelectorAll('.disc .dgrid .card').length > n; }, n0, { timeout: 15000 }).catch(function () {});
  await sleep(500);
  var m1 = await page.evaluate(function (n) { var c = Nav.current(); return { n: document.querySelectorAll('.disc .dgrid .card').length, focus: c && c.querySelector('.cap') && c.querySelector('.cap').textContent, idx: Array.prototype.indexOf.call(document.querySelectorAll('.disc .dgrid .card'), c), btn: !!document.getElementById('dc-loadmore') }; }, n0);
  var asked2 = tmdbUrls.slice(u0).filter(function (u) { return /page=2/.test(u); });
  check(m1.n > n0 && m1.idx === n0 && / II$/.test(m1.focus) && m1.btn && asked2.length === 2 && asked2.every(function (u) { return /with_watch_providers=8\b/.test(u); }),
    '"Încarcă mai multe": page 2 of this list\'s two calls only, the new titles at the end, the focus on the first new one (' + JSON.stringify(m1) + ', ' + asked2.length + ' requests)');
  await shot('descopera-grila-mai-multe');
  // no internet while asking for more: says so, the button stays, the page is asked again later (review, 2026-11-30)
  offline = true;
  await page.evaluate(function () { document.getElementById('toast').textContent = ''; Nav.focus(document.getElementById('dc-loadmore')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { return /internet|TMDB/i.test(document.getElementById('toast').textContent); }, null, { timeout: 15000 }).catch(function () {});
  var mo = await page.evaluate(function () { var b = document.getElementById('dc-loadmore'); return { btn: !!b, label: b && b.textContent, toast: document.getElementById('toast').textContent, n: document.querySelectorAll('.disc .dgrid .card').length, pages: Disc.pagesOf('nf', 'popularOn') }; });
  offline = false;
  check(mo.btn && /Încarcă mai multe/.test(mo.label) && !/Nu mai sunt/.test(mo.toast) && mo.toast && mo.n === m1.n && mo.pages === 2,
    '"Încarcă mai multe" without internet: not "nothing more", the button stays, page 3 not counted (' + JSON.stringify(mo) + ')');
  await page.evaluate(function () { Nav.focus(document.getElementById('dc-loadmore')); });
  await key('Enter', 1, 300);
  await page.waitForFunction(function () { return !document.getElementById('dc-loadmore'); }, null, { timeout: 15000 }).catch(function () {});
  var m2 = await page.evaluate(function () { return { btn: !!document.getElementById('dc-loadmore'), toast: document.getElementById('toast').textContent, n: document.querySelectorAll('.disc .dgrid .card').length }; });
  check(!m2.btn && /Nu mai sunt/.test(m2.toast) && m2.n === m1.n, 'nothing more from TMDB: "' + m2.toast + '", the button goes away');
  await page.evaluate(function () { App.go('rec', { id: 'tmt95396', from: 'discover' }); });
  await page.waitForSelector('#rc-trailer', { timeout: 8000 }).catch(function () {});
  var rcOrder = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.rec-detail .actions .btn'), function (x) { return x.id; }).join(','); });
  var nl = launches.length;
  await page.evaluate(function () { Nav.focus(document.getElementById('rc-trailer')); });
  await key('Enter', 1, 600);
  check(/^rc-list,rc-trailer,rc-nope$/.test(rcOrder) && launches.length === nl + 1 && launches[nl].params.contentTarget === 'v=xEQP4VVuyrY', '"Mai multe": "Trailer" after "Adaugă în listă" (' + rcOrder + ') and it opens');
  await key('Escape', 1, 600);
  await page.evaluate(function () { App.go('rec', { id: 'tmt1398', from: 'discover' }); });
  await page.waitForSelector('.rec-detail .where', { timeout: 10000 }).catch(function () {});
  await sleep(300);
  check(await page.evaluate(function () { return !document.getElementById('rc-trailer'); }), '"Mai multe" for a title without a trailer: no button');
  await key('Escape', 1, 600);
  // "Pentru tine": on the cover too, between "Mai multe" and "Nu mă interesează" (a card whose details were not asked yet gets a trailer)
  await page.evaluate(function () { App.go('foryou'); });
  await page.waitForSelector('.foryou .card.rec', { timeout: 15000 });
  var fyIds = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.foryou .card.rec'), function (c) { return c.getAttribute('data-rec'); }); });
  var fyPick = fyIds.filter(function (id) { var m = /^tm([mt])(\d+)$/.exec(id); return m && !tmdbUrls.some(function (u) { return u.indexOf('/' + (m[1] === 'm' ? 'movie' : 'tv') + '/' + m[2] + '?') === 0; }); })[0];
  if (fyPick) { var fm = /^tm([mt])(\d+)$/.exec(fyPick); VIDEOS[(fm[1] === 'm' ? 'movie' : 'tv') + '/' + fm[2]] = [{ site: 'YouTube', key: 'fyTrailer01', type: 'Trailer', official: true, iso_639_1: 'en', published_at: '2020-01-01T00:00:00.000Z' }]; }
  await page.evaluate(function (id) { Nav.focus(document.querySelector('.foryou .card[data-rec="' + id + '"]')); }, fyPick);
  await sleep(350);   // the cover has followed the focus; its details come a moment later
  var fyBefore = tmdbUrls.length;
  await page.evaluate(function () { window.__fyHero = document.getElementById('fy-hero'); window.__fyBd = document.querySelector('#fy-hero .bd'); window.__fyImg = document.querySelector('#fy-hero .bd img'); window.__fyH1 = document.querySelector('#fy-hero h1'); });
  await page.waitForSelector('#fy-trailer', { timeout: 5000 }).catch(function () {});
  var fyKept = await page.evaluate(function () { return { hero: document.getElementById('fy-hero') === window.__fyHero, bd: document.querySelector('#fy-hero .bd') === window.__fyBd, img: !!window.__fyImg && document.querySelector('#fy-hero .bd img') === window.__fyImg, h1: document.querySelector('#fy-hero h1') === window.__fyH1 }; });
  check(tmdbUrls.length > fyBefore && fyKept.hero && fyKept.bd && fyKept.img, 'the details fill the cover in place: the panel and its picture are kept (' + JSON.stringify(fyKept) + ')');
  var fy = await page.evaluate(function () { var b = document.getElementById('fy-trailer'); return { order: Array.prototype.map.call(document.querySelectorAll('#fy-hero .actions .btn'), function (x) { return x.id; }).join(','), yt: b && b.getAttribute('data-yt') }; });
  nl = launches.length;
  await page.evaluate(function () { var b = document.getElementById('fy-trailer'); if (b) b.click(); });
  await sleep(500);
  check(!!fyPick && fy.order === 'fy-add,fy-more,fy-trailer,fy-nope' && fy.yt === 'fyTrailer01' && launches.length === nl + 1 && launches[nl].params.contentTarget === 'v=fyTrailer01',
    '"Pentru tine": "Trailer" on the cover (' + fy.order + ') and it opens');
  // "Lista mea" (Severance is in it): on the cover too
  await page.evaluate(function () { App.go('mylist'); });
  await page.waitForSelector('.mylist .card.rec', { timeout: 8000 });
  await page.evaluate(function () { Nav.focus(document.querySelector('.mylist .card[data-rec="tmt95396"]')); });
  await page.waitForSelector('#ml-trailer', { timeout: 5000 }).catch(function () {});
  var mlOrder = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#ml-hero .actions .btn'), function (x) { return x.id; }).join(','); });
  check(mlOrder === 'ml-more,ml-trailer,ml-remove', '"Lista mea": "Trailer" on the cover (' + mlOrder + ')');
  // a title on the stick: asked when its page stays open a moment, then shown after the play buttons
  var bT = tmdbUrls.length, bA = aniLog.length;
  async function stickPage(name) {
    await page.evaluate(function (n) { var lib = Data.lib(), k = Object.keys(lib.titles).filter(function (x) { return lib.titles[x].title === n; })[0]; App.go('detail', { key: k }); }, name);
    await page.waitForSelector('#d-trailer', { timeout: 4000 }).catch(function () {});
    await sleep(300);
    return page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.detail-head .actions .btn'), function (x) { return x.id; }).join(','); });
  }
  var bbOrder = await stickPage('Breaking Bad');
  var bbAsked = tmdbUrls.slice(bT).map(function (u) { return u.split('?')[0]; });
  check(/d-trailer,(d-hide,)?d-correct$/.test(bbOrder) && bbAsked.join(',') === '/find/tt0903747,/tv/1396/videos',
    'Breaking Bad on the stick: "Trailer" after the play buttons (' + bbOrder + '), found by its IMDb id (' + bbAsked.join(', ') + ')');
  await page.evaluate(function () { Nav.focus(document.getElementById('d-trailer')); });
  nl = launches.length;
  await key('Enter', 1, 600);
  check(launches.length === nl + 1 && launches[nl].params.contentTarget === 'v=HhesaQXLuRY', 'and it opens in YouTube');
  await shot('stick-trailer');
  await key('Escape', 1, 600);
  var bleach = await stickPage('Bleach');
  check(/^d-next,d-trailer,d-correct$/.test(bleach) && aniLog.slice(bA).join(',') === 'trailer/269', 'an anime on the stick: AniList\'s trailer (' + aniLog.slice(bA).join(', ') + ')');
  await key('Escape', 1, 600);
  var bT2 = tmdbUrls.length;
  var inc = await stickPage('Inception');
  check(!/d-trailer/.test(inc) && tmdbUrls.length - bT2 === 2, 'Inception: TMDB has no trailer, no button (' + inc + ')');
  await key('Escape', 1, 600);
  await page.evaluate(function () { App.go('rec', { id: 'tmm693134', from: 'discover' }); });
  await page.waitForSelector('#rc-trailer', { timeout: 8000 }).catch(function () {});
  var bD = tmdbUrls.length;
  await page.evaluate(function () { document.getElementById('rc-open').click(); });
  await sleep(1800);
  var dune = await page.evaluate(function () { return { h: document.querySelector('.detail-head h1').textContent, order: Array.prototype.map.call(document.querySelectorAll('.detail-head .actions .btn'), function (x) { return x.id; }).join(',') }; });
  check(/^Dune/.test(dune.h) && /^d-start,d-trailer,d-watched/.test(dune.order) && tmdbUrls.length === bD, '"Mai multe" → "Deschide": the trailer already known, nothing asked; a film: next to "De la început" (' + dune.order + ')');
  await key('Escape', 1, 600); await key('Escape', 1, 600);
  var bT3 = tmdbUrls.length;
  bbOrder = await stickPage('Breaking Bad');
  check(/d-trailer/.test(bbOrder) && tmdbUrls.length === bT3, 'opened again: the button at once, nothing asked again');
  await key('Escape', 1, 600);
  var bT4 = tmdbUrls.length;
  await page.evaluate(function () { var lib = Data.lib(), k = Object.keys(lib.titles).filter(function (x) { return lib.titles[x].title === 'Desperate Housewives'; })[0]; App.go('detail', { key: k }); });
  await sleep(200);
  await page.evaluate(function () { var e = Data.lib().byItem.f1_dh1; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  await sleep(2500);
  check(tmdbUrls.length === bT4, 'Play pressed right away: nothing asked for the trailer (' + (tmdbUrls.length - bT4) + ' requests)');
  await page.evaluate(function () { Player.close && Player.close(); });
  await sleep(800);
  delayMs = 700;
  await page.evaluate(function () { var lib = Data.lib(), k = Object.keys(lib.titles).filter(function (x) { return lib.titles[x].title === 'Desperate Housewives'; })[0]; App.go('detail', { key: k }); });
  await sleep(1500);   // the lookup has started (1.2 s), its first answer not back yet
  var bP = tmdbUrls.length, started = tmdbUrls.slice(bT4).map(function (u) { return u.split('?')[0]; });
  await page.evaluate(function () { var e = Data.lib().byItem.f1_dh1; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  await sleep(3000);
  check(started.join(',') === '/find/tt0410975' && tmdbUrls.length === bP, 'Play while the trailer is looked up: the request on its way ends, nothing more is asked during the video (' + started.join(', ') + ' then ' + (tmdbUrls.length - bP) + ')');
  await page.evaluate(function () { Player.close && Player.close(); });
  delayMs = 0;
  await sleep(1800);
  var again = tmdbUrls.slice(bP).map(function (u) { return u.split('?')[0]; });
  check(again.join(',') === '/find/tt0410975,/tv/693/videos', 'back on the page after the video: looked up again, whole this time (' + again.join(', ') + ')');
  // Setări › Despre: the sources and the notices, reached with the remote
  await page.evaluate(function () { App.go('setup'); });
  await page.waitForSelector('#about');
  await sleep(500);
  await page.evaluate(function () { Nav.focus(document.getElementById('b-save')); });
  await key('ArrowDown', 1, 900);
  var ab = await page.evaluate(function () {
    var a = document.getElementById('about'), r = a.getBoundingClientRect();
    return { focus: Nav.current().id, text: a.textContent, ver: document.getElementById('about-ver').textContent, top: Math.round(r.top), bottom: Math.round(r.bottom), h2: a.previousElementSibling.textContent };
  });
  console.log('   Despre: ' + ab.ver + ' at ' + ab.top + '–' + ab.bottom);
  check(ab.focus === 'about' && ab.h2 === 'Despre' && ab.top >= 0 && ab.bottom <= 1080 && /^versiunea \d+\.\d+\.\d+$/.test(ab.ver),
    'Setări: Down from "Salvează" reaches "Despre", whole on the screen (' + ab.ver + ')');
  check(/nu este aprobat sau certificat de TMDB/.test(ab.text) && /JustWatch/.test(ab.text) && /AniList/.test(ab.text) && /Information courtesy of IMDb \(https:\/\/www\.imdb\.com\)\. Used with permission\./.test(ab.text) &&
    /TVmaze/.test(ab.text) && /Wikidata/.test(ab.text) && /YouTube/.test(ab.text) && /rămân acasă/.test(ab.text), '"Despre": TMDB\'s notice, JustWatch, AniList, IMDb\'s notice, the other sources, trailers, what leaves the house');
  await shot('setari-despre');
  await key('Escape', 1, 600);
  await page.unroute(/\/luna-sys\//);

  // 12. a key TMDB refuses, and no key at all
  await page.evaluate(function () { localStorage.setItem('hh.tmdbKey', JSON.stringify('wrongkey0123456789abcdef01234567')); var L = Recs.local('demo'); L.cache = null; App.go('foryou'); });
  await page.waitForSelector('.rec-hero, .rec-msg', { timeout: 20000 }); await sleep(1500);
  var msg = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.rec-msg'), function (e) { return e.textContent; }).join(' / '); });
  var anime = await cards();
  check(/nu a acceptat cheia/.test(msg) && anime.indexOf('Naruto') >= 0, 'a key TMDB refuses: says so, anime from AniList still shown');
  await shot('cheie-gresita');
  await key('Escape', 1, 500);
  await page.evaluate(function () { localStorage.removeItem('hh.tmdbKey'); var L = Recs.local('demo'); L.cache = null; App.go('foryou'); });
  await page.waitForSelector('.rec-hero, .rec-msg', { timeout: 20000 }); await sleep(1000);
  msg = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.rec-msg'), function (e) { return e.textContent; }).join(' / '); });
  check(/Lipsește cheia TMDB/.test(msg), 'no key: says where to put it');

  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); dev.close(); tmdbServer.close(); aniServer.close();
  console.log(failed ? failed + ' of ' + step + ' checks failed' : 'all ' + step + ' checks passed'); console.log('screenshots in ' + out);
}
// the fake TMDB, AniList and stick are also used by tools/dev/ios-js-check.js (the same pages run by the iOS app)
if (require.main === module) main().catch(function (e) { console.error(e); process.exit(1); });
else module.exports = { KEY: KEY, tmdbServer: tmdbServer, aniServer: aniServer, FILES: FILES, files: files, META: META, tmdbLog: tmdbLog, aniLog: aniLog, VIDEOS: VIDEOS };
