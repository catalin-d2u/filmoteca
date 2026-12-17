/* Screenshots of the TV app with a demo library (no router, no stick): home, a row further down, a series page,
 * the player controls and the audio/subtitle panel, at the TV's 1920×1080.
 * Artwork: looked up live through the TV service code when the machine has internet (CI), or taken from a
 * fixture file (HH_DEMO_META=path to {titleKey: meta}). Usage: node tools/dev/tv-demo.js [outDir]
 * HH_PRINT=1 also prints each JPEG as base64 between =====BEGIN/END markers (for CI logs). */
'use strict';
var fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var devServer = require('./dev-server');
var out = process.argv[2] || path.join(__dirname, '../../dist/tv-demo');
fs.mkdirSync(out, { recursive: true });
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

var FILES = [
  ['Seriale/Bleach/Bleach - S17E40.mkv', 'f1_demo0'], ['Seriale/Bleach/Bleach - S17E41.mkv', 'f1_demo1'], ['Seriale/Bleach/Bleach - S01E01.mkv', 'f1_demo2'],
  ['Seriale/Desperate Housewives/Desperate.Housewives.S01E01.mkv', 'f1_demo3'], ['Seriale/Desperate Housewives/Desperate.Housewives.S01E02.mkv', 'f1_demo4'],
  ['Seriale/Breaking Bad/Breaking.Bad.S01E01.mkv', 'f1_demo5'], ['Anime/[Shinobi] Fairy Tail [720p]/[Shinobi] Fairy Tail - 001 [720p].mkv', 'f1_demo6'],
  ['Filme/Inception (2010)/Inception.2010.1080p.mkv', 'f1_demo7'], ['Filme/The Matrix (1999).mkv', 'f1_demo8'], ['Filme/Monster (2004).mkv', 'f1_demo9']
].map(function (f, i) {
  return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: Date.UTC(2026, 10, 20 - i), durationMs: 1440000,
    dlna: { url: 'http://127.0.0.1:9/' + f[1] + '.mkv', mime: 'video/x-matroska' },
    subs: [{ label: 'Română', lang: 'ro', format: 'srt', kind: 'text', flags: [], path: f[0].replace(/\.mkv$/, '.ro.srt') }, { label: 'English', lang: 'en', format: 'srt', kind: 'text', flags: [], path: f[0].replace(/\.mkv$/, '.en.srt') }] };
});

