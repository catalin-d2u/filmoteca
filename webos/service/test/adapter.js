/* Store adapter backed by the service handlers, exactly as the web app uses them over Luna. */
module.exports = function (handlers, cfg) {
  function call(name, p) { p.cfg = cfg; return Promise.resolve(handlers[name](p)); }
  return {
    list: function (dir) { return call('shareList', { dir: dir }).then(function (r) { return r.entries.filter(function (e) { return !e.isDir; }); }); },
    read: function (path) { return call('shareRead', { path: path, encoding: 'utf8' }).then(function (r) { return r.text; }); },
    writeNew: function (path, text) { return call('shareWriteNew', { path: path, text: text }); },
    remove: function (path) { return call('shareRemove', { path: path }); },
    mkdirp: function (dir) { return call('shareMkdirp', { dir: dir }); },
    rename: function (a, b, replace) { return call('shareRename', { from: a, to: b, replace: !!replace }); }
  };
};
