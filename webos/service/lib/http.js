/* Small HTTP helpers for Node 12+: GET with Range, POST SOAP. No redirects beyond 3, LAN-friendly timeouts. */
'use strict';
var http = require('http'), https = require('https'), URL = require('url');

function request(method, url, headers, body, opts) {
  opts = opts || {};
  return new Promise(function (resolve, reject) {
    var u = URL.parse(url), mod = u.protocol === 'https:' ? https : http;
    var req = mod.request({ method: method, hostname: u.hostname, port: u.port, path: u.path, headers: headers || {}, timeout: opts.timeout || 15000 }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (opts.redirects || 0) < 3) {
        res.resume();
        return resolve(request(method, URL.resolve(url, res.headers.location), headers, body, { timeout: opts.timeout, redirects: (opts.redirects || 0) + 1, maxBytes: opts.maxBytes }));
      }
      var chunks = [], total = 0, max = opts.maxBytes || 8 * 1024 * 1024;
      res.on('data', function (c) { total += c.length; if (total > max) { req.abort(); reject(new Error('response too large')); return; } chunks.push(c); });
      res.on('end', function () { resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); });
      res.on('error', reject);
    });
    req.on('timeout', function () { req.abort(); reject(new Error('timeout after ' + (opts.timeout || 15000) + ' ms: ' + method + ' ' + u.host)); });
    req.on('error', reject);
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
