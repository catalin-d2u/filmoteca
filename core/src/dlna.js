/* UPnP AV / DLNA helpers: SSDP search messages, device description, ContentDirectory Browse
 * and DIDL-Lite parsing. All service URLs come from what the router ADVERTISES (LOCATION header,
 * URLBase and controlURL). Nothing is hard-coded except the standard SSDP group 239.255.255.250:1900. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var X = isNode ? require('./xml') : g.HH.xml;
  var CDS = 'urn:schemas-upnp-org:service:ContentDirectory:1';
  var MEDIA_SERVER = 'urn:schemas-upnp-org:device:MediaServer:1';

  function msearch(st, mx) {
    return 'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: ' + (mx || 2) + '\r\nST: ' + (st || MEDIA_SERVER) + '\r\nUSER-AGENT: HouseholdPlayer/1.0 UPnP/1.1\r\n\r\n';
  }
  function parseSsdp(text) {
    var lines = String(text).split(/\r?\n/), h = {};
    if (!/^(HTTP\/1\.[01] 200|NOTIFY )/i.test(lines[0] || '')) return null;
    for (var i = 1; i < lines.length; i++) { var m = /^([^:]+):\s*(.*)$/.exec(lines[i]); if (m) h[m[1].toLowerCase()] = m[2].trim(); }
    return h.location ? { location: h.location, st: h.st || h.nt || '', usn: h.usn || '', server: h.server || '' } : null;
  }
  function resolveUrl(base, rel) {
    rel = rel == null ? '' : String(rel).trim();
    if (!rel) throw new Error('missing URL in the media server description');
    if (/^https?:\/\//i.test(rel)) return rel;
    var m = /^(https?:\/\/[^\/]+)(\/[^?#]*)?/i.exec(base); if (!m) throw new Error('bad base URL');
    if (rel.charAt(0) === '/') return m[1] + rel;
    var dir = (m[2] || '/').replace(/[^\/]*$/, '');
    return m[1] + dir + rel;
  }
  /** Device description XML -> {friendlyName, manufacturer, modelName, udn, contentDirectory:{controlURL, eventSubURL, SCPDURL}} */
  function parseDescription(xmlText, location) {
    var doc = X.parse(String(xmlText || '')), base = X.textOf(X.find(doc, 'root'), 'URLBase') || location;
    if (!/^https?:\/\/[^\/]/i.test(base)) base = location;
    var dev = X.find(doc, 'device'), out = { friendlyName: X.textOf(dev, 'friendlyName'), manufacturer: X.textOf(dev, 'manufacturer'),
      modelName: X.textOf(dev, 'modelName'), udn: X.textOf(dev, 'UDN'), deviceType: X.textOf(dev, 'deviceType'), contentDirectory: null, location: location };
    X.findAll(doc, 'service').forEach(function (s) {
      var type = X.textOf(s, 'serviceType') || '';
      if (type.indexOf('urn:schemas-upnp-org:service:ContentDirectory:') === 0 && !out.contentDirectory && X.textOf(s, 'controlURL'))
        out.contentDirectory = { serviceType: type, controlURL: resolveUrl(base, X.textOf(s, 'controlURL')), SCPDURL: resolveUrl(base, X.textOf(s, 'SCPDURL') || '/') };
    });
    return out;
  }
  function browseEnvelope(objectId, flag, start, count, serviceType) {
    var st = serviceType || CDS;
    return '<?xml version="1.0" encoding="utf-8"?>\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
      '<s:Body><u:Browse xmlns:u="' + st + '"><ObjectID>' + X.escape(objectId) + '</ObjectID><BrowseFlag>' + (flag || 'BrowseDirectChildren') +
      '</BrowseFlag><Filter>*</Filter><StartingIndex>' + (start || 0) + '</StartingIndex><RequestedCount>' + (count || 200) +
      '</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>';
  }
  function browseHeaders(serviceType) {
    return { 'Content-Type': 'text/xml; charset="utf-8"', 'SOAPACTION': '"' + (serviceType || CDS) + '#Browse"' };
  }
  function parseDuration(s) {
    var m = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+))?/.exec(s || ''); if (!m) return null;
    return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + (m[4] ? Math.round(parseFloat('0.' + m[4]) * 1000) : 0);
  }
  function count(s) { var n = parseInt(s, 10); return isFinite(n) && n >= 0 ? n : 0; }
  /** SOAP BrowseResponse -> {items, containers, numberReturned, totalMatches} */
  function parseBrowseResponse(soapText) {
    var soap = X.parse(soapText), fault = X.find(soap, 'Fault');
    if (fault) throw new Error('UPnP fault: ' + (X.textOf(X.find(fault, 'errorDescription')) || X.textOf(fault, 'faultstring') || 'unknown'));
    var resultNode = X.find(soap, 'Result');
    var didl = X.parse(resultNode ? resultNode.text : '');
    var out = { containers: [], items: [], numberReturned: count(X.textOf(X.find(soap, 'NumberReturned'))), totalMatches: count(X.textOf(X.find(soap, 'TotalMatches'))) };
    X.findAll(didl, 'container').forEach(function (c) {
      out.containers.push({ id: c.attrs.id, parentId: c.attrs.parentID, title: X.textOf(c, 'title'), childCount: c.attrs.childCount ? +c.attrs.childCount : null, upnpClass: X.textOf(c, 'class') });
    });
    X.findAll(didl, 'item').forEach(function (it) {
      var res = X.kids(it, 'res').map(function (r) {
        var pi = (r.attrs.protocolInfo || '').split(':');
        return { url: r.text.trim(), protocol: pi[0], mime: pi[2] || '', dlnaFlags: pi[3] || '', size: r.attrs.size ? +r.attrs.size : null,
          durationMs: parseDuration(r.attrs.duration), resolution: r.attrs.resolution || null, bitrate: r.attrs.bitrate ? +r.attrs.bitrate : null };
      });
      var caption = [];
      it.children.forEach(function (c) { if (/CaptionInfo/i.test(X.local(c.name)) && c.text.trim()) caption.push({ url: c.text.trim(), type: c.attrs['sec:type'] || c.attrs.type || '' }); });
      res.forEach(function (r) { if (/^(text|application)\/(x-)?(srt|subrip|vtt|ass|ssa)/i.test(r.mime) || /^smi\//i.test(r.mime)) caption.push({ url: r.url, type: r.mime }); });
      var videoRes = res.filter(function (r) { return /^video\//i.test(r.mime) || r.protocol === 'http-get' && !/^(text|image)\//i.test(r.mime); });
      out.items.push({ id: it.attrs.id, parentId: it.attrs.parentID, title: X.textOf(it, 'title'), upnpClass: X.textOf(it, 'class'),
        res: videoRes, primary: videoRes[0] || null, captions: caption });
    });
    return out;
  }
  /** Is a DLNA flags string telling us byte seeking is supported? (DLNA.ORG_OP bit 2 = byte range). */
  function supportsRange(res) {
    var m = /DLNA\.ORG_OP=(\d)(\d)/.exec(res && res.dlnaFlags || ''); return m ? m[2] === '1' : null;
  }
  var api = { CDS: CDS, MEDIA_SERVER: MEDIA_SERVER, msearch: msearch, parseSsdp: parseSsdp, resolveUrl: resolveUrl, parseDescription: parseDescription,
    browseEnvelope: browseEnvelope, browseHeaders: browseHeaders, parseBrowseResponse: parseBrowseResponse, parseDuration: parseDuration, supportsRange: supportsRange };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.dlna = api; }
})(this);
