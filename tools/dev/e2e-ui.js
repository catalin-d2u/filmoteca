/* Browser test of the 0.3.41 layout changes, with a demo library and a small clip (no router, no stick, no internet):
 * the next-episode card (place, size, subtitles, controls, Back, OK), "Continuă vizionarea" and the readable texts,
 * in Romanian and English, with long titles, bright pictures and no pictures. Needs ffmpeg.
 * Usage: node tools/dev/e2e-ui.js [shotsDir] */
'use strict';
var fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), cp = require('child_process');
var { chromium } = require('playwright');
var out = process.argv[2] || null; if (out) fs.mkdirSync(out, { recursive: true });
var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-ui-')), clip = path.join(tmp, 'clip.webm'), DUR = 1440000;
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
var passed = 0, failed = 0;
function ok(cond, name, extra) { if (cond) { passed++; console.log('ok   ' + name); } else { failed++; console.log('FAIL ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } }
cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=640x360:r=2', '-t', '1440', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '50k', '-g', '20', clip]);
var media = http.createServer(function (q, r) {
  var size = fs.statSync(clip).size, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : size - 1;
  r.writeHead(m ? 206 : 200, { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, 'Content-Range': 'bytes ' + a + '-' + b + '/' + size, 'Access-Control-Allow-Origin': '*' });
  fs.createReadStream(clip, { start: a, end: b }).pipe(r);
}).listen(0, '127.0.0.1');
var LONG = 'The Extraordinarily Long Adventures of a Very Patient Family';
var SHOWS = [['Bright', 'br'], [LONG, 'lo'], ['Posterless', 'no'], ['Poster Only', 'po'], ['Fifth', 'fi'], ['Sixth', 'si']];

(async function main() {
  await listen(media);
  var FILES = [];
  SHOWS.forEach(function (s, i) { for (var e = 1; e <= 4; e++) FILES.push({ itemId: 'f1_' + s[1] + e, path: 'Seriale/' + s[0] + '/' + s[0] + ' - S01E0' + e + '.mkv', size: 1e9 + i * 10 + e, mtime: Date.now() - i * 1000, durationMs: DUR,
    dlna: { url: 'http://127.0.0.1:' + media.address().port + '/' + s[1] + e + '.webm', mime: 'video/webm' }, subs: [] }); });
  var dev = require('./dev-server')(0); await listen(dev);
  var browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(), errors = [];
  page.on('pageerror', function (e) { errors.push(e.message); });
  await page.route('http://art.test/**', function (r) {   // bright art: the worst case for the texts over it
    var tall = /poster/.test(r.request().url());
    r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (tall ? '400 600' : '1600 900') + '"><rect width="1600" height="900" fill="#fff8d0"/><circle cx="200" cy="300" r="160" fill="#ffd21f"/></svg>' });
  });
  await page.route('https://**', function (r) { r.abort(); });
  function ev(fn, a) { return page.evaluate(fn, a); }
  async function shot(n) { if (out) await page.screenshot({ path: path.join(out, n + '.png') }); }
  async function seed(lang) {
    await page.goto('http://127.0.0.1:' + dev.address().port + '/');
    await ev(function (a) {
      localStorage.clear();
      var hlc = new HH.store.Hlc('demo'), p = {};
      localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', uiLang: a.lang, lang: a.lang, subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' }, extendAt: Date.now() }));
      localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
      localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demoalex', name: 'Alex', avatar: 'cozy-cat', color: '#3e63dd', createdAt: '1' }]));
      ['si', 'fi', 'po', 'no', 'lo', 'br'].forEach(function (s, i) { p['f1_' + s + '2'] = { itemId: 'f1_' + s + '2', positionMs: 300000 + i * 60000, durationMs: a.dur, watched: false, hlc: hlc.tick(), device: 'tv' }; });
      localStorage.setItem('hh.progress.demoalex', JSON.stringify(p));
    }, { files: FILES, dur: DUR, lang: lang });
    await page.reload(); await page.waitForFunction(function () { return Object.keys(Data.lib().titles).length > 0; });
    await ev(function () {
      var lib = Data.lib(), meta = {};
      Object.keys(lib.titles).forEach(function (k) {
        var t = lib.titles[k].title, m = { source: 'tmdb', year: 2020, fetchedAt: Date.now(), v: 99, overview: new Array(12).join('A long description that has to stay readable over a bright picture. ') };
        if (t === 'Posterless') return; m.poster = 'http://art.test/poster.svg'; if (t !== 'Poster Only') m.backdrop = 'http://art.test/bd.svg'; meta[k] = m;
      });
      localStorage.setItem('hh.meta', JSON.stringify(meta));
    });
    await page.reload(); await page.waitForSelector('[data-pid]'); await page.click('[data-pid]'); await page.waitForSelector('.home-hero'); await sleep(1300);
  }
  var geo = function () {
    function box(e) { var r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom) }; }
    return { hero: box(document.querySelector('.home-hero')), cards: Array.prototype.map.call(document.querySelectorAll('.card.cw'), function (c) {
      var a = c.querySelector('.art-box'), t = c.querySelector('.cap'), s = c.querySelector('.cwsub');
      return { art: box(a), cap: box(t), sub: box(s), cut: t.scrollWidth > t.clientWidth, subText: s.textContent, subCut: s.scrollWidth > s.clientWidth, bar: !!c.querySelector('.bar'), play: getComputedStyle(c.querySelector('.playmark')).opacity, ring: getComputedStyle(a).boxShadow };
    }) };
  };
  for (var li = 0; li < 2; li++) {
    if (process.env.HH_LANG && process.env.HH_LANG !== ['ro', 'en'][li]) continue;   // one language at a time (to run both side by side)
    var lang = ['ro', 'en'][li]; await seed(lang);
    await page.keyboard.press('ArrowDown'); await sleep(700);
    var g = await ev(geo), c = g.cards; await shot(lang + '-home');
    ok(g.hero.x === 96 && g.hero.y === 120 && g.hero.w === 1728 && g.hero.h === 460, lang + ': hero 1728x460 at (96,120)', g.hero);
    ok(c.length === 6 && c.slice(0, 4).every(function (k, i) { return k.art.x === 96 + i * 440 && Math.abs(k.art.y - 692) <= 1 && k.art.w === 408 && k.art.h === 230; }), lang + ': four 408x230 pictures from y=692, 32 px apart', c.map(function (k) { return k.art; }));
    ok(c.every(function (k) { return k.cap.y - k.art.b === 16 && k.sub.y - k.cap.b === 6 && k.bar && !k.subCut; }) && c[3].sub.b < 1080, lang + ': title and episode/time on their own lines, progress on all, time never cut', c);
    ok(c[1].cut && (lang === 'ro' ? /S01E02 · \d+ min rămase/ : /S01E02 · \d+ min left/).test(c[1].subText), lang + ': a long title is shortened, its time is whole', c[1]);
    ok(c.filter(function (k) { return k.play === '1'; }).length === 1 && c.filter(function (k) { return /4px/.test(k.ring) && /245, 181, 68/.test(k.ring); }).length === 1, lang + ': play icon and ring only on the focused picture', c.map(function (k) { return [k.play, k.ring]; }));
    await page.keyboard.press('ArrowRight'); await sleep(400);
    ok(JSON.stringify((await ev(geo)).cards[1].sub) === JSON.stringify(c[1].sub), lang + ': the text stays still when its card gets the focus');
    for (var r = 0; r < 4; r++) await page.keyboard.press('ArrowRight'); await sleep(700);
    var last = (await ev(geo)).cards[5]; ok(last.play === '1' && last.art.x + last.art.w <= 1920, lang + ': the row still moves to the sixth card', last.art);

    // the title page
    await ev(function () { App.go('detail', { key: Data.lib().byItem.f1_br2.titleKey }); }); await sleep(1200); await shot(lang + '-detail');
    var d = await ev(function () { var h = document.getElementById('d-hide').getBoundingClientRect(), e = document.getElementById('d-correct').getBoundingClientRect(), b = document.querySelector('.detail-head .blurb'), cs = getComputedStyle(b), ep = document.querySelector('.ep').getBoundingClientRect();
      return { sameLine: h.top === e.top, gap: e.left - h.right, bg: getComputedStyle(document.getElementById('d-hide')).backgroundColor, w: b.offsetWidth, fs: cs.fontSize, lh: cs.lineHeight, ep: getComputedStyle(document.querySelector('.ep')).backgroundColor, above: ep.top - h.bottom }; });
    ok(d.sameLine && d.gap > 0 && d.gap < 40 && d.above >= 20 && /27, 32, 48/.test(d.bg), lang + ': "remove" next to "correct title", on a dark surface, clear of the episodes', d);
    ok(d.w <= 760 && d.fs === '30px' && d.lh === '40px' && d.ep === 'rgba(27, 32, 48, 0.92)', lang + ': description 760 px, 30/40; dark episode rows', d);
    var seen = {}; for (var k = 0; k < 4; k++) { await page.keyboard.press('ArrowDown'); seen[await ev(function () { return Nav.current().dataset.id; })] = 1; await page.keyboard.press('ArrowRight'); seen[await ev(function () { return Nav.current().dataset.id; })] = 1; await page.keyboard.press('ArrowUp'); if (k === 0) await page.keyboard.press('ArrowDown'); if (seen['d-hide'] && seen['d-correct']) break; }
    ok(seen['d-hide'] && seen['d-correct'], lang + ': both reached with the arrows', Object.keys(seen));
    if (lang === 'ro') for (var x of ['no', 'po']) { await ev(function (id) { App.go('detail', { key: Data.lib().byItem[id].titleKey }); }, 'f1_' + x + '2'); await sleep(700); await shot('detail-' + x); ok(await ev(function () { return document.querySelector('.detail-head h1').offsetHeight > 0 && !!document.querySelector('.ep'); }), 'title page with ' + (x === 'no' ? 'no picture' : 'only a poster')); }

    // the player
    await ev(function () { var e = Data.lib().byItem.f1_lo2; Data.settings.subtitleScale = 1.5; Player.open(e, { profileId: 'demoalex', name: 'Alex' }, { mode: 'resume', title: App.titleFor(e) }); });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.readyState >= 2 && v.currentTime > 60; }, null, { timeout: 30000 });
    await ev(function () { HH.skips.upNextAt = function () { return null; }; });   // the card comes from the test (its real start: e2e-webos.js)
    var upNext = function () { Player.preview.upNext(Data.lib().byItem.f1_lo3); };
    var st = function () { var v = document.getElementById('video'), u = document.getElementById('upnext'); return { card: !u.classList.contains('hidden') && !u.classList.contains('out'), osd: !document.getElementById('osd').classList.contains('hidden'), open: Player.isOpen(), paused: v.paused, act: Nav.current() && Nav.current().dataset.act, sub: document.getElementById('osd-sub').textContent, left: (document.getElementById('upnext-left') || {}).textContent }; };
    async function quiet() { await page.waitForFunction(function () { return document.getElementById('osd').classList.contains('hidden'); }, null, { timeout: 9000 }); }
    // the lines are real text in the app's own overlay, at 150 %
    var lines = function (top) { document.getElementById('subs-overlay').innerHTML = [1, 2, 3].map(function (i) { return '<span class="cue' + (top ? ' top' : '') + '">Rândul ' + i + ' din trei, lung cât lățimea cardului.</span>'; }).slice(0, top ? 0 : 3).join('') + (top ? '<span class="cue top">Un text pus sus pe ecran, lung cât să ajungă în dreptul cardului.</span>' : ''); };
    var hits = function () { var u = document.getElementById('upnext').getBoundingClientRect(); return { u: [u.left, u.top, u.width, u.height], cues: Array.prototype.map.call(document.querySelectorAll('#subs-overlay .cue'), function (c) { var r = c.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); }), fs: getComputedStyle(document.getElementById('subs-overlay')).fontSize,
      hit: Array.prototype.some.call(document.querySelectorAll('#subs-overlay .cue'), function (c) { var r = c.getBoundingClientRect(); return r.right > u.left && r.left < u.right && r.top < u.bottom && r.bottom > u.top; }) }; };
    await quiet(); await ev(upNext); await sleep(300); await ev(lines, false);
    var h1 = await ev(hits); await shot(lang + '-card'); await ev(lines, true); var h2 = await ev(hits);
    ok(h1.u.join() === '1248,64,592,240' && h1.fs === '72px' && !h1.hit && !h2.hit, lang + ': card 592x240 at right 80, top 64, clear of three lines at 150 % and of a line at the top', [h1, h2]);
    var fit = await ev(function () { var u = document.getElementById('upnext'), t = u.querySelector('.t'), a = u.querySelector('.btn').getBoundingClientRect(), b = u.querySelector('.cd').getBoundingClientRect(); return { in: b.right <= 1816.5 && a.right < b.left && a.bottom <= 281, tb: t.getBoundingClientRect().bottom, bt: a.top, fs: [getComputedStyle(t).fontSize, getComputedStyle(u.querySelector('.cd')).fontSize], n: u.querySelectorAll('.btn').length }; });
    ok(fit.in && fit.tb <= fit.bt && fit.fs.join() === '30px,27px' && fit.n === 1, lang + ': button and timer on one row, inside the card', fit);
    // Back = only the card; arrows are swallowed, and an OK right after them does what the card says
    await page.keyboard.press('Escape'); await sleep(250); var s1 = await ev(st); ok(!s1.card && s1.open && /S01E02/.test(s1.sub), lang + ': Back closes only the card', s1);
    await sleep(10500); ok(/S01E02/.test((await ev(st)).sub), lang + ': and nothing starts after 10 s');
    // with the controls open they keep the focus
    await page.keyboard.press('ArrowUp'); await ev(function () { Nav.focus(document.querySelector('[data-act="tracks"]')); }); await ev(upNext); await sleep(300); await ev(lines, false);
    var s2 = await ev(st), h3 = await ev(hits); await shot(lang + '-card-controls');
    ok(s2.card && s2.osd && s2.act === 'tracks' && !h3.hit, lang + ': controls open: they keep the focus, the card is clear of the raised lines', [s2, h3]);
    await page.keyboard.press('Enter'); await sleep(300); var l1 = (await ev(st)).left; await sleep(2200); ok((await ev(st)).left === l1 && await ev(function () { return !document.getElementById('player-menu').classList.contains('hidden'); }), lang + ': OK opens the panel in use, and the countdown waits under it');
    await page.keyboard.press('Escape'); await sleep(200); await page.keyboard.press('Escape'); await sleep(250); var s3 = await ev(st);
    ok(!s3.card && s3.osd && s3.open, lang + ': Back closes the panel, then the card, and the controls stay', s3);
    // paused under the card: the controls stay, so OK resumes
    await page.keyboard.press('ArrowUp'); await ev(upNext); await ev(function () { Nav.focus(document.querySelector('[data-act="toggle"]')); }); await page.keyboard.press('Enter'); await sleep(5600);
    var p1 = await ev(st); await page.keyboard.press('Enter'); await sleep(400); var p2 = await ev(st);
    ok(p1.paused && p1.osd && p1.card && !p2.paused && /S01E02/.test(p2.sub), lang + ': pause and OK under the card resume this episode', [p1, p2]);
    // choosing a spot with 1 s left does not jump to the next episode
    await ev(function () { Nav.focus(document.getElementById('osd-seek')); }); var q1 = (await ev(st)).left; for (var z = 0; z < 8; z++) { await page.keyboard.press('ArrowLeft'); await sleep(300); }
    ok(Math.abs(+(await ev(st)).left - +q1) <= 1, lang + ': the countdown waits while a spot is chosen', [q1, (await ev(st)).left]);
    await sleep(1300); await page.keyboard.press('Escape'); await sleep(200);
    await quiet(); await ev(upNext); await page.keyboard.press('Enter'); await sleep(150); ok(/S01E02/.test((await ev(st)).sub) && (await ev(st)).card, lang + ': an OK in the same moment the card shows does nothing');
    await sleep(600); for (var f = 0; f < 6; f++) await page.keyboard.press(['ArrowLeft', 'ArrowRight', 'ArrowDown'][f % 3]); for (f = 0; f < 3; f++) await page.keyboard.press('Enter');
    if (process.env.HH_DEBUG) console.log(await ev(st));
    await page.waitForFunction(function () { return /S01E0[34]/.test(document.getElementById('osd-sub').textContent); }, null, { timeout: 15000 }); await sleep(1500);
    ok(/S01E03/.test((await ev(st)).sub), lang + ': fast arrows and three OKs start only the next episode', await ev(st));
    ok(await ev(function () { var u = document.getElementById('upnext'); return u.classList.contains('hidden') && !u.innerHTML && !document.getElementById('player').classList.contains('up-next'); }), lang + ': the card is gone in the next episode', await ev(function () { return document.getElementById('upnext').className; }));
    if (lang === 'ro') {   // the end of the file with the controls open, after the card was closed
      await page.keyboard.press('ArrowUp'); await ev(upNext); await sleep(200); await page.keyboard.press('Escape'); await ev(function () { document.getElementById('video').currentTime = 1438.5; });
      await page.keyboard.press('ArrowUp'); await page.waitForFunction(function () { return document.getElementById('video').ended; }, null, { timeout: 15000 }); await sleep(11500);
      var e1 = await ev(st); ok(e1.card && !e1.osd && e1.left === undefined && /S01E03/.test(e1.sub), 'closed during the credits: offered at the end without a countdown', e1);
    }
    if (lang === 'ro') {   // the countdown itself, and a card without a picture
      await ev(function () { var e = Data.lib().byItem.f1_no1; return Player.close().then(function () { Player.open(e, { profileId: 'demoalex', name: 'Alex' }, { mode: 'start', title: App.titleFor(e) }); }); });
      await page.waitForFunction(function () { return /S01E01/.test(document.getElementById('osd-sub').textContent) && document.getElementById('video').currentTime > 0.5; }, null, { timeout: 20000 }); await quiet();
      await ev(function () { Player.preview.upNext(Data.lib().byItem.f1_no2); }); await sleep(5000); await shot('card-no-picture'); var t0 = Date.now();
      await page.waitForFunction(function () { return /S01E02/.test(document.getElementById('osd-sub').textContent); }, null, { timeout: 15000 });
      ok(Date.now() - t0 > 3500, 'no picture: the card works, and the countdown starts the next episode after 10 s', Date.now() - t0);
    }
    await ev(function () { return Player.close(); });
    if (lang === 'ro') { await ev(function () { var h = document.querySelector('.home-hero'); if (!h) App.go('home'); }); await sleep(900);
      var hl = await ev(function () { var h = document.querySelector('.home-hero'), t = h.querySelector('h1'); h.classList.add('long'); t.textContent = 'The Extraordinarily Long Adventures of a Very Patient Family and Friends'; return [t.getBoundingClientRect().top - h.getBoundingClientRect().top, t.offsetHeight]; });
      ok(hl[0] >= 12 && hl[1] > 100, 'a two-line title fits in the lower panel', hl); }
  }
  ok(!errors.length, 'no page errors', errors);
  console.log(passed + ' passed, ' + failed + ' failed');
  await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(failed ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
