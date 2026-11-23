/* Stress test of the TV app in desktop Chromium: the remote mashed at random on every screen, episodes left while they
 * are still loading, a slow or absent stick, a media server that is off, the Magic Remote pointer waved around, and a
 * library of 1500 titles on a CPU slowed down like the TV's. Same pieces as e2e-webos.js (real app, real service, Samba,
 * fake DLNA server). Env: HH_SMB_PORT, HH_SMB_USER, HH_SMB_PASS, HH_MEDIA_DIR, HH_STRESS_SEED, HH_SHOTS,
 * HH_CPU_SLOWDOWN (default 6: about a 2023 LG TV against this machine). */
'use strict';
var fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var fakeDlna = require('./fake-dlna'), devServer = require('./dev-server');
process.env.HH_SERVICE_TEST = '1';
var MEDIA = process.env.HH_MEDIA_DIR || '/srv/hhsmb', SLOW = +process.env.HH_CPU_SLOWDOWN || 6;
var cfg = { proto: 'smb', host: '127.0.0.1', port: +process.env.HH_SMB_PORT, share: 'usb', root: '', username: process.env.HH_SMB_USER, password: process.env.HH_SMB_PASS };
var shots = process.env.HH_SHOTS || path.join(__dirname, '../../dist/e2e'); fs.mkdirSync(shots, { recursive: true });
var seed = +process.env.HH_STRESS_SEED || 7;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
var results = [], pageErrors = [];
function step(name, ok, detail) { results.push({ name: name, ok: !!ok, detail: detail || '' }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); }

