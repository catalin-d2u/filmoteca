/* Small HTTP helpers for Node 12+: GET with Range, POST SOAP. No redirects beyond 3, LAN-friendly timeouts. */
'use strict';
var http = require('http'), https = require('https'), URL = require('url');

function request(method, url, headers, body, opts) {
  opts = opts || {};
  return new Promise(function (resolve, reject) {
    var u = URL.parse(url), mod = u.protocol === 'https:' ? https : http, settled = false, req;
    function ok(v) { if (!settled) { settled = true; resolve(v); } }
    function fail(e) { if (settled) return; settled = true; try { req.abort(); } catch (e2) { /* ignore */ } reject(e); }
    if (!/^https?:$/.test(u.protocol || '') || !u.hostname) return reject(new Error('not an http address: ' + String(url).slice(0, 80)));
    req = mod.request({ method: method, hostname: u.hostname, port: u.port, path: u.path, headers: headers || {}, timeout: opts.timeout || 15000 }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (opts.redirects || 0) < 3) {
        res.resume(); settled = true;
        return resolve(request(method, URL.resolve(url, res.headers.location), headers, body, { timeout: opts.timeout, redirects: (opts.redirects || 0) + 1, maxBytes: opts.maxBytes, sink: opts.sink }));
      }
      // opts.sink(chunk): a big answer is handed over piece by piece instead of being kept (only for a 200 answer)
      var chunks = [], total = 0, max = opts.maxBytes || 8 * 1024 * 1024, ended = false, sink = res.statusCode === 200 ? opts.sink : null;
      res.on('data', function (c) {
        total += c.length; if (total > max) return fail(new Error('response too large'));
        if (!sink) return chunks.push(c);
        try { sink(c); } catch (e) { fail(e); }
      });
      res.on('end', function () { ended = true; ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); });
      res.on('error', fail);
      // Node 12 (webOS 23) reports a server that drops the connection in the middle of an answer only with "aborted":
      // without these the call waited forever
      res.on('aborted', function () { fail(new Error('the server cut the answer short: ' + method + ' ' + u.host)); });
      res.on('close', function () { if (!ended) fail(new Error('the server closed the connection before the end: ' + method + ' ' + u.host)); });
    });
    req.on('timeout', function () { fail(new Error('timeout after ' + (opts.timeout || 15000) + ' ms: ' + method + ' ' + u.host)); });
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}
function getRange(url, start, end) {
  return request('GET', url, { Range: 'bytes=' + start + '-' + end, 'User-Agent': 'HouseholdPlayer/1.0' }, null, { maxBytes: end - start + 1 + 1024 * 1024 })
    .then(function (r) {
      var want = end - start + 1;
      var total = null, cr = /\/(\d+)\s*$/.exec(r.headers['content-range'] || '');
      if (cr) total = +cr[1];
      if (r.status === 206 && (r.body.length === want || (total !== null && start + r.body.length === total))) return { status: 206, bytes: r.body, contentRange: r.headers['content-range'] || null };
      if (r.status === 200 && start === 0 && r.body.length >= want) return { status: 200, bytes: r.body.slice(0, want), contentRange: null, rangeIgnored: true };
      throw new Error('range ' + start + '-' + end + ' returned HTTP ' + r.status + ' with ' + r.body.length + ' bytes');
    });
}
module.exports = { request: request, getRange: getRange };
