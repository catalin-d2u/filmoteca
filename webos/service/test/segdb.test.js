/* The service's TheIntroDB / IntroDB handler ("Sari peste rezumat" for TV series): what goes out, what comes back,
 * each database on its own, and when it gives up. */
process.env.HH_SERVICE_TEST = '1';
var test = require('node:test'), assert = require('assert'), http = require('http');
var H = require('../index.js').handlers;

function fake(answer) {
  var seen = [];
  var server = http.createServer(function (req, res) {
    seen.push(req.url);
    var a = answer(req); res.statusCode = a[0]; res.setHeader('Content-Type', 'application/json'); res.end(typeof a[1] === 'string' ? a[1] : JSON.stringify(a[1]));
  });
  return new Promise(function (resolve) { server.listen(0, '127.0.0.1', function () { resolve({ url: 'http://127.0.0.1:' + server.address().port, seen: seen, close: function () { server.close(); } }); }); });
}
function rejected(f) { return Promise.resolve().then(f); }

test('segdb: both databases per episode, each answer kept on its own side', async function () {
  var f = await fake(function (req) {
    if (/^\/tidb\/v4\/media\?imdb_id=tt0944947&season=2&episode=1$/.test(req.url)) return [200, { intro: [{ start_ms: null, end_ms: 114087 }], recap: [{ start_ms: 0, end_ms: 60000 }], credits: [{ start_ms: 3081451, end_ms: null }] }];
    if (/^\/idb\/segments\?imdb_id=tt0944947&season=2&episode=1$/.test(req.url)) return [200, { intro: { start_ms: 6000, end_ms: 109000 }, recap: null, outro: { start_ms: 3080000, end_ms: 3164000 } }];
    if (/episode=2$/.test(req.url) && /^\/tidb/.test(req.url)) return [404, {}];
    if (/episode=2$/.test(req.url)) return [200, { intro: null, recap: null, outro: null }];
    if (/episode=3$/.test(req.url) && /^\/tidb/.test(req.url)) return [500, {}];
    if (/episode=3$/.test(req.url)) return [200, { recap: { start_ms: 0, end_ms: 30000 } }];
    return [500, {}];
  });
  process.env.HH_SEGDB_URL = f.url;
  try {
    var r = await H.segdb({ imdbId: 'tt0944947', episodes: [[2, 1], [2, 2, 'ti'], [2, 3], [2, 4, 'i'], ['x', 1], [2, 0], [1.5, 2], [0, 1]] });
    assert.deepStrictEqual(r.found.s2e1, { t: [['intro', 0, 114087, 'from-start'], ['recap', 0, 60000], ['credits', 3081451, null]], i: [['intro', 6000, 109000], ['credits', 3080000, 3164000]] });
    assert.deepStrictEqual(r.found.s2e2, { t: [], i: [] }, '404 and nulls are "nothing known"');
    assert.deepStrictEqual(r.found.s2e3, { i: [['recap', 0, 30000]] }, 'TheIntroDB down: IntroDB\'s answer is still kept');
    assert.ok(!('s2e4' in r.found), 'IntroDB failed for s2e4: nothing to keep');
    assert.ok(f.seen.every(function (u) { return /season=2&episode=[1-4]$/.test(u); }), 'bad numbers and season 0 never sent: ' + JSON.stringify(f.seen));
    assert.ok(!f.seen.some(function (u) { return /^\/tidb.*episode=4$/.test(u); }), 'only IntroDB asked for s2e4');
    await assert.rejects(rejected(function () { return H.segdb({ imdbId: 'tt1 OR 1', episodes: [[1, 1]] }); }), /imdbId required/);
  } finally { delete process.env.HH_SEGDB_URL; f.close(); }
});

test('segdb: a database that keeps failing is left alone, the other is still asked; both down = unreachable', async function () {
  var f = await fake(function (req) { return /^\/tidb/.test(req.url) ? [503, {}] : [200, { intro: null }]; });
  process.env.HH_SEGDB_URL = f.url;
  try {
    var r = await H.segdb({ imdbId: 'tt0944947', episodes: [[1, 1], [1, 2], [1, 3], [1, 4], [1, 5]] });
    assert.strictEqual(Object.keys(r.found).length, 5);
    assert.strictEqual(f.seen.filter(function (u) { return /^\/tidb/.test(u); }).length, 3, 'TheIntroDB given up after 3 failures');
  } finally { delete process.env.HH_SEGDB_URL; f.close(); }
  var g = await fake(function () { return [503, {}]; });
  process.env.HH_SEGDB_URL = g.url;
  try {
    await assert.rejects(rejected(function () { return H.segdb({ imdbId: 'tt0944947', episodes: [[1, 1], [1, 2], [1, 3], [1, 4], [1, 5]] }); }), /unreachable/);
    assert.ok(g.seen.length <= 6, 'gave up early: ' + g.seen.length);
  } finally { delete process.env.HH_SEGDB_URL; g.close(); }
});

test('segdb: a page that is not a JSON answer counts as not answered', async function () {
  var f = await fake(function (req) { return /^\/tidb/.test(req.url) ? [403, 'Forbidden by proxy'] : [200, '<html>hi</html>']; });
  process.env.HH_SEGDB_URL = f.url;
  try {
    var r = await H.segdb({ imdbId: 'tt0944947', episodes: [[1, 1]] }).catch(function (e) { return { error: e.message }; });
    assert.ok(r.error || !Object.keys(r.found).length, JSON.stringify(r));
  } finally { delete process.env.HH_SEGDB_URL; f.close(); }
});

test('segdb: stops starting new episodes after the deadline and returns what it has', async function () {
  var f = await fake(function () { return [200, { intro: null }]; });
  process.env.HH_SEGDB_URL = f.url; process.env.HH_SEGDB_DEADLINE_MS = '1';
  try {
    var r = await H.segdb({ imdbId: 'tt0944947', episodes: [[1, 1], [1, 2], [1, 3]] });
    assert.deepStrictEqual(Object.keys(r.found), ['s1e1']);
  } finally { delete process.env.HH_SEGDB_URL; delete process.env.HH_SEGDB_DEADLINE_MS; f.close(); }
});
