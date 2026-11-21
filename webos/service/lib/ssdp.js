/* SSDP M-SEARCH from the JS service (web apps cannot open UDP sockets). */
'use strict';
var dgram = require('dgram');
module.exports = function discover(core, seconds, sts) {
  return new Promise(function (resolve, reject) {
    var found = {}, sock;
    try { sock = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch (e) { return reject(e); }
    var done = false;
    function finish(err) {
      if (done) return; done = true;
      try { sock.close(); } catch (e) { /* ignore */ }
      if (err && !Object.keys(found).length) return reject(err);
      resolve(Object.keys(found).map(function (k) { return found[k]; }));
    }
    sock.on('message', function (msg, rinfo) {
      var r = core.dlna.parseSsdp(msg.toString('utf8'));
      if (!r) return;
      var prev = found[r.location];
      if (!prev || /MediaServer|ContentDirectory/.test(r.st)) { r.from = rinfo.address; found[r.location] = r; }
    });
    sock.on('error', finish);
    sock.bind(0, function () {
      try { sock.setMulticastTTL(2); } catch (e) { /* not fatal */ }
      (sts || [core.dlna.MEDIA_SERVER, core.dlna.CDS, 'ssdp:all']).forEach(function (st, i) {
        var m = Buffer.from(core.dlna.msearch(st, 2));
        setTimeout(function () { sock.send(m, 0, m.length, 1900, '239.255.255.250', function (err) { if (err) finish(err); }); }, i * 150);
      });
      setTimeout(finish, Math.max(1, Math.min(10, seconds || 3)) * 1000);
    });
  });
};
