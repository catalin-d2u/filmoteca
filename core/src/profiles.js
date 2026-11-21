/* Household profiles, stored in the shared folder: v1/profiles/<profileId>~<hlc>.json */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var P = isNode ? require('./progress') : g.HH.progress;
  var AVATARS = ['fox', 'owl', 'cat', 'panda', 'robot', 'rocket', 'star', 'wave', 'leaf', 'moon'];
  var COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#3e63dd', '#8e4ec6', '#d6409f'];
  function ProfileStore(store) { this.s = store; }
  ProfileStore.prototype.list = function () {
    return this.s.getAll('profiles').then(function (all) {
      return Object.keys(all).map(function (k) { return all[k]; }).filter(function (p) { return !p.deleted; })
        .sort(function (a, b) { return (a.createdAt || '') < (b.createdAt || '') ? -1 : 1; });
    });
  };
  ProfileStore.prototype.create = function (name, avatar, color) {
    name = String(name || '').trim().slice(0, 40); if (!name) return Promise.reject(new Error('name required'));
    var id = P.randId(12);
    return this.s.put('profiles', id, { profileId: id, name: name, avatar: AVATARS.indexOf(avatar) >= 0 ? avatar : AVATARS[0], color: color || COLORS[0], createdAt: new Date().toISOString() })
      .then(function (r) { return r.record; });
  };
  ProfileStore.prototype.update = function (profile, changes) {
    var b = {}; for (var k in profile) if (['profileId', 'name', 'avatar', 'color', 'createdAt', 'prefs'].indexOf(k) >= 0) b[k] = profile[k];
    for (var c in changes) b[c] = changes[c];
    return this.s.put('profiles', profile.profileId, b).then(function (r) { return r.record; });
  };
  ProfileStore.prototype.remove = function (profile) { return this.update(profile, { deleted: true }); };
  var api = { ProfileStore: ProfileStore, AVATARS: AVATARS, COLORS: COLORS };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.profiles = api; }
})(this);
