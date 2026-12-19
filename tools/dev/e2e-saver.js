/* Browser test of the menus' screensaver (webos/app/js/saver.js) with a demo library (no router, no stick, no internet):
 * it starts after the idle time on the menus only, shows the stick's posters with "Continuă vizionarea" and the services'
 * titles mixed in, any key / click / pointer move only wakes it (focus and page unchanged, the key does nothing else),
 * the dim clock comes after the night time, the pictures are dropped then, and "Descoperă" is asked quietly.
 * Times are shortened with window.__hhSaver*Ms. Usage: node tools/dev/e2e-saver.js [shotsDir]
 * HH_SAVER_ART=dir: pictures for the demo titles (frieren.jpg, spy.jpg, jjk.jpg, jjk-bd.jpg…) for real-looking shots;
 * HH_SAVER_CLIP=1 also records a clip at the real speed (shots dir). */
'use strict';
var fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var devServer = require('./dev-server');
var out = process.argv[2] || null; if (out) fs.mkdirSync(out, { recursive: true });
var ART = process.env.HH_SAVER_ART || null;
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var passed = 0, failed = 0;
function ok(cond, name, extra) { if (cond) { passed++; console.log('ok   ' + name); } else { failed++; console.log('FAIL ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } }

var SHOWS = [['Frieren', 'frieren'], ['Spy x Family', 'spy'], ['Mob Psycho 100', 'mob'], ['Jujutsu Kaisen', 'jjk'], ['Re Zero', 'rezero'], ['Mushoku Tensei', 'mushoku'], ['Chihayafuru', 'chihaya']];
var FILES = [];
SHOWS.forEach(function (s, i) { for (var e = 1; e <= 3; e++) FILES.push(['Anime/' + s[0] + '/' + s[0] + ' - S01E0' + e + '.mkv', 'f1_s' + i + 'e' + e]); });
FILES = FILES.map(function (f, i) {
  return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: Date.UTC(2026, 10, 20 - (i % 20)), durationMs: 1440000, dlna: { url: 'http://127.0.0.1:9/' + f[1] + '.mkv', mime: 'video/x-matroska' }, subs: [] };
});

(async function main() {
  var dev = devServer(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch();
  var ctxOpts = { viewport: { width: 1920, height: 1080 } };
  if (out && process.env.HH_SAVER_CLIP) ctxOpts.recordVideo = { dir: path.join(out, 'raw'), size: { width: 1280, height: 720 } };
  var context = await browser.newContext(ctxOpts);
  var page = await context.newPage();
  var errors = [];
  page.on('pageerror', function (e) { errors.push(e.message); console.log('PAGE ERROR', e.message); });
  // demo pictures: http://art.test/<name>.jpg from HH_SAVER_ART, or the app icon
  await page.route('http://art.test/**', function (route) {
    var name = route.request().url().split('/').pop().split('?')[0], f = ART && path.join(ART, name);
    if (f && fs.existsSync(f)) return route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(f) });
    return route.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(path.join(__dirname, '../../webos/app/img/icon.png')) });
  });
  await page.route('https://api.themoviedb.org/**', function (route) { route.abort(); });
  await page.goto(url);
  await page.evaluate(function (a) {
    var hlc = new HH.store.Hlc('demo');
    localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' } }));
    localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
    localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demo', name: 'Cătălin', avatar: 'star', color: '#d0453a' }]));
    var p = {}; p.f1_s3e2 = { itemId: 'f1_s3e2', positionMs: 720000, durationMs: 1440000, watched: false, hlc: hlc.tick(), device: 'iPhone' };
    localStorage.setItem('hh.progress.demo', JSON.stringify(p));
  }, { files: FILES });
  await page.reload();
  await page.waitForFunction(function () { return Object.keys(Data.lib().titles).length > 0; });
  await page.evaluate(function (shows) {
    var lib = Data.lib(), meta = {};
    Object.keys(lib.titles).forEach(function (k) {
      var t = lib.titles[k], s = shows.filter(function (x) { return x[0] === t.title; })[0]; if (!s) return;
      meta[k] = { source: 'anilist', isAnime: true, poster: 'http://art.test/' + s[1] + '.jpg', backdrop: s[1] === 'jjk' ? 'http://art.test/jjk-bd.jpg' : null, year: 2023, fetchedAt: Date.now(), v: 99 };
    });
    localStorage.setItem('hh.meta', JSON.stringify(meta));
  }, SHOWS);
  await page.reload();
  await page.waitForSelector('[data-pid="demo"]');
  await page.click('[data-pid="demo"]');
  await page.waitForSelector('.hero');
  await sleep(800);
  // the services' answers "Descoperă" keeps: stand-ins (no internet here); the quiet asking is counted
  await page.evaluate(function () {
    window.__asked = [];
    function c(id, name, img, note, type) { return { id: id, name: name, type: type || 'tv', year: 2025, vote: 8.4, poster: 'http://art.test/' + img + '.jpg', backdrop: null, note: note }; }
    window.__discNew = { rows: [{ name: 'newShows', ids: ['t:1', 't:2', 't:4'] }], items: { 't:1': Object.assign(c('t:1', 'The Detective Is Already Dead', 'detective', 'newSeries'), { prov: 'nf' }), 't:2': Object.assign(Object.assign(c('t:2', 'Frieren', 'frieren', 'newEpisodes'), { year: 2023 }), { prov: 'cr' }), 't:4': Object.assign(c('t:4', 'Chitose Is in the Ramune Bottle', 'chitose', 'newSeries'), { prov: 'cr' }) } };
    window.__discNf = { rows: [{ name: 'newOn', ids: [] }, { name: 'popularOn', ids: ['m:3'] }], items: { 'm:3': c('m:3', 'Tougen Anki', 'tougen', null) } };
    window.__origCached = Disc.cached; window.__origLoad = Disc.load;
    window.__discNew.stale = true;   // kept from before: asked again quietly
    Disc.cached = function (chip) { return chip === 'new' ? window.__discNew : chip === 'nf' ? window.__discNf : null; };
    Disc.load = function (chip) { window.__asked.push(chip); return Promise.resolve({ rows: [], items: {}, problems: chip === 'pv' ? { offline: true } : {} }); };
  });

  // ---------- it starts after the idle time on Acasă ----------
  await page.keyboard.press('ArrowDown'); await sleep(300);
  var focus0 = await page.evaluate(function () { var c = Nav.current(); return c && c.dataset.id; });
  await page.evaluate(function () { window.__hhSaverIdleMs = 1500; window.__hhSaverCheckMs = 200; window.__hhSaverSlideMs = 1400; window.__hhSaverNightMs = 60000; window.__hhSaverMoveMs = 1500; });
  await sleep(800);
  ok(!(await page.evaluate(function () { return Saver.isOn(); })), 'not before the idle time');
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  ok(true, 'starts after the idle time on Acasă');
  await sleep(600);
  var seen = {}, kinds = {};
  for (var i = 0; i < 14; i++) {
    var cur = await page.evaluate(function () { return Saver.current(); });
    if (cur) { seen[cur.title] = 1; if (/^nou pe|^popular pe/i.test(cur.lbl)) seen['disc:' + cur.title] = 1; kinds[cur.lbl.replace(/ ·.*$/, '').toLowerCase()] = 1; }
    await sleep(1400);
  }
  console.log('     seen: ' + Object.keys(seen).join(' | ') + '  labels: ' + Object.keys(kinds).join(' | '));
  ok(Object.keys(seen).filter(function (k) { return k.indexOf('disc:') < 0; }).length >= 6, 'shows many different pictures', Object.keys(seen));
  ok(kinds['pe stick-ul vostru'], 'posters of the stick');
  ok(kinds['continuă vizionarea'], 'Continue watching in between');
  ok(kinds['nou pe netflix'] || kinds['nou pe crunchyroll'] || kinds['popular pe netflix'], 'new / popular on the services in between', Object.keys(kinds));
  ok(!seen['disc:Frieren'], 'a service title already on the stick is left out (Frieren, new on Crunchyroll)', Object.keys(seen));
  var counts = await page.evaluate(function () { return { slides: document.querySelectorAll('#msaver .mslide').length, imgs: document.querySelectorAll('#msaver img').length }; });
  ok(counts.slides === 3 && counts.imgs <= 6, 'at most three pictures in the page', counts);
  ok((await page.evaluate(function () { return window.__asked.join(','); })) === 'new', 'asks Descoperă quietly only for what is old (new on the services + one service per hour)', await page.evaluate(function () { return window.__asked; }));

  // ---------- a key only wakes it ----------
  await page.keyboard.press('ArrowRight');
  await sleep(500);
  var after = await page.evaluate(function () { var c = Nav.current(); return { on: Saver.isOn(), focus: c && c.dataset.id, hidden: document.getElementById('msaver').classList.contains('hidden') }; });
  ok(!after.on && after.hidden, 'a key wakes it', after);
  ok(after.focus === focus0, 'the focus is where it was (the key did not move it)', [focus0, after.focus]);
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  await page.keyboard.down('ArrowRight'); await sleep(150); await page.keyboard.down('ArrowRight'); await page.keyboard.down('ArrowRight'); await page.keyboard.up('ArrowRight');
  await sleep(300);
  ok((await page.evaluate(function () { var c = Nav.current(); return c && c.dataset.id; })) === focus0, 'a held key (auto-repeat) after the wake does nothing either');
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  await page.keyboard.press('Enter');
  await sleep(500);
  var afterOk = await page.evaluate(function () { return { on: Saver.isOn(), player: Player.isOpen() }; });
  ok(!afterOk.on && !afterOk.player, 'OK wakes it without opening anything', afterOk);
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  await page.mouse.move(400, 400); await page.mouse.move(420, 410);
  await sleep(300);
  ok(!(await page.evaluate(function () { return Saver.isOn(); })), 'the Magic Remote pointer wakes it');
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  await page.mouse.click(960, 540);
  await sleep(300);
  ok(!(await page.evaluate(function () { return Saver.isOn() || Player.isOpen(); })), 'a click wakes it without opening anything');

  // ---------- the dim clock, then nothing behind it ----------
  await page.evaluate(function () { window.__hhSaverNightMs = 2500; });
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  await page.waitForFunction(function () { return document.getElementById('msaver').classList.contains('night'); }, null, { timeout: 6000 });
  await sleep(5000);
  var night = await page.evaluate(function () { var nb = document.querySelector('#msaver .mnb'); return { imgs: document.querySelectorAll('#msaver img').length, clock: nb.querySelector('.mclk').textContent, tf: nb.style.transform }; });
  ok(night.imgs === 0, 'the pictures are dropped under the dark', night);
  ok(/^\d\d:\d\d$/.test(night.clock), 'the clock shows the time', night.clock);
  await sleep(3200);
  var tf2 = await page.evaluate(function () { return document.querySelector('#msaver .mnb').style.transform; });
  ok(tf2 && tf2 !== night.tf, 'the clock moves', [night.tf, tf2]);
  await page.keyboard.press('Backspace'); await sleep(400);
  ok(await page.evaluate(function () { return !Saver.isOn() && document.querySelector('.home') !== null; }), 'Back wakes it and stays on Acasă');

  // ---------- not in the player, not while typing ----------
  await page.evaluate(function () { var e = Data.lib().byItem.f1_s0e1; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  await sleep(3000);
  ok(!(await page.evaluate(function () { return Saver.isOn(); })), 'never over the player');
  await page.evaluate(function () { Player.close(); });
  await sleep(500);
  await page.evaluate(function () { var i = document.createElement('input'); i.id = 'tin'; document.body.appendChild(i); i.focus(); });
  await sleep(2600);
  ok(!(await page.evaluate(function () { return Saver.isOn(); })), 'not while typing');
  await page.evaluate(function () { var i = document.getElementById('tin'); i.blur(); i.remove(); });
  await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
  ok(true, 'starts again on the menus after the player');
  await page.keyboard.press('ArrowLeft'); await sleep(400);

  // ---------- pictures for the person (optional) ----------
  if (out) {
    await page.evaluate(function () { window.__hhSaverIdleMs = 600; window.__hhSaverSlideMs = 6000; window.__hhSaverNightMs = 600000; });
    var wanted = ['Pe stick', 'Continuă', 'Nou pe', 'Popular pe'], got = {};
    await page.waitForFunction(function () { return Saver.isOn(); }, null, { timeout: 5000 });
    for (var s = 0; s < 40 && Object.keys(got).length < wanted.length; s++) {
      await sleep(3200);
      var c2 = await page.evaluate(function () { return Saver.current(); });
      var w = c2 && wanted.filter(function (x) { return c2.lbl.indexOf(x) === 0; })[0];
      if (w && !got[w]) { got[w] = 1; await page.screenshot({ path: path.join(out, (Object.keys(got).length) + '-' + w.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '') + '.jpg'), type: 'jpeg', quality: 85 }); }
      await sleep(2800);
    }
    await page.evaluate(function () { window.__hhSaverNightMs = 1; Saver.hide(); });
    await page.waitForFunction(function () { return document.getElementById('msaver').classList.contains('night'); }, null, { timeout: 5000 });
    await sleep(4500);
    await page.screenshot({ path: path.join(out, '5-dupa-10-minute.jpg'), type: 'jpeg', quality: 85 });
    await page.evaluate(function () { window.__hhSaverIdleMs = 600000; });
    await page.keyboard.press('ArrowLeft'); await sleep(800);
    await page.screenshot({ path: path.join(out, '6-revii-unde-erai.jpg'), type: 'jpeg', quality: 85 });
  }
  ok(errors.length === 0, 'no page errors', errors);
  await context.close(); await browser.close(); dev.close();
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
