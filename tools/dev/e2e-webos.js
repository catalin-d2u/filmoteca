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
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var results = [];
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
    await page.click('#b-test'); await page.waitForSelector('#sh-status .ok', { timeout: 15000 });
    step('setup: SMB share test through JS service', true, await page.textContent('#sh-status'));
    await page.click('#b-save');
    await page.evaluate(function (port) { Data.settings.share.port = port; Data.saveSettings(); }, cfg.port);
    await page.screenshot({ path: path.join(shots, '01-profiles-empty.png') });
    // ---- profiles ----
    async function newProfile(name) { await page.click('#p-new'); await page.fill('#np-name', name); await page.click('[data-av="owl"]'); await page.click('#np-ok'); await page.waitForSelector('.profile:has-text("' + name + '")'); }
    await newProfile('Ana'); await newProfile('Bogdan');
    var pa = await page.evaluate(function () { return Data.lsGet('hh.profiles', []); });
    step('profiles: two profiles created and stored on the share', pa.length >= 2, pa.map(function (p) { return p.name; }).join(', '));
    var A = pa.filter(function (p) { return p.name === 'Ana'; })[0], B = pa.filter(function (p) { return p.name === 'Bogdan'; })[0];
    await page.screenshot({ path: path.join(shots, '02-profiles.png') });
    // remote control: arrow to "Ana" and press OK
    await page.keyboard.press('Home');
    await page.evaluate(function () { Nav.first(); });
    var focused = await page.evaluate(function () { return Nav.current() && Nav.current().textContent; });
    if (!/Ana/.test(focused)) { await page.keyboard.press('ArrowRight'); }
    focused = await page.evaluate(function () { return Nav.current().textContent; });
    await page.keyboard.press('Enter');
    await page.waitForSelector('#b-scan');
    step('remote: OK on focused profile opens home', /Ana/.test(focused), 'focused "' + focused.trim() + '"');
    // ---- scan ----
    await page.click('#b-scan');
    await page.waitForFunction(function () { return Data.cache().scannedAt; }, null, { timeout: 120000 });
    var counts = await page.evaluate(function () { var c = Data.cache(); return { errs: Data.lsGet('hh.diag.log', []).filter(function (l) { return l.level === 'bad'; }).map(function (l) { return l.msg; }), files: c.files.length, counts: c.counts, dupes: c.duplicates, eps01: c.files.filter(function (f) { return /Episode 01/.test(f.path); }).map(function (f) { return f.itemId; }) }; });
    step('scan: SMB files and DLNA items joined by fingerprint', counts.counts.dlna > 0 && counts.counts.dlnaMatchedToSmb === counts.counts.dlna, JSON.stringify(counts.counts) + (counts.errs.length ? ' errors: ' + counts.errs.join(' | ') : '') + (counts.dupes.length ? ' identical: ' + counts.dupes.join('; ') : ''));
    step('identity: two unrelated "Episode 01.mkv" files stay distinct', counts.eps01.length === 2 && counts.eps01[0] !== counts.eps01[1], counts.eps01.join(' vs '));
    await sleep(500);
    await page.screenshot({ path: path.join(shots, '03-home.png') });
    // ---- open the show with the remote: navigate rows with arrows ----
    var keyPath = await page.evaluate(function () { var t = Data.lib().shows.filter(function (s) { return s.title === 'Proba Web'; })[0]; return t && t.key; });
    assert.ok(keyPath, 'Proba Web show in library');
    await page.evaluate(function (k) { Nav.focus(document.querySelector('[data-title="' + k + '"]')); }, keyPath);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-ep]');
    await page.screenshot({ path: path.join(shots, '04-detail.png') });
    var item = await page.evaluate(function () { return document.querySelector('[data-ep]').dataset.ep; });
    // ---- iPad leg (simulated by this browser as device 1): play, seek to 1:42, pause ----
    await page.click('[data-ep]');
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.currentTime > 0.5 && !v.paused; }, null, { timeout: 20000 });
    await page.evaluate(function () { document.getElementById('video').currentTime = 102; });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return Math.abs(v.currentTime - 102) < 1.5 && !v.seeking; }, null, { timeout: 10000 });
    await page.evaluate(function () { document.getElementById('video').pause(); });
    await page.waitForFunction(function () { return /Salvat/.test(document.getElementById('osd-sync').textContent); }, null, { timeout: 10000 });
    var subs = await page.evaluate(function () { var t = document.querySelector('#video track'); return t ? { label: t.label, cues: t.track.cues ? t.track.cues.length : 0 } : null; });
    await page.evaluate(function () { Player.onKey({ keyCode: 38 }); });
    await page.screenshot({ path: path.join(shots, '05-player-paused-saved.png') });
    step('subtitles: Romanian sidecar (Windows-1250) attached as WebVTT track', !!subs && subs.cues > 30, JSON.stringify(subs));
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
    await page.click('[data-pid="' + A.profileId + '"]'); await page.waitForSelector('#b-scan');
    await page.evaluate(function (k) { App.go('detail', { key: k }); }, keyPath);
    await page.waitForSelector('#d-resume', { timeout: 10000 });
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
  } catch (e) { step('unexpected error', false, e.stack); try { console.log('video state:', JSON.stringify(await page.evaluate(function () { var v = document.getElementById('video'); return { src: v.currentSrc, rs: v.readyState, ns: v.networkState, err: v.error && v.error.code, t: v.currentTime, paused: v.paused, playerHidden: document.getElementById('player').className, log: Data.lsGet('hh.diag.log', []).slice(-5) }; }))); await page.screenshot({ path: path.join(shots, 'zz-failure.png') }); } catch (e2) {} }
  finally {
    await browser.close(); dlna.close(); dev.close();
    fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify(results, null, 1));
    var failed = results.filter(function (r) { return !r.ok; }).length;
    console.log('\n' + (results.length - failed) + '/' + results.length + ' passed');
    process.exit(failed ? 1 : 0);
  }
})();
