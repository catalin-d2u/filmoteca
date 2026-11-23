/* Speed of the TV app on a CPU slowed down like the TV's (Chrome DevTools CPU throttling, default ÷6), with a large
 * library (HH_PERF_TITLES, default 1500 files). Nothing on the network: the library is put straight into the TV's
 * storage. Prints JSON with: start-up to the profile screen, profile → home, home → details → back, frames during a held
 * arrow key (longest gap between two frames, frames over 50 ms) and main-thread time per key.
 * Usage: node tools/dev/perf-webos.js [label] */
'use strict';
var { chromium } = require('playwright');
var devServer = require('./dev-server');
var N = +process.env.HH_PERF_TITLES || 1500, SLOW = +process.env.HH_CPU_SLOWDOWN || 6, label = process.argv[2] || 'current';
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }

(async function () {
  var dev = devServer(0); await listen(dev);
  var browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }), page = await ctx.newPage();
  var errors = []; page.on('pageerror', function (e) { errors.push(e.message); });
  await page.goto('http://127.0.0.1:' + dev.address().port + '/');
  await page.evaluate(function (n) {
    localStorage.clear();
    var files = [], kinds = ['Filme', 'Seriale', 'Anime'];
    for (var i = 0; i < n; i++) {
      var k = kinds[i % 3], show = 'Serial ' + Math.floor(i / 6);
      var name = k === 'Filme' ? 'Film Numarul ' + i + ' (' + (1950 + i % 70) + ').mkv' : show + '/Season ' + (1 + i % 2) + '/' + show + '.S0' + (1 + i % 2) + 'E0' + (1 + i % 6) + '.mkv';
      files.push({ itemId: 'f1_' + ('0000' + i).slice(-5) + 'perf', path: k + '/' + name, size: 1000 + i, mtime: 1795000000000 + i * 1000, subs: [], dlna: { url: 'http://127.0.0.1:9/x' + i, mime: 'video/x-matroska' } });
    }
    localStorage.setItem('hh.library', JSON.stringify({ files: files, scannedAt: new Date().toISOString() }));
    localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgperf01', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c' }, share: null }));
    localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'perf0001', name: 'Perf', avatar: 'owl', color: '#e50914' }]));
  }, N);
  var cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
  var out = { label: label, titles: N, cpuSlowdown: SLOW };
  var t0 = Date.now(); await page.reload(); await page.waitForSelector('[data-pid]'); out.startToProfilesMs = Date.now() - t0;
  // frames and long tasks are recorded in the page from here on
  await page.evaluate(function () {
    window.__f = []; (function loop(t) { window.__f.push(t); requestAnimationFrame(loop); })(performance.now());
    window.__lt = []; try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { window.__lt.push(e.duration); }); }).observe({ entryTypes: ['longtask'] }); } catch (e) { /* not supported */ }
  });
  function frames(fromMs) {
    return page.evaluate(function (from) {
      var f = window.__f.filter(function (t) { return t >= from; }), gaps = [];
      for (var i = 1; i < f.length; i++) gaps.push(f[i] - f[i - 1]);
      return { frames: f.length, worstGapMs: Math.round(Math.max.apply(null, gaps.concat([0]))), over50: gaps.filter(function (g) { return g > 50; }).length, over100: gaps.filter(function (g) { return g > 100; }).length };
    }, fromMs);
  }
  var now = function () { return page.evaluate(function () { return performance.now(); }); };
  t0 = Date.now(); await page.click('[data-pid]'); await page.waitForSelector('#home-scroll'); out.profileToHomeMs = Date.now() - t0;
  await sleep(4000);   // whatever the home does by itself after opening (artwork, progress) happens here
  var lt0 = await page.evaluate(function () { return window.__lt.length; });
  out.longTasksAfterHome = await page.evaluate(function (n) { return window.__lt.slice(0, n).map(Math.round); }, lt0);
  await page.evaluate(function () { Nav.focus(document.querySelector('.row-track [data-f]')); });
  await sleep(500);
  // a held right arrow: the TV repeats the key about every 70 ms
  await cdp.send('Performance.enable');
  function metrics() { return cdp.send('Performance.getMetrics').then(function (r) { var o = {}; r.metrics.forEach(function (m) { o[m.name] = m.value; }); return o; }); }
  var trace = process.env.HH_PERF_TRACE ? [] : null;
  if (trace) { cdp.on('Tracing.dataCollected', function (d) { trace.push.apply(trace, d.value); }); await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' }); }
  var m0 = await metrics(), a = await now();
  for (var i = 0; i < 30; i++) { await page.keyboard.press('ArrowRight'); await sleep(70); }
  await sleep(600);
  if (trace) {
    await new Promise(function (r) { cdp.once('Tracing.tracingComplete', r); cdp.send('Tracing.end'); });
    var main = null; trace.forEach(function (e) { if (e.name === 'thread_name' && e.args && e.args.name === 'CrRendererMain') main = main || e.tid; });
    var byName = {}; trace.forEach(function (e) { if (e.tid === main && e.ph === 'X' && e.dur) byName[e.name] = (byName[e.name] || 0) + e.dur / 1000; });
    out.traceTop = Object.keys(byName).sort(function (x, y) { return byName[y] - byName[x]; }).slice(0, 14).map(function (k) { return k + ' ' + Math.round(byName[k]); });
  }
  out.holdRight = await frames(a);
  var m1 = await metrics();
  out.holdRightMainThreadMs = {}; ['TaskDuration', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration'].forEach(function (k) { out.holdRightMainThreadMs[k.replace('Duration', '')] = Math.round((m1[k] - m0[k]) * 1000); });
  out.holdRightMainThreadMs.layouts = m1.LayoutCount - m0.LayoutCount; out.holdRightMainThreadMs.styleRecalcs = m1.RecalcStyleCount - m0.RecalcStyleCount;
  a = await now();
  for (var j = 0; j < 6; j++) { await page.keyboard.press('ArrowDown'); await sleep(250); }
  await sleep(600);
  out.rowsDown = await frames(a);
  // main-thread cost of one key, measured synchronously (handler + the layout it causes)
  out.keyCostMs = await page.evaluate(function () {
    function one(code) { var ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'keyCode', { get: function () { return code; } }); var t = performance.now(); document.dispatchEvent(ev); document.body.getBoundingClientRect(); return performance.now() - t; }
    var r = []; for (var i = 0; i < 12; i++) r.push(one(i % 4 === 3 ? 38 : 39));
    r.sort(function (x, y) { return x - y; }); return { median: Math.round(r[6]), worst: Math.round(r[11]) };
  });
  t0 = Date.now(); await page.evaluate(function () { Nav.focus(document.querySelector('[data-title]')); }); await page.keyboard.press('Enter'); await page.waitForSelector('.detail', { state: 'attached' }); out.homeToDetailMs = Date.now() - t0;
  await sleep(1500);
  t0 = Date.now(); await page.keyboard.press('Escape'); await page.waitForSelector('#home-scroll', { state: 'attached' }); out.detailBackToHomeMs = Date.now() - t0;
  await sleep(3000);
  out.longTasksTotal = await page.evaluate(function () { return { count: window.__lt.length, worst: Math.round(Math.max.apply(null, window.__lt.concat([0]))) }; });
  out.domElements = await page.evaluate(function () { return document.getElementsByTagName('*').length; });
  out.homeRedraws = await page.evaluate(function () { return window.__redraws || null; });
  out.errors = errors;
  console.log(JSON.stringify(out));
  await browser.close(); dev.close();
})().catch(function (e) { console.error('PERF CRASHED', e); process.exit(2); });
