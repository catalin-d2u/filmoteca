/* Spatial navigation for the remote: arrows move focus geometrically between [data-f]
 * elements of the active layer, OK activates, Back goes back. Focus per screen is remembered
 * so returning from a detail page lands on the same poster. */
(function () {
  'use strict';
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, BACKSPACE: 8, ESC: 27, PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, REW: 412, FF: 417, RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406 };
  var current = null, layer = null, memory = {}, handlers = {};
  function rootEl() { return layer || document.getElementById('screen'); }
  function focusables() {
    return Array.prototype.filter.call(rootEl().querySelectorAll('[data-f]'), function (el) { return el.offsetParent !== null && !el.hasAttribute('disabled'); });
  }
  function setFocus(el, opts) {
    if (!el) return;
    if (current) current.classList.remove('focus');
    current = el; el.classList.add('focus');
    if (el.tagName === 'INPUT') el.focus(); else if (document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
    ensureVisible(el, !!(opts && opts.instant));
    if (!(opts && opts.silent) && el.dataset.onfocus && handlers.focus) handlers.focus(el);
  }
  /* Rows and pages glide to the focused item instead of jumping. Each container keeps its own target, so a held arrow key
   * keeps moving smoothly: every press re-aims the running animation from where the picture is now. */
  var GLIDE_MS = 280;
  function ease(t) { return 1 - Math.pow(1 - t, 3); }
  function target(el, prop) { var a = el._glide && el._glide[prop]; return a ? a.to : el[prop]; }
  function glide(el, prop, to, instant) {
    var max = prop === 'scrollLeft' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    to = Math.max(0, Math.min(max, Math.round(to)));
    var g = el._glide || (el._glide = {});
    if (instant || to === el[prop]) { delete g[prop]; el[prop] = to; return; }
    g[prop] = { from: el[prop], to: to, t0: Date.now() };
    if (g.raf) return;
    (function frame() {
      var busy = false, now = Date.now();
      ['scrollLeft', 'scrollTop'].forEach(function (k) {
        var a = g[k]; if (!a) return;
        var t = Math.min(1, (now - a.t0) / GLIDE_MS);
        el[k] = Math.round(a.from + (a.to - a.from) * ease(t));
        if (t < 1) busy = true; else delete g[k];
      });
      g.raf = busy ? requestAnimationFrame(frame) : 0;
    })();
  }
  function ensureVisible(el, instant) {
    var track = el.closest('.row-track');
    if (track) {
      var pad = parseInt(window.getComputedStyle(track).paddingLeft, 10) || 6, cur = target(track, 'scrollLeft');
      var left = el.offsetLeft - pad, right = el.offsetLeft + el.offsetWidth + pad;
      if (left < cur) glide(track, 'scrollLeft', left, instant);
      else if (right > cur + track.clientWidth) glide(track, 'scrollLeft', right - track.clientWidth, instant);
    }
    var sc = el.closest('.scroll, .menu, .list, .episodes-wrap, .log-wrap');
    if (sc) {
      if (el.hasAttribute('data-top')) { glide(sc, 'scrollTop', 0, instant); return; }   // hero / title buttons: show the whole picture
      var box = el.closest('[data-vis]') || el, top = +box.getAttribute('data-vis') || 40, bottom = +box.getAttribute('data-visb') || 40;
      var r = box.getBoundingClientRect(), s = sc.getBoundingClientRect(), now = sc.scrollTop, cur = target(sc, 'scrollTop');
      var y0 = r.top - s.top + now, y1 = r.bottom - s.top + now;   // position inside the scrolled content
      if (y0 - cur < top) glide(sc, 'scrollTop', y0 - top, instant);
      else if (y1 - cur > sc.clientHeight - bottom) glide(sc, 'scrollTop', y1 - sc.clientHeight + bottom, instant);
    }
  }
  function move(dir) {
    var list = focusables(); if (!list.length) return;
    if (!current || list.indexOf(current) < 0) return setFocus(list[0]);
    var a = current.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2, best = null, bestScore = Infinity;
    list.forEach(function (el) {
      if (el === current) return;
      var b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2, dx = bx - ax, dy = by - ay, main, cross;
      if (dir === 'left') { if (b.right > a.left + 1 && dx >= -1) return; main = -dx; cross = Math.abs(dy); }
      if (dir === 'right') { if (b.left < a.right - 1 && dx <= 1) return; main = dx; cross = Math.abs(dy); }
      if (dir === 'up') { if (b.bottom > a.top + 1 && dy >= -1) return; main = -dy; cross = Math.abs(dx); }
      if (dir === 'down') { if (b.top < a.bottom - 1 && dy <= 1) return; main = dy; cross = Math.abs(dx); }
      if (main <= 0) return;
      // same row/column strongly preferred
      var sameLine = (dir === 'left' || dir === 'right') ? (b.top < a.bottom && b.bottom > a.top) : (b.left < a.right && b.right > a.left);
      var score = main + cross * (sameLine ? 0.3 : 2.5) + (sameLine ? 0 : 400);
      if (dir === 'up' || dir === 'down') score = main + cross * 1.2;   // rows: go to nearest column
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) setFocus(best);
    else if (handlers.edge) handlers.edge(dir, current);
  }
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (handlers.key && handlers.key(e) === true) { e.preventDefault(); return; }
    if (k === KEY.LEFT) { if (current && current.tagName === 'INPUT' && current.selectionStart > 0) return; move('left'); }
    else if (k === KEY.RIGHT) { if (current && current.tagName === 'INPUT' && current.selectionStart < current.value.length) return; move('right'); }
    else if (k === KEY.UP) move('up');
    else if (k === KEY.DOWN) move('down');
    else if (k === KEY.OK) { if (current) { current.click(); } }
    else if (k === KEY.BACK || k === KEY.ESC || (k === KEY.BACKSPACE && !(current && current.tagName === 'INPUT'))) { if (handlers.back) handlers.back(); }
    else return;
    e.preventDefault();
  });
  // Pointer clicks (Magic Remote) move the focus; clicks made by the OK key (detail 0) must not, or a panel opened by OK loses its focus.
  document.addEventListener('click', function (e) { if (!e.detail) return; var el = e.target.closest('[data-f]'); if (el && el !== current) setFocus(el, { silent: true }); });
  window.Nav = {
    KEY: KEY,
    on: function (name, fn) { handlers[name] = fn; },
    setLayer: function (el) { layer = el; },
    focus: setFocus,
    current: function () { return current; },
    first: function () { var l = focusables(); if (l.length) setFocus(l[0]); },
    remember: function (screen) { if (current && current.dataset.id) memory[screen] = current.dataset.id; },
    restore: function (screen, fallbackSelector) {
      var id = memory[screen], el = id ? rootEl().querySelector('[data-id="' + cssEsc(id) + '"]') : null;
      if (!el && fallbackSelector) el = rootEl().querySelector(fallbackSelector);
      if (el) setFocus(el, { instant: true }); else window.Nav.first();
    },
    forget: function (screen) { delete memory[screen]; }
  };
  function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }
})();
