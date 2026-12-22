/* Design screenshots only (branch claude/project-thread-tsk1he, not for release): the made-up TMDB and AniList of
 * e2e-recs.js, plus posters looked up by title on TVmaze and Wikipedia. As a program it serves both on one port:
 * node tools/dev/design-data.js 8799 */
'use strict';
var http = require('http');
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

var kept = {};
async function json(u) { var r = await fetch(u, { headers: { 'User-Agent': 'design-shots/1.0' } }); if (!r.ok) throw new Error(r.status + ' ' + u); return r.json(); }
async function look(name, year, poster, film) {
  if (!film) {
    var s = await json('https://api.tvmaze.com/singlesearch/shows?q=' + encodeURIComponent(name));
    if (poster) return s.image && s.image.original;
    var im = (await json('https://api.tvmaze.com/shows/' + s.id + '/images')).filter(function (x) { return x.type === 'background'; });
    return im.length ? im[0].resolutions.original.url : null;
  }
  if (!poster) return null;
  var tries = [name + ' (' + year + ' film)', name + ' (film)', name];
  for (var i = 0; i < tries.length; i++) try { var w = await json('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(tries[i].replace(/ /g, '_'))); if (w.originalimage) return w.originalimage.source; } catch (e) { /* the next name */ }
  return null;
}
/** A picture for a TMDB / AniList address: {type, body}. */
function picture(url) {
  var m = /\/([pb])-(\d+)\.jpg/.exec(url), a = /\/(cover\/large\/bx|banner\/)(\d+)\.jpg/.exec(url), id = m ? +m[2] % 500000 : a ? +a[2] : 0;
  var poster = m ? m[1] === 'p' : !!a && /cover/.test(a[1]), k = (m ? 't' : 'a') + id + poster;
  if (kept[k]) return kept[k];
  var film = m && MOVIES.filter(function (x) { return x.id === id; })[0], show = m && SHOWS.filter(function (x) { return x.id === id; })[0], an = a && ANIME.filter(function (x) { return x.id === id; })[0];
  var name = film ? film.title.replace('Partea a doua', 'Part Two') : show ? show.name : an ? an.title.english : null, year = film ? film.release_date.slice(0, 4) : 0;
  return (kept[k] = (async function () {
    try {
      var u = name && await look(name, year, poster, !!film), r = u && await fetch(u, { headers: { 'User-Agent': 'design-shots/1.0' } });
      if (r && r.ok) return { type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()) };
    } catch (e) { console.log('no picture for ' + name + ': ' + e.message); }
    return { type: 'image/svg+xml', body: Buffer.from(svg(url)) };
  })());
}
module.exports = { KEY: KEY, tmdb: tmdbServer, ani: aniServer, picture: picture };
if (require.main === module) http.createServer(function (q, r) {
  if (/^\/img\//.test(q.url)) return picture(q.url).then(function (p) { r.setHeader('Content-Type', p.type); r.end(p.body); });
  if (/^\/3\//.test(q.url)) { q.url = q.url.slice(2); return tmdbServer.emit('request', q, r); }
  aniServer.emit('request', q, r);
}).listen(+process.argv[2] || 8799, '127.0.0.1');
