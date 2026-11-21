/* In-memory share used by tests. Every device gets its own view so it can be taken offline,
 * and writes can be cut short to simulate an interrupted save. */
function MemShare() { this.files = new Map(); }
MemShare.prototype.view = function (name) {
  var share = this, v = { online: true, truncateNext: false, ops: 0 };
  function chk() { v.ops++; if (!v.online) return Promise.reject(new Error(name + ' offline')); return Promise.resolve(); }
  v.list = function (dir) { return chk().then(function () { var pre = dir.replace(/\/$/, '') + '/', out = [];
    share.files.forEach(function (_, p) { if (p.indexOf(pre) === 0 && p.slice(pre.length).indexOf('/') < 0) out.push({ name: p.slice(pre.length) }); }); return out; }); };
  v.read = function (p) { return chk().then(function () { if (!share.files.has(p)) throw new Error('ENOENT ' + p); return share.files.get(p); }); };
  v.writeNew = function (p, text) { return chk().then(function () {
    if (share.files.has(p)) throw new Error('EEXIST ' + p);
    if (v.truncateNext) { v.truncateNext = false; share.files.set(p, text.slice(0, Math.floor(text.length / 2))); throw new Error('connection reset'); }
    share.files.set(p, text); }); };
  v.remove = function (p) { return chk().then(function () { share.files.delete(p); }); };
  v.mkdirp = function () { return chk(); };
  return v;
};
module.exports = MemShare;
