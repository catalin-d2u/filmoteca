/* The service's TheIntroDB / IntroDB handler ("Sari peste rezumat" for TV series): what goes out, what comes back,
 * and that an episode is only kept when both databases answered. */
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

test('segdb: both databases asked per episode, answers merged, TheIntroDB first', async function () {
  var f = await fake(function (req) {
    if (/^\/tidb\/v4\/media\?imdb_id=tt0944947&season=2&episode=1$/.test(req.url)) return [200, { intro: [{ start_ms: null, end_ms: 114087 }], recap: [{ start_ms: 0, end_ms: 60000 }], credits: [{ start_ms: 3081451, end_ms: null }] }];
    if (/^\/idb\/segments\?imdb_id=tt0944947&season=2&episode=1$/.test(req.url)) return [200, { intro: { start_ms: 6000, end_ms: 109000 }, recap: null, outro: { start_ms: 3080000, end_ms: 3164000 } }];
    if (/episode=2$/.test(req.url) && /^\/tidb/.test(req.url)) return [404, {}];
    if (/episode=2$/.test(req.url)) return [200, { intro: null, recap: null, outro: null }];
    return [500, {}];   // episode 3: both down
  });
  process.env.HH_SEGDB_URL = f.url;
  try {
    var r = await H.segdb({ imdbId: 'tt0944947', episodes: [[2, 1], [2, 2], [2, 3], ['x', 1], [2, 0], [1.5, 2]] });
    assert.deepStrictEqual(r.found, {
      s2e1: [['intro', 0, 114087], ['recap', 0, 60000], ['credits', 3081451, null], ['intro', 6000, 109000], ['credits', 3080000, 3164000]],
      s2e2: [] });
    assert.ok(!('s2e3' in r.found), 'not answered: asked again later');
    assert.strictEqual(f.seen.length, 6, 'bad episode numbers are never sent: ' + JSON.stringify(f.seen));
    await assert.rejects(Promise.resolve().then(function () { return H.segdb({ imdbId: 'tt1 OR 1', episodes: [[1, 1]] }); }), /imdbId required/);
  } finally { delete process.env.HH_SEGDB_URL; f.close(); }
});

test('segdb: stops after a few failures and says the databases are unreachable', async function () {
  var f = await fake(function () { return [503, {}]; });
  process.env.HH_SEGDB_URL = f.url;
  try {
    await assert.rejects(H.segdb({ imdbId: 'tt0944947', episodes: [[1, 1], [1, 2], [1, 3], [1, 4], [1, 5]] }), /unreachable/);
    assert.ok(f.seen.length <= 4, 'gave up early: ' + f.seen.length);
  } finally { delete process.env.HH_SEGDB_URL; f.close(); }
});

test('segdb: a page that is not a JSON answer counts as not answered', async function () {
  var f = await fake(function (req) { return /^\/tidb/.test(req.url) ? [403, 'Forbidden by proxy'] : [200, '<html>hi</html>']; });
  process.env.HH_SEGDB_URL = f.url;
  try {
    var r = await H.segdb({ imdbId: 'tt0944947', episodes: [[1, 1]] }).catch(function (e) { return { error: e.message }; });
    assert.ok(r.error || !Object.keys(r.found).length, JSON.stringify(r));
  } finally { delete process.env.HH_SEGDB_URL; f.close(); }
});
