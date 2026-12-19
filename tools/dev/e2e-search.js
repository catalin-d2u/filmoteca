/* "Caută" on the TV app (2026-12-13, variant B), against a fake TMDB (no internet, no stick):
 *   - the magnifier is at the top right on every page with the menu, next to the profile; nothing is asked of TMDB
 *     until the page is opened;
 *   - letters on the screen, the remote's number keys, Backspace; the stick answers at once, TMDB after a pause, once
 *     per text; a title on the stick is never listed again as "not on the stick"; the service in Romania on the cards;
 *   - a title of TMDB opens its page, is added to "Lista mea" as "Căutare · <text>"; Back comes to the same results
 *     with the focus on the same card; a title on the stick opens its own page;
 *   - the last searches, the popular titles before typing; no key, a refused key, no internet.
 * Usage: node tools/dev/e2e-search.js [outDir]   (screenshots of each step go to outDir) */
'use strict';
var fs = require('fs'), path = require('path'), http = require('http');
var out = process.argv[2] || path.join(__dirname, '../../dist/e2e-search');
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function listen(s) { return new Promise(function (r) { if (s.listening) r(); else s.on('listening', r); }); }
var failed = 0, step = 0;
function check(ok, what) { step++; console.log((ok ? 'ok ' : 'FAIL ') + step + ' - ' + what); if (!ok) { failed++; process.exitCode = 1; } }

// ---------- the fake TMDB ----------
var KEY = 'e2efake0123456789abcdef01234567';
var R = [
  { media_type: 'tv', id: 120089, name: 'SPY x FAMILY', first_air_date: '2022-04-09', genre_ids: [16, 35], origin_country: ['JP'], original_language: 'ja', vote_average: 8.5, vote_count: 2000 },
  { media_type: 'movie', id: 238713, title: 'Spy', release_date: '2015-05-06', genre_ids: [35, 28], vote_average: 6.9, vote_count: 6000 },
  { media_type: 'person', id: 1, name: 'Spy Person' },
  { media_type: 'tv', id: 87917, name: 'The Spy', first_air_date: '2019-09-06', genre_ids: [18], vote_average: 7.5, vote_count: 600 },
  { media_type: 'movie', id: 1018, title: 'Spy Kids', release_date: '2001-03-30', genre_ids: [28, 35], vote_average: 5.7, vote_count: 4000 },
  { media_type: 'movie', id: 1535, title: 'Spy Game', release_date: '2001-11-18', genre_ids: [28, 80], vote_average: 6.9, vote_count: 2500 },
  { media_type: 'movie', id: 296096, title: 'Bridge of Spies', release_date: '2015-10-15', genre_ids: [18, 53], vote_average: 7.4, vote_count: 8000 }
].map(function (x) { if (x.media_type !== 'person') x.poster_path = '/p-' + x.id + '.jpg'; return x; });
var TRENDING = [
  { media_type: 'movie', id: 157336, title: 'Interstellar', release_date: '2014-11-05', genre_ids: [878], vote_count: 9000, poster_path: '/p-157336.jpg' },
  { media_type: 'tv', id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', genre_ids: [18], vote_count: 9000, poster_path: '/p-1396.jpg' },
  { media_type: 'tv', id: 66732, name: 'Stranger Things', first_air_date: '2016-07-15', genre_ids: [18], vote_count: 9000, poster_path: '/p-66732.jpg' }
];
var PROV = { 'movie/238713': [337, 'Disney Plus'], 'tv/87917': [8, 'Netflix'], 'movie/1018': [8, 'Netflix'], 'movie/1535': [119, 'Amazon Prime Video'] };
var tmdbLog = [], offline = false;
var tmdbServer = http.createServer(function (req, res) {
  var u = new URL(req.url, 'http://x'), p = u.pathname, q = u.searchParams, m;
  tmdbLog.push(p + (q.get('query') ? '?' + q.get('query') : ''));
  function send(code, body) { setTimeout(function () { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); }, 60); }
  if (offline) return send(503, { status_code: 0 });
  if (q.get('api_key') !== KEY) return send(401, { status_code: 7 });
  if (p === '/search/multi') {
    var text = (q.get('query') || '').toLowerCase().replace(/\s+/g, ' ');
    if (q.get('include_adult') !== 'false' || q.get('language') !== 'en-US') return send(400, {});
    return send(200, { results: R.filter(function (x) { return (' ' + (x.title || x.name || '').toLowerCase()).indexOf(' ' + text) >= 0; }) });
  }
  if (p === '/trending/all/week') return send(200, { results: TRENDING });
  if ((m = /^\/(movie|tv)\/(\d+)\/watch\/providers$/.exec(p))) {
    var pr = PROV[m[1] + '/' + m[2]];
    return send(200, { id: +m[2], results: pr ? { RO: { flatrate: [{ provider_id: pr[0], provider_name: pr[1], display_priority: 1 }] } } : {} });
  }
  if ((m = /^\/(movie|tv)\/(\d+)$/.exec(p))) {
    var x = R.concat(TRENDING).filter(function (y) { return y.id === +m[2]; })[0]; if (!x) return send(404, {});
    var d = Object.assign({}, x, { overview: 'Despre ' + (x.title || x.name) + '.', genres: [], credits: { crew: [], cast: [] }, aggregate_credits: { cast: [] }, recommendations: { results: [] }, videos: { results: [] }, 'watch/providers': { results: {} } });
    delete d.genre_ids; delete d.media_type;
    return send(200, d);
  }
  send(404, { status_code: 34 });
});
function svg(url) {
  var id = (/p-(\d+)/.exec(url) || [0, url.length])[1], h = (id * 47) % 360;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="100%" height="100%" fill="hsl(' + h + ',45%,35%)"/></svg>';
}

