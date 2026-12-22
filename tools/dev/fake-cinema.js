/* The programmes of Inspire and Cineplexx (cut-down copies of real answers, core/test/fixtures/cinema) and a TMDB that knows
 * some of the films, for tools/dev/e2e-cinema.js and ios-js-check.js. In the copies "today" is 2026-12-22 and "tomorrow"
 * the 23rd; shift: how many days later the test's today is. */
'use strict';
var fs = require('fs'), path = require('path'), http = require('http'), zlib = require('zlib');
var DIR = path.join(__dirname, '../../core/test/fixtures/cinema');
var KEY = 'e2efake0123456789abcdef01234567';
function M(id, title, date, genres, extra) {
  return Object.assign({ id: id, title: title, original_title: title, release_date: date, genre_ids: genres, poster_path: '/p-' + id + '.jpg', backdrop_path: '/b-' + id + '.jpg', overview: 'In English: ' + title + '.', vote_average: 7.9, vote_count: 900, popularity: 50 }, extra || {});
}
var FILMS = [M(1003596, 'Avengers: Doomsday', '2026-12-16', [28, 878]), M(1170608, 'Dune: Part Three', '2026-12-15', [878, 12]), M(10, 'Hexed', '2026-11-25', [16, 35]), M(11, 'Focker in Law', '2026-11-25', [35]),
  M(12, 'The Cat in the Hat', '2026-11-04', [16, 10751]), M(13, 'Violent Night 2', '2026-12-02', [28, 35]), M(14, 'Jumanji: Open World', '2026-12-25', [28, 35]), M(15, 'Werwulf', '2026-12-25', [27]),
  M(16, 'The Phantom of the Opera', '2027-01-06', [14, 27], { original_title: 'Le Fantôme de l\'Opéra' })];
var IMDB = { 1003596: 'tt21357150', 1170608: 'tt31378509', 10: 'tt0000010', 11: 'tt0000011' };
var RATINGS = { tt21357150: '8.3', tt31378509: '8.6', tt0000010: '7.1' };
module.exports = function (shift) {
  var F = { KEY: KEY, FILMS: FILMS, log: [], tmdbLog: [], ratingLog: [], down: {}, shift: shift || 0 };
  function moved(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function read(n) {   // every date of the copy moved to the test's days
    var f = path.join(DIR, n + '.json'); if (!fs.existsSync(f)) return null;
    return fs.readFileSync(f, 'utf8').replace(/"(20\d\d-\d\d-\d\d)/g, function (_, d) { return '"' + moved(d, F.shift); });
  }
  F.server = http.createServer(function (req, res) {
    var u = new URL(req.url, 'http://x'), q = u.searchParams, p = u.pathname;
    function send(code, text) { res.statusCode = code; res.setHeader('Content-Type', 'text/html'); res.end(typeof text === 'string' ? text : JSON.stringify(text)); }
    var m, x;
    if ((m = /^\/(inspire|cineplexx)(\/.*)$/.exec(p))) {
      F.log.push(p + u.search);
      if (F.down[m[1]]) return send(503, 'down');
      if (/getEventsByDate/.test(p)) return send(200, read('inspire-' + q.get('cinemaId') + '-' + moved(q.get('date'), -F.shift)) || { errors: [], events: [] });
      if (/getMoviesByType/.test(p)) return send(200, read('inspire-soon'));
      if (/cinemasweb\/1196\/movies/.test(p)) return send(200, read('cineplexx-' + moved(q.get('date'), -F.shift)) || []);
      if (/coming-soon/.test(p)) return send(200, read('cineplexx-soon'));
      return send(404, 'no');
    }
    if (p === '/ratings') {
      F.ratingLog.push(1);
      var tsv = 'tconst\taverageRating\tnumVotes\n' + Object.keys(RATINGS).map(function (k) { return k + '\t' + RATINGS[k] + '\t1000\n'; }).join('');
      while (tsv.length < 1100000) tsv += 'tt9' + String(tsv.length).padStart(7, '0') + '\t5.0\t10\n';
      return res.end(zlib.gzipSync(tsv));
    }
    F.tmdbLog.push(p + (q.get('query') ? '?' + q.get('query') : ''));
    if (q.get('api_key') !== KEY) return send(401, { status_code: 7 });
    if (p === '/search/movie') { var s = q.get('query').toLowerCase(); return send(200, { results: FILMS.filter(function (f) { return f.title.toLowerCase() === s || f.original_title.toLowerCase() === s; }) }); }
    if ((m = /^\/movie\/(\d+)$/.exec(p)) && (x = FILMS.filter(function (f) { return f.id === +m[1]; })[0])) return send(200, Object.assign({}, x, { genre_ids: undefined, genres: x.genre_ids.map(function (g) { return { id: g, name: 'g' + g }; }), imdb_id: IMDB[x.id] || null, runtime: 150,
      credits: { crew: [{ job: 'Director', name: 'A Director' }], cast: [{ name: 'An Actor' }] }, recommendations: { results: [] }, videos: { results: x.id === 10 ? [{ site: 'YouTube', key: 'hexedTrl001', type: 'Trailer', official: true, iso_639_1: 'en' }] : [] }, 'watch/providers': { results: {} },
      translations: { translations: x.id === 1003596 ? [{ iso_639_1: 'ro', iso_3166_1: 'RO', data: { overview: 'Eroii se adună din nou.' } }] : [] } }));
    send(200, { results: [] });
  });
  return F;
};
