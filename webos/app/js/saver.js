/* Screensaver for the menus (OLED TVs): after 3 minutes without a key on any screen but the player, big pictures come
 * one after another (posters of the stick, now and then something from "Continuă vizionarea" or what is new / popular
 * on the streaming services), slowly zooming, darkened, with the clock and the title in another spot each time. After
 * 10 more minutes only a dim clock is left, moving every 45 s. Any key (or the Magic Remote) only wakes it: the page
 * under it is exactly as it was, with the same focus, and that key does nothing else.
 * Only opacity and transform animate (the TV's graphics chip does those by itself), and at most three pictures are in
 * the page at a time (three slides, each a background and a poster). ui.js says when it may start (Saver.allow) and gives the pictures (Saver.source). */
(function () {
  'use strict';
  function ms(name, def) { var v = window['__hhSaver' + name]; return typeof v === 'number' && v > 0 ? v : def; }
  var IDLE = 180000, NIGHT = 600000, SLIDE = 12000, MOVE = 45000, CHECK = 5000;
  // which pool each picture comes from, in turn: mostly the stick, one of four from "Continuă vizionarea",
  // one of six new or popular on a service (a missing kind is replaced by a poster of the stick)
  var PATTERN = ['lib', 'lib', 'cw', 'lib', 'disc', 'lib', 'cw', 'lib', 'lib', 'disc', 'lib', 'cw'];
  // where the poster + text group stands, a different spot each picture (x, y, text on the left of the poster)
  var SPOTS = [[150, 200, 0], [560, 300, 1], [210, 330, 0], [480, 170, 1], [300, 250, 0], [620, 360, 1], [180, 140, 0], [420, 240, 1]];
  var NSPOTS = [[160, 560], [1060, 160], [180, 160], [1000, 600], [560, 380]];
  var last = Date.now(), on = false, box = null, allowFn = null, sourceFn = null, wakeFn = null;
  var t = { slide: null, night: null, move: null, clock: null, prep: null, clear: null, fade: null, step: null };
  var mute = 0;   // after a key woke it: the same key held down (auto-repeat) does nothing until it is let go
  var pools = null, used = {}, step = 0, slots = [], cur = -1, nk = 0, shownAt = 0, px = -1, py = -1;

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function clockText() { var d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function dayText() {
    var d = new Date(), days = T.saverDays || [], months = T.saverMonths || [];
    return window.LANG === 'en' ? days[d.getDay()] + ', ' + months[d.getMonth()] + ' ' + d.getDate() : days[d.getDay()] + ', ' + d.getDate() + ' ' + months[d.getMonth()];
  }
  function hue(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  /** A picture: the stick's own (Meta.img falls back to the copy on the stick) or one from TMDB (hidden if it fails). */
  function pic(url, own, cls) {
    if (!url) return '';
    if (own) return Meta.img(url, cls);
    return '<img class="' + cls + '" src="' + esc(url) + '" alt="" onload="this.classList.add(\'in\')" onerror="this.style.display=\'none\'">';
  }

  // ---------- idle time ----------
  function activity() { last = Date.now(); }
  /** Any key, click, wheel or real pointer move: counts as use; while the saver is up it only wakes it (swallowed). */
  function input(e) {
    activity();
    if (e.type === 'keydown' && mute && (e.repeat || Date.now() < mute)) { e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation(); return; }
    if (!on) return;
    if (e.type === 'keydown') mute = Date.now() + 400;
    e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation();
    hide();
  }
  // capturing on window runs before nav.js (document) and every other handler of the app
  ['keydown', 'mousedown', 'click', 'wheel'].forEach(function (k) { window.addEventListener(k, input, { capture: true, passive: false }); });
  window.addEventListener('keyup', function () { mute = 0; }, true);
  window.addEventListener('mousemove', function (e) {
    if (e.clientX === px && e.clientY === py) return;   // the engine's own "moves" after a redraw do not count
    var first = px < 0; px = e.clientX; py = e.clientY;
    if (!first) input(e);
  }, true);
  document.addEventListener('visibilitychange', function () { activity(); if (document.hidden) hide(); });
  function check() {
    if (on) return;
    if (document.hidden || !allowFn || !allowFn()) { activity(); return; }   // the 3 minutes count from when it may start
    if (Date.now() - last >= ms('IdleMs', IDLE)) show();
  }
  (function loop() { check(); setTimeout(loop, ms('CheckMs', CHECK)); })();

  // ---------- pictures ----------
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
  function refill(kind) {
    var fresh = sourceFn ? sourceFn(kind) || [] : [];
    // the pictures not shown yet this time first (in a new order), then the rest again
    var notYet = fresh.filter(function (s) { return !used[s.id]; }), again = fresh.filter(function (s) { return used[s.id]; });
    if (!notYet.length) { fresh.forEach(function (s) { delete used[s.id]; }); notYet = fresh; again = []; }
    pools[kind] = kind === 'cw' ? notYet.concat(again) : shuffle(notYet).concat(shuffle(again));
  }
  function take(kind) { if (!pools[kind] || !pools[kind].length) refill(kind); var s = pools[kind].shift(); if (s) used[s.id] = 1; return s || null; }
  function nextSlide() {
    for (var i = 0; i < PATTERN.length; i++) {
      var kind = PATTERN[step++ % PATTERN.length], s = take(kind) || (kind !== 'lib' ? take('lib') : null) || take('disc') || take('cw');
      if (s) return s;
    }
    return null;
  }
  function slideHtml(s, spot) {
    var bg = s.bg ? '<div class="mbg">' + pic(s.bg, s.own, 'mimg') + '</div>'
      : '<div class="mbg flat" style="background:linear-gradient(115deg,hsl(' + hue(s.id) + ',30%,10%),hsl(' + ((hue(s.id) + 30) % 360) + ',38%,22%))"><canvas class="mblur" width="32" height="18"></canvas></div>';
    var lbl = '<div class="mlbl ' + (s.kind === 'cw' ? 'cw' : s.kind === 'disc' ? 'dc' : '') + '">' + (s.color ? '<i style="background:' + esc(s.color) + '"></i>' : '') + esc(s.lbl) + '</div>';
    return '<div class="mkb">' + bg + '</div><div class="mshade"></div>' +
      '<div class="mgrp' + (spot[2] ? ' flip' : '') + '" style="transform:translate3d(' + spot[0] + 'px,' + spot[1] + 'px,0)"><div class="mdr">' +
      (s.poster ? '<div class="mpst">' + pic(s.poster, s.own, 'mp') + '</div>' : '') +
      '<div class="mtxt"><div class="mclk">' + clockText() + '</div><div class="mday">' + esc(dayText()) + '</div>' + lbl +
      '<div class="mttl">' + esc(s.title) + '</div>' + (s.meta ? '<div class="mmeta">' + s.meta + '</div>' : '') +
      (typeof s.pct === 'number' ? '<div class="mbar"><i style="transform:scaleX(' + Math.max(0.02, Math.min(1, s.pct)) + ')"></i></div>' : '') +
      '<div class="mhint">' + esc(T.pauseAnyKey) + '</div></div></div></div>';
  }
  /** A picture without a backdrop: its poster, drawn very small and stretched, is the soft background (no blur filter). */
  function blurFrom(slot) {
    var cv = slot.querySelector('canvas.mblur'), im = slot.querySelector('.mpst img'); if (!cv || !im) return;
    function draw() {
      try { var c = cv.getContext('2d'), w = im.naturalWidth, h = im.naturalHeight; if (!w || !h) return; c.drawImage(im, 0, h * 0.2, w, w * 9 / 16, 0, 0, 32, 18); cv.classList.add('in'); } catch (e) { /* the gradient stays */ }
    }
    if (im.complete && im.naturalWidth) draw();
    im.addEventListener('load', draw);
  }
  function prepare() {
    var i = (cur + 1) % 3, slot = slots[i], s = nextSlide();
    slot.className = 'mslide'; slot.innerHTML = '';
    if (!s) return false;
    slot.innerHTML = slideHtml(s, SPOTS[(step + nk) % SPOTS.length]); nk++;
    slot._ready = true; blurFrom(slot);
    return true;
  }
  function advance() {
    var i = (cur + 1) % 3, slot = slots[i], prev = cur >= 0 ? slots[cur] : null;
    if (!slot._ready && !prepare()) return;
    slot._ready = false; slot.className = 'mslide on kb' + (nk % 4);
    if (prev) { prev.className = prev.className.replace(' on', ' off'); }
    cur = i;
    // the old one is emptied once it has faded out (its pictures and zoom stop), then the next one is made ready
    clearTimeout(t.prep); t.prep = setTimeout(function () {
      if (prev && prev !== slots[cur]) { prev.className = 'mslide'; prev.innerHTML = ''; }
      prepare();
    }, 2200);
  }

  // ---------- on / off ----------
  function show() {
    box = box || document.getElementById('msaver'); if (!box) return;
    on = true; shownAt = Date.now(); pools = {}; used = {}; step = 0; cur = -1; nk = Math.floor(Math.random() * SPOTS.length);
    clearTimeout(t.clear);
    box.innerHTML = '<div class="mslide"></div><div class="mslide"></div><div class="mslide"></div><div class="mdark"></div>' +
      '<div class="mnb"><div class="mdr"><div class="mclk"></div><div class="mday"></div><div class="mbrand"><i></i>Filmoteca · ' + esc(T.pauseAnyKey) + '</div></div></div>';
    slots = Array.prototype.slice.call(box.querySelectorAll('.mslide'));
    box.classList.remove('hidden', 'night'); void box.offsetWidth; box.classList.add('on');
    t.clock = setInterval(tick, 15000);
    if (wakeFn && wakeFn.started) wakeFn.started();
    if (!prepare()) { goNight(); return; }   // nothing to show: the dim clock at once
    advance();
    t.slide = setInterval(advance, ms('SlideMs', SLIDE));
    t.night = setTimeout(goNight, ms('NightMs', NIGHT));
  }
  function goNight() {
    if (!on) return;
    clearInterval(t.slide); clearTimeout(t.prep); clearTimeout(t.night); t.slide = null;
    box.classList.add('night'); tick(); place(0);
    var k = 0;
    // the pictures go once the dark has come over them (nothing runs behind it)
    clearTimeout(t.fade); t.fade = setTimeout(function () { if (on && box.classList.contains('night')) slots.forEach(function (s) { s.className = 'mslide'; s.innerHTML = ''; }); }, 4500);
    clearInterval(t.move); t.move = setInterval(function () {
      var nb = box.querySelector('.mnb'); if (!nb) return;
      nb.classList.add('out');
      clearTimeout(t.step); t.step = setTimeout(function () { if (!on) return; k++; place(k); nb.classList.remove('out'); }, 1300);
    }, ms('MoveMs', MOVE));
  }
  function place(k) { var nb = box.querySelector('.mnb'), p = NSPOTS[k % NSPOTS.length]; if (nb) nb.style.transform = 'translate3d(' + p[0] + 'px,' + p[1] + 'px,0)'; }
  function tick() {
    if (!box) return;
    var c = clockText(), d = dayText();
    Array.prototype.forEach.call(box.querySelectorAll('.mclk'), function (el) { el.textContent = c; });
    Array.prototype.forEach.call(box.querySelectorAll('.mday'), function (el) { el.textContent = d; });
  }
  function hide() {
    var was = on;
    on = false; activity();
    Object.keys(t).forEach(function (k) { clearTimeout(t[k]); clearInterval(t[k]); t[k] = null; });
    if (!box) return;
    box.classList.remove('on');
    clearTimeout(t.clear); t.clear = setTimeout(function () { if (!on) { box.innerHTML = ''; box.classList.add('hidden'); box.classList.remove('night'); slots = []; } }, 450);
    if (was && wakeFn && wakeFn.woke) wakeFn.woke(Date.now() - shownAt);
  }

  window.Saver = {
    /** fn(): may the saver start now (not in the player, not while typing…)? */
    allow: function (fn) { allowFn = fn; },
    /** fn(kind): the pictures of a kind ('lib', 'cw', 'disc'): [{id, kind, bg, poster, own, lbl, color, title, meta (html), pct}] */
    source: function (fn) { sourceFn = fn; },
    /** {started(), woke(ms)}: told when it comes up and when a key wakes it. */
    on: function (h) { wakeFn = h; },
    isOn: function () { return on; },
    show: show, hide: hide, poke: activity,
    /** for tests: what the visible picture is */
    current: function () { var s = cur >= 0 && slots[cur]; return s ? { title: (s.querySelector('.mttl') || {}).textContent || '', lbl: (s.querySelector('.mlbl') || {}).textContent || '' } : null; }
  };
})();
