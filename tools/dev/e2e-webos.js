/* Browser end-to-end test of the webOS app (desktop Chromium standing in for the TV web engine).
 * Real pieces: the app code, the JS service code, a real Samba share and real video files.
 * Simulated pieces: the TV itself, the Luna bus (HTTP bridge) and the router's DLNA server (fake-dlna.js).
 * Env: HH_SMB_PORT, HH_SMB_USER, HH_SMB_PASS, HH_MEDIA_DIR (the Samba share's folder) */
'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var fakeDlna = require('./fake-dlna'), devServer = require('./dev-server');
process.env.HH_SERVICE_TEST = '1';
var core = require('../../core/src'), H = require('../../webos/service/index.js').handlers;
var MEDIA = process.env.HH_MEDIA_DIR || '/srv/hhsmb';
var cfg = { proto: 'smb', host: '127.0.0.1', port: +process.env.HH_SMB_PORT, share: 'usb', root: '', username: process.env.HH_SMB_USER, password: process.env.HH_SMB_PASS };
var shots = process.env.HH_SHOTS || path.join(__dirname, '../../dist/e2e');
fs.mkdirSync(shots, { recursive: true });
// an MKV whose subtitles are only inside the file (Forced/en SRT, Romanian ASS), like the episodes on the household stick
var embDir = path.join(MEDIA, 'Seriale', 'Incorporate', 'Season 1');
fs.mkdirSync(embDir, { recursive: true });
fs.copyFileSync(path.join(__dirname, '../../core/test/fixtures/subs.mkv'), path.join(embDir, 'Incorporate.S01E01.mkv'));
// a 15-minute episode with a Romanian line every 30 s, to check that reading stays about 5 minutes ahead of the picture
var longMkv = path.join(embDir, 'Incorporate.S01E02.mkv');
if (!fs.existsSync(longMkv)) {
  var srt = '', cp = require('child_process');
  for (var q = 0; q < 30; q++) { var a0 = q * 30 + 1; srt += (q + 1) + '\n' + hms(a0) + ',000 --> ' + hms(a0 + 4) + ',000\nLinia ' + (q + 1) + ' la ' + (q * 30 + 1) + ' s\n\n'; }
  var srtPath = path.join(shots, 'long.ro.srt'); fs.writeFileSync(srtPath, srt);
  cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=96x54:r=4:d=900', '-i', srtPath, '-map', '0', '-map', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '40',
    '-c:s', 'srt', '-metadata:s:s:0', 'language=rum', longMkv]);
}
// "Capitole": four episodes with a Recap (1–6 s, like a series where it starts after a second), an Opening (6–20 s)
// and an Ending (from 120 s) chapter, for skip recap, skip intro and the next-episode card
var capDir = path.join(MEDIA, 'Seriale', 'Capitole', 'Season 1');
if (!fs.existsSync(path.join(capDir, 'Capitole.S01E04.mkv'))) {
  fs.mkdirSync(capDir, { recursive: true });
  var chap = path.join(shots, 'chapters.txt');
  fs.writeFileSync(chap, ';FFMETADATA1\n' + [[0, 1000, 'Logo'], [1000, 6000, 'Recap'], [6000, 20000, 'Opening'], [20000, 120000, 'Part A'], [120000, 180000, 'Ending']]
    .map(function (c) { return '[CHAPTER]\nTIMEBASE=1/1000\nSTART=' + c[0] + '\nEND=' + c[1] + '\ntitle=' + c[2] + '\n'; }).join(''));
  ['01', '02', '03', '04'].forEach(function (n) {   // a different comment per file: each episode gets its own fingerprint
    require('child_process').execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(MEDIA, 'Seriale', 'Proba', 'Season 1', 'Proba.S01E01.mkv'), '-i', chap,
      '-map_metadata', '1', '-map_chapters', '1', '-map', '0', '-c', 'copy', '-metadata', 'comment=ep' + n, path.join(capDir, 'Capitole.S01E' + n + '.mkv')]);
  });
  fs.copyFileSync(path.join(MEDIA, 'Seriale', 'Proba', 'Season 1', 'Proba.S01E01.ro.srt'), path.join(capDir, 'Capitole.S01E01.ro.srt'));
}
function hms(t) { return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(function (x) { return (x < 10 ? '0' : '') + x; }).join(':'); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var results = [];
async function installFaults(page) {   // again after each app reload
  await page.evaluate(function () { var orig = Luna.svc; window.__hhFail = {}; window.__hhFailed = {};
      Luna.svc = function (m, p, t) {
        var pat = window.__hhFailPath && window.__hhFailPath[m];
        if (window.__hhFail[m] > 0 && (!pat || (p && new RegExp(pat).test(p.path || p.url || '')))) { window.__hhFail[m]--; window.__hhFailed[m] = (window.__hhFailed[m] || 0) + 1; return Promise.reject(new Error('the router did not answer for 20 s')); }
        return orig(m, p, t);
      }; });
}
function step(name, ok, detail) { results.push({ name: name, ok: ok, detail: detail || '' }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); }

(async function main() {
  var dlna = fakeDlna(MEDIA, 0); await listen(dlna);
  var dev = devServer(0); await listen(dev);
  var dlnaLoc = 'http://127.0.0.1:' + dlna.address().port + '/rootDesc.xml', appUrl = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  var ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  var page = await ctx.newPage();
  page.on('console', function (m) { if (m.type() === 'error' || /Playback|Tracks/.test(m.text())) console.log('console:', m.text()); });
  page.on('pageerror', function (e) { console.log('PAGE ERROR', e.message); results.push({ name: 'no page errors', ok: false, detail: e.message }); });
  try {
    await page.goto(appUrl);
    // ---- setup ----
    await page.fill('#dlna-loc', dlnaLoc); await page.click('#b-desc');
    await page.waitForSelector('#dlna-status .ok', { timeout: 10000 });
    step('setup: DLNA description parsed via service', true, await page.textContent('#dlna-status'));
    await page.fill('#sh-host', cfg.host); await page.fill('#sh-share', cfg.share); await page.fill('#sh-user', cfg.username); await page.fill('#sh-pass', cfg.password);
    await page.evaluate(function (port) { /* dev only: non-standard SMB port */ window.__smbPort = port; }, cfg.port);
    await page.fill('#dev-label', 'LG test (browser)');
    // the setup form has no port field (routers use 445); inject the test port before saving
    await page.evaluate(function (port) { var orig = Luna.svc; Luna.svc = function (m, p, t) { if (p && p.cfg) p.cfg.port = port; return orig(m, p, t); }; }, cfg.port);
    // a router that answers slowly for a while: the next __hhFail[method] calls (matching __hhFailPath, if set) fail
    await installFaults(page);
    await page.click('#b-test'); await page.waitForSelector('#sh-status .ok', { timeout: 15000 });
    step('setup: SMB share test through JS service', true, await page.textContent('#sh-status'));
    await page.click('#b-save');
    await page.evaluate(function (port) { Data.settings.share.port = port; Data.saveSettings(); }, cfg.port);
    await page.screenshot({ path: path.join(shots, '01-profiles-empty.png') });
    // ---- profiles ----
    async function newProfile(name, face) { await page.click('#p-new'); await page.fill('#np-name', name); if (face) await page.click('[data-av="' + face + '"]'); await page.click('#np-ok'); await page.waitForSelector('.profile:has-text("' + name + '")'); }
    await newProfile('Ana', 'glasses'); await newProfile('Bogdan');   // Bogdan keeps the face and colour the screen offers
    var pa = await page.evaluate(function () { return Data.lsGet('hh.profiles', []); });
    var A = pa.filter(function (p) { return p.name === 'Ana'; })[0], B = pa.filter(function (p) { return p.name === 'Bogdan'; })[0];
    var faces = await page.$$eval('.who .profile[data-pid] .avatar svg', function (l) { return l.length; });
    step('profiles: two profiles created and stored on the share, each with its own drawn face and colour', pa.length >= 2 && A && B && A.avatar === 'glasses' && B.avatar !== A.avatar && B.color !== A.color && faces === pa.length,
      pa.map(function (p) { return p.name + ' ' + p.avatar + ' ' + p.color; }).join(', ') + '; ' + faces + ' faces drawn');
    await page.screenshot({ path: path.join(shots, '02-profiles.png') });
    // "Cine se uită?" (2026-12-21): a greeting by the hour above the title and the clock in the corner
    // measured against the page itself (in its own 1920x1080), so the screen's entrance animation, still running now and then, does not matter
    var who = await page.evaluate(function () { var g = document.getElementById('who-greet'), c = document.getElementById('who-clock'), k = HH.cozy.greeting(new Date());
      var pg = c && c.closest('.page').getBoundingClientRect(), cr = c && c.getBoundingClientRect();
      return { greet: g && g.textContent, want: T['greet_' + k], ico: !!(g && g.querySelector('svg')), clock: c && c.textContent, top: c && Math.round((cr.top - pg.top) * 1080 / pg.height), right: c && Math.round(1920 - (pg.right - cr.right) * 1920 / pg.width) }; });
    step('profiles: the greeting for this hour above "Cine se uită?" and the clock in the corner',
      who.greet === who.want && who.ico && /^\d\d:\d\d$/.test(who.clock) && who.top < 120 && who.right > 1700, JSON.stringify(who));
    // remote control: arrow to "Ana" and press OK
    await page.keyboard.press('Home');
    await page.evaluate(function () { Nav.first(); });
    var focused = await page.evaluate(function () { return Nav.current() && Nav.current().textContent; });
    if (!/Ana/.test(focused)) { await page.keyboard.press('ArrowRight'); }
    focused = await page.evaluate(function () { return Nav.current().textContent; });
    await page.keyboard.press('Enter');
    await page.waitForSelector('#b-scan');
    var topName = await page.textContent('#b-prof .tb-name'), topFace = await page.$$eval('#b-prof .tb-av svg', function (l) { return l.length; });
    step('remote: OK on focused profile opens home, with its face and name at the top right', /Ana/.test(focused) && topName === 'Ana' && topFace === 1, 'focused "' + focused.trim() + '", top: "' + topName + '"');
    // ---- scan ----
    await page.click('#b-scan');
    await page.waitForFunction(function () { return Data.cache().scannedAt; }, null, { timeout: 120000 });
    var counts = await page.evaluate(function () { var c = Data.cache(); return { errs: Data.lsGet('hh.diag.log', []).filter(function (l) { return l.level === 'bad'; }).map(function (l) { return l.msg; }), files: c.files.length, counts: c.counts, dupes: c.duplicates, eps01: c.files.filter(function (f) { return /Episode 01/.test(f.path); }).map(function (f) { return f.itemId; }) }; });
    step('scan: SMB files and DLNA items joined by fingerprint', counts.counts.dlna > 0 && counts.counts.dlnaMatchedToSmb === counts.counts.dlna, JSON.stringify(counts.counts) + (counts.errs.length ? ' errors: ' + counts.errs.join(' | ') : '') + (counts.dupes.length ? ' identical: ' + counts.dupes.join('; ') : ''));
    step('identity: two unrelated "Episode 01.mkv" files stay distinct', counts.eps01.length === 2 && counts.eps01[0] !== counts.eps01[1], counts.eps01.join(' vs '));
    await sleep(500);
    await page.screenshot({ path: path.join(shots, '03-home.png') });
    // ---- moving through the home rows: the page and the rows slide (transform), the pointer gets arrows and the wheel ----
    var tf = function () { return page.evaluate(function () { var sc = document.getElementById('home-scroll'), c = Nav.current(), tr = c && c.closest('.row-track');
      return { page: sc.style.transform || '', row: tr ? tr.style.transform || '' : null, focus: c && c.dataset.id, scrolled: document.querySelector('.home').classList.contains('scrolled') }; }); };
    await page.evaluate(function () { Nav.focus(document.getElementById('h-play') || document.querySelector('[data-top]')); });
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await sleep(600);
    var down2 = await tf();
    for (var rr = 0; rr < 7; rr++) await page.keyboard.press('ArrowRight');
    await sleep(600);
    var right7 = await tf();
    await page.screenshot({ path: path.join(shots, '03b-home-rows.png') });
    await page.mouse.move(960, 540); await page.mouse.move(980, 560);
    var arrows = await page.evaluate(function () { var a = document.querySelector('.row-arrow.r'); return document.body.classList.contains('pointer') && !!a && getComputedStyle(a).display === 'flex'; });
    await page.mouse.wheel(0, 300); await sleep(700);
    var wheeled = await tf();
    await page.screenshot({ path: path.join(shots, '03c-home-pointer.png') });
    await page.keyboard.press('ArrowUp'); await sleep(100);
    var keyAgain = await page.evaluate(function () { return document.body.classList.contains('pointer'); });
    step('home: down moves the page and right the row by sliding them; the pointer shows row arrows and the wheel moves the page',
      /translate3d\(0px, -\d+px/.test(down2.page) && down2.scrolled && /translate3d\(-\d+px, 0px/.test(right7.row || '') && arrows &&
      wheeled.page !== right7.page && !keyAgain,
      'after 2 × down: ' + down2.page + ' (focus ' + down2.focus + '); after 7 × right: row ' + right7.row + '; arrows ' + arrows + '; wheel: ' + wheeled.page + '; a key ends pointer mode: ' + !keyAgain);
    // ---- home menu: Up from the big picture reaches it, OK on a kind goes to its row, Up from a row never skips to the
    //      menu, Back from a row goes up to "Acasă" with the page at the top, a second Back leaves home ----
    var cur = function () { return page.evaluate(function () { var c = Nav.current(), g = c && c.closest('[data-grow]'), on = document.querySelector('.tb-item.on'), sc = document.getElementById('home-scroll');
      return { menu: c && c.dataset.menu || null, id: c && c.dataset.id, row: g ? g.dataset.grow : null, on: on && on.dataset.menu, top: sc ? Nav.offset(sc, 'y') : null, home: !!sc }; }); };
    await page.evaluate(function () { Nav.focus(document.getElementById('h-play')); });
    await page.keyboard.press('ArrowUp'); var mUp = await cur();
    var kinds = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('[data-menu]'), function (e) { return e.dataset.menu; }); })
      .then(function (k) { return k.filter(function (m) { return m !== 'foryou' && m !== 'discover' && m !== 'mylist'; }); });   // pages of their own, not rows of the home (see e2e-recs.js)
    var last = kinds[kinds.length - 1];
    for (var mi = 0; mi < 6 && (await cur()).menu !== last; mi++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter'); await sleep(500); var mRow = await cur();
    await page.keyboard.press('ArrowUp'); await sleep(300); var mAbove = await cur();
    await page.keyboard.press('Escape'); await sleep(500); var mBack = await cur();
    await page.keyboard.press('Escape'); await sleep(500); var mLeft = await cur();
    var whoBack = await page.evaluate(function () { return !!document.querySelector('.who .profiles'); });
    await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, A.profileId); await page.waitForSelector('#b-scan');
    step('home menu: up from the picture, OK jumps to the row, up stays in the rows, Back goes to "Acasă" at the top, Back again leaves',
      mUp.menu !== null && kinds[0] === 'home' && kinds.length >= 3 && mRow.row === last && mRow.on === last && mRow.top > 0 && mAbove.menu === null && mAbove.row !== last &&
      mBack.menu === 'home' && mBack.on === 'home' && mBack.top === 0 && !mLeft.home && whoBack,
      'menu ' + kinds.join('/') + '; up from the picture → ' + mUp.menu + '; OK on ' + last + ' → row ' + mRow.row + ' (lit ' + mRow.on + ', page ' + mRow.top + ' px); up → ' + (mAbove.row || mAbove.id) +
      '; Back → ' + mBack.menu + ' (page ' + mBack.top + ' px); Back again → ' + (whoBack ? 'profiles' : 'still home'));
    await page.evaluate(function () { Nav.focus(document.getElementById('h-play') || document.querySelector('[data-top]')); });
    await sleep(500);
    // ---- open the show with the remote: navigate rows with arrows ----
    var keyPath = await page.evaluate(function () { var t = Data.lib().shows.filter(function (s) { return s.title === 'Proba Web'; })[0]; return t && t.key; });
    assert.ok(keyPath, 'Proba Web show in library');
    await page.evaluate(function (k) { Nav.focus(document.querySelector('[data-title="' + k + '"]')); }, keyPath);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-ep]');
    await page.screenshot({ path: path.join(shots, '04-detail.png') });
    var item = await page.evaluate(function () { return document.querySelector('[data-ep]').dataset.ep; });
    // ---- iPad leg (simulated by this browser as device 1): play, seek to 1:42, pause ----
    await page.evaluate(function () { window.__hhFail.shareRead = 2; window.__hhFailPath = { shareRead: '\\.srt$' }; });   // the subtitle file is not read the first two times
    await page.click('[data-ep]');
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime > 0.5 && !v.paused; }, null, { timeout: 20000 });
    await page.evaluate(function () { document.getElementById('video').currentTime = 102; });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return Math.abs(v.currentTime - 102) < 1.5 && !v.seeking; }, null, { timeout: 10000 });
    await page.evaluate(function () { document.getElementById('video').pause(); });
    await page.waitForFunction(function () { return /Salvat/.test(document.getElementById('osd-sync').textContent); }, null, { timeout: 10000 });
    await page.waitForFunction(function () { var t = document.querySelector('#video track'); return t && t.track.cues && t.track.cues.length; }, null, { timeout: 20000 }).catch(function () {});
    var subs = await page.evaluate(function () { var t = document.querySelector('#video track'); return t ? { label: t.label, cues: t.track.cues ? t.track.cues.length : 0, failedReads: window.__hhFailed.shareRead || 0 } : null; });
    await page.evaluate(function () { window.__hhFail = {}; window.__hhFailPath = null; });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    await page.screenshot({ path: path.join(shots, '05-player-paused-saved.png') });
    step('subtitles: Romanian sidecar (Windows-1250) attached as WebVTT track, even when the stick did not answer the first two reads', !!subs && subs.cues > 30 && subs.failedReads === 2, JSON.stringify(subs));
    var rec = await core.store.Store.prototype.get.call(new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('checker')), core.progress.collectionFor(A.profileId), item);
    step('save on pause: record on the share at ~00:01:42', rec && Math.abs(rec.positionMs - 102000) < 1500 && rec.event === 'pause', rec && (rec.positionMs + ' ms, event ' + rec.event + ', device ' + rec.device));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    // ---- TV leg (second device, different clock and id): resume, seek back to 0:45, play to 0:50, pause ----
    var tvStore = new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('lgb3', function () { return Date.now() - 4000; }));
    var tv = new core.progress.ProgressSession({ store: tvStore }, A.profileId, item, 180000);
    var tvStart = await tv.start();
    step('LG leg: resumes at the iPad position', Math.abs(tvStart.resumeMs - 102000) < 1500, tvStart.resumeMs + ' ms');
    await tv.seeked(45000); await sleep(300); await tv.pause(50000); await tv.stop(50000);
    // ---- iPhone leg = this browser again (app restarted) ----
    await page.reload();
    await page.waitForSelector('.profile');
    await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, A.profileId); await page.waitForSelector('#b-scan');
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, keyPath);
    await page.waitForSelector('#d-resume', { timeout: 10000 });
    // the page may be drawn before the stick answered; it is drawn again with the fresh spot once it does
    await page.waitForFunction(function () { var b = document.getElementById('d-resume'); return b && /00:00:50/.test(b.textContent); }, null, { timeout: 8000 }).catch(function () {});
    var resumeLabel = await page.textContent('#d-resume');
    step('after app restart: Resume shows the TV rewind (00:00:50), not the larger iPad position', /00:00:50/.test(resumeLabel), resumeLabel.trim());
    await page.screenshot({ path: path.join(shots, '06-detail-resume.png') });
    var nBefore = await page.evaluate(function () { return Diag.samples().length; });
    await page.click('#d-resume');
    await page.waitForFunction(function (n) { return Diag.samples().length > n; }, nBefore, { timeout: 20000 });
    var sample = await page.evaluate(function () { var s = Diag.samples(); return s[s.length - 1]; });
    step('resume accuracy: first frame near 00:00:50 (≤ 2 s)', sample.targetSec === 50 && Math.abs(sample.diffSec) <= 2, 'target ' + sample.targetSec + ' s, observed ' + sample.observedSec + ' s, diff ' + sample.diffSec + ' s, first frame ' + sample.firstFrameMs + ' ms');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // ---- profile B starts at zero ----
    var bSess = new core.progress.ProgressSession({ store: tvStore }, B.profileId, item, 180000);
    var bStart = await bSess.start();
    step('profile B: same episode starts at 0', bStart.resumeMs === 0, String(bStart.resumeMs));
    // ---- skip intro (chapters in the file), subtitle size and delay, next-episode countdown ----
    var capKey = await page.evaluate(function () { var t = Data.lib().shows.filter(function (s) { return s.title === 'Capitole'; })[0]; return t && t.key; });
    assert.ok(capKey, 'Capitole show in library');
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, capKey);
    await page.waitForSelector('[data-ep]');
    var capIds = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('[data-ep]'), function (el) { return el.dataset.ep; }); });
    // opened with the remote (not the pointer: with the pointer in use, the focus follows whatever is under it)
    await page.evaluate(function (id) { Nav.focus(document.querySelector('[data-ep="' + id + '"]')); }, capIds[0]);
    await page.keyboard.press('Enter');
    // ---- skip recap first: the "Recap" chapter starts at 1 s, while the bar the app shows at the start is still open.
    // The "Sari peste rezumat" pill must come onto that bar at once, focused, so one OK skips (Netflix-like) ----
    await page.waitForFunction(function () {
      var osd = document.getElementById('osd'), p = document.querySelector('#osd-actions [data-act="skip"]');
      return !osd.classList.contains('hidden') && p && p.dataset.seg === 'recap';
    }, null, { timeout: 15000 });
    await page.screenshot({ path: path.join(shots, '08a-skip-recap.png') });
    var recapInfo = await page.evaluate(function () {
      var p = document.querySelector('#osd-actions [data-act="skip"]');
      return { t: document.getElementById('video').currentTime, text: p.textContent, focused: Nav.current() === p, floating: !document.getElementById('skip-intro').classList.contains('hidden'),
        acts: Array.prototype.map.call(document.querySelectorAll('#osd-actions [data-act]'), function (b) { return b.dataset.act; }) };
    });
    step('skip recap: the pill comes onto the open start bar as soon as the recap starts, focused, alone, in the place of "De la început" (the play buttons do not move)',
      /Sari peste rezumat/.test(recapInfo.text) && recapInfo.focused && !recapInfo.floating && recapInfo.acts.slice(0, 6).join(',') === 'back10,toggle,fwd10,episodes,tracks,skip' &&
      recapInfo.acts.indexOf('startover') < 0 && recapInfo.t >= 1 && recapInfo.t < 6,
      JSON.stringify(recapInfo));
    await page.keyboard.press('Enter');
    await sleep(250);
    await page.keyboard.press('Enter');   // a second OK while the TV jumps must not also skip the intro that follows, nor pause
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime >= 5.9 && !v.seeking; }, null, { timeout: 10000 });
    await page.waitForFunction(function () { var b = document.getElementById('skip-intro'); return !b.classList.contains('hidden') && b.dataset.seg === 'intro'; }, null, { timeout: 10000 });
    var afterRecap = await page.evaluate(function () { var v = document.getElementById('video'); return { t: v.currentTime, paused: v.paused, osd: !document.getElementById('osd').classList.contains('hidden'), text: document.getElementById('skip-intro').textContent }; });
    step('skip recap: OK jumps to its end (00:00:06) and closes the bar; a quick second OK does nothing',
      afterRecap.t >= 5.9 && afterRecap.t < 12 && !afterRecap.paused && !afterRecap.osd, JSON.stringify(afterRecap));
    step('skip recap: right after it, the button becomes "Sari peste intro"', /Sari peste intro/.test(afterRecap.text), afterRecap.text);
    await sleep(2100);   // past the 2 s in which OK is ignored after a jump
    await page.screenshot({ path: path.join(shots, '08-skip-intro.png') });
    var skipInfo = await page.evaluate(function () { return { t: document.getElementById('video').currentTime, text: document.getElementById('skip-intro').textContent }; });
    // Like the TV: while it seeks, the video keeps reporting the old spot for a while (1.5 s here), and the viewer
    // keeps pressing OK. The button used to come back and every OK jumped to the intro's end again.
    await page.evaluate(function () {
      var v = document.getElementById('video'), d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      window.__seeks = []; var stale = null, until = 0;
      Object.defineProperty(v, 'currentTime', { configurable: true,
        get: function () { return Date.now() < until ? stale : d.get.call(v); },
        set: function (x) { window.__seeks.push(x); stale = d.get.call(v); until = Date.now() + 1500; d.set.call(v, x); } });
    });
    await page.keyboard.press('Enter');
    var reshown = 0;
    for (var press = 0; press < 12; press++) {
      await sleep(130);
      if (press === 3) await page.keyboard.press('Enter');   // one more OK while the TV is still jumping: must not pause
      if (await page.evaluate(function () { return !document.getElementById('skip-intro').classList.contains('hidden'); })) { reshown++; await page.keyboard.press('Enter'); }
    }
    var seeks = await page.evaluate(function () { var v = document.getElementById('video'); delete v.currentTime; return window.__seeks; });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime >= 19.5 && !v.seeking; }, null, { timeout: 10000 });
    var afterSkip = await page.evaluate(function () { return document.getElementById('video').currentTime; });
    var afterSkipState = await page.evaluate(function () { return { paused: document.getElementById('video').paused, osd: !document.getElementById('osd').classList.contains('hidden') }; });
    step('skip intro: a second OK right after "Sari peste intro" does not pause the episode', !afterSkipState.paused && !afterSkipState.osd, JSON.stringify(afterSkipState));
    step('skip intro: button shows during the "Opening" chapter and OK jumps to its end (00:00:20)', /Sari peste intro/.test(skipInfo.text) && skipInfo.t >= 5 && skipInfo.t < 20 && afterSkip >= 19.5 && afterSkip < 23,
      'shown at ' + skipInfo.t.toFixed(1) + ' s, after OK ' + afterSkip.toFixed(1) + ' s');
    step('skip intro: the button goes away once pressed, even while the TV still reports the old spot; one jump only',
      reshown === 0 && seeks.length === 1, 'button back ' + reshown + ' times in 1.5 s, jumps: ' + JSON.stringify(seeks));
    // back to the start with the remote (the viewer moves around, the bar is theirs): the pill comes onto the bar when
    // the recap starts, but the focus stays where the viewer had it
    await page.evaluate(function () { Player.onKey({ keyCode: Nav.KEY.REW }); });
    await page.waitForFunction(function () { var p = document.querySelector('#osd-actions [data-act="skip"]'); return p && p.dataset.seg === 'recap'; }, null, { timeout: 10000 });
    var own = await page.evaluate(function () { var c = Nav.current(); return { focus: c && (c.id || c.dataset.act), t: document.getElementById('video').currentTime, osd: !document.getElementById('osd').classList.contains('hidden'), floating: !document.getElementById('skip-intro').classList.contains('hidden') }; });
    step('skip recap: on a bar the viewer opened, the pill appears without taking the focus', own.focus === 'osd-seek' && own.osd && !own.floating && own.t < 6, JSON.stringify(own));
    // "De la început" pressed after the intro: it goes away when the recap starts under the focus; the focus moves to the
    // pill in its place and an OK pressed again at once does nothing (it used to land on play/pause and pause)
    await page.evaluate(function () { document.getElementById('video').currentTime = 30; });
    await page.waitForFunction(function () { return !!document.querySelector('#osd-actions [data-act="startover"]'); }, null, { timeout: 10000 });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); Nav.focus(document.querySelector('#osd-actions [data-act="startover"]')); });
    await page.keyboard.press('Enter');
    await page.waitForFunction(function () { var p = document.querySelector('#osd-actions [data-act="skip"]'); return p && Nav.current() === p; }, null, { timeout: 10000 });
    await page.keyboard.press('Enter');   // meant for "De la început"
    await sleep(600);
    var so = await page.evaluate(function () { var v = document.getElementById('video'), p = document.querySelector('#osd-actions [data-act="skip"]'); return { t: v.currentTime, paused: v.paused, pillFocused: !!p && Nav.current() === p, osd: !document.getElementById('osd').classList.contains('hidden') }; });
    step('skip recap: "De la început" → the focus goes to "Sari peste rezumat" in its place; a repeated OK neither pauses nor skips', !so.paused && so.t < 6 && so.pillFocused && so.osd, JSON.stringify(so));
    await page.waitForFunction(function () { var t = document.querySelector('#video track'); return t && t.track.cues && t.track.cues.length > 30; }, null, { timeout: 15000 });
    var cue0 = await page.evaluate(function () { return document.querySelector('#video track').track.cues[0].startTime; });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    await page.click('[data-act="tracks"]');
    await page.click('[data-adj="size"][data-d="1"]'); await page.click('[data-adj="size"][data-d="1"]');
    await page.click('[data-adj="delay"][data-d="1"]'); await page.click('[data-adj="delay"][data-d="1"]');
    await sleep(1200);
    var adj = await page.evaluate(function () { var t = document.querySelector('#video track'); return { css: document.getElementById('sub-style').textContent, cue0: t && t.track.cues && t.track.cues.length ? t.track.cues[0].startTime : null, panel: document.querySelector('.panel').textContent }; });
    await page.screenshot({ path: path.join(shots, '09-subtitle-size-delay.png') });
    step('subtitles: A+ twice makes them 130% and +0,5 s twice shows them 1 s later', /font-size:60px/.test(adj.css) && adj.cue0 !== null && Math.abs(adj.cue0 - cue0 - 1) < 0.01 && /\+1,0 s/.test(adj.panel),
      'cue 1 at ' + cue0 + ' s → ' + adj.cue0 + ' s; ' + adj.css.split('}')[0]);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.evaluate(function () { document.getElementById('video').currentTime = 117; });
    await page.waitForSelector('#upnext:not(.hidden)', { timeout: 15000 });
    await sleep(2200);
    await page.screenshot({ path: path.join(shots, '10-up-next.png') });
    var card = await page.evaluate(function () { return { t: document.getElementById('video').currentTime, text: document.getElementById('upnext').textContent, buttons: document.querySelectorAll('#upnext .btn').length }; });
    // a slow stick: saving E01 as watched takes 3 s once the countdown ends; the card must not come back meanwhile
    await page.evaluate(function () {
      var s = Player.session(), real = s.complete.bind(s);
      s.complete = function () { return new Promise(function (r) { setTimeout(r, 3000); }).then(real); };
    });
    var upGone = false, upBack = 0;
    for (var w = 0; w < 140; w++) {
      var st = await page.evaluate(function () { return { hidden: document.getElementById('upnext').classList.contains('hidden'), e2: /S01E02/.test(document.getElementById('osd-sub').textContent) }; });
      if (st.e2) break;
      if (st.hidden) upGone = true; else if (upGone) { upBack++; upGone = false; }
      await sleep(150);
    }
    await page.waitForFunction(function (id) { return document.getElementById('upnext').classList.contains('hidden') && /S01E02/.test(document.getElementById('osd-sub').textContent); }, capIds[1], { timeout: 20000 });
    step('next episode: once the countdown ends the card stays away while E01 is saved, even on a slow stick', upBack === 0, 'card came back ' + upBack + ' times');
    var e1 = await core.store.Store.prototype.get.call(new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('checker')), core.progress.collectionFor(A.profileId), capIds[0]);
    step('next episode: card at the "Ending" chapter with only "Redă acum", then E02 starts by itself and E01 counts as watched',
      card.t >= 119.5 && card.t < 124 && card.buttons === 1 && /Redă acum/.test(card.text) && /Începe în/.test(card.text) && e1 && e1.watched === true,
      'card at ' + card.t.toFixed(1) + ' s: "' + card.text.replace(/\s+/g, ' ').trim() + '"; E01 watched=' + (e1 && e1.watched) + ' (' + (e1 && e1.event) + ')');
    // "Statisticile tale": the seconds E01 really played and its end are in this device's month record on the stick
    var statRec = null, statStore = new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('statchk'));
    for (var sw = 0; sw < 40; sw++) {
      var all = await statStore.getAll(core.stats.collectionFor(A.profileId)), k0 = Object.keys(all)[0];
      statRec = k0 ? all[k0] : null;
      if (statRec && statRec.items[capIds[0]] && statRec.items[capIds[0]].n >= 1) break;
      await sleep(250);
    }
    var e1s = statRec && statRec.items[capIds[0]];
    step('stats: the episode\'s played time and its end are in the month record of this TV on the stick (stats/<profile>)',
      !!e1s && e1s.n === 1 && e1s.ms > 5000 && e1s.ms < 200000 && statRec.key === core.stats.monthOf(Date.now()) + '-' + statRec.device && statRec.hours.reduce(function (a, b) { return a + b; }, 0) >= e1s.ms,
      statRec ? statRec.key + ': E01 ' + (e1s ? Math.round(e1s.ms / 1000) + ' s played, finished ' + e1s.n + '×' : 'missing') : 'no record');
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime > 1 && !v.paused; }, null, { timeout: 20000 });
    if (await page.evaluate(function () { var m = document.getElementById('player-menu'); return !!m && !m.classList.contains('hidden'); })) await page.keyboard.press('Escape');
    // ---- the card over open controls: they keep the remote, and OK on "Următorul" starts only the next episode; a new episode never keeps that focus ----
    function focusNow() { return page.evaluate(function () { var c = Nav.current(); return { act: c && c.dataset.act, osd: !document.getElementById('osd').classList.contains('hidden'), sub: document.getElementById('osd-sub').textContent }; }); }
    async function focusNextPill() {
      await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });   // up: the controls
      await page.evaluate(function () { Nav.focus(document.querySelector('#osd-actions [data-act="next"]')); });
    }
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime > 1 && !v.paused && document.getElementById('osd').classList.contains('hidden'); }, null, { timeout: 20000 });
    await page.evaluate(function () { document.getElementById('video').currentTime = 118; });
    await sleep(800);
    await focusNextPill();
    var onPill = await focusNow();
    await page.waitForSelector('#upnext:not(.hidden)', { timeout: 15000 });
    var withCard = await focusNow();
    for (var q = 0; q < 3; q++) await page.keyboard.press('Enter');
    await page.waitForFunction(function () { return /S01E03/.test(document.getElementById('osd-sub').textContent); }, null, { timeout: 20000 });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime > 0.5 && !v.paused; }, null, { timeout: 20000 });
    var e3 = await focusNow();
    step('next episode: the controls keep the remote when the card shows over them, and OKs on "Următorul" start only the next episode',
      onPill.act === 'next' && onPill.osd && withCard.osd && withCard.act === 'next' && /S01E03/.test(e3.sub), 'before ' + JSON.stringify(onPill) + ', card shown ' + JSON.stringify(withCard) + ', then ' + e3.sub);
    await focusNextPill();
    await page.keyboard.press('Enter');
    await page.waitForFunction(function () { return /S01E04/.test(document.getElementById('osd-sub').textContent); }, null, { timeout: 20000 });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime > 0.5 && !v.paused; }, null, { timeout: 20000 });
    var e4 = await focusNow();
    step('next episode: after "Următorul" the new episode opens with the seek bar focused, not "Următorul" again', e4.act === 'seek' && /S01E04/.test(e4.sub), JSON.stringify(e4));
    // ---- "Episodul anterior": on the bar next to "Episodul următor", goes back one episode; not on the first episode ----
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    var bar4 = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#osd-actions [data-act]:not([data-act="skip"])'), function (b) { return b.dataset.act; }); });
    var prevBox = await page.evaluate(function () { var b = document.querySelector('#osd-actions [data-act="prev"]'), r = b && b.getBoundingClientRect(); return r && { text: b.textContent.trim(), right: r.right, h: r.height }; });
    await page.evaluate(function () { Nav.focus(document.querySelector('#osd-actions [data-act="prev"]')); });
    // a slow stick: the episode's spot takes 2.5 s to come; a second OK meanwhile must not go back one more episode
    await page.evaluate(function () {
      var P = HH.store.Store.prototype, real = P.get; window.__slowGet = true;
      P.get = function () { var self = this, args = arguments; return window.__slowGet ? new Promise(function (r) { setTimeout(r, 2500); }).then(function () { return real.apply(self, args); }) : real.apply(self, args); };
    });
    // (saving E04's spot also waits on the stick, so the presses go on while the stick answers twice)
    for (var ok = 0; ok < 6; ok++) { await page.keyboard.press('Enter'); await sleep(900); }
    await page.waitForFunction(function () { var v = document.getElementById('video'); return !/S01E04/.test(document.getElementById('osd-sub').textContent) && !!v.getAttribute('src') && v.currentTime > 0.5 && !v.paused; }, null, { timeout: 30000 });
    await page.evaluate(function () { window.__slowGet = false; });
    await sleep(1500);
    var afterPrev = await focusNow();
    var firstHasPrev = await page.evaluate(function (id) { return !!HH.library.previousEpisode(Data.lib(), id); }, capIds[0]);
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });   // E03 has both: they fit on one line
    var bar3 = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#osd-actions [data-act]:not([data-act="skip"])'), function (b) { var r = b.getBoundingClientRect(); return { act: b.dataset.act, right: Math.round(r.right), h: Math.round(r.height) }; }); });
    var skip3 = await page.evaluate(function () { return !!document.querySelector('#osd-actions [data-act="skip"]'); });   // E03 opens in its recap: "Sari peste rezumat" stands in for "De la început"
    var fits = bar3.every(function (b) { return b.right <= 1920 && (/^(back10|toggle|fwd10)$/.test(b.act) || b.h < 90); });   // one line: no pill grows to two
    step('previous episode: "Anterior" before "Următorul" on one line, goes from E04 back to E03 only, even with 6 OKs while a slow stick answers; none on E01',
      /S01E03/.test(afterPrev.sub) && bar4.join(',') === 'back10,toggle,fwd10,episodes,tracks,startover,prev' && prevBox && prevBox.text === 'Anterior' && fits &&
      bar3.map(function (b) { return b.act; }).join(',') === (skip3 ? 'back10,toggle,fwd10,episodes,tracks,prev,next' : 'back10,toggle,fwd10,episodes,tracks,startover,prev,next') && !firstHasPrev,
      'after OKs: ' + afterPrev.sub + '; E04: ' + bar4.join(',') + '; E03: ' + bar3.map(function (b) { return b.act; }).join(',') + ' ' + JSON.stringify(bar3.slice(-4)) + '; E01 has one: ' + firstHasPrev);
    // ---- the subtitle choice is shared through the stick: "Off" on the TV, then Romanian chosen later on the phone ----
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    await page.click('[data-act="tracks"]'); await page.click('[data-k="s"][data-i="-1"]');
    await sleep(1500);
    var prefStore = new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('ip17pm'));
    var tvPref = await prefStore.get(core.subtitles.prefCollection(A.profileId), core.subtitles.prefKey(capKey));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    await prefStore.put(core.subtitles.prefCollection(A.profileId), core.subtitles.prefKey(capKey), { titleKey: capKey, sub: 'ro', at: Date.now() + 1000 });
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, capKey);
    await page.waitForSelector('[data-ep]');
    await page.click('[data-ep="' + capIds[0] + '"]');   // E01 has the Romanian sidecar
    var reopened = await page.waitForFunction(function () { var t = document.querySelector('#video track'); return t && t.track.cues && t.track.cues.length > 30 && t.label; }, null, { timeout: 20000 }).then(function (h) { return h.jsonValue(); }, function () { return null; });
    step('subtitles: choice saved on the stick ("Off" from the TV) and a newer choice from the phone (Romanian) wins on the next start',
      tvPref && tvPref.sub === 'off' && tvPref.titleKey === capKey && !!reopened && /Rom/.test(reopened),
      'stick after TV: ' + (tvPref && tvPref.sub) + ' (' + (tvPref && tvPref.device) + '); after phone: track "' + reopened + '"' + (reopened ? '' : ' DEBUG ' + JSON.stringify(await page.evaluate(function () { var o = {}; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (/subPref/.test(k)) o[k] = localStorage.getItem(k); } o.log = Data.lsGet('hh.diag.log', []).slice(-6).map(function (x) { return x.msg; }); o.tracks = Array.prototype.map.call(document.querySelectorAll('#video track'), function (t) { return t.label; }); return o; }))));
    // ---- Netflix-style seeking: the controls open on the bar, right moves 10 s per press, down goes to the buttons; the icon follows play/pause ----
    await page.evaluate(function () { document.getElementById('video').currentTime = 25; });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return Math.abs(v.currentTime - 25) < 2 && !v.seeking && !v.paused; }, null, { timeout: 15000 });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    var seekUi = await page.evaluate(function () { var b = document.querySelector('#osd-actions [data-act="toggle"]'); return { focus: Nav.current() && Nav.current().dataset.act, pauseIcon: !!b && /^M6 5h4/.test(b.querySelector('path').getAttribute('d')) }; });
    var t0 = await page.evaluate(function () { return document.getElementById('video').currentTime; });
    for (var kk = 0; kk < 5; kk++) await page.keyboard.press('ArrowRight');
    var bubble = await page.textContent('#osd-bubble');
    await page.screenshot({ path: path.join(shots, '12-seek-bar.png') });
    await sleep(1600);
    var t1 = await page.evaluate(function () { return document.getElementById('video').currentTime; });
    await page.keyboard.press('Enter'); await sleep(400);
    var pausedIcon = await page.evaluate(function () { var b = document.querySelector('#osd-actions [data-act="toggle"]'), v = document.getElementById('video'); return { paused: v.paused, playIcon: !!b && /^M8 5v14/.test(b.querySelector('path').getAttribute('d')) }; });
    await page.keyboard.press('ArrowDown');
    var downFocus = await page.evaluate(function () { return Nav.current() && Nav.current().dataset.act; });
    step('seeking: controls open on the bar, 5 × right jumps ~50 s, down reaches the buttons; play/pause icon follows the video',
      seekUi.focus === 'seek' && t1 - t0 >= 45 && t1 - t0 <= 58 && downFocus === 'toggle' && seekUi.pauseIcon && pausedIcon.paused && pausedIcon.playIcon,
      'focus ' + seekUi.focus + ', bubble "' + bubble.trim() + '", ' + t0.toFixed(1) + ' → ' + t1.toFixed(1) + ' s, down → ' + downFocus + ', pause icon while playing ' + seekUi.pauseIcon + ', play icon after pausing ' + pausedIcon.playIcon);
    // ---- 2026-12-17 Netflix-style bar: time left, the jump in the bubble, a fade out, the pause screen, the loading ring, "Episoade" ----
    var look = await page.evaluate(function () {
      var v = document.getElementById('video'), left = document.getElementById('osd-left').textContent, d = v.duration - v.currentTime;
      var p = left.split(':').map(Number), secs = p.length === 2 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60 + p[2];
      return { left: left, off: Math.abs(secs - d), prog: document.getElementById('osd-progress').style.transform };
    });
    await page.keyboard.press('Escape');   // the viewer's bar: Back hides it, with a fade
    var mid = await page.evaluate(function () { var o = document.getElementById('osd'), cs = getComputedStyle(o); return { cls: o.classList.contains('hidden'), op: +cs.opacity, vis: cs.visibility }; });
    await sleep(700);
    var gone = await page.evaluate(function () { var o = document.getElementById('osd'), cs = getComputedStyle(o); return { op: +cs.opacity, vis: cs.visibility, seekFocusable: Nav.list ? null : !document.getElementById('osd-seek').closest('.hidden') }; });
    step('bar: the time left is shown as m:ss, the scrub bubble gives the time and the jump, Back fades the bar out instead of cutting it',
      /^\d+:\d\d$/.test(look.left) && look.off <= 2 && /^\d+:\d\d[+−]\d+:\d\d$/.test(bubble.trim()) && /scaleX/.test(look.prog) && mid.cls && mid.op > 0.05 && mid.vis === 'visible' && gone.op === 0 && gone.vis === 'hidden',
      JSON.stringify({ look: look, bubble: bubble.trim(), mid: mid, gone: gone }));
    // paused with no bar: the pause screen comes (10 s on the TV, 1.5 s here); a key brings the bar back, OK plays on
    await page.evaluate(function () { window.__hhPauseScreenMs = 1500; Player.onKey({ keyCode: 38 }); });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    var ps = await page.evaluate(function () { return { text: document.getElementById('pausescr').textContent, osd: !document.getElementById('osd').classList.contains('hidden'), subsHidden: document.getElementById('player').classList.contains('paused-scr'),
      desc: !!document.querySelector('#pausescr .desc') || document.getElementById('pausescr').classList.contains('withd') }; });
    // with the episode's description known (as after a details lookup), it shows under the episode name, as text, at most 3 lines
    await page.keyboard.press('ArrowUp');
    var D = 'Yuji <b>finds</b> a cursed object at school and the fight begins. ' + 'More words to fill the lines up nicely. '.repeat(8);
    await page.evaluate(function (d) { window.__hhOrigEp = Meta.episode; Meta.episode = function () { return { overview: d }; }; Player.onKey({ keyCode: 27 }); }, D);
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    var pd = await page.evaluate(function () { var el = document.querySelector('#pausescr .desc'), q = document.querySelector('#pausescr .q');
      return el ? { text: el.textContent, tags: el.children.length, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)), withd: document.getElementById('pausescr').classList.contains('withd'),
        qBottom: q.getBoundingClientRect().bottom, pz: document.querySelector('#pausescr .pz').getBoundingClientRect().top } : null; });
    await page.screenshot({ path: path.join(shots, '12b2-pause-screen-desc.png') });
    await page.keyboard.press('ArrowUp');
    await page.evaluate(function () { Meta.episode = window.__hhOrigEp; Player.onKey({ keyCode: 27 }); });
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    var pdGone = await page.evaluate(function () { return !document.querySelector('#pausescr .desc') && !document.getElementById('pausescr').classList.contains('withd'); });
    step('pause screen: the episode description shows under the name (as text, at most 3 lines) when known, and no empty line when not',
      !ps.desc && pd && pd.text === D && pd.tags === 0 && pd.lines <= 3 && pd.lines >= 2 && pd.withd && pdGone, JSON.stringify({ before: ps.desc, pd: pd, gone: pdGone }));
    // the cozy part (2026-12-21): the clock, a message that changes each time (generic only, some with the profile's name) and
    // when the episode would end; the block stays on the screen, above the bottom edge, even with a description
    var cz = [];
    for (var ci = 0; ci < 4; ci++) {
      if (ci) { await page.keyboard.press('ArrowUp'); await page.evaluate(function () { Player.onKey({ keyCode: 27 }); }); await page.waitForSelector('#pausescr.on', { timeout: 5000 }); }
      cz.push(await page.evaluate(function () { var b = document.getElementById('pausescr'), m = b.querySelector('.cmsg span'), q = b.querySelector('.q');
        return { clk: (b.querySelector('.cclk') || {}).textContent, msg: m && m.textContent, mug: !!b.querySelector('.cmsg svg'), end: (b.querySelector('.cend') || {}).textContent, bottom: q.getBoundingClientRect().bottom,
          known: T.pauseMsgs.some(function (x) { return Data.lsGet('hh.profiles', []).some(function (p) { return x[0].split('{name}').join(p.name) === (m && m.textContent); }); }) }; }));
    }
    await page.screenshot({ path: path.join(shots, '12b3-pause-screen-cozy.png') });
    // the worst case: a long title, a 3-line description and the text moved to each of its spots (OLED): the block stays
    // inside the screen and the message never goes under the "Pauză" pill
    await page.keyboard.press('ArrowUp');
    await page.evaluate(function () { window.__hhOrigEp2 = Meta.episode; Meta.episode = function () { return { overview: 'Words to fill three lines of the description nicely. '.repeat(12) }; };
      window.__hhOrigTitle = document.getElementById('osd-title').textContent; document.getElementById('osd-title').textContent = 'The Lord of the Rings: The Rings of Power and Some More Words';
      Player.onKey({ keyCode: 27 }); });
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    var worst = await page.evaluate(function () {
      var b = document.getElementById('pausescr'), q = b.querySelector('.pmq'), z = b.querySelector('.pmz'), out = [];
      [[0, 0, 0, 0], [0, 60, -40, -30], [160, 40, -60, 10], [160, -70, 0, -50], [60, -40, -20, -20]].forEach(function (s) {
        q.style.transition = z.style.transition = 'none';
        q.style.transform = 'translate3d(' + s[0] + 'px,' + s[1] + 'px,0)'; z.style.transform = 'translate3d(' + s[2] + 'px,' + s[3] + 'px,0)';
        var r = b.querySelector('.q').getBoundingClientRect(), m = b.querySelector('.cmsg').getBoundingClientRect(), e = b.querySelector('.cend').getBoundingClientRect(), p = b.querySelector('.pz').getBoundingClientRect();
        var hit = function (a) { return !(a.right <= p.left || a.left >= p.right || a.bottom <= p.top || a.top >= p.bottom); };
        out.push({ top: Math.round(r.top), bottom: Math.round(r.bottom), hit: hit(m) || hit(e), h1: Math.round(b.querySelector('h1').getBoundingClientRect().height) });
      });
      q.style.transform = z.style.transform = ''; return out; });
    await page.keyboard.press('ArrowUp');
    await page.evaluate(function () { Meta.episode = window.__hhOrigEp2; document.getElementById('osd-title').textContent = window.__hhOrigTitle; });
    step('pause screen, worst case (long title, 3-line description, every spot): inside the screen, never under the "Pauză" pill',
      worst.every(function (x) { return x.top >= 50 && x.bottom <= 1030 && !x.hit && x.h1 < 120; }), JSON.stringify(worst));
    step('pause screen: clock, a message that changes every time (from the generic list, the name put in) and the time the episode would end',
      cz.every(function (x) { return /^\d\d:\d\d$/.test(x.clk) && x.msg && x.known && x.mug && /\d\d:\d\d$/.test(x.end || '') && x.bottom < 1040 && x.msg.indexOf('{name}') < 0; }) &&
      cz.every(function (x, i) { return !i || x.msg !== cz[i - 1].msg; }), JSON.stringify(cz));
    // in motion (OLED): the title's pictures take turns, the text moves to another spot, and later (5 min on the TV) only a dim clock block
    // is left, moving; any key stops it all and the pictures are dropped once it has faded out
    await page.keyboard.press('ArrowUp');
    await page.evaluate(function () {
      window.__hhOrigEp = Meta.episode; window.__hhOrigGet = Meta.get;
      Meta.episode = function () { return { still: 'img/icon.png?a' }; };
      Meta.get = function (k) { var m = window.__hhOrigGet(k) || {}; var c = {}; for (var x in m) c[x] = m[x]; c.backdrop = 'img/icon.png?b'; c.episodes = { s1e9: { still: 'img/icon.png?c' }, s1e8: { still: 'img/icon.png?a' } }; return c; };
      window.__hhPauseSlideMs = 700; window.__hhPauseSpotMs = 2000; window.__hhPauseAmbientMs = 5000; window.__hhPauseSaverMoveMs = 2000;
      Player.onKey({ keyCode: 27 }); });
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    var mv0 = await page.evaluate(function () { var b = document.getElementById('pausescr'), on = b.querySelector('.pslide.on');
      return { slides: b.querySelectorAll('.pslide').length, on: on && on.dataset.i, kb: on && /kb\d/.test(on.className), bg: b.classList.contains('withbg'), hint: b.querySelector('.pz').textContent }; });
    await sleep(1000);
    var mv1 = await page.evaluate(function () { var on = document.querySelector('#pausescr .pslide.on'); return { on: on && on.dataset.i, onCount: document.querySelectorAll('#pausescr .pslide.on').length }; });
    await sleep(2600);
    var mv2 = await page.evaluate(function () { return document.querySelector('#pausescr .pmq').style.transform; });
    await sleep(3000);
    var mv3 = await page.evaluate(function () { var b = document.getElementById('pausescr'), sv = b.querySelector('.psv');
      return { amb: b.classList.contains('amb'), clock: b.querySelector('.psv .clk').textContent, svOp: +getComputedStyle(sv).opacity, svT: sv.style.transform, qOp: +getComputedStyle(b.querySelector('.pmq')).opacity,
        dark: +getComputedStyle(b.querySelector('.pdark')).opacity, slides: b.querySelectorAll('.pslide').length }; });
    await page.screenshot({ path: path.join(shots, '12b3-pause-ambient.png') });
    await sleep(2000);
    var mv4 = await page.evaluate(function () { return document.querySelector('#pausescr .psv').style.transform; });
    await page.keyboard.press('ArrowUp');
    await sleep(700);
    var mv5 = await page.evaluate(function () { var b = document.getElementById('pausescr'); return { on: b.classList.contains('on'), html: b.innerHTML.length, amb: b.classList.contains('amb'), osd: !document.getElementById('osd').classList.contains('hidden'), paused: document.getElementById('video').paused }; });
    await sleep(1200);
    var mv6 = await page.evaluate(function () { return document.getElementById('pausescr').innerHTML.length; });
    await page.evaluate(function () { Meta.episode = window.__hhOrigEp; Meta.get = window.__hhOrigGet; window.__hhPauseSlideMs = window.__hhPauseSpotMs = window.__hhPauseAmbientMs = window.__hhPauseSaverMoveMs = 0; Player.onKey({ keyCode: 27 }); });
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    step('pause screen in motion: pictures take turns with a slow zoom, the text moves, "Pauză · Apasă orice buton ca să revii"; later a dim clock block that moves; a key stops it all',
      mv0.slides === 3 && mv0.on === '0' && mv0.kb && mv0.bg && /Apasă orice buton ca să revii/.test(mv0.hint) && mv1.on !== '0' && mv1.onCount === 1 && /translate3d/.test(mv2) &&
      mv3.amb && /^\d\d:\d\d$/.test(mv3.clock) && mv3.svOp > 0.5 && mv3.qOp < 0.2 && mv3.dark > 0.3 && mv3.slides === 3 && mv4 && mv4 !== mv3.svT &&
      !mv5.on && mv5.osd && mv5.paused && mv6 === 0, JSON.stringify({ mv0: mv0, mv1: mv1, mv2: mv2, mv3: mv3, mv4: mv4, mv5: mv5, mv6: mv6 }));
    await page.screenshot({ path: path.join(shots, '12b-pause-screen.png') });
    await page.keyboard.press('ArrowUp');
    var psKey = await page.evaluate(function () { return { on: document.getElementById('pausescr').classList.contains('on'), osd: !document.getElementById('osd').classList.contains('hidden'), paused: document.getElementById('video').paused }; });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#pausescr.on', { timeout: 5000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(function () { return !document.getElementById('video').paused; }, null, { timeout: 10000 });
    var psOk = await page.evaluate(function () { return { on: document.getElementById('pausescr').classList.contains('on'), flash: document.getElementById('pflash').classList.contains('go') }; });
    step('pause screen: paused with no bar it shows "Te uiți la", the title, the episode and the time left; a key brings the bar back (still paused), OK plays on',
      /Te uiți la/.test(ps.text) && /Capitole/.test(ps.text) && /S01E0\d/.test(ps.text) && /Mai sunt \d+ min/.test(ps.text) && !ps.osd && ps.subsHidden &&
      !psKey.on && psKey.osd && psKey.paused && !psOk.on && psOk.flash, JSON.stringify({ ps: ps, key: psKey, ok: psOk }));
    // the bar is not drawn while hidden (it only moves on the graphics chip when it shows); the loading ring waits half a second
    await page.evaluate(function () { Player.onKey({ keyCode: 27 }); });
    await sleep(600);
    var hid0 = await page.evaluate(function () { return document.getElementById('osd-progress').style.transform; });
    await sleep(1500);
    var hid1 = await page.evaluate(function () { return document.getElementById('osd-progress').style.transform; });
    var ring = await page.evaluate(function () {
      var v = document.getElementById('video'), r = document.getElementById('pbusy'), out = {};
      v.dispatchEvent(new Event('waiting'));
      return new Promise(function (res) {
        setTimeout(function () { out.quick = r.classList.contains('on'); }, 200);
        setTimeout(function () { out.slow = r.classList.contains('on'); v.dispatchEvent(new Event('playing')); out.after = r.classList.contains('on');
          v.dispatchEvent(new Event('waiting')); setTimeout(function () { v.dispatchEvent(new Event('playing')); setTimeout(function () { out.blink = r.classList.contains('on'); res(out); }, 500); }, 150); }, 700);
      });
    });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    var shown = await page.evaluate(function () { return document.getElementById('osd-progress').style.transform; });
    step('bar not redrawn while hidden (redrawn when it shows); loading ring only after half a second of waiting, gone when the picture plays',
      hid0 === hid1 && shown !== hid1 && !ring.quick && ring.slow && !ring.after && !ring.blink, JSON.stringify({ hidden: [hid0, hid1], shown: shown, ring: ring }));
    // "Episoade": the season's episodes with the one playing marked; another one opens at its saved spot
    await page.click('#osd-actions [data-act="episodes"]');
    await page.waitForSelector('#player-menu .panel.eps');
    var eps = await page.evaluate(function () {
      var items = Array.prototype.map.call(document.querySelectorAll('#player-menu .eps .item'), function (i) { return { label: i.querySelector('.no').textContent, sel: i.classList.contains('sel') }; });
      var cur = Nav.current(); return { items: items, focusSel: !!cur && cur.classList.contains('sel'), sub: document.getElementById('osd-sub').textContent };
    });
    await page.screenshot({ path: path.join(shots, '12c-episodes.png') });
    var other = eps.items.filter(function (i) { return !i.sel; })[0];
    await page.evaluate(function (label) { Array.prototype.filter.call(document.querySelectorAll('#player-menu .eps .item'), function (i) { return i.querySelector('.no').textContent === label; })[0].click(); }, other.label);
    await page.waitForFunction(function (label) { var v = document.getElementById('video'); return document.getElementById('osd-sub').textContent.indexOf(label) === 0 && !!v.getAttribute('src') && v.currentTime > 0.3 && !v.paused; }, other.label, { timeout: 20000 });
    step('"Episoade": lists the 4 episodes with the one playing marked and focused; picking another opens it',
      eps.items.length === 4 && eps.items.filter(function (i) { return i.sel; }).length === 1 && eps.focusSel && eps.sub.indexOf(eps.items.filter(function (i) { return i.sel; })[0].label) === 0,
      JSON.stringify(eps) + ' → ' + other.label);
    await page.evaluate(function () { window.__hhPauseScreenMs = 0; Player.onKey({ keyCode: 38 }); });   // as the step above left it: the viewer's bar is open
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    // ---- leaving an episode with the controls on: the remote's arrows must keep working on the screen behind ----
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, capKey);
    await page.waitForSelector('[data-ep]');
    await page.evaluate(function (id) { Nav.focus(document.querySelector('[data-ep="' + id + '"]')); }, capIds[1]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(function () { return !document.getElementById('player').classList.contains('hidden') && document.getElementById('video').readyState >= 2; }, null, { timeout: 20000 });
    await sleep(800);
    await page.keyboard.press('ArrowUp'); await sleep(300);          // controls on (they hide by themselves after 5 s)
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');   // hide them, then leave the episode
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    var backOn = await page.evaluate(function () { return Nav.current() && Nav.current().dataset.id; });
    await sleep(6500);                                              // past the controls' timer
    await page.keyboard.press('ArrowUp'); await sleep(400);
    var movedTo = await page.evaluate(function () { return Nav.current() && Nav.current().dataset.id; });
    step('remote: after leaving an episode the focus is back on it and the arrows still move it',
      backOn === 'e-' + capIds[1] && movedTo && movedTo !== backOn, 'back on ' + backOn + ', up → ' + movedTo);
    // ---- "Încă te uiți?": after 3 episodes started by the countdown with no key pressed, the picture stops at the credits and asks ----
    var stillStore = new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('stillchk'));
    async function stillOpen(id, exitS) {
      await page.evaluate(function (k) { App.go('detail', { key: k }); }, capKey);
      await page.waitForSelector('[data-ep="' + id + '"]');
      await page.click('[data-ep="' + id + '"]');
      await page.waitForFunction(function () { var v = document.getElementById('video'); return !document.getElementById('player').classList.contains('hidden') && v.readyState >= 2 && v.currentTime > 0.3 && !v.paused; }, null, { timeout: 20000 });
      await page.evaluate(function (x) { Player.preview.still(3, x); document.getElementById('video').currentTime = 117; }, exitS || 600);
      await page.waitForSelector('#still:not(.hidden)', { timeout: 15000 });
    }
    function stillNow() { return page.evaluate(function () { var v = document.getElementById('video'), q = document.getElementById('still'), f = q.querySelector('.q-btn.focus'); return { shown: !q.classList.contains('hidden'), paused: v.paused, t: v.currentTime, text: q.textContent, focus: f && f.id, left: (document.getElementById('still-left') || {}).textContent, card: !document.getElementById('upnext').classList.contains('hidden'), osd: !document.getElementById('osd').classList.contains('hidden'), player: !document.getElementById('player').classList.contains('hidden') }; }); }
    await stillOpen(capIds[1]);
    var sq1 = await stillNow();
    await page.screenshot({ path: path.join(shots, '11b-still-watching.png') });
    await sleep(2300);
    var sq2 = await stillNow();
    await page.keyboard.press('ArrowRight');
    var sqR = await stillNow();
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');   // "Ies din serial"
    await page.waitForSelector('#player.hidden', { state: 'attached', timeout: 10000 });
    await sleep(1500);
    var e2rec = await stillStore.get(core.progress.collectionFor(A.profileId), capIds[1]);
    step('still watching: after 3 auto episodes the credits stop with "Încă te uiți?" (Continuă focused, 10:00 to leave), right + OK leaves and the episode stays watched',
      sq1.shown && sq1.paused && !sq1.card && !sq1.osd && sq1.focus === 'still-go' && /Încă te uiți\?/.test(sq1.text) && /Ies din serial/.test(sq1.text) && /Urmează: S01E03/.test(sq1.text) && /ies singur în/.test(sq1.text) &&
      sq2.paused && Math.abs(sq2.t - sq1.t) < 0.3 && sq2.left !== sq1.left && /^9:5\d$/.test(sq2.left) && sqR.focus === 'still-out' && e2rec && e2rec.watched === true && e2rec.event === 'complete',
      JSON.stringify({ at: sq1.t, focus: sq1.focus, left: [sq1.left, sq2.left], right: sqR.focus, e2: e2rec && [e2rec.event, e2rec.watched] }));
    await stillOpen(capIds[0], 3);   // nobody answers: the player closes by itself
    var sqA = await stillNow();
    await page.waitForSelector('#player.hidden', { state: 'attached', timeout: 10000 });
    await sleep(1500);
    var e1rec = await stillStore.get(core.progress.collectionFor(A.profileId), capIds[0]);
    await page.evaluate(function () { Player.preview.still(0, 600); });
    await stillOpen(capIds[2]);   // the pointer of the click on E03 is still on screen: it must not move the focus
    await page.mouse.move(700, 640);  // a real move onto "Ies din serial" does…
    await page.mouse.move(720, 645);
    var sqM = await stillNow();
    await page.keyboard.press('ArrowLeft');   // …and the remote's arrow brings it back to Continuă
    var sqK = await stillNow();
    await page.keyboard.press('Enter');   // Continuă
    await page.waitForFunction(function () { var v = document.getElementById('video'); return /S01E04/.test(document.getElementById('osd-sub').textContent) && v.currentTime > 0.5 && !v.paused; }, null, { timeout: 20000 });
    var sqC = await stillNow();
    var e3rec = await stillStore.get(core.progress.collectionFor(A.profileId), capIds[2]);
    step('still watching: no answer → the player closes by itself (E01 watched); OK on Continuă starts the next episode (E04) and the question goes away',
      sqA.shown && sqM.focus === 'still-out' && sqK.focus === 'still-go' && !sqC.shown && sqC.player && e1rec && e1rec.watched === true && e1rec.event === 'complete' && e3rec && e3rec.watched === true && e3rec.event === 'complete',
      JSON.stringify({ e1: e1rec && [e1rec.event, e1rec.watched], e3: e3rec && [e3rec.event, e3rec.watched], after: { shown: sqC.shown, player: sqC.player }, mouse: sqM.focus, key: sqK.focus }));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    // ---- subtitles inside the MKV: the TV does not hand them to apps, so the service reads them from the file ----
    var embKey = await page.evaluate(function () { var t = Data.lib().shows.filter(function (s) { return s.title === 'Incorporate'; })[0]; return t && t.key; });
    assert.ok(embKey, 'Incorporate show in library');
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, embKey);
    await page.waitForSelector('[data-ep]');
    await installFaults(page);
    await page.evaluate(function () { window.__hhFailed = {}; window.__hhFail = { probeUrl: 2, mkvText: 2 }; });   // the track list and the first reads inside the file fail
    await page.click('[data-ep]');
    await page.waitForFunction(function () { var v = document.getElementById('video'); return !document.getElementById('player').classList.contains('hidden') && v.readyState >= 2; }, null, { timeout: 20000 });
    await page.evaluate(function () { var v = document.getElementById('video'); v.pause(); v.currentTime = 2.5; });
    var roLine = await page.waitForFunction(function () { var o = document.getElementById('subs-overlay'); return /Rând doi/.test(o.textContent) && o.innerHTML; }, null, { timeout: 40000 }).then(function (h) { return h.jsonValue(); }, function () { return null; });
    var embFailed = await page.evaluate(function () { var f = window.__hhFailed; window.__hhFail = {}; return (f.probeUrl || 0) + '+' + (f.mkvText || 0); });
    step('subtitles inside the MKV: they still come when the track list and the first reads in the file did not answer', !!roLine && embFailed === '2+2', 'failed reads (track list + file): ' + embFailed);
    await page.screenshot({ path: path.join(shots, '13-embedded-subtitles.png') });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    await page.click('[data-act="tracks"]');
    var embItems = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('[data-k="s"]'), function (el) { return el.dataset.i + ':' + el.textContent.trim(); }); });
    var enIdx = embItems.filter(function (x) { return /^\d+:eng · /.test(x); }).map(function (x) { return x.split(':')[0]; })[0];
    if (enIdx !== undefined) await page.click('[data-k="s"][data-i="' + enIdx + '"]');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.evaluate(function () { document.getElementById('video').currentTime = 10.5; });
    var enLine = await page.waitForFunction(function () { var o = document.getElementById('subs-overlay'); return /Second line/.test(o.textContent) && o.innerHTML; }, null, { timeout: 20000 }).then(function (h) { return h.jsonValue(); }, function () { return null; });
    step('subtitles inside the MKV: Romanian ASS shown by default, English SRT after picking it, read from the file over DLNA',
      !!roLine && /Stilizat<br>Rând doi/.test(roLine) && !!enLine && /Second line<br>with two rows/.test(enLine),
      'ro: ' + roLine + '; en (' + enIdx + '): ' + enLine + '; panel: ' + embItems.join(' | ') + (roLine && enLine ? '' : ' LOG ' + JSON.stringify(await page.evaluate(function () { return Data.lsGet('hh.diag.log', []).slice(-6).map(function (x) { return x.msg; }); }))));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    // the long episode: read in small pieces here so the 5-minute window shows; a seek past it reads there at once
    await page.evaluate(function () { window.__hhEmbedChunk = 32768; });
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, embKey);
    await page.waitForSelector('[data-ep]');
    var longEp = await page.evaluate(function () { var l = document.querySelectorAll('[data-ep]'); return l[l.length - 1].dataset.ep; });
    await page.click('[data-ep="' + longEp + '"]');
    await page.waitForFunction(function () { var e = Player.embedded(); return e && e.resumeAt !== null; }, null, { timeout: 30000 });
    var w1 = await page.evaluate(function () { var e = Player.embedded(), t = document.getElementById('video').currentTime; return { lines: e.lines, resumeAt: e.resumeAt, t: t, last: e.ranges[e.ranges.length - 1][1] }; });
    await page.evaluate(function () { var v = document.getElementById('video'); v.pause(); v.currentTime = 200; });   // past the resume point: reading goes on
    await page.waitForFunction(function () { var e = Player.embedded(); return e && e.resumeAt !== null && e.resumeAt > 300000; }, null, { timeout: 30000 });
    var w2 = await page.evaluate(function () { var e = Player.embedded(); return { lines: e.lines, resumeAt: e.resumeAt }; });
    await page.evaluate(function () { document.getElementById('video').currentTime = 841.5; });   // far past what is read: jump there
    var farLine = await page.waitForFunction(function () { var o = document.getElementById('subs-overlay'); return /Linia 29 la 841/.test(o.textContent) && o.textContent; }, null, { timeout: 20000 }).then(function (h) { return h.jsonValue(); }, function () { return null; });
    step('subtitles inside the MKV: reading stays ~5 min ahead of the picture, goes on as it plays, and a far seek reads there first',
      w1.resumeAt >= 120000 && w1.resumeAt <= 200000 && w1.lines >= 9 && w1.lines <= 13 && w2.lines > w1.lines && !!farLine,
      'at ' + w1.t.toFixed(0) + ' s: ' + w1.lines + ' lines, waits until ' + (w1.resumeAt / 1000).toFixed(0) + ' s; at 200 s: ' + w2.lines + ' lines, waits until ' + (w2.resumeAt / 1000).toFixed(0) + ' s; at 841 s: "' + farLine + '"');
    // the stick stops answering for a while: after 5 misses reading rests, and a seek starts it again at the new spot
    await installFaults(page);
    await page.evaluate(function () { window.__hhFail = { mkvText: 5 }; var v = document.getElementById('video'); v.pause(); v.currentTime = 601.5; });
    await page.waitForFunction(function () { var e = Player.embedded(); return (window.__hhFailed.mkvText || 0) >= 5 && e && !e.running && e.resumeAt !== null; }, null, { timeout: 30000 });
    var rest = await page.evaluate(function () { var e = Player.embedded(); return { resumeAt: e.resumeAt, shown: document.getElementById('subs-overlay').textContent }; });
    await page.evaluate(function () { document.getElementById('video').currentTime = 631.5; });
    var backLine = await page.waitForFunction(function () { var o = document.getElementById('subs-overlay'); return /Linia 22 la 631/.test(o.textContent) && o.textContent; }, null, { timeout: 20000 }).then(function (h) { return h.jsonValue(); }, function () { return null; });
    step('subtitles inside the MKV: after 5 unanswered reads in a row reading rests quietly, and goes on at the next seek',
      Math.abs(rest.resumeAt - 631500) < 1000 && !/Linia 21/.test(rest.shown) && !!backLine, 'rests until ' + (rest.resumeAt / 1000).toFixed(1) + ' s; after the seek: "' + backLine + '"');
    await page.evaluate(function () { window.__hhEmbedChunk = 0; });
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    // ---- 0.3.9: edit and delete a profile, mark episodes, hide from Continue watching, search by itself, EXTEND reminder ----
    var checker = new core.store.Store(require('../../webos/service/test/adapter')(H, cfg), 'HouseholdPlayer', new core.store.Hlc('checker039'));
    await page.evaluate(function () { App.go('profiles'); }); await page.waitForSelector('#p-new');
    await newProfile('Musafir');
    var guest = (await page.evaluate(function () { return Data.lsGet('hh.profiles', []); })).filter(function (p) { return p.name === 'Musafir'; })[0];
    await page.click('#b-manage'); await page.waitForSelector('.who.manage');
    var pencils = await page.$$eval('.who.manage .profile .edit-ov', function (l) { return l.length; }), newInManage = await page.$$eval('.who.manage #p-new', function (l) { return l.length; });
    await page.click('[data-pid="' + B.profileId + '"]'); await page.waitForSelector('#np-del');
    var prefilled = await page.inputValue('#np-name');
    await page.fill('#np-name', 'Bogdan B'); await page.click('[data-av="robot"]'); await page.click('[data-col="#8e4ec6"]'); await page.click('#np-ok');
    await page.waitForSelector('.who.manage .profile:has-text("Bogdan B")');
    var recB = await checker.get('profiles', B.profileId);
    step('profiles: "Gestionează profilurile" puts a pencil on each face; a profile is renamed and gets another face and colour, on the stick',
      pencils >= 3 && newInManage === 0 && prefilled === 'Bogdan' && recB && recB.name === 'Bogdan B' && recB.avatar === 'robot' && recB.color === '#8e4ec6' && recB.profileId === B.profileId,
      pencils + ' pencils; stick: ' + (recB && [recB.name, recB.avatar, recB.color].join(' ')));
    await page.click('[data-pid="' + guest.profileId + '"]'); await page.waitForSelector('#np-del');
    await page.evaluate(function () { Nav.focus(document.getElementById('np-del')); }); await page.keyboard.press('Enter'); await page.waitForSelector('#dp-del');   // the remote, so the focus is the screen's own
    var safeFocus = await page.evaluate(function () { return Nav.current() && Nav.current().id; });
    await page.click('#dp-del');
    await page.waitForFunction(function (pid) { return document.querySelector('.who.manage') && !document.querySelector('[data-pid="' + pid + '"]'); }, guest.profileId, { timeout: 15000 });
    var recG = await checker.get('profiles', guest.profileId), listed = (await new core.profiles.ProfileStore(checker).list()).map(function (p) { return p.name; });
    step('profiles: deleting asks first with "Păstrează" focused; the profile leaves every device and its record stays on the stick',
      safeFocus === 'dp-keep' && recG && recG.deleted === true && listed.indexOf('Musafir') < 0 && listed.indexOf('Bogdan B') >= 0, 'focus ' + safeFocus + '; listed: ' + listed.join(', '));
    await page.click('#b-done'); await page.waitForSelector('#b-manage');
    // marks on an episode (profile Ana)
    await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, A.profileId); await page.waitForSelector('#b-scan');
    var series = await page.evaluate(function () { var l = Data.lib(); return Object.keys(l.titles).filter(function (k) { var t = l.titles[k]; return t.kind !== 'movie' && t.entries.length >= 3 && t.title !== 'Capitole'; })[0]; });   // Capitole was already played above
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, series); await page.waitForSelector('[data-mark]');
    var target = await page.evaluate(function () { var m = Array.prototype.filter.call(document.querySelectorAll('[data-mark]'), function (x) { return !x.classList.contains('on'); })[0]; return m && m.dataset.mark; });
    await page.click('[data-mark="' + target + '"]');
    await page.waitForSelector('[data-mark="' + target + '"].on', { timeout: 15000 });
    var seen1 = await checker.get(core.progress.collectionFor(A.profileId), target);
    await page.click('[data-mark="' + target + '"]');
    await page.waitForFunction(function (id) { var m = document.querySelector('[data-mark="' + id + '"]'); return m && !m.classList.contains('on'); }, target, { timeout: 15000 });
    var seen2 = await checker.get(core.progress.collectionFor(A.profileId), target);
    step('episodes: the round button marks an episode as seen and again as not seen, saved on the stick', seen1 && seen1.watched === true && seen2 && seen2.watched === false,
      target + ': ' + (seen1 && seen1.event) + ' → ' + (seen2 && seen2.event));
    // "Scoate din Continuă": a half-watched episode of that series, then the button on its page
    var half = await page.evaluate(function (k) { return Data.lib().titles[k].entries[1].itemId; }, series);
    var hs = new core.progress.ProgressSession({ store: tvStore }, A.profileId, half, 1400000); await hs.start(); await hs.pause(400000);
    await page.evaluate(function () { App.back(); }); await page.waitForSelector('#b-scan');
    await page.evaluate(function () { document.getElementById('b-prof').click(); }); await page.waitForSelector('#p-new');
    await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, A.profileId); await page.waitForSelector('#b-scan');
    var inRowBefore = await page.$$eval('[data-grow="cw"] [data-item="' + half + '"], [data-grow="cw"] [data-id="cw:' + half + '"]', function (l) { return l.length; });
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, series); await page.waitForSelector('#d-hide', { timeout: 15000 });
    await page.click('#d-hide');
    await page.waitForFunction(function () { return !document.getElementById('d-hide'); }, null, { timeout: 15000 });
    var hid = await checker.get(core.progress.collectionFor(A.profileId), half);
    await page.evaluate(function () { App.back(); }); await page.waitForSelector('#b-scan');
    var inRowAfter = await page.$$eval('[data-id="cw:' + half + '"]', function (l) { return l.length; });
    var stillResumes = await page.evaluate(function (k) { App.go('detail', { key: k }); return !!document.getElementById('d-resume'); }, series);
    step('Continue watching: "Scoate din Continuă" takes the series out of the row and keeps its spot',
      inRowBefore === 1 && hid && hid.hidden === true && hid.positionMs === 400000 && inRowAfter === 0 && stillResumes, 'in row ' + inRowBefore + ' → ' + inRowAfter + ', record hidden=' + (hid && hid.hidden) + ' at ' + (hid && hid.positionMs));
    await page.evaluate(function () { App.back(); }); await page.waitForSelector('#b-scan');
    // that episode finished afterwards: the row offers the next one, not an older unfinished one (user, 2026-11-29)
    var nextId = await page.evaluate(function (k) { return Data.lib().titles[k].entries[2].itemId; }, series);
    var older = await page.evaluate(function (k) { return Data.lib().titles[k].entries[0].itemId; }, series);
    var os0 = new core.progress.ProgressSession({ store: tvStore }, A.profileId, older, 1400000); await os0.start(); await os0.pause(300000);
    var ws = new core.progress.ProgressSession({ store: tvStore }, A.profileId, half, 1400000); await ws.start(); await ws.save('markWatched', 400000);
    await page.evaluate(function () { document.getElementById('b-prof').click(); }); await page.waitForSelector('#p-new');
    await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, A.profileId); await page.waitForSelector('#b-scan');
    // the home first draws from what it already had, then again once the stick's progress is read
    await page.waitForFunction(function (n) { return !!document.querySelector('[data-id="cw:' + n + '"]'); }, nextId, { timeout: 10000 }).catch(function () {});
    var nextCard = await page.evaluate(function (a) {
      var c = document.querySelector('[data-id="cw:' + a.n + '"]'), o = document.querySelector('[data-id="cw:' + a.o + '"]'), h = document.querySelector('[data-id="cw:' + a.h + '"]');
      return { next: !!c, text: c ? c.querySelector('.cap').textContent + ' · ' + c.querySelector('.cwsub').textContent : '', older: !!o, finished: !!h };
    }, { n: nextId, o: older, h: half });
    step('Continue watching: after an episode is finished the series offers the next one, not an older unfinished one',
      nextCard.next && /Episodul următor/.test(nextCard.text) && !nextCard.older && !nextCard.finished, JSON.stringify(nextCard));
    // searching by itself when the last scan is older than 6 hours
    var oldAt = new Date(Date.now() - 7 * 3600e3).toISOString();
    await page.evaluate(function () {   // the label can come and go between two looks, so the page notes it as it appears
      window.__busy = 0; window.__busyObs = new MutationObserver(function () { var b = document.querySelector('.tb-busy'); if (b && /Caut episoade noi/.test(b.textContent)) window.__busy++; });
      window.__busyObs.observe(document.body, { childList: true, subtree: true });
    });
    await page.evaluate(function (t) { var c = Data.cache(); c.scannedAt = t; Data.lsSet('hh.library', c); App.go('detail', { key: Object.keys(Data.lib().titles)[0] }); App.back(); window.__homeNode = document.getElementById('home-scroll'); }, oldAt);
    await page.waitForFunction(function (t) { return Data.cache().scannedAt !== t; }, oldAt, { timeout: 120000 });
    await page.waitForTimeout(500);
    var busySeen = await page.evaluate(function () { return window.__busy > 0; });
    var samePage = await page.evaluate(function () { return document.getElementById('home-scroll') === window.__homeNode && !document.querySelector('.tb-busy'); });   // nothing new: the page was not drawn again (it made the pictures blink)
    var after = await page.evaluate(function () { return { n: Data.cache().files.length, label: document.querySelector('#b-scan .lbl').textContent }; });
    await page.evaluate(function () { App.go('detail', { key: Object.keys(Data.lib().titles)[0] }); App.back(); });
    await page.evaluate(function () { window.__busy = 0; }); await page.waitForTimeout(3000);
    var again = await page.evaluate(function () { window.__busyObs.disconnect(); return window.__busy > 0; });
    step('library: the home looks for new episodes by itself when the last scan is over 6 hours old, quietly, and not again right after',
      busySeen && samePage && after.n === counts.files && after.label === 'Rescanează' && !again, 'shown ' + busySeen + ', page kept ' + samePage + ', ' + after.n + ' files, button "' + after.label + '", again ' + again);
    // Home on the remote, then the Filmoteca icon again: the app must ask the TV to show it (it used to stay hidden)
    var activated = await page.evaluate(function () {
      var n = 0; window.webOSSystem = { activate: function () { n++; } };
      document.dispatchEvent(new Event('webOSRelaunch'));
      delete window.webOSSystem; return n;
    });
    step('launcher: opened again while running behind, the app asks the TV to bring it to the front', activated === 1, 'activate() called ' + activated + ' time(s)');
    // the monthly Developer Mode reminder
    await page.evaluate(function () { Data.settings.extendAt = Date.now() - 31 * 864e5; Data.saveSettings(); document.getElementById('b-prof').click(); });
    await page.waitForSelector('.who-note');
    await page.click('#b-ext-ok'); await page.waitForFunction(function () { return !document.querySelector('.who-note'); });
    var ext = await page.evaluate(function () { return Date.now() - Data.settings.extendAt; });
    await page.evaluate(function () { App.go('diag'); App.back(); });
    var noteAgain = await page.$$eval('.who-note', function (l) { return l.length; });
    step('Developer Mode: after 30 days the profile screen reminds to press EXTEND; "Am apăsat EXTEND" puts it away for another 30 days', ext >= 0 && ext < 60000 && noteAgain === 0, 'reset ' + ext + ' ms ago');
    // ---- old-session late update from the browser is refused ----
    await page.evaluate(function () { /* nothing */ });
    // ---- diagnostics: write probe across two "devices" ----
    await page.evaluate(function () { App.go('diag'); });
    await page.click('#x-create'); await page.waitForFunction(function () { return /Code [A-Z0-9]{5}/.test(document.getElementById('diag-log').textContent); });
    var code = await page.inputValue('#x-code');
    var ans = await core.probe.answer(tvStore, code, 'LG B3 (simulated)');
    await page.click('#x-verify'); await page.waitForFunction(function () { return /record cleaned up|not visible/.test(document.getElementById('diag-log').textContent); });
    var vtxt = await page.textContent('#diag-log');
    step('write probe: create (browser) → answer (second device) → verify + cleanup', ans.ok && /cleaned up/.test(vtxt), code);
    await page.click('#x-report'); await page.waitForFunction(function () { return /Report saved/.test(document.getElementById('diag-log').textContent); });
    var reps = fs.readdirSync(path.join(MEDIA, 'HouseholdPlayer/diagnostics'));
    var rep = fs.readFileSync(path.join(MEDIA, 'HouseholdPlayer/diagnostics', reps[reps.length - 1]), 'utf8');
    step('diagnostic report saved on the share without the password', rep.indexOf(cfg.password) < 0 && /resume samples/.test(rep), reps[reps.length - 1]);
    await page.screenshot({ path: path.join(shots, '07-diagnostics.png') });
    // ---- app language: English from Settings, only on this device, back to Romanian ----
    await page.evaluate(function () { App.go('setup'); });
    await page.click('#l-en'); await page.waitForSelector('.who-title');
    var en = await page.evaluate(function () { return { lang: document.documentElement.lang, title: document.querySelector('.who-title').textContent, btns: document.querySelector('.who-actions').textContent, stick: Data.settings.lang }; });
    await page.evaluate(function () { App.go('setup'); });
    var enSetup = await page.textContent('h1');
    await page.click('#l-ro'); await page.waitForSelector('.who-title');
    var ro = await page.evaluate(function () { return { lang: document.documentElement.lang, title: document.querySelector('.who-title').textContent }; });
    step('language: English picked in Settings restarts the app in English ("Who\'s watching?", Settings), Romanian again after picking Română',
      en.lang === 'en' && en.title === "Who's watching?" && /Settings/.test(en.btns) && enSetup === 'Settings' && ro.lang === 'ro' && ro.title === 'Cine se uită?', JSON.stringify([en, enSetup, ro]));
    // ---- 0.3.30: retries of a subtitle the stick does not answer stop once the episode is closed ----
    await installFaults(page);
    await page.evaluate(function (pid) { document.querySelector('[data-pid="' + pid + '"]').click(); }, A.profileId); await page.waitForSelector('#b-scan');
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, keyPath);
    await page.waitForSelector('[data-ep="' + item + '"]');
    await page.evaluate(function () { window.__hhFail.shareRead = 99; window.__hhFailPath = { shareRead: '\\.srt$' }; });
    await page.click('[data-ep="' + item + '"]');
    await page.waitForFunction(function () { return (window.__hhFailed.shareRead || 0) >= 2; }, null, { timeout: 20000 });
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.waitForSelector('#player.hidden', { state: 'attached' });
    var leak0 = await page.evaluate(function () { return window.__hhFailed.shareRead; });
    await sleep(12000);   // the next retry was due 5 s (then 10 s) after the last miss
    var leak1 = await page.evaluate(function () { return window.__hhFailed.shareRead; });
    await page.evaluate(function () { window.__hhFail = {}; window.__hhFailPath = null; });
    step('subtitles: a subtitle the stick does not answer is no longer asked for after the episode is closed', leak1 === leak0 && leak0 >= 2, 'misses when closed ' + leak0 + ', 12 s later ' + leak1);
  } catch (e) { step('unexpected error', false, e.stack); try { console.log('video state:', JSON.stringify(await page.evaluate(function () { var v = document.getElementById('video'); return { src: v.currentSrc, rs: v.readyState, ns: v.networkState, err: v.error && v.error.code, t: v.currentTime, paused: v.paused, playerHidden: document.getElementById('player').className, log: Data.lsGet('hh.diag.log', []).slice(-5) }; }))); await page.screenshot({ path: path.join(shots, 'zz-failure.png') }); } catch (e2) {} }
  finally {
    await browser.close(); dlna.close(); dev.close();
    fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify(results, null, 1));
    var failed = results.filter(function (r) { return !r.ok; }).length;
    console.log('\n' + (results.length - failed) + '/' + results.length + ' passed');
    process.exit(failed ? 1 : 0);
  }
})();
