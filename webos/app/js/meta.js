/* Artwork and descriptions on the TV. Lookups made by any device (iPhone, iPad, either TV) are shared through
 * the stick (collection "meta"), so each title is looked up once per household. Titles still missing are looked
 * up by the JS service from free sources (no keys); only titles go out, never media or viewing history.
 * Pictures load straight from their source; when that fails (no internet) they come from HouseholdPlayer/art
 * on the stick, where the iOS app saves every picture it downloads. */
(function () {
  'use strict';
  var HH = window.HH, M = HH.meta;
  var byKey = Data.lsGet('hh.meta', {}), loadedShared = false, busy = false, listeners = [];

  function saveLocal() {
    // the TV's local storage is small: keep episode names and pictures, drop episode descriptions
    var slim = {};
    Object.keys(byKey).forEach(function (k) {
      var m = byKey[k], c = {}; for (var f in m) c[f] = m[f];
      c.episodes = {}; for (var e in (m.episodes || {})) c.episodes[e] = { name: m.episodes[e].name, still: m.episodes[e].still };
      slim[k] = c;
    });
    Data.lsSet('hh.meta', slim);
  }
  var saveTimer = null, lastFailAt = 0;
  function saveLocalSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveLocal, 3000); }   // not the whole list after every title
  function changed() { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }
  var changeTimer = null;
  function changedSoon() { clearTimeout(changeTimer); changeTimer = setTimeout(changed, 600); }

  function loadShared() {
    if (loadedShared || !(Data.settings.share && Data.settings.share.host)) return Promise.resolve();
    return Data.store.getAll('meta').then(function (all) {
      loadedShared = true;
      var n = 0;
      Object.keys(all).forEach(function (k) {
        var m = M.fromRecord(all[k]); if (!m) return;
        var tk = all[k].titleKey, cur = byKey[tk];
        if (!cur || cur.fetchedAt <= m.fetchedAt) { byKey[tk] = m; n++; }   // the stick copy also has the episode descriptions
      });
      if (n) { saveLocal(); changedSoon(); }
    }, function (e) { if (window.Diag) Diag.log('warn', 'shared artwork list not readable: ' + e.message); });
  }

  /** Loads the household's lookups from the stick, then looks up the titles still missing (two at a time). */
  function ensure(lib, force) {
    if (busy) return Promise.resolve();
    busy = true; var shown = false;   // the screen is drawn again only when there is something new to show (each redraw costs on the TV)
    if (force) { byKey = {}; loadedShared = false; }
    return loadShared().then(function () {
      var now = Date.now(), todo = Object.keys(lib.titles).map(function (k) { return lib.titles[k]; })
        .filter(function (t) { return M.needsLookup(byKey[t.key], now); })
        .sort(function (a, b) { return a.title < b.title ? -1 : 1; });
      if (lastFailAt && now - lastFailAt < 10 * 60 * 1000) todo = [];   // no internet a moment ago: not again on every screen
      if (todo.length) { shown = true; changedSoon(); }   // "Imagini…" while titles are looked up
      var i = 0, failures = 0;
      function worker() {
        if (i >= todo.length || failures >= 4) return Promise.resolve();
        var t = todo[i++];
        return Luna.svc('metaFetch', { kind: t.kind, title: t.title, year: t.year || null }, 60000).then(function (r) {
          byKey[t.key] = r.meta; saveLocalSoon(); changedSoon(); shown = true;
          if (Data.settings.share && Data.settings.share.host) return Data.store.put('meta', M.storeKey(t.key), M.toRecord(r.meta, t.key)).catch(function () {});
        }, function (e) { failures++; if (window.Diag) Diag.log('warn', 'artwork lookup failed for "' + t.title + '": ' + e.message); }).then(worker);
      }
      return Promise.all([worker(), worker()]).then(function () {
        if (failures >= 4) { lastFailAt = Date.now(); if (window.Diag) Diag.log('warn', 'artwork lookups paused: the TV could not reach the internet services'); }
        else if (todo.length) lastFailAt = 0;
      });
    }).then(function () { busy = false; if (shown) changedSoon(); }, function () { busy = false; if (shown) changedSoon(); });
  }

  // ---------- pictures ----------
  var blobs = {};
  /** <img> for a remote picture; falls back to the stick copy, then to the placeholder underneath. */
  function img(url, cls) {
    if (!url) return '';
    if (blobs[url]) return '<img class="' + (cls || 'art') + '" src="' + blobs[url] + '" alt="">';
    return '<img class="' + (cls || 'art') + '" src="' + esc(url) + '" data-art="' + esc(url) + '" loading="lazy" alt="" onload="this.classList.add(\'in\')" onerror="Meta.fallback(this)">';
  }
  function fallback(el) {
    var url = el.getAttribute('data-art'); el.onerror = null; el.removeAttribute('data-art');
    var sh = Data.settings.share;
    if (!url || !sh || !sh.host) { el.style.display = 'none'; return; }
    Luna.svc('shareRead', { cfg: sh, path: 'HouseholdPlayer/art/' + M.artName(url) }, 20000).then(function (r) {
      var bin = atob(r.base64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      blobs[url] = URL.createObjectURL(new Blob([u], { type: 'image/jpeg' }));
      el.onload = function () { el.classList.add('in'); }; el.onerror = function () { el.style.display = 'none'; };
      el.src = blobs[url];
    }, function () { el.style.display = 'none'; });
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

  window.Meta = {
    get: function (key) { return M.usable(byKey[key]); },
    episode: function (entry) { return M.episodeFor(M.usable(byKey[entry.titleKey]), entry); },
    /** Episode title for lists and the player: from the metadata, else from the file name, else "Episodul N". */
    episodeName: function (e) {
      var em = M.episodeFor(M.usable(byKey[e.titleKey]), e), p = e.parsed || {}, n = p.episodes ? p.episodes[0] : p.absolute;
      return (em && em.name) || p.episodeTitle || (n ? 'Episodul ' + n : e.fileName);
    },
    kindOf: function (t) { return M.displayKind(t, byKey[t.key]); },
    attribution: function (key) { return M.attribution(M.usable(byKey[key])); },
    ensure: ensure, busy: function () { return busy; }, onChange: function (fn) { listeners.push(fn); },
    img: img, fallback: fallback
  };
})();