// ---------- the stick ----------
var FILES = [
  ['Anime/SPY x FAMILY/SPY x FAMILY - 01.mkv', 'f_spy1'], ['Anime/SPY x FAMILY/SPY x FAMILY - 02.mkv', 'f_spy2'],
  ['Filme/Bridge of Spies (2015).mkv', 'f_bos'], ['Seriale/Breaking Bad/Breaking.Bad.S01E01.mkv', 'f_bb1'], ['Filme/The Matrix (1999).mkv', 'f_mx']
].map(function (f, i) { return { itemId: f[1], path: f[0], size: 1e9 + i, mtime: Date.UTC(2026, 10, 20 - i), durationMs: 1440000, dlna: { url: 'http://127.0.0.1:9/' + f[1] + '.mkv', mime: 'video/x-matroska' }, subs: [] }; });
var META = {
  'spy x family': { source: 'anilist', sourceId: '140960', name: 'SPY x FAMILY', year: 2022, isAnime: true },
  'bridge of spies': { source: 'itunes', sourceId: '3', name: 'Bridge of Spies', year: 2015 },
  'breaking bad': { source: 'tvmaze', sourceId: '169', name: 'Breaking Bad', year: 2008 }
};

async function main() {
  var { chromium } = require('playwright');
  fs.mkdirSync(out, { recursive: true });
  tmdbServer.listen(0, '127.0.0.1'); await listen(tmdbServer);
  process.env.HH_TMDB_URL = 'http://127.0.0.1:' + tmdbServer.address().port;
  var dev = require('./dev-server')(0); await listen(dev);
  var url = 'http://127.0.0.1:' + dev.address().port + '/';
  var browser = await chromium.launch();
  var page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  var errors = [];
  page.on('pageerror', function (e) { errors.push(e.message); console.log('PAGE ERROR', e.message); });
  if (process.env.HH_DEBUG) page.on('console', function (m) { console.log('console:', m.text()); });
  await page.route(/^https:\/\//, function (route) {
    var r = route.request();
    if (r.resourceType() === 'image') return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg(r.url()) });
    return route.abort();
  });
  var n = 0;
  async function shot(name) { var f = path.join(out, (++n < 10 ? '0' : '') + n + '-' + name + '.jpg'); await page.screenshot({ path: f, type: 'jpeg', quality: 80 }); }
  async function key(k, times, wait) { for (var i = 0; i < (times || 1); i++) { await page.keyboard.press(k); await sleep(wait || 150); } }
  async function typeOn(text) { for (var c of text) { await page.click('.sr-k[data-key="' + c + '"]'); await sleep(40); } }
  function state() {
    return page.evaluate(function () {
      function caps(sel) { return Array.prototype.map.call(document.querySelectorAll(sel), function (e) { return e.textContent; }); }
      var f = document.getElementById('sr-field'), cur = Nav.current();
      return { field: f ? (f.querySelector('.sr-q') || {}).textContent || '' : null, stick: caps('#sr-res [data-title] .cap'), net: caps('#sr-res [data-rec] .cap'),
        prov: caps('#sr-res .sr-prov'), empty: caps('#sr-res .sr-empty'), heads: caps('#sr-res .sr-h'), recent: caps('#sr-res [data-recent]'),
        focus: cur ? cur.getAttribute('data-id') : null, screen: document.querySelector('.home.search') ? 'search' : document.querySelector('.rec-detail') ? 'rec' : document.querySelector('.detail') ? 'detail' : 'other' };
    });
  }
  async function boot(withKey) {
    await page.goto(url);
    await page.evaluate(function (a) {
      localStorage.clear();
      localStorage.setItem('hh.settings', JSON.stringify({ deviceId: 'lgdemo', subtitlePrefs: ['ro', 'en'], dlna: { location: 'http://127.0.0.1:9/d.xml', controlURL: 'http://127.0.0.1:9/c', serviceType: 'x', name: 'demo' } }));
      localStorage.setItem('hh.library', JSON.stringify({ files: a.files, scannedAt: new Date().toISOString() }));
      localStorage.setItem('hh.profiles', JSON.stringify([{ profileId: 'demo', name: 'Cătălin', avatar: 'star', color: '#d0453a' }]));
      localStorage.setItem('hh.meta.pending', JSON.stringify(a.meta));
      if (a.key) localStorage.setItem('hh.tmdbKey', JSON.stringify(a.key));
    }, { files: FILES, meta: META, key: withKey });
    await page.reload();
    await page.evaluate(function () {
      var want = JSON.parse(localStorage.getItem('hh.meta.pending') || '{}'), lib = Data.lib(), meta = {};
      Object.keys(lib.titles).forEach(function (k) {
        var t = lib.titles[k], m = want[t.title.toLowerCase()]; if (!m) return;
        meta[k] = Object.assign({ v: 3, endYear: null, running: false, overview: null, genres: [], poster: null, backdrop: null, isAnime: false, episodes: {}, absoluteOrder: [], link: null, malId: null, episodeCount: null, fetchedAt: Date.now() }, m);
      });
      localStorage.setItem('hh.meta', JSON.stringify(meta));
    });
    await page.reload();
    await page.waitForSelector('[data-pid="demo"]');
    await page.click('[data-pid="demo"]');
    await page.waitForSelector('.home .hero');
    await page.mouse.move(960, 1);
  }

  await boot(KEY);
  await sleep(1500);
  // 1. where the magnifier is
  var top = await page.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('.home .tb-right [data-f]'), function (e) { return e.id; }); });
  check(top.join(',') === 'b-search,b-scan,b-bell,b-prof', 'home: the magnifier is at the top right, before rescan, the bell and the profile (' + top.join(',') + ')');
  var fit = await page.evaluate(function () { var r = document.querySelector('.home .tb-right').getBoundingClientRect(), m = document.querySelector('.home .tb-menu').getBoundingClientRect(); return r.left - m.right; });
  check(fit >= 20, 'the menu and the buttons at the right do not touch (' + Math.round(fit) + ' px apart)');
  check(tmdbLog.length === 0, 'nothing asked of TMDB before the search is opened');
  // the remote reaches it: up from the hero to the menu, then right
  await page.evaluate(function () { Nav.focus(document.getElementById('b-scan')); });
  await key('ArrowLeft');
  var f0 = await page.evaluate(function () { return Nav.current().id; });
  check(f0 === 'b-search', 'left from rescan lands on the magnifier (' + f0 + ')');
  var room = await page.evaluate(function () { return document.querySelector('.home .tb-name').getBoundingClientRect().width; });
  check(room >= 80, 'the magnifier in focus leaves the profile\'s name its room (' + Math.round(room) + ' px)');
  await shot('acasa-lupa');
  await key('Enter'); await sleep(600);
  var s = await state();
  check(s.screen === 'search' && s.focus === 'k:a', 'OK opens the search page with the focus on A (' + s.screen + ', ' + s.focus + ')');
  await sleep(500);
  s = await state();
  check(s.heads.indexOf('Populare săptămâna asta') >= 0 && s.net.indexOf('Interstellar') >= 0 && s.net.indexOf('Breaking Bad') < 0, 'before typing: popular titles from TMDB, without the ones on the stick (' + s.net.join(', ') + ')');
  await shot('cautare-goala');
  await key('ArrowUp'); s = await state();
  check(/^(b-|m-)/.test(s.focus || ''), 'up from the letters reaches the menu at the top (' + s.focus + ')');
  await key('ArrowDown'); s = await state();
  check(/^k:/.test(s.focus || ''), 'and down again to the letters (' + s.focus + ')');
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-id="k:a"]')); });

  // 2. typing
  tmdbLog.length = 0;
  await typeOn('spy');
  s = await state();
  check(s.field === 'spy', 'the field shows what was typed (' + s.field + ')');
  check(s.stick.join(',') === 'SPY x FAMILY', 'the stick answers at once (' + s.stick.join(', ') + ')');
  check(!tmdbLog.some(function (x) { return /search/.test(x); }), 'TMDB is not asked while letters come quickly');
  await sleep(1300);
  s = await state();
  check(tmdbLog.filter(function (x) { return /^\/search\/multi/.test(x); }).join('|') === '/search/multi?spy', 'TMDB asked once, for the whole text (' + tmdbLog.join(' | ') + ')');
  check(s.net.join(',') === 'Spy,The Spy,Spy Kids,Spy Game', 'TMDB: films and series not on the stick, no people (' + s.net.join(', ') + ')');
  check(s.prov.indexOf('Netflix') >= 0 && s.prov.indexOf('Disney+') >= 0, 'the service in Romania on the cards (' + s.prov.join(', ') + ')');
  await shot('rezultate-spy');
  // the remote's number keys, Backspace, the space
  await key('2'); s = await state();
  check(s.field === 'spy2', 'a number key on the remote types (' + s.field + ')');
  await key('Backspace'); s = await state();
  check(s.field === 'spy' && s.screen === 'search', 'Backspace deletes a letter, the page stays (' + s.field + ')');
  await sleep(700);
  check(tmdbLog.filter(function (x) { return /^\/search\/multi/.test(x); }).length <= 2, 'an answer kept is not asked again (' + tmdbLog.join(' | ') + ')');
  // a letter typed and deleted before TMDB answered: one request
  var nBefore = tmdbLog.filter(function (x) { return /^\/search\/multi\?spyk$/.test(x); }).length;
  await page.evaluate(function () { var k = document.querySelector('.sr-k[data-key="k"]'); k.click(); });
  await sleep(500); await page.evaluate(function () { document.querySelector('.sr-k[data-key="del"]').click(); document.querySelector('.sr-k[data-key="k"]').click(); });
  await sleep(900);
  check(tmdbLog.filter(function (x) { return /^\/search\/multi\?spyk$/.test(x); }).length - nBefore === 1, 'the same text asked again while its answer is on the way: one request');
  await page.click('.sr-k[data-key="del"]');
  await page.click('.sr-k[data-key=" "]'); await page.click('.sr-k[data-key=" "]'); s = await state();
  check(s.field === 'spy ', 'one space only (' + JSON.stringify(s.field) + ')');
  await page.click('.sr-k[data-key="del"]');
  // to the results with the arrows: from F (end of the first line) to the right
  await page.evaluate(function () { Nav.focus(document.querySelector('[data-id="k:f"]')); });
  await key('ArrowRight');
  s = await state();
  check(/^ss:/.test(s.focus || ''), 'right from the letters goes to the results (' + s.focus + ')');
  await key('ArrowDown'); s = await state();
  check(/^sn:/.test(s.focus || ''), 'down to the titles from TMDB (' + s.focus + ')');
  await key('ArrowRight'); s = await state();
  var netFocus = s.focus;
  check(netFocus === 'sn:tmt87917', 'right along the row (' + netFocus + ')');

  // 3. a title from TMDB: its page, added to the list from the search
  await key('Enter');
  await page.waitForSelector('.rec-detail #rc-list', { timeout: 10000 });
  var h = await page.evaluate(function () { return document.querySelector('.rec-detail h1').textContent; });
  check(h === 'The Spy', 'OK opens its page (' + h + ')');
  await page.click('#rc-list'); await sleep(300);
  var from = await page.evaluate(function () { var l = Recs.list('demo')[0]; return l && l.from; });
  check(from && from.t === 'search' && from.name === 'spy', 'added to the list as found by "spy" (' + JSON.stringify(from) + ')');
  await key('Escape'); await sleep(600);
  s = await state();
  check(s.screen === 'search' && s.field === 'spy' && s.focus === netFocus, 'Back: the same results, the focus on the same card (' + s.screen + ', ' + s.field + ', ' + s.focus + ')');
  var badge = await page.evaluate(function (id) { var c = document.querySelector('[data-id="' + id + '"]'); return !!(c && c.querySelector('.inlist')); }, netFocus);
  check(badge, 'the card shows it is in the list now');
  check(tmdbLog.filter(function (x) { return /^\/search\/multi/.test(x); }).length <= 2, 'coming back asks nothing again');
  // a title on the stick
  await page.evaluate(function () { Nav.focus(document.querySelector('#sr-res [data-title]')); });
  await key('Enter'); await sleep(600);
  s = await state();
  check(s.screen === 'detail', 'a title on the stick opens its own page (' + s.screen + ')');
  await key('Escape'); await sleep(600);

  // 4. the last searches
  await page.click('.sr-k[data-key="clear"]'); await sleep(300);
  s = await state();
  check(s.recent.join('|').indexOf('spy') >= 0, 'after clearing: "spy" among the last searches (' + s.recent.join(', ') + ')');
  await page.click('#sr-res [data-recent]'); await sleep(200);
  s = await state();
  check(s.field === 'spy' && s.net.length === 4, 'a last search shows its results again (' + s.field + ', ' + s.net.length + ')');
  // nothing found
  await page.click('.sr-k[data-key="clear"]');
  await typeOn('qqq'); await sleep(1200);
  s = await state();
  check(s.empty.some(function (x) { return /Nimic pe stick cu „qqq”/.test(x); }) && s.empty.some(function (x) { return /Nimic găsit cu „qqq”/.test(x); }), 'nothing found: says so for both (' + s.empty.join(' / ') + ')');
  // no internet
  offline = true;
  await page.click('.sr-k[data-key="clear"]'); await typeOn('matr'); await sleep(1500);
  s = await state();
  check(s.stick.join(',') === 'The Matrix' && s.empty.some(function (x) { return /Nu am putut ajunge la TMDB/.test(x); }), 'no internet: the stick still answers, and it says TMDB was not reached (' + s.stick.join(',') + ' / ' + s.empty.join(' / ') + ')');
  await shot('fara-internet');
  offline = false;
  // the other pages have the magnifier too; from "Lista mea" the search takes its place
  await key('Escape'); await sleep(500);
  await page.evaluate(function () { var m = document.querySelector('[data-menu="mylist"]'); m.click(); });
  await page.waitForSelector('.home.mylist'); await sleep(300);
  var has = await page.evaluate(function () { return !!document.querySelector('.home.mylist #b-search'); });
  check(has, '"Lista mea" has the magnifier');
  await page.evaluate(function () { Nav.focus(document.getElementById('b-search')); }); await sleep(300);
  var lb = await page.evaluate(function () { return document.querySelector('.tb-name').getBoundingClientRect().width; });
  check(lb >= 80, 'there too the focused magnifier leaves the name its room (' + Math.round(lb) + ' px)');
  await shot('lista-mea-lupa');
  await page.click('#b-search'); await sleep(500);
  s = await state();
  check(s.screen === 'search' && s.field === '', 'it opens an empty search (' + s.screen + ')');
  await key('Escape'); await sleep(500);
  var home = await page.evaluate(function () { return !!document.querySelector('.home .hero') && !document.querySelector('.mylist'); });
  check(home, 'Back from it goes home, where "Lista mea" would have gone');

  // 5. no key; a key TMDB refuses
  await boot(null); await sleep(300);
  await page.click('#b-search'); await sleep(500);
  await typeOn('spy'); await sleep(1500);
  s = await state();
  check(s.stick.join(',') === 'SPY x FAMILY' && s.empty.some(function (x) { return /cheia TMDB/.test(x); }), 'no key: the stick answers, it says the key is needed (' + s.empty.join(' / ') + ')');
  await boot('wrongkey0123456789abcdef0123456'); await sleep(300);
  await page.click('#b-search'); await sleep(500);
  await typeOn('spy'); await sleep(1500);
  s = await state();
  check(s.empty.some(function (x) { return /nu a acceptat cheia/.test(x); }), 'a refused key: says so (' + s.empty.join(' / ') + ')');
  tmdbLog.length = 0;
  await page.click('.sr-k[data-key="clear"]'); await typeOn('bri'); await sleep(1500);
  s = await state();
  check(!tmdbLog.some(function (x) { return /search\/multi/.test(x); }) && s.empty.some(function (x) { return /nu a acceptat cheia/.test(x); }), 'a refused key is not tried again for every text (' + tmdbLog.join(' | ') + ')');

  check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close(); dev.close(); tmdbServer.close();
  console.log(failed ? failed + ' of ' + step + ' checks failed' : 'all ' + step + ' checks passed'); console.log('screenshots in ' + out);
}
main().catch(function (e) { console.error(e); process.exit(1); });
