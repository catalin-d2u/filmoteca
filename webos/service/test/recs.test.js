/* The service's TMDB and AniList handlers ("Pentru tine"): only listed paths and query fields go out, the key is checked,
 * a refused key is told apart from other failures, and nothing of the key shows in an error. */
process.env.HH_SERVICE_TEST = '1';
var test = require('node:test'), assert = require('assert'), http = require('http');
var svc = require('../index.js'), H = svc.handlers;

function fake(answer) {
  var seen = [];
  var server = http.createServer(function (req, res) {
    var body = ''; req.on('data', function (c) { body += c; });
    req.on('end', function () {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || null, body: body });
      var a = answer(req, body); res.statusCode = a[0]; res.setHeader('Content-Type', 'application/json'); res.end(typeof a[1] === 'string' ? a[1] : JSON.stringify(a[1]));
    });
  });
  return new Promise(function (resolve) { server.listen(0, '127.0.0.1', function () { resolve({ url: 'http://127.0.0.1:' + server.address().port, seen: seen, close: function () { server.close(); } }); }); });
}
function respond(name, p) { return new Promise(function (resolve) { svc.wrap(name)({ payload: p, respond: resolve }); }); }
var KEY = '0123456789abcdef0123456789abcdef';

test('tmdb: listed paths and fields only, short key as api_key, long token as Bearer', async function () {
  var f = await fake(function () { return [200, { results: [{ id: 1 }] }]; });
  process.env.HH_TMDB_URL = f.url;
  try {
    var r = await H.tmdb({ key: KEY, path: '/movie/27205/recommendations', query: { language: 'ro-RO', page: 1, api_key: 'other', sort_by: 'x', include_adult: false, append_to_response: 'account_states' } });
    assert.deepStrictEqual(r.data, { results: [{ id: 1 }] });
    var u = new URL(f.seen[0].url, 'http://x');
    assert.strictEqual(u.pathname, '/movie/27205/recommendations');
    assert.strictEqual(u.searchParams.get('api_key'), KEY, 'the household key, not one passed in the query');
    assert.strictEqual(u.searchParams.getAll('api_key').length, 1);
    assert.strictEqual(u.searchParams.get('sort_by'), null, 'fields outside the list are not sent');
    assert.strictEqual(u.searchParams.get('append_to_response'), null, 'only credits and recommendations may be appended');
    await H.tmdb({ key: KEY, path: '/tv/1396', query: { append_to_response: 'aggregate_credits,recommendations' } });
    assert.strictEqual(new URL(f.seen[f.seen.length - 1].url, 'http://x').searchParams.get('append_to_response'), 'aggregate_credits,recommendations');
    assert.strictEqual(u.searchParams.get('language'), 'ro-RO');
    var token = 'eyJhbGciOiJIUzI1NiJ9.' + 'a'.repeat(120) + '.sig_part-1';
    await H.tmdb({ key: token, path: '/search/tv', query: { query: 'Breaking Bad', first_air_date_year: 2008 } });
    assert.strictEqual(f.seen[2].auth, 'Bearer ' + token);
    assert.ok(!/api_key/.test(f.seen[2].url));
    await H.tmdb({ key: KEY + '\n', path: '/find/tt0903747', query: { external_source: 'imdb_id' } });
    assert.ok(/external_source=imdb_id/.test(f.seen[3].url), 'a key read from a file with a line end still works');
  } finally { f.close(); delete process.env.HH_TMDB_URL; }
});

test('tmdb: refused paths and keys never reach the network', async function () {
  var f = await fake(function () { return [200, {}]; });
  process.env.HH_TMDB_URL = f.url;
  try {
    for (var p of ['/account', '/movie/1/account_states', '/movie/1/../../account', '/discover/movie', 'movie/1', '/movie/abc', '/find/nm0000123', '']) {
      await assert.rejects(Promise.resolve().then(function () { return H.tmdb({ key: KEY, path: p }); }), /not allowed/, p);
    }
    for (var k of ['', 'short', 'x'.repeat(700), 'abc$def0123456789abcdef0123', 'abc/def0123456789abcdef0123?x=1']) {
      await assert.rejects(Promise.resolve().then(function () { return H.tmdb({ key: k, path: '/movie/1' }); }), function (e) { return e.code === 'HH_TMDB_KEY'; }, JSON.stringify(k));
    }
    assert.strictEqual(f.seen.length, 0);
  } finally { f.close(); delete process.env.HH_TMDB_URL; }
});

test('tmdb: 401 is a refused key, 404 is "not known", other failures say HTTP without the key', async function () {
  var code = 401;
  var f = await fake(function () { return [code, { status_code: 7 }]; });
  process.env.HH_TMDB_URL = f.url;
  try {
    var r = await respond('tmdb', { key: KEY, path: '/tv/1396' });
    assert.strictEqual(r.returnValue, false); assert.strictEqual(r.errorCode, 'HH_TMDB_KEY');
    code = 404; r = await respond('tmdb', { key: KEY, path: '/tv/1396' });
    assert.strictEqual(r.returnValue, true); assert.strictEqual(r.data, null);
    code = 503; r = await respond('tmdb', { key: KEY, path: '/tv/1396' });
    assert.strictEqual(r.returnValue, false); assert.ok(/HTTP 503/.test(r.errorText)); assert.ok(r.errorText.indexOf(KEY) < 0);
  } finally { f.close(); delete process.env.HH_TMDB_URL; }
  process.env.HH_TMDB_URL = 'http://127.0.0.1:9';   // nobody listening: the key is not in the message either
  try { r = await respond('tmdb', { key: KEY, path: '/tv/1396' }); } finally { delete process.env.HH_TMDB_URL; }
  assert.strictEqual(r.returnValue, false); assert.ok(r.errorText.indexOf(KEY) < 0, r.errorText);
});

test('anilist: the fans\' suggestions or one anime\'s page, by id only', async function () {
  var f = await fake(function (req, body) { var b = JSON.parse(body); return [200, { data: { Media: { id: b.variables.id, q: /studios/.test(b.query) ? 'details' : 'recs' } } }]; });
  process.env.HH_ANILIST_URL = f.url;
  try {
    assert.deepStrictEqual((await H.anilist({ id: 6702 })).media, { id: 6702, q: 'recs' });
    assert.deepStrictEqual((await H.anilist({ id: '269', query: 'details' })).media, { id: 269, q: 'details' });
    assert.strictEqual(f.seen[0].method, 'POST');
    await assert.rejects(Promise.resolve().then(function () { return H.anilist({ id: 'x' }); }), /id required/);
    await assert.rejects(Promise.resolve().then(function () { return H.anilist({ id: 1.5 }); }), /id required/);
    assert.strictEqual(f.seen.length, 2);
  } finally { f.close(); delete process.env.HH_ANILIST_URL; }
});
