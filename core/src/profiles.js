/* Household profiles, stored in the shared folder: v1/profiles/<profileId>~<hlc>.json */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var P = isNode ? require('./progress') : g.HH.progress, A = isNode ? require('./avatars') : g.HH.avatars;
  var AVATARS = A.IDS;   // faces since 0.3.8; older profiles keep their animal id and A.resolve draws the matching face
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
    return this.s.put('profiles', id, { profileId: id, name: name, avatar: A.resolve(avatar), color: COLORS.indexOf(color) >= 0 ? color : COLORS[0], createdAt: new Date().toISOString() })
      .then(function (r) { return r.record; });
  };
  /* Changes over the profile as it is on the stick now (another device may have changed it since this one read it). */
  ProfileStore.prototype.update = function (profile, changes) {
    var self = this;
    return this.s.get('profiles', profile.profileId).then(function (cur) {
      var src = cur || profile, b = {};
      for (var k in src) if (['profileId', 'name', 'avatar', 'color', 'createdAt', 'prefs', 'deleted'].indexOf(k) >= 0) b[k] = src[k];
      for (var c in changes) b[c] = changes[c];
      if (b.name !== undefined) { b.name = String(b.name || '').trim().slice(0, 40); if (!b.name) throw new Error('name required'); }
      if (changes.avatar !== undefined) b.avatar = A.resolve(changes.avatar);
      return self.s.put('profiles', profile.profileId, b).then(function (r) { return r.record; });
    });
  };
  ProfileStore.prototype.remove = function (profile) { return this.update(profile, { deleted: true }); };
  /* A face and a colour no profile has yet, so a new profile does not look like an existing one; when all are taken,
   * the one used least (the first of those). */
  function suggest(profiles) {
    function least(list, used) {
      var n = list.map(function (x) { return used.filter(function (u) { return u === x; }).length; }), min = Math.min.apply(null, n);
      return list[n.indexOf(min)];
    }
    profiles = (profiles || []).filter(function (p) { return p && !p.deleted; });
    return { avatar: least(AVATARS, profiles.map(function (p) { return A.resolve(p.avatar); })), color: least(COLORS, profiles.map(function (p) { return p.color; })) };
  }
  var api = { ProfileStore: ProfileStore, AVATARS: AVATARS, COLORS: COLORS, suggest: suggest };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.profiles = api; }
})(this);
