/* Spatial navigation for the remote: arrows move focus geometrically between [data-f]
 * elements of the active layer, OK activates, Back goes back. Focus per screen is remembered
 * so returning from a detail page lands on the same poster. */
(function () {
  'use strict';
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, BACKSPACE: 8, ESC: 27, PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, REW: 412, FF: 417, RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406 };
  var current = null, layer = null, memory = {}, handlers = {};
  function rootEl() {
    if (layer && (layer.offsetParent === null || layer.classList.contains('hidden')) && layer !== document.getElementById('screen')) layer = null;   // a closed panel never keeps the remote
    return layer || document.getElementById('screen');
  }
  function focusables() {
    return Array.prototype.filter.call(rootEl().querySelectorAll('[data-f]'), function (el) { return el.offsetParent !== null && !el.hasAttribute('disabled') && !el.closest('.hidden'); });   // the player's bar stays drawn while it fades out
  }
  function setFocus(el, opts) {
    if (!el) return;
    if (current) current.classList.remove('focus');
    current = el; el.classList.add('focus');
    if (el.tagName === 'INPUT') el.focus(); else if (document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
    if (handlers.moved) handlers.moved(el);   // long rows and lists draw their next cards before the focus reaches the end
    if (!(opts && opts.noScroll)) ensureVisible(el, !!(opts && opts.instant));
    if (!(opts && opts.silent) && el.dataset.onfocus && handlers.focus) handlers.focus(el);
  }
  /* Pages (.scroll) and rows (.row-track) move with a CSS transform, which the TV's graphics chip animates by itself:
   * changing scrollTop every frame made the main thread repaint the whole page and the motion stuttered. Each one keeps
   * its own target, so a held arrow key re-aims the running animation. Small lists (menus, panels) still scroll. */
  function slider(el) { return el.classList.contains('scroll') || el.classList.contains('row-track'); }
  function offset(el, axis) { return (axis === 'x' ? el._hhX : el._hhY) || 0; }
  function slide(el, axis, to, instant) {
    // the end padding is not part of scrollWidth/Height for a box that does not scroll itself, so it is added back
    var cs = window.getComputedStyle(el), max = axis === 'x' ? el.scrollWidth - el.clientWidth + (parseInt(cs.paddingRight, 10) || 0)
      : el.scrollHeight - el.clientHeight + (parseInt(cs.paddingBottom, 10) || 0);
    to = Math.max(0, Math.min(Math.max(0, max), Math.round(to)));
    if (to === offset(el, axis) && !instant) return;
    if (axis === 'x') el._hhX = to; else el._hhY = to;
    var t = 'translate3d(' + (-offset(el, 'x')) + 'px,' + (-offset(el, 'y')) + 'px,0)';
    if (instant) { el.style.transition = 'none'; el.style.transform = t; void el.offsetWidth; el.style.transition = ''; }
    else el.style.transform = t;
    if (axis === 'y' && el.onglide) el.onglide(to);
  }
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
  /** Moves a page, row or list to show `to` (pixels from its start). */
  function scrollTo(el, axis, to, instant) {
    if (slider(el)) slide(el, axis, to, instant);
    else glide(el, axis === 'x' ? 'scrollLeft' : 'scrollTop', to, instant);
  }
  function scrolled(el, axis) { return slider(el) ? offset(el, axis) : target(el, axis === 'x' ? 'scrollLeft' : 'scrollTop'); }
  function ensureVisible(el, instant) {
    var track = el.closest('.row-track');
    if (track) {
      var pad = parseInt(window.getComputedStyle(track).paddingLeft, 10) || 6, cur = scrolled(track, 'x');
      var left = el.offsetLeft - pad, right = el.offsetLeft + el.offsetWidth + pad;
      if (left < cur) scrollTo(track, 'x', left, instant);
      else if (right > cur + track.clientWidth) scrollTo(track, 'x', right - track.clientWidth, instant);
    }
    var sc = el.closest('.scroll, .menu, .list, .episodes-wrap, .log-wrap');
    if (sc) {
      if (el.hasAttribute('data-top')) { scrollTo(sc, 'y', 0, instant); return; }   // hero / title buttons: show the whole picture
      var box = el.closest('[data-vis]') || el, top = +box.getAttribute('data-vis') || 40, bottom = +box.getAttribute('data-visb') || 40;
      var r = box.getBoundingClientRect(), s = sc.getBoundingClientRect(), cur = scrolled(sc, 'y');
      // position inside the content (a page that slides moves its own box with it; a list that scrolls does not)
      var base = slider(sc) ? 0 : sc.scrollTop, y0 = r.top - s.top + base, y1 = r.bottom - s.top + base;
      if (box.hasAttribute('data-snap')) { if (Math.abs(y0 - top - cur) > 1) scrollTo(sc, 'y', y0 - top, instant); }   // always that far from the top
      else if (y0 - cur < top) scrollTo(sc, 'y', y0 - top, instant);
      else if (y1 - cur > sc.clientHeight - bottom) scrollTo(sc, 'y', y1 - sc.clientHeight + bottom, instant);
    }
  }
  function move(dir) {
    var list = focusables(); if (!list.length) return;
    if (!current || list.indexOf(current) < 0) return setFocus(list[0]);
    var a = current.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2, best = null, bestScore = Infinity;
    var zone = current.closest('[data-zone]'), vertical = dir === 'up' || dir === 'down';
    list.forEach(function (el) {
      if (el === current) return;
      var ez = vertical && zone ? el.closest('[data-zone]') : null;
      if (ez && ez !== zone) return;   // side by side columns ("Caută"): up and down stay in their own (the menu above is in none)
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
      if (el.hasAttribute('data-edge') && !current.hasAttribute('data-edge')) score += 1e6;   // a menu at the edge: only when nothing else is that way
      if (score < bestScore) { bestScore = score; best = el; }
    });
    // a group entered from outside starts on its chosen item ("Descoperă": the category shown), not on the nearest one
    var group = best && best.closest('[data-entry]');
    if (group && !group.contains(current)) best = group.querySelector('[data-f][data-first]') || best;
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
  // Only within the layer that has the remote, and not an item the click just took away (a panel closed by it).
  document.addEventListener('click', function (e) { if (!e.detail) return; var el = e.target.closest('[data-f]'); if (el && el !== current && rootEl().contains(el)) setFocus(el, { silent: true, noScroll: true }); });
  // ---------- Magic Remote pointer ----------
  // While the pointer is in use (body.pointer), what is under it is highlighted, the wheel moves the page, and rows get
  // arrows at their ends (see ui.js). Any key on the remote goes back to the usual focus navigation.
  var lastX = -1, lastY = -1;
  function pointerMode(on) { document.body.classList.toggle('pointer', on); }
  document.addEventListener('mousemove', function (e) {
    if (e.clientX === lastX && e.clientY === lastY) return;   // the engine's own "fake" moves after a redraw do not count
    lastX = e.clientX; lastY = e.clientY; pointerMode(true);
  }, true);
  document.addEventListener('keydown', function () { pointerMode(false); }, true);
  document.addEventListener('cursorStateChange', function (e) { if (e.detail && e.detail.visibility === false) pointerMode(false); });   // webOS
  document.addEventListener('mouseover', function (e) {
    if (!document.body.classList.contains('pointer')) return;
    var el = e.target.closest && e.target.closest('[data-f]');
    if (el && el !== current && rootEl().contains(el) && el.offsetParent !== null && !el.closest('.hidden')) setFocus(el, { silent: true, noScroll: true });
  });
  var wheelAt = 0;
  document.addEventListener('wheel', function (e) {
    var sc = e.target.closest && e.target.closest('.scroll, .menu, .list, .episodes-wrap, .log-wrap');
    if (!sc || !rootEl().contains(sc)) return;
    e.preventDefault();
    var now = Date.now(); if (now - wheelAt < 60) return; wheelAt = now;   // one step per notch
    var step = Math.max(160, Math.round(sc.clientHeight * (slider(sc) ? 0.4 : 0.5)));
    scrollTo(sc, 'y', scrolled(sc, 'y') + (e.deltaY > 0 ? step : -step));
  }, { passive: false });
  window.Nav = {
    KEY: KEY,
    on: function (name, fn) { handlers[name] = fn; },
    setLayer: function (el) { layer = el; },
    focus: setFocus,
    current: function () { return current; },
    first: function () { var l = focusables(), pref = l.filter(function (el) { return el.hasAttribute('data-first'); })[0]; if (l.length) setFocus(pref || l[0]); },   // data-first: e.g. the profile used last
    remember: function (screen) { if (current && current.dataset.id) memory[screen] = current.dataset.id; },
    remembered: function (screen) { return memory[screen] || null; },
    restore: function (screen, fallbackSelector) {
      var id = memory[screen], el = id ? rootEl().querySelector('[data-id="' + cssEsc(id) + '"]') : null;
      if (!el && fallbackSelector) el = rootEl().querySelector(fallbackSelector);
      if (el) setFocus(el, { instant: true }); else window.Nav.first();
    },
    forget: function (screen) { delete memory[screen]; },
    /** Moves a row or page by `delta` pixels (row arrows for the pointer). */
    scrollBy: function (el, axis, delta) { scrollTo(el, axis, scrolled(el, axis) + delta); },
    /** How far a row or page has been moved (its target while it is still moving). */
    offset: function (el, axis) { return scrolled(el, axis); }
  };
  function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }
})();
