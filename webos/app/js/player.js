/* Player: HTML5 <video> on the TV's media pipeline, playing the HTTP URL returned by the router's
 * ContentDirectory. It handles resume, save cadence, seek, subtitles (WebVTT track, with an overlay
 * fallback), audio tracks and the accuracy samples for the acceptance test. */
(function () {
  'use strict';
  var HH = window.HH;
  var v, osd, menu, overlay, session, entry, profile, opts, state = {};
  var SEEK_STEP = 10, SIZES = [0.7, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2], DELAY_STEP = 500;
  var autoChain = 0;   // episodes started by the countdown without a key press; after STILL_AFTER the app asks "Încă te uiți?"
  var STILL_AFTER = 3, STILL_EXIT_S = 600;   // nobody answers the question for 10 minutes: the player closes by itself

  function $(id) { return document.getElementById(id); }
  /** "11:09" / "1:02:03": the bar's time left and the scrub bubble (Netflix shows no leading zero hours). */
  function clock(sec) { sec = Math.max(0, Math.round(sec || 0)); var h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s; }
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
      subToken: 0, userPickedSub: false, subPrefKey: 'hh.subPref.' + p.profileId + '.' + (e.titleKey || ''),
      delayKey: 'hh.subDelay.' + (e.titleKey || e.itemId), chapters: null, skip: null, skipped: {}, upnext: null, upnextDismissed: false, completed: false, loading: true };
    state.subDelayMs = Data.lsGet(state.delayKey, 0) || 0;
    state.subPref = HH.subtitles.newerPref(Data.lsGet(state.subPrefKey, null), null);
    loadSharedSubPref();
    state.skip = Skips.forEntry(e, null, e.durationMs || 0);
    applySubStyle(); hideSkip(); hideUpNext();
    v = $('video'); osd = $('osd'); menu = $('player-menu'); overlay = $('subs-overlay');
    hidePauseScreen();
    if (!e.dlna || !e.dlna.url) { App.toast(T.notOnDlna); return Promise.resolve(false); }
    $('player').classList.remove('hidden'); $('screen').classList.add('hidden');
    busy(true);   // the stick answers first, then the router starts the file
    var t = e.titleKey && Data.lib().titles[e.titleKey];
    $('osd-title').textContent = t ? t.title : (opts.title || e.fileName || '');
    $('osd-sub').textContent = t && e.kind !== 'movie' ? HH.library.episodeLabel(e) + ' · ' + Meta.episodeName(e) : (t && t.year ? String(t.year) : '');
    overlay.innerHTML = ''; clearTracks();
    var sid = HH.progress.randId(10);
    session = new HH.progress.ProgressSession({ store: Data.store, sessionId: sid, onState: syncLabel,
      persistQueue: Data.persistPending(profile.profileId, e.itemId, sid, function () { return session.observed; }) }, profile.profileId, e.itemId, e.durationMs || 0);
    var st = state;
    return session.start().catch(function (err) {
      if (state !== st || st.closing) return null;
      App.toast(T.offline); var cached = (Data.lsGet('hh.progress.' + profile.profileId, {}) || {})[e.itemId];
      return { record: cached || null, resumeMs: HH.progress.resumePointMs(cached), offline: true, error: err };
    }).then(function (r) {
      // Back pressed while the stick was still answering: the episode is closed, nothing may start playing behind the menus
      if (!r || state !== st || st.closing) return false;
      var startAt = opts.mode === 'start' ? 0 : r.resumeMs;
      state.target = startAt / 1000;
      if (opts.mode === 'start' && r.record && r.record.positionMs > 0) session.startOver().catch(function () {});
      bindVideo();
      v.src = e.dlna.url;
      v.load();
      // a fresh bar: the focus kept from the episode before (often "Următorul") made one more OK skip a second episode
      state.loading = false; osd.classList.add('hidden'); showOsd(true); state.osdAuto = true;   // shown by the app at the start: Back leaves at once
      loadSubtitles();
      return true;
    });
  }

  function bindVideo() {
    v.onloadedmetadata = function () {
      if (!session || state.closing) return;
      if (v.duration && isFinite(v.duration)) session.durationMs = Math.round(v.duration * 1000);
      updateSkips();
      if (state.target > 0) { state.programmaticSeek = true; state.seekIssuedAt = Date.now(); v.currentTime = state.target; }
      play();
      listAudio(); scanInband();
    };
    if (v.textTracks) v.textTracks.onaddtrack = function () { if (session && !state.closing) scanInband(); };
    v.onwaiting = function () { if (session && !state.closing) busy(true); };
    v.onseeking = function () { if (session && !state.closing) busy(true); };
    v.oncanplay = function () { if (v.paused) busy(false); };
    v.onplaying = function () {
      paintToggle(); busy(false);
      if (!session || state.closing) return;
      if (!state.firstFrame) {
        state.firstFrame = true;
        // First displayed frame after the resume seek: record target vs observed (acceptance samples).
        setTimeout(function () { Diag.sample({ itemId: entry.itemId, profile: profile.name, targetSec: state.target, observedSec: +v.currentTime.toFixed(3),
          diffSec: +(v.currentTime - state.target).toFixed(3), firstFrameMs: Date.now() - state.startWall, mode: opts.mode || 'resume' }); }, 50);
      }
    };
    v.onseeked = function () {
      busy(false);   // still playing and the picture not there yet: 'waiting' shows the ring again
      if (!session || state.closing) return;
      if (state.skipGraceUntil > Date.now()) state.skipGraceUntil = Math.max(state.skipGraceUntil, Date.now() + 600);   // a slow jump: keep OK quiet a bit after it lands
      embedSeek(); Stats.gap();
      if (state.programmaticSeek) { state.programmaticSeek = false; return; }
      session.seeked(v.currentTime * 1000).catch(onSaveError);
    };
    v.onpause = function () { paintToggle(); busy(false); if (session && !state.closing) armPauseScreen(); Stats.gap(); Stats.flush(); if (session && !v.ended && !state.closing && !state.nextPending && !state.completed) session.pause(v.currentTime * 1000).catch(onSaveError); };
    v.onplay = function () { paintToggle(); hidePauseScreen(); };
    v.ontimeupdate = function () {
      if (!session || state.closing) return;
      var t = v.currentTime, d = v.duration || 0;
      if (!v.paused && !v.seeking && state.firstFrame) { session.tick(t * 1000).catch(onSaveError); Stats.played(profile.profileId, entry, t); } else Stats.gap();   // "Statisticile tale": seconds really played
      paintSeek(state.userSeekTarget !== null ? state.userSeekTarget : t);   // only while the bar shows (or a seek is being chosen)
      renderOverlay(t);
      tickSkips(t);
      embedTick(t);
    };
    v.onended = function () {
      if (!session || state.closing) return;
      if (!state.completed) { state.completed = true; Stats.done(profile.profileId, entry); session.complete().catch(onSaveError); }
      hideSkip();
      if (state.nextPending) return;   // "Redă acum" already pressed: the next episode is on its way
      var nx = HH.library.nextEpisode(Data.lib(), entry.itemId);
      if (!nx) return close();
      if (!osd.classList.contains('hidden') && menu.classList.contains('hidden')) quietOsd();   // nothing left to control: the card has the remote
      if (state.upnext) state.upnext.at = Date.now();
      else showUpNext(nx, state.upnextDismissed);   // closed during the credits: offered again now, but it no longer starts by itself
    };
    v.onerror = function () {
      busy(false);
      if (!session || state.closing || !v.getAttribute('src')) return;   // the file was let go on purpose
      var err = v.error, code = err ? err.code : 0;
      Diag.log('bad', 'Playback error code ' + code + ' (' + ({ 1: 'aborted', 2: 'network', 3: 'decode', 4: 'format not supported' })[code] + ') for ' + entry.fileName + ' ' + (entry.dlna.mime || ''));
      App.toast(T.playError + ' (' + code + ')');
      Luna.svc('probeUrl', { url: entry.dlna.url, size: entry.size }).then(function (pr) { Diag.log('info', 'Tracks: ' + Diag.trackSummary(pr)); }).catch(function () {});
    };
  }
  function onSaveError() {
    var st = state, s = session; if (!s) return;
    clearTimeout(st.retryTimer);
    st.retryTimer = setTimeout(function () { if (session === s && state === st) s.flush().catch(onSaveError); }, s.retryDelayMs());
  }

  // ---------- subtitles ----------
  // a removed <track> whose cue is on screen keeps showing it unless the track is disabled first
  function clearTracks() { Array.prototype.slice.call(document.querySelectorAll('#video track')).forEach(function (t) { try { if (t.track) t.track.mode = 'disabled'; } catch (e) { /* ignore */ } if (t.src && t.src.indexOf('blob:') === 0) URL.revokeObjectURL(t.src); t.remove(); }); }
  function loadSubtitles() {
    var list = [];
    (entry.subs || []).forEach(function (s) { list.push({ label: s.label, lang: s.lang, format: s.format, kind: s.kind, flags: s.flags, src: 'smb', path: s.path }); });
    ((entry.dlna && entry.dlna.captions) || []).forEach(function (c) { var f = /ass|ssa/i.test(c.type) ? 'ass' : /vtt/i.test(c.type) ? 'vtt' : 'srt'; list.push({ label: 'DLNA · ' + f.toUpperCase(), lang: null, format: f, kind: 'text', flags: [], src: 'dlna', url: c.url }); });
    state.subs = list;
    // Embedded tracks are probed for the panel. If the TV hands them to the app as text tracks, scanInband() makes them selectable.
    var st0 = state;
    if (/matroska|webm|mkv/i.test(entry.dlna.mime || entry.path)) retrying(function () { return Luna.svc('probeUrl', { url: entry.dlna.url, size: entry.size }); },
      function () { return state === st0 && !st0.closing; }, 'Track list').then(function (pr) {
      if (state !== st0 || st0.closing) return;   // another episode started meanwhile
      state.probe = pr;
      if (pr.chapters && pr.chapters.length) { state.chapters = pr.chapters; updateSkips(); Diag.log('info', 'Chapters: ' + pr.chapters.map(function (c) { return (c.name || '?') + ' ' + fmt(c.start / 1000); }).join(', ')); }
      if (state.subs.some(function (s) { return s.inband; })) return;
      // text tracks (SRT/ASS) are read from the file by the service; bitmap ones (PGS/VobSub) cannot be shown
      (pr.tracks || []).filter(function (t) { return t.type === 'subtitle'; }).forEach(function (t) {
        var readable = t.subKind !== 'bitmap' && !!t.number && !!pr.segmentStart, forced = !!t.forced || HH.subtitles.isForcedTrackName(t.name || '');
        var name = t.name ? t.name + (t.lang && t.lang !== 'und' ? ' (' + t.lang + ')' : '') : (t.lang || 'und');
        state.subs.push({ label: name + ' · ' + t.codec + ' · ' + (t.subKind === 'bitmap' ? T.bitmapSub : readable ? T.embedded : T.embeddedNotExposed),
          lang: HH.subtitles.langOf(t.lang) || HH.subtitles.langOfTrackName(t.name || ''), kind: t.subKind, flags: forced ? ['forced'] : [], embedded: true,
          disabled: !readable, mkv: readable ? { track: t.number, ass: t.subKind === 'styled' } : null });
      });
      Diag.log('info', 'Tracks: ' + Diag.trackSummary(pr));
      autoChooseSubtitle();
    }).catch(function (e) { if (state === st0 && !st0.closing) Diag.log('bad', 'Track list not readable, embedded subtitles and chapters missing: ' + e.message); });
    autoChooseSubtitle();
  }
  /** A read that failed because the router answered slowly is tried again (by default 10 more times, about 4 minutes of
   *  waiting between them, plus however long each slow answer takes), as long as still() says the same episode and track
   *  are wanted. Resolves with the first answer; rejects with the last error. */
  var RETRY_MS = [2000, 5000, 10000, 20000, 30000, 30000, 30000, 30000, 30000, 30000];
  function retrying(read, still, what, tries) {
    var waits = RETRY_MS.slice(0, tries === undefined ? RETRY_MS.length : tries);
    return new Promise(function (resolve, reject) {
      var n = 0;
      (function attempt() {
        Promise.resolve().then(read).then(resolve, function (e) {
          if (!still()) return reject(e);
          if (n >= waits.length) return reject(e);
          Diag.log('warn', what + ' not read (' + e.message + '), trying again in ' + waits[n] / 1000 + ' s');
          setTimeout(function () { if (still()) attempt(); else reject(e); }, waits[n++]);
        });
      })();
    });
  }
  /** Romanian by default, else English; a track the viewer picked for this title (or turning subtitles off) is remembered
   *  for the next episodes, on every device: the choice is saved on the stick (prefs/<profileId>), newest wins. */
  function rememberedSub() { return HH.subtitles.rememberedChoice(state.subPref); }
  function loadSharedSubPref() {
    var st = state, e = entry, p = profile;
    if (!e.titleKey || !Data.settings.share || !Data.settings.share.host) return;
    Data.store.get(HH.subtitles.prefCollection(p.profileId), HH.subtitles.prefKey(e.titleKey)).then(function (r) {
      if (state !== st) return;
      var n = HH.subtitles.newerPref(st.subPref, r);
      if (n !== st.subPref) { st.subPref = n; Data.lsSet(st.subPrefKey, n); autoChooseSubtitle(); }
    }, function (err) { Diag.log('warn', 'subtitle choice not readable from the stick: ' + err.message); });
  }
  function saveSubPref(i) {
    var pref = { titleKey: entry.titleKey || '', sub: HH.subtitles.preference(i < 0 ? null : state.subs[i]), at: Date.now() };
    state.subPref = pref; Data.lsSet(state.subPrefKey, pref);
    if (!entry.titleKey || !Data.settings.share || !Data.settings.share.host) return;
    Data.store.put(HH.subtitles.prefCollection(profile.profileId), HH.subtitles.prefKey(entry.titleKey), pref)
      .catch(function (err) { Diag.log('warn', 'subtitle choice not saved on the stick: ' + err.message); });
  }
  function autoChooseSubtitle() {
    if (state.userPickedSub) return;
    var rem = rememberedSub(), idx = HH.subtitles.chooseTrack(state.subs, rem, Data.settings.subtitlePrefs);
    if (idx === state.subIndex) return;
    Diag.log('info', 'Subtitles chosen by the app: ' + (idx < 0 ? 'none' : state.subs[idx].label) + ' (remembered: ' + (rem || '-') + '; tracks: ' +
      state.subs.map(function (t) { return (t.lang || '?') + (t.disabled ? ' off' : '') + ((t.flags || []).indexOf('forced') >= 0 ? ' forced' : ''); }).join(', ') + ')');
    selectSubtitle(idx, true);
  }
  function ourTracks() { return Array.prototype.map.call(document.querySelectorAll('#video track'), function (t) { return t.track; }); }
  function scanInband() {
    var tt = v.textTracks, mine = ourTracks(), added = 0; if (!tt) return;
    for (var i = 0; i < tt.length; i++) {
      var tr = tt[i];
      if (mine.indexOf(tr) >= 0 || (tr.kind !== 'subtitles' && tr.kind !== 'captions') || state.subs.some(function (s) { return s.inband === tr; })) continue;
      var label = tr.label || tr.language || (T.track + ' ' + (i + 1));
      state.subs.push({ label: label + ' · ' + T.embedded, lang: HH.subtitles.langOf(tr.language) || HH.subtitles.langOfTrackName(label), kind: 'text', flags: [], inband: tr });
      added++;
    }
    if (!added) return;
    var sel = state.subs[state.subIndex];
    state.subs = state.subs.filter(function (s) { return !(s.embedded && s.disabled); });
    state.subIndex = sel ? state.subs.indexOf(sel) : -1;
    Diag.log('ok', 'The TV exposes ' + added + ' embedded subtitle track(s) to the app');
    autoChooseSubtitle();
  }
  /** With a delay set, the TV's own track stays hidden and the overlay draws its cues shifted. */
  function showInband(tr) {
    var tt = v.textTracks, mine = ourTracks(); if (!tt) return;
    state.inband = tr || null;
    for (var i = 0; i < tt.length; i++) if (mine.indexOf(tt[i]) < 0) tt[i].mode = tt[i] === tr ? (offsetMs() ? 'hidden' : 'showing') : 'disabled';
  }
  function offsetMs() { return (Data.settings.subtitleOffsetMs || 0) + (state.subDelayMs || 0); }
  function fetchBytes(s) {
    if (s.src === 'smb') return Luna.svc('shareRead', { cfg: Data.settings.share, path: s.path }).then(function (r) { return b64(r.base64); });
    return Luna.svc('fetchText', { url: s.url }).then(function (r) { return b64(r.base64); });
  }
  function b64(s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function selectSubtitle(i, auto) {
    clearTracks(); stopEmbedded(); state.overlayCues = null; state.subConv = null; overlay.innerHTML = ''; state.subIndex = i; showInband(null);
    var token = ++state.subToken;
    if (!auto) { state.userPickedSub = true; saveSubPref(i); }
    if (i < 0) return;
    var s = state.subs[i]; if (!s || s.disabled) return;
    if (s.inband) { showInband(s.inband); return; }
    if (s.mkv) { startEmbedded(s); return; }
    var st = state;
    retrying(function () { return fetchBytes(s); }, function () { return state === st && !st.closing && token === st.subToken && !!session; }, 'Subtitle ' + s.label).then(function (bytes) {
      if (state !== st || st.closing || token !== st.subToken || !session) return;   // another track or another episode meanwhile
      var conv = HH.subtitles.convert(bytes, s.format, { lang: s.lang });
      Diag.log('info', 'Subtitle ' + s.label + ': ' + conv.cues.length + ' cues, ' + conv.encoding + (conv.plainFallback ? ', ' + T.plainFallback : ''));
      var useOverlay = Data.settings.subtitleRenderer === 'overlay' || (conv.styled && Data.settings.subtitleRenderer !== 'track');
      if (useOverlay) { state.overlayCues = conv; state.overlayStyles = conv.styles; return; }
      state.subConv = conv; state.subTrackLabel = s;
      attachTrack(conv, s, true);
    }).catch(function (e) { if (state === st && !st.closing) Diag.log('bad', 'Subtitle load failed: ' + e.message); });
  }
  /** A WebVTT <track> built from the cues, shifted by the delay; built again when the delay changes. */
  function attachTrack(conv, s, check) {
    clearTracks();
    var tr = document.createElement('track');
    tr.kind = 'subtitles'; tr.label = s.label; tr.srclang = s.lang || 'und'; tr.default = true;
    tr.src = URL.createObjectURL(new Blob([HH.subtitles.toVtt(conv.cues, { offsetMs: offsetMs() })], { type: 'text/vtt' }));
    v.appendChild(tr);
    try { tr.track.mode = 'showing'; } catch (e) { /* ignore */ }
    if (check) setTimeout(function () {
      if (state.subConv !== conv) return;
      var n = tr.track && tr.track.cues ? tr.track.cues.length : 0;
      Diag.log(n ? 'ok' : 'warn', 'WebVTT <track> attached: ' + n + ' cues loaded' + (n ? '' : ' – switching to overlay renderer'));
      if (!n) { tr.track.mode = 'disabled'; state.subConv = null; state.overlayCues = conv; }
    }, 2000);
  }
  // ---------- subtitle size and delay ----------
  function subScale() { var x = Data.settings.subtitleScale || 1; return SIZES.indexOf(x) >= 0 ? x : 1; }
  function applySubStyle() {
    var st = $('sub-style'); if (!st) { st = document.createElement('style'); st.id = 'sub-style'; document.head.appendChild(st); }
    var k = subScale();
    st.textContent = '#video::cue{font-size:' + Math.round(46 * k) + 'px}#subs-overlay{font-size:' + Math.round(48 * k) + 'px}';
  }
  function changeSize(dir) {
    var i = SIZES.indexOf(subScale()) + dir; if (i < 0 || i >= SIZES.length) return;
    Data.settings.subtitleScale = SIZES[i]; Data.saveSettings(); applySubStyle();
  }
  var delayTimer = null;
  function changeDelay(dir) {
    state.subDelayMs = Math.max(-60000, Math.min(60000, (state.subDelayMs || 0) + dir * DELAY_STEP));
    if (state.subDelayMs) Data.lsSet(state.delayKey, state.subDelayMs); else { try { localStorage.removeItem(state.delayKey); } catch (e) { /* ignore */ } }
    clearTimeout(delayTimer);
    var st = state;
    delayTimer = setTimeout(function () {   // several presses in a row rebuild the track once
      if (state !== st || st.closing) return;
      if (state.subConv && state.subTrackLabel) attachTrack(state.subConv, state.subTrackLabel, false);
      if (state.inband) showInband(state.inband);
      overlay.innerHTML = ''; renderOverlay(v.currentTime);
    }, 350);
  }
  function fmtDelay(ms) { var x = (ms / 1000).toFixed(1); if (window.LANG !== 'en') x = x.replace('.', ','); return (ms > 0 ? '+' : ms < 0 ? '' : '') + x.replace('-', '−') + ' s'; }
  // ---------- subtitles inside the MKV ----------
  // The TV's player shows embedded subtitles only in LG's own apps, so the service reads them from the file (4 MB at a time,
  // skipping video and fonts): from a few seconds before the current spot, up to 5 minutes ahead of the picture, then it
  // waits and goes on when 3 minutes are left. That keeps the extra reading on the stick close to the film's own pace, so the
  // router is not kept busy for the share. A seek to a part not read yet moves the reading there. Lines appear as they arrive.
  var EMBED_CHUNK = 4194304;
  function stopEmbedded() { if (state) state.embedActive = null; }
  function startEmbedded(s) {
    state.embed = state.embed || {};
    var j = state.embed[s.mkv.track] || (state.embed[s.mkv.track] = { track: s.mkv.track, ass: s.mkv.ass, cues: [], seen: {}, ranges: [], cursor: null, ctx: null, jump: null, running: false, done: false, atEnd: false, resumeAt: null, errors: 0 });
    state.overlayCues = { cues: j.cues }; state.overlayStyles = {}; state.embedActive = j;
    renderOverlay(v.currentTime);
    var p = state.mkvIndex ? posFor(v.currentTime * 1000 - 5000) : null;   // picked again after a seek elsewhere: read here first
    if (p !== null && !j.running && !embedCovered(j, p)) { j.cursor = p; j.ctx = null; j.atEnd = false; j.resumeAt = null; }
    pumpEmbedded(j);
  }
  function mkvIndex() {
    var pr = state.probe, st = state;
    if (st.mkvIndex !== undefined) return Promise.resolve(st.mkvIndex);
    if (!pr || !pr.cuesOffset) { st.mkvIndex = null; return Promise.resolve(null); }
    return retrying(function () { return Luna.svc('mkvCues', { url: entry.dlna.url, offset: pr.cuesOffset, segmentStart: pr.segmentStart, scale: pr.timestampScale }, 30000); },
      function () { return state === st && !st.closing; }, 'MKV cluster index', 2)
      .then(function (r) { st.mkvIndex = r.points && r.points.length ? r.points : null; return st.mkvIndex; },
        function (e) { Diag.log('warn', 'MKV cluster index not readable: ' + e.message); return null; });   // left unknown: asked again next time
  }
  function posFor(ms) {
    var idx = state.mkvIndex, p = null; if (!idx) return null;
    for (var i = 0; i < idx.length && idx[i].ms <= ms; i++) p = idx[i].pos;
    return p !== null ? p : idx[0].pos;
  }
  function embedCovered(j, pos) { return j.ranges.some(function (r) { return pos >= r[0] && pos < r[1]; }); }
  function embedAddRange(j, a, b, ctx) {
    j.ranges.push([a, b, ctx]); j.ranges.sort(function (x, y) { return x[0] - y[0]; });
    var out = [];
    j.ranges.forEach(function (r) { var last = out[out.length - 1]; if (last && r[0] <= last[1]) { if (r[1] > last[1]) { last[1] = r[1]; last[2] = r[2]; } } else out.push(r.slice()); });
    j.ranges = out;
  }
  function embedAddCue(j, c) {
    var key = c.start + '|' + c.text; if (j.seen[key]) return; j.seen[key] = 1;
    var cue = { start: c.start, end: c.end || c.start + 4000, text: c.text }, lo = 0, hi = j.cues.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (j.cues[mid].start <= cue.start) lo = mid + 1; else hi = mid; }
    j.cues.splice(lo, 0, cue);
  }
  /** Where to read next: past what is already read. At the end of the file reading stops; earlier parts not read yet
   *  are read only if the viewer goes back there (embedSeek). */
  function embedAdvance(j, next, ctx) {
    j.cursor = next; j.ctx = ctx;
    for (var moved = true; moved;) { moved = false; j.ranges.forEach(function (r) { if (j.cursor >= r[0] && j.cursor < r[1]) { j.cursor = r[1]; j.ctx = r[2]; moved = true; } }); }
    if (j.cursor < entry.size) return;
    j.atEnd = true;
    var first = state.mkvIndex ? state.mkvIndex[0].pos : (state.probe.segmentStart || 0);
    j.done = j.ranges.length === 1 && j.ranges[0][0] <= first && j.ranges[0][1] >= entry.size;
  }
  function pumpEmbedded(j) {
    if (j.running || j.done) return;
    var st = state, ass = {}; ass[j.track] = j.ass; j.running = true;
    mkvIndex().then(function () {
      if (j.cursor === null) { j.cursor = posFor(v.currentTime * 1000 - 5000) || st.probe.segmentStart || 0; j.ctx = null; }
      else {   // the index came only now (it was not readable before): reading far behind the picture jumps to it
        var p = posFor(v.currentTime * 1000 - 5000);
        if (p !== null && p > j.cursor && !embedCovered(j, p)) { j.cursor = p; j.ctx = null; }
      }
      loop();
    });
    function loop() {
      if (state !== st || st.closing || st.embedActive !== j) { j.running = false; return; }
      var off = j.cursor;
      Luna.svc('mkvText', { url: entry.dlna.url, size: entry.size, offset: off, tracks: [j.track], ass: ass, ctx: j.ctx, scale: st.probe.timestampScale, bytes: window.__hhEmbedChunk || EMBED_CHUNK }, 60000).then(function (r) {
        if (state !== st) return;
        j.errors = 0;
        r.cues.forEach(function (c) { embedAddCue(j, c); });
        embedAddRange(j, off, r.next, r.ctx);
        var jumped = j.jump !== null;
        if (jumped) { j.cursor = j.jump; j.ctx = null; j.jump = null; } else embedAdvance(j, r.next, r.ctx);
        if (st.embedActive === j) renderOverlay(v.currentTime);
        if (j.done || j.atEnd) { j.running = false; Diag.log('ok', 'Embedded subtitles read from the file: ' + j.cues.length + ' lines so far (track ' + j.track + ')'); return; }
        if (!jumped && r.lastMs !== null && r.lastMs > v.currentTime * 1000 + 300000) { j.running = false; j.resumeAt = r.lastMs - 180000; return; }   // 5 min ahead: wait
        setTimeout(loop, 0);
      }, function (e) {
        Diag.log('warn', 'Embedded subtitles at byte ' + off + ': ' + e.message);
        if (++j.errors < 5) { if (j.jump !== null) { j.cursor = j.jump; j.ctx = null; j.jump = null; } setTimeout(loop, 2000); return; }
        // the router answering slowly for a while must not end the subtitles for the rest of the episode: after 5 misses in
        // a row reading rests and goes on quietly after 30 s more of playback (embedTick), or at once after a seek or a new pick
        j.running = false; j.resumeAt = v.currentTime * 1000 + 30000;
      });
    }
  }
  /** After a seek into a part not read yet, read there first. */
  function embedSeek() {
    var j = state.embedActive; if (!j || j.done || !state.mkvIndex) return;
    var p = posFor(v.currentTime * 1000 - 5000); if (p === null || embedCovered(j, p)) return embedTick(v.currentTime);
    if (j.running) j.jump = p; else { j.cursor = p; j.ctx = null; j.atEnd = false; j.resumeAt = null; pumpEmbedded(j); }
  }
  /** Reading paused 5 minutes ahead goes on once the picture is 3 minutes from the last line read. */
  function embedTick(t) {
    var j = state.embedActive;
    if (j && !j.running && !j.done && !j.atEnd && j.resumeAt !== null && t * 1000 >= j.resumeAt) { j.resumeAt = null; pumpEmbedded(j); }
  }

  function renderOverlay(t) {
    if (state.inband && offsetMs() && !state.overlayCues) return renderInbandShifted(t);
    if (!state.overlayCues) return;
    var cues = HH.subtitles.activeCues(state.overlayCues.cues, t * 1000 - offsetMs()), styles = state.overlayStyles || {};
    var html = cues.map(function (c) {
      var st = styles[c.style] || {}, css = st.primary ? 'color:' + st.primary + ';' : '';
      if (st.bold) css += 'font-weight:700;';
      return '<span class="cue' + (c.top || st.alignment >= 7 ? ' top' : '') + '" style="' + css + '">' + safe(c.text) + '</span>';
    }).join('');
    if (overlay.innerHTML !== html) overlay.innerHTML = html;
  }
  function renderInbandShifted(t) {
    var cl = state.inband.cues, tt = t - offsetMs() / 1000, out = [];
    if (cl) for (var i = 0; i < cl.length; i++) if (cl[i].startTime <= tt && cl[i].endTime > tt) out.push('<span class="cue">' + safe(String(cl[i].text || '')) + '</span>');
    var html = out.join(''); if (overlay.innerHTML !== html) overlay.innerHTML = html;
  }
  function safe(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/&lt;(\/?)(i|b|u)>/g, '<$1$2>').replace(/\n/g, '<br>'); }

  // ---------- audio ----------
  function listAudio() {
    var at = v.audioTracks; state.audio = [];
    if (!at) { state.audioSupported = false; return; }
    state.audioSupported = true;
    for (var i = 0; i < at.length; i++) state.audio.push({ label: at[i].label || at[i].language || (T.track + ' ' + (i + 1)), lang: at[i].language, enabled: at[i].enabled });
  }
  function selectAudio(i) { var at = v.audioTracks; if (!at) return; for (var k = 0; k < at.length; k++) at[k].enabled = k === i; listAudio(); }

  // ---------- OSD / menu ----------
  var osdTimer = null;
  function showOsd(autohide) {
    state.osdAuto = false;
    var keep = osd.classList.contains('hidden') ? null : (Nav.current() && Nav.current().dataset.act);
    // "recap", "intro" or null; the bar drawn as the episode opens looks at the spot it resumes from, not at 0
    var intro = offersSkip((!state.firstFrame && state.target ? state.target : v.currentTime) * 1000);
    hidePauseScreen();
    paintSeek(state.userSeekTarget !== null ? state.userSeekTarget : v.currentTime, true);   // drawn while still hidden: the knob does not slide in from the old spot
    void osd.offsetWidth;   // let that land before the transitions come back with the bar
    osd.classList.remove('hidden'); $('player').classList.add('osd-on'); hideSkip();
    drawActions(intro);
    Nav.setLayer(osd);
    Nav.focus(osd.querySelector('[data-act="' + (keep || (intro ? 'skip' : 'seek')) + '"]') || $('osd-seek'));
    $('osd-seek').onclick = function (ev) {   // Magic Remote pointer: jump to the clicked spot
      if (!ev.detail || !v.duration) return;
      var r = this.querySelector('.bar').getBoundingClientRect(), x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      userSeek(x * v.duration - (state.userSeekTarget !== null ? state.userSeekTarget : v.currentTime));
    };
    clearTimeout(osdTimer);
    if (autohide) osdTimer = setTimeout(hideOsd, 5000);
  }
  /** The bar's buttons; intro: the "Sari peste …" pill ("recap", "intro" or null). It sits where "De la început" is, so
   * when it comes or goes on an open bar the play controls do not move under the Magic Remote pointer. */
  function drawActions(intro) {
    var nx = entry && HH.library.nextEpisode(Data.lib(), entry.itemId), pv = entry && HH.library.previousEpisode(Data.lib(), entry.itemId);
    $('osd-actions').innerHTML = [
      '<span class="rbtn" data-f data-act="back10">' + Icon.x('back10') + '</span>',
      '<span class="rbtn big" data-f data-act="toggle">' + Icon.x(v.paused ? 'play' : 'pause') + '</span>',
      '<span class="rbtn" data-f data-act="fwd10">' + Icon.x('fwd10') + '</span>',
      '<span class="gap"></span>',
      hasEpisodes() ? '<span class="pill" data-f data-act="episodes">' + Icon.x('list') + ' ' + T.episodes + '</span>' : '',
      '<span class="pill" data-f data-act="tracks">' + Icon.x('captions') + ' ' + T.audioAndSubs + '</span>',
      intro ? '<span class="pill skip" data-f data-act="skip" data-seg="' + intro + '">' + Icon.x('skip') + ' ' + skipLabel(intro) + '</span>'
        : '<span class="pill" data-f data-act="startover">' + Icon.x('restart') + ' ' + T.startOver + '</span>',   // during the recap/intro "Sari peste …" takes its place
      pv ? '<span class="pill" data-f data-act="prev">' + Icon.x('prev') + ' ' + T.prevShort + '</span>' : '',
      nx ? '<span class="pill" data-f data-act="next">' + Icon.x('next') + ' ' + T.nextShort + '</span>' : ''
    ].join('');
    Array.prototype.forEach.call($('osd-actions').querySelectorAll('[data-act]'), function (b) {
      b.onclick = function (ev) {
        // a pointer click right after the pill came or went on the open bar was aimed at what used to be there
        if (ev && ev.detail && Date.now() - (state.actionsDrawnAt || 0) < 400) return;
        act(b.dataset.act);
      };
    });
  }
  /** The recap or intro starts (or ends) while the bar is open, e.g. the bar the app shows when an episode opens and a
   * recap from second 1: the "Sari peste …" pill comes (or goes) at once, like on Netflix, instead of only after the bar
   * hides. On the bar the app opened by itself it also takes the focus, so OK skips; a viewer moving around keeps theirs. */
  function syncSkipPill(seg) {
    var pill = $('osd-actions').querySelector('[data-act="skip"]');
    if (pill && seg && pill.dataset.seg !== seg) { pill.dataset.seg = seg; pill.innerHTML = Icon.x('skip') + ' ' + skipLabel(seg); return; }   // from the recap into the intro
    if (!!pill === !!seg) return;
    var cur = Nav.current(), inBar = cur && $('osd-actions').contains(cur), keep = inBar ? cur.dataset.act : null;
    drawActions(seg); state.actionsDrawnAt = Date.now();
    var bar = $('osd-actions'), kept = keep && bar.querySelector('[data-act="' + keep + '"]'), pillNow = bar.querySelector('[data-act="skip"]');
    if (seg && state.osdAuto) {
      Nav.focus(pillNow);
      clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 4000);   // time to see it before the bar the app opened goes away
    } else if (inBar) {
      // the focused button went away ("Sari peste rezumat" at the recap's end, "De la început" when it starts): the focus
      // goes to the button in its place, and an OK meant for the old one must not press the new one
      if (!kept) state.pillGoneUntil = Date.now() + 1500;
      Nav.focus(kept || pillNow || (state.osdAuto ? $('osd-seek') : bar.querySelector('[data-act="toggle"]')));
    }
  }
  /** Hides the controls and gives the remote back to the player, without looking at the intro/credits again. */
  function quietOsd() {
    clearTimeout(osdTimer);
    osd.classList.add('hidden'); menu.classList.add('hidden'); $('player').classList.remove('osd-on');
    if (!$('player').classList.contains('hidden')) Nav.setLayer($('player'));
  }
  function hideOsd() {
    clearTimeout(osdTimer);
    // paused under the card: the controls stay, or the OK meant to resume would start the next episode
    if (state.upnext && v && v.paused && !v.ended && !state.closing) { osdTimer = setTimeout(hideOsd, 5000); return; }
    osd.classList.add('hidden'); $('player').classList.remove('osd-on');
    // A controls timer left over from an episode already closed used to hand the remote to the hidden player, so the
    // arrows did nothing on the screen behind it (only the pointer worked) until Back redrew a screen.
    if ($('player').classList.contains('hidden') || state.closing) return;
    if (state.upnext) state.upnext.at = Date.now();
    Nav.setLayer(document.getElementById('player')); if (v) tickSkips(v.currentTime);
    if (v && v.paused && !v.ended && session) armPauseScreen();   // paused with no bar: the pause screen comes 10 s later
  }
  function act(a) {
    if (a === 'toggle' && v.ended && state.upnext) upNextGo(false);   // at the end "play" means the next episode, not this one again
    else if (a === 'toggle') { if (v.paused) { refreshThenPlay(); } else v.pause(); showOsd(true); }
    else if (a === 'back10') userSeek(-SEEK_STEP); else if (a === 'fwd10') userSeek(SEEK_STEP);
    else if (a === 'tracks') { listAudio(); showMenu('tracks'); }
    else if (a === 'episodes') showMenu('episodes');
    else if (a === 'skip') { if (skipSegment()) hideOsd(); }   // inside the 2 s after a jump nothing is skipped: the bar stays
    else if (a === 'startover') { state.skipped = {}; state.programmaticSeek = true; v.currentTime = 0; session.startOver().catch(onSaveError); play(); }
    else if (a === 'next' && state.upnext) upNextGo(false);   // the same as the card's button: once, and the credits count as watched
    else if (a === 'next') { var nx = HH.library.nextEpisode(Data.lib(), entry.itemId); if (nx) playNext(nx); }
    else if (a === 'prev') { var pv = HH.library.previousEpisode(Data.lib(), entry.itemId); if (pv) playNext(pv); }   // opens at its saved spot, like "Următorul"
  }
  /** Before resuming from a pause, check whether another device moved on (rule 3). */
  function play() { if (!v || !v.getAttribute('src')) return; var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); }
  function refreshThenPlay() {
    var st = state;
    if (!session) return;
    session.refresh().then(function (r) {
      if (state !== st || st.closing) return;
      if (r.changed) { state.programmaticSeek = true; v.currentTime = r.resumeMs / 1000; App.toast(T.resumeAt + ' ' + fmt(r.resumeMs / 1000) + ' (' + (r.record.device || '') + ')'); }
      play();
    }, function () { if (state === st && !st.closing) play(); });
  }
  function userSeek(delta) {
    var base = state.userSeekTarget !== null ? state.userSeekTarget : v.currentTime;
    state.userSeekTarget = Math.max(0, Math.min((v.duration || 1e9) - 1, base + delta));
    if (osd.classList.contains('hidden')) showOsd(false);
    paintSeek(state.userSeekTarget);
    clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 5000);
    clearTimeout(state.seekTimer);
    state.seekTimer = setTimeout(commitSeek, 900);   // 'seeked' then saves
  }
  function commitSeek() {
    clearTimeout(state.seekTimer);
    if (state.userSeekTarget === null) return;
    var t = state.userSeekTarget; state.userSeekTarget = null; state.skipped = {}; v.currentTime = t; paintSeek(t);   // went back into the recap/intro: offer it again
  }
  /** Netflix-style scrubbing on the focused bar: 10 s per press, faster while the key is held (up to 1/40 of the file). */
  var scrub = { n: 0, last: 0, dir: 0 };
  function scrubStep(dir) {
    var now = Date.now();
    if (now - scrub.last > 650 || dir !== scrub.dir) scrub.n = 0;
    scrub.n++; scrub.last = now; scrub.dir = dir;
    var n = scrub.n, step = n <= 3 ? 10 : n <= 8 ? 20 : n <= 16 ? 45 : 90;
    if (v.duration) step = Math.min(step, Math.max(10, Math.round(v.duration / 40)));
    userSeek(dir * step);
  }
  /** The big round button shows pause while the video plays and play while it is paused. */
  function paintToggle() { var b = $('osd-actions') && $('osd-actions').querySelector('[data-act="toggle"]'); if (b && v) b.innerHTML = Icon.x(v.paused ? 'play' : 'pause'); }
  /** The bar: transforms only (the TV's graphics chip moves them without redrawing); nothing is drawn while it is hidden. */
  function paintSeek(t, force) {
    var seeking = state.userSeekTarget !== null;
    if (!seeking) { $('osd-bubble').classList.add('hidden'); osd.classList.remove('seeking'); }
    if (!force && !seeking && osd.classList.contains('hidden')) return;
    var d = v.duration || 0, f = d ? Math.max(0, Math.min(1, t / d)) : 0, b = $('osd-bubble');
    $('osd-progress').style.transform = 'scaleX(' + f + ')';
    $('osd-krail').style.transform = 'translateX(' + (100 * f) + '%)';
    $('osd-brail').style.transform = 'translateX(' + Math.max(6, Math.min(94, 100 * f)) + '%)';
    var left = d ? clock(d - t) : ''; if ($('osd-left').textContent !== left) $('osd-left').textContent = left;
    try { $('osd-buffer').style.transform = 'scaleX(' + (d && v.buffered.length ? Math.min(1, v.buffered.end(v.buffered.length - 1) / d) : 0) + ')'; } catch (e) { /* ignore */ }
    if (seeking) { var j = Math.round(t) - Math.round(v.currentTime || 0); b.innerHTML = '<b>' + clock(t) + '</b><small>' + (j >= 0 ? '+' : '−') + clock(Math.abs(j)) + '</small>'; }
    b.classList.toggle('hidden', !seeking); osd.classList.toggle('seeking', seeking);
  }
  /** A short sign in the middle (play, pause) when the remote toggles the video. */
  function flash(icon) { var f = $('pflash'); if (!f) return; f.innerHTML = Icon.x(icon); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
  /** Loading ring, only after half a second (a quick seek does not blink it). */
  var busyTimer = null;
  function busy(on) {
    clearTimeout(busyTimer); var el = $('pbusy'); if (!el) return;
    if (!on) { el.classList.remove('on'); return; }
    var st = state;
    busyTimer = setTimeout(function () { if (state === st && !st.closing && !(v && v.paused && st.firstFrame && !v.seeking)) el.classList.add('on'); }, 500);
  }
  // ---------- pause screen: paused for 10 s with no bar → "Te uiți la", the title and the episode (any key goes back) ----------
  var pauseTimer = null, lastPauseMsg = null;
  function endsAt(now, remSec) { return T.pauseEndsAt.replace('{t}', HH.cozy.hhmm(new Date(now.getTime() + remSec * 1000))); }
  function armPauseScreen() { clearTimeout(pauseTimer); var st = state; pauseTimer = setTimeout(function () { if (state === st) showPauseScreen(); }, window.__hhPauseScreenMs || 10000); }
  function showPauseScreen() {
    if (!v || !v.paused || v.ended || !session || !state.firstFrame || state.closing || state.nextPending || state.loading || state.upnext || state.userSeekTarget !== null ||
      !menu.classList.contains('hidden') || !osd.classList.contains('hidden') || $('player').classList.contains('hidden')) return;
    drawPauseScreen();
  }
  function drawPauseScreen() {
    var box = $('pausescr'), d = v.duration || 0, t = v.currentTime || 0, sub = $('osd-sub').textContent, cut = sub.indexOf(' · ');
    var ep = entry.kind !== 'movie' && cut > 0 ? '<b>' + esc(sub.slice(0, cut)) + '</b>' + esc(sub.slice(cut)) : esc(sub);
    // the episode's (or the film's) description, from the details already saved for the library; none known = no line
    var md = entry.kind !== 'movie' ? Meta.episode(entry) : Meta.get(entry.titleKey), desc = md && md.overview ? String(md.overview) : '';
    var left = d ? T.pauseLeft.replace('{n}', Math.max(1, Math.round((d - t) / 60))) : '', bar = d ? '<div class="bar"><i style="transform:scaleX(' + Math.min(1, t / d) + ')"></i></div>' : '';
    var arts = pauseArt(), title = esc($('osd-title').textContent), hint = '<span class="ic">' + Icon.x('pause') + '</span>';
    // the cozy part (2026-12-21, mockup 7): the clock, a message that changes (some with the profile's name) and when the
    // episode would end if it went on now
    var now = new Date(), msg = HH.cozy.pausePick(T.pauseMsgs, now, profile && profile.name, lastPauseMsg);
    if (msg) lastPauseMsg = msg.raw;
    var rem = d && isFinite(d) ? Math.max(0, d - t) : 0, ends = rem ? endsAt(now, rem) : '';
    var cozy = '<div class="cozy"><div class="cclk">' + HH.cozy.hhmm(now) + '</div>' + (msg ? '<div class="cmsg">' + Icon.x('mug') + '<span>' + esc(msg.text) + '</span></div>' : '') +
      (ends ? '<div class="cend">' + esc(ends) + '</div>' : '') + '</div>';
    stopPauseMotion();
    box.classList.toggle('withd', !!desc); box.classList.toggle('withbg', arts.length > 0); box.classList.remove('amb');
    // B: pictures of the title in turn (slow zoom/pan) with the text drifting; C (after 5 min): the pictures darkened, a clock block that wanders
    box.innerHTML = (arts.length ? '<div class="pbg">' + arts.map(function (u, i) { return '<div class="pslide" data-i="' + i + '">' + Meta.img(u, 'pimg') + '</div>'; }).join('') + '</div>' : '') +
      '<div class="pshade"></div><div class="pdark"></div>' +
      '<div class="pmv pmq"><div class="pdr"><div class="q"><div class="k">' + T.watchingNow + '</div><h1>' + title + '</h1>' + (sub ? '<div class="epl">' + ep + '</div>' : '') +
      (desc ? '<div class="desc">' + esc(desc) + '</div>' : '') + (d ? '<div class="pos">' + left + bar + '</div>' : '') + cozy + '</div></div></div>' +
      '<div class="pmv pmz"><div class="pdr r"><div class="pz">' + hint + '<div><div class="l">' + T.pausedLbl + '</div><div class="s">' + T.pauseAnyKey + '</div></div></div></div></div>' +
      '<div class="pmv psv"><div class="pdr"><div class="svi"><div class="clk"></div><div class="t">' + title + '</div><div class="e">' + ep + (left ? ' · ' + esc(left) : '') + '</div>' + bar +
      '<div class="p">' + hint + T.pausedLbl + ' · ' + T.pauseAnyKey + '</div></div></div></div>';
    hideSkip();
    box.classList.remove('hidden'); void box.offsetWidth; box.classList.add('on'); $('player').classList.add('paused-scr');
    state.pauseScr = true;
    startPauseMotion(box);
  }
  /** Pictures for the pause screen: the episode's still, the title's backdrop, then stills of other episodes (at most 4: memory on the TV). */
  function pauseArt() {
    var list = [], m = Meta.get(entry.titleKey), em = entry.kind !== 'movie' ? Meta.episode(entry) : null;
    function add(u) { if (u && list.indexOf(u) < 0 && list.length < 4) list.push(u); }
    add(em && em.still); add(m && m.backdrop);
    if (m && m.episodes) Object.keys(m.episodes).forEach(function (k) { add(m.episodes[k] && m.episodes[k].still); });
    return list;
  }
  // nothing may stand still on an OLED: the text moves to another spot every minute (it also drifts a little all the time),
  // the pictures change every 8 s, and after 5 minutes only a dim clock block is left, moving every 45 s
  var QSPOTS = [[0, 0], [0, 60], [160, 40], [160, -70], [60, -40]], ZSPOTS = [[0, 0], [-40, -30], [-60, 10], [0, -50], [-20, -20]];   // paired so the two never meet
  var SVSPOTS = [[160, 560], [1060, 160], [180, 160], [1000, 600], [560, 380]];
  var pm = { slide: null, spot: null, amb: null, clock: null, fade: null, cozy: null, idx: 0, n: 0, k: 0 };
  function startPauseMotion(box) {
    var slides = box.querySelectorAll('.pslide'), slideMs = window.__hhPauseSlideMs || 8000;
    pm.idx = 0; pm.n = slides.length; pm.k = 0;
    if (pm.n) { slides[0].className = 'pslide on kb0' + (pm.n === 1 ? ' solo' : ''); }
    if (pm.n > 1) pm.slide = setInterval(function () {
      var prev = slides[pm.idx]; pm.idx = (pm.idx + 1) % pm.n; var cur = slides[pm.idx];
      prev.classList.remove('on'); cur.className = 'pslide on kb' + (pm.idx % 4);
      setTimeout(function () { if (!prev.classList.contains('on')) prev.className = 'pslide'; }, 2000);   // its zoom stops once it has faded out
    }, slideMs);
    pm.spot = setInterval(function () { moveSpot(box, false); }, window.__hhPauseSpotMs || 60000);
    // the clock and the end time move on while paused
    var rem = v && v.duration && isFinite(v.duration) ? Math.max(0, v.duration - (v.currentTime || 0)) : 0;
    pm.cozy = setInterval(function () {
      var c = box.querySelector('.cclk'), e = box.querySelector('.cend'), n = new Date(), ct = HH.cozy.hhmm(n);
      if (c && c.textContent !== ct) c.textContent = ct;
      if (e && rem) { var et = endsAt(n, rem); if (e.textContent !== et) e.textContent = et; }
    }, 15000);
    pm.amb = setTimeout(function () {
      box.classList.add('amb'); clearInterval(pm.spot); clearTimeout(pm.fade); pm.k = 0;
      [box.querySelector('.pmq'), box.querySelector('.pmz')].forEach(function (el) { if (el) el.classList.remove('out'); }); placeSaver(box); tickClock(box);
      pm.clock = setInterval(function () { tickClock(box); }, 15000);
      pm.spot = setInterval(function () { moveSpot(box, true); }, window.__hhPauseSaverMoveMs || 45000);
    }, window.__hhPauseAmbientMs || 300000);
  }
  function moveSpot(box, saver) {
    var els = saver ? [box.querySelector('.psv')] : [box.querySelector('.pmq'), box.querySelector('.pmz')];
    els.forEach(function (el) { if (el) el.classList.add('out'); });
    clearTimeout(pm.fade);
    pm.fade = setTimeout(function () {
      pm.k++;
      if (saver) placeSaver(box);
      else { var q = QSPOTS[pm.k % QSPOTS.length], z = ZSPOTS[pm.k % ZSPOTS.length];
        els[0].style.transform = 'translate3d(' + q[0] + 'px,' + q[1] + 'px,0)'; els[1].style.transform = 'translate3d(' + z[0] + 'px,' + z[1] + 'px,0)'; }
      els.forEach(function (el) { if (el) el.classList.remove('out'); });
    }, 1300);
  }
  function placeSaver(box) { var el = box.querySelector('.psv'), p = SVSPOTS[pm.k % SVSPOTS.length]; if (el) el.style.transform = 'translate3d(' + p[0] + 'px,' + p[1] + 'px,0)'; }
  function tickClock(box) { var c = box.querySelector('.psv .clk'), n = new Date(); if (c) c.textContent = (n.getHours() < 10 ? '0' : '') + n.getHours() + ':' + (n.getMinutes() < 10 ? '0' : '') + n.getMinutes(); }
  function stopPauseMotion() { clearInterval(pm.slide); clearInterval(pm.spot); clearTimeout(pm.amb); clearInterval(pm.clock); clearTimeout(pm.fade); clearInterval(pm.cozy); pm.slide = pm.spot = pm.amb = pm.clock = pm.fade = pm.cozy = null; }
  var pauseClear = null;
  function hidePauseScreen() {
    clearTimeout(pauseTimer); stopPauseMotion();
    var box = $('pausescr');
    if (box && box.classList.contains('on')) {
      box.classList.remove('on'); box.classList.add('hidden');
      // once faded out, drop the pictures and their animations (nothing keeps running behind the player)
      clearTimeout(pauseClear); pauseClear = setTimeout(function () { if (!box.classList.contains('on')) { box.innerHTML = ''; box.classList.remove('amb'); } }, 400);
    } else if (box) { box.classList.remove('on'); box.classList.add('hidden'); }
    var pl = $('player'); if (pl) pl.classList.remove('paused-scr');
    if (state) state.pauseScr = false;
  }
  /** "Episoade": the episodes of the season (tabs for the other seasons), the one playing marked; OK opens one at its saved spot. */
  var seasonsCache = { entry: null, lib: null, list: [] };
  function seasonsNow() {
    var lib = Data.lib(); if (seasonsCache.entry === entry && seasonsCache.lib === lib) return seasonsCache.list;
    var t = entry && entry.kind !== 'movie' && lib.titles[entry.titleKey];
    seasonsCache = { entry: entry, lib: lib, list: t ? HH.library.seasons(t) : [] };
    return seasonsCache.list;
  }
  function hasEpisodes() { var ss = seasonsNow(); return ss.length > 1 || (ss.length === 1 && ss[0].entries.length > 1); }
  function showMenu(kind, arg) {
    var html = '', focusSel = null;
    function item(sel, attrs, text) { return '<div class="item' + (sel ? ' sel' : '') + '" ' + attrs + '><span class="chk">' + Icon.x('check') + '</span>' + esc(text) + '</div>'; }
    if (kind === 'tracks') {
      var audio = state.audioSupported && state.audio.length ? state.audio.map(function (a, i) { return item(a.enabled, 'data-f data-k="a" data-i="' + i + '" data-id="a' + i + '"', a.label); }).join('')
        : '<div class="empty">' + (state.audioSupported ? T.oneAudio : T.audioLocked) + '</div>' +
          (state.probe ? (state.probe.tracks || []).filter(function (t) { return t.type === 'audio'; }).map(function (t) { return '<div class="item off"><span class="chk"></span>' + esc((t.lang || 'und') + ' · ' + t.codec + (t.channels ? ' ' + t.channels + 'ch' : '')) + '</div>'; }).join('') : '');
      var subs = item(state.subIndex < 0, 'data-f data-k="s" data-i="-1" data-id="s-1"', T.off) + state.subs.map(function (s, i) {
        return s.disabled ? '<div class="item off"><span class="chk"></span>' + esc(s.label) + '</div>' : item(i === state.subIndex, 'data-f data-k="s" data-i="' + i + '" data-id="s' + i + '"', s.label);
      }).join('');
      var adj = '<div class="adj"><span class="lbl">' + Icon.x('text') + ' ' + T.subSize + '</span><span class="rbtn sm" data-f data-adj="size" data-d="-1" data-id="size-1">A−</span>' +
        '<span class="val">' + Math.round(subScale() * 100) + '%</span><span class="rbtn sm" data-f data-adj="size" data-d="1" data-id="size1">A+</span></div>' +
        '<div class="adj"><span class="lbl">' + Icon.x('clock') + ' ' + T.subDelay + '</span><span class="rbtn sm" data-f data-adj="delay" data-d="-1" data-id="delay-1">' + (window.LANG === 'en' ? '−0.5' : '−0,5') + '</span>' +
        '<span class="val">' + fmtDelay(state.subDelayMs || 0) + '</span><span class="rbtn sm" data-f data-adj="delay" data-d="1" data-id="delay1">' + (window.LANG === 'en' ? '+0.5' : '+0,5') + '</span></div>' +
        '<div class="hint">' + T.subDelayHint + '</div>';
      html = '<div class="panel"><h2>' + T.audioAndSubs + '</h2><div class="cols"><div class="col"><h3>' + Icon.x('speaker') + ' ' + T.audio + '</h3><div class="list">' + audio + '</div></div>' +
        '<div class="col"><h3>' + Icon.x('captions') + ' ' + T.subtitles + '</h3><div class="list">' + subs + '</div>' + adj + '</div></div></div>';
      menu.className = 'panel-wrap';
      focusSel = arg ? '[data-id="' + arg + '"]' : '.col:last-child .item.sel[data-f]';
    } else if (kind === 'episodes') {
      var ss = seasonsNow(), curS = entry.parsed.season || (entry.parsed.absolute ? 1 : 0), showS = arg && arg.season !== undefined ? arg.season : curS;
      var sea = ss.filter(function (x) { return x.season === showS; })[0] || ss[0];
      var tabs = ss.length > 1 ? '<div class="seasons-tabs">' + ss.map(function (x) {
        return '<span class="pill' + (x === sea ? ' sel' : '') + '" data-f data-season="' + x.season + '" data-id="season' + x.season + '">' + esc(x.season ? T.season + ' ' + x.season : T.episodes) + '</span>'; }).join('') + '</div>' : '';
      var eps = (sea ? sea.entries : []).map(function (x) {
        var cur = x.itemId === entry.itemId;
        return '<div class="item' + (cur ? ' sel' : '') + '" data-f data-k="e" data-item="' + esc(x.itemId) + '" data-id="e' + esc(x.itemId) + '"><span class="chk">' + Icon.x('play') + '</span>' +
          '<span class="no">' + esc(HH.library.episodeLabel(x)) + '</span><span class="nm">' + esc(Meta.episodeName(x)) + '</span>' + (cur ? '<span class="st">' + T.nowPlaying + '</span>' : '') + '</div>';
      }).join('');
      html = '<div class="panel eps"><h2>' + esc($('osd-title').textContent) + '</h2>' + tabs + '<div class="list">' + eps + '</div></div>';
      menu.className = 'panel-wrap';
      focusSel = arg && arg.focus ? '[data-id="' + arg.focus + '"]' : '.item.sel[data-f]';
    }
    menu.innerHTML = html; menu.classList.remove('hidden'); hidePauseScreen(); hideOsd();
    Nav.setLayer(menu);
    var f = focusSel && menu.querySelector(focusSel); if (f) Nav.focus(f); else Nav.first();
    Array.prototype.forEach.call(menu.querySelectorAll('[data-f]'), function (el) {
      el.onclick = function () {
        var i = el.dataset.i;
        if (el.dataset.adj === 'size') changeSize(+el.dataset.d);
        if (el.dataset.adj === 'delay') changeDelay(+el.dataset.d);
        if (el.dataset.k === 's') selectSubtitle(+i);
        if (el.dataset.k === 'a') selectAudio(+i);
        if (el.dataset.season !== undefined) return showMenu('episodes', { season: +el.dataset.season, focus: el.dataset.id });
        if (el.dataset.k === 'e') {
          var pick = Data.lib().byItem[el.dataset.item];
          if (!pick || pick.itemId === entry.itemId) { menu.classList.add('hidden'); showOsd(true); return; }
          return playNext(pick);   // opens at its saved spot, like "Următorul"
        }
        showMenu('tracks', el.dataset.id);   // stays open, like on the iPhone; Back closes it
      };
    });
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  /** The next episode starts once this one is saved; Back pressed meanwhile wins (it used to pop the next episode up
   *  over the menus a moment after leaving). */
  function playNext(nx) {
    var p = profile, st = state; if (st.userClosed || st.goingNext) return;
    st.goingNext = true; hideUpNext();
    quietOsd();   // the old bar stayed up while the stick answered, and an OK on its "Următorul" skipped one more episode
    stopSession().then(function () {
      if (state !== st || st.userClosed) return;
      menu.classList.add('hidden');
      // the next file is not on the router's DLNA list: open() only shows a message, so go back instead of a black screen
      open(nx, p, { mode: 'resume', title: App.titleFor(nx) }).then(function (ok) { if (!ok && state !== st && !state.closing) close(); });
    });
  }

  // ---------- intro and credits ----------
  function durMs() { return v && v.duration && isFinite(v.duration) ? v.duration * 1000 : (entry && entry.durationMs) || 0; }
  function updateSkips() { if (entry) state.skip = Skips.forEntry(entry, state.chapters, durMs()); }
  function tickSkips(t) {
    if (!entry || state.closing) return;
    if (state.nextPending) { hideSkip(); return; }   // "Redă acum" pressed: no card again while this episode is being saved
    var ms = t * 1000, osdOpen = !osd.classList.contains('hidden'), menuOpen = !menu.classList.contains('hidden');
    var seg = offersSkip(ms);
    if (seg && !v.seeking && !osdOpen && !menuOpen && !state.upnext) showSkip(seg); else hideSkip();
    if (osdOpen && !menuOpen && !v.seeking && state.userSeekTarget === null && !state.upnext) syncSkipPill(seg);
    var at = HH.skips.upNextAt(state.skip, durMs()), nx;
    if (at === null || v.seeking || state.userSeekTarget !== null) return;
    if (ms < at - 2000) { if (state.upnext && !v.ended) hideUpNext(); state.upnextDismissed = false; return; }   // seeked back before the credits
    if (ms >= at && !menuOpen && !state.upnext && !state.upnextDismissed && (nx = HH.library.nextEpisode(Data.lib(), entry.itemId))) showUpNext(nx);
  }
  function skipLabel(seg) { return seg === 'recap' ? T.skipRecap : T.skipIntro; }
  /** seg: "recap" or "intro". A recap that ends where the intro starts hands the button over without hiding it. */
  function showSkip(seg) {
    seg = seg === 'recap' ? 'recap' : 'intro';
    var b = $('skip-intro'); if (!b.classList.contains('hidden') && b.dataset.seg === seg) return;
    b.dataset.seg = seg; b.innerHTML = Icon.x('skip') + ' ' + skipLabel(seg); b.onclick = skipSegment; b.classList.remove('hidden');
  }
  function hideSkip() { var b = $('skip-intro'); if (b) b.classList.add('hidden'); }
  /** Once pressed, "Sari peste rezumat" / "Sari peste intro" stays away until the viewer seeks back themselves. The TV
   * keeps reporting the old spot for a moment while it seeks, so the button used to come back, and each new OK jumped to
   * the intro's end again. Returns "recap", "intro" or null. */
  function offersSkip(ms) {
    var sk = state.skipped || {};
    if (!sk.recap && HH.skips.inRecap(state.skip, ms)) return 'recap';
    if (!sk.intro && HH.skips.inIntro(state.skip, ms)) return 'intro';
    return null;
  }
  function skipSegment() {
    // a second OK while the TV is still jumping must not skip the intro that comes right after the recap
    if (!state.skip || Date.now() < (state.skipGraceUntil || 0)) return false;
    var b = $('skip-intro'), seg = b && !b.classList.contains('hidden') ? b.dataset.seg : offersSkip(v.currentTime * 1000);
    var part = seg === 'recap' ? state.skip.recap : seg === 'intro' ? state.skip.intro : null;
    if (!part || state.skipped[seg]) return false;
    state.skipped[seg] = true;
    state.skipGraceUntil = Date.now() + 2000;   // the TV takes a moment to jump; a second OK meanwhile used to pause the episode
    hideSkip(); v.currentTime = part.end / 1000;   // 'seeked' saves the new position
    return true;
  }
  var CARD_GRACE_MS = 500;
  /** Netflix-style card: the next episode starts by itself when the countdown ends (only "Redă acum"; Back closes it). */
  function showUpNext(nx, wait) {
    if (!wait && autoChain >= STILL_AFTER && session) return showStill(nx);
    hideSkip(); hidePauseScreen();
    var card = $('upnext'), m = Meta.get(nx.titleKey), ep = Meta.episode(nx), img = (ep && ep.still) || (m && (m.backdrop || m.poster));
    state.upnext = { nx: nx, left: HH.skips.COUNTDOWN_S, timer: null, at: Date.now() };
    // With the controls hidden the card has the remote (OK = "Redă acum"). With the controls open they keep it, and its
    // button is drawn without the focus; once they hide, the card has it. "Următorul" then does what "Redă acum" does,
    // so two quick presses never skip an episode. A panel (episodes, subtitles) stays on top, and the countdown waits.
    clearTimeout(upNextOut); card.classList.remove('out'); $('player').classList.add('up-next');
    card.innerHTML = '<div class="un-top">' + (img ? '<div class="still">' + Meta.img(img) + '</div>' : '') + '<div class="un-txt"><div class="k">' + T.next + '</div>' +
      '<div class="t">' + esc(HH.library.episodeLabel(nx) + ' · ' + Meta.episodeName(nx)) + '</div></div></div>' +
      '<div class="un-row"><span class="btn play focus" id="upnext-go"><span class="fill"></span><span class="lbl">' + Icon.x('play') + ' ' + T.playNow + '</span></span>' +
      (wait ? '' : '<div class="cd">' + T.startsIn + ' <b id="upnext-left">' + HH.skips.COUNTDOWN_S + '</b> s</div>') + '</div>';
    card.classList.remove('hidden');
    $('upnext-go').onclick = function () { upNextGo(false); };
    if (wait) return;
    var fill = card.querySelector('.fill'), N = HH.skips.COUNTDOWN_S;
    function grow(left) { fill.style.transform = 'scaleX(' + (N - left + 1) / N + ')'; }   // the bar fills during the coming second
    fill.style.transition = 'transform 1s linear';
    setTimeout(function () { if (!v.paused || v.ended) grow(N); }, 30);
    state.upnext.timer = setInterval(function () {
      var u = state.upnext; if (!u) return;
      if ((v.paused && !v.ended) || v.seeking || state.userSeekTarget !== null || !menu.classList.contains('hidden')) return;   // paused, seeking, or a panel open: the countdown waits too
      u.left--; var el = $('upnext-left'); if (el) el.textContent = String(Math.max(0, u.left));
      if (u.left <= 0) upNextGo(true); else grow(u.left);
    }, 1000);
  }
  var upNextOut = null;
  function hideUpNext() {
    var u = state.upnext; if (u && u.timer) clearInterval(u.timer);
    state.upnext = null; $('player').classList.remove('up-next');
    var c = $('upnext'), q = $('still');
    if (c && !c.classList.contains('hidden')) {   // fades out (app.css), then goes
      c.classList.add('out'); clearTimeout(upNextOut);
      upNextOut = setTimeout(function () { c.classList.add('hidden'); c.classList.remove('out'); c.innerHTML = ''; }, 150);
    }
    if (q) { q.classList.add('hidden'); q.innerHTML = ''; }
  }
  function mmss(s) { s = Math.max(0, s); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }
  /** "Încă te uiți?" (like Netflix): after STILL_AFTER episodes started by the countdown with no key pressed, the picture
   *  stops at the credits and the app asks instead of starting one more episode. The credits count as watched, as with the
   *  countdown. Continuă starts the next episode; "Ies din serial", Back, or 10 minutes with no answer close the player. */
  function showStill(nx) {
    hideSkip(); hidePauseScreen();
    if (!menu.classList.contains('hidden') || !osd.classList.contains('hidden')) quietOsd();
    if (!state.completed) { state.completed = true; Stats.done(profile.profileId, entry); state.completing = session.complete().catch(onSaveError); }
    v.pause();   // after the mark: a pause saved now would take the episode's "watched" away
    var box = $('still');   // the paused picture stays behind it, darkened
    state.upnext = { nx: nx, still: true, left: STILL_EXIT_S, timer: null, focus: 0 };
    box.innerHTML = '<div class="q">' +
      '<div class="k">' + esc($('osd-title').textContent) + '</div><h1>' + T.stillQ + '</h1>' +
      '<p>' + esc(T.stillWhy.replace('{n}', STILL_AFTER)) + '</p>' +
      '<div class="row"><span class="q-btn go focus" id="still-go">' + Icon.x('play') + ' ' + T.stillGo + '</span>' +
      '<span class="q-btn out" id="still-out">' + Icon.x('back') + ' ' + T.stillExit + '</span></div>' +
      '<div class="nx">' + esc(T.upNextShort + ' ' + HH.library.episodeLabel(nx) + ' · ' + Meta.episodeName(nx)) + '</div>' +
      '<div class="auto">' + T.stillAuto + ' <b id="still-left">' + mmss(STILL_EXIT_S) + '</b><div class="bar"><i id="still-bar"></i></div></div></div>';
    box.classList.remove('hidden');
    $('still-go').onclick = function () { stillPick(0); };
    $('still-out').onclick = function () { stillPick(1); };
    var u = state.upnext;
    // the Magic Remote's pointer follows only a real move: a pointer left still where the screen opens (the viewer is asleep)
    // must not take the focus to "Ies din serial" by itself
    box.onmousemove = function (e) {
      var at = e.screenX + ',' + e.screenY; if (u.pt === undefined) u.pt = at; else if (at !== u.pt) u.moved = true;
      var b = u.moved && document.body.classList.contains('pointer') && e.target.closest && e.target.closest('.q-btn');
      if (b) stillFocus(b.id === 'still-out' ? 1 : 0);
    };
    u.timer = setInterval(function () {
      if (state.upnext !== u) return clearInterval(u.timer);
      u.left--; var el = $('still-left'), bar = $('still-bar');
      if (el) el.textContent = mmss(u.left);
      if (bar) bar.style.width = (100 * (STILL_EXIT_S - u.left) / STILL_EXIT_S) + '%';
      if (u.left <= 0) stillPick(1);
    }, 1000);
  }
  function stillFocus(i) {
    var u = state.upnext; if (!u || !u.still) return;
    u.focus = i; $('still-go').classList.toggle('focus', i === 0); $('still-out').classList.toggle('focus', i === 1);
  }
  function stillPick(i) {
    var u = state.upnext; if (!u || !u.still || state.closing) return;
    autoChain = 0;   // somebody answered (or nobody did and the player closes): count again from zero
    if (i === 0) upNextGo(false); else { hideUpNext(); close(); }
  }
  function upNextGo(auto) {
    var u = state.upnext, st = state; if (!u || state.closing) return;
    autoChain = auto ? autoChain + 1 : 0;
    // The card used to come back a moment later: the credits went on playing while the slow stick saved this episode,
    // and the next tick showed it again (a second OK then counted as a new press). Now the picture stops and waits.
    st.nextPending = true;
    var nx = u.nx; hideUpNext(); hideSkip(); quietOsd(); v.pause();
    var done = state.completed ? (state.completing || Promise.resolve()) : (state.completed = true, Stats.done(profile.profileId, entry), session.complete().catch(function () {}));   // credits count as watched
    done.then(function () { if (state === st && !st.userClosed) playNext(nx); });
  }
  function stopSession() {
    if (state.closing) return state.stopPromise || Promise.resolve();
    state.closing = true;
    var pos = v && !isNaN(v.currentTime) ? v.currentTime * 1000 : 0;
    // stopped in the last seconds (the file counts as watched): one more episode or film in the statistics too
    if (session && state.firstFrame && v && !v.ended && !state.completed && entry && v.duration > 0 && HH.progress.isWatched(pos, v.duration * 1000)) Stats.done(profile.profileId, entry);
    Stats.gap(); Stats.flush();
    var p = session && state.firstFrame && !v.ended && !state.completed ? session.stop(pos).catch(function () {}) : (state.completing || Promise.resolve());
    hideSkip(); hideUpNext(); hidePauseScreen(); busy(false);
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    state.stopPromise = p;
    return p;
  }
  /** Leaves the player at once; the last position is saved in the background (a slow stick must not freeze the remote),
   *  and the screen behind is drawn again when the save is done so "Continuă" shows the new spot. */
  function close() {
    if (state.userClosed) return state.closingPromise || Promise.resolve();   // Back pressed twice: save once
    state.userClosed = true;
    autoChain = 0;   // a chain left by an episode that closed by itself must not cut a later viewing short
    var saving = stopSession(), closed = state;   // also while the next episode was being prepared: Back stops that
    clearTimeout(osdTimer); clearTimeout(state.seekTimer); state.userSeekTarget = null;
    stopEmbedded();
    clearTracks(); overlay.innerHTML = ''; menu.classList.add('hidden'); osd.classList.add('hidden'); $('player').classList.remove('osd-on');
    $('player').classList.add('hidden'); $('screen').classList.remove('hidden');
    Nav.setLayer(null); App.back(true);
    state.closingPromise = saving.then(function () {
      if (state === closed) session = null;
      if (!Player.isOpen() && App.refresh) App.refresh();
    });
    return state.closingPromise;
  }
  function onKey(e) {
    if ($('player').classList.contains('hidden')) return false;
    if (state.closing) { if (!state.userClosed && (e.keyCode === Nav.KEY.BACK || e.keyCode === Nav.KEY.ESC || e.keyCode === Nav.KEY.BACKSPACE || e.keyCode === Nav.KEY.STOP)) close(); return true; }
    var k = e.keyCode, K = Nav.KEY, osdOpen = !osd.classList.contains('hidden'), menuOpen = !menu.classList.contains('hidden');
    autoChain = 0;   // someone is watching
    if (state.upnext && state.upnext.still && !state.nextPending) {   // "Încă te uiți?" holds the remote
      if (k === K.LEFT || k === K.RIGHT) stillFocus(k === K.LEFT ? 0 : 1);
      else if (k === K.OK) stillPick(state.upnext.focus);
      else if (k === K.PLAY || k === K.PLAYPAUSE) stillPick(0);
      else if (k === K.BACK || k === K.ESC || k === K.BACKSPACE || k === K.STOP) stillPick(1);
      return true;
    }
    if (state.pauseScr) {   // the pause screen: OK / play resume, Back shows the bar (one more Back leaves), any other key shows the bar
      hidePauseScreen();
      if (k === K.STOP) { close(); return true; }
      if (k === K.OK || k === K.PLAY || k === K.PLAYPAUSE) { flash('play'); refreshThenPlay(); showOsd(true); }
      else { showOsd(true); if (k === K.BACK || k === K.ESC || k === K.BACKSPACE) state.osdAuto = true; }
      return true;
    }
    if (state.nextPending || state.loading) { if (k === K.BACK || k === K.ESC || k === K.BACKSPACE || k === K.STOP) close(); return true; }   // the next episode is starting / the stick is answering
    if (k !== K.BACK && k !== K.ESC && k !== K.BACKSPACE) state.osdAuto = false;
    if (state.upnext && !menuOpen && (k === K.BACK || k === K.ESC || k === K.BACKSPACE)) {   // closes only the card, with or without the controls
      hideUpNext(); state.upnextDismissed = true; if (v.ended) close(); return true;
    }
    if (state.upnext && !menuOpen && !osdOpen) {
      // an OK meant for the picture or for the bar that has just hidden does not start the next episode
      if (k === K.OK) { if (Date.now() - state.upnext.at > CARD_GRACE_MS) upNextGo(false); return true; }
      if (k === K.UP || k === K.DOWN || k === K.LEFT || k === K.RIGHT) return true;
    }
    if (state.upnext && v.ended && !menuOpen && (k === K.PLAY || k === K.PLAYPAUSE)) { upNextGo(false); return true; }
    if (k === K.OK && !menuOpen && !osdOpen && !$('skip-intro').classList.contains('hidden')) { skipSegment(); return true; }
    if (k === K.OK && !menuOpen && !osdOpen && Date.now() < (state.skipGraceUntil || 0)) return true;
    if (k === K.OK && osdOpen && !menuOpen && Date.now() < (state.pillGoneUntil || 0)) return true;
    if (k === K.BACK || k === K.ESC || k === K.BACKSPACE) {
      // Back hides the controls the viewer opened; the ones the app shows at the start do not need a second Back to leave
      if (menuOpen) { menu.classList.add('hidden'); showOsd(true); } else if (osdOpen && !state.osdAuto) hideOsd(); else close();
      return true;
    }
    if (k === K.PLAY) { if (v.paused) flash('play'); refreshThenPlay(); return true; } if (k === K.PAUSE) { if (!v.paused) flash('pause'); v.pause(); showOsd(true); return true; }
    if (k === K.PLAYPAUSE) { flash(v.paused ? 'play' : 'pause'); act('toggle'); return true; }
    if (k === K.STOP) { close(); return true; }
    if (k === K.REW) { userSeek(-30); return true; } if (k === K.FF) { userSeek(30); return true; }
    if (osdOpen && !menuOpen && Nav.current() === $('osd-seek')) {
      if (k === K.LEFT || k === K.RIGHT) { scrubStep(k === K.LEFT ? -1 : 1); return true; }
      if (k === K.OK) { if (state.userSeekTarget !== null) { commitSeek(); if (v.paused) refreshThenPlay(); } else act('toggle'); return true; }
      if (k === K.DOWN) { Nav.focus($('osd-actions').querySelector('[data-act="toggle"]')); clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 6000); return true; }
    }
    if (menuOpen || osdOpen) { if (osdOpen) { clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 6000); } return false; }
    // OSD hidden: the arrows bring up the bar already focused, left/right also move 10 s like on Netflix
    if (k === K.LEFT || k === K.RIGHT) { showOsd(true); scrubStep(k === K.LEFT ? -1 : 1); return true; }
    if (k === K.OK) { flash(v.paused ? 'play' : 'pause'); act('toggle'); return true; }
    if (k === K.UP || k === K.DOWN) { showOsd(true); return true; }
    return false;
  }
  // Magic Remote pointer: moving it brings up the controls (and keeps them up); a click on the picture shows or hides them.
  var lastMove = 0;
  $('player').addEventListener('mousemove', function () {
    if (!state || state.closing || state.nextPending || state.loading || (state.upnext && state.upnext.still) || $('player').classList.contains('hidden') || !document.body.classList.contains('pointer')) return;
    var now = Date.now(); if (now - lastMove < 250) return; lastMove = now;
    if (!menu.classList.contains('hidden')) return;
    if (state.pauseScr) { showOsd(true); return; }
    if (osd.classList.contains('hidden')) showOsd(true); else { state.osdAuto = false; clearTimeout(osdTimer); osdTimer = setTimeout(hideOsd, 5000); }   // pointing at the bar: it is the viewer's now
  });
  $('player').addEventListener('click', function (e) {
    if (!e.detail || !state || state.closing || state.nextPending || state.loading || e.target.closest('[data-f], .panel, .upnext, .stillq, .skipbtn, #player-menu')) return;
    if (osd.classList.contains('hidden')) showOsd(true); else hideOsd();
  });
  // Flush on background/suspend; refresh when visible again.
  document.addEventListener('visibilitychange', function () {
    if (!session || !v || state.closing || !state.firstFrame) return;
    var st = state;
    if (document.hidden) { Stats.flush(); if (!v.paused) v.pause(); if (!state.completed) session.background(v.currentTime * 1000).catch(onSaveError); }   // a finished episode keeps its mark
    else session.refresh().then(function (r) { if (state === st && !st.closing && r.changed && v.paused && !(st.upnext && st.upnext.still)) { state.programmaticSeek = true; v.currentTime = r.resumeMs / 1000; App.toast(T.resumeAt + ' ' + fmt(r.resumeMs / 1000)); } }).catch(function () {});
  });
  window.addEventListener('beforeunload', function () { if (session && v && !state.completed) session.background(v.currentTime * 1000).catch(function () {}); });

  window.Player = { open: open, close: close, onKey: onKey, isOpen: function () { return !$('player').classList.contains('hidden'); }, fmt: fmt, session: function () { return session; },
    startedAt: function () { return (state && state.startWall) || 0; },
    preview: { skip: showSkip, upNext: showUpNext, pause: function () { if (v && state && entry) { hideOsd(); drawPauseScreen(); } }, still: function (n, exitS) { autoChain = n; if (exitS) STILL_EXIT_S = exitS; }, hide: function () { hideSkip(); hideUpNext(); } },   // for the demo screenshots (tools/dev/tv-demo.js)
    embedded: function () { var j = state && state.embedActive; return j && { lines: j.cues.length, ranges: j.ranges.map(function (r) { return [r[0], r[1]]; }), resumeAt: j.resumeAt, atEnd: j.atEnd, running: j.running }; } };   // browser test
})();