(async function main() {
  var dev = devServer(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch();
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  page.on('pageerror', function (e) { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
  var fixture = process.env.HH_DEMO_META ? JSON.parse(fs.readFileSync(process.env.HH_DEMO_META, 'utf8')) : null;
  var ratings = process.env.HH_DEMO_RATINGS ? JSON.parse(fs.readFileSync(process.env.HH_DEMO_RATINGS, 'utf8')) : null;   // {fetchedAt, values}
  await page.goto(url);
  await page.evaluate(function (a) {
    var hlc = new HH.store.Hlc('demo');
    localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' } }));
    localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
    localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demo', name: 'Cătălin', avatar: 'star', color: '#d0453a' }]));
    var p = {}; p.f1_demo0 = { itemId: 'f1_demo0', positionMs: 540000, durationMs: 1440000, watched: false, hlc: hlc.tick(), device: 'iPhone' };
    localStorage.setItem('hh.progress.demo', JSON.stringify(p));
    if (a.fixture) localStorage.setItem('hh.meta', JSON.stringify(a.fixture));
    if (a.ratings) localStorage.setItem('hh.ratings', JSON.stringify(a.ratings));
  }, { files: FILES, fixture: fixture, ratings: ratings });
  await page.reload();
  await page.waitForSelector('[data-pid="demo"]');
  await page.click('[data-pid="demo"]');
  await page.waitForSelector('.hero');
  // live lookups (CI): wait until the service has looked the titles up
  await sleep(1500);
  for (var i = 0; i < 150 && await page.evaluate(function () { return Meta.busy() || Meta.ratingsBusy(); }); i++) await sleep(1000);
  await sleep(2500);   // pictures fade in
  var found = await page.evaluate(function () { var l = Data.lib(); return Object.keys(l.titles).map(function (k) { var m = Meta.get(k); return k + ' → ' + (m ? m.source + ' poster=' + !!m.poster + ' backdrop=' + !!m.backdrop + ' years=' + Meta.years(l.titles[k]) + ' imdb=' + (m.imdbId || '-') + ' rating=' + (Meta.rating(k) || '-') : 'none'); }); });
  console.log(found.join('\n'));
  var shots = [];
  async function shot(name) { var f = path.join(out, name + '.jpg'); await page.screenshot({ path: f, type: 'jpeg', quality: 62 }); shots.push([name, f]); }
  await shot('tv-home');
  for (var k = 0; k < 3; k++) { await page.keyboard.press('ArrowDown'); await sleep(250); }
  await sleep(1200); await shot('tv-home-rows');
  if (fixture || process.env.HH_DEMO_SAVE_META) { /* nothing */ }
  if (process.env.HH_DEMO_SAVE_META) fs.writeFileSync(process.env.HH_DEMO_SAVE_META, JSON.stringify(await page.evaluate(function () { return JSON.parse(localStorage.getItem('hh.meta') || '{}'); })));
  var key = await page.evaluate(function () { var l = Data.lib(); return Object.keys(l.titles).filter(function (k) { return /bleach/.test(k); })[0]; });
  await page.evaluate(function (k) { App.go('detail', { key: k }); }, key);
  await sleep(2500); await shot('tv-detail');
  for (k = 0; k < 2; k++) { await page.keyboard.press('ArrowDown'); await sleep(250); }
  await sleep(1200); await shot('tv-detail-episodes');
  await page.evaluate(function () { var e = Data.lib().byItem.f1_demo0; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  await sleep(1500);
  await page.evaluate(function () { document.getElementById('toast').classList.add('hidden'); Player.onKey({ keyCode: 38 }); });
  await sleep(400); await shot('tv-player');
  await page.evaluate(function () { document.querySelector('[data-act="tracks"]').click(); });
  await sleep(600); await shot('tv-player-tracks');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await sleep(300);
  await page.evaluate(function () { Player.preview.skip(); });
  await sleep(400); await shot('tv-skip-intro');
  await page.evaluate(function () { Player.preview.hide(); Player.preview.upNext(Data.lib().byItem.f1_demo1); });
  await sleep(2500); await shot('tv-up-next');
  // the pause screen over a real picture: the video can't play here, so the episode's still (or the backdrop) stands in for the frame
  await page.evaluate(function () { Player.preview.hide(); var e = Data.lib().byItem.f1_demo5; Player.open(e, { profileId: 'demo', name: 'Cătălin' }, { mode: 'resume', title: App.titleFor(e) }); });
  await sleep(1500);
  await page.evaluate(function () { var e = Data.lib().byItem.f1_demo5, ep = Meta.episode(e), m = Meta.get(e.titleKey), u = (ep && ep.still) || (m && m.backdrop);
    document.getElementById('toast').classList.add('hidden');
    if (u) { var i = document.createElement('img'); i.src = u; i.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:1'; document.getElementById('video').after(i); }
    Player.preview.pause(); });
  await sleep(2500); await shot('tv-pause-screen');
  // HH_DEMO_ART: also print a few raw pictures (backdrops, episode stills) for design mockups made offline
  if (process.env.HH_DEMO_ART) {
    var arts = await page.evaluate(function () { var l = Data.lib(), out = [];
      ['f1_demo5', 'f1_demo0', 'f1_demo3'].forEach(function (id) { var e = l.byItem[id], m = Meta.get(e.titleKey), ep = Meta.episode(e);
        if (m && m.backdrop) out.push(m.backdrop); if (ep && ep.still) out.push(ep.still);
        Object.keys((m && m.episodes) || {}).slice(1, 4).forEach(function (k) { if (m.episodes[k].still) out.push(m.episodes[k].still); }); });
      return out; });
    for (var a = 0; a < arts.length; a++) {
      try { var r = await fetch(arts[a]); var f = path.join(out, 'art-' + a + '.jpg'); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); shots.push(['art-' + a, f]); console.log('art-' + a + ' ' + arts[a]); } catch (err) { console.log('art failed', arts[a], err.message); }
    }
  }
  await browser.close(); dev.close();
  if (process.env.HH_PRINT) shots.forEach(function (s) { console.log('=====BEGIN ' + s[0]); console.log(fs.readFileSync(s[1]).toString('base64').replace(/.{1,76}/g, '$&\n').trim()); console.log('=====END'); });
  console.log('screenshots in ' + out);
})().catch(function (e) { console.error(e); process.exit(1); });
