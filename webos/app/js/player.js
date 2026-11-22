/* Player: HTML5 <video> on the TV's media pipeline, playing the HTTP URL returned by the router's
 * ContentDirectory. It handles resume, save cadence, seek, subtitles (WebVTT track, with an overlay
 * fallback), audio tracks and the accuracy samples for the acceptance test. */
(function () {
  'use strict';
  var HH = window.HH;
  var v, osd, menu, overlay, session, entry, profile, opts, state = {};
  var SEEK_STEP = 10;

  function $(id) { return document.getElementById(id); }
  function fmt(sec) { sec = Math.max(0, Math.floor(sec || 0)); var h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s; }

  function syncLabel(st) {
    var el = $('osd-sync'); if (!el) return;
    if (st.superseded) { el.textContent = T.supersededBy; el.className = 'sync warn'; }
    else if (st.error) { el.textContent = T.offline; el.className = 'sync warn'; }
    else if (st.waitingToSync) { el.textContent = T.waiting; el.className = 'sync'; }
    else { el.textContent = '✓ ' + T.saved; el.className = 'sync ok'; }
  }

  function open(e, p, o) {
    entry = e; profile = p; opts = o || {};
    state = { userSeekTarget: null, seekTimer: null, programmaticSeek: false, firstFrame: false, retryTimer: null, startWall: Date.now(), subs: [], subIndex: -1, overlayCues: null,
      subToken: 0, userPickedSub: false, subPrefKey: 'hh.subPref.' + p.profileId + '.' + (e.titleKey || '') };
    v = $('video'); osd = $('osd'); menu = $('player-menu'); overlay = $('subs-overlay');
    if (!e.dlna || !e.dlna.url) { App.toast(T.notOnDlna); return Promise.resolve(false); }
    $('player').classList.remove('hidden'); $('screen').classList.add('hidden');
    var t = e.titleKey && Data.lib().titles[e.titleKey];
    $('osd-title').textContent = t ? t.title : (opts.title || e.fileName || '');
    $('osd-sub').textContent = t && e.kind !== 'movie' ? HH.library.episodeLabel(e) + ' · ' + Meta.episodeName(e) : (t && t.year ? String(t.year) : '');
    overlay.innerHTML = ''; clearTracks();
    var sid = HH.progress.randId(10);
    session = new HH.progress.ProgressSession({ store: Data.store, sessionId: sid, onState: syncLabel,
      persistQueue: Data.persistPending(profile.profileId, e.itemId, sid, function () { return session.observed; }) }, profile.profileId, e.itemId, e.durationMs || 0);
    return session.start().catch(function (err) {
      App.toast(T.offline); var cached = (Data.lsGet('hh.progress.' + profile.profileId, {}) || {})[e.itemId];
      return { record: cached || null, resumeMs: HH.progress.resumePointMs(cached), offline: true, error: err };
    }).then(function (r) {
      var startAt = opts.mode === 'start' ? 0 : r.resumeMs;
      state.target = startAt / 1000;
      if (opts.mode === 'start' && r.record && r.record.positionMs > 0) session.startOver().catch(function () {});
      bindVideo();
      v.src = e.dlna.url;
      v.load();
      showOsd(true);
      loadSubtitles();
      return true;
    });
  }

  function bindVideo() {
    v.onloadedmetadata = function () {
      if (!session || state.closing) return;
      if (v.duration && isFinite(v.duration)) session.durationMs = Math.round(v.duration * 1000);
      $('osd-dur').textContent = fmt(v.duration);
      if (state.target > 0) { state.programmaticSeek = true; state.seekIssuedAt = Date.now(); v.currentTime = state.target; }
      var pr = v.play(); if (pr && pr.catch) pr.catch(function () {});
      listAudio(); scanInband();
    };
    if (v.textTracks) v.textTracks.onaddtrack = function () { if (session && !state.closing) scanInband(); };
    v.onplaying = function () {
      if (!session || state.closing) return;
      if (!state.firstFrame) {
        state.firstFrame = true;
        // First displayed frame after the resume seek: record target vs observed (acceptance samples).
        setTimeout(function () { Diag.sample({ itemId: entry.itemId, profile: profile.name, targetSec: state.target, observedSec: +v.currentTime.toFixed(3),
          diffSec: +(v.currentTime - state.target).toFixed(3), firstFrameMs: Date.now() - state.startWall, mode: opts.mode || 'resume' }); }, 50);
      }
    };
    v.onseeked = function () {
      if (!session || state.closing) return;
      if (state.programmaticSeek) { state.programmaticSeek = false; return; }
      session.seeked(v.currentTime * 1000).catch(onSaveError);
    };
    v.onpause = function () { if (session && !v.ended && !state.closing) session.pause(v.currentTime * 1000).catch(onSaveError); };
    v.ontimeupdate = function () {
      if (!session || state.closing) return;
      var t = v.currentTime, d = v.duration || 0;
      if (!v.paused && !v.seeking && state.firstFrame) session.tick(t * 1000).catch(onSaveError);
      $('osd-time').textContent = fmt(state.userSeekTarget !== null ? state.userSeekTarget : t);
      $('osd-progress').style.width = d ? (100 * (state.userSeekTarget !== null ? state.userSeekTarget : t) / d) + '%' : '0';
      try { if (v.buffered.length) $('osd-buffer').style.width = d ? (100 * v.buffered.end(v.buffered.length - 1) / d) + '%' : '0'; } catch (e2) { /* ignore */ }
      renderOverlay(t);
    };
    v.onended = function () {
      if (!session || state.closing) return;
      session.complete().catch(onSaveError);
      var nx = HH.library.nextEpisode(Data.lib(), entry.itemId);
      if (nx) showMenu('next', nx); else close();
    };
    v.onerror = function () {
      var err = v.error, code = err ? err.code : 0;
      Diag.log('bad', 'Playback error code ' + code + ' (' + ({ 1: 'aborted', 2: 'network', 3: 'decode', 4: 'format not supported' })[code] + ') for ' + entry.fileName + ' ' + (entry.dlna.mime || ''));
      App.toast(T.playError + ' (' + code + ')');
      Luna.svc('probeUrl', { url: entry.dlna.url, size: entry.size }).then(function (pr) { Diag.log('info', 'Tracks: ' + Diag.trackSummary(pr)); }).catch(function () {});
    };
  }
  function onSaveError() {
    clearTimeout(state.retryTimer);
    state.retryTimer = setTimeout(function () { if (session) session.flush().catch(onSaveError); }, session ? session.retryDelayMs() : 5000);
  }

  // ---------- subtitles ----------
  function clearTracks() { Array.prototype.slice.call(document.querySelectorAll('#video track')).forEach(function (t) { if (t.src && t.src.indexOf('blob:') === 0) URL.revokeObjectURL(t.src); t.remove(); }); }
  function loadSubtitles() {
    var list = [];
    (entry.subs || []).forEach(function (s) { list.push({ label: s.label, lang: s.lang, format: s.format, kind: s.kind, flags: s.flags, src: 'smb', path: s.path }); });
    ((entry.dlna && entry.dlna.captions) || []).forEach(function (c) { var f = /ass|ssa/i.test(c.type) ? 'ass' : /vtt/i.test(c.type) ? 'vtt' : 'srt'; list.push({ label: 'DLNA · ' + f.toUpperCase(), lang: null, format: f, kind: 'text', flags: [], src: 'dlna', url: c.url }); });
    state.subs = list;
    // Embedded tracks are probed for the panel. If the TV hands them to the app as text tracks, scanInband() makes them selectable.
    if (/matroska|webm|mkv/i.test(entry.dlna.mime || entry.path)) Luna.svc('probeUrl', { url: entry.dlna.url, size: entry.size }).then(function (pr) {
      state.probe = pr;
      if (state.subs.some(function (s) { return s.inband; })) return;
      (pr.tracks || []).filter(function (t) { return t.type === 'subtitle'; }).forEach(function (t) {
        state.subs.push({ label: (t.name || t.lang || 'und') + ' · ' + t.codec + ' · ' + (t.subKind === 'bitmap' ? T.bitmapSub : T.embeddedNotExposed), lang: HH.subtitles.langOf(t.lang), kind: t.subKind, embedded: true, disabled: true });
      });
      Diag.log('info', 'Tracks: ' + Diag.trackSummary(pr));
    }).catch(function () {});
    autoChooseSubtitle();
  }
  /** Romanian by default; a track the viewer picked for this title (or turning subtitles off) is remembered for the next episodes. */
  function rememberedSub() { return Data.lsGet(state.subPrefKey, null); }
  function autoChooseSubtitle() {
    if (state.userPickedSub) return;
    var idx = HH.subtitles.chooseTrack(state.subs, rememberedSub(), Data.settings.subtitlePrefs);
    if (idx !== state.subIndex) selectSubtitle(idx, true);
  }
  function ourTracks() { return Array.prototype.map.call(document.querySelectorAll('#video track'), function (t) { return t.track; }); }
  function scanInband() {
    var tt = v.textTracks, mine = ourTracks(), added = 0; if (!tt) return;
    for (var i = 0; i < tt.length; i++) {
      var tr = tt[i];
      if (mine.indexOf(tr) >= 0 || (tr.kind !== 'subtitles' && tr.kind !== 'captions') || state.subs.some(function (s) { return s.inband === tr; })) continue;
      var label = tr.label || tr.language || ('Pista ' + (i + 1));
      state.subs.push({ label: label + ' · încorporată', lang: HH.subtitles.langOf(tr.language) || HH.subtitles.langOfTrackName(label), kind: 'text', flags: [], inband: tr });
      added++;
    }
    if (!added) return;
    var sel = state.subs[state.subIndex];
    state.subs = state.subs.filter(function (s) { return !(s.embedded && s.disabled); });
    state.subIndex = sel ? state.subs.indexOf(sel) : -1;
    Diag.log('ok', 'The TV exposes ' + added + ' embedded subtitle track(s) to the app');
    autoChooseSubtitle();
  }
  function showInband(tr) {
    var tt = v.textTracks, mine = ourTracks(); if (!tt) return;
    for (var i = 0; i < tt.length; i++) if (mine.indexOf(tt[i]) < 0) tt[i].mode = tt[i] === tr ? 'showing' : 'disabled';
  }
  function fetchBytes(s) {
    if (s.src === 'smb') return Luna.svc('shareRead', { cfg: Data.settings.share, path: s.path }).then(function (r) { return b64(r.base64); });
    return Luna.svc('fetchText', { url: s.url }).then(function (r) { return b64(r.base64); });
  }
  function b64(s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function selectSubtitle(i, auto) {
    clearTracks(); state.overlayCues = null; overlay.innerHTML = ''; state.subIndex = i; showInband(null);
    var token = ++state.subToken;
    if (!auto) { state.userPickedSub = true; Data.lsSet(state.subPrefKey, HH.subtitles.preference(i < 0 ? null : state.subs[i])); }
    if (i < 0) return;
    var s = state.subs[i]; if (!s || s.disabled) return;
    if (s.inband) { showInband(s.inband); return; }
    fetchBytes(s).then(function (bytes) {
      if (token !== state.subToken || !session) return;   // another track was picked meanwhile
      var conv = HH.subtitles.convert(bytes, s.format, { lang: s.lang, offsetMs: Data.settings.subtitleOffsetMs || 0 });
      Diag.log('info', 'Subtitle ' + s.label + ': ' + conv.cues.length + ' cues, ' + conv.encoding + (conv.plainFallback ? ', ' + T.plainFallback : ''));
      var useOverlay = Data.settings.subtitleRenderer === 'overlay' || (conv.styled && Data.settings.subtitleRenderer !== 'track');
      if (useOverlay) { state.overlayCues = conv; state.overlayStyles = conv.styles; return; }
      var tr = document.createElement('track');
      tr.kind = 'subtitles'; tr.label = s.label; tr.srclang = s.lang || 'und'; tr.default = true;
      tr.src = URL.createObjectURL(new Blob([conv.vtt], { type: 'text/vtt' }));
      v.appendChild(tr);
      try { tr.track.mode = 'showing'; } catch (e) { /* ignore */ }
      setTimeout(function () {
        var n = tr.track && tr.track.cues ? tr.track.cues.length : 0;
        Diag.log(n ? 'ok' : 'warn', 'WebVTT <track> attached: ' + n + ' cues loaded' + (n ? '' : ' – switching to overlay renderer'));
        if (!n) { tr.track.mode = 'disabled'; state.overlayCues = conv; }
      }, 2000);
    }).catch(function (e) { Diag.log('bad', 'Subtitle load failed: ' + e.message); });
  }
  function renderOverlay(t) {
    if (!state.overlayCues) return;
    var cues = HH.subtitles.activeCues(state.overlayCues.cues, t * 1000), styles = state.overlayStyles || {};
    var html = cues.map(function (c) {
      var st = styles[c.style] || {}, css = st.primary ? 'color:' + st.primary + ';' : '';
      if (st.bold) css += 'font-weight:700;';
      return '<span class="cue' + (c.top || st.alignment >= 7 ? ' top' : '') + '" style="' + css + '">' + safe(c.text) + '</span>';
    }).join('');
    if (overlay.innerHTML !== html) overlay.innerHTML = html;
  }
  function safe(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/&lt;(\/?)(i|b|u)>/g, '<$1$2>').replace(/\n/g, '<br>'); }

  // ---------- audio ----------
  function listAudio() {
    var at = v.audioTracks; state.audio = [];
    if (!at) { state.audioSupported = false; return; }
    state.audioSupported = true;
    for (var i = 0; i < at.length; i++) state.audio.push({ label: at[i].label || at[i].language || ('Pista ' + (i + 1)), lang: at[i].language, enabled: at[i].enabled });
  }
  function selectAudio(i) { var at = v.audioTracks; if (!at) return; for (var k = 0; k < at.length; k++) at[k].enabled = k === i; listAudio(); }

  // ---------- OSD / menu ----------
  var osdTimer = null;
  function showOsd(autohide) {
    var keep = osd.classList.contains('hidden') ? null : (Nav.current() && Nav.current().dataset.act);
    osd.classList.remove('hidden');
    var nx = entry && HH.library.nextEpisode(Data.lib(), entry.itemId);
    $('osd-actions').innerHTML = [
      '<span class="rbtn" data-f data-act="back10">' + Icon.x('back10') + '</span>',
      '<span class="rbtn big" data-f data-act="toggle">' + Icon.x(v.paused ? 'play' : 'pause') + '</span>',
      '<span class="rbtn" data-f data-act="fwd10">' + Icon.x('fwd10') + '</span>',
      '<span class="gap"></span>',
      '<span class="pill" data-f data-act="tracks">' + Icon.x('captions') + ' ' + T.audio + ' și ' + T.subtitles.toLowerCase() + '</span>',
      '<span class="pill" data-f data-act="startover">' + Icon.x('restart') + ' ' + T.startOver + '</span>',
      nx ? '<span class="pill" data-f data-act="next">' + Icon.x('next') + ' ' + T.next + '</span>' : ''
    ].join('');
    Nav.setLayer(osd);
    Nav.focus($('osd-actions').querySelector('[data-act="' + (keep || 'toggle') + '"]') || $('osd-actions').querySelector('[data-act="toggle"]'));
    Array.prototype.forEach.call($('osd-actions').querySelectorAll('[data-act]'), function (b) { b.onclick = function () { act(b.dataset.act); }; });
    clearTimeout(osdTimer);
    if (autohide) osdTimer = setTimeout(hideOsd, 5000);
  }
  function hideOsd() { osd.classList.add('hidden'); Nav.setLayer(document.getElementById('player')); }
  function act(a) {
    if (a === 'toggle') { if (v.paused) { refreshThenPlay(); } else v.pause(); showOsd(true); }
    else if (a === 'back10') userSeek(-SEEK_STEP); else if (a === 'fwd10') userSeek(SEEK_STEP);
    else if (a === 'tracks') { listAudio(); showMenu('tracks'); }
    else if (a === 'startover') { state.programmaticSeek = true; v.currentTime = 0; session.startOver().catch(onSaveError); v.play(); }
    else if (a === 'next') { var nx = HH.library.nextEpisode(Data.lib(), entry.itemId); if (nx) playNext(nx); }
  }
  /** Before resuming from a pause, check whether another device moved on (rule 3). */
  function refreshThenPlay() {
    session.refresh().then(function (r) {
      if (r.changed) { state.programmaticSeek = true; v.currentTime = r.resumeMs / 1000; App.toast(T.resumeAt + ' ' + fmt(r.resumeMs / 1000) + ' (' + (r.record.device || '') + ')'); }
      v.play();
    }, function () { v.play(); });
  }
  function userSeek(delta) {
    var base = state.userSeekTarget !== null ? state.userSeekTarget : v.currentTime;
    state.userSeekTarget = Math.max(0, Math.min((v.duration || 1e9) - 1, base + delta));
    $('osd-time').textContent = fmt(state.userSeekTarget);
    $('osd-progress').style.width = v.duration ? (100 * state.userSeekTarget / v.duration) + '%' : '0';
    osd.classList.remove('hidden'); clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 4000);
    clearTimeout(state.seekTimer);
    state.seekTimer = setTimeout(function () { var t = state.userSeekTarget; state.userSeekTarget = null; v.currentTime = t; }, 700);   // 'seeked' then saves
  }
  function showMenu(kind, arg) {
    var html = '', focusSel = null;
    function item(sel, attrs, text) { return '<div class="item' + (sel ? ' sel' : '') + '" ' + attrs + '><span class="chk">' + Icon.x('check') + '</span>' + esc(text) + '</div>'; }
    if (kind === 'tracks') {
      var audio = state.audioSupported && state.audio.length ? state.audio.map(function (a, i) { return item(a.enabled, 'data-f data-k="a" data-i="' + i + '" data-id="a' + i + '"', a.label); }).join('')
        : '<div class="empty">' + (state.audioSupported ? 'O singură pistă audio' : 'Televizorul nu permite aplicațiilor să schimbe pista audio pentru acest fișier.') + '</div>' +
          (state.probe ? (state.probe.tracks || []).filter(function (t) { return t.type === 'audio'; }).map(function (t) { return '<div class="item off"><span class="chk"></span>' + esc((t.lang || 'und') + ' · ' + t.codec + (t.channels ? ' ' + t.channels + 'ch' : '')) + '</div>'; }).join('') : '');
      var subs = item(state.subIndex < 0, 'data-f data-k="s" data-i="-1" data-id="s-1"', T.off) + state.subs.map(function (s, i) {
        return s.disabled ? '<div class="item off"><span class="chk"></span>' + esc(s.label) + '</div>' : item(i === state.subIndex, 'data-f data-k="s" data-i="' + i + '" data-id="s' + i + '"', s.label);
      }).join('');
      html = '<div class="panel"><h2>' + T.audio + ' și ' + T.subtitles.toLowerCase() + '</h2><div class="cols"><div class="col"><h3>' + Icon.x('speaker') + ' ' + T.audio + '</h3><div class="list">' + audio + '</div></div>' +
        '<div class="col"><h3>' + Icon.x('captions') + ' ' + T.subtitles + '</h3><div class="list">' + subs + '</div></div></div></div>';
      menu.className = 'panel-wrap';
      focusSel = arg ? '[data-id="' + arg + '"]' : '.col:last-child .item.sel[data-f]';
    } else if (kind === 'next') {
      var m = Meta.get(arg.titleKey), ep = Meta.episode(arg), img = (ep && ep.still) || (m && (m.backdrop || m.poster));
      html = '<div class="upnext"><div class="still">' + (img ? Meta.img(img) : '') + '</div><div class="body"><div class="k">' + T.next + '</div>' +
        '<div class="t">' + esc(HH.library.episodeLabel(arg) + ' · ' + Meta.episodeName(arg)) + '</div><div class="actions">' +
        '<span class="btn play" data-f data-i="go">' + Icon.x('play') + ' Redă</span><span class="btn sec" data-f data-i="close">' + T.back + '</span></div></div></div>';
      menu.className = 'upnext-wrap';
    }
    menu.innerHTML = html; menu.classList.remove('hidden'); hideOsd();
    Nav.setLayer(menu);
    var f = focusSel && menu.querySelector(focusSel); if (f) Nav.focus(f); else Nav.first();
    Array.prototype.forEach.call(menu.querySelectorAll('[data-f]'), function (el) {
      el.onclick = function () {
        var i = el.dataset.i;
        if (kind === 'next') { menu.classList.add('hidden'); if (i === 'go') return playNext(arg); return close(); }
        if (el.dataset.k === 's') selectSubtitle(+i);
        if (el.dataset.k === 'a') selectAudio(+i);
        showMenu('tracks', el.dataset.id);   // stays open, like on the iPhone; Back closes it
      };
    });
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function playNext(nx) { var p = profile; stopSession().then(function () { menu.classList.add('hidden'); open(nx, p, { mode: 'resume', title: App.titleFor(nx) }); }); }

  function stopSession() {
    if (state.closing) return state.closingPromise || Promise.resolve();
    state.closing = true;
    var pos = v && !isNaN(v.currentTime) ? v.currentTime * 1000 : 0;
    var p = session && state.firstFrame && !v.ended ? session.stop(pos).catch(function () {}) : Promise.resolve();
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    return p;
  }
  function close() {
    if (state.closing) return state.closingPromise || Promise.resolve();   // Back pressed twice: save once
    state.closingPromise = stopSession().then(function () {
      clearTracks(); session = null; overlay.innerHTML = ''; menu.classList.add('hidden'); osd.classList.add('hidden');
      $('player').classList.add('hidden'); $('screen').classList.remove('hidden');
      Nav.setLayer(null); App.back(true);
    });
    return state.closingPromise;
  }
  function onKey(e) {
    if ($('player').classList.contains('hidden')) return false;
    if (state.closing) return true;
    var k = e.keyCode, K = Nav.KEY, osdOpen = !osd.classList.contains('hidden'), menuOpen = !menu.classList.contains('hidden');
    if (k === K.BACK || k === K.ESC || k === K.BACKSPACE) {
      if (menuOpen) { menu.classList.add('hidden'); showOsd(true); } else if (osdOpen) hideOsd(); else close();
      return true;
    }
    if (k === K.PLAY) { refreshThenPlay(); return true; } if (k === K.PAUSE) { v.pause(); showOsd(true); return true; }
    if (k === K.PLAYPAUSE) { act('toggle'); return true; }
    if (k === K.STOP) { close(); return true; }
    if (k === K.REW) { userSeek(-30); return true; } if (k === K.FF) { userSeek(30); return true; }
    if (menuOpen || osdOpen) { if (osdOpen) { clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 6000); } return false; }
    if (k === K.LEFT) { userSeek(-SEEK_STEP); return true; } if (k === K.RIGHT) { userSeek(SEEK_STEP); return true; }
    if (k === K.OK) { act('toggle'); return true; }
    if (k === K.UP || k === K.DOWN) { showOsd(true); return true; }
    return false;
  }
  // Flush on background/suspend; refresh when visible again.
  document.addEventListener('visibilitychange', function () {
    if (!session || !v) return;
    if (document.hidden) { if (!v.paused) v.pause(); session.background(v.currentTime * 1000).catch(onSaveError); }
    else session.refresh().then(function (r) { if (r.changed && v.paused) { state.programmaticSeek = true; v.currentTime = r.resumeMs / 1000; App.toast(T.resumeAt + ' ' + fmt(r.resumeMs / 1000)); } }).catch(function () {});
  });
  window.addEventListener('beforeunload', function () { if (session && v) session.background(v.currentTime * 1000).catch(function () {}); });

  window.Player = { open: open, close: close, onKey: onKey, isOpen: function () { return !$('player').classList.contains('hidden'); }, fmt: fmt, session: function () { return session; } };
})();