(async function main() {
  var dlna = fakeDlna(MEDIA, 0); await listen(dlna);
  var dev = devServer(0); await listen(dev);
  var dlnaLoc = 'http://127.0.0.1:' + dlna.address().port + '/rootDesc.xml', appUrl = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  var ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  var page = await ctx.newPage();
  page.on('pageerror', function (e) { pageErrors.push(e.message); console.log('PAGE ERROR', e.stack); });
  page.on('console', function (m) { if (m.type() === 'error' && !/Failed to load resource|ERR_|404|net::/.test(m.text())) console.log('console:', m.text()); });
  var cdp = await ctx.newCDPSession(page);

  // ---------- a TV that is already set up: settings straight into its storage, then a scan ----------
  await page.goto(appUrl);
  var desc = await page.evaluate(function (loc) { return Luna.svc('describe', { location: loc }).then(function (r) { return r.device; }); }, dlnaLoc);
  await page.evaluate(function (a) {
    localStorage.clear();
    localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgstress01', deviceLabel: 'LG stress', subtitlePrefs: ['ro', 'en'], dlna: { location: a.loc, controlURL: a.cd.controlURL, serviceType: a.cd.serviceType, name: a.name }, share: a.cfg }));
  }, { loc: dlnaLoc, cd: desc.contentDirectory, name: desc.friendlyName, cfg: cfg });
  // the dev bridge cannot know the test SMB port: every call gets it, and an optional delay or failure plays a slow or absent stick
  var HOOK = function () {
    var orig = Luna.svc; window.__net = { delay: 0, fail: null, calls: 0 };
    var pk = Player.onKey; window.__keys = []; Player.onKey = function (e) {
      var osd = !document.getElementById('osd').classList.contains('hidden'), menu = !document.getElementById('player-menu').classList.contains('hidden');
      var r = pk.apply(this, arguments); window.__keys.push({ t: Date.now(), k: e.keyCode, r: r, osd: osd, menu: menu, hidden: document.getElementById('player').classList.contains('hidden') }); return r; };
    var po = Player.open; window.__opens = []; Player.open = function (e) { window.__opens.push({ t: Date.now(), item: e && e.itemId, stack: new Error().stack.split('\n').slice(2, 7).join(' / ') }); return po.apply(this, arguments); };
    Luna.svc = function (m, p, t) {
      if (p && p.cfg) p.cfg.port = window.__testPort;
      var n = window.__net; n.calls++;
      var share = /^share/.test(m), dlnaCall = /^(browse|describe|probeUrl|mkvText|mkvCues|fingerprintUrl|fetchText)$/.test(m);
      if ((n.fail === 'share' && share) || (n.fail === 'dlna' && dlnaCall)) return new Promise(function (_, rej) { setTimeout(function () { rej(new Error('the router did not answer (test)')); }, 300); });
      var d = share ? n.delay : 0;
      return d ? new Promise(function (r) { setTimeout(r, d); }).then(function () { return orig(m, p, t); }) : orig(m, p, t);
    };
  };
  await page.addInitScript('window.__testPort = ' + cfg.port + ';');
  await page.addInitScript('(' + function () { document.addEventListener('DOMContentLoaded', function () {}); } + ')()');
  await page.reload();
  await page.evaluate(HOOK);
  var prof = await page.evaluate(function () { return Data.profiles.create('Stres', 'robot', '#e50914').then(function (p) { var l = Data.lsGet('hh.profiles', []); l.push(p); Data.lsSet('hh.profiles', l); return p; }); });
  await page.evaluate(function () { return Data.scan(); });
  await page.reload(); await page.evaluate(HOOK);
  await page.waitForSelector('[data-pid]');
  await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, prof.profileId);
  await page.waitForSelector('#b-scan');
  var libInfo = await page.evaluate(function () { var l = Data.lib(); return { titles: Object.keys(l.titles).length, items: Object.keys(l.byItem).length }; });
  step('setup: library scanned for the stress runs', libInfo.items > 10, JSON.stringify(libInfo));

  // ---------- helpers ----------
  function snapshot() {
    return page.evaluate(function () {
      var c = Nav.current(), pl = !document.getElementById('player').classList.contains('hidden'), v = document.getElementById('video');
      var top = document.querySelector('#screen > *'), screenName = top ? top.className : '';
      var inScreen = c && document.getElementById('screen').contains(c), inPlayer = c && document.getElementById('player').contains(c);
      return { player: pl, visible: !!c && c.offsetParent !== null, inScreen: !!inScreen, inPlayer: !!inPlayer, focus: c ? (c.dataset.id || c.dataset.act || c.id || c.className) : null,
        screen: screenName, src: v.getAttribute('src') || '', paused: v.paused, toast: document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent };
    });
  }
  /** The remote must always have a visible target where the eye is: on the screen when the player is hidden. */
  function focusSane(s) { return s.player ? true : (s.visible && s.inScreen); }
  var DANGER = '#p-ftp, #p-smb, #b-disc, #b-desc, #b-save, #b-test, #x-render, #x-create, #x-answer, #x-verify, #x-rename, #x-report, [data-kind], #c-ok, #np-ok, #b-setup, #x-setup, #d-correct, #x-play, .input';
  async function press(key) { await page.keyboard.press(key); }
  async function mash(n, keys, label) {
    var bad = [];
    for (var i = 0; i < n; i++) {
      var k = pick(keys);
      if (k === 'Enter') {   // OK only on things that do not change the TV's setup
        var danger = await page.evaluate(function (sel) { var c = Nav.current(); return !!c && c.matches(sel); }, DANGER);
        if (danger) k = pick(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']);
      }
      if (k === 'Escape') {   // Back on the profile screen would leave the app
        var root = await page.evaluate(function () { return !Player.isOpen() && !!document.querySelector('#screen .profiles'); });
        if (root) k = 'ArrowRight';
      }
      await press(k);
      if (rnd() < 0.15) await sleep(Math.floor(rnd() * 400));
      if (i % 10 === 9) {
        var s = await snapshot();
        if (!focusSane(s)) bad.push(i + ': ' + JSON.stringify(s));
        if (s.screen.indexOf('page') >= 0 && await page.evaluate(function () { return !!document.getElementById('dlna-loc'); })) { await page.evaluate(function () { App.back(); }); }
      }
    }
    // after the storm: leave the player and check the arrows still move the focus on the screen
    for (var j = 0; j < 4 && (await snapshot()).player; j++) { await press('Escape'); await sleep(300); }
    await sleep(700);
    var before = await snapshot();
    await press('ArrowDown'); await press('ArrowUp'); await press('ArrowRight'); await sleep(200);
    var after = await snapshot();
    console.log('# mash end at', await page.evaluate(function () { return Date.now(); }));
    step('remote mashed ' + n + ' times (' + label + '): the focus never got lost and the arrows still work afterwards',
      !bad.length && focusSane(after) && !after.player, (bad.length ? bad.slice(0, 3).join(' | ') : 'ok') + '; last focus ' + before.focus + ' → ' + after.focus);
  }

  // ---------- 1. the remote mashed at random ----------
  var arrows = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'];
  await mash(250, arrows.concat(arrows, ['Enter', 'Escape']), 'home, details and player');
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-title]')); });
  await press('Enter'); await page.waitForSelector('[data-ep]', { timeout: 10000 }).catch(function () {});
  await mash(200, arrows.concat(['Enter', 'Enter', 'Escape']), 'from an episode list, OK often');
  await mash(150, arrows.concat(['Enter', 'Escape', 'Escape', 'Escape']), 'Back often');

  async function detail(k) {
    await page.evaluate(function (key) { App.go('detail', { key: key }); }, k);
    var ok = await page.waitForSelector('[data-ep]', { timeout: 8000 }).then(function () { return true; }, function () { return false; });
    if (!ok) {
      var dbg = await page.evaluate(function () { return { now: Date.now(), keys: window.__keys.slice(-6), opens: window.__opens.slice(-2).map(function (o) { return o.t; }), screenHidden: document.getElementById('screen').className, player: document.getElementById('player').className, top: (document.querySelector('#screen > *') || {}).className, focus: Nav.current() && Nav.current().outerHTML.slice(0, 120) }; });
      step('details page shows after the storm', false, JSON.stringify(dbg));
      throw new Error('details page did not show');
    }
  }
  // ---------- 2. leaving an episode while it is still loading (slow stick) ----------
  var showKey = await page.evaluate(function () { var t = Data.lib().shows.filter(function (s) { return s.entries.length >= 3 && s.entries.every(function (e) { return e.dlna; }); })[0]; return t && t.key; });
  await page.evaluate(function () { window.__net.delay = 900; });
  var leftovers = [];
  for (var dl of [0, 30, 80, 150, 300, 600, 1000, 1600, 2500]) {
    await detail(showKey);
    await page.evaluate(function () { Nav.focus(document.querySelectorAll('[data-ep]')[1]); });
    await press('Enter'); await sleep(dl); await press('Escape');
    await sleep(3500);   // longer than the slow stick: the late answers have arrived
    var s2 = await snapshot();
    if (s2.player || s2.src || !s2.paused || !focusSane(s2) || /Eroare|redare/i.test(s2.toast)) leftovers.push(dl + ' ms: ' + JSON.stringify(s2));
  }
  await page.evaluate(function () { window.__net.delay = 0; });
  step('episode left 0–2.5 s after OK on a slow stick: nothing keeps playing behind the menus, no error, the remote still works', !leftovers.length, leftovers.join(' | ') || '9 timings');

  // ---------- 3. next episode pressed in a hurry: the subtitles belong to the episode that plays ----------
  // Proba S01E01 has Romanian and English files next to it, S01E02 has none: the slow stick is still sending E01's subtitle
  // file when "next" is pressed, and that file must not end up on E02.
  var proba = await page.evaluate(function () { var t = Data.lib().shows.filter(function (s) { return s.title === 'Proba'; })[0]; return t && { key: t.key, e1: t.entries[0].itemId, e2: t.entries[1].itemId }; });
  await page.evaluate(function () { window.__net.delay = 900; });
  await detail(proba.key);
  await page.evaluate(function (id) { document.querySelector('[data-ep="' + id + '"]').click(); }, proba.e1);
  await page.waitForFunction(function () { var v = document.getElementById('video'); return !v.paused && v.currentTime > 0.1; }, null, { timeout: 20000 });
  for (var q = 0; q < 3; q++) { await page.evaluate(function () { Player.onKey({ keyCode: 38 }); var b = document.querySelector('#osd-actions [data-act="next"]'); if (b) b.click(); }); await sleep(120); }
  await sleep(4500);
  var hurry = await page.evaluate(function () {
    var s = Player.session(), tr = document.querySelectorAll('#video track');
    return { item: s && s.itemId, label: document.getElementById('osd-sub').textContent, tracks: tr.length, trackLabels: Array.prototype.map.call(tr, function (t) { return t.label; }), overlay: document.getElementById('subs-overlay').textContent };
  });
  await page.evaluate(function () { window.__net.delay = 0; });
  step('next episode pressed 3 times while the slow stick still sends the subtitles: E02 plays without E01\'s subtitle file', hurry.item === proba.e2 && hurry.tracks === 0 && !hurry.overlay, JSON.stringify(hurry));
  await press('Escape'); await sleep(200); await press('Escape'); await sleep(800);

  // ---------- 4. the stick not answering: playback still works, saves wait and go out when it is back ----------
  await page.evaluate(function () { window.__net.fail = 'share'; });
  await detail(showKey);
  var target = await page.evaluate(function () { var l = document.querySelectorAll('[data-ep]'), el = l[l.length - 1]; el.click(); return el.dataset.ep; });
  var played = await page.waitForFunction(function () { var v = document.getElementById('video'); return !v.paused && v.currentTime > 0.5; }, null, { timeout: 20000 }).then(function () { return true; }, function () { return false; });
  await page.evaluate(function () { document.getElementById('video').currentTime = 33; });
  await sleep(1500);
  await page.evaluate(function () { document.getElementById('video').pause(); });
  await sleep(1200);
  var offline = await page.evaluate(function () { return { sync: document.getElementById('osd-sync').textContent, pending: Data.pendingCount() }; });
  await press('Escape'); await sleep(300); await press('Escape'); await sleep(500);
  var navOffline = await snapshot();
  await page.evaluate(function () { window.__net.fail = null; });
  var flushed = await page.waitForFunction(function () { return Data.pendingCount() === 0; }, null, { timeout: 45000 }).then(function () { return true; }, function () { return false; });
  var rec = await page.evaluate(function (a) { return Data.store.get(HH.progress.collectionFor(a.p), a.i); }, { p: prof.profileId, i: target });
  step('stick not answering: the video still plays, the save waits ("' + offline.sync + '") and reaches the stick once it answers again',
    played && offline.pending >= 1 && focusSane(navOffline) && flushed && rec && Math.abs(rec.positionMs - 33000) < 3000, 'pending ' + offline.pending + ', flushed ' + flushed + ', on the stick ' + (rec && rec.positionMs) + ' ms (' + (rec && rec.event) + ')');

  // ---------- 5. the media server off: a rescan keeps the library, playing gives a message, the remote works ----------
  var before5 = await page.evaluate(function () { return Object.keys(Data.lib().byItem).filter(function (k) { return Data.lib().byItem[k].dlna; }).length; });
  await page.evaluate(function () { window.__net.fail = 'dlna'; });
  var scan5 = await page.evaluate(function () { return Data.scan().then(function () { return 'ok'; }, function (e) { return e.message; }); });
  var after5 = await page.evaluate(function () { return Object.keys(Data.lib().byItem).filter(function (k) { return Data.lib().byItem[k].dlna; }).length; });
  step('media server off during a rescan: the scan stops with a message and every episode keeps its playback address', after5 === before5 && /Serverul media/.test(scan5), 'scan: ' + scan5 + '; playable before ' + before5 + ', after ' + after5);
  await page.evaluate(function () { window.__net.fail = null; });
  await page.evaluate(function () { var e = Data.lib().byItem[Object.keys(Data.lib().byItem)[0]], bad = JSON.parse(JSON.stringify(e)); bad.dlna.url = 'http://127.0.0.1:9/gone.mkv'; return Player.open(bad, { profileId: 'diagnostic', name: 'x' }, { mode: 'start', title: 'x' }); });
  var errToast = await page.waitForFunction(function () { return /Eroare|redare/i.test(document.getElementById('toast').textContent) && !document.getElementById('toast').classList.contains('hidden'); }, null, { timeout: 15000 }).then(function () { return true; }, function () { return false; });
  await press('Escape'); await sleep(400);
  var s5 = await snapshot();
  step('video address that does not answer: an error message, Back leaves the player, the remote works', errToast && !s5.player && focusSane(s5), JSON.stringify(s5));

  // ---------- 6. the Magic Remote pointer waved around, clicks and wheel everywhere ----------
  await page.evaluate(function () { App.go('home'); }); await sleep(800);
  for (var m = 0; m < 160; m++) {
    var x = Math.floor(rnd() * 1900), y = Math.floor(rnd() * 1060), r = rnd();
    await page.mouse.move(x, y, { steps: 2 });
    if (r < 0.12) await page.mouse.wheel(0, rnd() < 0.5 ? 240 : -240);
    else if (r < 0.2) {
      var danger6 = await page.evaluate(function (a) { var el = document.elementFromPoint(a.x, a.y); return !el || !!el.closest(a.sel); }, { x: x, y: y, sel: DANGER + ', #b-diag, #b-prof, #b-scan' });
      if (!danger6) await page.mouse.click(x, y);
      await sleep(300);
    }
    if ((await snapshot()).player && rnd() < 0.3) { await press('Escape'); await press('Escape'); }
  }
  for (var b6 = 0; b6 < 4 && (await snapshot()).player; b6++) { await press('Escape'); await sleep(300); }
  await press('ArrowDown'); await sleep(150);
  var s6 = await snapshot();
  step('pointer: 160 random moves, clicks and wheel turns, then one key brings back the usual focus', focusSane(s6) && !(await page.evaluate(function () { return document.body.classList.contains('pointer'); })), JSON.stringify(s6));

  // ---------- 7. a library of 1500 titles on a CPU slowed down like the TV's ----------
  var big = await page.evaluate(function () {
    var files = [], kinds = ['Filme', 'Seriale', 'Anime'];
    for (var i = 0; i < 1500; i++) {
      var k = kinds[i % 3], name = k === 'Filme' ? 'Film Numarul ' + i + ' (' + (1950 + i % 70) + ').mkv' : 'Serial ' + i + '/Season 1/Serial ' + i + '.S01E0' + (1 + i % 8) + '.mkv';
      files.push({ itemId: 'f1_' + ('000' + i).slice(-4) + 'big', path: k + '/' + name, size: 1000 + i, mtime: 1795000000000 + i * 1000, subs: [], dlna: { url: 'http://127.0.0.1:9/x' + i, mime: 'video/x-matroska' } });
    }
    for (var j = 1; j <= 150; j++) files.push({ itemId: 'f1_lung' + ('00' + j).slice(-3) + 'big', path: 'Seriale/Serial Lung/Season 1/Serial Lung.S01E' + ('00' + j).slice(-3) + '.mkv', size: 5000 + j, mtime: 1790000000000 + j, subs: [], dlna: { url: 'http://127.0.0.1:9/l' + j, mime: 'video/x-matroska' } });
    var c = Data.cache(); c.files = c.files.concat(files); Data.lsSet('hh.library', c);
    return files.length;
  });
  await page.reload(); await page.evaluate(HOOK);
  await page.waitForSelector('[data-pid]');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
  var t0 = Date.now();
  await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, prof.profileId);
  await page.waitForSelector('#b-scan');
  var openMs = Date.now() - t0;
  var perf = await page.evaluate(function () {
    function keyMs(code, times) {
      var worst = 0, sum = 0;
      for (var i = 0; i < times; i++) {
        var t = performance.now();
        var ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'keyCode', { get: function () { return code; } });
        document.dispatchEvent(ev);
        document.body.getBoundingClientRect();   // the layout the key caused, as the next frame would need it
        var d = performance.now() - t; sum += d; if (d > worst) worst = d;
      }
      return { avg: Math.round(sum / times), worst: Math.round(worst) };
    }
    var t = performance.now(); App.refresh(); var redraw = Math.round(performance.now() - t);
    var nodes = document.getElementsByTagName('*').length, cards = document.querySelectorAll('[data-f]').length;
    var down = keyMs(40, 6), right = keyMs(39, 25), up = keyMs(38, 4);
    return { redrawMs: redraw, nodes: nodes, focusables: cards, down: down, right: right, up: up };
  });
  await page.screenshot({ path: path.join(shots, 's7-big-library.png') });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log('# big library (' + big + ' extra titles, CPU ÷' + SLOW + '): ' + JSON.stringify(perf) + ', profile → home ' + openMs + ' ms');
  step('1500 titles on a CPU ÷' + SLOW + ': home opens in under 3 s and a key press is handled in under 120 ms',
    openMs < 3000 && perf.right.worst < 120 && perf.down.worst < 120, 'home ' + openMs + ' ms, redraw ' + perf.redrawMs + ' ms, keys right avg ' + perf.right.avg + '/worst ' + perf.right.worst + ' ms, down avg ' + perf.down.avg + '/worst ' + perf.down.worst + ' ms, ' + perf.nodes + ' elements');

  // ---------- 7b. long rows and lists are drawn in pieces: far into a row, back from the detail page, deep in a list ----------
  async function keys(code, n, gap) { for (var i = 0; i < n; i++) { await page.keyboard.press(code); if (gap) await sleep(gap); } }
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-grow="movies"] [data-f]')); });
  await keys('ArrowRight', 60, 15); await sleep(500);
  var far = await page.evaluate(function () {
    var c = Nav.current(), tr = c.parentNode, r = c.getBoundingClientRect();
    return { id: c.dataset.id, index: Array.prototype.indexOf.call(tr.children, c), drawn: tr.children.length, onScreen: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
  });
  await page.keyboard.press('Enter'); await page.waitForSelector('.detail', { state: 'attached' }); await sleep(400);
  var detailKey = await page.evaluate(function () { return document.querySelector('.detail h1').textContent; });
  await page.keyboard.press('Escape'); await page.waitForSelector('#home-scroll', { state: 'attached' }); await sleep(500);
  var backAt = await page.evaluate(function () { var c = Nav.current(), r = c.getBoundingClientRect(); return { id: c.dataset.id, onScreen: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; });
  var clicked = await page.evaluate(function () { var l = document.querySelectorAll('[data-grow="movies"] [data-title]'), el = l[l.length - 1]; el.click(); return el.dataset.title; });
  await sleep(300);
  var clickOpened = await page.evaluate(function () { return !!document.querySelector('.detail'); });
  await page.keyboard.press('Escape'); await page.waitForSelector('#home-scroll', { state: 'attached' });
  var lungKey = await page.evaluate(function () { var l = Data.lib(); return Object.keys(l.titles).filter(function (k) { return l.titles[k].title === 'Serial Lung'; })[0]; });
  await page.evaluate(function (k) { App.go('detail', { key: k }); }, lungKey); await page.waitForSelector('[data-ep]');
  var drawnFirst = await page.evaluate(function () { return document.querySelectorAll('[data-ep]').length; });
  await keys('ArrowDown', 146, 15); await sleep(500);
  var deep = await page.evaluate(function () {
    var c = Nav.current(), r = c.getBoundingClientRect(), all = document.querySelectorAll('[data-ep]');
    return { ep: c.dataset.ep, index: Array.prototype.indexOf.call(all, c), drawn: all.length, onScreen: r.top >= 0 && r.bottom <= innerHeight };
  });
  await keys('ArrowDown', 6, 15);
  var last = await page.evaluate(function () { var all = document.querySelectorAll('[data-ep]'); return { drawn: all.length, isLast: Nav.current() === all[all.length - 1] }; });
  step('long rows and lists: 60 cards to the right, detail and back to the same card, a click on a card drawn later, 150 episodes down to the last',
    far.index === 60 && far.onScreen && backAt.id === far.id && backAt.onScreen && clickOpened && drawnFirst < 60 && deep.onScreen && deep.index >= 140 && last.drawn === 150 && last.isLast,
    JSON.stringify({ far: far, detail: detailKey, back: backAt, clicked: clicked, clickOpened: clickOpened, drawnFirst: drawnFirst, deep: deep, last: last }));

  // ---------- 7c. "impossible" saved data: every entry the app keeps on the TV damaged or of the wrong kind ----------
  await page.evaluate(function () { var c = Data.cache(); c.files = c.files.filter(function (f) { return !/big$/.test(f.itemId); }); Data.lsSet('hh.library', c); });
  var saved = await page.evaluate(function () { var o = {}; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });
  var JUNK = ['"text"', '42', '[1,2,null]', '{"files":"x","a":{"b":null}}', 'null', '{', '{"x":[{"y":1}]}', 'true', '[{"profileId":5},{"list":"z"},null]',
    '{"' + prof.profileId + '|f1_x":{"profileId":"' + prof.profileId + '","itemId":"f1_x","list":[null,7,{"op":"save"}]}}'];
  var junkKeys = Object.keys(saved).filter(function (k) { return /^hh\./.test(k) && k !== 'hh.settings'; }).concat(['hh.pending', 'hh.maint', 'hh.skips', 'hh.meta', 'hh.ids', 'hh.corrections', 'hh.diag.log', 'hh.diag.samples']);
  var junkOk = 0, junkFail = [], errsBefore = pageErrors.length;
  for (var ji = 0; ji < JUNK.length; ji++) {
    await page.evaluate(function (a) { a.keys.forEach(function (k, i) { localStorage.setItem(k, a.junk[(i + a.n) % a.junk.length]); }); }, { keys: junkKeys, junk: JUNK, n: ji });
    await page.reload(); await page.evaluate(HOOK);
    var reached = await page.waitForSelector('[data-pid], .page', { timeout: 8000 }).then(function () { return true; }, function () { return false; });
    var went = reached && await page.evaluate(function (pid) { var b = document.querySelector('[data-pid="' + pid + '"]') || document.querySelector('[data-pid]'); if (!b) return 'no-profile'; b.click(); return 'clicked'; }, prof.profileId);
    if (went === 'clicked') {
      await page.waitForSelector('#b-scan', { timeout: 8000 }).catch(function () {});
      await keys('ArrowDown', 3, 20); await keys('ArrowRight', 3, 20); await page.keyboard.press('Enter'); await sleep(400); await page.keyboard.press('Escape'); await sleep(300);
    }
    var s7 = await snapshot();
    if (reached && focusSane(s7) && pageErrors.length === errsBefore) junkOk++; else junkFail.push(ji + ':' + JSON.stringify({ reached: reached, went: went, s: s7.focus, errs: pageErrors.slice(errsBefore) }));
    errsBefore = pageErrors.length;
  }
  // settings themselves damaged: the app asks for the setup again instead of failing
  await page.evaluate(function () { localStorage.setItem('hh.settings', '[3]'); });
  await page.reload();
  var setupShown = await page.waitForSelector('#servers', { state: 'attached', timeout: 8000 }).then(function () { return true; }, function () { return false; });
  await page.evaluate(function (o) { localStorage.clear(); Object.keys(o).forEach(function (k) { localStorage.setItem(k, o[k]); }); }, saved);
  await page.reload(); await page.evaluate(HOOK); await page.waitForSelector('[data-pid]');
  step('damaged data saved on the TV (' + JUNK.length + ' kinds of junk in ' + junkKeys.length + ' entries): the app still starts, opens the home and a title, no errors; damaged settings bring back the setup',
    junkOk === JUNK.length && setupShown && pageErrors.length === errsBefore, 'ok ' + junkOk + '/' + JUNK.length + (junkFail.length ? ' · ' + junkFail.join(' | ') : '') + ', setup ' + setupShown);

  // ---------- 8. no page errors at all ----------
  step('no script errors during the whole run', !pageErrors.length, pageErrors.slice(0, 5).join(' | '));
  await page.evaluate(function () { var c = Data.cache(); c.files = c.files.filter(function (f) { return !/big$/.test(f.itemId); }); Data.lsSet('hh.library', c); });
  await browser.close(); dlna.close(); dev.close();
  var ok = results.filter(function (r) { return r.ok; }).length;
  console.log(ok + '/' + results.length + ' passed');
  process.exit(ok === results.length ? 0 : 1);
})().catch(function (e) { console.error('STRESS CRASHED', e); process.exit(2); });
