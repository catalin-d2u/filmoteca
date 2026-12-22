/* Design screenshots of the TV app (branch claude/project-thread-tsk1he, not for release): every important screen at
 * 1920x1080 with live artwork, made-up names, and a real (still) video in the player.
 * node tools/dev/design-shots.js <outDir>   HH_PRINT=1 prints the JPEGs as base64. Needs ffmpeg. */
'use strict';
var fs = require('fs'), path = require('path'), http = require('http'), cp = require('child_process');
var { chromium } = require('playwright');
var data = require('./design-data');
var out = process.argv[2] || '/tmp/design-shots'; fs.mkdirSync(out, { recursive: true });
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
var DUR = 2700000, clip = path.join(out, 'clip.webm'), PORT = 8798;
http.createServer(function (q, r) {   // the "router": the clip, with ranges
  if (!fs.existsSync(clip)) { r.statusCode = 404; return r.end(); }
  var size = fs.statSync(clip).size, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : size - 1;
  r.writeHead(m ? 206 : 200, { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, 'Content-Range': 'bytes ' + a + '-' + b + '/' + size, 'Access-Control-Allow-Origin': '*' });
  fs.createReadStream(clip, { start: a, end: b }).pipe(r);
}).listen(PORT, '127.0.0.1');

var LIST = [];
function add(dir, name, s, from, to, id) { for (var e = from; e <= to; e++) LIST.push([dir + '/' + name + '/' + name.replace(/ /g, '.') + '.S0' + s + 'E' + (e < 10 ? '0' : '') + e + '.mkv', 'f1_' + id + e]); }
add('Seriale', 'Breaking Bad', 1, 1, 7, 'bb'); add('Seriale', 'Stranger Things', 1, 1, 8, 'st'); add('Seriale', 'Dark', 1, 1, 4, 'dk'); add('Seriale', 'The Bear', 1, 1, 4, 'tb');
add('Seriale', 'Severance', 1, 1, 3, 'sv'); add('Seriale', 'Peaky Blinders', 1, 1, 3, 'pb'); add('Seriale', 'Desperate Housewives', 1, 1, 3, 'dh'); add('Seriale', 'The Wire', 1, 1, 2, 'tw');
add('Anime', 'Frieren', 1, 1, 6, 'fr'); add('Anime', 'Jujutsu Kaisen', 1, 1, 4, 'jk'); add('Anime', 'Mob Psycho 100', 1, 1, 3, 'mp'); add('Anime', 'Bleach', 1, 1, 3, 'bl'); add('Anime', 'Fairy Tail', 1, 1, 3, 'ft');
['Inception (2010)', 'The Matrix (1999)', 'Interstellar (2014)', 'Arrival (2016)', 'Blade Runner 2049 (2017)', 'The Prestige (2006)', 'Shutter Island (2010)'].forEach(function (f, i) { LIST.push(['Filme/' + f + '.mkv', 'f1_mv' + i]); });
var FILES = LIST.map(function (f, i) {
  return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: Date.now() - i * 36e5, durationMs: DUR, dlna: { url: 'http://127.0.0.1:' + PORT + '/' + f[1] + '.webm', mime: 'video/webm' },
    subs: ['ro', 'en'].map(function (l) { return { label: l === 'ro' ? 'Română' : 'English', lang: l, format: 'srt', kind: 'text', flags: [], path: f[0].replace(/mkv$/, l + '.srt') }; }) };
});

