/* Development server: serves the webOS app in a desktop browser and bridges /luna/<method>
 * to the real JS service handlers (same code that runs on the TV). Usage:
 *   node tools/dev/dev-server.js [port]   then open http://localhost:<port>/ */
'use strict';
process.env.HH_SERVICE_TEST = '1';
var http = require('http'), fs = require('fs'), path = require('path');
var ROOT = path.join(__dirname, '../../webos/app'), CORE = path.join(__dirname, '../../core/src');
var handlers = require('../../webos/service/index.js').handlers;
var TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
module.exports = function start(port, cb) {
  var server = http.createServer(function (req, res) {
    var url = decodeURIComponent(req.url.split('?')[0]);
    if (url.indexOf('/luna/') === 0 || url.indexOf('/luna-sys/') === 0) {
      var body = ''; req.on('data', function (c) { body += c; });
      return req.on('end', function () {
        var p = {}; try { p = JSON.parse(body || '{}'); } catch (e) { /* ignore */ }
        res.setHeader('Content-Type', 'application/json');
        if (url.indexOf('/luna-sys/') === 0) return res.end(JSON.stringify({ returnValue: true, modelName: 'DEV-BROWSER', firmwareVersion: 'n/a', sdkVersion: 'n/a' }));
        var m = url.slice(6);
        if (!handlers[m]) return res.end(JSON.stringify({ returnValue: false, errorText: 'unknown method ' + m }));
        require('../../webos/service/index.js').wrap(m)({ payload: p, respond: function (r) { res.end(JSON.stringify(r)); } });
      });
    }
    var file = url.indexOf('/core/') === 0 ? path.join(CORE, url.slice(6)) : path.join(ROOT, url === '/' ? 'index.html' : url);
    if (file.indexOf(ROOT) !== 0 && file.indexOf(CORE) !== 0) { res.statusCode = 403; return res.end(); }
    fs.readFile(file, function (err, data) { if (err) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream'); res.end(data); });
  });
  server.listen(port || 0, '127.0.0.1', cb);
  return server;
};
if (require.main === module) { var s = module.exports(+process.argv[2] || 5173, function () { console.log('dev server http://127.0.0.1:' + s.address().port + '/'); }); }
