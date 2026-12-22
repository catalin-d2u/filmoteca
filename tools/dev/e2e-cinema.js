/* "Cinema Craiova" in "Descoperă" on the TV app (2026-12-22), against fake Inspire, Cineplexx, TMDB and IMDb answers (no
 * internet, no stick), with the clock at 2026-12-22 19:05 in Romania:
 *   - nothing is asked before the category is opened; it stands first after "Gen"; the films show before the names from TMDB;
 *   - now and soon, the filter by cinema, the genre, the dots, the IMDb ratings, the next showings;
 *   - a film's showtimes by day (the day in focus), past hours dimmed, trailer, list, the page with the cast, Back;
 *   - kept answers; one network down; both down; no TMDB key; English.
 * Usage: node tools/dev/e2e-cinema.js [outDir] */
'use strict';
var fs = require('fs'), path = require('path');
var out = process.argv[2] || path.join(__dirname, '../../dist/e2e-cinema'), fake = require('./fake-cinema')(0);
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
var failed = 0, step = 0;
function check(ok, what) { step++; console.log((ok ? 'ok ' : 'FAIL ') + step + ' - ' + what); if (!ok) { failed++; process.exitCode = 1; } }
var FILES = [['Filme/The Matrix (1999).mkv', 'f_mx'], ['Filme/Hexed (2026).mkv', 'f_hx']].map(function (f, i) {
  return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: Date.UTC(2026, 10, 20 - i), durationMs: 6e6, dlna: { url: 'http://127.0.0.1:9/' + f[1] + '.mkv', mime: 'video/x-matroska' }, subs: [] };
});

