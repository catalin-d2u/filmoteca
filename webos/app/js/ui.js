/* Screens: setup, profile picker, home rows, detail, correction, diagnostics. */
(function () {
  'use strict';
  var HH = window.HH, S = Data.settings, screenEl = document.getElementById('screen');
  var stack = [], profile = null, progress = {}, profilesCache = Data.lsGet('hh.profiles', []);
  var AV = { fox: '🦊', owl: '🦉', cat: '🐱', panda: '🐼', robot: '🤖', rocket: '🚀', star: '⭐', wave: '🌊', leaf: '🍃', moon: '🌙' };

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function toast(msg, ms) { var t = document.getElementById('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.add('hidden'); }, ms || 3500); }
  function bind(sel, fn) { Array.prototype.forEach.call(screenEl.querySelectorAll(sel), function (el) { el.onclick = function () { fn(el); }; }); }
  function val(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }

  function go(name, params, replace) {
    if (stack.length) Nav.remember(stack[stack.length - 1].name);
    if (replace) stack.pop();
    stack.push({ name: name, params: params || {} });
    render();
  }
  function back(fromPlayer) {
    if (fromPlayer) { render(true); return; }
    if (stack.length <= 1) { if (window.webOS && webOS.platformBack) webOS.platformBack(); else if (window.PalmSystem && PalmSystem.platformBack) PalmSystem.platformBack(); return; }
    stack.pop(); render(true);
  }
  function render(restore) {
    var top = stack[stack.length - 1]; Nav.setLayer(null);
    SCREENS[top.name](top.params);
    if (restore) Nav.restore(top.name); else Nav.first();
  }
  function titleFor(entry) {
    var t = Data.lib().titles[entry.titleKey];
    if (!t || entry.kind === 'movie') return t ? t.title + (t.year ? ' (' + t.year + ')' : '') : entry.fileName;
    return t.title + ' · ' + HH.library.episodeLabel(entry);
  }
  function posterHtml(t, extra) {
    var h = hue(t.key), first = t.entries[0];
    var p = progressOf(t), meta = t.kind === 'movie' ? (t.year || '') : t.entries.length + ' ep.';
    return '<div class="poster" data-f data-id="' + esc(t.key) + '" data-title="' + esc(t.key) + '">' +
      '<div class="ph" style="background:linear-gradient(160deg,hsl(' + h + ',45%,32%),hsl(' + ((h + 40) % 360) + ',55%,14%))">' + esc(t.title) + '</div>' +
      (first.parsed.unmatched || (!t.year && t.kind === 'movie') ? '<span class="badge">' + T.unmatched + '</span>' : '') +
      '<div class="meta">' + esc(meta) + '</div>' + (p ? '<div class="pbar" style="width:' + p + '%"></div>' : '') + (extra || '') + '</div>';
  }
  function progressOf(t) {
    var best = null; t.entries.forEach(function (e) { var r = progress[e.itemId]; if (r && (!best || r.hlc > best.hlc)) best = r; });
    return best && !best.watched && best.durationMs ? Math.round(100 * best.positionMs / best.durationMs) : 0;
  }

  // ---------- screens ----------
  var SCREENS = {};
  SCREENS.setup = function () {
    var d = S.dlna || {}, sh = S.share || { proto: 'smb' };
    screenEl.innerHTML = '<div class="page scroll" style="padding:60px 96px"><div class="brand"><span class="dot"></span>' + T.appName + '</div><h1 style="margin-top:30px">' + T.setupTitle + '</h1>' +
      '<h2>' + T.mediaServer + '</h2><div id="servers"></div>' +
      '<div class="form"><label>URL descriere</label><input class="input" data-f id="dlna-loc" placeholder="http://192.168.0.1:8200/rootDesc.xml" value="' + esc(d.location || '') + '"></div>' +
      '<div style="margin-top:16px"><span class="btn" data-f id="b-disc">' + T.discover + '</span><span class="btn" data-f id="b-desc">Folosește URL-ul</span><span id="dlna-status" class="muted"></span></div>' +
      '<h2>' + T.share + '</h2><div class="form">' +
      '<label>Protocol</label><div><span class="btn' + (sh.proto !== 'ftp' ? ' primary' : '') + '" data-f id="p-smb">SMB</span><span class="btn' + (sh.proto === 'ftp' ? ' primary' : '') + '" data-f id="p-ftp">FTP (doar rețeaua locală)</span></div>' +
      '<label>Adresa routerului</label><input class="input" data-f id="sh-host" placeholder="192.168.0.1" value="' + esc(sh.host || '') + '">' +
      '<label>Nume partajare / volum</label><input class="input" data-f id="sh-share" placeholder="sda1" value="' + esc(sh.share || '') + '">' +
      '<label>Subfolder (opțional)</label><input class="input" data-f id="sh-root" placeholder="" value="' + esc(sh.root || '') + '">' +
      '<label>Utilizator</label><input class="input" data-f id="sh-user" value="' + esc(sh.username || '') + '">' +
      '<label>Parolă</label><input class="input" data-f id="sh-pass" type="password" value="' + esc(sh.password || '') + '">' +
      '<label>Numele acestui televizor</label><input class="input" data-f id="dev-label" placeholder="LG OLED sufragerie" value="' + esc(S.deviceLabel || '') + '">' +
      '</div><div style="margin-top:20px"><span class="btn" data-f id="b-test">' + T.testShare + '</span><span class="btn primary" data-f id="b-save">' + T.save + '</span>' + (stack.length > 1 ? '<span class="btn" data-f id="b-cancel">' + T.cancel + '</span>' : '') +
      '<span id="sh-status" class="muted"></span></div></div>';
    var proto = sh.proto || 'smb';
    function shareCfg() { return { proto: proto, host: val('sh-host'), share: val('sh-share'), root: val('sh-root'), username: val('sh-user'), password: document.getElementById('sh-pass').value, port: proto === 'ftp' ? 21 : 445 }; }
    function useLocation(loc) {
      document.getElementById('dlna-status').textContent = '…';
      return Luna.svc('describe', { location: loc }).then(function (r) {
        var cd = r.device.contentDirectory; if (!cd) throw new Error('fără ContentDirectory');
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
        document.getElementById('servers').innerHTML = list.map(function (x, i) { return '<span class="btn" data-f data-loc="' + esc(x.location) + '">' + esc(x.location) + '</span>'; }).join('') || '<p class="warn">Niciun server găsit automat. Introdu URL-ul de descriere (vezi ghidul: Probe-Router.ps1).</p>';
        bind('[data-loc]', function (el) { useLocation(el.dataset.loc); });
        st.textContent = '';
        if (list.length === 1) useLocation(list[0].location);
      }).catch(function (e) { st.innerHTML = '<span class="bad">Căutarea automată a eșuat: ' + esc(e.message) + '</span>'; Diag.log('bad', 'SSDP failed: ' + e.message); });
    };
    document.getElementById('b-desc').onclick = function () { useLocation(val('dlna-loc')); };
    document.getElementById('p-smb').onclick = function () { proto = 'smb'; document.getElementById('p-smb').classList.add('primary'); document.getElementById('p-ftp').classList.remove('primary'); };
    document.getElementById('p-ftp').onclick = function () { proto = 'ftp'; document.getElementById('p-ftp').classList.add('primary'); document.getElementById('p-smb').classList.remove('primary'); };
    document.getElementById('b-test').onclick = function () {
      var st = document.getElementById('sh-status'); st.textContent = '…';
      Luna.svc('shareTest', { cfg: shareCfg() }, 20000).then(function (r) { st.innerHTML = '<span class="ok">✓ ' + r.entries + ' elemente, ' + r.ms + ' ms</span>'; Diag.log('ok', 'share test ok (' + r.proto + ', ' + r.ms + ' ms)'); },
        function (e) { st.innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; Diag.log('bad', 'share test failed: ' + e.message); });
    };
    document.getElementById('b-save').onclick = function () {
      var c = shareCfg(); S.share = c.host ? c : null; S.deviceLabel = val('dev-label') || S.deviceLabel; Data.saveSettings();
      // Publish the DLNA description URL (no secrets) so iPhone/iPad can use it without multicast discovery.
      if (S.share && S.dlna) Data.store.put('config', 'dlna', { location: S.dlna.location, name: S.dlna.name || null }).catch(function () {});
      if (!S.dlna && !S.share) return toast('Configurează cel puțin serverul media.');
      stack = []; go('profiles');
    };
    var c = document.getElementById('b-cancel'); if (c) c.onclick = function () { back(); };
  };

  SCREENS.profiles = function () {
    function draw(list) {
      screenEl.innerHTML = '<div class="page"><div class="brand"><span class="dot"></span>' + T.appName + '</div><h1 style="text-align:center;margin-top:90px">' + T.whoIsWatching + '</h1><div class="profiles">' +
        list.map(function (p) { return '<div class="profile" data-f data-id="p-' + esc(p.profileId) + '" data-pid="' + esc(p.profileId) + '"><div class="avatar" style="background:' + esc(p.color) + '">' + (AV[p.avatar] || '🙂') + '</div>' + esc(p.name) + '</div>'; }).join('') +
        '<div class="profile" data-f data-id="p-new" id="p-new"><div class="avatar" style="background:#2a3142">＋</div>' + T.addProfile + '</div></div>' +
        '<div style="position:absolute;bottom:60px;left:96px"><span class="btn" data-f id="b-setup">' + T.settings + '</span><span class="btn" data-f id="b-diag">' + T.diagnostics + '</span>' + (Data.pendingCount() ? '<span class="muted">' + T.waiting + '</span>' : '') + '</div></div>';
      bind('[data-pid]', function (el) { profile = list.filter(function (p) { return p.profileId === el.dataset.pid; })[0]; S.lastProfileId = profile.profileId; Data.saveSettings(); go('home'); });
      document.getElementById('p-new').onclick = function () { go('newProfile'); };
      document.getElementById('b-setup').onclick = function () { go('setup'); };
      document.getElementById('b-diag').onclick = function () { go('diag'); };
    }
    draw(profilesCache);
    if (S.share) Data.profiles.list().then(function (l) { profilesCache = l; Data.lsSet('hh.profiles', l); var top = stack[stack.length - 1]; if (top.name === 'profiles') { draw(l); Nav.restore('profiles'); } }, function (e) { Diag.log('warn', 'profiles offline: ' + e.message); toast(T.offline); });
  };
  SCREENS.newProfile = function () {
    var avatar = 'fox', color = HH.profiles.COLORS[profilesCache.length % HH.profiles.COLORS.length];
    screenEl.innerHTML = '<div class="page"><h1>' + T.addProfile + '</h1><div class="form"><label>' + T.name + '</label><input class="input" data-f id="np-name" maxlength="40"></div><h2>' + T.avatar + '</h2><div>' +
      HH.profiles.AVATARS.map(function (a) { return '<span class="btn" data-f data-av="' + a + '" style="font-size:48px">' + AV[a] + '</span>'; }).join('') + '</div><h2>Culoare</h2><div>' +
      HH.profiles.COLORS.map(function (c) { return '<span class="btn" data-f data-col="' + c + '" style="background:' + c + ';width:90px">&nbsp;</span>'; }).join('') + '</div>' +
      '<div style="margin-top:30px"><span class="btn primary" data-f id="np-ok">' + T.create + '</span><span class="btn" data-f id="np-cancel">' + T.cancel + '</span></div></div>';
    bind('[data-av]', function (el) { avatar = el.dataset.av; Array.prototype.forEach.call(screenEl.querySelectorAll('[data-av]'), function (x) { x.classList.toggle('primary', x === el); }); });
    bind('[data-col]', function (el) { color = el.dataset.col; toast('✓'); });
    document.getElementById('np-cancel').onclick = function () { back(); };
    document.getElementById('np-ok').onclick = function () {
      var name = val('np-name'); if (!name) return toast(T.name + '?');
      Data.profiles.create(name, avatar, color).then(function (p) { profilesCache.push(p); Data.lsSet('hh.profiles', profilesCache); back(); }, function (e) { toast(T.offline + ': ' + e.message); });
    };
  };

  SCREENS.home = function () {
    var lib = Data.lib();
    function rowHtml(title, items, wide) {
      if (!items.length) return '';
      return '<h2>' + title + '</h2><div class="row"' + (wide ? ' style="height:300px"' : '') + '><div class="row-track">' + items.join('') + '</div></div>';
    }
    function draw() {
      var cw = HH.progress.continueWatching(progress, 20).map(function (r) {
        var e = lib.byItem[r.itemId]; if (!e) return '';
        var pct = r.durationMs ? Math.round(100 * r.positionMs / r.durationMs) : 0, h = hue(e.titleKey);
        return '<div class="poster wide" data-f data-id="cw-' + e.itemId + '" data-item="' + e.itemId + '"><div class="ph" style="background:linear-gradient(160deg,hsl(' + h + ',45%,30%),hsl(' + ((h + 40) % 360) + ',55%,12%))">' + esc(titleFor(e)) +
          '<div class="muted" style="font-size:22px;font-weight:400">' + Player.fmt(r.positionMs / 1000) + ' · ' + esc(r.device || '') + '</div></div><div class="pbar" style="width:' + pct + '%"></div></div>';
      }).filter(Boolean);
      screenEl.innerHTML = '<div class="scroll" id="home-scroll"><div class="topbar"><div class="brand"><span class="dot"></span>' + T.appName + '</div><div>' +
        '<span class="chip" data-f data-id="b-prof" id="b-prof"><span style="font-size:34px">' + (AV[profile.avatar] || '🙂') + '</span>' + esc(profile.name) + '</span> ' +
        '<span class="chip" data-f data-id="b-scan" id="b-scan">⟳ ' + T.rescan + '</span> <span class="chip" data-f data-id="b-diag" id="b-diag">' + T.diagnostics + '</span></div></div>' +
        (lib.movies.length + lib.shows.length + lib.anime.length === 0 ? '<p>' + T.emptyLibrary + '</p>' : '') +
        rowHtml(T.continueWatching, cw, true) + rowHtml(T.movies, lib.movies.map(function (t) { return posterHtml(t); })) +
        rowHtml(T.shows, lib.shows.map(function (t) { return posterHtml(t); })) + rowHtml(T.anime, lib.anime.map(function (t) { return posterHtml(t); })) +
        '<div style="height:200px"></div></div>';
      bind('[data-title]', function (el) { go('detail', { key: el.dataset.title }); });
      bind('[data-item]', function (el) { var e = lib.byItem[el.dataset.item]; Player.open(e, profile, { mode: 'resume', title: titleFor(e) }); });
      document.getElementById('b-prof').onclick = function () { stack = []; go('profiles'); };
      document.getElementById('b-diag').onclick = function () { go('diag'); };
      document.getElementById('b-scan').onclick = function () {
        var b = document.getElementById('b-scan'); b.textContent = T.scanning;
        Data.scan(function (m) { b.textContent = m; }).then(function (c) { toast('✓ ' + c.files.length + ' titluri · ' + c.counts.dlnaMatchedToSmb + '/' + c.counts.dlna + ' DLNA potrivite cu SMB'); lib = Data.lib(); draw(); Nav.restore('home'); },
          function (e) { toast('Scanare eșuată: ' + e.message, 6000); Diag.log('bad', 'scan failed: ' + e.message); b.textContent = '⟳ ' + T.rescan; });
      };
    }
    draw();
    Data.progressFor(profile.profileId).then(function (p) { progress = p; var top = stack[stack.length - 1]; if (top.name === 'home' && !Player.isOpen()) { Nav.remember('home'); draw(); Nav.restore('home'); } });
  };

  SCREENS.detail = function (params) {
    var lib = Data.lib(), t = lib.titles[params.key]; if (!t) return back();
    var seasons = HH.library.seasons(t), sel = params.season !== undefined ? params.season : null;
    function lastFor() { var best = null; t.entries.forEach(function (e) { var r = progress[e.itemId]; if (r && (!best || r.hlc > best.r.hlc)) best = { e: e, r: r }; }); return best; }
    var last = lastFor(), resumeEntry = null, nextEntry = null;
    if (last && !last.r.watched && last.r.positionMs > 5000) resumeEntry = last.e;
    if (t.kind !== 'movie') { if (last && last.r.watched) nextEntry = HH.library.nextEpisode(lib, last.e.itemId); if (!last) nextEntry = t.entries[0]; }
    if (sel === null) sel = resumeEntry && t.kind !== 'movie' ? (resumeEntry.parsed.season || (resumeEntry.parsed.absolute ? 1 : 0)) : seasons[0].season;
    var main = t.kind === 'movie' ? t.entries[0] : null;
    var html = '<div class="detail"><div class="backdrop" style="background:linear-gradient(120deg,hsl(' + hue(t.key) + ',40%,25%),#000)"></div><div class="shade"></div><div class="content">' +
      '<h1>' + esc(t.title) + (t.year ? ' <span class="muted">(' + t.year + ')</span>' : '') + '</h1>' +
      '<div class="overview">' + esc(t.kind === 'movie' ? main.fileName : t.entries.length + (t.entries.length === 1 ? ' episod' : ' episoade')) + '</div><div style="margin:26px 0">';
    if (resumeEntry) html += '<span class="btn primary" data-f data-id="d-resume" id="d-resume">▶ ' + T.resume + ' · ' + (t.kind !== 'movie' ? HH.library.episodeLabel(resumeEntry) + ' · ' : '') + Player.fmt(progress[resumeEntry.itemId].positionMs / 1000) + '</span>';
    if (nextEntry && !resumeEntry) html += '<span class="btn primary" data-f data-id="d-next" id="d-next">▶ ' + (last ? T.next + ' · ' : '') + HH.library.episodeLabel(nextEntry) + '</span>';
    if (main) html += '<span class="btn' + (resumeEntry ? '' : ' primary') + '" data-f data-id="d-start" id="d-start">' + T.fromStart + '</span><span class="btn" data-f data-id="d-watched" id="d-watched">' + (progress[main.itemId] && progress[main.itemId].watched ? T.markUnwatched : T.markWatched) + '</span>';
    if (resumeEntry && !main) html += '<span class="btn" data-f data-id="d-restart" id="d-restart">' + T.fromStart + '</span>';
    html += '<span class="btn" data-f data-id="d-correct" id="d-correct">' + T.correct + '</span></div>';
    if (t.kind !== 'movie') {
      html += '<div class="seasons">' + seasons.map(function (s) { return '<span class="btn' + (s.season === sel ? ' primary' : '') + '" data-f data-id="s-' + s.season + '" data-season="' + s.season + '">' + (s.season ? T.season + ' ' + s.season : 'Extra') + '</span>'; }).join('') + '</div>';
      var cur = seasons.filter(function (s) { return s.season === sel; })[0] || seasons[0];
      html += '<div class="episodes-wrap" style="height:460px;overflow:hidden;padding:12px 40px;margin-left:-40px"><div class="episodes">' + cur.entries.map(function (e) {
        var r = progress[e.itemId], st = r ? (r.watched ? '✓ ' + T.watched : Player.fmt(r.positionMs / 1000)) : '';
        return '<div class="ep" data-f data-id="e-' + e.itemId + '" data-ep="' + e.itemId + '"><span class="n">' + esc(HH.library.episodeLabel(e)) + '</span><span class="t">' + esc(e.parsed.episodeTitle || e.fileName) + '</span><span class="s">' + esc(st) + (e.dlna ? '' : ' ⚠') + '</span></div>';
      }).join('') + '</div></div>';
    } else if (t.entries.length > 1) {
      html += '<h2>Versiuni</h2><div class="episodes">' + t.entries.map(function (e) { return '<div class="ep" data-f data-id="e-' + e.itemId + '" data-ep="' + e.itemId + '"><span class="t">' + esc(e.fileName) + '</span></div>'; }).join('') + '</div>';
    }
    html += '</div><div class="tmdb">Metadate și imagini: TMDB (etapa 2)</div></div>';
    screenEl.innerHTML = html;
    function play(e, mode) { Player.open(e, profile, { mode: mode, title: titleFor(e) }); }
    var b;
    if ((b = document.getElementById('d-resume'))) b.onclick = function () { play(resumeEntry, 'resume'); };
    if ((b = document.getElementById('d-next'))) b.onclick = function () { play(nextEntry, 'resume'); };
    if ((b = document.getElementById('d-start'))) b.onclick = function () { play(main, 'start'); };
    if ((b = document.getElementById('d-restart'))) b.onclick = function () { play(resumeEntry, 'start'); };
    if ((b = document.getElementById('d-watched'))) b.onclick = function () {
      var r = progress[main.itemId], s = new HH.progress.ProgressSession({ store: Data.store }, profile.profileId, main.itemId, main.durationMs || (r && r.durationMs) || 0);
      s.start().then(function () { return s.save(r && r.watched ? 'markUnwatched' : 'markWatched', r ? r.positionMs : 0); }).then(function () { return Data.progressFor(profile.profileId); }).then(function (p) { progress = p; render(true); });
    };
    document.getElementById('d-correct').onclick = function () { go('correct', { itemId: (main || resumeEntry || t.entries[0]).itemId }); };
    bind('[data-season]', function (el) { stack[stack.length - 1].params.season = +el.dataset.season; Nav.remember('detail'); render(true); });
    bind('[data-ep]', function (el) { play(lib.byItem[el.dataset.ep], 'resume'); });
  };

  SCREENS.correct = function (params) {
    var e = Data.lib().byItem[params.itemId], p = e.parsed;
    screenEl.innerHTML = '<div class="page"><h1>' + T.correct + '</h1><p>' + esc(e.fileName) + '</p><div class="form">' +
      '<label>Tip</label><div>' + ['movie', 'show', 'anime'].map(function (k) { return '<span class="btn' + (e.kind === k ? ' primary' : '') + '" data-f data-kind="' + k + '">' + ({ movie: T.movies, show: T.shows, anime: T.anime })[k] + '</span>'; }).join('') + '</div>' +
      '<label>Titlu</label><input class="input" data-f id="c-title" value="' + esc(p.title) + '"><label>An</label><input class="input" data-f id="c-year" value="' + esc(p.year || '') + '">' +
      '<label>Sezon</label><input class="input" data-f id="c-season" value="' + esc(p.season || '') + '"><label>Episod(e) ex. 3 sau 3-4</label><input class="input" data-f id="c-eps" value="' + esc(p.episodes ? p.episodes.join('-') : '') + '">' +
      '<label>Episod absolut (anime)</label><input class="input" data-f id="c-abs" value="' + esc(p.absolute || '') + '"></div>' +
      '<p class="muted">Corecția se salvează în folderul partajat și apare pe toate dispozitivele.</p><span class="btn primary" data-f id="c-ok">' + T.save + '</span><span class="btn" data-f id="c-cancel">' + T.cancel + '</span></div>';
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
      '<div style="margin:18px 0"><span class="btn" data-f id="x-play">Test redare DLNA</span><span class="btn" data-f id="x-create">Probă scriere: creează</span><span class="btn" data-f id="x-answer">Probă: răspunde la cod</span><span class="btn" data-f id="x-verify">Probă: verifică</span>' +
      '<span class="btn" data-f id="x-rename">Semantică redenumire</span><span class="btn" data-f id="x-report">Salvează raportul pe stick</span><span class="btn" data-f id="x-render">Subtitrări: ' + esc(S.subtitleRenderer || 'auto') + '</span><span class="btn" data-f id="x-setup">' + T.settings + '</span></div>' +
      '<div class="form" style="margin-bottom:14px"><label>Cod probă</label><input class="input" data-f id="x-code" value="' + esc(Data.lsGet('hh.probeCode', '')) + '"></div>' +
      '<div class="log" id="diag-log"></div></div>';
    Diag.render(document.getElementById('diag-log'));
    Diag.info().then(function (i) {
      var s = i.sys || {}, v = i.svc || {};
      document.getElementById('d-info').innerHTML = 'Model: <b>' + esc(s.modelName || '?') + '</b> · firmware ' + esc(s.firmwareVersion || '?') + ' · webOS SDK ' + esc(s.sdkVersion || '?') + ' · Chromium ' + esc(s.chromium || '?') +
        '<br>Serviciu JS: ' + (v.error ? '<span class="bad">' + esc(v.error) + '</span>' : 'Node ' + esc(v.node) + ' · v' + esc(v.version)) + ' · ID dispozitiv ' + esc(S.deviceId) + ' · salvări în așteptare: ' + Data.pendingCount();
      Diag.log('info', 'TV ' + (s.modelName || '?') + ' fw ' + (s.firmwareVersion || '?') + ' sdk ' + (s.sdkVersion || '?') + ' chromium ' + (s.chromium || '?') + ' / service node ' + (v.node || v.error));
    });
    var codeEl = function () { return val('x-code').toUpperCase(); };
    document.getElementById('x-create').onclick = function () { HH.probe.create(Data.store, S.deviceLabel || S.deviceId).then(function (r) { if (r.code) { Data.lsSet('hh.probeCode', r.code); document.getElementById('x-code').value = r.code; Diag.log('ok', 'Probe record created. Code ' + r.code + ' – open Diagnostics on another device and answer it.'); } else Diag.log('bad', 'Probe create failed: ' + r.error + ' ' + JSON.stringify(r.log)); }); };
    document.getElementById('x-answer').onclick = function () { HH.probe.answer(Data.store, codeEl(), S.deviceLabel || S.deviceId).then(function (r) { Diag.log(r.ok ? 'ok' : 'bad', 'Probe answer ' + codeEl() + ': ' + (r.ok ? 'read + update OK' : r.error) + ' ' + JSON.stringify(r.log)); }); };
    document.getElementById('x-verify').onclick = function () { HH.probe.verify(Data.store, Data.adapter, codeEl()).then(function (r) { Diag.log(r.ok ? 'ok' : 'bad', 'Probe verify ' + codeEl() + ': ' + (r.ok ? 'update from "' + r.answeredBy + '" visible, record cleaned up' : r.error)); }); };
    document.getElementById('x-rename').onclick = function () { HH.probe.renameSemantics(Data.adapter, 'HouseholdPlayer/v1/probe').then(function (r) { Diag.log('info', 'Rename onto existing: ' + JSON.stringify(r)); }); };
    document.getElementById('x-report').onclick = function () { Diag.saveReport().catch(function (e) { Diag.log('bad', 'report save failed: ' + e.message); }); };
    document.getElementById('x-setup').onclick = function () { go('setup'); };
    document.getElementById('x-render').onclick = function () { var o = ['auto', 'track', 'overlay']; S.subtitleRenderer = o[(o.indexOf(S.subtitleRenderer || 'auto') + 1) % 3]; Data.saveSettings(); document.getElementById('x-render').textContent = 'Subtitrări: ' + S.subtitleRenderer; };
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

  // ---------- keys ----------
  Nav.on('key', function (e) { return Player.onKey(e); });
  Nav.on('back', function () { if (!Player.isOpen()) back(); });

  // ---------- boot ----------
  window.App = { go: go, back: back, toast: toast, titleFor: titleFor };
  document.addEventListener('webOSRelaunch', function () { if (Player.isOpen()) return; });
  Data.flushLeftovers().catch(function () {});
  setInterval(function () { if (Data.pendingCount()) Data.flushLeftovers().catch(function () {}); }, 20000);
  if (!S.dlna && !S.share) go('setup');
  else { Data.loadCorrections().catch(function () {}); go('profiles'); }
})();
