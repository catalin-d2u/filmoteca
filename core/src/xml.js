/* Tiny XML reader for UPnP descriptions, SOAP responses and DIDL-Lite. It needs no DOM and
 * runs in Node 12 (webOS 23 JS service) and in browsers. Namespace prefixes are kept on
 * names. Use local() for prefix-free matching. */
(function (g) {
  'use strict';
  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, function (_, e) {
      if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'amp') return '&'; if (e === 'quot') return '"'; if (e === 'apos') return "'";
      var cp = e.charAt(1) === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0xffff ? String.fromCharCode(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)) : String.fromCharCode(cp);
    });
  }
  function escape(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function local(name) { var i = name.indexOf(':'); return i >= 0 ? name.slice(i + 1) : name; }
  function parse(src) {
    var root = { name: '#doc', attrs: {}, children: [], text: '' }, stack = [root], i = 0, n = src.length;
    while (i < n) {
      var lt = src.indexOf('<', i);
      if (lt < 0) { stack[stack.length - 1].text += decodeEntities(src.slice(i)); break; }
      if (lt > i) stack[stack.length - 1].text += decodeEntities(src.slice(i, lt));
      if (src.substr(lt, 4) === '<!--') { i = src.indexOf('-->', lt); i = i < 0 ? n : i + 3; continue; }
      if (src.substr(lt, 9) === '<![CDATA[') { var ce = src.indexOf(']]>', lt); stack[stack.length - 1].text += src.slice(lt + 9, ce < 0 ? n : ce); i = ce < 0 ? n : ce + 3; continue; }
      if (src.charAt(lt + 1) === '?' || src.charAt(lt + 1) === '!') { i = src.indexOf('>', lt); i = i < 0 ? n : i + 1; continue; }
      var gt = lt, q = null;
      while (++gt < n) { var c = src.charAt(gt); if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break; }
      var tag = src.slice(lt + 1, gt); i = gt + 1;
      if (tag.charAt(0) === '/') {
        var nm = tag.slice(1).trim();
        for (var k = stack.length - 1; k > 0; k--) if (stack[k].name === nm) { stack.length = k; break; }
        continue;
      }
      var selfClose = tag.charAt(tag.length - 1) === '/'; if (selfClose) tag = tag.slice(0, -1);
      var m = /^([^\s]+)/.exec(tag); if (!m) continue;
      var el = { name: m[1], attrs: {}, children: [], text: '' }, am, re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      while ((am = re.exec(tag.slice(m[1].length)))) el.attrs[am[1]] = decodeEntities(am[3] !== undefined ? am[3] : am[4]);
      stack[stack.length - 1].children.push(el);
      if (!selfClose) stack.push(el);
    }
    return root;
  }
  function find(node, lname) {
    if (!node) return null;
    for (var i = 0; i < node.children.length; i++) { var c = node.children[i]; if (local(c.name) === lname) return c; var d = find(c, lname); if (d) return d; }
    return null;
  }
  function findAll(node, lname, out) {
    out = out || []; if (!node) return out;
    node.children.forEach(function (c) { if (local(c.name) === lname) out.push(c); findAll(c, lname, out); });
    return out;
  }
  function kids(node, lname) { return node ? node.children.filter(function (c) { return local(c.name) === lname; }) : []; }
  function textOf(node, lname) { var c = lname ? kids(node, lname)[0] : node; return c ? c.text.trim() : null; }
  var api = { parse: parse, find: find, findAll: findAll, kids: kids, textOf: textOf, local: local, escape: escape, decodeEntities: decodeEntities };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.xml = api; }
})(this);
