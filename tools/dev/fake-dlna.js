/* Minimal UPnP MediaServer for local testing: serves a folder as a ContentDirectory with
 * real HTTP Range support, plus an SSDP responder. Not used at runtime; mimics the router's server. */
'use strict';
var http = require('http'), fs = require('fs'), path = require('path'), dgram = require('dgram');
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
var MIME = { mkv: 'video/x-matroska', mp4: 'video/mp4', m4v: 'video/mp4', mpg: 'video/mpeg', m2ts: 'video/vnd.dlna.mpeg-tts', mts: 'video/vnd.dlna.mpeg-tts', webm: 'video/webm', avi: 'video/x-msvideo', ts: 'video/mp2t', mov: 'video/quicktime', srt: 'text/srt' };

module.exports = function start(dir, port, opts) {
  opts = opts || {};
  var objects = {}, nextId = 1;
  function scan(d, parentId) {
    fs.readdirSync(d, { withFileTypes: true }).forEach(function (e) {
      if (e.name.charAt(0) === '.' || e.name === 'HouseholdPlayer') return;
      var full = path.join(d, e.name), id = parentId + '$' + (nextId++);
      if (e.isDirectory()) { objects[id] = { id: id, parent: parentId, title: e.name, container: true }; scan(full, id); }
      else { var ext = e.name.split('.').pop().toLowerCase(); if (!MIME[ext] || ext === 'srt') return;
        objects[id] = { id: id, parent: parentId, title: e.name.replace(/\.[^.]+$/, ''), file: full, ext: ext, size: fs.statSync(full).size }; }
    });
  }
  objects['0'] = { id: '0', parent: '-1', title: 'root', container: true }; scan(dir, '0');
  var server = http.createServer(function (req, res) {
    var base = 'http://' + req.headers.host;
    if (req.url === '/rootDesc.xml') {
      res.setHeader('Content-Type', 'text/xml; charset="utf-8"');
      return res.end('<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><device><deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType><friendlyName>FakeRouter-share</friendlyName><manufacturer>dev</manufacturer><modelName>fake</modelName><UDN>uuid:fake-0001</UDN><serviceList><service><serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType><serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId><controlURL>/ctl/ContentDir</controlURL><eventSubURL>/evt/ContentDir</eventSubURL><SCPDURL>/ContentDir.xml</SCPDURL></service></serviceList></device></root>');
    }
    if (req.url === '/ctl/ContentDir' && req.method === 'POST') {
      var body = ''; req.on('data', function (c) { body += c; });
      return req.on('end', function () {
        var oid = (/<ObjectID>([^<]*)<\/ObjectID>/.exec(body) || [])[1] || '0', start = +((/<StartingIndex>(\d+)/.exec(body) || [])[1] || 0), count = +((/<RequestedCount>(\d+)/.exec(body) || [])[1] || 0) || 1000;
        oid = oid.replace(/&amp;/g, '&');
        var kids = Object.keys(objects).map(function (k) { return objects[k]; }).filter(function (o) { return o.parent === oid; });
        var pageKids = kids.slice(start, start + count);
        var didl = '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/">' + pageKids.map(function (o) {
          if (o.container) return '<container id="' + esc(o.id) + '" parentID="' + esc(o.parent) + '" restricted="1" childCount="1"><dc:title>' + esc(o.title) + '</dc:title><upnp:class>object.container.storageFolder</upnp:class></container>';
          return '<item id="' + esc(o.id) + '" parentID="' + esc(o.parent) + '" restricted="1"><dc:title>' + esc(o.title) + '</dc:title><upnp:class>object.item.videoItem</upnp:class><res size="' + o.size + '" protocolInfo="http-get:*:' + MIME[o.ext] + ':DLNA.ORG_OP=01;DLNA.ORG_CI=0">' + esc(base + '/MediaItems/' + encodeURIComponent(o.id) + '.' + o.ext) + '</res></item>';
        }).join('') + '</DIDL-Lite>';
        res.setHeader('Content-Type', 'text/xml; charset="utf-8"');
        res.end('<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:BrowseResponse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><Result>' + esc(didl) + '</Result><NumberReturned>' + pageKids.length + '</NumberReturned><TotalMatches>' + kids.length + '</TotalMatches><UpdateID>1</UpdateID></u:BrowseResponse></s:Body></s:Envelope>');
      });
    }
    var m = /^\/MediaItems\/([^.]+)\.(\w+)$/.exec(req.url);
    if (m) {
      var o = objects[decodeURIComponent(m[1])]; if (!o) { res.statusCode = 404; return res.end(); }
      var r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || ''), total = o.size;
      res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Type', MIME[o.ext]);
      if (opts.cors) res.setHeader('Access-Control-Allow-Origin', '*');
      if (!r) { res.setHeader('Content-Length', total); return fs.createReadStream(o.file).pipe(res); }
      var s = r[1] ? +r[1] : total - +r[2], e = r[1] && r[2] ? Math.min(+r[2], total - 1) : total - 1;
      res.writeHead(206, { 'Content-Range': 'bytes ' + s + '-' + e + '/' + total, 'Content-Length': e - s + 1 });
      return fs.createReadStream(o.file, { start: s, end: e }).pipe(res);
    }
    res.statusCode = 404; res.end();
  });
  server.listen(port || 0, opts.host || '127.0.0.1');
  if (opts.ssdp) {
    var sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', function (msg, rinfo) {
      if (!/^M-SEARCH/.test(msg.toString())) return;
      var a = server.address(), reply = Buffer.from('HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nLOCATION: http://' + (opts.host || '127.0.0.1') + ':' + a.port + '/rootDesc.xml\r\nST: urn:schemas-upnp-org:device:MediaServer:1\r\nUSN: uuid:fake-0001::urn:schemas-upnp-org:device:MediaServer:1\r\nEXT:\r\nSERVER: fake/1 UPnP/1.0\r\n\r\n');
      sock.send(reply, 0, reply.length, rinfo.port, rinfo.address);
    });
    sock.bind(1900, function () { try { sock.addMembership('239.255.255.250'); } catch (e) { console.error('SSDP membership failed:', e.message); } });
    server.on('close', function () { sock.close(); });
  }
  return server;
};
if (require.main === module) {
  var s = module.exports(process.argv[2] || '.', +process.argv[3] || 8200, { host: process.argv[4] || '127.0.0.1', ssdp: true });
  s.on('listening', function () { console.log('fake DLNA on', s.address()); });
}
