/* Screens: setup, profile picker, home rows, detail, correction, diagnostics. */
(function () {
  'use strict';
  var HH = window.HH, S = Data.settings, screenEl = document.getElementById('screen');
  var afterPlay = false;   // a video just closed: what was watched is kept for "Pentru tine" sooner
  var stack = [], profile = null, progress = {}, profilesCache = Data.lsGet('hh.profiles', []).filter(function (p) { return p && typeof p.profileId === 'string'; }), homeRedraw = null, scanning = false;
  var COLL = window.Intl && Intl.Collator ? new Intl.Collator(window.LANG === 'en' ? 'en' : 'ro') : { compare: function (a, b) { return a < b ? -1 : a > b ? 1 : 0; } };

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function toast(msg, ms) { var t = document.getElementById('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.add('hidden'); }, ms || 3500); }
  function bind(sel, fn) { Array.prototype.forEach.call(screenEl.querySelectorAll(sel), function (el) { el.onclick = function () { fn(el); }; }); }
  /* Long rows and episode lists draw their first cards only (or up to the one the focus comes back to) and add more as
   * the focus or the pointer nears the end. With every card of a big library drawn, each key press made the TV repaint
   * and hit-test thousands of boxes, and a held arrow stuttered. */
  var GROW = {};
  function growList(key, screen, items, idOf, render, first) {
    var n = first, rem = Nav.remembered(screen);
    if (rem && items.length > n) for (var i = n; i < items.length; i++) if (idOf(items[i]) === rem) { n = i + 12; break; }
    n = Math.min(items.length, n);
    GROW[key] = { items: items, render: render, n: n };
    return items.slice(0, n).map(render).join('');
  }
  function grow(key, by) {
    var g = GROW[key], box = g && screenEl.querySelector('[data-grow="' + key + '"]');
    if (!box || g.n >= g.items.length) return false;
    var m = Math.min(g.items.length, g.n + by);
    box.insertAdjacentHTML('beforeend', g.items.slice(g.n, m).map(g.render).join(''));
    g.n = m; return true;
  }
  function nearEnd(el, k) { for (var i = 0; i < k && el; i++) el = el.nextElementSibling; return !el; }
  Nav.on('moved', function (el) { var box = el.parentNode, key = box && box.getAttribute && box.getAttribute('data-grow'); if (key && nearEnd(el, 10)) grow(key, 24); homeSection(el); });
  /* Home menu (Acasă · Seriale · Anime · Filme): the item of the row in focus is lit; the hero and the other rows are "Acasă". */
  var SECTIONS = { shows: 1, anime: 1, movies: 1 };
  function homeSection(el) {
    var home = el.closest && el.closest('.home'); if (!home || el.closest('.topbar') || stack[stack.length - 1].name !== 'home') return;
    var tr = el.closest('[data-grow]'), g = tr && tr.getAttribute('data-grow');
    setSection(home, SECTIONS[g] ? g : 'home');
  }
  function setSection(home, key) { Array.prototype.forEach.call(home.querySelectorAll('[data-menu]'), function (m) { m.classList.toggle('on', m.getAttribute('data-menu') === key); }); }
  /* Back on the home rows goes up to the menu first (the page glides back to the top); Back on the menu leaves home. */
  function homeBack() {
    var top = stack[stack.length - 1], home = screenEl.querySelector('.home'), cur = Nav.current();
    if (!top || !/^(home|foryou|discover|mylist)$/.test(top.name) || !home || !cur || cur.closest('.topbar')) return false;
    var sc = home.querySelector('.scroll'), item = home.querySelector('[data-menu="' + top.name + '"]');
    if (!item) return false;
    if (sc) Nav.scrollBy(sc, 'y', -Nav.offset(sc, 'y'));
    if (top.name === 'home') setSection(home, 'home');
    Nav.focus(item);
    return true;
  }
  function val(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }

  function go(name, params, replace) {
    if (stack.length) Nav.remember(stack[stack.length - 1].name);
    if (replace) stack.pop();
    stack.push({ name: name, params: params || {} });
    render();
  }
  function back(fromPlayer) {
    if (fromPlayer) { shown = null; render(true); return; }
    if (stack.length <= 1) { if (window.webOS && webOS.platformBack) webOS.platformBack(); else if (window.PalmSystem && PalmSystem.platformBack) PalmSystem.platformBack(); return; }
    stack.pop(); render(true);
  }
  var shown = null, launched = false;
  function render(restore) {
    var top = stack[stack.length - 1]; Nav.setLayer(null); GROW = {}; searchKey = null;
    SCREENS[top.name](top.params);
    if (stack[stack.length - 1] !== top) return;   // the screen went somewhere else by itself (a title gone after a rescan)
    // a new screen fades in (forward slides up a little, back slides down); redrawing the same screen does not
    var id = top.name + ':' + (top.params.key || ''), el = screenEl.firstElementChild;
    // the first screen after the launch picture (appinfo.json splashBackground) appears at once: an entrance there looked
    // like the app was loading a second time
    if (el && id !== shown && launched) el.classList.add(restore ? 'screen-back' : 'screen-in');
    shown = id; launched = true;
    if (restore) Nav.restore(top.name); else Nav.first();
  }
  function titleFor(entry) {
    var t = Data.lib().titles[entry.titleKey];
    if (!t || entry.kind === 'movie') return t ? t.title + (t.year ? ' (' + t.year + ')' : '') : entry.fileName;
    return t.title + ' · ' + HH.library.episodeLabel(entry);
  }
  function progressOf(t) {
    var best = null; t.entries.forEach(function (e) { var r = progress[e.itemId]; if (r && (!best || HH.progress.byPlayed(r, best) < 0)) best = r; });   // played last (a save delivered late keeps its time)
    return best && !best.watched && best.durationMs ? Math.round(100 * best.positionMs / best.durationMs) : 0;
  }
  function remaining(r) { var m = Math.max(1, Math.round(((r.durationMs || 0) - (r.positionMs || 0)) / 60000)); return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + T.minLeft : m + T.minLeft; }
  /** Gradient placeholder with the title; the picture (if any) fades in on top of it. */
  function ph(text, seed) { var h = hue(seed || text); return '<div class="ph" style="background:linear-gradient(160deg,hsl(' + h + ',45%,32%),hsl(' + ((h + 40) % 360) + ',55%,12%))">' + esc(text) + '</div>'; }
  function bar(pct) { return '<div class="bar"><i style="width:' + Math.max(2, Math.min(100, pct)) + '%"></i></div>'; }
  function episodeName(e) { return Meta.episodeName(e); }
  /** "2004–2012 • ★ 8,2 IMDb • Action • Anime • 366 episoade" */
  function metaLine(t, m, genres) {
    var bits = [], years = Meta.years(t), rating = Meta.rating(t.key);
    if (years) bits.push(esc(years));
    if (rating) bits.push('<span class="imdb">' + Icon.x('star') + ' ' + rating + ' <small>IMDb</small></span>');
    ((m && m.genres) || []).slice(0, genres || 3).forEach(function (g) { bits.push(esc(g)); });
    if (t.kind !== 'movie') bits.push(t.entries.length + (t.entries.length === 1 ? T.episode : T.episodesN));
    return bits.join('<span class="dot">•</span>');
  }
  function posterCard(t, row) {
    var m = Meta.get(t.key), p = progressOf(t), first = t.entries[0];
    return '<div class="card" data-f data-id="' + esc(row + ':' + t.key) + '" data-title="' + esc(t.key) + '"><div class="art-box">' + ph(t.title, t.key) +
      (m && m.poster ? Meta.img(m.poster) : '') + (p ? bar(p) : '') +
      (!m && (first.parsed.unmatched || (!t.year && t.kind === 'movie')) ? '<span class="badge">' + T.unmatched + '</span>' : '') + (t.kind !== 'movie' ? newBadge(t.key) : '') +
      '</div><div class="cap">' + esc(t.title) + '</div></div>';
  }

  /** Setări › Despre: where the lists, pictures and texts come from (the notices TMDB and IMDb ask for) and what leaves
   *  the house. It used to be small text under the pages, where it was seldom seen. Focusable, so the remote reaches it. */
  function aboutHtml() {
    function li(label, text) { return '<li><b>' + esc(label) + ':</b> ' + esc(text) + '</li>'; }
    return '<h2>' + T.about + '</h2><div class="about" data-f data-id="about" id="about"><div class="ver"><b>' + T.appName + '</b> <span id="about-ver"></span></div>' +
      '<h3>' + T.aboutSources + '</h3><ul>' + li(T.aboutTmdbL, T.aboutTmdb) + li(T.aboutWhereL, T.aboutWhere) + li(T.aboutAnimeL, T.aboutAnime) +
      li(T.aboutStickL, T.aboutStick) + li(T.aboutImdbL, HH.meta.IMDB_NOTICE) + li(T.aboutTrailerL, T.aboutTrailer) + li(T.aboutCinemaL, T.aboutCinema) + li(T.aboutSkipsL, T.aboutSkips) + '</ul>' +
      '<h3>' + T.aboutNetTitle + '</h3><ul><li>' + esc(T.aboutNet) + '</li></ul></div>';
  }
  /** The app's version, from its appinfo.json (read once). */
  var appVer = null;
  function appVersion(then) {
    if (appVer !== null) return then(appVer);
    try {
      var x = new XMLHttpRequest();
      x.onreadystatechange = function () { if (x.readyState !== 4) return; try { appVer = String(JSON.parse(x.responseText).version || ''); } catch (err) { appVer = ''; } then(appVer); };
      x.open('GET', 'appinfo.json', true); x.send();
    } catch (err) { then(''); }
  }
  var trailerOf = {};   // a stick title's trailer (a YouTube id) once found, for this app session (by title key)
  /** A trailer opens in the TV's own YouTube app (the web browser if that app is missing); Back there comes back here. */
  var YT_APP = 'youtube.leanback.v4', LAUNCH = 'luna://com.webos.applicationManager/launch';
  function openTrailer(key) {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(String(key || ''))) return;
    toast(T.trailerOpening, 5000);
    Diag.log('ok', 'trailer ' + key + ': opening YouTube');
    Luna.call(LAUNCH, { id: YT_APP, params: { contentTarget: 'v=' + key } }, 10000).then(null, function (err) {
      if (/^timeout/.test(String(err && err.message))) throw err;   // it may still be starting: no second app over it
      Diag.log('warn', 'YouTube app did not start (' + (err && err.message) + '), trying the browser');
      return Luna.call(LAUNCH, { id: 'com.webos.app.browser', params: { target: 'https://www.youtube.com/watch?v=' + key } }, 10000);
    }).then(null, function (err) {
      Diag.log('bad', 'trailer ' + key + ': ' + (err && err.message));
      if (!/^timeout/.test(String(err && err.message))) toast(T.trailerFailed);   // no answer yet: YouTube may still come up
    });
  }
  function trailerBtn(id, key, act) {
    return key ? '<span class="btn sec" data-f data-top data-id="' + id + '" id="' + id + '"' + (act ? ' data-act="trailer" data-yt="' + esc(key) + '"' : '') + '>' + Icon.x('film') + ' ' + T.trailer + '</span>' : '';
  }

  // ---------- screens ----------
  var SCREENS = {};
  SCREENS.setup = function () {
    var d = S.dlna || {}, sh = S.share || { proto: 'smb' };
    screenEl.innerHTML = '<div class="page scroll" style="padding:60px 96px"><div class="brand"><span class="dot"></span>' + T.appName + '</div><h1 style="margin-top:30px">' + T.setupTitle + '</h1>' +
      '<h2>' + T.language + '</h2><div><span class="btn' + (LANG === 'ro' ? ' primary' : '') + '" data-f id="l-ro">' + (LANG === 'ro' ? '✓ ' : '') + 'Română</span><span class="btn' + (LANG === 'en' ? ' primary' : '') + '" data-f id="l-en">' + (LANG === 'en' ? '✓ ' : '') + 'English</span></div><p class="muted">' + T.languageHint + '</p>' +
      '<h2>' + T.introSound + '</h2><div>' + ['on', 'off'].map(function (k) { var sel = (S.introSound !== false) === (k === 'on'); return '<span class="btn' + (sel ? ' primary' : '') + '" data-f id="snd-' + k + '">' + (sel ? '✓ ' : '') + (k === 'on' ? T.soundOn : T.soundOff) + '</span>'; }).join('') + '</div><p class="muted">' + T.introSoundHint + '</p>' +
      '<h2>' + T.mediaServer + '</h2><div id="servers"></div>' +
      '<div class="form"><label>' + T.dlnaUrl + '</label><input class="input" data-f id="dlna-loc" placeholder="http://192.168.0.1:8200/rootDesc.xml" value="' + esc(d.location || '') + '"></div>' +
      '<div style="margin-top:16px"><span class="btn" data-f id="b-disc">' + T.discover + '</span><span class="btn" data-f id="b-desc">' + T.useUrl + '</span><span id="dlna-status" class="muted"></span></div>' +
      '<h2>' + T.share + '</h2><div class="form">' +
      '<label>Protocol</label><div><span class="btn' + (sh.proto !== 'ftp' ? ' primary' : '') + '" data-f id="p-smb">SMB</span><span class="btn' + (sh.proto === 'ftp' ? ' primary' : '') + '" data-f id="p-ftp">' + T.ftpLocal + '</span></div>' +
      '<label>' + T.routerAddr + '</label><input class="input" data-f id="sh-host" placeholder="192.168.0.1" value="' + esc(sh.host || '') + '">' +
      '<label>' + T.shareName + '</label><input class="input" data-f id="sh-share" placeholder="sda1" value="' + esc(sh.share || '') + '">' +
      '<label>' + T.subfolder + '</label><input class="input" data-f id="sh-root" placeholder="" value="' + esc(sh.root || '') + '">' +
      '<label>' + T.user + '</label><input class="input" data-f id="sh-user" value="' + esc(sh.username || '') + '">' +
      '<label>' + T.password + '</label><input class="input" data-f id="sh-pass" type="password" value="' + esc(sh.password || '') + '">' +
      '<label>' + T.tvName + '</label><input class="input" data-f id="dev-label" placeholder="LG OLED sufragerie" value="' + esc(S.deviceLabel || '') + '">' +
      '</div><div style="margin-top:20px"><span class="btn" data-f id="b-test">' + T.testShare + '</span><span class="btn primary" data-f id="b-save">' + T.save + '</span>' + (stack.length > 1 ? '<span class="btn" data-f id="b-cancel">' + T.cancel + '</span>' : '') +
      '<span id="sh-status" class="muted"></span></div>' + aboutHtml() + '<div style="height:80px"></div></div>';
    appVersion(function (v) { var el = document.getElementById('about-ver'); if (el && v) el.textContent = T.aboutVersion.replace('{v}', v); });
    ['ro', 'en'].forEach(function (l) { document.getElementById('l-' + l).onclick = function () { if (l === LANG) return; S.lang = l; Data.saveSettings(); try { sessionStorage.setItem('hh.quietStart', '1'); } catch (e) {} location.reload(); }; });
    ['on', 'off'].forEach(function (k) { document.getElementById('snd-' + k).onclick = function () {
      S.introSound = k === 'on'; Data.saveSettings();   // marked in place: a redraw would lose what was typed below and not saved yet
      ['on', 'off'].forEach(function (j) { var b = document.getElementById('snd-' + j), sel = j === k; b.classList.toggle('primary', sel); b.textContent = (sel ? '✓ ' : '') + (j === 'on' ? T.soundOn : T.soundOff); });
    }; });
    var proto = sh.proto || 'smb';
    function shareCfg() { return { proto: proto, host: val('sh-host'), share: val('sh-share'), root: val('sh-root'), username: val('sh-user'), password: document.getElementById('sh-pass').value, port: proto === 'ftp' ? 21 : 445 }; }
    function useLocation(loc) {
      document.getElementById('dlna-status').textContent = '…';
      return Luna.svc('describe', { location: loc }).then(function (r) {
        var cd = r.device.contentDirectory; if (!cd) throw new Error(T.noContentDir);
        S.dlna = { location: loc, controlURL: cd.controlURL, serviceType: cd.serviceType, name: r.device.friendlyName };
        document.getElementById('dlna-loc').value = loc;
        document.getElementById('dlna-status').innerHTML = '<span class="ok">✓ ' + esc(r.device.friendlyName) + '</span>';
        Diag.log('ok', 'DLNA server: ' + r.device.friendlyName + ' control ' + cd.controlURL);
      }).catch(function (e) { document.getElementById('dlna-status').innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; Diag.log('bad', 'describe failed: ' + e.message); });
    }
    document.getElementById('b-disc').onclick = function () {
      var st = document.getElementById('dlna-status'); st.textContent = T.scanning;
      Luna.svc('discover', { seconds: 3 }, 15000).then(function (r) {
        Diag.log(r.servers.length ? 'ok' : 'warn', 'SSDP: ' + r.servers.length + ' answers');
        var media = r.servers.filter(function (x) { return /MediaServer|ContentDirectory/.test(x.st); });
        var list = media.length ? media : r.servers;
        document.getElementById('servers').innerHTML = list.map(function (x, i) { return '<span class="btn" data-f data-loc="' + esc(x.location) + '">' + esc(x.location) + '</span>'; }).join('') || '<p class="warn">' + T.noServer + '</p>';
        bind('[data-loc]', function (el) { useLocation(el.dataset.loc); });
        st.textContent = '';
        if (list.length === 1) useLocation(list[0].location);
      }).catch(function (e) { st.innerHTML = '<span class="bad">' + T.discoverFailed + ': ' + esc(e.message) + '</span>'; Diag.log('bad', 'SSDP failed: ' + e.message); });
    };
    document.getElementById('b-desc').onclick = function () { useLocation(val('dlna-loc')); };
    document.getElementById('p-smb').onclick = function () { proto = 'smb'; document.getElementById('p-smb').classList.add('primary'); document.getElementById('p-ftp').classList.remove('primary'); };
    document.getElementById('p-ftp').onclick = function () { proto = 'ftp'; document.getElementById('p-ftp').classList.add('primary'); document.getElementById('p-smb').classList.remove('primary'); };
    document.getElementById('b-test').onclick = function () {
      var st = document.getElementById('sh-status'); st.textContent = '…';
      Luna.svc('shareTest', { cfg: shareCfg() }, 20000).then(function (r) { st.innerHTML = '<span class="ok">✓ ' + r.entries + ' ' + T.items + ', ' + r.ms + ' ms</span>'; Diag.log('ok', 'share test ok (' + r.proto + ', ' + r.ms + ' ms)'); },
        function (e) { st.innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; Diag.log('bad', 'share test failed: ' + e.message); });
    };
    document.getElementById('b-save').onclick = function () {
      var c = shareCfg(); S.share = c.host ? c : null; S.deviceLabel = val('dev-label') || S.deviceLabel; Data.saveSettings();
      // Publish the DLNA description URL (no secrets) so iPhone/iPad can use it without multicast discovery.
      if (S.share && S.dlna) Data.store.put('config', 'dlna', { location: S.dlna.location, name: S.dlna.name || null }).catch(function () {});
      if (!S.dlna && !S.share) return toast(T.needServer);
      stack = []; go('profiles');
    };
    var c = document.getElementById('b-cancel'); if (c) c.onclick = function () { back(); };
  };

  /* The profile screens look like a streaming service's: square avatars in a row, a white ring on the focused one,
   * grey names that turn white, plain outlined buttons. Our own colours and brand, not anyone else's. */
  var LOGO = '<svg viewBox="0 0 1024 1024" class="who-logo"><rect width="1024" height="1024" rx="200" fill="#F5A93A"/>' +
    '<path d="M512 196 L842 470 Q862 487 836 487 L790 487 L790 776 Q790 828 738 828 L286 828 Q234 828 234 776 L234 487 L188 487 Q162 487 182 470 Z" fill="#10121A"/>' +
    '<path d="M648 640 L465 534 L465 746 Z" fill="#F5B544"/></svg>';
  var BRAND = '<div class="who-brand">' + LOGO + T.appName + '</div>';
  function tileBg(c) { return 'background:linear-gradient(160deg,rgba(255,255,255,.22) 0%,rgba(255,255,255,0) 45%,rgba(0,0,0,.3) 100%),' + esc(c || '#3e63dd'); }
  /* A profile's square: the colour under a drawn face; a picture (2026-12-19) has its own dark blue background. */
  function avBg(avatar, c) { return HH.avatars.isPic(HH.avatars.resolve(avatar)) ? 'background:#121a3a' : tileBg(c); }
  /* Developer Mode keeps a self-installed app about 41 days (1000 hours) unless EXTEND is pressed in its app; this TV
   * cannot read that clock, so the profile screen reminds every 30 days. "Mai târziu" asks again in two days. */
  var EXTEND_EVERY = 30 * 864e5, EXTEND_LATER = 2 * 864e5;
  function extendDue() {
    var t = +S.extendAt || 0;
    if (!t || t > Date.now() + 864e5) { S.extendAt = Date.now(); Data.saveSettings(); return false; }   // first start: the session was just made
    return Date.now() - t >= EXTEND_EVERY;
  }
  function profileById(pid) { return profilesCache.filter(function (p) { return p.profileId === pid; })[0]; }
  function keepProfiles(list) { profilesCache = list; Data.lsSet('hh.profiles', list); }
  /* "Cine se uită?" (2026-12-21, mockup 5a): a greeting by the hour above the title and the clock in the corner. Updated
   * every 15 s while the screen is up; the timer stops by itself once the screen is gone. */
  var whoTimer = null;
  function whoClock() {
    clearInterval(whoTimer);
    function tick() {
      var c = document.getElementById('who-clock'), g = document.getElementById('who-greet');
      if (!c || !g) { clearInterval(whoTimer); whoTimer = null; return; }
      var now = new Date(), k = HH.cozy.greeting(now), t = HH.cozy.hhmm(now);
      if (c.textContent !== t) c.textContent = t;
      if (g.getAttribute('data-k') !== k) { g.setAttribute('data-k', k); g.innerHTML = Icon.x(k === 'evening' || k === 'night' ? 'moon' : 'sun') + T['greet_' + k]; }
    }
    tick(); whoTimer = setInterval(tick, 15000);
  }
  SCREENS.profiles = function (params) {
    var manage = !!params.manage;
    function draw(list) {
      var note = !manage && extendDue() ? '<div class="who-note"><span class="who-note-i">!</span><div class="who-note-t"><b>' + T.extendTitle + '</b>' + T.extendText + '</div>' +
        '<span class="obtn sm" data-f id="b-ext-ok">' + T.extendDone + '</span><span class="obtn sm" data-f id="b-ext-later">' + T.later + '</span></div>' : '';
      screenEl.innerHTML = '<div class="page who' + (manage ? ' manage' : '') + (note ? ' has-note' : '') + (list.length >= 6 ? ' many' : '') + '">' + BRAND + (manage ? '' : '<div class="who-clock" id="who-clock"></div>') +
        '<div class="who-main">' + (manage ? '' : '<div class="who-greet" id="who-greet"></div>') + '<h1 class="who-title">' + (manage ? T.manageProfiles : T.whoIsWatching) + '</h1><div class="profiles">' +
        list.map(function (p) { return '<div class="profile" data-f data-id="p-' + esc(p.profileId) + '" data-pid="' + esc(p.profileId) + '"' + (p.profileId === (manage ? params.last : S.lastProfileId) ? ' data-first' : '') + '><div class="avatar" style="' + avBg(p.avatar, p.color) + '">' + HH.avatars.svg(p.avatar) + (manage ? '<span class="edit-ov">' + Icon.x('edit') + '</span>' : '') + '</div>' + (manage ? '' : newDot(p.profileId)) + '<div class="pname">' + esc(p.name) + '</div>' + (manage ? '' : newSub(p.profileId)) + '</div>'; }).join('') +
        (manage ? '' : '<div class="profile add" data-f data-id="p-new" id="p-new"><div class="avatar"><span class="plus"></span></div><div class="pname">' + T.addProfile + '</div></div>') + '</div>' +
        (manage ? '<div class="who-actions"><span class="obtn solid" data-f id="b-done">' + T.done + '</span></div>'
          : '<div class="who-actions"><span class="obtn" data-f id="b-manage">' + T.manageProfiles + '</span><span class="obtn" data-f id="b-setup">' + T.settings + '</span><span class="obtn" data-f id="b-diag">' + T.diagnostics + '</span></div>') +
        (Data.pendingCount() ? '<div class="muted who-wait">' + T.waiting + '</div>' : '') + '</div>' + note + '</div>';
      bind('[data-pid]', function (el) {
        if (manage) { params.last = el.dataset.pid; go('editProfile', { pid: el.dataset.pid }); return; }
        Recs.cancel(); Disc.cancel(); Disc.setGenre(null);   // suggestions still being worked out for the profile before; each person picks a genre
        profile = profileById(el.dataset.pid); progress = Data.lsGet('hh.progress.' + profile.profileId, {}) || {}; S.lastProfileId = profile.profileId; Data.saveSettings();
        neAutoFor = profile.profileId; neAutoUntil = Date.now() + 30000;   // "Episoade noi": its window may open by itself
        go('home');
      });
      var b;
      if ((b = document.getElementById('p-new'))) b.onclick = function () { go('newProfile'); };
      if ((b = document.getElementById('b-manage'))) b.onclick = function () { go('profiles', { manage: true, last: S.lastProfileId }); };
      if ((b = document.getElementById('b-done'))) b.onclick = function () { back(); };
      if ((b = document.getElementById('b-setup'))) b.onclick = function () { go('setup'); };
      if ((b = document.getElementById('b-diag'))) b.onclick = function () { go('diag'); };
      if ((b = document.getElementById('b-ext-ok'))) b.onclick = function () { S.extendAt = Date.now(); Data.saveSettings(); Nav.remember('profiles'); draw(profilesCache); Nav.first(); };
      if ((b = document.getElementById('b-ext-later'))) b.onclick = function () { S.extendAt = Date.now() - EXTEND_EVERY + EXTEND_LATER; Data.saveSettings(); draw(profilesCache); Nav.first(); };
      if (!manage) whoClock();
    }
    draw(profilesCache);
    redrawProfiles = manage ? null : function () { if (stack[stack.length - 1].name !== 'profiles') return; Nav.remember('profiles'); draw(profilesCache); Nav.restore('profiles'); };
    if (!manage) setTimeout(function () { if (stack[stack.length - 1].name === 'profiles' && !Player.isOpen()) NewEps.refresh(); }, 1500);   // the numbers on the profiles
    if (S.share) Data.profiles.list().then(function (l) { keepProfiles(l); var top = stack[stack.length - 1]; if (top.name === 'profiles' && !Player.isOpen()) { Nav.remember('profiles'); draw(l); Nav.restore('profiles'); } }, function (e) { Diag.log('warn', 'profiles offline: ' + e.message); toast(T.offline); });
  };
  /* "Adaugă profil" and "Editează profilul": name, one of the faces and one of the colours. A new profile is offered a
   * face and a colour nobody has yet. */
  function profileForm(edit) {
    var pick = edit ? { avatar: HH.avatars.resolve(edit.avatar), color: edit.color } : HH.profiles.suggest(profilesCache), avatar = pick.avatar, color = pick.color;
    screenEl.innerHTML = '<div class="page who">' + BRAND + '<div class="addp"><h1 class="who-title">' + (edit ? T.editProfileTitle : T.addProfileTitle) + '</h1><p class="addp-sub">' + (edit ? T.editProfileSub : T.addProfileSub) + '</p>' +
      '<div class="addp-row"><div class="avatar big" id="np-preview"></div><div class="addp-fields">' +
      '<input class="input addp-name" data-f id="np-name" maxlength="40" placeholder="' + T.name + '" value="' + (edit ? esc(edit.name) : '') + '">' +
      '<div class="addp-label">' + T.avatar + '</div><div class="addp-avs">' +
      HH.avatars.IDS.map(function (a) { return '<span class="addp-av" data-f data-av="' + a + '">' + HH.avatars.svg(a) + '</span>'; }).join('') + '</div>' +
      '<div class="addp-colwrap" id="np-colors"><div class="addp-label">' + T.color + '</div><div class="addp-cols">' +
      HH.profiles.COLORS.map(function (c) { return '<span class="addp-col" data-f data-col="' + c + '" style="background:' + c + '"></span>'; }).join('') + '</div></div></div></div>' +
      '<div class="who-actions left"><span class="obtn solid" data-f id="np-ok">' + (edit ? T.save : T.create) + '</span><span class="obtn" data-f id="np-cancel">' + T.cancel + '</span>' +
      (edit ? '<span class="obtn danger" data-f id="np-del">' + T.deleteProfile + '</span>' : '') + '</div></div></div>';
    function paint() {
      var pv = document.getElementById('np-preview'); pv.setAttribute('style', avBg(avatar, color)); pv.innerHTML = HH.avatars.svg(avatar);
      // the colours are for the drawn faces; a picture has its own background (kept in place, so nothing jumps)
      document.getElementById('np-colors').classList.toggle('off', HH.avatars.isPic(avatar));
      Array.prototype.forEach.call(screenEl.querySelectorAll('[data-av]'), function (x) { x.classList.toggle('sel', x.dataset.av === avatar); x.setAttribute('style', avBg(x.dataset.av, color)); });
      var pic = HH.avatars.isPic(avatar);
      Array.prototype.forEach.call(screenEl.querySelectorAll('[data-col]'), function (x) {
        x.classList.toggle('sel', x.dataset.col === color);
        if (pic) x.setAttribute('disabled', ''); else x.removeAttribute('disabled');   // hidden colours are not reached by the remote
      });
    }
    paint();
    bind('[data-av]', function (el) { avatar = el.dataset.av; paint(); });
    bind('[data-col]', function (el) { color = el.dataset.col; paint(); });
    document.getElementById('np-cancel').onclick = function () { back(); };
    var del = document.getElementById('np-del'); if (del) del.onclick = function () { go('deleteProfile', { pid: edit.profileId }); };
    var saving = false, here = stack[stack.length - 1];
    document.getElementById('np-ok').onclick = function () {
      var name = val('np-name'); if (!name) return toast(T.name + '?');
      if (saving) return; saving = true;
      var done = function (p) {
        keepProfiles(edit ? profilesCache.map(function (x) { return x.profileId === p.profileId ? p : x; }) : profilesCache.concat([p]));
        if (profile && profile.profileId === p.profileId) profile = p;
        if (stack[stack.length - 1] === here) back();
      };
      (edit ? Data.profiles.update(edit, { name: name, avatar: avatar, color: color }) : Data.profiles.create(name, avatar, color)).then(done, function (e) { saving = false; toast(T.offline + ': ' + e.message); });
    };
  }
  SCREENS.newProfile = function () { profileForm(null); };
  SCREENS.editProfile = function (params) { var p = profileById(params.pid); if (!p) return back(); profileForm(p); };
  /* Deleting asks first; "Păstrează" has the focus. The profile disappears from every device; what it watched stays on
   * the stick (records are never removed). */
  SCREENS.deleteProfile = function (params) {
    var p = profileById(params.pid); if (!p) return back();
    screenEl.innerHTML = '<div class="page who">' + BRAND + '<div class="who-main delp"><div class="avatar big" style="' + avBg(p.avatar, p.color) + '">' + HH.avatars.svg(p.avatar) + '</div>' +
      '<h1 class="who-title">' + T.deleteProfileQ + '</h1><p class="addp-sub delp-sub">' + T.deleteProfileText.replace('{name}', esc(p.name)) + '</p>' +
      '<div class="who-actions"><span class="obtn solid" data-f data-first id="dp-keep">' + T.keepProfile + '</span><span class="obtn danger" data-f id="dp-del">' + T.deleteProfile + '</span></div></div></div>';
    document.getElementById('dp-keep').onclick = function () { back(); };
    var busy = false;
    document.getElementById('dp-del').onclick = function () {
      if (busy) return; busy = true;
      Data.profiles.remove(p).then(function () {
        keepProfiles(profilesCache.filter(function (x) { return x.profileId !== p.profileId; }));
        if (S.lastProfileId === p.profileId) { S.lastProfileId = null; Data.saveSettings(); }
        if (profile && profile.profileId === p.profileId) profile = null;
        while (stack.length > 1 && /^(deleteProfile|editProfile)$/.test(stack[stack.length - 1].name)) stack.pop();   // back to "Gestionează profilurile"
        if (stack[stack.length - 1].name === 'profiles') stack[stack.length - 1].params.last = null;
        render(true); toast(T.profileDeleted.replace('{name}', p.name));
      }, function (e) { busy = false; toast(T.offline + ': ' + e.message); });
    };
  };

  /* Scanning the stick: by the button, or by itself when the home opens and the last scan is older than 6 hours, so
   * new episodes show up without pressing anything. The quiet one shows "Caut episoade noi…" at the top and only tells
   * when it found something. */
  var AUTO_SCAN_MS = 6 * 3600e3, AUTO_RETRY_MS = 30 * 60e3, autoScan = false, autoFailedAt = 0;   // a failed one (router off) is tried again after 30 min, not at every redraw
  function autoScanDue() { return !scanning && !!(S.share || S.dlna) && Date.now() - autoFailedAt > AUTO_RETRY_MS && Date.now() - (Date.parse(Data.cache().scannedAt || '') || 0) > AUTO_SCAN_MS; }
  function busyHtml() { return scanning && autoScan ? '<span class="tb-busy">' + Icon.x('refresh') + '<span class="t">' + T.autoScanning + '</span></span>' : Meta.busy() ? '<span class="tb-busy"><span class="t">' + T.pictures + '</span></span>' : ''; }
  /** Only the label at the top changes: drawing the whole home again for it made the pictures blink. */
  function showBusy() {
    var r = document.querySelector('.topbar .tb-right'); if (!r) return;
    var old = r.querySelector('.tb-busy'); if (old) r.removeChild(old);
    var h = busyHtml(); if (h) r.insertAdjacentHTML('afterbegin', h);
  }
  /** What the home shows of the library: the files and where they are. */
  function libSig() { return (Data.cache().files || []).map(function (f) { return f.itemId + '|' + f.path; }).sort().join('\n'); }
  function runScan(quiet, redraw) {
    var label = function (m) { var b = document.querySelector('#b-scan .lbl'); if (b) b.textContent = m; };   // the screen may be drawn again meanwhile
    var before = Object.keys(Data.lib().byItem).length, sig = libSig();
    // what the profile watched is kept before the scan forgets files deleted from the stick ("Pentru tine" never suggests them)
    if (profile) Recs.rememberNow(profile.profileId, progress);
    scanning = true; autoScan = quiet; if (quiet) showBusy(); else label(T.scanning);
    Data.scan(function (m) { if (!quiet) label(m); }).then(function (c) {
      scanning = false; autoScan = false;
      var added = Object.keys(Data.lib().byItem).length - before;
      if (!quiet) toast('✓ ' + c.files.length + ' ' + T.titlesN + ' · ' + c.counts.dlnaMatchedToSmb + '/' + c.counts.dlna + ' ' + T.dlnaMatched + (c.counts.unread ? ' · ' + c.counts.unread + ' ' + T.scanUnread : ''), c.counts.unread ? 6000 : undefined);
      else if (added > 0) toast(added === 1 ? T.foundOne : T.foundMany.replace('{n}', added));
      if (!quiet || libSig() !== sig) redraw(); else showBusy();   // a quiet scan that found nothing new leaves the page as it is
      Meta.ensure(Data.lib()).then(function () { return Skips.prefetch(Data.lib()); });
    }, function (e) {
      scanning = false; autoScan = false; if (quiet) autoFailedAt = Date.now(); Diag.log(quiet ? 'warn' : 'bad', 'scan failed: ' + e.message);
      if (!quiet) { toast(T.scanFailed + ': ' + e.message, 6000); label(T.rescanShort); } else showBusy();
    });
  }
  /* ---------- "Episoade noi" (2026-12-19, TV only): the bell next to the profile, its window, the numbers ----------
   * The window opens by itself once when a profile is chosen and it has episodes it was not shown yet (within two minutes,
   * so the answers from TVmaze can still arrive), and closes after 10 s unless the remote is used in it. */
  var bellOpen = false, bellLater = null, neAutoFor = null, neAutoUntil = 0;
  /** Is the bell's window on screen? (another page drawn over it takes it away without closeBell) */
  function bellUp() {
    if (bellOpen && !document.getElementById('nb-pop')) { bellOpen = false; bellLater = null; if (discPanel === closeBell) discPanel = null; }
    return bellOpen;
  }
  function nCount(n) { return n > 9 ? '9+' : String(n); }
  function newDot(pid) { var n = NewEps.unseen(pid).length; return n ? '<span class="newdot">' + nCount(n) + '</span>' : ''; }
  function newSub(pid) { var n = NewEps.unseen(pid).length; return n ? '<div class="newsub">' + esc(n === 1 ? T.neNew1 : T.neNewN.replace('{n}', n)) + '</div>' : ''; }
  function newBadge(key) { return profile && NewEps.hasNew(profile.profileId, key) ? '<span class="newb">' + esc(T.neNew) + '</span>' : ''; }
  function bellHtml() {
    var n = profile ? NewEps.unseen(profile.profileId).length : 0;
    return '<span class="tb-btn tb-bell" data-f data-edge data-id="b-bell" id="b-bell" title="' + esc(T.neBell) + '">' + Icon.x('bell') + (n ? '<span class="bn">' + nCount(n) + '</span>' : '') + '</span>';
  }
  function updateBell() {
    var b = document.getElementById('b-bell'); if (!b || !profile) return;
    var old = b.querySelector('.bn'), n = NewEps.unseen(profile.profileId).length;
    if (old) b.removeChild(old);
    if (n) b.insertAdjacentHTML('beforeend', '<span class="bn">' + nCount(n) + '</span>');
  }
  function dayDiff(at) { return Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5); }
  function airedText(at) {
    var d = dayDiff(at), dt = new Date(at);
    if (d <= 0) return T.neAiredToday.replace('{time}', (dt.getHours() < 10 ? '0' : '') + dt.getHours() + ':' + (dt.getMinutes() < 10 ? '0' : '') + dt.getMinutes());
    return d === 1 ? T.neAiredYesterday : T.neAiredDays.replace('{n}', d);
  }
  function agoText(at) { var d = dayDiff(at); return d <= 0 ? T.neToday : d === 1 ? T.neYesterday : T.neDaysAgo.replace('{n}', d); }
  function bellItem(x, i, read) {
    var m = x.listId ? null : Meta.get(x.key), img = x.listId ? x.poster : m && m.poster;
    return '<div class="ni' + (read ? ' read' : '') + '" data-f data-id="nb:' + i + '" data-ne="' + esc(x.id) + '" data-key="' + esc(x.key) + '"' + (read ? ' data-read="1"' : '') + '>' +
      (read || NewEps.isSeen(profile.profileId, x) ? '' : '<i class="nu"></i>') + '<span class="nimg">' + ph(x.title, x.key) + (img ? (x.listId ? recImg(img) : Meta.img(img)) : '') + '</span>' +
      '<div class="ntx"><b>' + esc((read ? T.neArrived : T.neItem).replace('{title}', x.title).replace('{ep}', x.label)) + '</b><small>' +
      esc(read ? agoText(x.arrivedAt) : airedText(x.at) + ' · ' + (x.listId ? T.neFromList : T.neNotOnStick)) + '</small></div></div>';
  }
  /** auto: the window that opens by itself (only the episodes not shown yet); else the bell's whole list. */
  function openBell(auto) {
    var host = screenEl.querySelector('.home'); if (!host || !profile || document.getElementById('nb-pop')) return false;
    var pid = profile.profileId, fresh = NewEps.unseen(pid), all = NewEps.forProfile(pid), hist = auto ? [] : NewEps.history(pid);
    var mine = auto ? fresh : all; if (auto && !mine.length) return false;
    var items = mine.map(function (x, i) { return bellItem(x, i, false); }).join('') + hist.map(function (x, i) { return bellItem(x, mine.length + i, true); }).join('');
    var head = auto ? (mine.length === 1 ? T.neAutoTitle1 : T.neAutoTitleN.replace('{n}', mine.length)) : T.neBell;
    host.insertAdjacentHTML('beforeend', '<div class="npop' + (auto ? ' auto' : '') + '" id="nb-pop"><i class="narrow"></i><div class="nhd">' + esc(head) + (auto ? '' : '<span>' + esc(T.neLast30) + '</span>') + '</div>' +
      '<div class="nlist list">' + (items || '<div class="nnone">' + esc(T.neNothing) + '</div>') + '</div>' +
      (auto ? '<div class="nbar"><i id="nb-bar"></i></div>' : '') + '<div class="nft">' + esc(auto ? T.neAutoFoot : T.neFoot) + '</div></div>');
    var pop = document.getElementById('nb-pop'), bell = document.getElementById('b-bell');
    if (bell) { var br = bell.getBoundingClientRect(), hr = host.getBoundingClientRect(); pop.querySelector('.narrow').style.left = Math.round(br.left + br.width / 2 - pop.getBoundingClientRect().left - 11) + 'px'; void hr; }
    var before = Nav.current();
    bellOpen = true; discPanel = closeBell;
    NewEps.markSeen(pid);
    Nav.setLayer(pop);
    var first = pop.querySelector('[data-f]');
    if (first) Nav.focus(first, { noScroll: true }); else Nav.setLayer(null);
    pop.onclick = function (ev) {
      var el = ev.target.closest && ev.target.closest('[data-ne]'); if (!el) return;
      var read = el.hasAttribute('data-read'), key = el.getAttribute('data-key');
      closeBell(true);
      if (!read) go('mylist');
      else if (Data.lib().titles[key]) go('detail', { key: key });
    };
    if (auto) {
      var bar = document.getElementById('nb-bar');
      requestAnimationFrame(function () { requestAnimationFrame(function () { if (bar) bar.classList.add('run'); }); });
      var timer = setTimeout(function () { closeBell(); }, 10000);
      var keep = function (e) {   // the remote used in the window: it stays until Back (or OK)
        if (e.keyCode === Nav.KEY.BACK || e.keyCode === Nav.KEY.ESC || e.keyCode === Nav.KEY.BACKSPACE || e.keyCode === Nav.KEY.OK) return;
        clearTimeout(timer); if (bar && bar.parentNode) bar.parentNode.style.visibility = 'hidden';
      };
      document.addEventListener('keydown', keep, true);
      pop._stop = function () { clearTimeout(timer); document.removeEventListener('keydown', keep, true); };
      pop._back = before;
    }
    return true;
  }
  /** Closes the bell's window (Back, OK on an item, the 10 s); true when there was one. leaving: a page follows. */
  function closeBell(leaving) {
    var pop = document.getElementById('nb-pop'), was = bellOpen;
    bellOpen = false; if (discPanel === closeBell) discPanel = null;
    if (!pop) { bellLater = null; return false; }
    if (pop._stop) pop._stop();
    var auto = pop.classList.contains('auto'), back = pop._back;
    pop.parentNode.removeChild(pop);
    Nav.setLayer(null);
    updateBell();
    var later = bellLater; bellLater = null;
    if (leaving === true) return true;
    if (later) later();
    // the window that opened by itself gives the focus back to where it was (the hero's Play); the bell's own list to the bell
    var stay = auto && back && document.body.contains(back);
    var to = stay ? back : auto ? (document.getElementById('h-play') || document.getElementById('b-bell')) : document.getElementById('b-bell');
    if (to && was) Nav.focus(to, { noScroll: !auto || stay });
    return true;
  }
  function bindBell() { var b = document.getElementById('b-bell'); if (b) b.onclick = function () { if (!closeBell()) openBell(false); }; }
  /** After a profile is chosen: its window, once, when it has something it was not shown yet. */
  function maybeAutoBell() {
    if (!profile || neAutoFor !== profile.profileId || Date.now() > neAutoUntil) return;
    var top = stack[stack.length - 1];
    if (!top || top.name !== 'home' || Player.isOpen() || bellUp() || document.getElementById('dc-gpanel')) return;
    if (!NewEps.unseen(profile.profileId).length) return;
    neAutoFor = null;
    openBell(true);
  }
  NewEps.onChange(function () {
    var top = stack[stack.length - 1]; if (!top || Player.isOpen()) return;
    if (top.name === 'profiles') { if (!top.params.manage && redrawProfiles) redrawProfiles(); return; }
    if (top.name === 'home' && homeRedraw) homeRedraw();   // the "Episod nou" badges
    else if (top.name === 'mylist' && mylistRedraw) mylistRedraw();   // the "de descărcat" row
    updateBell();
    maybeAutoBell();
  });
  var redrawProfiles = null, mylistRedraw = null;

  /* The menu at the top of the home, "Pentru tine", "Descoperă" and "Lista mea" (with how many titles the list has). */
  function topbarHtml(active) {
    var lib = Data.lib(), has = {}, n = profile ? Recs.listCount(profile.profileId) : 0;
    Object.keys(lib.titles).forEach(function (k) { has[Meta.kindOf(lib.titles[k])] = 1; });
    var menu = [['home', T.home, 1], ['shows', T.shows, has.show], ['anime', T.anime, has.anime], ['movies', T.movies, has.movie], ['foryou', T.forYou, 1], ['discover', T.discoverTab, 1], ['mylist', T.myList, 1]].filter(function (k) { return k[2]; });
    return '<div class="topbar"><div class="tb-left"><div class="tb-brand">' + LOGO + T.appName + '</div><div class="tb-menu">' +
      menu.map(function (k) { return '<span class="tb-item' + (k[0] === active ? ' on' : '') + '" data-f data-edge' + (k[0] === active && active !== 'home' ? ' data-first' : '') + ' data-id="m-' + k[0] + '" data-menu="' + k[0] + '">' + esc(k[1]) + (k[0] === 'mylist' && n ? '<span class="tb-count">' + n + '</span>' : '') + '</span>'; }).join('') +
      '</div></div><div class="tb-right">' + (active === 'home' ? busyHtml() : '') +
      // "Caută" (2026-12-13, variant B): only the magnifier, next to the profile (with the word next to it, the profile's
      // name had no room left when it had the focus)
      '<span class="tb-btn' + (active === 'search' ? ' on' : '') + '" data-f data-edge data-id="b-search" id="b-search" title="' + esc(T.srTitle) + '">' + Icon.x('search') + '</span>' +
      (active === 'home' ? '<span class="tb-btn" data-f data-edge data-id="b-scan" id="b-scan">' + Icon.x('refresh') + '<span class="lbl">' + T.rescanShort + '</span></span>' : '') +
      bellHtml() + '<span class="tb-prof" data-f data-edge data-id="b-prof" id="b-prof"><span class="tb-av" style="' + avBg(profile.avatar, profile.color) + '">' + HH.avatars.svg(profile.avatar, '', true) + '</span><span class="tb-name">' + esc(profile.name) + '</span></span>' +
      '</div></div>';
  }
  /** The menu on "Pentru tine", "Descoperă" and "Lista mea": Acasă/Seriale/Anime/Filme go back to the home (to that row). */
  function bindTopbar(current) {
    bind('[data-menu]', function (el) {
      var k = el.getAttribute('data-menu'); if (k === current) return;
      if (k === 'foryou' || k === 'discover' || k === 'mylist') { go(k, {}, true); return; }
      while (stack.length > 1 && stack[stack.length - 1].name !== 'home') stack.pop();
      if (stack[stack.length - 1].name !== 'home') return;
      Nav.forget('home'); render(true);
      var to = k === 'home' ? screenEl.querySelector('[data-menu="home"]') : screenEl.querySelector('[data-grow="' + k + '"] [data-f]');
      if (to) Nav.focus(to);
    });
    var b = document.getElementById('b-prof'); if (b) b.onclick = function () { stack = []; go('profiles'); };
    var sb = document.getElementById('b-search'); if (sb) sb.onclick = function () { if (current !== 'search') openSearch(); };
    bindBell();
  }
  /** The search page; from another top page it takes that page's place, so Back goes where that page would have. */
  function openSearch() {
    var top = stack[stack.length - 1];
    go('search', {}, !!top && /^(foryou|discover|mylist)$/.test(top.name));
  }
  function updateListCount() {
    var item = screenEl.querySelector('[data-menu="mylist"]'); if (!item || !profile) return;
    var n = Recs.listCount(profile.profileId), old = item.querySelector('.tb-count');
    if (old) item.removeChild(old);
    if (n) item.insertAdjacentHTML('beforeend', '<span class="tb-count">' + n + '</span>');
  }

  SCREENS.home = function () {
    var lib = Data.lib();
    // one collator for every comparison: localeCompare(…, 'ro') builds a new one each time, which made sorting a big library slow on the TV
    function titlesOf(kind) { return Object.keys(lib.titles).map(function (k) { return lib.titles[k]; }).filter(function (t) { return Meta.kindOf(t) === kind; }).sort(function (a, b) { return COLL.compare(a.title, b.title); }); }
    function newest(t) { if (t._newest !== undefined) return t._newest; var n = 0; t.entries.forEach(function (e) { var v = typeof e.mtime === 'number' ? e.mtime : Date.parse(e.mtime || '') || 0; if (v > n) n = v; }); return (t._newest = n); }
    function row(id, name, items, render, idOf) {
      if (!items.length) return '';
      return '<div class="row-block" data-vis="170"><div class="rowname">' + esc(name) + '</div><div class="row"><div class="row-track" data-grow="' + id + '">' + growList(id, 'home', items, idOf, render, 24) + '</div>' +
        (items.length > 5 ? '<span class="row-arrow l" data-dir="-1">' + Icon.x('back') + '</span><span class="row-arrow r" data-dir="1">' + Icon.x('back') + '</span>' : '') + '</div></div>';
    }
    function posters(id, list) { return row(id, ({ recent: T.recentlyAdded, shows: T.shows, anime: T.anime, movies: T.movies })[id], list, function (t) { return posterCard(t, id); }, function (t) { return id + ':' + t.key; }); }
    function draw() {
      lib = Data.lib();
      var cw = continueRow(lib, progress, 20);   // one card per series: the episode played last, or the next one after a finished one
      var all = Object.keys(lib.titles).map(function (k) { return lib.titles[k]; });
      var shows = titlesOf('show'), anime = titlesOf('anime'), movies = titlesOf('movie');
      var recent = all.slice().sort(function (a, b) { return newest(b) - newest(a); }).slice(0, 20);
      var featured = cw.length ? lib.titles[lib.byItem[cw[0].itemId].titleKey] : null;
      if (!featured) { var sorted = all.slice().sort(function (a, b) { return a.key < b.key ? -1 : 1; }); featured = sorted.filter(function (t) { var m = Meta.get(t.key); return m && m.backdrop; })[0] || sorted.filter(function (t) { var m = Meta.get(t.key); return m && m.poster; })[0] || sorted[0]; }
      var html = '<div class="home"><div class="scroll" id="home-scroll">' + (featured ? hero(featured, cw) : '<div style="height:240px"></div><p style="margin:0 96px">' + T.emptyLibrary + '</p>');
      html += row('cw', T.continueWatching, cw, continueCard, function (r) { return 'cw:' + r.itemId; });
      if (all.length > 6) html += posters('recent', recent);
      html += posters('shows', shows) + posters('anime', anime) + posters('movies', movies);
      html += '<div style="height:120px"></div></div>';   // where the pictures and texts come from: Setări › Despre
      // data-edge: the arrows reach the menu only from the top of the page (or with Back), never by skipping rows
      html += topbarHtml('home') + '</div>';
      screenEl.innerHTML = html;
      var sc = document.getElementById('home-scroll'), homeEl = screenEl.firstChild;
      sc.onglide = function (y) { homeEl.classList.toggle('scrolled', y > 140); };   // solid header once the picture is gone
      Array.prototype.forEach.call(screenEl.querySelectorAll('.row-arrow'), function (a) {   // pointer: page a row left or right
        a.onclick = function () {
          var tr = a.parentNode.querySelector('.row-track'), dir = +a.dataset.dir;
          if (dir > 0 && tr.scrollWidth - Nav.offset(tr, 'x') < 3 * tr.clientWidth) grow(tr.getAttribute('data-grow'), 24);
          Nav.scrollBy(tr, 'x', dir * Math.round(tr.clientWidth * 0.75));
        };
      });
      // one handler for the whole page, so cards added later work too
      homeEl.onclick = function (ev) {
        var el = ev.target.closest && ev.target.closest('[data-title], [data-item], [data-play]'); if (!el) return;
        if (el.hasAttribute('data-title')) { go('detail', { key: el.dataset.title }); return; }
        var e = lib.byItem[el.dataset.item || el.dataset.play]; if (!e) return;
        Nav.remember('home');   // leaving the episode comes back to the same card
        Player.open(e, profile, { mode: 'resume', title: titleFor(e) });
      };
      document.getElementById('b-prof').onclick = function () { stack = []; go('profiles'); };
      document.getElementById('b-search').onclick = function () { openSearch(); };
      bindBell();
      bind('[data-menu]', function (el) {   // a menu item takes the focus to its row (Acasă: to the top); Pentru tine and Lista mea are pages of their own
        var k = el.getAttribute('data-menu');
        if (k === 'foryou' || k === 'discover' || k === 'mylist') { go(k); return; }
        var to = k === 'home' ? (document.getElementById('h-play') || screenEl.querySelector('.row-track [data-f]')) : screenEl.querySelector('[data-grow="' + k + '"] [data-f]');
        if (to) Nav.focus(to);
      });
      var got = Recs.arrived(profile.profileId);   // titles of "Lista mea" that were put on the stick
      if (got.length) toast(T.arrivedOnStick.replace('{name}', got.join(', ')), 6000);
      document.getElementById('b-scan').onclick = function () { if (scanning) return toast(T.scanning); runScan(false, redraw); };
      if (scanning && !autoScan) document.querySelector('#b-scan .lbl').textContent = T.scanning;
      if (autoScanDue()) setTimeout(function () { if (autoScanDue() && !Player.isOpen() && stack[stack.length - 1].name === 'home') runScan(true, redraw); }, 1500);
    }
    function hero(t, cw) {
      var m = Meta.get(t.key), r = cw.filter(function (x) { return lib.byItem[x.itemId].titleKey === t.key; })[0];
      var resumeE = r ? lib.byItem[r.itemId] : null, playE = resumeE || t.entries[0];
      var label = resumeE ? (r.upNext && r.positionMs < 5000 ? T.next : T.resume) + (t.kind !== 'movie' ? ' · ' + HH.library.episodeLabel(resumeE) : '') : T.play + (t.kind !== 'movie' ? ' · ' + HH.library.episodeLabel(playE) : '');
      var h = hue(t.key), art;
      if (m && m.backdrop) art = '<div class="bd">' + Meta.img(m.backdrop) + '</div><div class="fade"></div>';
      else art = '<div class="bd" style="background:linear-gradient(105deg,hsl(' + h + ',30%,9%) 0%,hsl(' + h + ',34%,17%) 55%,hsl(' + ((h + 30) % 360) + ',40%,26%) 100%)">' +
        (m && m.poster ? '<div class="hero-poster">' + Meta.img(m.poster) + '</div>' : '') + '</div>';
      return '<div class="hero home-hero' + (m && m.backdrop ? '' : ' flat') + (t.title.length > 20 ? ' long' : '') + '">' + art + '<div class="info">' +
        '<h1>' + esc(t.title) + '</h1><div class="metaline">' + metaLine(t, m, 2) + '</div>' + (m && m.overview ? '<div class="blurb">' + esc(m.overview) + '</div>' : '') +
        '<div class="actions"><span class="btn play" data-f data-top data-id="h-play" id="h-play" data-play="' + esc(playE.itemId) + '">' + Icon.x('play') + ' ' + esc(label) + '</span>' +
        '<span class="btn sec" data-f data-top data-id="h-info" data-title="' + esc(t.key) + '">' + Icon.x('info') + ' ' + T.details + '</span></div>' +
        (r && r.durationMs ? '<div class="hero-bar"><i style="width:' + Math.round(100 * r.positionMs / r.durationMs) + '%"></i></div>' : '') + '</div></div>';
    }
    function continueCard(r) {
      var e = lib.byItem[r.itemId], t = lib.titles[e.titleKey], m = Meta.get(e.titleKey), ep = Meta.episode(e);
      var img = (ep && ep.still) || (m && (m.backdrop || m.poster));
      var pct = r.durationMs ? Math.round(100 * r.positionMs / r.durationMs) : 0;
      var sub = (e.kind !== 'movie' ? HH.library.episodeLabel(e) + ' · ' : '') + (r.upNext && r.positionMs < 5000 ? T.next : r.durationMs ? remaining(r) : Player.fmt(r.positionMs / 1000));
      return '<div class="card wide cw" data-f data-id="cw:' + esc(e.itemId) + '" data-item="' + esc(e.itemId) + '"><div class="art-box">' + ph(t.title, t.key) + (img ? Meta.img(img) : '') +
        '<div class="playmark">' + Icon.x('play') + '</div>' + bar(pct) + (e.kind !== 'movie' ? newBadge(e.titleKey) : '') + '</div><div class="cap">' + esc(t.title) + '</div><div class="cwsub">' + esc(sub) + '</div></div>';
    }
    function redraw() {
      if (bellUp()) { bellLater = redraw; return; }   // not under the bell's window: after it closes
      var top = stack[stack.length - 1]; if (top.name === 'home' && !Player.isOpen()) { Nav.remember('home'); draw(); Nav.restore('home'); }
    }
    homeRedraw = redraw;
    draw();
    // "Episoade noi": the window of a profile just chosen (after the page has come in), then fresh air dates (a while later)
    setTimeout(maybeAutoBell, 700);
    setTimeout(function () { if (stack[stack.length - 1].name === 'home' && !Player.isOpen()) NewEps.refresh(); }, 4000);
    Meta.ensure(lib).then(function () { return Skips.prefetch(lib); });
    var pid = profile.profileId;
    Data.progressFor(pid).then(function (p) {   // drawn again only when something changed
      if (!profile || profile.profileId !== pid) return;
      Recs.remember(pid, p, afterPlay ? 2000 : undefined);   // what was watched, with the titles' names, for "Pentru tine" (soon after a video, else a while later; never during one)
      afterPlay = false;
      if (sameProgress(progress, p)) return;
      progress = p; NewEps.invalidate();
      // a title opened before the stick answered shows the fresh spot too (it kept the one saved on the TV before)
      if (stack[stack.length - 1].name === 'detail' && !Player.isOpen()) { Nav.remember('detail'); render(true); } else redraw();
    });
  };

  /** "Continuă vizionarea": one card per series; after a finished episode, the next one on the stick (r.upNext). */
  function continueRow(lib, prog, limit) {
    return HH.progress.continueWatching(prog, limit, function (id) { var e = lib.byItem[id]; return e ? e.titleKey : null; },
      function (id) { var n = HH.library.nextEpisode(lib, id); return n ? n.itemId : null; });
  }
  SCREENS.detail = function (params) {
    var lib = Data.lib(), t = lib.titles[params.key]; if (!t) return back();
    var m = Meta.get(t.key), seasons = HH.library.seasons(t), sel = params.season !== undefined ? params.season : null;
    function lastFor() { var best = null; t.entries.forEach(function (e) { var r = progress[e.itemId]; if (r && (!best || HH.progress.byPlayed(r, best.r) < 0)) best = { e: e, r: r }; }); return best; }
    var last = lastFor(), resumeEntry = null, nextEntry = null;
    if (last && !last.r.watched && last.r.positionMs > 5000) resumeEntry = last.e;
    if (t.kind !== 'movie') { if (last && last.r.watched) nextEntry = HH.library.nextEpisode(lib, last.e.itemId); if (!last) nextEntry = t.entries[0]; }
    if (sel === null) sel = resumeEntry && t.kind !== 'movie' ? (resumeEntry.parsed.season || (resumeEntry.parsed.absolute ? 1 : 0)) : seasons[0].season;
    var main = t.kind === 'movie' ? t.entries[0] : null, img = m && (m.backdrop || m.poster);
    var html = '<div class="detail"><div class="scroll" id="detail-scroll"><div class="detail-bd">' + (img ? Meta.img(img) : '<div class="ph" style="background:linear-gradient(120deg,hsl(' + hue(t.key) + ',40%,22%),#000)"></div>') + '<div class="detail-fade"></div></div>' +
      '<div class="detail-head" style="position:relative"><h1>' + esc(t.title) + '</h1><div class="metaline">' + metaLine(t, m) + '</div>' +
      '<div class="blurb">' + esc(m && m.overview ? m.overview : (main ? main.fileName : '')) + '</div><div class="actions">';
    if (resumeEntry) html += '<span class="btn play" data-f data-top data-id="d-resume" id="d-resume">' + Icon.x('play') + ' ' + T.resume + ' · ' + (t.kind !== 'movie' ? HH.library.episodeLabel(resumeEntry) + ' · ' : '') + Player.fmt(progress[resumeEntry.itemId].positionMs / 1000) + '</span>';
    if (nextEntry && !resumeEntry) html += '<span class="btn play" data-f data-top data-id="d-next" id="d-next">' + Icon.x('play') + ' ' + (last ? T.next + ' · ' : T.play + ' · ') + HH.library.episodeLabel(nextEntry) + '</span>';
    if (main) html += '<span class="btn ' + (resumeEntry ? 'sec' : 'play') + '" data-f data-top data-id="d-start" id="d-start">' + (resumeEntry ? Icon.x('restart') + ' ' : Icon.x('play') + ' ') + T.fromStart + '</span>' +
      trailerBtn('d-trailer', trailerOf[t.key]) + '<span class="btn sec" data-f data-top data-id="d-watched" id="d-watched">' + Icon.x('check') + ' ' + (progress[main.itemId] && progress[main.itemId].watched ? T.markUnwatched : T.markWatched) + '</span>';
    if (resumeEntry && !main) html += '<span class="btn sec" data-f data-top data-id="d-restart" id="d-restart">' + Icon.x('restart') + ' ' + T.fromStart + '</span>';
    if (!main) html += trailerBtn('d-trailer', trailerOf[t.key]);   // known from an earlier visit: drawn at once (a film: next to "De la început")
    var inRow = continueRow(lib, progress, 50).filter(function (r) { var x = lib.byItem[r.itemId]; return x && x.titleKey === t.key; })[0];
    html += '<div class="more-acts">';
    if (inRow) html += '<span class="btn ghost" data-f data-top data-id="d-hide" id="d-hide">' + Icon.x('hide') + ' ' + T.hideFromRow + '</span>';
    html += '<span class="btn ghost" data-f data-top data-id="d-correct" id="d-correct">' + Icon.x('edit') + ' ' + T.correct + '</span></div></div></div>';
    if (t.kind !== 'movie') {
      if (seasons.length > 1) html += '<div class="seasons">' + seasons.map(function (s) { return '<span class="btn' + (s.season === sel ? ' primary' : '') + '" data-f data-id="s-' + s.season + '" data-season="' + s.season + '">' + (s.season ? T.season + ' ' + s.season : 'Extra') + '</span>'; }).join('') + '</div>';
      var cur = seasons.filter(function (s) { return s.season === sel; })[0] || seasons[0];
      html += '<div class="episodes" data-grow="eps">' + growList('eps', 'detail', cur.entries, function (e) { return 'e-' + e.itemId; }, function (e) {
        var r = progress[e.itemId], em = Meta.episode(e), label = HH.library.episodeLabel(e);
        var st = r && !r.watched ? Player.fmt(r.positionMs / 1000) : '', pct = r && !r.watched && r.durationMs ? Math.round(100 * r.positionMs / r.durationMs) : 0;
        return '<div class="ep-line"><div class="ep" data-f data-vis="60" data-visb="220" data-id="e-' + e.itemId + '" data-ep="' + e.itemId + '"><div class="still">' + ph(label, t.key) + (em && em.still ? Meta.img(em.still) : '') + (pct ? bar(pct) : '') + '</div>' +
          '<div class="body"><div class="t"><span class="n">' + esc(label) + '</span>' + esc(episodeName(e)) + '</div>' + (em && em.overview ? '<div class="d">' + esc(em.overview) + '</div>' : '') + '</div>' +
          '<div class="s' + (r && r.watched ? ' ok' : '') + '">' + st + (e.dlna ? '' : ' ⚠') + '</div></div>' +
          '<span class="ep-mark' + (r && r.watched ? ' on' : '') + '" data-f data-vis="60" data-visb="220" data-id="k-' + e.itemId + '" data-mark="' + e.itemId + '" data-tip="' + (r && r.watched ? T.markUnwatched : T.markWatched) + '">' + Icon.x('check') + '</span></div>';
      }, 30) + '</div>';
    } else if (t.entries.length > 1) {
      html += '<div class="rowname">' + T.versions + '</div><div class="episodes">' + t.entries.map(function (e) { return '<div class="ep" data-f data-id="e-' + e.itemId + '" data-ep="' + e.itemId + '"><div class="body"><div class="t">' + esc(e.fileName) + '</div></div></div>'; }).join('') + '</div>';
    }
    html += '<div class="attrib">' + esc(Meta.attribution(t.key)) + '</div><div style="height:80px"></div></div></div>';
    screenEl.innerHTML = html;
    var dsc = document.getElementById('detail-scroll');
    dsc.onglide = function (y) { if (y + 2 * dsc.clientHeight > dsc.scrollHeight) grow('eps', 30); };   // the wheel reaches the end of the drawn episodes
    function play(e, mode) { Nav.remember('detail'); Player.open(e, profile, { mode: mode, title: titleFor(e) }); }
    var b;
    if ((b = document.getElementById('d-resume'))) b.onclick = function () { play(resumeEntry, 'resume'); };
    if ((b = document.getElementById('d-next'))) b.onclick = function () { play(nextEntry, 'resume'); };
    if ((b = document.getElementById('d-start'))) b.onclick = function () { play(main, 'start'); };
    if ((b = document.getElementById('d-restart'))) b.onclick = function () { play(resumeEntry, 'start'); };
    function mark(e, event, btn) {
      var r = progress[e.itemId], s = new HH.progress.ProgressSession({ store: Data.store }, profile.profileId, e.itemId, e.durationMs || (r && r.durationMs) || 0);
      if (btn.busy) return; btn.busy = true;
      s.start().then(function () { return s.save(event, r ? r.positionMs : 0); }).then(function () { return Data.progressFor(profile.profileId); })
        .then(function (p) { progress = p; if (stack[stack.length - 1].name === 'detail' && !Player.isOpen()) { Nav.remember('detail'); render(true); } }, function (err) { btn.busy = false; toast(T.offline + ': ' + err.message); });
    }
    if ((b = document.getElementById('d-watched'))) b.onclick = function () { var r = progress[main.itemId]; mark(main, r && r.watched ? 'markUnwatched' : 'markWatched', this); };
    document.getElementById('d-correct').onclick = function () { go('correct', { itemId: (main || resumeEntry || t.entries[0]).itemId }); };
    bind('[data-season]', function (el) { stack[stack.length - 1].params.season = +el.dataset.season; Nav.remember('detail'); render(true); });
    var eps = screenEl.querySelector('.episodes');
    if (eps) eps.onclick = function (ev) {
      var mk = ev.target.closest && ev.target.closest('[data-mark]');
      if (mk) { var me = lib.byItem[mk.dataset.mark], mr = progress[mk.dataset.mark]; if (me) mark(me, mr && mr.watched ? 'markUnwatched' : 'markWatched', mk); return; }
      var el = ev.target.closest && ev.target.closest('[data-ep]'), e = el && lib.byItem[el.dataset.ep]; if (e) play(e, 'resume');
    };
    if ((b = document.getElementById('d-hide'))) b.onclick = function () { mark(lib.byItem[inRow.itemId], 'hide', this); };
    var here = stack[stack.length - 1];
    function bindTrailer() { var tb = document.getElementById('d-trailer'); if (tb) tb.onclick = function () { openTrailer(trailerOf[t.key]); }; }
    bindTrailer();
    function onPage() { return stack[stack.length - 1] === here && !Player.isOpen(); }
    // asked only when the page stays open a moment (not on the way to Play), never while a video plays
    if (trailerOf[t.key] === undefined) setTimeout(function () {
      if (!onPage()) return;
      Recs.stickTrailer(t, m, onPage).then(function (k) {   // stops between its requests once Play is pressed or the page is left
        if (!k) return;   // none (kept by Recs), or not now (asked again next time)
        trailerOf[t.key] = k;
        if (!onPage() || document.getElementById('d-trailer')) return;
        var acts = screenEl.querySelector('.detail-head .actions'); if (!acts) return;
        var before = document.getElementById('d-watched') || acts.querySelector('.more-acts'), btn = trailerBtn('d-trailer', k);
        if (before) before.insertAdjacentHTML('beforebegin', btn); else acts.insertAdjacentHTML('beforeend', btn);
        bindTrailer();
      });
    }, 1200);
  };

  // ---------- "Pentru tine", "Lista mea" and a suggestion's page ----------
  /* Suggestions are titles that are not on the stick (see recs.js). The big picture at the top follows the card in
   * focus and says why it is suggested; "Adaugă în listă" keeps it in "Lista mea" for downloading later. */
  var heroFollow = null;   // the page's handler when a suggestion card gets the focus
  var stripFollow = null;  // "Descoperă": shows the thin strip when the focus is on the second row or lower
  var chipFollow = null;   // "Descoperă": a category in focus is opened after a moment
  var discNow = null;      // "Descoperă" as drawn last: an answer for a page drawn before it is dropped
  // "Descoperă" as a grid (2026-11-29, variant B): the list chosen in the tabs under the cover, filled downwards 7 a line;
  // until the app is closed: the tab per category, and per list the order shown and how many (new pages add at the end)
  var discTab = {}, discShown = {}, GRID_COLS = 7, GRID_STEP = 21;
  var discPanel = null;    // "Descoperă": closes the list of genres when it is open (Back), else null
  var cineDay = null;      // a film's showtimes: shows the day whose button got the focus
  var statsTab = null;     // "Statisticile tale": shows the tab whose button got the focus
  Nav.on('focus', function (el) {
    if (stripFollow) stripFollow(el);
    if (heroFollow && el.dataset.rec) heroFollow(el.dataset.rec); else if (chipFollow && el.dataset.chip) chipFollow(el.dataset.chip);
    else if (statsTab && el.dataset.stab) statsTab(el.dataset.stab);
    else if (cineDay && el.dataset.cday) cineDay(el.dataset.cday);
  });
  /** A TMDB/AniList picture (never on the stick). One already shown is drawn at once: no fade again when the page is redrawn. */
  function recImg(url, cls) {
    if (!url) return '';
    if (Meta.isLoaded(url)) return '<img class="' + (cls || 'art') + ' in" src="' + esc(url) + '" alt="" onerror="this.style.display=\'none\'">';
    return '<img class="' + (cls || 'art') + '" src="' + esc(url) + '" data-art="' + esc(url) + '" loading="lazy" alt="" onload="Meta.shown(this)" onerror="this.style.display=\'none\'">';
  }
  /** The page stays as it is when only its big picture changes (the opening animation is not played again). */
  function settled() { var el = screenEl.firstElementChild; if (el) el.classList.remove('screen-in', 'screen-back'); }
  /* A big picture (or the strip of "Descoperă") is changed in place: each part whose markup is the same as last time is
   * kept, so the TV does not decode and draw again the picture or the panel's large shadow, nor the title when only the
   * line under it changes (when a part comes or goes, like the text that arrives with the details, the parts of that
   * level are all put in again). depth: how many levels down the parts are compared (1: the panel's parts and the parts
   * of those). A part with data-k is the same while its key is (a picture: its address, whether it had loaded when the
   * markup was made or not). markKids notes a freshly drawn one. Made for this markup only: the parts are elements (no
   * loose text between them), only the class of the panel itself is copied, and no attribute value holds a ">". */
  function markKids(el, depth) {
    if (!el) return;
    el.hhKids = Array.prototype.map.call(el.children, function (k) { if (depth > 0) markKids(k, depth - 1); return k.outerHTML; });
  }
  function openTag(h) { return h.slice(0, h.indexOf('>') + 1); }
  function patchKids(el, nu, depth) {
    var olds = Array.prototype.slice.call(el.children), news = Array.prototype.slice.call(nu.children), prev = el.hhKids, i;
    var marks = news.map(function (k) { return k.outerHTML; });
    if (!prev || prev.length !== news.length || olds.length !== news.length) {
      while (el.firstChild) el.removeChild(el.firstChild);
      news.forEach(function (k) { el.appendChild(k); if (depth > 0) markKids(k, depth - 1); });
    } else for (i = 0; i < news.length; i++) {
      var k = news[i].getAttribute('data-k');
      if (marks[i] === prev[i] || (k && k === olds[i].getAttribute('data-k'))) continue;
      // same opening tag and no state on it (a focus): its own parts are compared; otherwise it is put in whole
      if (depth > 0 && openTag(marks[i]) === openTag(prev[i]) && olds[i].className === news[i].className) patchKids(olds[i], news[i], depth - 1);
      else { el.replaceChild(news[i], olds[i]); if (depth > 0) markKids(news[i], depth - 1); }
    }
    el.hhKids = marks;
  }
  function patchInto(el, html, depth) {
    var tmp = document.createElement('div'); tmp.innerHTML = html;
    var nu = tmp.firstElementChild; if (!nu || !el) return;
    if (el.className !== nu.className) el.className = nu.className;
    patchKids(el, nu, depth);
  }
  /** Where the focus is among a big picture's buttons (-1: elsewhere), noted before it is changed. */
  function focusAt(box) { var cur = Nav.current(); return cur && box.contains(cur) ? Array.prototype.indexOf.call(box.querySelectorAll('[data-f]'), cur) : -1; }
  /** After a big picture was changed: the focus goes back to its button when that button was drawn again, else to the
   *  button in the same place (a title on the stick has "Deschide" where another has "Adaugă în listă"). */
  function refocus(had, hadId, box, at) {
    if (!had || document.body.contains(had)) return;
    var again = hadId && document.getElementById(hadId);
    if (!again && box && at >= 0) { var all = box.querySelectorAll('[data-f]'); again = all[Math.min(at, all.length - 1)]; }
    if (again) Nav.focus(again, { noScroll: true, silent: true });
  }
  /** Where a title of "Lista mea" was added from, in the TV's language (older records kept the text itself). */
  function fromText(f) {
    if (!f) return '';
    if (typeof f === 'string') return f;
    return f.t === 'because' ? T.becauseYouWatched.replace('{name}', f.name) : f.t === 'like' ? T.likeTitle.replace('{name}', f.name) : f.t === 'disc' ? T.fromDiscover.replace('{name}', f.name) : f.t === 'search' ? T.fromSearch.replace('{name}', f.name) : '';
  }
  /** A title's text: the one from its details (in the TV's language); a TMDB list's own text is English, so it waits. */
  function blurbOf(c, d) { return d ? d.overview || c.overview || '' : LANG === 'en' || c.src === 'anilist' || c.src === 'cinema' ? c.overview || '' : ''; }
  function becauseOf(c, parent) { return c.because && c.because[0] ? { t: 'because', name: c.because[0] } : parent ? { t: 'like', name: parent } : null; }
  function genreText(keys, n) { return (keys || []).map(function (k) { return HH.recs.genreLabel(k, LANG); }).filter(Boolean).slice(0, n || 2); }
  function kindName(k) { return ({ movie: T.movies, show: T.shows, anime: T.anime })[k] || T.movies; }
  function recCard(c, row, pid) {
    var why = genreText(c.shared && c.shared.length ? c.shared : c.genres, 2).join(' • ') || (c.year || '');
    return '<div class="card rec" data-f data-onfocus="1" data-id="' + esc(row + ':' + c.id) + '" data-rec="' + esc(c.id) + '"><div class="art-box">' + ph(c.name, c.id) + recImg(c.poster) +
      (c.pct ? '<span class="pct">' + c.pct + '%</span>' : '') + (Recs.inList(pid, c.id) ? '<span class="inlist">' + Icon.x('check') + ' ' + T.inList + '</span>' : '') +
      '</div><div class="cap">' + esc(c.name) + '</div><div class="cap2">' + esc(why) + '</div></div>';
  }
  function runtimeText(m) { if (!m) return ''; var h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + 'm' : m + ' ' + T.minutesShort; }
  /** "92% pe gustul tău • 2021 • ★ 8,0 TMDB • SF • Aventură • 2h 35m" */
  function recMeta(c, d, noPct, nGenres) {
    var bits = [], x = d || c, years = x.year ? String(x.year) : '';
    if (x.year && x.type !== 'movie' && (x.running || (x.endYear && x.endYear > x.year))) years = x.year + '–' + (x.running ? (LANG === 'en' ? 'present' : 'prezent') : x.endYear);
    if (c.pct && !noPct) bits.push('<span class="match">' + T.matchPct.replace('{n}', c.pct) + '</span>');
    if (years) bits.push(esc(years));
    if (c.imdb) bits.push('<span class="imdb">' + Icon.x('star') + ' ' + Cine.ratingText(c) + ' <small>IMDb</small></span>');   // a film in cinemas now
    else if (c.cine && c.cine.soon) { /* not out yet: no rating */ }
    else if (typeof x.vote === 'number' && x.vote > 0) bits.push('<span class="imdb">' + Icon.x('star') + ' ' + (LANG === 'en' ? x.vote.toFixed(1) : x.vote.toFixed(1).replace('.', ',')) + ' <small>' + (c.src === 'anilist' ? 'AniList' : 'TMDB') + '</small></span>');
    ((d && d.genreNames && d.genreNames.length ? d.genreNames : genreText((d && d.genres) || c.genres, 3))).slice(0, nGenres || 3).forEach(function (g) { bits.push(esc(g)); });
    if (x.type === 'movie' && ((d && d.runtime) || c.runtime)) bits.push(runtimeText((d && d.runtime) || c.runtime));
    if (d && x.type !== 'movie' && d.seasonCount) bits.push(d.seasonCount === 1 ? T.seasonOne : T.seasonsN.replace('{n}', d.seasonCount));
    if (d && x.type === 'anime' && d.episodes) bits.push(d.episodes + T.episodesN);
    if (d && x.type !== 'movie' && (d.ended || d.running)) bits.push(d.ended ? T.endedL : T.runningL);
    return bits.join('<span class="dot">•</span>');
  }
  function whyChips(c) {
    var out = [];
    if (c.because && c.because[0]) out.push('<span class="chip main">' + esc(T.becauseYouWatched.replace('{name}', c.because[0])) + '</span>');
    if (c.because && c.because[1]) out.push('<span class="chip">' + esc(T.alsoWatched.replace('{name}', c.because[1])) + '</span>');
    var g = genreText(c.shared, 2); if (g.length) out.push('<span class="chip">' + esc(T.likeYourTaste.replace('{genres}', g.join(', '))) + '</span>');
    return out.length ? '<div class="chips">' + out.join('') + '</div>' : '';
  }
  function heroArt(c) {
    var h = hue(c.id);
    return c.backdrop ? '<div class="bd" data-k="' + esc(c.backdrop) + '">' + recImg(c.backdrop) + '</div><div class="fade"></div>'
      : '<div class="bd" data-k="' + esc('flat ' + c.id + ' ' + (c.poster || '')) + '" style="background:linear-gradient(105deg,hsl(' + h + ',30%,9%) 0%,hsl(' + h + ',34%,17%) 55%,hsl(' + ((h + 30) % 360) + ',40%,26%) 100%)">' + (c.poster ? '<div class="hero-poster">' + recImg(c.poster) + '</div>' : '') + '</div>';
  }
  /** "Unde îl vezi" (with a subscription / to buy or rent, in Romania) and the series' next or latest episode. */
  function whereBox(d) {
    if (!d) return '';
    var parts = [], w = d.where, now = Date.now();
    function spans(list) {
      return list.map(function (x) {
        var p = x.key && HH.discover.provider(x.key), there = x.region && T['dcIn_' + x.region] ? ' (' + T['dcIn_' + x.region] + ')' : '';
        return '<span><i style="background:' + (p ? p.color : '#9aa3b5') + '"></i>' + esc(x.name + there) + '</span>';
      }).join('');
    }
    if (w && w.sub.length) parts.push('<div class="w"><b>' + T.whereSub + '</b>' + spans(w.sub) + '</div>');
    if (w && w.free && w.free.length) parts.push('<div class="w"><b>' + T.whereFree + '</b>' + spans(w.free) + '</div>');
    if (w && w.buy.length) parts.push('<div class="w"><b>' + T.whereBuy + '</b>' + spans(w.buy) + '</div>');
    if (!w && d.whereAsked) parts.push('<div class="w">' + esc(T.whereNone) + '</div>');
    var last = d.lastEp, lastAt = last ? Date.parse(last.date) : NaN;
    if (d.nextEp && d.nextEp.s && d.nextEp.e) parts.push('<div class="w"><b>' + T.nextEpisode + '</b>' + esc(T.nextEpisodeText.replace('{s}', d.nextEp.s).replace('{e}', d.nextEp.e).replace('{date}', HH.discover.dayMonth(d.nextEp.date, LANG, true))) + '</div>');
    else if (last && last.s && lastAt <= now && now - lastAt < 45 * 864e5) parts.push('<div class="w"><b>' + T.season + ' ' + last.s + '</b>' + esc(T.lastEpisodeText.replace('{date}', HH.discover.dayMonth(last.date, LANG, true))) + '</div>');
    return parts.length ? '<div class="where">' + parts.join('') + '</div>' : '';
  }
  /** Dots in the cinemas' colours (Electroputere, Mercur, Cineplexx). */
  function cineDots(colors) { return colors.map(function (x) { return '<i style="background:' + x + '"></i>'; }).join(''); }
  /** A film in "Cinema Craiova": where and from when, on its page with the cast. */
  function cineBox(c) {
    var f = Cine.film(c.id); if (!f) return '';
    var s = Cine.srcParts(f);
    return '<div class="where"><div class="w"><b>' + esc(T.whereCinema) + '</b>' + f.cine.at.map(function (k) { var x = HH.cinema.cinema(k); return '<span><i style="background:' + x.color + '"></i>' + esc(x.name) + '</span>'; }).join('') +
      (s.soon ? '<span class="cfrom">' + esc(s.text) + '</span>' : '') + '</div></div>';
  }
  /** Picks the suggestion's page details when the focus has stayed on it a moment (one TMDB call, kept for the session). */
  function laterDetails(c, then) {
    clearTimeout(laterDetails.t);
    laterDetails.t = setTimeout(function () { if (Player.isOpen()) return; Recs.details(c).then(function (d) { then(d); }, function () {}); }, 650);
  }
  /** Waits until the remote has rested 2.5 s (a redraw under a moving focus feels like a jump). */
  function whenQuiet(fn) { var q = Date.now() - lastKey; if (q < 2500) setTimeout(function () { whenQuiet(fn); }, 2500 - q); else fn(); }

  // ---------- "Statisticile tale" (2026-12-05, mockup A, in "Pentru tine" only) ----------
  /* A row under the big suggestion: last month, all time, the no. 1 title, genre, time of day and binge. OK on a card
   * opens the whole panel on that tab. Numbers: core/src/stats.js; the watch log: js/stats.js. */
  var SD = HH.stats.duration;
  function countText(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function mix(b) { return b.films && b.films < b.n ? ' class="mix"' : ''; }   // "2 episoade + 1 film": smaller, on two lines
  function playedText(r) {
    var bits = [];
    if (r.episodes || !r.movies) bits.push(countText(r.episodes, T.statsEp1, T.statsEps));
    if (r.movies) bits.push(countText(r.movies, T.statsMovie1, T.statsMovies));
    return bits.join(' · ');
  }
  function statsArt(key, cls) { var m = Meta.get(key), u = m && (m.backdrop || m.poster); return u ? Meta.img(u, cls || 'art') : ''; }
  function statsRow(res) {
    if (!res || res.all.empty) return '';
    var L = res.last, A = res.all, mName = Stats.monthName(res.month), src = L.empty ? A : L, tab = L.empty ? 'all' : 'month';
    function tile(cls, inner, t, id) { return '<div class="card stl ' + cls + '" data-f data-act="stats" data-tab="' + t + '" data-id="st:' + id + '">' + inner + '</div>'; }
    var tiles = [
      tile('big', '<div class="k">' + esc(mName) + '</div><b>' + (L.empty ? '—' : esc(SD(L.totalMs))) + '</b><span>' + esc(L.empty ? T.statsNothingMonth.replace('{month}', mName.toLowerCase()) : playedText(L)) + '</span>', 'month', 'month'),
      tile('big', '<div class="k">' + T.statsAll + '</div><b>' + esc(SD(A.totalMs)) + '</b><span>' + esc(playedText(A)) + '</span>', 'all', 'all')
    ];
    var top = src.top[0];
    if (top) tiles.push(tile('img', '<div class="art-box">' + ph(top.name, top.key) + statsArt(top.key) + '</div><div class="ov"><div class="k">' + esc(L.empty ? T.statsNr1All : T.statsNr1.replace('{month}', mName.toLowerCase())) + '</div><b>' + esc(top.name) + '</b><span>' + esc(top.eps ? countText(top.eps, T.statsEp1, T.statsEps) : SD(top.ms)) + '</span></div>', tab, 'top'));
    if (src.genres.length) tiles.push(tile('', '<div class="k">' + T.statsGenre + '</div><b>' + esc(src.genres[0].name) + '</b><span>' + esc(T.statsOfTime.replace('{n}', src.genres[0].pct)) + '</span>', tab, 'genre'));
    if (src.bestHour >= 0) tiles.push(tile('', '<div class="k">' + T.statsHour + '</div><b>' + esc(HH.stats.hourRange(src.bestHour).replace(/:00/g, '')) + '</b><span>' + (src.weekday >= 0 ? esc(T.statsMostly.replace('{day}', T.statsDays[src.weekday])) : '') + '</span>', tab, 'hour'));
    if (src.binge && src.binge.n > 1) tiles.push(tile('', '<div class="k">' + T.statsBinge + '</div><b' + mix(src.binge) + '>' + esc(Stats.bingeText(src.binge, T)) + '</b><span>' + esc(Stats.dayText(src.binge.date)) + '</span>', tab, 'binge'));
    return '<div class="row-block stats-row" id="fy-stats"><div class="rowname">' + T.statsRow + ' <small>' + T.statsHint + '</small></div><div class="row"><div class="row-track">' + tiles.join('') + '</div></div></div>';
  }
  function statsPanel(res, tab) {
    var r = tab === 'all' ? res.all : res.last, mName = Stats.monthName(res.month), since = res.all.since, out = '';
    var sinceIn = since && HH.stats.monthOf(since) === res.month, monthStart = Date.parse(res.month + '-01T00:00:00');
    var note = tab === 'all' ? (since ? T.statsSinceAll.replace('{date}', Stats.dayText(HH.stats.monthOf(since) + '-' + ('0' + new Date(since).getDate()).slice(-2)) + ' ' + new Date(since).getFullYear()) : '')
      : sinceIn ? T.statsSince.replace('{date}', Stats.dayText(res.month + '-' + ('0' + new Date(since).getDate()).slice(-2))) : (since && since > monthStart ? '' : Stats.monthName(res.month, true));
    if (r.estimated) note = (note ? note + ' · ' : '') + T.statsEstimate;
    out += '<div class="st-note">' + esc(note) + '</div>';
    if (r.empty) return out + '<div class="rec-msg st-empty">' + esc(tab === 'all' ? T.statsNothing : T.statsNothingMonth.replace('{month}', mName.toLowerCase())) + '</div>';
    var top = r.top[0], max = top ? top.ms || 1 : 1;
    out += '<div class="st-grid">';
    out += '<div class="st-pnl st-nr1">' + (top ? '<div class="art-box">' + ph(top.name, top.key) + statsArt(top.key) + '</div><div class="ov"><div class="k">' + esc(tab === 'all' ? T.statsNr1All : T.statsNr1.replace('{month}', mName.toLowerCase())) + '</div><h2>' + esc(top.name) + '</h2><p>' + esc((top.eps ? countText(top.eps, T.statsEp1, T.statsEps) + ' · ' : '') + SD(top.ms)) + '</p></div>' : '') + '</div>';
    out += '<div class="st-nums">' +
      '<div class="st-pnl st-nm"><b>' + esc(SD(r.totalMs)) + '</b><span>' + T.statsWatched + '</span></div>' +
      '<div class="st-pnl st-nm"><b>' + r.episodes + '</b><span>' + (r.episodes === 1 ? T.statsEp1 : T.statsEps) + '</span></div>' +
      '<div class="st-pnl st-nm"><b>' + r.movies + '</b><span>' + (r.movies === 1 ? T.statsMovie1 : T.statsMovies) + '</span></div>' +
      '<div class="st-pnl st-nm"><b>' + r.seasons + '</b><span>' + (r.seasons === 1 ? T.statsSeason1 : T.statsSeasons) + '</span></div></div>';
    out += '<div class="st-pnl st-top"><div class="k">' + T.statsTop + '</div>' + r.top.map(function (t, i) {
      var m = Meta.get(t.key);
      return '<div class="t5"><span class="n">' + (i + 1) + '</span><div class="po">' + ph(t.name, t.key) + (m && m.poster ? Meta.img(m.poster) : '') + '</div><div class="tx"><b>' + esc(t.name) + '</b><small>' +
        esc((t.eps ? countText(t.eps, T.statsEp1, T.statsEps) + ' · ' : '') + SD(t.ms)) + '</small><div class="gb"><i style="width:' + Math.max(3, Math.round(100 * t.ms / max)) + '%"></i></div></div></div>';
    }).join('') + '</div>';
    var gmax = r.genres.length ? r.genres[0].pct || 1 : 1;
    out += '<div class="st-pnl st-gen"><div class="k">' + T.statsGenre + '</div>' + (r.genres.length ? r.genres.map(function (x) {
      return '<div class="gn"><span>' + esc(x.name) + '</span><b>' + x.pct + '%</b><div class="gb"><i style="width:' + Math.round(100 * x.pct / gmax) + '%"></i></div></div>';
    }).join('') : '<div class="st-none">' + T.statsNoGenre + '</div>') + '</div>';
    var hmax = Math.max.apply(null, r.hours) || 1, bars = '';
    r.hours.forEach(function (x, h) { bars += '<i style="height:' + Math.max(3, Math.round(140 * x / hmax)) + 'px"' + (h === r.bestHour || h === (r.bestHour + 1) % 24 ? ' class="hi"' : '') + '></i>'; });
    out += '<div class="st-pnl st-hour"><div class="k">' + T.statsHour + '</div><div class="big">' + esc(HH.stats.hourRange(r.bestHour)) + '</div><div class="h24">' + bars + '</div><div class="h24l"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div></div>';
    out += '<div class="st-pnl st-binge"><div class="k">' + T.statsBinge + '</div>' + (r.binge ? '<b' + mix(r.binge) + '>' + esc(Stats.bingeText(r.binge, T)) + '</b><span>' + esc(T.statsBingeDay.replace('{day}', Stats.dayText(r.binge.date))) + '<br>' + esc(SD(r.binge.ms)) + '</span>' : '<b>—</b>') +
      (r.weekday >= 0 ? '<div class="dz">' + T.statsWeekday + '<b>' + esc(T.statsDays[r.weekday]) + '</b></div>' : '') + '</div>';
    return out + '</div>';
  }
  SCREENS.stats = function (params) {
    if (!profile) return back();
    var pid = profile.profileId, here = stack[stack.length - 1], tab = params.tab === 'all' ? 'all' : 'month', res = null;
    function body() { var el = document.getElementById('st-body'); if (el && res) el.innerHTML = statsPanel(res, tab); }
    function draw() {
      var mName = res ? Stats.monthName(res.month) : '';
      screenEl.innerHTML = '<div class="stats-screen"><div class="st-hd"><div><div class="k">' + Icon.x('back') + ' ' + T.forYou + '</div><h1>' + esc(T.statsTitle.replace('{name}', profile.name)) + '</h1></div>' +
        '<div class="st-seg"><span data-f data-onfocus="1" data-stab="month" data-id="st-month"' + (tab === 'month' ? ' data-first class="on"' : '') + '>' + esc(mName) + '</span>' +
        '<span data-f data-onfocus="1" data-stab="all" data-id="st-all"' + (tab === 'all' ? ' data-first class="on"' : '') + '>' + T.statsAll + '</span></div></div><div id="st-body"></div></div>';
      body();
      bind('[data-stab]', function (el) { statsTab(el.dataset.stab); });
    }
    statsTab = function (t) {
      if (stack[stack.length - 1] !== here || t === tab) return;
      here.params.tab = tab = t;
      Array.prototype.forEach.call(screenEl.querySelectorAll('[data-stab]'), function (el) { el.classList.toggle('on', el.dataset.stab === t); });
      body();
    };
    res = Stats.forProfile(pid, progress, function (r) { res = r; if (stack[stack.length - 1] === here && !Player.isOpen()) { var b = document.getElementById('st-body'); if (b) b.innerHTML = statsPanel(res, tab); var m = screenEl.querySelector('[data-stab="month"]'); if (m) m.textContent = Stats.monthName(res.month); } });
    draw();
  };

  SCREENS.foryou = function () {
    if (!profile) return back();
    var pid = profile.profileId, here = stack[stack.length - 1], heroId = null, items = {}, rowsOf = [], detailsOf = {};
    function onScreen() { return stack[stack.length - 1] === here && !Player.isOpen(); }
    statsTab = null;
    var statsNow = Stats.forProfile(pid, progress, function (r) {
      statsNow = r;
      if (!onScreen()) return;
      var el = document.getElementById('fy-stats'), cur = Nav.current(), html = statsRow(r);
      if (el && cur && el.contains(cur)) return;   // the focus is on the row: it changes the next time the page is opened
      if (el) { if (html) el.outerHTML = html; else el.parentNode.removeChild(el); return; }
      var at = document.getElementById('fy-stats-at'); if (at && html) at.insertAdjacentHTML('afterend', html);
    });
    function heroHtml(c, d) {
      var inL = Recs.inList(pid, c.id);
      return '<div class="hero rec-hero' + (c.backdrop ? '' : ' flat') + '" id="fy-hero">' + heroArt(c) + '<div class="info">' +
        '<h1>' + esc(c.name) + '</h1><div class="metaline">' + recMeta(c, d, false, 2) + '</div>' + whyChips(c) +
        (blurbOf(c, d) ? '<div class="blurb">' + esc(blurbOf(c, d)) + '</div>' : '') +
        '<div class="actions"><span class="btn play" data-f data-top data-first data-id="fy-add" id="fy-add" data-act="' + (inL ? 'remove' : 'add') + '">' + Icon.x(inL ? 'check' : 'plus') + ' ' + (inL ? T.removeFromList : T.addToList) + '</span>' +
        '<span class="btn sec" data-f data-top data-id="fy-more" id="fy-more" data-act="more">' + Icon.x('info') + ' ' + T.more + '</span>' + trailerBtn('fy-trailer', d && d.trailer, true) +
        '<span class="btn ghost" data-f data-top data-id="fy-nope" id="fy-nope" data-act="nope">' + Icon.x('nope') + ' ' + T.notInterested + '</span></div></div></div>';
    }
    function setHero(id, d) {
      var c = items[id], el = document.getElementById('fy-hero'); if (!c || !el) return;
      var had = Nav.current(), hadId = had && had.id, at = focusAt(el);
      d = d || detailsOf[id]; if (d) detailsOf[id] = d;   // a title seen again is drawn whole at once
      heroId = id; settled(); patchInto(el, heroHtml(c, d), 1); refocus(had, hadId, el, at);
      if (!d) laterDetails(c, function (dd) { if (heroId === id && document.getElementById('fy-hero')) setHero(id, dd); }); else clearTimeout(laterDetails.t);
    }
    function message(text) { return '<div class="rec-msg">' + esc(text) + '</div>'; }
    function skeleton() {
      var cards = ''; for (var i = 0; i < 7; i++) cards += '<div class="card sk"><div class="art-box"></div><div class="cap">&nbsp;</div></div>';
      return '<div class="hero sk-hero"><div class="info"><div class="sk-line w60"></div><div class="sk-line w40"></div><div class="rec-wait">' + T.searchingRecs + '</div></div></div>' +
        '<div class="row-block"><div class="rowname"><span class="sk-line w30"></span></div><div class="row"><div class="row-track">' + cards + '</div></div></div>' +
        '<div class="row-block"><div class="rowname"><span class="sk-line w30"></span></div><div class="row"><div class="row-track">' + cards + '</div></div></div>';
    }
    function draw(cache, refreshing) {
      var body;
      heroFollow = null;
      if (!cache) body = skeleton();
      else {
        var vis = Recs.visible(pid, cache), p = cache.problems || {};
        items = vis.items; rowsOf = vis.rows;
        var note = p.badKey ? T.recsBadKey : p.keyUnread ? T.recsKeyUnread : p.offline ? (vis.rows.length ? T.recsOfflineOld : T.recsOffline) : p.noKey ? T.recsNoKey : '';
        if (!vis.rows.length) body = '<div style="height:150px"></div>' + message(p.noHistory ? T.recsNoHistory : note || T.recsNone) + (note && p.noHistory ? message(note) : '') + '<i id="fy-stats-at"></i>' + statsRow(statsNow);
        else {
          var rem = Nav.remembered('foryou'), first = rem && /:/.test(rem) ? rem.split(':').slice(1).join(':') : null;
          heroId = first && items[first] ? first : vis.rows[0].ids[0];
          body = heroHtml(items[heroId]) + (refreshing ? '<div class="rec-refresh">' + T.refreshingRecs + '</div>' : '') + (note ? message(note) : '') + '<i id="fy-stats-at"></i>' + statsRow(statsNow);
          vis.rows.forEach(function (r, i) {
            var name = r.type === 'seed' ? T.becauseYouWatched.replace('{name}', r.name) : ({ movie: T.moviesForYou, show: T.showsForYou, anime: T.animeForYou })[r.kind];
            body += '<div class="row-block" data-vis="170"><div class="rowname">' + esc(name) + '</div><div class="row"><div class="row-track" data-grow="r' + i + '">' +
              growList('r' + i, 'foryou', r.ids, function (id) { return 'r' + i + ':' + id; }, function (id) { return recCard(items[id], 'r' + i, pid); }, 12) + '</div></div></div>';
          });
        }
      }
      screenEl.innerHTML = '<div class="home foryou"><div class="scroll" id="fy-scroll">' + body + '<div style="height:120px"></div></div>' + topbarHtml('foryou') + '</div>';
      markKids(document.getElementById('fy-hero'), 1);
      var homeEl = screenEl.firstChild, sc = document.getElementById('fy-scroll');
      sc.onglide = function (y) { homeEl.classList.toggle('scrolled', y > 140); };
      bindTopbar('foryou');
      homeEl.onclick = function (ev) {
        var el = ev.target.closest && ev.target.closest('[data-act], [data-rec]'); if (!el) return;
        if (el.hasAttribute('data-rec')) { Nav.remember('foryou'); go('rec', { id: el.dataset.rec, from: 'foryou' }); return; }
        if (el.dataset.act === 'trailer') { openTrailer(el.getAttribute('data-yt')); return; }
        if (el.dataset.act === 'stats') { Nav.remember('foryou'); go('stats', { tab: el.dataset.tab }); return; }
        var c = items[heroId]; if (!c) return;
        var act = el.dataset.act;
        if (act === 'more') { Nav.remember('foryou'); go('rec', { id: c.id, from: 'foryou' }); return; }
        if (act === 'remove') { Recs.removeFromList(pid, c.id); toast(T.removedFromList.replace('{name}', c.name)); setHero(c.id); updateListCount(); return; }
        if (act === 'add') { Recs.addToList(pid, c, becauseOf(c)); toast(T.addedToList.replace('{name}', c.name)); }
        else if (act === 'nope') { Recs.nope(pid, c); toast(T.nopeDone.replace('{name}', c.name)); }
        dropCard(c.id); updateListCount();
      };
      homeEl.onmouseover = function (ev) { var el = ev.target.closest && ev.target.closest('[data-rec]'); if (el && heroFollow && document.body.classList.contains('pointer')) heroFollow(el.dataset.rec); };
      if (cache) heroFollow = function (id) { clearTimeout(heroFollow.t); if (id === heroId || !items[id]) return; heroFollow.t = setTimeout(function () { setHero(id); }, 120); };
      if (cache && heroId) laterDetails(items[heroId], function (d) { if (document.getElementById('fy-hero') && heroId) setHero(heroId, d); });
    }
    /** A suggestion added to the list or turned down leaves the page; the big picture moves to the next one. */
    function dropCard(id) {
      var cards = screenEl.querySelectorAll('[data-rec="' + id + '"]'), next = null, cur = Nav.current(), focused = false;
      Array.prototype.forEach.call(cards, function (el) {
        if (!next) next = el.nextElementSibling || el.previousElementSibling;
        if (el === cur) focused = true;
        var track = el.parentNode; track.removeChild(el);
        if (!track.children.length) { var block = track.closest('.row-block'); if (block) block.parentNode.removeChild(block); }
      });
      delete items[id];
      if (!next || !next.dataset || !next.dataset.rec) next = screenEl.querySelector('[data-rec]');
      if (!next) { render(true); return; }
      setHero(next.dataset.rec);
      if (focused) Nav.focus(next);
    }
    var got = Recs.arrived(pid); if (got.length) toast(T.arrivedOnStick.replace('{name}', got.join(', ')), 6000);
    var st = Recs.cached(pid, progress);
    draw(st.cache, st.cache && st.stale);
    if (!st.stale && st.cache) return;
    Recs.compute(pid, progress).then(function (cache) {
      if (!onScreen()) return;
      whenQuiet(function () {
        if (!onScreen()) return;
        if (st.cache && JSON.stringify(st.cache.rows) === JSON.stringify(cache.rows)) {   // worked out again, nothing new: the page stays
          var label = screenEl.querySelector('.rec-refresh'); if (label) label.parentNode.removeChild(label); return;
        }
        var cur = Nav.current(), waited = !cur || cur.getAttribute('data-id') === 'm-foryou';   // still on the menu from the placeholder: to the first suggestion
        if (st.cache) settled();
        Nav.remember('foryou'); draw(cache);
        if (waited) Nav.first(); else Nav.restore('foryou');
      });
    }, function (e) {
      if (e && e.code === 'HH_CANCELLED') return;
      Diag.log('warn', 'recommendations failed: ' + (e && e.message));
      if (onScreen() && !st.cache) { draw({ items: [], rows: [], problems: { offline: true } }); Nav.first(); }
      var label = screenEl.querySelector('.rec-refresh'); if (label) label.parentNode.removeChild(label);
    });
  };

  /* "Descoperă": categories at the top (Nou pe streaming, the services, Populare, În cinema, În curând, Top, Perle ascunse)
   * and the big picture that follows the card in focus. A category opens on OK, or when the focus rests on it a moment;
   * only then is TMDB asked (the answers are kept 12 hours). Titles on the stick say so; the others go into "Lista mea". */
  SCREENS.discover = function () {
    if (!profile) return back();
    var D = HH.discover, pid = profile.profileId, here = stack[stack.length - 1], chip = Disc.chip(), stickOf = Recs.stickCheck();
    var items = {}, rowsOf = [], heroId = null, heroDetails = null, heroStale = false, detailsOf = {}, state = null, chipTimer = null, me = {};
    discNow = me; discPanel = null;
    function onScreen() { return discNow === me && stack[stack.length - 1] === here && !Player.isOpen(); }
    function provName(k) { return k === 'cin' ? T.dcCinema : (D.provider(k) || {}).name || ''; }
    /** The service with its country when it is not Romania's catalogue: "Apple TV+ (SUA)" (row names, the big picture). */
    function provFull(k) { var r = D.regionOf(k); return provName(k) + (r !== D.REGION && T['dcIn_' + r] ? ' (' + T['dcIn_' + r] + ')' : ''); }
    function provDot(k) { var p = D.provider(k); return p ? '<i style="background:' + p.color + '"></i>' : ''; }
    function chipLabel(k) { var p = D.provider(k); return p && p.name ? p.name : T['dc_' + k]; }
    function genreName(g) { return g.name[LANG === 'en' ? 1 : 0]; }
    /** The "Gen" button, first in the row of categories: "Gen: Toate", or "Gen: Mister ✕" when the pages keep to one. */
    function genBtn() {
      var g = D.genre(Disc.genre());
      return '<span class="dchip gen' + (g ? ' on' : '') + '" data-f data-top data-id="dc-gen" id="dc-gen" data-act="genre">' + Icon.x('filter') +
        '<span>' + esc(g ? T.genOn.replace('{g}', genreName(g)) : T.genAll) + '</span></span>';
    }
    /** The list of genres over the page: OK picks one ("Toate genurile" none), Back closes it. */
    function openGenres() {
      var home = screenEl.querySelector('.home.disc'), g = Disc.genre(); if (!home || document.getElementById('dc-gpanel')) return;
      var pills = '<span class="gpill' + (g ? '' : ' sel') + '" data-f data-gen="" data-id="gp-all">' + esc(T.genAllLong) + '</span>' + D.GENRES.map(function (x) {
        return '<span class="gpill' + (x.key === g ? ' sel' : '') + '" data-f data-gen="' + x.key + '" data-id="gp-' + x.key + '">' + esc(genreName(x)) + (x.tv ? '' : '<small>' + esc(T.genFilmsOnly) + '</small>') + '</span>';
      }).join('');
      home.insertAdjacentHTML('beforeend', '<div class="gback" id="dc-gback"></div><div class="gpanel" id="dc-gpanel"><h3>' + esc(T.genTitle) + '</h3><div class="sub">' + esc(T.genSub) + '</div><div class="gl">' + pills + '</div></div>');
      var panel = document.getElementById('dc-gpanel');
      Nav.setLayer(panel); Nav.focus(panel.querySelector('[data-gen=""]'), { noScroll: true });
      discPanel = closeGenres;
    }
    /** "Toate pe X": films and series, only films or only series, the order, and how many titles TMDB has. */
    function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, LANG === 'en' ? ',' : '.'); }
    function allBar(r) {
      var o = Disc.all(), html = D.ALL_TYPES.map(function (t) {
        return '<span class="dchip dseg' + (t === o.type ? ' sel' : '') + '" data-f data-id="da-' + t + '" data-alltype="' + t + '">' + esc(T['allType_' + t]) + '</span>';
      }).join('') + '<span class="dchip dsort" data-f data-id="da-sort" data-act="allsort">' + esc(T.allOrder.replace('{o}', T['allSort_' + o.sort])) + ' ▾</span>';
      if (typeof r.total === 'number') html += '<span class="dcount">' + esc(T['allCount_' + o.type].replace('{n}', num(r.total))) + '</span>';
      return '<div class="row dtabs dall" data-vis="240"><div class="row-track">' + html + '</div></div>';
    }
    function openSorts() {
      var home = screenEl.querySelector('.home.disc'), cur = Disc.all().sort; if (!home || document.getElementById('dc-gpanel')) return;
      var pills = D.ALL_SORTS.map(function (k) { return '<span class="gpill' + (k === cur ? ' sel' : '') + '" data-f data-allsort="' + k + '" data-id="as-' + k + '">' + esc(T['allSort_' + k]) + '</span>'; }).join('');
      home.insertAdjacentHTML('beforeend', '<div class="gback" id="dc-gback"></div><div class="gpanel" id="dc-gpanel"><h3>' + esc(T.allSortTitle) + '</h3><div class="sub">' + esc(T.allSortSub) + '</div><div class="gl">' + pills + '</div></div>');
      var panel = document.getElementById('dc-gpanel');
      Nav.setLayer(panel); Nav.focus(panel.querySelector('[data-allsort="' + cur + '"]'), { noScroll: true });
      discPanel = closeSorts;
    }
    function closeSorts() {
      var panel = document.getElementById('dc-gpanel'), shade = document.getElementById('dc-gback');
      discPanel = null; if (!panel) return false;
      panel.parentNode.removeChild(panel); if (shade) shade.parentNode.removeChild(shade);
      Nav.setLayer(null);
      var btn = document.querySelector('#dc-body [data-id="da-sort"]'); if (btn) Nav.focus(btn, { noScroll: true });
      return true;
    }
    /** Another choice for "Toate": drawn at once from the answers kept, else the grid waits (dimmed) for TMDB; when
     *  TMDB cannot be reached the choice before comes back. focusId: the button pressed, which keeps the focus. */
    function pickAll(type, sort, focusId) {
      var before = Disc.all();
      if (!Disc.setAll(type, sort)) return;
      var k = chip, gk = Disc.genre(), want = JSON.stringify(Disc.all());
      Object.keys(discShown).forEach(function (x) { if (x.indexOf('#allOn#') > 0) delete discShown[x]; });   // its pages start again from the first
      function still() { return onScreen() && chip === k && Disc.genre() === gk && JSON.stringify(Disc.all()) === want; }
      function redraw(st) {
        keepHero = heroId; Nav.forget('discover'); drawBody(st);
        var f = document.querySelector('#dc-body [data-id="' + focusId + '"]'); if (f) Nav.focus(f, { noScroll: true });
      }
      var kept = Disc.cached(k);
      if (kept) { redraw(kept); if (!kept.stale) return; }
      else {
        Array.prototype.forEach.call(screenEl.querySelectorAll('#dc-body .dseg'), function (el) { el.classList.toggle('sel', el.getAttribute('data-alltype') === Disc.all().type); });
        var sb = document.querySelector('#dc-body [data-id="da-sort"]'); if (sb) sb.textContent = T.allOrder.replace('{o}', T['allSort_' + Disc.all().sort]) + ' ▾';
        Array.prototype.forEach.call(screenEl.querySelectorAll('#dc-body .dgrid, #dc-body .dmore'), function (el) { el.classList.add('dwait'); });
      }
      Disc.load(k).then(function (st) {
        if (!still()) return;
        if (troubled(st) && !kept) { Disc.setAll(before.type, before.sort); redraw(Disc.cached(k) || state); toast(noteOf(st.problems, true) || T.dcOffline); return; }
        if (kept && JSON.stringify([kept.rows, kept.items]) === JSON.stringify([st.rows, st.items])) { state = st; return; }
        redraw(st);
      }, function (e) {
        if (e && e.code === 'HH_CANCELLED' || !still()) return;
        if (!kept) { Disc.setAll(before.type, before.sort); redraw(Disc.cached(k) || state); }
        toast(T.dcOffline);
      });
    }
    function closeGenres() {
      var panel = document.getElementById('dc-gpanel'), shade = document.getElementById('dc-gback');
      discPanel = null; if (!panel) return false;
      panel.parentNode.removeChild(panel); if (shade) shade.parentNode.removeChild(shade);
      Nav.setLayer(null);
      var btn = document.getElementById('dc-gen'); if (btn) Nav.focus(btn, { noScroll: true });
      return true;
    }
    function pickGenre(k) {
      closeGenres();
      if ((k || null) === Disc.genre()) return;
      Disc.setGenre(k || null);
      var btn = document.getElementById('dc-gen'); if (btn) { btn.outerHTML = genBtn(); Nav.focus(document.getElementById('dc-gen'), { noScroll: true }); }
      Nav.forget('discover'); open(chip, null);
    }
    function chipsHtml() {
      return '<div class="row dchips" data-entry><div class="row-track">' + genBtn() + D.CHIPS.map(function (k) {
        return '<span class="dchip' + (k === chip ? ' sel' : '') + (k === 'series' ? ' sep' : '') + '" data-f data-top data-onfocus="1"' + (k === chip ? ' data-first' : '') +
          ' data-id="dc-' + k + '" data-chip="' + k + '">' + (k === 'cine' ? Icon.x('ticket') : D.provider(k) ? provDot(k) : '') + esc(chipLabel(k)) + '</span>';
      }).join('') + '</div></div>';
    }
    function rowName(r) { var g = D.genre(Disc.genre()); return (T['dcRow_' + r.name] || '').replace('{p}', r.p ? provFull(r.p) : '') + (g ? ' · ' + genreName(g) : ''); }
    function viaOf(id) { for (var i = 0; i < rowsOf.length; i++) if (rowsOf[i].ids.indexOf(id) >= 0) return rowName(rowsOf[i]); return T.discoverTab; }
    /** What the big picture says about the title: "Nou pe Netflix", "Apare în cinema pe 19 decembrie", "Îl ai deja pe stick"… */
    function srcLine(c, d) {
      if (stickOf(c)) return '<span class="src stick">' + Icon.x('check') + ' ' + esc(T.dcSrc_stick) + '</span>';
      if (c.cine) { var cs = Cine.srcParts(c); return '<span class="src' + (cs.soon ? ' soon' : '') + '">' + esc(cs.text) + (cs.tail || cs.colors.length ? ' · ' : '') + cineDots(cs.colors) + (cs.tail ? ' ' + esc(cs.tail) : '') + '</span>'; }
      var s = c.dsrc || {}, p = s.p ? (s.here ? provName(s.p) : provFull(s.p)) : '', date = s.date ? D.dayMonth(s.date, LANG, true) : '', text = '', soon = false, last = d && d.lastEp;
      if (s.t === 'newOn') {
        text = T.dcSrc_newOn.replace('{p}', p);
        if (last && last.s && Date.parse(last.date) <= Date.now() && Date.now() - Date.parse(last.date) < 45 * 864e5) text += ' · ' + T.dcSeasonDate.replace('{s}', last.s).replace('{date}', D.dayMonth(last.date, LANG, true));
      } else if (s.t === 'on') text = T.dcSrc_on.replace('{p}', p);
      else if (s.t === 'popular') text = T.dcSrc_popular;
      else if (s.t === 'popularNow') text = T.dcSrc_popularNow;
      else if (s.t === 'cinema') text = T.dcSrc_cinema;
      else if (s.t === 'cinemaOn') { text = T.dcSrc_cinemaOn.replace('{date}', date); soon = true; }
      else if (s.t === 'episodeOn') {
        soon = true;
        text = (s.e === 1 && s.s ? (p ? T.dcSrc_seasonOn : T.dcSrc_season) : (p ? T.dcSrc_episodeOn : T.dcSrc_episode)).replace('{s}', s.s).replace('{p}', p).replace('{date}', date);
      } else if (s.t === 'top') text = T.dcSrc_top;
      else if (s.t === 'gem') text = T.dcSrc_gem;
      else if (s.t === 'premiere') text = T.dcSrc_premiere.replace('{date}', date);
      return text ? '<span class="src' + (soon ? ' soon' : '') + '">' + (s.p ? provDot(s.p) : '') + esc(text) + '</span>' : '';
    }
    function subText(c) {
      if (c.cine) return Cine.subText(c);
      var n = c.note;
      if (n === 'newSeries') return T.dcNewSeries;
      if (n === 'newEpisodes') return T.dcNewEpisodes;
      if (n === 'film') return T.dcFilm + (c.year ? ' · ' + c.year : '');
      if (n === 'series') return T.dcSeries + (c.year ? ' · ' + c.year : '');
      if (n && n.s) return T.season + ' ' + n.s;
      return genreText(c.genres, 2).join(' • ') || String(c.year || '');
    }
    function inListBadge() { return '<span class="inlist">' + Icon.x('check') + ' ' + T.inList + '</span>'; }
    function card(c, row) {
      var st = stickOf(c);
      return '<div class="card rec" data-f data-onfocus="1" data-id="' + esc(row + ':' + c.id) + '" data-rec="' + esc(c.id) + '"><div class="art-box">' + ph(c.name, c.id) + recImg(c.poster) +
        (c.prov ? '<span class="prov">' + provDot(c.prov) + esc(provName(c.prov)) + '</span>' : '') +
        (c.date ? '<span class="date">' + esc(D.dayMonth(c.date, LANG)) + '</span>' : '') +
        (c.cine && !c.cine.soon ? '<span class="cdots' + (st || Recs.inList(pid, c.id) ? ' up' : '') + '">' + cineDots(c.cine.at.map(function (k) { return HH.cinema.cinema(k).color; })) + '</span>' : '') +
        (st ? '<span class="onstick">' + esc(T.onStickBadge) + '</span>' : Recs.inList(pid, c.id) ? inListBadge() : '') +
        '</div><div class="cap">' + esc(c.name) + '</div><div class="cap2">' + esc(subText(c)) + '</div></div>';
    }
    /** "Cinema Craiova": the next showings, then Program, Trailer and the list (a film not out yet: the list first). */
    function cineHero(c, d) {
      var st = stickOf(c), inL = Recs.inList(pid, c.id), next = Cine.nextText(c), soon = !!c.cine.soon, yt = (d && d.trailer) || c.yt;
      var list = st ? '<span class="btn sec" data-f data-top data-id="dc-open" id="dc-open" data-act="open">' + Icon.x('play') + ' ' + T.openOnStick + '</span>'
        : '<span class="btn ' + (soon ? 'play' : 'sec') + '" data-f data-top data-id="dc-add" id="dc-add" data-act="' + (inL ? 'remove' : 'add') + '">' + Icon.x(inL ? 'check' : 'plus') + ' ' + (inL ? T.removeFromList : T.addToList) + '</span>';
      return '<div class="hero rec-hero' + (c.backdrop ? '' : ' flat') + '" id="dc-hero">' + heroArt(c) + '<div class="info">' + srcLine(c, d) +
        '<h1>' + esc(c.name) + '</h1><div class="metaline">' + recMeta(c, d, true, 2) + '</div>' + (next ? '<div class="cnext">' + esc(next) + '</div>' : soon && blurbOf(c, d) ? '<div class="blurb">' + esc(blurbOf(c, d)) + '</div>' : '') +
        '<div class="actions">' + (soon ? list : '<span class="btn play" data-f data-top data-id="dc-prog" id="dc-prog" data-act="program">' + Icon.x('ticket') + ' ' + T.cineProgram + '</span>') +
        trailerBtn('dc-trailer', yt, true) + (soon ? '<span class="btn sec" data-f data-top data-id="dc-more" id="dc-more" data-act="more">' + Icon.x('info') + ' ' + T.more + '</span>' : list) + '</div></div></div>';
    }
    function heroHtml(c, d) {
      if (c.cine) return cineHero(c, d);
      var st = stickOf(c), inL = Recs.inList(pid, c.id);
      return '<div class="hero rec-hero' + (c.backdrop ? '' : ' flat') + '" id="dc-hero">' + heroArt(c) + '<div class="info">' + srcLine(c, d) +
        '<h1>' + esc(c.name) + '</h1><div class="metaline">' + recMeta(c, d, true, 2) + '</div>' +
        (blurbOf(c, d) ? '<div class="blurb">' + esc(blurbOf(c, d)) + '</div>' : '') +
        '<div class="actions">' + (st ? '<span class="btn play" data-f data-top data-id="dc-open" id="dc-open" data-act="open">' + Icon.x('play') + ' ' + T.openOnStick + '</span>'
          : '<span class="btn play" data-f data-top data-id="dc-add" id="dc-add" data-act="' + (inL ? 'remove' : 'add') + '">' + Icon.x(inL ? 'check' : 'plus') + ' ' + (inL ? T.removeFromList : T.addToList) + '</span>') +
        '<span class="btn sec" data-f data-top data-id="dc-more" id="dc-more" data-act="more">' + Icon.x('info') + ' ' + T.more + '</span>' + trailerBtn('dc-trailer', d && d.trailer, true) + '</div></div></div>';
    }
    /** The cover follows the focus. From the second row down it is out of sight under the strip, so it is only noted
     *  then and drawn when the page goes back up (each cover drawn costs the TV, and nobody sees this one). */
    function setHero(id, d) {
      var c = items[id], el = document.getElementById('dc-hero'); if (!c || !el) return;
      var had = Nav.current(), hadId = had && had.id, at = focusAt(el);
      d = d || detailsOf[id]; if (d) detailsOf[id] = d;   // a title seen again (down and back up) is drawn whole at once
      heroId = id; heroDetails = d || null;
      if (stripOn()) heroStale = true;
      else { heroStale = false; settled(); patchInto(el, heroHtml(c, d), 1); refocus(had, hadId, el, at); }
      fillStrip();
      if (!d) laterDetails(c, function (dd) { if (heroId === id && document.getElementById('dc-hero')) setHero(id, dd); }); else clearTimeout(laterDetails.t);
    }
    function stripOn() { var s = document.getElementById('dc-strip'); return !!s && s.classList.contains('on'); }
    /* From the second row down the big cover is out of sight, so a thin strip under the menu says what is in focus:
     * its poster, name, where it comes from and the rating (the first row keeps the cover as it is). */
    function stripHtml(c, d) {
      return '<div class="dstrip" data-act="more">' + (c.backdrop ? '<div class="sbd" data-k="' + esc(c.backdrop) + '">' + recImg(c.backdrop) + '</div>' : '') +
        '<div class="sp" data-k="' + esc(c.poster || 'none') + '">' + recImg(c.poster) + '</div><div class="st"><div class="t">' + esc(c.name) + '</div>' +
        '<div class="l2">' + srcLine(c, d) + '<span class="metaline">' + recMeta(c, d, true, 2) + '</span></div></div></div>';
    }
    /** The title the strip is about: the card in focus (the cover follows it a moment later), else the cover's. */
    function stripId() {
      var cur = Nav.current(), body = document.getElementById('dc-body'), r = cur && cur.getAttribute('data-rec');
      return r && items[r] && body && body.contains(cur) ? r : heroId;
    }
    function fillStrip(id) {
      var s = document.getElementById('dc-strip'); if (!s) return;
      id = id || stripId();
      var c = items[id];
      if (!c) { s.innerHTML = ''; s.hhHtml = null; s.removeAttribute('data-for'); s.classList.remove('on'); return; }
      var html = stripHtml(c, detailsOf[id] || null);
      s.setAttribute('data-for', id);
      if (s.hhHtml === html) return;   // the same title again (the cover caught up with the focus): nothing to draw
      if (s.firstElementChild) patchInto(s.firstElementChild, html, 1); else { s.innerHTML = html; markKids(s.firstElementChild, 1); }
      s.hhHtml = html;
    }
    /** Shown once the page has moved down to the second row, however it got there (remote, Back, wheel, a redraw). */
    function stripAt(y) {
      var s = document.getElementById('dc-strip'), sc = document.getElementById('dc-scroll'); if (!s || !sc) return;
      var b = rowsOf.length > 1 ? sc.querySelectorAll('#dc-body .row-block')[1] : null;
      var on = !!b && y >= b.getBoundingClientRect().top - sc.getBoundingClientRect().top - 250 - 40;
      if (on && s.getAttribute('data-for') !== stripId()) fillStrip();
      s.classList.toggle('on', on);
      // back up to the first row: the cover is drawn for the card the focus lands on before it comes into sight
      if (!on && heroStale) { clearTimeout(heroFollow && heroFollow.t); setHero(stripId()); }
    }
    stripFollow = function (el) {   // a card in focus: its name at once, not the cover's of a moment ago
      var s = document.getElementById('dc-strip'), r = el.getAttribute('data-rec');
      if (s && s.classList.contains('on') && r && items[r] && s.getAttribute('data-for') !== r) fillStrip(r);
    };
    function skeleton() {
      var cards = ''; for (var i = 0; i < 7; i++) cards += '<div class="card sk"><div class="art-box"></div><div class="cap">&nbsp;</div></div>';
      var row = '<div class="row-block"><div class="rowname"><span class="sk-line w30"></span></div><div class="row"><div class="row-track">' + cards + '</div></div></div>';
      return '<div class="hero sk-hero"><div class="info"><div class="sk-line w60"></div><div class="sk-line w40"></div><div class="rec-wait">' + (chip === 'cine' ? T.cineLoading : T.dcLoading) + '</div></div></div>' + row + row;
    }
    /** What went wrong when TMDB was asked (none: ''); has: some rows are shown anyway, from the answers kept. */
    function noteOf(p, has) { p = p || {}; return p.badKey ? T.recsBadKey : p.noKey ? T.dcNoKey : p.keyUnread ? T.dcKeyUnread : p.offline ? (has ? T.dcOfflineOld : T.dcOffline) : Cine.note(p, has); }
    function troubled(st) { return !!(st && (st.failed || noteOf(st.problems, true))); }
    function bodyHtml(st) {
      heroFollow = null; items = {}; rowsOf = []; heroId = null; heroDetails = null; heroStale = false;
      if (!st || st.loading) return skeleton();
      var p = st.problems || {}, nope = Recs.local(pid).nope.items || {};
      st.rows.forEach(function (r) {   // titles turned down on this profile are left out here too
        var ids = r.ids.filter(function (id) { return !nope[id] && st.items[id]; }); if (!ids.length && !(st.cine && st.at)) return;   // the two tabs of "Cinema Craiova" stay when a cinema has nothing in one
        rowsOf.push({ name: r.name, p: r.p, ids: ids, total: r.total });
        ids.forEach(function (id) { items[id] = st.items[id]; Recs.know(st.items[id]); });
      });
      var note = noteOf(p, rowsOf.length > 0);
      var g = D.genre(Disc.genre()), empty = !g ? T.dcEmpty : !g.tv && chip === 'series' ? T.genFilmsOnlyHere.replace('{g}', genreName(g)) : T.genEmpty.replace('{g}', genreName(g));
      if (!rowsOf.length) return '<div style="height:40px"></div><div class="rec-msg">' + esc(note || empty) + '</div>';
      var rem = Nav.remembered('discover'), first = rem && /:/.test(rem) ? rem.split(':').slice(1).join(':') : null;
      var r = tabRow(), g = gridOf(r);
      if (st.cine && (!first || r.ids.indexOf(first) < 0)) first = null;   // the cover is a film of the tab and the cinema shown
      if (st.cine && r.ids.indexOf(keepHero) < 0) keepHero = null;
      heroId = keepHero && items[keepHero] ? keepHero : first && items[first] ? first : g.list[0] || rowsOf[0].ids[0]; keepHero = null;
      var body = (heroId ? heroHtml(items[heroId]) : '') + (note ? '<div class="rec-msg" id="dc-note">' + esc(note) + '</div>' : '');
      body += '<div class="row dtabs" data-entry data-vis="170"><div class="row-track">' + rowsOf.map(function (x) {
        var on = x === r; return '<span class="dchip dtab' + (on ? ' sel' : '') + '" data-f' + (on ? ' data-first' : '') + ' data-id="dt-' + esc(x.name) + '" data-tab="' + esc(x.name) + '">' + esc(rowName(x)) + '</span>';
      }).join('') + (st.cine ? cineBar() : '') + '</div></div>';
      if (st.cine) return body + cineGrid(r) + '<div class="attrib cupd">' + esc(Cine.updatedText(st.at)) + '</div>';
      if (r.name === 'allOn') body += allBar(r);
      for (var i = 0; i < g.n; i += GRID_COLS) {
        body += '<div class="row-block dgrid" ' + (i ? 'data-vis="250" data-snap' : 'data-vis="250"') + '><div class="row"><div class="row-track">' +
          g.list.slice(i, i + GRID_COLS).map(function (id) { return card(items[id], 'g'); }).join('') + '</div></div></div>';
      }
      if (g.n < g.list.length || canAsk(r)) body += '<div class="dmore" data-vis="250" data-visb="140"><span class="btn sec" data-f data-act="loadmore" data-id="dc-loadmore" id="dc-loadmore">' + Icon.x('plus') + ' ' + T.loadMore + '</span></div>';
      return body;
    }
    /** Which cinema: all, or one of the three (at the right of the tabs). */
    function cineBar() {
      var cur = Cine.filter();
      return '<span class="cseg">' + [{ key: 'all', name: T.cineAll }].concat(HH.cinema.CINEMAS).map(function (x) {
        return '<span class="dchip dseg' + (x.key === cur ? ' sel' : '') + '" data-f data-id="ci-' + x.key + '" data-cinema="' + x.key + '">' + (x.color ? cineDots([x.color]) : '') + esc(x.name) + '</span>';
      }).join('') + '</span>';
    }
    /** "Acum în cinema": 7 a line; "În curând": the same under the dates of each half-month. */
    function cineGrid(r) {
      if (!r.ids.length) return '<div class="rec-msg">' + esc(T.cineEmpty) + '</div>';
      var n = 0;
      return (r.name === 'cineSoon' ? Cine.soonGroups(r.ids, items) : [{ title: '', ids: r.ids }]).map(function (gr) {
        var html = '';
        for (var i = 0; i < gr.ids.length; i += GRID_COLS) html += '<div class="row-block dgrid" data-vis="250"' + (n++ ? ' data-snap' : '') + '>' + (gr.title && !i ? '<div class="rowname">' + esc(gr.title) + '</div>' : '') +
          '<div class="row"><div class="row-track">' + gr.ids.slice(i, i + GRID_COLS).map(function (id) { return card(items[id], 'g'); }).join('') + '</div></div></div>';
        return html;
      }).join('');
    }
    function pickCinema(k) {
      if (k === Cine.filter()) return;
      Cine.setFilter(k);
      var st = Disc.cached('cine'); if (!st) return;
      st.problems = (state && state.problems) || {}; keepHero = null; Nav.forget('discover'); drawBody(st);
      var el = document.querySelector('#dc-body [data-cinema="' + k + '"]'); if (el) Nav.focus(el, { noScroll: true });
    }
    /** The list in the tabs: the one chosen before for this category (and genre), else the first. */
    function tabKey() { return chip + '#' + (Disc.genre() || ''); }
    function tabRow() { var name = discTab[tabKey()]; return rowsOf.filter(function (x) { return x.name === name; })[0] || rowsOf[0]; }
    /** What the grid of a list shows: the order seen so far, new titles (a further page) at its end; n: how many. */
    function gridOf(r) {
      if (chip === 'cine') return { list: r.ids, n: r.ids.length, m: {} };
      var o = Disc.all(), k = tabKey() + '#' + r.name + (r.name === 'allOn' ? '#' + o.type + '#' + o.sort : ''), m = discShown[k] || (discShown[k] = { order: [], n: GRID_STEP, done: false });
      var inRow = {}, had = {}; r.ids.forEach(function (id) { inRow[id] = 1; });   // maps: "Toate" can have a couple of thousand
      var order = m.order.filter(function (id) { if (!inRow[id] || had[id]) return false; had[id] = 1; return true; });
      r.ids.forEach(function (id) { if (!had[id]) { had[id] = 1; order.push(id); } });
      m.order = order;
      return { list: order, n: Math.min(order.length, m.n), m: m };
    }
    /** More of this list can be asked from TMDB (its next page), unless the last one brought nothing new. */
    function canAsk(r) { return !!D.ROW_CALLS[r.name] && Disc.pagesOf(chip, r.name) < D.maxPages(r.name) && !gridOf(r).m.done; }
    var keepHero = null;
    /** "Încarcă mai multe": 3 more lines, from the titles already known or, when they run out, from TMDB's next page. */
    function loadMore(btn) {
      var r = tabRow(), g = gridOf(r), was = g.n, name = r.name;
      function show() {
        keepHero = heroId; Nav.remember('discover'); drawBody(state);
        var g2 = gridOf(tabRow()), nextId = g2.list[was];
        var el = nextId && document.querySelector('#dc-body .dgrid [data-rec="' + nextId + '"]');
        if (el) Nav.focus(el); else { var b = document.getElementById('dc-loadmore'); Nav.focus(b || document.querySelector('#dc-body .dgrid:last-of-type [data-rec]')); }
      }
      if (g.n < g.list.length) { g.m.n = g.n + GRID_STEP; show(); return; }
      if (!canAsk(r) || btn.busy) return;
      var k = chip, gk = Disc.genre();
      var p = Disc.more(k, name); if (!p) { g.m.done = true; toast(T.noMore); show(); return; }
      btn.busy = true; btn.innerHTML = Icon.x('plus') + ' ' + T.loadingDetails;
      p.then(function (st) {
        if (!onScreen() || chip !== k || Disc.genre() !== gk) return;
        if (troubled(st)) {   // no internet or a key problem: not "nothing more"; the page is asked again next time
          btn.busy = false; btn.innerHTML = Icon.x('plus') + ' ' + T.loadMore;
          toast(noteOf(st.problems, true) || T.dcOffline); return;
        }
        state = st;
        var row = (st.rows || []).filter(function (x) { return x.name === name; })[0], fresh = row ? row.ids.filter(function (id) { return g.list.indexOf(id) < 0; }).length : 0;
        if (!fresh) { g.m.done = true; toast(T.noMore); } else g.m.n = was + GRID_STEP;
        show();
      }, function (e) {
        btn.busy = false; btn.innerHTML = Icon.x('plus') + ' ' + T.loadMore;
        if (e && e.code === 'HH_CANCELLED') return;
        toast(T.dcOffline);
      });
    }
    function pickTab(name) {
      if (discTab[tabKey()] === name || !rowsOf.some(function (x) { return x.name === name; })) return;
      discTab[tabKey()] = name; keepHero = null; Nav.forget('discover'); drawBody(state);
      var t = document.querySelector('#dc-body [data-tab="' + name.replace(/"/g, '') + '"]'); if (t) Nav.focus(t, { noScroll: true });
    }
    function afterBody() {
      if (rowsOf.length) heroFollow = function (id) { clearTimeout(heroFollow.t); if (id === heroId || !items[id]) return; heroFollow.t = setTimeout(function () { setHero(id); }, 120); };
      if (heroId && items[heroId]) { var id = heroId; laterDetails(items[id], function (d) { if (heroId === id && document.getElementById('dc-hero')) setHero(id, d); }); }
    }
    function drawBody(st) {
      state = st; var b = document.getElementById('dc-body'), sc = document.getElementById('dc-scroll'); if (!b) return;
      settled(); b.innerHTML = bodyHtml(st); markKids(document.getElementById('dc-hero'), 1); fillStrip(); afterBody(); stripAt(Nav.offset(sc, 'y'));
    }
    function draw(st) {
      state = st;
      screenEl.innerHTML = '<div class="home disc"><div class="scroll" id="dc-scroll">' + chipsHtml() + '<div id="dc-body">' + bodyHtml(st) + '</div><div class="dc-end"></div></div>' +
        '<div class="dstrip-wrap" id="dc-strip"></div>' + topbarHtml('discover') + '</div>';
      markKids(document.getElementById('dc-hero'), 1); fillStrip();
      var homeEl = screenEl.firstChild, sc = document.getElementById('dc-scroll');
      sc.onglide = function (y) { homeEl.classList.toggle('scrolled', y > 140); stripAt(y); };
      bindTopbar('discover');
      homeEl.onclick = function (ev) {
        if (ev.target.id === 'dc-gback') { if (discPanel) discPanel(); return; }
        var el = ev.target.closest && ev.target.closest('[data-act], [data-rec], [data-chip], [data-gen], [data-tab], [data-alltype], [data-allsort], [data-cinema]'); if (!el) return;
        if (el.hasAttribute('data-cinema')) { pickCinema(el.getAttribute('data-cinema')); return; }
        if (el.hasAttribute('data-gen')) { pickGenre(el.getAttribute('data-gen')); return; }
        if (el.hasAttribute('data-allsort')) { closeSorts(); pickAll(null, el.getAttribute('data-allsort'), 'da-sort'); return; }
        if (el.hasAttribute('data-alltype')) { pickAll(el.getAttribute('data-alltype'), null, el.getAttribute('data-id')); return; }
        if (el.dataset.act === 'genre') { openGenres(); return; }
        if (el.dataset.act === 'allsort') { openSorts(); return; }
        if (el.dataset.act === 'loadmore') { loadMore(el); return; }
        if (el.hasAttribute('data-tab')) { pickTab(el.getAttribute('data-tab')); return; }
        if (el.hasAttribute('data-chip')) { select(el.dataset.chip); return; }
        if (el.hasAttribute('data-rec')) { Nav.remember('discover'); openFilm(el.dataset.rec); return; }
        if (el.dataset.act === 'trailer') { openTrailer(el.getAttribute('data-yt')); return; }
        var c = items[el.closest('#dc-strip') ? el.closest('#dc-strip').getAttribute('data-for') : heroId]; if (!c) return;
        var act = el.dataset.act;
        if (act === 'more' || act === 'program') { Nav.remember('discover'); openFilm(c.id); return; }
        if (act === 'open') { var t = stickOf(c); if (t) { if (heroDetails && heroDetails.trailer && !trailerOf[t.key]) trailerOf[t.key] = heroDetails.trailer; Nav.remember('discover'); go('detail', { key: t.key }); } return; }
        if (act === 'remove') { Recs.removeFromList(pid, c.id); toast(T.removedFromList.replace('{name}', c.name)); }
        else if (act === 'add') { Recs.addToList(pid, c, { t: 'disc', name: viaOf(c.id) }); toast(T.addedToList.replace('{name}', c.name)); }
        else return;
        setHero(c.id, heroDetails); markCards(c.id); updateListCount();
      };
      homeEl.onmouseover = function (ev) { var el = ev.target.closest && ev.target.closest('[data-rec]'); if (el && heroFollow && document.body.classList.contains('pointer')) heroFollow(el.dataset.rec); };
      afterBody();
    }
    /** A title's page: the showtimes for a film in cinemas now, else what is known about it. */
    function openFilm(id) { var c = items[id]; go(c && c.cine && !c.cine.soon ? 'cinema' : 'rec', { id: id, from: 'discover', via: viaOf(id) }); }
    /** The "în listă" badge of a title's cards, after it was added or removed. */
    function markCards(id) {
      Array.prototype.forEach.call(screenEl.querySelectorAll('.card[data-rec="' + id + '"] .art-box'), function (box) {
        var b = box.querySelector('.inlist'); if (b) box.removeChild(b);
        var dots = box.querySelector('.cdots'); if (dots) dots.classList.toggle('up', Recs.inList(pid, id) || !!box.querySelector('.onstick'));
        if (Recs.inList(pid, id) && !box.querySelector('.onstick')) box.insertAdjacentHTML('beforeend', inListBadge());
      });
    }
    function select(k) {
      clearTimeout(chipTimer);
      if (k === chip) { if (troubled(state)) open(k, null); return; }   // OK on the category shown: tries again after a problem
      chip = k; Disc.setChip(k); Nav.forget('discover');
      Array.prototype.forEach.call(screenEl.querySelectorAll('.dchip'), function (el) {
        var on = el.getAttribute('data-chip') === k; el.classList.toggle('sel', on);
        if (on) el.setAttribute('data-first', ''); else el.removeAttribute('data-first');
      });
      open(k, null);
    }
    chipFollow = function (k) {
      clearTimeout(chipTimer); if (k === chip) return;
      chipTimer = setTimeout(function () { var cur = Nav.current(); if (onScreen() && cur && cur.getAttribute('data-chip') === k) select(k); }, 700);
    };
    /** Shows a category: at once from the answers kept (if any), then asks TMDB what is missing or old. */
    function open(k, shown) {
      var gk = Disc.genre();
      if (shown === null) { shown = Disc.cached(k); drawBody(shown || { loading: true }); }
      if (shown && !shown.stale) return;
      var latest = 0;
      /** "Cinema Craiova" comes in parts: each is drawn over the one before (never an older one over a newer). */
      function fresh(st) {
        var mine = ++latest;
        if (!onScreen() || chip !== k || Disc.genre() !== gk) return;
        if (shown && rowsOf.length && JSON.stringify([shown.rows, shown.items]) === JSON.stringify([st.rows, st.items])) {   // nothing new: the page stays
          state = st;
          var upd = st.cine && screenEl.querySelector('.cupd'); if (upd) upd.textContent = Cine.updatedText(st.at);
          var note = noteOf(st.problems, true), hero = document.getElementById('dc-hero');   // but says why it could not be brought up to date
          if (note && hero && !document.getElementById('dc-note')) hero.insertAdjacentHTML('afterend', '<div class="rec-msg" id="dc-note">' + esc(note) + '</div>');
          return;
        }
        var body = document.getElementById('dc-body'), cur = Nav.current(), inBody = !!(body && cur && body.contains(cur));
        if (!inBody) { shown = st; drawBody(st); return; }
        whenQuiet(function () { if (mine !== latest || !onScreen() || chip !== k || Disc.genre() !== gk) return; shown = st; Nav.remember('discover'); drawBody(st); Nav.restore('discover'); });
      }
      Disc.load(k, fresh).then(fresh, function (e) {
        if (e && e.code === 'HH_CANCELLED') return;
        Diag.log('warn', 'discover failed: ' + (e && e.message));
        if (onScreen() && chip === k && Disc.genre() === gk && !shown) drawBody({ rows: [], items: {}, problems: { offline: true }, failed: true });
        else if (state) state.failed = true;
      });
    }
    var got = Recs.arrived(pid); if (got.length) toast(T.arrivedOnStick.replace('{name}', got.join(', ')), 6000);
    var first = Disc.cached(chip);
    draw(first || { loading: true });
    open(chip, first || false);
  };

  SCREENS.mylist = function () {
    if (!profile) return back();
    var pid = profile.profileId, here = stack[stack.length - 1], items = {}, heroId = null, detailsOf = {};
    var got = Recs.arrived(pid); if (got.length) toast(T.arrivedOnStick.replace('{name}', got.join(', ')), 6000);
    function whenAdded(at) {
      var d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
      return d <= 0 ? T.addedToday : d === 1 ? T.addedYesterday : T.addedDaysAgo.replace('{n}', d);
    }
    function heroHtml(x, d) {
      var c = x.c;
      return '<div class="hero rec-hero list-hero' + (c.backdrop ? '' : ' flat') + '" id="ml-hero">' + heroArt(c) + '<div class="info">' +
        '<h1>' + esc((d && d.name) || c.name) + '</h1><div class="metaline">' + recMeta(c, d, true, 2) + '<span class="dot">•</span><span class="muted">' + esc(whenAdded(x.at)) + '</span></div>' +
        (fromText(x.from) ? '<div class="chips"><span class="chip">' + T.addedFrom + '<b>' + esc(fromText(x.from)) + '</b></span></div>' : '') +
        '<div class="actions"><span class="btn sec" data-f data-top data-first data-id="ml-more" id="ml-more" data-act="more">' + Icon.x('info') + ' ' + T.more + '</span>' + trailerBtn('ml-trailer', d && d.trailer, true) +
        '<span class="btn sec" data-f data-top data-id="ml-remove" id="ml-remove" data-act="remove">' + Icon.x('close') + ' ' + T.removeFromList + '</span></div>' +
        '<div class="list-hint">' + esc(T.listHint.replace('{kind}', kindName(c.kind))) + '</div></div></div>';
    }
    function setHero(id, d) {
      var x = items[id], el = document.getElementById('ml-hero'); if (!x || !el) return;
      var had = Nav.current(), hadId = had && had.id, at = focusAt(el);
      d = d || detailsOf[id]; if (d) detailsOf[id] = d;   // a title seen again is drawn whole at once
      heroId = id; settled(); patchInto(el, heroHtml(x, d), 1); refocus(had, hadId, el, at);
      if (!d) laterDetails(x.c, function (dd) { if (heroId === id && document.getElementById('ml-hero')) setHero(id, dd); }); else clearTimeout(laterDetails.t);
    }
    /* "Episoade noi · de descărcat" (2026-12-19): the new episodes of every profile's series, so the household knows what to
     * put on the stick; each one leaves the row once it is there. OK opens the series' page. */
    function newRow() {
      var all = NewEps.all().slice(0, 30); if (!all.length) return '';
      var names = {}; profilesCache.forEach(function (p) { names[p.profileId] = p.name; });
      return '<div class="row-block" data-vis="170"><div class="rowname">' + esc(T.neRow) + ' <small>' + all.length + ' · ' + esc(T.neRowHint) + '</small></div><div class="row"><div class="row-track">' +
        all.map(function (x) {
          var m = x.listId ? null : Meta.get(x.key), who = x.followers.map(function (id) { return names[id]; }).filter(Boolean);
          var whoText = who.length > 1 ? who.slice(0, -1).join(', ') + T.neAnd + who[who.length - 1] : who[0] || '';
          // a series of the list (not on the stick): OK opens its page in the list; one on the stick: its page there
          var open = x.listId ? 'data-rec="' + esc(x.listId) + '"' : 'data-title="' + esc(x.key) + '"';
          var art = x.listId ? recImg(x.poster) : m && m.poster ? Meta.img(m.poster) : '';
          return '<div class="card nep" data-f data-id="ln:' + esc(x.id) + '" ' + open + '><div class="art-box">' + ph(x.title, x.key) + art +
            '<span class="newb">' + esc(T.neNew) + '</span><span class="date">' + esc(x.label) + '</span><span class="nedl">' + Icon.x('download') + ' ' + esc(T.neToDownload) + '</span></div>' +
            '<div class="cap"><b>' + esc(x.title) + '</b> · ' + esc(x.label) + '</div><div class="cap2">' + esc(airedText(x.at) + (whoText ? ' · ' + (x.listId ? T.neListOf : T.neFollowedBy).replace('{names}', whoText) : '')) + '</div></div>';
        }).join('') + '</div></div></div>';
    }
    function draw() {
      var list = Recs.list(pid), body = '';
      items = {}; list.forEach(function (x) { items[x.c.id] = x; Recs.find(pid, x.c.id); });
      heroFollow = null;
      if (!list.length) body = '<div style="height:150px"></div>' + newRow() + '<div class="rec-msg">' + esc(T.listEmpty) + '</div>';
      else {
        var rem = Nav.remembered('mylist'), first = rem && /:/.test(rem) ? rem.split(':').slice(1).join(':') : null;
        heroId = first && items[first] ? first : list[0].c.id;
        body = heroHtml(items[heroId]) + newRow();
        ['movie', 'show', 'anime'].forEach(function (k) {
          var mine = list.filter(function (x) { return x.c.kind === k; }); if (!mine.length) return;
          body += '<div class="row-block" data-vis="170"><div class="rowname">' + esc(kindName(k)) + ' <small>' + mine.length + '</small></div><div class="row"><div class="row-track" data-grow="l' + k + '">' +
            growList('l' + k, 'mylist', mine, function (x) { return 'l' + k + ':' + x.c.id; }, function (x) {
              return '<div class="card rec" data-f data-onfocus="1" data-id="l' + k + ':' + esc(x.c.id) + '" data-rec="' + esc(x.c.id) + '"><div class="art-box">' + ph(x.c.name, x.c.id) + recImg(x.c.poster) + newBadge(HH.neweps.LIST + x.c.id) + '</div>' +
                '<div class="cap">' + esc(x.c.name) + '</div><div class="cap2">' + esc(whenAdded(x.at)) + '</div></div>';
            }, 12) + '</div></div></div>';
        });
      }
      screenEl.innerHTML = '<div class="home mylist"><div class="scroll" id="ml-scroll">' + body + '<div style="height:120px"></div></div>' + topbarHtml('mylist') + '</div>';
      markKids(document.getElementById('ml-hero'), 1);
      var homeEl = screenEl.firstChild, sc = document.getElementById('ml-scroll');
      sc.onglide = function (y) { homeEl.classList.toggle('scrolled', y > 140); };
      bindTopbar('mylist');
      homeEl.onclick = function (ev) {
        var el = ev.target.closest && ev.target.closest('[data-act], [data-rec], [data-title]'); if (!el) return;
        if (el.hasAttribute('data-title')) { if (Data.lib().titles[el.dataset.title]) { Nav.remember('mylist'); go('detail', { key: el.dataset.title }); } return; }
        if (el.hasAttribute('data-rec')) { Nav.remember('mylist'); go('rec', { id: el.dataset.rec, from: 'mylist' }); return; }
        if (el.dataset.act === 'trailer') { openTrailer(el.getAttribute('data-yt')); return; }
        var x = items[heroId]; if (!x) return;
        if (el.dataset.act === 'more') { Nav.remember('mylist'); go('rec', { id: x.c.id, from: 'mylist' }); return; }
        if (el.dataset.act === 'remove') {
          Recs.removeFromList(pid, x.c.id); toast(T.removedFromList.replace('{name}', x.c.name));
          Nav.forget('mylist'); draw(); Nav.first();
        }
      };
      homeEl.onmouseover = function (ev) { var el = ev.target.closest && ev.target.closest('[data-rec]'); if (el && heroFollow && document.body.classList.contains('pointer')) heroFollow(el.dataset.rec); };
      if (list.length) heroFollow = function (id) { clearTimeout(heroFollow.t); if (id === heroId || !items[id]) return; heroFollow.t = setTimeout(function () { setHero(id); }, 120); };
      if (heroId && items[heroId]) laterDetails(items[heroId].c, function (d) { if (document.getElementById('ml-hero') && heroId) setHero(heroId, d); });
    }
    function sig() { return Recs.list(pid).map(function (x) { return x.c.id + '@' + x.at; }).join(','); }
    draw();
    mylistRedraw = function () { if (stack[stack.length - 1] !== here || Player.isOpen() || bellUp()) return; settled(); Nav.remember('mylist'); draw(); Nav.restore('mylist'); };
    // the list as the stick has it (another TV or the phone may have changed it), titles kept with their Romanian
    // names before 0.3.14 named in English: drawn again only if something changed
    var before = sig();
    Recs.load(pid).then(function () {
      if (stack[stack.length - 1] === here && !Player.isOpen()) return Recs.englishNames(pid);
    }).then(function () {
      if (stack[stack.length - 1] !== here || Player.isOpen() || sig() === before) return;
      whenQuiet(function () { if (stack[stack.length - 1] !== here || Player.isOpen()) return; settled(); Nav.remember('mylist'); draw(); Nav.restore('mylist'); updateListCount(); });
    });
  };

  /* "Cinema Craiova": the showtimes of one film, a day at a time (the day in focus), each cinema with its formats and
   * hours (the ones gone by are dimmed). Trailer, the list and the page with the cast are at the top. */
  SCREENS.cinema = function (params) {
    if (!profile) return back();
    var pid = profile.profileId, c = Cine.film(params.id), here = stack[stack.length - 1], day = params.day || null, d = null;
    heroFollow = null;
    if (!c) return Recs.find(pid, params.id) ? go('rec', params, true) : back();
    var stick = Recs.stickCheck()(c);
    function timesHtml(p) {
      if (!p) return '<div class="ct-none">' + esc(T.cineNoTimes) + '</div>';
      return p.cinemas.map(function (x) {
        return '<div class="ct-cin" data-id="ct-' + x.key + '"><div class="ct-name">' + cineDots([x.color]) + esc(x.name) + '</div><div class="ct-lines">' + x.lines.map(function (l) {
          return '<div class="ct-line"><span class="ct-f">' + esc(l.format) + '</span><span class="ct-t">' + l.times.map(function (t) { return '<b' + (t.past ? ' class="past"' : '') + '>' + t.t + '</b>'; }).join('') + '</span></div>';
        }).join('') + '</div></div>';
      }).join('');
    }
    /** A programme longer than the screen: its cinemas can take the focus, so the remote reaches the last one. */
    function reach() {
      var sc = document.getElementById('ct-scroll'), long = sc && sc.scrollHeight > sc.clientHeight + 4;
      Array.prototype.forEach.call(screenEl.querySelectorAll('.ct-cin'), function (el) { if (long) el.setAttribute('data-f', ''); else el.removeAttribute('data-f'); });
    }
    function draw() {
      var p = Cine.programme(c, day), inL = Recs.inList(pid, c.id), yt = (d && d.trailer) || c.yt; day = p ? p.day : null;
      screenEl.innerHTML = '<div class="home cine-page"><div class="scroll" id="ct-scroll"><div class="ct-poster">' + ph(c.name, c.id) + recImg(c.poster) + '</div><div class="ct-main"><h1>' + esc(c.name) + '</h1><div class="metaline">' + recMeta(c, d, true, 2) + '</div>' +
        '<div class="actions">' + (yt ? '<span class="btn play" data-f data-top data-first data-id="ct-trailer" id="ct-trailer">' + Icon.x('film') + ' ' + T.trailer + '</span>' : '') +
        (stick ? '<span class="btn sec" data-f data-top data-id="ct-open" id="ct-open">' + Icon.x('play') + ' ' + T.openOnStick + '</span>'
          : '<span class="btn sec" data-f data-top data-id="ct-list" id="ct-list">' + Icon.x(inL ? 'check' : 'plus') + ' ' + (inL ? T.removeFromList : T.addToList) + '</span>') +
        '<span class="btn sec" data-f data-top data-id="ct-about" id="ct-about">' + Icon.x('info') + ' ' + T.cineAbout + '</span></div>' +
        '<div class="ct-days" data-entry>' + (p ? p.days.map(function (x) { return '<span class="dchip' + (x.date === day ? ' sel' : '') + '" data-f data-top data-onfocus="1" data-id="cd-' + x.date + '" data-cday="' + x.date + '"' + (x.date === day ? ' data-first' : '') + '>' + esc(x.label) + '</span>'; }).join('') : '') + '</div>' +
        '<div id="ct-times">' + timesHtml(p) + '</div></div><div class="ct-upd">' + esc(Cine.updatedText(Cine.updatedAt())) + '</div></div>' + topbarHtml('discover') + '</div>';
      bindTopbar('discover'); reach();
      var tb = document.getElementById('ct-trailer'); if (tb) tb.onclick = function () { openTrailer(yt); };
      if (stick) document.getElementById('ct-open').onclick = function () { go('detail', { key: stick.key }); };
      else document.getElementById('ct-list').onclick = function () {
        if (Recs.inList(pid, c.id)) { Recs.removeFromList(pid, c.id); toast(T.removedFromList.replace('{name}', c.name)); }
        else { Recs.addToList(pid, c, params.via ? { t: 'disc', name: params.via } : null); toast(T.addedToList.replace('{name}', c.name)); }
        settled(); Nav.remember('cinema'); draw(); Nav.restore('cinema');
      };
      document.getElementById('ct-about').onclick = function () { go('rec', { id: c.id, from: 'cinema', via: params.via }); };
      bind('[data-cday]', function (el) { cineDay(el.dataset.cday); });
    }
    cineDay = function (x) {
      if (stack[stack.length - 1] !== here || x === day) return;
      var p = Cine.programme(c, x), box = document.getElementById('ct-times'); if (!p || !box) return;
      here.params.day = day = p.day;
      Array.prototype.forEach.call(screenEl.querySelectorAll('[data-cday]'), function (el) {
        var on = el.dataset.cday === day; el.classList.toggle('sel', on); if (on) el.setAttribute('data-first', ''); else el.removeAttribute('data-first');
      });
      box.innerHTML = timesHtml(p); reach();
    };
    Recs.know(c); draw();
    if (!c.yt) Recs.details(c).then(function (x) {   // only the trailer is missing: TMDB's
      if (!x || !x.trailer || stack[stack.length - 1] !== here || Player.isOpen()) return;
      d = x; settled(); Nav.remember('cinema'); draw(); Nav.restore('cinema');
    }, function () {});
  };

  /* A suggestion's page ("Mai multe"): what TMDB/AniList know about it, and titles like it. */
  SCREENS.rec = function (params) {
    if (!profile) return back();
    var pid = profile.profileId, c = Cine.join(Recs.find(pid, params.id)) || Cine.film(params.id), here = stack[stack.length - 1];   // a film in cinemas: with its rating and where it plays
    heroFollow = null;
    if (!c) return back();
    var stickTitle = Recs.stickCheck()(c), addFrom = params.via ? { t: 'disc', name: params.via } : params.q ? { t: 'search', name: params.q } : becauseOf(c, params.parent);
    function draw(d, failed) {
      var x = d || c, inL = Recs.inList(pid, c.id), img = x.backdrop || x.poster, lines = [];
      if (d && d.directors && d.directors.length) lines.push('<b>' + T.director + '</b>' + esc(d.directors.join(', ')));
      if (d && d.creators && d.creators.length) lines.push('<b>' + T.createdBy + '</b>' + esc(d.creators.join(', ')));
      if (d && d.studios && d.studios.length) lines.push('<b>' + T.studio + '</b>' + esc(d.studios.join(', ')));
      if (d && d.cast && d.cast.length) lines.push('<b>' + T.starring + '</b>' + esc(d.cast.join(', ')));
      if (d && d.collection) lines.push('<b>' + T.partOf + '</b>' + esc(d.collection));
      var html = '<div class="detail rec-detail"><div class="scroll" id="rec-scroll"><div class="detail-bd">' + (img ? recImg(img) : '<div class="ph" style="background:linear-gradient(120deg,hsl(' + hue(c.id) + ',40%,22%),#000)"></div>') + '<div class="detail-fade"></div></div>' +
        (x.poster && x.backdrop ? '<div class="rec-poster">' + recImg(x.poster) + '</div>' : '') +
        '<div class="detail-head" style="position:relative">' + (stickTitle ? '<span class="tag ok">' + T.onStickTag + '</span>' : '<span class="tag">' + T.notOnStick + '</span>') +
        '<h1>' + esc((d && d.name) || c.name) + '</h1><div class="metaline">' + recMeta(c, d) + '</div>' + whyChips(c) +
        '<div class="blurb">' + esc(blurbOf(c, d)) + '</div>' + cineBox(c) + whereBox(d) +
        (lines.length ? '<div class="crew">' + lines.join('<br>') + '</div>' : !d ? '<div class="crew muted">' + (failed ? T.detailsFailed : T.loadingDetails) + '</div>' : '') +
        (stickTitle ? '<div class="actions"><span class="btn play" data-f data-top data-first data-id="rc-open" id="rc-open">' + Icon.x('play') + ' ' + T.openOnStick + '</span>' + trailerBtn('rc-trailer', d && d.trailer) + '</div></div>'
          : '<div class="actions"><span class="btn play" data-f data-top data-first data-id="rc-list" id="rc-list">' + Icon.x(inL ? 'close' : 'plus') + ' ' + (inL ? T.removeFromList : T.addToList) + '</span>' + trailerBtn('rc-trailer', d && d.trailer) +
            '<span class="btn ghost" data-f data-top data-id="rc-nope" id="rc-nope">' + Icon.x('nope') + ' ' + T.notInterested + '</span></div></div>');
      if (d && d.seasons && d.seasons.length) html += '<div class="rseasons">' + d.seasons.map(function (s) {
        return '<div class="rseason"><b>' + T.season + ' ' + s.n + '</b>' + [s.year, s.eps + ' ' + T.epsShort, s.vote ? '★ ' + (LANG === 'en' ? s.vote.toFixed(1) : s.vote.toFixed(1).replace('.', ',')) : ''].filter(Boolean).join(' • ') + '</div>';
      }).join('') + '</div>';
      var sim = (d && d.similar) || [];
      if (sim.length) {
        var ex = Recs.excluder(pid); sim = sim.filter(function (s) { return !ex(s) && s.id !== c.id; });
      }
      if (sim.length) html += '<div class="rowname">' + T.similar + '</div><div class="row"><div class="row-track" data-grow="sim">' + growList('sim', 'rec', sim, function (s) { return 'sim:' + s.id; }, function (s) { return recCard(s, 'sim', pid); }, 12) + '</div></div>';
      html += (d && d.where ? '<div class="attrib">' + T.whereAttrib + '</div>' : '') + '<div style="height:80px"></div></div></div>';
      screenEl.innerHTML = html;
      if (stickTitle) { document.getElementById('rc-open').onclick = function () { if (d && d.trailer && !trailerOf[stickTitle.key]) trailerOf[stickTitle.key] = d.trailer; go('detail', { key: stickTitle.key }); }; }
      else {
        document.getElementById('rc-list').onclick = function () {
          if (Recs.inList(pid, c.id)) { Recs.removeFromList(pid, c.id); toast(T.removedFromList.replace('{name}', c.name)); }
          else { Recs.addToList(pid, c, addFrom); toast(T.addedToList.replace('{name}', c.name)); }
          Nav.remember('rec'); draw(d, failed); Nav.restore('rec');
        };
        document.getElementById('rc-nope').onclick = function () { Recs.nope(pid, c); toast(T.nopeDone.replace('{name}', c.name)); back(); };
      }
      var tb = document.getElementById('rc-trailer'); if (tb) tb.onclick = function () { openTrailer(d.trailer); };
      var track = screenEl.querySelector('[data-grow="sim"]');
      if (track) track.onclick = function (ev) { var el = ev.target.closest && ev.target.closest('[data-rec]'); if (el) { Nav.remember('rec'); go('rec', { id: el.dataset.rec, from: 'similar', parent: c.name }); } };
    }
    draw(null);
    Recs.details(c).then(function (d) {
      if (stack[stack.length - 1] !== here || Player.isOpen()) return;
      Nav.remember('rec'); draw(d); Nav.restore('rec');
    }, function (e) {
      Diag.log('warn', 'suggestion page: ' + e.message);
      if (stack[stack.length - 1] === here && !Player.isOpen()) { Nav.remember('rec'); draw(null, true); Nav.restore('rec'); }
    });
  };

  // ---------- "Caută" (2026-12-13, variant B: the magnifier at the top, next to the profile) ----------
  /* Letters on the screen (arrows and OK), or the remote's number keys / a USB keyboard. What is on the stick shows at
   * once; what TMDB has (not on the stick) a moment after the typing stops, with the service it is on in Romania.
   * The text stays in the page's params, so coming back from a title shows the same results with the focus where it was. */
  var SR_KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split(''), SR_WAIT_MS = 450;
  function cssq(s) { return String(s).replace(/["\\]/g, '\\$&'); }   // a value inside [attr="…"]
  var searchKey = null;   // set while the search page is shown: the remote's keys type there
  SCREENS.search = function (params) {
    if (!profile) return back();
    var pid = profile.profileId, here = stack[stack.length - 1], timer = null, gen = 0, failed = null;   // failed: TMDB's last answer when it could not be reached (not kept)
    heroFollow = null;
    params.q = HH.search.clean(params.q || '');
    function q() { return params.q; }
    function kindText(kind, year) { return (kind === 'anime' ? T.srAnime : kind === 'movie' ? T.srFilm : T.srSeries) + (year ? ' · ' + year : ''); }
    function stickCard(t) {
      var m = Meta.get(t.key), p = progressOf(t);
      return '<div class="card" data-f data-id="ss:' + esc(t.key) + '" data-title="' + esc(t.key) + '"><div class="art-box">' + ph(t.title, t.key) +
        (m && m.poster ? Meta.img(m.poster) : '') + '<span class="sr-stick">' + Icon.x('play') + ' ' + T.srOnStick + '</span>' + (p ? bar(p) : '') + '</div>' +
        '<div class="cap">' + esc(t.title) + '</div><div class="cap2">' + esc(kindText(Meta.kindOf(t), (m && m.year) || t.year)) + '</div></div>';
    }
    function provBadge(w) {
      if (!w) return '';
      var p = w.key && HH.discover.provider(w.key);
      return '<span class="sr-prov"><i style="background:' + (p ? p.color : '#9aa3b5') + '"></i>' + esc(w.name) + '</span>';
    }
    function netCard(c, row) {
      return '<div class="card rec" data-f data-id="' + row + ':' + esc(c.id) + '" data-rec="' + esc(c.id) + '"><div class="art-box">' + ph(c.name, c.id) + recImg(c.poster) +
        (Recs.inList(pid, c.id) ? '<span class="inlist">' + Icon.x('check') + ' ' + T.inList + '</span>' : '') + provBadge(Find.whereKnown(c.id)) + '</div>' +
        '<div class="cap">' + esc(c.name) + '</div><div class="cap2">' + esc(kindText(c.kind, c.year)) + '</div></div>';
    }
    function section(title, hint, cards, empty) {
      return '<div class="sr-sec"><div class="sr-h">' + esc(title) + (hint ? ' <small>' + esc(hint) + '</small>' : '') + '</div>' +
        (cards ? '<div class="row sr-row"><div class="row-track">' + cards + '</div></div>' : '<div class="sr-empty">' + esc(empty || '') + '</div>') + '</div>';
    }
    function problemText(p) { return p.badKey ? T.srBadKey : p.noKey ? T.srNoKey : p.keyUnread ? T.srKeyUnread : p.offline ? T.srOffline : ''; }
    /** The right side: the last searches and what is popular (nothing typed), else the stick's titles and TMDB's. */
    function resultsHtml() {
      var text = q().replace(/\s+$/, '');
      if (!HH.search.norm(text)) {
        var recent = Find.recent(pid), pop = Find.trendingKnown(), out = '';
        if (recent.length) out += '<div class="sr-sec"><div class="sr-h">' + T.srRecent + '</div><div class="sr-chips">' + recent.map(function (r, i) {
          return '<span class="dchip" data-f data-id="sr:' + i + '" data-recent="' + esc(r) + '">' + Icon.x('search') + ' ' + esc(r) + '</span>';
        }).join('') + '</div></div>';
        if (pop && pop.length) out += section(T.srPopular, '', pop.map(function (c) { return netCard(c, 'sp'); }).join(''));
        return out || '<div class="sr-empty">' + esc(T.srHint) + '</div>';
      }
      var st = Find.stick(text, 24), net = Find.cached(text) || (failed && failed.text === text ? failed.res : null), out2 = '';
      out2 += section(T.srOnStick, st.length ? (st.length === 1 ? T.srCount1 : T.srCountN.replace('{n}', st.length)) + ' · ' + T.srOnStickHint : '',
        st.map(function (x) { return stickCard(x.t); }).join(''), T.srNothingStick.replace('{q}', text));
      var note = net ? problemText(net.problems || {}) : '';
      out2 += section(T.srNotOnStick, net && net.items.length ? T.srNotOnStickHint : '', net && net.items.length ? net.items.map(function (c) { return netCard(c, 'sn'); }).join('') : '',
        !net ? T.srLooking : note || T.srNothing.replace('{q}', text));
      return out2;
    }
    function fieldHtml() { return Icon.x('search') + (q() ? '<span class="sr-q">' + esc(q()) + '</span>' : '<span class="sr-ph">' + T.srType + '</span>') + '<span class="sr-cur"></span>'; }
    function draw() {
      var keys = SR_KEYS.map(function (k) { return '<span class="sr-k" data-f data-id="k:' + k + '" data-key="' + k + '">' + k.toUpperCase() + '</span>'; }).join('') +
        '<span class="sr-k w2" data-f data-id="k:space" data-key=" ">' + T.srSpace + '</span>' +
        '<span class="sr-k w2" data-f data-id="k:del" data-key="del">' + Icon.x('backspace') + ' ' + T.srDel + '</span>' +
        '<span class="sr-k w2" data-f data-id="k:clear" data-key="clear">' + T.srClear + '</span>';
      screenEl.innerHTML = '<div class="home search"><div class="sr-left" data-zone><div class="sr-field" id="sr-field">' + fieldHtml() + '</div><div class="sr-kb">' + keys + '</div>' +
        '<div class="sr-hint">' + esc(T.srHint) + '</div></div><div class="sr-res" id="sr-res" data-zone>' + resultsHtml() + '</div>' + topbarHtml('search') + '</div>';
      bindTopbar('search');
      screenEl.firstChild.onclick = function (ev) {
        var el = ev.target.closest && ev.target.closest('[data-key], [data-title], [data-rec], [data-recent]'); if (!el) return;
        if (el.hasAttribute('data-key')) { type(el.getAttribute('data-key')); return; }
        if (el.hasAttribute('data-recent')) { params.q = HH.search.clean(el.getAttribute('data-recent')); changed(); Nav.focus(screenEl.querySelector('[data-id="k:' + cssq(params.q.slice(-1).toLowerCase() || 'a') + '"]') || screenEl.querySelector('.sr-k')); return; }
        if (HH.search.norm(q())) Find.remember(pid, q());
        Nav.remember('search');
        if (el.hasAttribute('data-title')) go('detail', { key: el.dataset.title });
        else go('rec', HH.search.norm(q()) ? { id: el.dataset.rec, q: q().replace(/\s+$/, '') } : { id: el.dataset.rec });
      };
    }
    /** Draws the results again, keeping the focus on the same card (or the first one of its row) when it was there. */
    function showResults() {
      var box = document.getElementById('sr-res'); if (!box || stack[stack.length - 1] !== here || Player.isOpen()) return;
      var cur = Nav.current(), inside = cur && box.contains(cur), id = inside && cur.getAttribute('data-id');
      box.innerHTML = resultsHtml();
      if (inside) Nav.focus(box.querySelector('[data-id="' + cssq(id) + '"]') || box.querySelector('[data-f]') || screenEl.querySelector('[data-id="k:a"]'), { noScroll: false });
      askWhere();
    }
    /** The service of the first titles from TMDB, put on their cards as the answers come (three at a time). */
    function askWhere() {
      var g = gen, many = HH.search.norm(q()) ? 12 : 6, todo = Array.prototype.map.call(document.querySelectorAll('#sr-res [data-rec]'), function (el) { return el.getAttribute('data-rec'); })
        .filter(function (id, i, a) { return a.indexOf(id) === i && Find.whereKnown(id) === undefined; }).slice(0, many);   // the popular ones: the first 6
      var i = 0;
      function next() {
        if (i >= todo.length || g !== gen || stack[stack.length - 1] !== here || Player.isOpen()) return Promise.resolve();
        var id = todo[i++], c = Recs.find(pid, id); if (!c) return next();
        return Find.where(c).then(function (w) {
          if (g !== gen || !w) return;
          Array.prototype.forEach.call(document.querySelectorAll('#sr-res [data-rec="' + cssq(id) + '"] .art-box'), function (b) { if (!b.querySelector('.sr-prov')) b.insertAdjacentHTML('beforeend', provBadge(w)); });
        }, function () {}).then(next);
      }
      next(); next(); next();
    }
    function changed() {
      gen++; clearTimeout(timer);
      var f = document.getElementById('sr-field'); if (f) f.innerHTML = fieldHtml();
      showResults();
      var text = q().replace(/\s+$/, ''), g = gen;
      if (HH.search.norm(text) && !Find.cached(text)) timer = setTimeout(function () {
        if (g !== gen || Player.isOpen()) return;
        Find.net(text).then(function (res) { if (g !== gen) return; failed = Find.cached(text) ? null : { text: text, res: res }; showResults(); });
      }, SR_WAIT_MS);
    }
    function type(k) {
      var cur = q();
      if (k === 'del') params.q = cur.slice(0, -1);
      else if (k === 'clear') params.q = '';
      else if (k === ' ') { if (cur && !/ $/.test(cur)) params.q = cur + ' '; }
      else if (cur.length < HH.search.MAX_QUERY) params.q = cur + k;
      if (params.q !== cur) changed();
    }
    searchKey = function (e) {
      var c = e.keyCode;
      if (c >= 48 && c <= 57) type(String(c - 48));
      else if (c >= 96 && c <= 105) type(String(c - 96));
      else if (c >= 65 && c <= 90 && !e.ctrlKey && !e.altKey && !e.metaKey) type(String.fromCharCode(c + 32));
      else if (c === 32) type(' ');
      else if (c === Nav.KEY.BACKSPACE && q()) type('del');
      else return false;
      return true;
    };
    draw();
    var text0 = q().replace(/\s+$/, '');
    if (HH.search.norm(text0) && !Find.cached(text0)) changed();   // came back after the answers were forgotten
    else askWhere();
    if (!HH.search.norm(text0) && !Find.trendingKnown()) Find.trending().then(function () { if (!HH.search.norm(q())) showResults(); });
  };

  SCREENS.correct = function (params) {
    var e = Data.lib().byItem[params.itemId], p = e.parsed;
    screenEl.innerHTML = '<div class="page"><h1>' + T.correct + '</h1><p>' + esc(e.fileName) + '</p><div class="form">' +
      '<label>' + T.kind + '</label><div>' + ['movie', 'show', 'anime'].map(function (k) { return '<span class="btn' + (e.kind === k ? ' primary' : '') + '" data-f data-kind="' + k + '">' + ({ movie: T.movies, show: T.shows, anime: T.anime })[k] + '</span>'; }).join('') + '</div>' +
      '<label>' + T.titleL + '</label><input class="input" data-f id="c-title" value="' + esc(p.title) + '"><label>' + T.year + '</label><input class="input" data-f id="c-year" value="' + esc(p.year || '') + '">' +
      '<label>' + T.season + '</label><input class="input" data-f id="c-season" value="' + esc(p.season || '') + '"><label>' + T.episodesL + '</label><input class="input" data-f id="c-eps" value="' + esc(p.episodes ? p.episodes.join('-') : '') + '">' +
      '<label>' + T.absoluteL + '</label><input class="input" data-f id="c-abs" value="' + esc(p.absolute || '') + '"></div>' +
      '<p class="muted">' + T.correctionNote + '</p><span class="btn primary" data-f id="c-ok">' + T.save + '</span><span class="btn" data-f id="c-cancel">' + T.cancel + '</span></div>';
    var kind = e.kind;
    bind('[data-kind]', function (el) { kind = el.dataset.kind; Array.prototype.forEach.call(screenEl.querySelectorAll('[data-kind]'), function (x) { x.classList.toggle('primary', x === el); }); });
    document.getElementById('c-cancel').onclick = function () { back(); };
    document.getElementById('c-ok').onclick = function () {
      var eps = val('c-eps'), m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(eps), list = null;
      if (m) { list = []; for (var i = +m[1]; i <= +(m[2] || m[1]); i++) list.push(i); }
      Data.saveCorrection(e.itemId, { kind: kind, title: val('c-title'), year: +val('c-year') || null, season: +val('c-season') || null, episodes: list, absolute: +val('c-abs') || null })
        .then(function () { toast('✓'); stack.pop(); stack.pop(); go('detail', { key: Data.lib().byItem[e.itemId].titleKey }); }, function (er) { toast(T.offline + ': ' + er.message); });
    };
  };

  SCREENS.diag = function () {
    screenEl.innerHTML = '<div class="page"><h1>' + T.diagnostics + '</h1><div id="d-info" class="muted">…</div>' +
      '<div style="margin:18px 0"><span class="btn" data-f id="x-play">' + T.xPlay + '</span><span class="btn" data-f id="x-create">' + T.xCreate + '</span><span class="btn" data-f id="x-answer">' + T.xAnswer + '</span><span class="btn" data-f id="x-verify">' + T.xVerify + '</span>' +
      '<span class="btn" data-f id="x-rename">' + T.xRename + '</span><span class="btn" data-f id="x-report">' + T.xReport + '</span><span class="btn" data-f id="x-render">' + T.subtitles + ': ' + esc(S.subtitleRenderer || 'auto') + '</span><span class="btn" data-f id="x-setup">' + T.settings + '</span></div>' +
      '<div class="form" style="margin-bottom:14px"><label>' + T.xCode + '</label><input class="input" data-f id="x-code" value="' + esc(Data.lsGet('hh.probeCode', '')) + '"></div>' +
      '<div class="log" id="diag-log"></div></div>';
    Diag.render(document.getElementById('diag-log'));
    Diag.info().then(function (i) {
      var s = i.sys || {}, v = i.svc || {}, box = document.getElementById('d-info');
      if (box) box.innerHTML = 'Model: <b>' + esc(s.modelName || '?') + '</b> · firmware ' + esc(s.firmwareVersion || '?') + ' · webOS SDK ' + esc(s.sdkVersion || '?') + ' · Chromium ' + esc(s.chromium || '?') +
        '<br>' + T.jsService + ': ' + (v.error ? '<span class="bad">' + esc(v.error) + '</span>' : 'Node ' + esc(v.node) + ' · v' + esc(v.version)) + ' · ' + T.deviceId + ' ' + esc(S.deviceId) + ' · ' + T.pendingSaves + ': ' + Data.pendingCount();
      Diag.log('info', 'TV ' + (s.modelName || '?') + ' fw ' + (s.firmwareVersion || '?') + ' sdk ' + (s.sdkVersion || '?') + ' chromium ' + (s.chromium || '?') + ' / service node ' + (v.node || v.error));
    });
    var codeEl = function () { return val('x-code').toUpperCase(); };
    document.getElementById('x-create').onclick = function () { HH.probe.create(Data.store, S.deviceLabel || S.deviceId).then(function (r) { if (r.code) { Data.lsSet('hh.probeCode', r.code); document.getElementById('x-code').value = r.code; Diag.log('ok', 'Probe record created. Code ' + r.code + ' – open Diagnostics on another device and answer it.'); } else Diag.log('bad', 'Probe create failed: ' + r.error + ' ' + JSON.stringify(r.log)); }); };
    document.getElementById('x-answer').onclick = function () { HH.probe.answer(Data.store, codeEl(), S.deviceLabel || S.deviceId).then(function (r) { Diag.log(r.ok ? 'ok' : 'bad', 'Probe answer ' + codeEl() + ': ' + (r.ok ? 'read + update OK' : r.error) + ' ' + JSON.stringify(r.log)); }); };
    document.getElementById('x-verify').onclick = function () { HH.probe.verify(Data.store, Data.adapter, codeEl()).then(function (r) { Diag.log(r.ok ? 'ok' : 'bad', 'Probe verify ' + codeEl() + ': ' + (r.ok ? 'update from "' + r.answeredBy + '" visible, record cleaned up' : r.error)); }); };
    document.getElementById('x-rename').onclick = function () { HH.probe.renameSemantics(Data.adapter, 'HouseholdPlayer/v1/probe').then(function (r) { Diag.log('info', 'Rename onto existing: ' + JSON.stringify(r)); }); };
    document.getElementById('x-report').onclick = function () { Diag.saveReport().catch(function (e) { Diag.log('bad', 'report save failed: ' + e.message); }); };
    document.getElementById('x-setup').onclick = function () { go('setup'); };
    document.getElementById('x-render').onclick = function () { var o = ['auto', 'track', 'overlay']; S.subtitleRenderer = o[(o.indexOf(S.subtitleRenderer || 'auto') + 1) % 3]; Data.saveSettings(); document.getElementById('x-render').textContent = T.subtitles + ': ' + S.subtitleRenderer; };
    document.getElementById('x-play').onclick = function () {
      Diag.log('info', 'Browsing ContentDirectory for one video…');
      Data.walkDlna().then(function (items) {
        var it = items[0]; if (!it) return Diag.log('bad', 'No video item returned by the media server');
        Diag.log('ok', 'Item "' + it.title + '" ' + it.mime + ' ' + it.size + ' bytes → ' + it.url);
        var e = { itemId: 'dlnatest', fileName: it.title, dlna: { url: it.url, mime: it.mime, captions: it.captions }, size: it.size, durationMs: it.durationMs, subs: [], titleKey: '' };
        return Luna.svc('fingerprintUrl', { url: it.url, size: it.size }).then(function (r) { e.itemId = r.itemId; Diag.log('ok', 'Range ' + r.rangeStatus.join('/') + ' · media id ' + r.itemId); })
          .catch(function (er) { Diag.log('warn', 'Range/fingerprint: ' + er.message); })
          .then(function () { Player.open(e, profile || { profileId: 'diagnostic', name: 'diag' }, { mode: 'resume', title: it.title }); });
      });
    };
  };

  // New artwork redraws the screen, but never while the remote is in use: that waits until 2.5 s without a key press.
  var lastKey = 0, artTimer = null;
  document.addEventListener('keydown', function () { lastKey = Date.now(); }, true);
  function artworkChanged() {
    clearTimeout(artTimer);
    var quiet = Date.now() - lastKey;
    if (quiet < 2500) { artTimer = setTimeout(artworkChanged, 2500 - quiet); return; }
    var top = stack[stack.length - 1]; if (!top || Player.isOpen()) return;
    if (top.name === 'home' && homeRedraw) homeRedraw();
    else if (top.name === 'detail') { Nav.remember('detail'); render(true); }
  }
  Meta.onChange(artworkChanged);

  // ---------- screensaver of the menus (saver.js) ----------
  // Not in the player (it has its own pause screen), not on the setup/diagnostic pages, not while typing.
  Saver.allow(function () {
    var top = stack[stack.length - 1], a = document.activeElement;
    return !!top && !Player.isOpen() && !/^(setup|correct|diag)$/.test(top.name) && !(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'));
  });
  function saverVote(v) { var x = (Math.round(v * 10) / 10).toFixed(1); return window.LANG === 'en' ? x : x.replace('.', ','); }
  /** The pictures of the saver: 'lib' the titles of the stick, 'cw' the profile's "Continuă vizionarea", 'disc' what is new
   *  or popular on the services (the answers "Descoperă" keeps; titles already on the stick are left out). */
  Saver.source(function (kind) {
    var lib = Data.lib(), top = stack[stack.length - 1];
    if (kind === 'lib') return Object.keys(lib.titles).map(function (k) {
      var t = lib.titles[k], m = Meta.get(k); if (!m || !(m.backdrop || m.poster)) return null;
      var dk = Meta.kindOf(t), n = t.entries.length;
      var meta = [dk === 'anime' ? T.anime : dk === 'movie' ? T.saverFilm : T.saverSeries, Meta.years(t), dk !== 'movie' ? n + (n === 1 ? T.episode : T.episodesN) + T.saverOnStickSuffix : ''];
      return { id: 'lib:' + k, kind: 'lib', own: true, bg: m.backdrop || null, poster: m.poster || null, lbl: T.saverOnStick, title: t.title,
        meta: esc(meta.filter(Boolean).join(' · ')) };
    }).filter(Boolean);
    if (kind === 'cw') {
      if (!profile || !top || top.name === 'profiles') return [];
      return continueRow(lib, progress, 8).map(function (r) {
        var e = lib.byItem[r.itemId]; if (!e) return null;
        var t = lib.titles[e.titleKey], m = Meta.get(e.titleKey), ep = Meta.episode(e), bg = (m && m.backdrop) || (ep && ep.still) || null;
        if (!t || !(bg || (m && m.poster))) return null;
        var el = e.kind !== 'movie' ? '<b>' + esc(HH.library.episodeLabel(e)) + '</b>' : '', next = r.upNext && r.positionMs < 5000;
        var mins = Math.max(1, Math.round(((r.durationMs || 0) - (r.positionMs || 0)) / 60000));
        var meta = next ? (el ? T.saverNext.replace('{ep}', el) : '') : r.durationMs ? (el ? T.saverLeft : T.saverLeftMovie).replace('{n}', '<b>' + mins + ' min</b>').replace('{ep}', el) : el;
        return { id: 'cw:' + e.itemId, kind: 'cw', own: true, bg: bg, poster: (m && m.poster) || null, lbl: T.saverContinue + ' · ' + profile.name, title: t.title,
          meta: meta, pct: !next && r.durationMs ? r.positionMs / r.durationMs : null };
      }).filter(Boolean);
    }
    if (kind === 'disc') {
      var D = HH.discover, out = [], seen = {}, onStick = Recs.stickCheck();
      var add = function (c, lbl, key) {
        var pr = c && D.provider(key); if (!pr || seen[c.id] || !(c.backdrop || c.poster) || onStick(c)) return; seen[c.id] = 1;
        var note = c.note === 'newSeries' ? T.saverNewSeries : c.note === 'newEpisodes' ? T.saverNewEps : '';
        var meta = [note || (c.type === 'movie' ? T.saverFilm : T.saverSeries), c.year, c.vote ? '★ ' + saverVote(c.vote) : ''];
        out.push({ id: 'disc:' + c.id, kind: 'disc', own: false, bg: c.backdrop || null, poster: c.poster || null, color: pr.color, lbl: lbl.replace('{p}', pr.name),
          title: c.name, meta: esc(meta.filter(Boolean).join(' · ')) });
      };
      var nw = Disc.cached('new');
      if (nw) nw.rows.forEach(function (r) { r.ids.slice(0, 12).forEach(function (id) { var c = nw.items[id]; add(c, T.saverNewOn, c && c.prov); }); });
      D.PROVIDERS.forEach(function (p) {
        var pg = Disc.cached(p.key); if (!pg) return;
        pg.rows.forEach(function (r) { if (r.name === 'popularOn') r.ids.slice(0, 8).forEach(function (id) { add(pg.items[id], T.saverPopularOn, p.key); }); });
      });
      return out;
    }
    return [];
  });
  /* While the saver is up, what "Descoperă" has not asked lately (new on the services, popular on one service in turn) is
   * asked quietly, at most once an hour; it stops at the first problem (no key, no internet) or when woken. */
  var saverAskedAt = 0, saverTurn = 0;
  Saver.on({ woke: function () { lastKey = Date.now(); },   // the key that woke it counts as the remote in use (no artwork redraw right away)
    started: function () {
    var top = stack[stack.length - 1];
    if (Date.now() - saverAskedAt < 3600e3 || (top && top.name === 'discover')) return;   // "Descoperă" open: it asks for its own
    saverAskedAt = Date.now();
    // "new on the services" and ONE service's page (its popular titles) per hour, in turn: the TV's storage is small
    var P = HH.discover.PROVIDERS, prov = P[saverTurn++ % P.length].key;
    var chips = ['new', prov].filter(function (k) { var c = Disc.cached(k); return !c || c.stale; });
    (function next() {
      var k = chips.shift(); if (!k || !Saver.isOn() || Player.isOpen()) return;
      Disc.load(k).then(function (out) { var p = out.problems || {}; if (!(p.noKey || p.badKey || p.keyUnread || p.offline)) next(); }, function () {});
    })();
  } });

  // ---------- keys ----------
  Nav.on('key', function (e) { return Player.onKey(e) || (!!searchKey && !Player.isOpen() && searchKey(e)); });
  Nav.on('back', function () { if (Player.isOpen() || (discPanel && discPanel())) return; if (!homeBack()) back(); });

  // ---------- boot ----------
  /** Draws the current screen again with fresh progress, keeping the focus where it was. */
  function refresh() {
    var top = stack[stack.length - 1]; if (!top || Player.isOpen()) return;
    afterPlay = true;
    if (top.name === 'home') { Nav.remember('home'); render(true); return; }   // home reads the progress itself
    if (top.name !== 'detail' || !profile) return;
    // the episode list shows what was just watched (it used to keep the old marks until the profile was opened again)
    var pid = profile.profileId;
    Data.progressFor(pid).then(function (p) {
      if (profile && profile.profileId === pid) { Recs.remember(pid, p, 2000); afterPlay = false; }   // the title just watched, for "Pentru tine"
      if (stack[stack.length - 1] !== top || Player.isOpen() || sameProgress(progress, p)) return;
      progress = p; Nav.remember('detail'); render(true);
    });
  }
  function sameProgress(a, b) {
    var ka = Object.keys(a || {}), kb = Object.keys(b || {});
    return ka.length === kb.length && ka.every(function (k) { return b[k] && a[k] && b[k].hlc === a[k].hlc; });
  }
  window.App = { go: go, back: back, toast: toast, titleFor: titleFor, refresh: refresh };
  // the launch: index.html's #intro zooms through the logo's play sign (css, html.intro-go) once its first frame is on screen
  // (two animation frames after the app is drawn), with the short sound (Setări › Sunet la pornire); then it goes away.
  // A restart after a language change starts quietly, without either.
  (function () {
    var el = document.getElementById('intro'), sign = document.getElementById('intro-play'); if (!el) return;
    function gone() { [el, sign].forEach(function (x) { if (x && x.parentNode) x.parentNode.removeChild(x); }); }
    var quiet = false; try { quiet = sessionStorage.getItem('hh.quietStart') === '1'; sessionStorage.removeItem('hh.quietStart'); } catch (e) {}
    if (quiet) return gone();
    var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); }, started = false;
    function go() {
      if (started) return; started = true;
      document.documentElement.className += ' intro-go';
      el.addEventListener('animationend', function (e) { if (e.target === el && e.animationName === 'hh-intro') gone(); }); setTimeout(gone, 3000);   // not the play sign's own
      if (S.introSound === false) return;
      try {
        var a = new Audio('snd/intro.m4a'); a.volume = 0.25;
        var p = a.play(); if (p && p.catch) p.catch(function (e) { Diag.log('warn', 'intro sound: ' + e.message); });
      } catch (e) { Diag.log('warn', 'intro sound: ' + e.message); }
    }
    raf(function () { raf(go); }); setTimeout(go, 1500);   // a TV that does not draw frames while hidden still starts
  })();
  // Opened again from the launcher while it was still running behind (Home, then the Filmoteca icon): the TV shows it only
  // after activate(). It never asked for that, so the app stayed hidden and the icon seemed to do nothing.
  document.addEventListener('webOSRelaunch', function () {
    var sys = window.webOSSystem && window.webOSSystem.activate ? window.webOSSystem : window.PalmSystem;
    try { if (sys && sys.activate) sys.activate(); } catch (err) { Diag.log('warn', 'activate failed: ' + err.message); }
    setTimeout(refresh, 300);   // what another device saved meanwhile
  });
  Luna.holdService();
  Data.flushLeftovers().catch(function () {});
  // the daily clean-up of the shared folder starts a while after the app opens, and pauses while a video starts or a scan runs
  setTimeout(function () {
    var ids = (profilesCache || []).map(function (p) { return p.profileId; }); if (profile && ids.indexOf(profile.profileId) < 0) ids.push(profile.profileId);
    Data.maintain(ids, function () { return scanning || (Player.isOpen() && Date.now() - Player.startedAt() < 60000); }).catch(function () {});
  }, 90000);
  setInterval(function () { if (Data.pendingCount()) Data.flushLeftovers().catch(function () {}); }, 20000);
  if (!S.dlna && !S.share) go('setup');
  else { Data.loadCorrections().catch(function () {}); go('profiles'); }
})();