(async function main() {
  data.tmdb.listen(0, '127.0.0.1'); data.ani.listen(0, '127.0.0.1'); await listen(data.tmdb); await listen(data.ani);
  process.env.HH_TMDB_URL = 'http://127.0.0.1:' + data.tmdb.address().port; process.env.HH_ANILIST_URL = 'http://127.0.0.1:' + data.ani.address().port;
  var dev = require('./dev-server')(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/', browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId: 'Europe/Bucharest' })).newPage(), shots = [], bad = 0;
  page.on('pageerror', function (e) { console.log('PAGE ERROR', e.message); });
  await page.route(/image\.tmdb\.org|anilistcdn\/media\/anime\/(cover\/large\/bx|banner\/)\d+\.jpg/, async function (route) { var p = await data.picture(route.request().url()); route.fulfill({ status: 200, contentType: p.type, body: p.body }); });
  async function shot(name) { var f = path.join(out, name + '.jpg'); await page.screenshot({ path: f, type: 'jpeg', quality: 82 }); shots.push([name, f]); console.log('shot ' + name); }
  async function part(name, fn) { if (process.env.HH_PARTS && process.env.HH_PARTS.split(',').indexOf(name) < 0) return; try { await fn(); } catch (e) { bad++; console.log('PART FAILED ' + name + ': ' + e.message.split('\n')[0]); } }
  async function key(k, n, ms) { for (var i = 0; i < (n || 1); i++) { await page.keyboard.press(k); await sleep(ms || 260); } }
  function ev(fn, a) { return page.evaluate(fn, a); }
  var quiet = function () { var t = document.getElementById('toast'); if (t) t.classList.add('hidden'); };

  await page.goto(url);
  await ev(function (a) {
    var hlc = new HH.store.Hlc('demo'), now = Date.now(), p = {};
    localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' }, extendAt: now }));
    localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
    localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demoalex', name: 'Alex', avatar: 'cozy-cat', color: '#3e63dd', createdAt: '1' }, { profileId: 'demomaria', name: 'Maria', avatar: 'cozy-bunny', color: '#d6409f', createdAt: '2' },
      { profileId: 'demodan', name: 'Dan', avatar: 'cozy-fox', color: '#46a758', createdAt: '3' }]));
    function rec(id, w, at) { p[id] = { itemId: id, positionMs: w ? a.dur : at * 60000, durationMs: a.dur, watched: w, hlc: hlc.tick(), device: 'tv' }; }
    ['f1_mv0', 'f1_dk1', 'f1_dk2', 'f1_fr1', 'f1_fr2', 'f1_fr3', 'f1_bb1', 'f1_bb2'].forEach(function (x) { rec(x, true); });
    rec('f1_mv2', false, 30); rec('f1_dk3', false, 12); rec('f1_fr4', false, 20); rec('f1_st2', false, 33); rec('f1_bb3', false, 14);
    localStorage.setItem('hh.progress.demoalex', JSON.stringify(p));
    localStorage.setItem('hh.tmdbKey', JSON.stringify(a.key));
  }, { files: FILES, key: data.KEY, dur: DUR });

  // the launch animation, frame by frame (its clock is moved by hand)
  await part('launch', async function () {
    await page.reload(); await page.waitForSelector('[data-pid="demoalex"]');
    var times = [0, 1000, 1350, 1550, 1650, 1749];
    await ev(function () { document.documentElement.classList.add('intro-go'); });
    for (var i = 0; i < times.length; i++) {
      await ev(function (t) { document.getAnimations().forEach(function (x) { if (/^hh-intro/.test(x.animationName || '') && x.animationName !== 'hh-intro-safe') { x.pause(); x.currentTime = t; } }); }, times[i]);
      await sleep(250); await shot('00-pornire-' + i);
    }
  });
  await page.reload(); await page.waitForSelector('[data-pid="demoalex"]'); await sleep(4000);
  // numbers on the profiles: air dates put straight into the storage
  await part('picker', async function () { await shot('01-cine-se-uita'); });
  await page.keyboard.press('Enter'); await page.waitForSelector('.hero'); await sleep(2000);
  for (var i = 0; i < +(process.env.HH_LOOKUPS || 240) && await ev(function () { return Meta.busy() || Meta.ratingsBusy(); }); i++) await sleep(1000);
  await sleep(3000);
  console.log(await ev(function () { var l = Data.lib(); return Object.keys(l.titles).map(function (k) { var m = Meta.get(k); return k + ' ' + (m ? m.source + ' p' + !!m.poster + ' b' + !!m.backdrop + ' ' + (Meta.rating(k) || '-') : 'none'); }).join('\n'); }));
  await ev(quiet); await shot('02-acasa');
  await part('rows', async function () { await key('ArrowDown', 1); await key('ArrowRight', 1); await sleep(1500); await shot('03-acasa-continua-vizionarea'); await key('ArrowDown', 2); await key('ArrowRight', 2); await sleep(1500); await shot('04-acasa-randuri'); });
  await part('bell', async function () {
    await ev(function () { App.go('home'); });
    await sleep(1200);
    await ev(function () { var now = Date.now(), h = []; [['breaking-bad', 'Breaking Bad', 'S01E07', 2], ['frieren', 'Frieren', 'S01E06', 20], ['stranger-things', 'Stranger Things', 'S01E08', 50]].forEach(function (x) { h.push({ id: x[0] + '|' + x[2], key: x[0], title: x[1], label: x[2], arrivedAt: now - x[3] * 36e5 }); });
      localStorage.setItem('hh.neweps.hist.demoalex', JSON.stringify(h)); NewEps.invalidate(); document.getElementById('b-bell').click(); });
    await sleep(900); await shot('05-clopotel'); await key('Escape', 1, 500);
  });
  await part('detail', async function () {
    await ev(function () { App.go('detail', { key: Data.lib().byItem.f1_bb3.titleKey }); }); await sleep(3000); await shot('06-pagina-serialului');
    await key('ArrowDown', 3); await sleep(1500); await shot('07-episoade');
  });
  await part('d2', async function () { await ev(function () { App.go('discover'); }); await sleep(12000); await shot('10-descopera'); });
  await part('foryou', async function () { await ev(function () { App.go('foryou'); }); await page.waitForSelector('.card.rec', { timeout: 60000 }); await sleep(9000); await shot('08-pentru-tine'); await key('ArrowDown', 2); await key('ArrowRight', 2); await sleep(2500); await shot('09-pentru-tine-rand'); });
  await part('discover', async function () { await ev(function () { App.go('discover'); }); await page.waitForSelector('.disc .card.rec', { timeout: 60000 }); await sleep(9000); await shot('10-descopera');
    await key('ArrowDown', 4); await key('ArrowRight', 2); await sleep(2500); await shot('11-descopera-grila'); });
  await part('search', async function () { await ev(function () { App.go('search'); }); await sleep(1500); await ev(function () { ['S', 'T'].forEach(function (c) { var k = Array.prototype.filter.call(document.querySelectorAll('[data-f]'), function (e) { return e.textContent.trim() === c; })[0]; if (k) k.click(); }); }); await sleep(7000); await shot('12-cautare'); });
  await part('new profile', async function () { await ev(function () { App.go('newProfile'); }); await sleep(1200); await shot('13-profil-nou'); });

  // ---- the player, on a real clip made from an episode's still ----
  var art = await ev(function () { var e = Data.lib().byItem.f1_bb3, ep = Meta.episode(e), m = Meta.get(e.titleKey); return (ep && ep.still) || (m && (m.backdrop || m.poster)); });
  var pic = path.join(out, 'still.img');
  var got = art && await fetch(art).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).catch(function () { return null; });
  if (got) fs.writeFileSync(pic, Buffer.from(got)); else cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=1920x1080:c0=0x35506b:c1=0x0b1220', '-frames:v', '1', '-f', 'image2', '-c:v', 'png', pic]);
  console.log('clip from ' + art);
  cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '1', '-i', pic, '-t', '2700', '-vf', 'scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '600k', '-g', '60', '-pix_fmt', 'yuv420p', clip], { stdio: 'inherit' });
  var fix = function () {
    var t = document.getElementById('toast'), s = document.getElementById('osd-sync'); if (t) t.classList.add('hidden'); s.textContent = '✓ ' + T.saved; s.className = 'sync ok';
    document.getElementById('subs-overlay').innerHTML = '<span class="cue">Nu mai avem mult timp.</span><span class="cue">Trebuie să plecăm acum.</span>';
  };
  async function openAt() {
    await ev(function () { var e = Data.lib().byItem.f1_bb3; Player.open(e, { profileId: 'demoalex', name: 'Alex' }, { mode: 'resume', title: App.titleFor(e) }); });
    await page.waitForFunction(function () { var v = document.getElementById('video'); return v.readyState >= 2 && v.currentTime > 60; }, null, { timeout: 60000 }); await sleep(1500);
  }
  await part('player', async function () {
    await ev(function () { window.__hhPauseAmbientMs = 9000; });
    await openAt(); await key('ArrowUp'); await ev(fix); await sleep(500); await ev(fix); await shot('20-player-controale');
    await ev(function () { Nav.focus(document.getElementById('osd-seek')); }); await key('ArrowRight', 5, 120); await ev(fix); await sleep(250); await shot('21-player-derulare'); await sleep(2500);
  });
  await part('tracks', async function () { await key('ArrowUp'); await ev(function () { document.querySelector('[data-act="tracks"]').click(); }); await sleep(800); await ev(fix); await shot('22-player-audio-subtitrari'); await key('Escape', 1, 500); });
  await part('episodes', async function () { await ev(function () { document.querySelector('[data-act="episodes"]').click(); }); await sleep(800); await ev(fix); await shot('23-player-episoade'); await key('Escape', 1, 400); });
  await part('skip', async function () { await sleep(7000); await ev(function () { document.getElementById('video').pause(); }); await sleep(600); await ev(function () { document.getElementById('osd').classList.add('hidden'); document.getElementById('player').classList.remove('osd-on'); Player.preview.skip('intro'); }); await sleep(700); await ev(fix); await shot('24-player-sari-peste-intro'); await ev(function () { Player.preview.hide(); }); });
  await part('upnext', async function () { await ev(function () { Player.preview.upNext(Data.lib().byItem.f1_bb4); var f = document.querySelector('#upnext .fill'); if (f) { f.style.transition = 'none'; f.style.transform = 'scaleX(.4)'; } var l = document.getElementById('upnext-left'); if (l) l.textContent = '6'; }); await sleep(1500); await ev(fix); await shot('25-player-episodul-urmator'); await ev(function () { Player.preview.hide(); }); });
  await part('pause', async function () { await ev(function () { document.getElementById('subs-overlay').innerHTML = ''; window.__hhPauseAmbientMs = 9000; document.getElementById('video').pause(); }); await sleep(500); await ev(function () { Player.preview.pause(); }); await sleep(4500); await ev(quiet); await shot('26-pauza'); await sleep(24000); await shot('27-pauza-dupa-5-minute'); });
  await part('still', async function () { await key('ArrowUp'); await sleep(6000); await ev(function () { document.getElementById('video').pause(); }); await sleep(600); await ev(function () { Player.preview.still(3); Player.preview.upNext(Data.lib().byItem.f1_bb4); }); await sleep(1500); await ev(function () { document.getElementById('subs-overlay').innerHTML = ''; }); await ev(quiet); await shot('28-inca-te-uiti'); });

  // ---- the menus' screensaver ----
  await part('saver', async function () {
    await page.addInitScript(function () { window.__hhSaverIdleMs = 4000; window.__hhSaverCheckMs = 500; window.__hhSaverSlideMs = 6000; });
    await page.reload(); await page.waitForSelector('[data-pid="demoalex"]'); await sleep(2500); await page.keyboard.press('Enter'); await page.waitForSelector('.hero');
    await page.waitForSelector('.msaver.on', { timeout: 30000 }); await sleep(3500); await shot('30-screensaver-1'); await sleep(12000); await shot('31-screensaver-2');
  });
  await browser.close(); dev.close();
  if (process.env.HH_PRINT) shots.forEach(function (s) { console.log('=====BEGIN ' + s[0]); console.log(fs.readFileSync(s[1]).toString('base64').replace(/.{1,76}/g, '$&\n').trim()); console.log('=====END'); });
  console.log(shots.length + ' shots, ' + bad + ' failed parts'); process.exit(0);
})().catch(function (e) { console.error(e); process.exit(1); });