(async function main() {
  var { chromium } = require('playwright');
  fs.mkdirSync(out, { recursive: true });
  fake.server.listen(0, '127.0.0.1'); await listen(fake.server);
  var base = 'http://127.0.0.1:' + fake.server.address().port;
  process.env.HH_TMDB_URL = base; process.env.HH_INSPIRE_URL = base + '/inspire'; process.env.HH_CINEPLEXX_URL = base + '/cineplexx'; process.env.HH_RATINGS_URL = base + '/ratings';
  var dev = require('./dev-server')(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/', browser = await chromium.launch();
  // the TV's own time zone is another one on purpose: the programme is in Romania's
  var ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId: 'America/New_York' });
  await ctx.clock.install({ time: new Date('2026-12-22T17:05:00Z') });
  var page = await ctx.newPage(), errors = [];
  page.on('pageerror', function (e) { errors.push(e.message); console.log('PAGE ERROR', e.message); });
  if (process.env.HH_DEBUG) page.on('console', function (m) { console.log('console:', m.text()); });
  await page.route(/^https:\/\//, function (route) {
    var r = route.request(); if (r.resourceType() !== 'image') return route.abort();
    var name = decodeURIComponent(r.url().split('/').pop()), h = name.split('').reduce(function (a, c) { return (a * 31 + c.charCodeAt(0)) % 360; }, 7);
    var wide = /^b-|1280/.test(r.url().split('/').slice(-2).join('/')) || /\/w1280\//.test(r.url());
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + (wide ? 1280 : 342) + '" height="' + (wide ? 720 : 513) + '"><rect width="100%" height="100%" fill="hsl(' + h + ',45%,32%)"/><text x="12" y="60" font-size="26" fill="#fff">' + name.slice(0, 22).replace(/[<&]/g, '') + '</text></svg>' });
  });
  var n = 0;
  async function shot(name) { await page.screenshot({ path: path.join(out, (++n < 10 ? '0' : '') + n + '-' + name + '.jpg'), type: 'jpeg', quality: 80 }); }
  async function key(k, times, wait) { for (var i = 0; i < (times || 1); i++) { await page.keyboard.press(k); await sleep(wait || 200); } }
  /** OK on a button (not the mouse: a page that scrolls under the pointer moves the focus). */
  async function press(q) { await page.evaluate(function (x) { var e = document.querySelector(x); Nav.focus(e); e.click(); }, q); }
  function s() {
    return page.evaluate(function () {
      function txt(q) { return Array.prototype.map.call(document.querySelectorAll(q), function (e) { return e.textContent.trim(); }); }
      var c = Nav.current(), cards = {};
      Array.prototype.forEach.call(document.querySelectorAll('#dc-body .card.rec'), function (e) {
        cards[e.querySelector('.cap').textContent] = { sub: e.querySelector('.cap2').textContent, dots: e.querySelectorAll('.cdots i').length, date: (e.querySelector('.date') || {}).textContent || '', stick: !!e.querySelector('.onstick'), list: !!e.querySelector('.inlist'), id: e.getAttribute('data-rec') };
      });
      return { chips: txt('.dchips .dchip'), tabs: txt('.dtab'), seg: txt('.cseg .dchip'), segOn: txt('.cseg .sel').join(), cards: cards, names: Object.keys(cards), heads: txt('.dgrid .rowname'), hero: txt('.hero h1').join(), src: txt('.hero .src').join(), meta: txt('.hero .metaline').join(),
        next: txt('.hero .cnext').join(), btns: txt('.hero .actions .btn'), msg: txt('.rec-msg').join(' / '), upd: txt('.cupd').join(), focus: c ? c.getAttribute('data-id') : null,
        film: txt('.ct-main h1').join(), filmMeta: txt('.ct-main .metaline').join(), days: txt('.ct-days .dchip'), dayOn: txt('.ct-days .sel').join(), cin: txt('.ct-name'), fmt: txt('.ct-f'), past: txt('.ct-t b.past'), left: txt('.ct-t b:not(.past)'), foot: txt('.ct-upd').join(), fbtns: txt('.ct-main .actions .btn'),
        rec: txt('.rec-detail h1').join(), recMeta: txt('.rec-detail .metaline').join(), blurb: txt('.rec-detail .blurb').join(), where: txt('.rec-detail .where').join(' '), crew: txt('.rec-detail .crew').join() };
    });
  }
  async function boot(ls) {
    await page.goto(url);
    await page.evaluate(function (a) {
      localStorage.clear();
      localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' } }));
      localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
      localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demo', name: 'Alex', avatar: 'star', color: '#d0453a' }]));
      Object.keys(a.ls || {}).forEach(function (k) { localStorage.setItem(k, a.ls[k]); });
    }, { files: FILES, ls: ls });
    await enter();
  }
  async function enter() { await page.reload(); await page.waitForSelector('[data-pid="demo"]'); await page.click('[data-pid="demo"]'); await page.waitForSelector('.home .hero'); await page.mouse.move(960, 1); }
  async function open() { await page.evaluate(function () { App.go('discover'); }); await page.waitForSelector('#dc-body .card.rec:not(.sk), #dc-body .rec-msg', { timeout: 20000 }); }
  async function settle() { var a = ''; for (var i = 0; i < 40; i++) { await sleep(500); var b = JSON.stringify((await s()).cards) + fake.log.length + fake.tmdbLog.length + fake.ratingLog.length; if (a === b && i > 6) return; a = b; } }

  await boot({ 'hh.tmdbKey': JSON.stringify(fake.KEY), 'hh.disc.chip': '"cin"' }); await sleep(1500);
  check(fake.log.length === 0 && fake.tmdbLog.length === 0, 'nothing asked before the category is opened');
  await open(); var a = await s();
  check(a.chips[1] === 'Cinema Craiova' && a.chips[2] === 'Nou pe streaming' && a.chips.indexOf('În cinema') < 0, 'first after "Gen", in place of "În cinema"; who had that open gets it: ' + a.chips.slice(0, 3).join(' · '));
  check(a.names.indexOf('Avengers: Doomsday') >= 0, 'the films show as soon as the cinemas answer (' + a.names.length + ')');
  await settle(); a = await s(); await shot('acum-in-cinema');
  check(fake.log.length === 23 && fake.log.every(function (x) { return !/demo|Alex|lgdemo/.test(x); }), '23 requests to the cinemas (7 days × 3, 2 announcements): ' + fake.log.length);
  check(a.tabs.join('|') === 'Acum în cinema|În curând' && a.seg.join('|') === 'Toate|Inspire Electroputere|Inspire Mercur|Cineplexx', 'the tabs and the filter: ' + a.seg.join(', '));
  check(a.hero === 'Avengers: Doomsday' && /^În cinema acum · +3 cinematografe$/.test(a.src) && /8,3 IMDb/.test(a.meta) && /2h 30m/.test(a.meta), 'the cover: ' + [a.hero, a.src, a.meta].join(' | '));
  check(/^Următorul azi: \d\d:\d\d .+ · .+ · /.test(a.next), a.next);
  check(a.btns.join('|') === 'Program|Trailer|Adaugă în listă', 'buttons: ' + a.btns.join(', '));
  var dune = a.cards['Dune: Part Three'] || {};
  check(/^★ 8,6 · /.test(dune.sub) && dune.dots === 3 && dune.id === 'tmm1170608', 'a card: ' + JSON.stringify(dune));
  check((a.cards.Hexed || {}).stick && (a.cards['Zero A.D.: The Birth of Christ'] || {}).date === '23 dec', 'a film on the stick says so; a preview has its day');
  check(/Program actualizat azi, 19:0\d/.test(a.upd), a.upd);
  // the filter
  await press('[data-cinema="cx"]'); await sleep(300); var b = await s();
  check(b.names.indexOf('Violent Night 2') >= 0 && b.names.indexOf('Focker in Law') < 0 && b.segOn === 'Cineplexx' && b.focus === 'ci-cx', 'only Cineplexx: ' + b.names.length + ' films');
  check(!/Inspire|Electroputere/.test(b.next) && /Cineplexx/.test(b.next), 'and its showings: ' + b.next); await shot('doar-cineplexx');
  await press('[data-cinema="all"]'); await sleep(300);
  // soon
  await press('[data-tab="cineSoon"]'); await sleep(900); b = await s(); await shot('in-curand');
  check(b.heads[0] === '29 decembrie' && b.heads[1] === '1–8 ianuarie', 'soon, by dates: ' + b.heads.join(', '));
  check((b.cards['Jumanji: Open World'] || {}).date === '1 ian' && b.names.filter(function (x) { return /Phantom|Fant/.test(x); }).length === 1, 'Jumanji 1 ian; the Phantom named by both networks is one film');
  check(!/IMDb|TMDB/.test(b.meta) && /din 29 decembrie/.test(b.src), 'no rating before the release: ' + b.src + ' | ' + b.meta);
  await page.evaluate(function () { Nav.focus(document.querySelector('.card[data-rec="tmm14"]')); }); await sleep(1500); await key('Enter', 1, 1200); b = await s(); await shot('film-in-curand');
  check(b.rec === 'Jumanji: Open World' && /La cinema în Craiova.*din 1 ianuarie/.test(b.where), 'a film not out yet opens its page: ' + b.where);
  await key('Escape', 1, 800); b = await s(); check(b.focus === 'g:tmm14', 'Back: on the same card (' + b.focus + ')');
  // the showtimes
  await press('[data-tab="cineNow"]'); await sleep(300);
  await page.evaluate(function () { Nav.focus(document.querySelector('.card[data-rec="tmm1003596"]')); }); await key('Enter', 1, 900); b = await s(); await shot('program');
  check(b.film === 'Avengers: Doomsday' && b.focus === 'ct-trailer' && b.days[0] === 'Azi' && b.days[1] === 'Mie 23' && b.dayOn === 'Azi', 'OK on a card: the showtimes, ' + b.days.join(' · '));
  check(b.cin.join('|') === 'Inspire Electroputere|Inspire Mercur|Cineplexx' && b.past.every(function (t) { return t < '19:05'; }) && b.left.length > 3 && b.left.every(function (t) { return t >= '19:05'; }), 'three cinemas; left today: ' + b.left.join(' '));
  check(/Program actualizat azi/.test(b.foot) && /8,3 IMDb/.test(b.filmMeta), b.foot);
  await key('ArrowDown', 1, 300); b = await s(); check(b.focus === 'cd-2026-12-22', 'Down: the day shown (' + b.focus + ')');
  await key('ArrowRight', 1, 300); b = await s(); await shot('program-maine');
  check(b.dayOn === 'Mie 23' && b.fmt.indexOf('MX4D') > 0 && b.fmt.indexOf('VIP+') > 0 && !b.past.length, 'Right: tomorrow at once, by format: ' + b.fmt.join(', '));
  var fits = await page.evaluate(function () { return document.documentElement.scrollWidth <= 1920 && Array.prototype.every.call(document.querySelectorAll('.ct-t b, .ct-f, .ct-name'), function (e) { return e.getBoundingClientRect().right <= 1830 && e.scrollWidth <= e.clientWidth + 1; }); });
  check(fits, 'every hour fits on the screen');
  await key('ArrowUp', 1, 300); await page.evaluate(function () { Nav.focus(document.getElementById('ct-list')); }); await key('Enter', 1, 400); b = await s();
  check(/Scoate din listă/.test(b.fbtns.join()) && b.focus === 'ct-list' && b.dayOn === 'Mie 23', 'added to the list, the day stays');
  await page.evaluate(function () { Nav.focus(document.getElementById('ct-about')); }); await key('Enter', 1, 1200); b = await s(); await shot('distributie');
  check(b.rec === 'Avengers: Doomsday' && b.blurb === 'Eroii se adună din nou.' && /An Actor/.test(b.crew) && /8,3 IMDb/.test(b.recMeta), '"Distribuție și descriere": ' + b.blurb);
  await key('Escape', 1, 700); b = await s(); check(b.film === 'Avengers: Doomsday' && b.focus === 'ct-about' && b.dayOn === 'Mie 23', 'Back: the showtimes, the same day');
  await key('Escape', 1, 900); b = await s(); check(b.focus === 'g:tmm1003596' && b.cards['Avengers: Doomsday'].list, 'Back: the same card, now "în listă"');
  var list = await page.evaluate(function () { return Recs.list('demo').map(function (x) { return [x.c.name, x.from && x.from.name, !!x.c.cine]; }); });
  check(JSON.stringify(list) === '[["Avengers: Doomsday","Acum în cinema",false]]', 'in "Lista mea": ' + JSON.stringify(list));
  // a film TMDB does not know: the cinema's own words
  await page.evaluate(function () { App.go('rec', { id: document.querySelector('.card[data-rec^="cnspiderman"]').getAttribute('data-rec') }); }); await sleep(500); b = await s();
  check(b.rec === 'SpiderMan: O Noua Noua Zi' && b.blurb.length > 20 && !/Nu am putut/.test(b.crew), 'a film TMDB does not know has the cinema\'s text and cast: ' + b.blurb.slice(0, 50));
  await key('Escape', 1, 700);
  // the genre
  await page.evaluate(function () { Disc.setGenre('com'); App.go('discover', {}, true); }); await sleep(1500); b = await s();
  check(b.names.indexOf('Focker in Law') >= 0 && b.names.indexOf('Avengers: Doomsday') < 0, 'the genre "Comedie": ' + b.names.join(', '));
  // kept: a restart asks nothing within three hours, then the programme again but no film twice
  var asked = [fake.log.length, fake.tmdbLog.filter(function (x) { return /search/.test(x); }).length, fake.ratingLog.length];
  await enter(); await open(); await sleep(1500); b = await s();
  check(fake.log.length === asked[0] && b.names.length > 8, 'after a restart: shown at once, nothing asked');
  await ctx.clock.setSystemTime(new Date('2026-12-22T21:10:00Z')); fake.down.inspire = true; await sleep(1500); await key('ArrowUp', 1, 600);   // the screensaver, after so long
  await page.evaluate(function () { App.go('discover', {}, true); }); await settle(); b = await s(); await shot('inspire-nu-raspunde');
  check(fake.log.length > asked[0] && fake.tmdbLog.filter(function (x) { return /search/.test(x); }).length === asked[1] && fake.ratingLog.length === asked[2], 'three hours later the programme is asked again; the films and ratings are known');
  check(/Programul Inspire nu a putut fi citit/.test(b.msg) && b.names.indexOf('Focker in Law') >= 0, 'Inspire down: ' + b.msg + ' (its films stay from before)');
  check(fake.log.filter(function (x) { return /^\/inspire/.test(x); }).length - 16 <= 6, 'a network that does not answer is not asked for every day');
  // nothing kept and nothing answers; then OK on the category tries again
  fake.down.cineplexx = true;
  await page.evaluate(function () { Cine.forget(); App.go('discover', {}, true); }); await sleep(2500); b = await s(); await shot('fara-internet');
  check(/Nu am putut citi programul/.test(b.msg) && !b.names.length, 'both down: ' + b.msg);
  fake.down = {}; await press('[data-chip="cine"]'); await settle(); b = await s(); check(b.names.length > 8, 'OK on the category tries again (' + b.names.length + ')');
  // without a key; in English
  await boot({ 'hh.disc.chip': '"cine"' }); await open(); await settle(); b = await s(); await shot('fara-cheie');
  check(b.names.indexOf('Hexed') >= 0 && !b.msg && /Trailer/.test(b.btns.join()), 'without a TMDB key: the cinemas\' own names and trailers, no warning');
  await page.evaluate(function () { App.go('rec', { id: document.querySelector('.card.rec').getAttribute('data-rec') }); }); await sleep(500); b = await s(); check(b.blurb.length > 20, 'and their descriptions: ' + b.blurb.slice(0, 60));
  await page.evaluate(function () { var x = JSON.parse(localStorage.getItem('hh.settings')); x.lang = 'en'; localStorage.setItem('hh.settings', JSON.stringify(x)); });
  await enter(); await open(); await sleep(800); b = await s(); await shot('engleza');
  check(b.chips[1] === 'Craiova cinemas' && b.tabs[0] === 'In cinemas now' && /^Next (today|on|tomorrow)/.test(b.next) && !/undefined/.test(JSON.stringify(b)), 'in English: ' + [b.chips[1], b.next, b.upd].join(' | '));
  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); dev.close(); fake.server.close();
  console.log(failed ? failed + ' of ' + step + ' checks failed' : 'all ' + step + ' checks passed'); console.log('screenshots in ' + out);
})().catch(function (e) { console.error(e); process.exit(1); });
