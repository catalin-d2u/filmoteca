/* Screenshots of "Episoade noi" and the picture avatars (2026-12-19) without a router or internet: two profiles, a
 * small library, air dates put straight into the TV's storage, pictures from a local folder.
 * Usage: node tools/dev/neweps-demo.js <outDir> [artDir]   (artDir: <name>.jpg posters, e.g. frieren.jpg, spy.jpg, mob.jpg)
 * Exits with 1 on a page error or a failed check. */
'use strict';
var fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var devServer = require('./dev-server');
var out = process.argv[2] || path.join(__dirname, '../../dist/neweps-demo'), artDir = process.argv[3] || null;
fs.mkdirSync(out, { recursive: true });
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var DAY = 86400000, NOW = Date.now();
var FILES = [
  ['Anime/Frieren/Season 2/Frieren.S02E03.mkv', 'f1_fr3'], ['Anime/Frieren/Season 2/Frieren.S02E04.mkv', 'f1_fr4'],
  ['Anime/SPY x FAMILY/SPY x FAMILY - S03E09.mkv', 'f1_spy9'],
  ['Anime/Mob Psycho 100/Mob Psycho 100 - S04E01.mkv', 'f1_mob1'],
  ['Anime/Jujutsu Kaisen/Jujutsu Kaisen - S01E16.mkv', 'f1_jjk16'],
  ['Anime/Dandadan/Dandadan - S01E01.mkv', 'f1_dan1'], ['Anime/Dandadan/Dandadan - S01E02.mkv', 'f1_dan2'],   // tried, left: no news
  ['Filme/The Matrix (1999).mkv', 'f1_mx']
].map(function (f, i) { return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: NOW - i * DAY, durationMs: 1440000, dlna: { url: 'http://127.0.0.1:9/' + f[1] + '.mkv', mime: 'video/x-matroska' }, subs: [] }; });
function eps(season, upTo, lastDaysAgo, step) { var l = []; for (var n = 1; n <= upTo; n++) l.push({ s: season, n: n, at: NOW - (lastDaysAgo + (upTo - n) * step) * DAY + 3600000 * (n % 5), name: 'Episode ' + n }); return l; }
var AIRED = {
  'anime:frieren': { at: NOW, eps: eps(1, 28, 400, 7).concat(eps(2, 6, 1, 7)) },
  'anime:spy-x-family': { at: NOW, eps: eps(1, 25, 900, 7).concat(eps(2, 12, 400, 7), [{ s: 3, n: 1, at: NOW - 70 * DAY }]).concat(eps(3, 10, 0.1, 7).slice(1)) },
  'anime:mob-psycho-100': { at: NOW, eps: eps(3, 12, 400, 7).concat(eps(4, 2, 3, 7)) },
  'anime:jujutsu-kaisen': { at: NOW, eps: eps(1, 24, 700, 7) },
  'anime:dandadan': { at: NOW, eps: eps(1, 12, 300, 7).concat(eps(2, 2, 2, 7)) },
  'list:tmt999': { at: NOW, eps: eps(1, 8, 400, 7).concat(eps(2, 1, 2, 7)) },
  'list:tmt777': { at: NOW, eps: eps(2, 1, 3, 7) }   // Severance, in Ana's list   // The Bear, in Cătălin's list, not on the stick
};
var META = { frieren: 'Frieren', spy: 'SPY x FAMILY', mob: 'Mob Psycho 100', jjk: 'Jujutsu Kaisen' };

(async function main() {
  var dev = devServer(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch(), failed = 0;
  var ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.route('https://demo.art/**', function (route) {
    var f = artDir && path.join(artDir, path.basename(new URL(route.request().url()).pathname));
    if (f && fs.existsSync(f)) route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(f) }); else route.fulfill({ status: 404, body: '' });
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|demo\.art)/, function (route) { route.abort(); });   // nothing else goes out
  var page = await ctx.newPage();
  page.on('pageerror', function (e) { console.log('PAGE ERROR', e.message); failed++; });
  function check(ok, what) { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; }
  await page.goto(url);
  await page.evaluate(function (a) {
    var hlc = new HH.store.Hlc('demo', function () { return a.now - 2 * 86400000; });
    localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' }, extendAt: a.now }));
    localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
    localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'pcat', name: 'Cătălin', avatar: 'cozy-cat', color: '#3e63dd', createdAt: '1' }, { profileId: 'pana', name: 'Ana', avatar: 'cozy-bunny', color: '#d6409f', createdAt: '2' }]));
    function rec(id, w) { return { itemId: id, positionMs: w ? 1440000 : 600000, durationMs: 1440000, watched: !!w, hlc: hlc.tick(), device: 'tv' }; }
    localStorage.setItem('hh.recs.pcat', JSON.stringify({ list: { items: { tmt999: { c: { id: 'tmt999', src: 'tmdb', type: 'tv', tmdbId: 999, name: 'The Bear', year: 2022, kind: 'show' }, at: a.now - 5 * 86400000 },
      tmm5: { c: { id: 'tmm5', src: 'tmdb', type: 'movie', tmdbId: 5, name: 'Dune', year: 2021, kind: 'movie' }, at: a.now - 6 * 86400000 } } } }));
    localStorage.setItem('hh.recs.pana', JSON.stringify({ list: { items: { tmt777: { c: { id: 'tmt777', src: 'tmdb', type: 'tv', tmdbId: 777, name: 'Severance', year: 2022, kind: 'show' }, at: a.now - 3 * 86400000 } } } }));
    localStorage.setItem('hh.progress.pcat', JSON.stringify({ f1_fr4: rec('f1_fr4', true), f1_spy9: rec('f1_spy9', true), f1_jjk16: rec('f1_jjk16'), f1_dan1: rec('f1_dan1', true) }));
    localStorage.setItem('hh.progress.pana', JSON.stringify({ f1_fr3: rec('f1_fr3', true), f1_mob1: rec('f1_mob1', true) }));
    localStorage.setItem('hh.aired', JSON.stringify(a.aired));
    var meta = {};
    Object.keys(a.meta).forEach(function (k) { meta['anime:' + a.meta[k].toLowerCase().replace(/ /g, '-')] = { v: 3, source: 'anilist', name: a.meta[k], poster: 'https://demo.art/' + k + '.jpg', backdrop: k === 'jjk' ? 'https://demo.art/jjk-bd.jpg' : null, isAnime: true, episodes: {}, absoluteOrder: [], genres: ['Action'], fetchedAt: a.now }; });
    localStorage.setItem('hh.meta', JSON.stringify(meta));
    localStorage.setItem('hh.neweps.hist.pcat', JSON.stringify([{ id: 'anime:jujutsu-kaisen|s1e16', key: 'anime:jujutsu-kaisen', title: 'Jujutsu Kaisen', label: 'S01E16', arrivedAt: a.now - 2 * 86400000 }]));
  }, { files: FILES, aired: AIRED, meta: META, now: NOW });
  await page.reload();
  await page.waitForSelector('[data-pid="pcat"]');
  await sleep(4000);   // the launch picture goes first
  var keys = await page.evaluate(function () { return Object.keys(Data.lib().titles); });
  console.log('titles: ' + keys.join(', '));
  var dots = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.newdot'), function (d) { return d.textContent; }); });
  check(dots.join(',') === '4,4', 'numbers on "Cine se uită?": ' + dots.join(','));
  await page.screenshot({ path: path.join(out, '1-cine-se-uita.jpg'), type: 'jpeg', quality: 85 });
  await page.keyboard.press('Enter');
  await page.waitForSelector('.hero');
  await sleep(1800);
  var pop = await page.evaluate(function () { var p = document.getElementById('nb-pop'); return p ? { auto: p.classList.contains('auto'), items: Array.prototype.map.call(p.querySelectorAll('.ni b'), function (b) { return b.textContent; }) } : null; });
  check(pop && pop.auto && pop.items.length === 4 && /The Bear S02E01/.test(pop.items.join('|')), 'the window opened by itself: ' + JSON.stringify(pop));
  await page.screenshot({ path: path.join(out, '2-intri-pe-profil.jpg'), type: 'jpeg', quality: 85 });
  await sleep(9500);
  check(await page.evaluate(function () { return !document.getElementById('nb-pop'); }), 'closed by itself after 10 s');
  check(await page.evaluate(function () { return !document.querySelector('#b-bell .bn') && Nav.current() && Nav.current().id === 'h-play'; }), 'bell number gone, focus back on Play');
  var badges = await page.evaluate(function () { return document.querySelectorAll('.card .newb').length; });
  check(badges >= 2, '"Episod nou" on cards: ' + badges);
  await page.screenshot({ path: path.join(out, '3-acasa-dupa.jpg'), type: 'jpeg', quality: 85 });
  await page.evaluate(function () { document.getElementById('b-bell').click(); });
  await sleep(600);
  var list = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#nb-pop .ni'), function (n) { return (n.classList.contains('read') ? '(read) ' : '') + n.querySelector('b').textContent; }); });
  check(list.length === 5 && /read/.test(list[4]), 'the bell: ' + JSON.stringify(list));
  await page.screenshot({ path: path.join(out, '4-clopotel.jpg'), type: 'jpeg', quality: 85 });
  await page.keyboard.press('Escape'); await sleep(300);
  check(await page.evaluate(function () { return !document.getElementById('nb-pop') && Nav.current().id === 'b-bell'; }), 'Back closes it, focus on the bell');
  // a long list scrolls with the remote (the focused item stays inside the window)
  await page.evaluate(function (now) {
    var h = []; for (var i = 1; i <= 14; i++) h.push({ id: 'anime:jujutsu-kaisen|s1e' + i, key: 'anime:jujutsu-kaisen', title: 'Jujutsu Kaisen', label: 'S01E' + (i < 10 ? '0' : '') + i, arrivedAt: now - i * 3600000 });
    localStorage.setItem('hh.neweps.hist.pcat', JSON.stringify(h)); NewEps.invalidate();
    document.getElementById('b-bell').click();
  }, NOW);
  await sleep(500);
  for (var k = 0; k < 20; k++) { await page.keyboard.press('ArrowDown'); await sleep(120); }
  await sleep(600);
  var vis = await page.evaluate(function () {
    var l = document.querySelector('#nb-pop .nlist').getBoundingClientRect(), c = Nav.current().getBoundingClientRect();
    return { n: document.querySelectorAll('#nb-pop .ni').length, inside: c.top >= l.top - 1 && c.bottom <= l.bottom + 1, last: Nav.current() === document.querySelector('#nb-pop .ni:last-child') };
  });
  check(vis.n >= 15 && vis.inside && vis.last, 'a long bell list scrolls to the focused item: ' + JSON.stringify(vis));
  await page.screenshot({ path: path.join(out, '4b-clopotel-lung.jpg'), type: 'jpeg', quality: 85 });
  await page.keyboard.press('Escape'); await sleep(300);
  await page.evaluate(function () { App.go('mylist'); });
  await sleep(1500);
  var row = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.card.nep .cap2'), function (c) { return c.textContent; }); });
  check(row.length === 6, 'Lista mea row: ' + JSON.stringify(row));
  check(await page.evaluate(function () {
    var c = document.querySelector('.card.nep[data-rec="tmt999"]'), card = document.querySelector('.card.rec[data-rec="tmt999"]');
    return !!c && /Lista mea/.test(c.textContent) && !!card && !!card.querySelector('.newb') && !document.querySelector('.card.rec[data-rec="tmm5"] .newb');
  }), 'The Bear (in the list, not on the stick): in the row (opens its list page) and "Episod nou" on its list card; the film has none');
  check(await page.evaluate(function () { return !/Dandadan/.test(document.querySelector('.card.nep') ? Array.prototype.map.call(document.querySelectorAll('.card.nep'), function (c) { return c.textContent; }).join('|') : '') && !NewEps.all().some(function (x) { return /Dandadan/.test(x.title); }); }),
    'Dandadan (one episode tried, season 2 out now) gives no news');
  await page.screenshot({ path: path.join(out, '5-lista-mea.jpg'), type: 'jpeg', quality: 85 });
  await page.evaluate(function () { document.querySelector('.card.nep[data-rec="tmt777"]').click(); });
  await sleep(900);
  check(await page.evaluate(function () { return !document.querySelector('.mylist') && /Severance/.test(document.getElementById('screen').textContent); }),
    'OK on Ana\'s list series (Severance) from Cătălin\'s row opens its page');
  await page.keyboard.press('Escape'); await sleep(800);
  await page.evaluate(function () { App.go('newProfile'); });
  await sleep(800);
  await page.screenshot({ path: path.join(out, '6-profil-nou.jpg'), type: 'jpeg', quality: 85 });
  check(await page.evaluate(function () { return document.getElementById('np-colors').classList.contains('off'); }), 'colours hidden for a picture');
  await page.evaluate(function () { Nav.focus(document.querySelector('.addp-av:last-child')); });
  await page.keyboard.press('ArrowDown'); await sleep(200);
  check(await page.evaluate(function () { return !Nav.current().hasAttribute('data-col'); }), 'the hidden colours are not reached with the remote');
  await page.evaluate(function () { document.querySelector('[data-av="smile"]').click(); });
  await sleep(300);
  check(await page.evaluate(function () { return !document.getElementById('np-colors').classList.contains('off'); }), 'colours back for a drawn face');
  await page.evaluate(function () { Nav.focus(document.querySelector('.addp-av:last-child')); });
  await page.keyboard.press('ArrowDown'); await sleep(200);
  check(await page.evaluate(function () { return Nav.current().hasAttribute('data-col'); }), 'for a drawn face Down reaches the colours');
  await page.screenshot({ path: path.join(out, '7-profil-nou-desenat.jpg'), type: 'jpeg', quality: 85 });
  await browser.close(); dev.close();
  console.log(failed ? failed + ' problem(s)' : 'all good'); console.log('screenshots in ' + out);
  process.exitCode = failed ? 1 : 0;
})().catch(function (e) { console.error(e); process.exit(1); });
