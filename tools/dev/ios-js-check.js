#!/usr/bin/env node
/* The iOS app's "Pentru tine", "Lista mea", "Descoperă" and trailer code (ios/App/Resources/filmoteca-web.js, the TV's own
 * files run in JavaScriptCore) against the fake TMDB, AniList and stick of tools/dev/e2e-recs.js, in a bare JS context
 * with a stand-in for what ios/App/Sources/JSCore.swift gives it (__native). Checks what the iPhone screens are given:
 * the suggestions and their texts, the list, a title's page, Descoperă with a genre and "Încarcă mai multe", a trailer.
 * Usage: node tools/dev/ios-js-check.js */
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), http = require('http');
var fx = require('./e2e-recs.js');
var Lib = require('../../core/src/library.js');
var failed = 0, step = 0;
function check(ok, what) { step++; console.log((ok ? 'ok ' : 'FAIL ') + step + ' - ' + what); if (!ok) { failed++; process.exitCode = 1; } }
function listen(s) { return new Promise(function (r) { s.listen(0, '127.0.0.1', r); }); }

var ls = {}, store = {}, logs = [], playerOpen = false, keyFile = null, ctx;
function done(id, err, val) { setImmediate(function () { ctx.__done(id, err ? JSON.stringify(err) : null, val === undefined ? null : JSON.stringify(val)); }); }
function fetchLocal(method, url, headers, body, cb) {
  var u = new URL(url), base = u.host === 'graphql.anilist.co' ? fx.aniServer : fx.tmdbServer;
  var path0 = u.host === 'api.themoviedb.org' ? u.pathname.replace(/^\/3/, '') + u.search : u.pathname + u.search;
  var req = http.request({ host: '127.0.0.1', port: base.address().port, path: path0, method: method, headers: headers }, function (res) {
    var chunks = []; res.on('data', function (c) { chunks.push(c); }); res.on('end', function () { cb(null, { status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }); });
  });
  req.on('error', function (e) { cb(e); }); if (body) req.write(body); req.end();
}
var native = {
  storeGetAll: function (c, id) { done(id, null, store[c] || {}); },
  storeGet: function (c, k, id) { done(id, null, (store[c] || {})[k] || null); },
  storePut: function (c, k, body, id) { (store[c] = store[c] || {})[k] = JSON.parse(body); done(id, null, true); },
  http: function (method, url, headers, body, maxBytes, id) {
    if (!/^https:\/\/(api\.themoviedb\.org\/3\/|graphql\.anilist\.co$)/.test(url)) return done(id, { message: 'not allowed: ' + url });
    fetchLocal(method, url, JSON.parse(headers), body, function (e, r) { if (e) done(id, { message: e.message }); else done(id, null, r); });
  },
  readKeyFile: function (id) { if (keyFile === null) done(id, { message: 'file does not exist', code: 'NOT_FOUND' }); else done(id, null, keyFile); },
  setTimeout: function (ms, id) { setTimeout(function () { ctx.__fire(id); }, Math.min(ms, 50)); },
  lsGet: function (k) { return Object.prototype.hasOwnProperty.call(ls, k) ? ls[k] : undefined; },
  lsSet: function (k, v) { if (v === null) delete ls[k]; else ls[k] = v; },
  log: function (l, m) { logs.push(l + ': ' + m); },
  playerOpen: function () { return playerOpen; },
  result: null
};
var pending = {}, nRun = 0;
native.result = function (id, err, json) { var p = pending[id]; delete pending[id]; if (err) p[1](JSON.parse(err)); else p[0](JSON.parse(json)); };
function call(fn) {
  var args = Array.prototype.slice.call(arguments, 1), id = ++nRun;
  return new Promise(function (res, rej) { pending[id] = [res, rej]; ctx.__run(id, vm.runInContext('IOS.' + fn, ctx), JSON.stringify(args)); });
}

(async function main() {
  await listen(fx.tmdbServer); await listen(fx.aniServer);
  var src = fs.readFileSync(path.join(__dirname, '../../ios/App/Resources/filmoteca-web.js'), 'utf8');
  function fresh() { ls = {}; store = {}; ctx = vm.createContext({ __native: native, console: console }); vm.runInContext(src, ctx, { filename: 'filmoteca-web.js' }); }
  fresh();
  check(typeof ctx.IOS === 'object' && typeof ctx.Recs === 'object' && typeof ctx.Disc === 'object', 'the bundle loads in a bare context');

  // the stick: the same files and artwork lookups as the TV test, a profile that watched Breaking Bad and Fairy Tail
  var lib = Lib.build(fx.files(fx.FILES));
  var meta = {}; Object.keys(lib.titles).forEach(function (k) { var m = fx.META[k.split(':')[1].replace(/-/g, ' ')]; if (m) meta[k] = m; });
  var titles = JSON.parse(JSON.stringify(lib.titles, function (k, v) { return k === 'locators' ? undefined : v; }));
  async function setup() { ctx.__setLib(titles); ctx.__setMeta(meta); ctx.__setShare(true); await call('setLang', 'ro'); }
  await setup();
  var hlc = function (min) { return String(Date.now() - min * 60000).padStart(15, '0') + '-0000-ios1'; };
  var progress = { f1_bb1: { itemId: 'f1_bb1', positionMs: 2600000, durationMs: 2700000, watched: true, hlc: hlc(300) },
    f1_bb2: { itemId: 'f1_bb2', positionMs: 900000, durationMs: 2700000, hlc: hlc(200) },
    f1_ft1: { itemId: 'f1_ft1', positionMs: 1400000, durationMs: 1440000, watched: true, hlc: hlc(100) } };

  // no key file on the stick
  var p0 = await call('forYouCompute', 'demo', progress);
  check(/Lipsește cheia TMDB|tmdb-key/i.test((p0.note || '') + (p0.empty || '')), 'no key file: the page says where to put it (' + (p0.note || p0.empty) + ')');
  check(p0.rows.some(function (r) { return /anime/i.test(r.name) || r.ids.some(function (id) { return /^al/.test(id); }); }), 'no key: anime from AniList still shown');

  // the key file (the app started again: a missing key file is read again only after 5 minutes, like on the TV)
  keyFile = '\ufeff' + fx.KEY + '\n'; fresh(); await setup();
  var page = await call('forYouCompute', 'demo', progress), ids = Object.keys(page.items);
  check(page.rows.length >= 2 && ids.length >= 6 && !page.note, 'with the key: ' + page.rows.length + ' rows, ' + ids.length + ' suggestions');
  var names = ids.map(function (id) { return page.items[id].name; });
  check(names.indexOf('Breaking Bad') < 0 && names.indexOf('Inception') < 0, 'nothing on the stick is suggested');
  var bcs = ids.map(function (id) { return page.items[id]; }).filter(function (c) { return c.because && c.because[0] === 'Breaking Bad'; })[0];
  check(!!bcs && bcs.ui.why[0].text === 'Pentru că ai văzut Breaking Bad' && bcs.ui.why[0].main, 'why chips in Romanian: ' + (bcs && bcs.ui.why.map(function (w) { return w.text; }).join(' | ')));
  check(!!bcs && bcs.ui.meta.vote && bcs.ui.meta.vote.src === 'TMDB' && /,/.test(bcs.ui.meta.vote.text) && /%/.test(bcs.ui.meta.match || ''), 'card meta: match, vote with a comma');
  check(page.rows.some(function (r) { return r.name === 'Pentru că ai văzut Breaking Bad'; }), 'a "because you watched" row');
  var cached = await call('forYouCached', 'demo', progress);
  check(cached.page && !cached.stale && Object.keys(cached.page.items).length === ids.length, 'kept: opened again without asking');

  // the list
  var n = await call('add', 'demo', bcs, await call('fromFor', bcs, null, null));
  check(n === 1 && (await call('inList', 'demo', bcs.id)) === true, 'added to the list, count 1');
  var list = await call('myList', 'demo');
  check(list.length === 1 && list[0].ui.added === 'adăugat azi' && list[0].ui.from === 'Pentru că ai văzut Breaking Bad', 'Lista mea: when and from where (' + (list[0] && list[0].ui.added + ' / ' + list[0].ui.from) + ')');
  await new Promise(function (r) { setTimeout(r, 300); });   // written in the background
  check(Object.keys(store).some(function (c) { return /^recs\//.test(c) && store[c].list; }), 'the list is kept on the stick (recs/<profile>)');
  n = await call('remove', 'demo', bcs.id); check(n === 0, 'removed, count 0');
  var other = page.items[ids.filter(function (id) { return id !== bcs.id; })[0]];
  await call('nope', 'demo', other);
  var again = await call('forYouCached', 'demo', progress);
  check(again.page && !again.page.items[other.id], '"Nu mă interesează" takes it off the page');

  // a title's page (Better Call Saul when there, else the first series)
  var sh = ids.map(function (id) { return page.items[id]; }).filter(function (c) { return c.type === 'tv'; })[0] || bcs;
  var det = await call('details', 'demo', sh);
  check(det.d && det.ui.crew.length >= 1 && det.ui.seasons.length >= 1, 'Mai multe: crew and seasons (' + det.ui.crew.map(function (l) { return l.label; }).join(', ') + ')');
  check(det.ui.where.length >= 1 && det.similar.length >= 1, 'Mai multe: where to watch and similar titles');
  check(!/^In English/.test(det.ui.blurb), 'Mai multe: the text in Romanian');
  var sev = await call('details', 'demo', { id: 'tt95396', type: 'tv', tmdbId: 95396, name: 'Severance', year: 2022, src: 'tmdb' });
  check(sev.ui.trailer === 'xEQP4VVuyrY', 'Mai multe: the trailer is the official YouTube one, not the teaser');

  // the trailer of a title on the stick (found by its IMDb id)
  var tr = await call('stickTrailer', 'show:breaking-bad', 't1');
  check(tr === 'HhesaQXLuRY', 'Trailer on a stick title: ' + JSON.stringify(tr));

  // Descoperă
  var setup = await call('discSetup');
  check(setup.chips.length >= 5 && setup.chips.some(function (c) { return c.label === 'Netflix'; }) && setup.genres.length >= 10, 'Descoperă: chips and genres');
  var d1 = await call('discLoad', 'demo', 'new');
  check(d1 && d1.rows.length >= 1 && !d1.note, 'Descoperă "' + setup.chips[0].label + '": ' + (d1 && d1.rows.map(function (r) { return r.title; }).join(', ')));
  var nf = await call('discLoad', 'demo', 'nf');
  var nfItems = nf ? Object.keys(nf.items).map(function (k) { return nf.items[k]; }) : [];
  check(nfItems.some(function (c) { return c.name === 'Edge of Tomorrow'; }), 'Netflix shows the US catalogue');
  var more = nf.rows.filter(function (r) { return r.canAsk; })[0];
  if (more) {
    var before = more.ids.length, nf2 = await call('discMore', 'demo', 'nf', more.name);
    var after = nf2.rows.filter(function (r) { return r.name === more.name; })[0];
    check(after && after.ids.length > before, '"Încarcă mai multe": ' + before + ' → ' + (after && after.ids.length));
  } else check(false, 'a row that can load more');
  var allRow = nf.rows.filter(function (r) { return r.name === 'allOn'; })[0];
  check(!!allRow && allRow.title === 'Toate pe Netflix (SUA)' && allRow.maxPages === 50 && setup.allTypes.length === 3 && setup.allSorts.map(function (o) { return o.key; }).join() === 'pop,new,top,az' && setup.allType === 'all',
    '"Toate pe Netflix (SUA)": a row with 50 pages, the types and orders to pick (' + (allRow && allRow.ids.length) + ' titles)');
  var o = await call('setAll', 'tv', 'az'), nfAz = await call('discLoad', 'demo', 'nf'), azRow = nfAz && nfAz.rows.filter(function (r) { return r.name === 'allOn'; })[0];
  check(o.type === 'tv' && o.sort === 'az' && !!azRow && azRow.ids.every(function (id) { return /^tmt/.test(id); }), '"Toate": only series, A–Z');
  await call('setAll', 'all', 'pop');
  await call('setGenre', 'drama');
  var g = await call('discLoad', 'demo', 'nf');
  check(g && (g.rows.length === 0 || g.rows.every(function (r) { return / · Dram/.test(r.title); })), 'a genre picked: the rows say so');
  await call('setGenre', null);
  var stickCard = Object.keys(d1.items).map(function (k) { return d1.items[k]; }).filter(function (c) { return c.ui.stickKey; })[0];
  if (stickCard) check(stickCard.ui.src && stickCard.ui.src.stick, 'a title on the stick says so');

  // English
  await call('setLang', 'en');
  var en = await call('forYouCompute', 'demo', progress);
  check(en.rows.some(function (r) { return r.name === 'Because you watched Breaking Bad'; }), 'in English too');

  // a video starting stops the work
  playerOpen = true;
  var stopped = await call('forYouCompute', 'demo2', progress).then(function () { return false; }, function (e) { return e.code === 'HH_CANCELLED'; });
  check(stopped, 'a video starting stops the work');
  playerOpen = false;

  // "Statisticile tale": the iPhone's player reports what it played; the log goes on the stick under the iPhone's id
  await call('setLang', 'ro');
  check((await call('statsPlayed', 'demo', 'f1_bb2', 60000)) === false, 'stats: nothing is logged before the iPhone said its id');
  ctx.__setDevice('ios1');
  var okP = await call('statsPlayed', 'demo', 'f1_bb2', 120000), okD = await call('statsDone', 'demo', 'f1_bb2');
  await call('statsFlush');
  var sk = Object.keys(store['stats/demo'] || {}), srec = sk.length ? store['stats/demo'][sk[0]] : null;
  check(okP && okD && sk.length === 1 && /^\d{4}-\d{2}-ios1$/.test(sk[0]) && srec.items.f1_bb2.ms === 120000 && srec.items.f1_bb2.n === 1 && srec.since > 0,
    'stats: 2 min of Breaking Bad and its end are in the iPhone\'s month record (' + sk.join(', ') + ')');
  var sp = await call('statsFresh', 'demo', progress);
  check(!!sp && sp.row === 'Statisticile tale' && sp.tabs[1].label === 'Tot timpul' && sp.tiles.length >= 4 && sp.tiles[1].big !== '—',
    'stats: the row for "Pentru tine": ' + (sp ? sp.tiles.map(function (t) { return t.kicker + ' ' + t.big; }).join(' | ') : 'none'));
  var all = sp && sp.panels.all;
  check(!!all && all.nums.length === 4 && all.top[0].name === 'Breaking Bad' && /h|min/.test(all.nums[0].value) && all.hour.bars.length === 24 && /din .* până azi/.test(all.note),
    'stats: the "Tot timpul" panel: ' + (all ? all.nums.map(function (n) { return n.value + ' ' + n.label; }).join(', ') + '; nr. 1 ' + all.top[0].name + '; ' + all.note : 'none'));
  check(!!sp && (sp.panels.month.empty ? /Nimic văzut în/.test(sp.panels.month.empty) : sp.panels.month.nums.length === 4), 'stats: last month\'s panel (' + (sp && (sp.panels.month.empty || sp.panels.month.nums[0].value)) + ')');
  var cachedP = await call('statsCached', 'demo', progress);
  check(!!cachedP && cachedP.tiles[1].big === sp.tiles[1].big, 'stats: shown at once next time from what was read');
  // "Caută": the stick at once, TMDB's titles not on the stick, kept answers, the service, the popular ones, the last searches
  var ss = await call('searchStick', 'brea');
  check(ss.length === 1 && ss[0].key === 'show:breaking-bad' && ss[0].sub === 'Serial · 2008', 'search: the stick answers ' + JSON.stringify(ss));
  check((await call('searchCached', 'demo', 'better')) === null, 'search: nothing kept before TMDB was asked');
  var sn = await call('searchNet', 'demo', 'better');
  check(sn.items.length === 1 && sn.items[0].name === 'Better Call Saul' && sn.items[0].ui.sub === 'Serial · 2015' && !sn.note, 'search: TMDB, no people: ' + sn.items.map(function (c) { return c.name + ' / ' + c.ui.sub; }).join(', '));
  var sb = await call('searchNet', 'demo', 'breaking');
  check(sb.items.length === 0 && /Nimic găsit cu „breaking”/.test(sb.empty), 'search: a title on the stick is not listed as missing (' + sb.empty + ')');
  var sw = await call('searchWhere', 'demo', sn.items[0].id);
  check(sw && sw.name === 'Netflix' && /^#/.test(sw.color), 'search: the service in Romania ' + JSON.stringify(sw));
  var sc = await call('searchCached', 'demo', 'better ');
  check(sc && sc.items[0].ui.prov && sc.items[0].ui.prov.name === 'Netflix', 'search: kept, with the service, for the same text');
  var from = await call('fromFor', sn.items[0], null, null, 'better');
  check(from && from.t === 'search' && from.name === 'better', 'search: an add counts as found by the text');
  var pop = await call('searchPopular', 'demo');
  check(pop.length === 1 && pop[0].name === 'Interstellar', 'search: popular titles, without the ones on the stick (' + pop.map(function (c) { return c.name; }).join(', ') + ')');
  await call('searchRemember', 'demo', 'better'); var rc = await call('searchRemember', 'demo', 'Breaking ');
  check(JSON.stringify(await call('searchRecent', 'demo')) === JSON.stringify(rc) && rc.join('|') === 'Breaking|better', 'search: the last searches ' + JSON.stringify(rc));
  check(!logs.some(function (l) { return /TypeError|ReferenceError/.test(l); }), 'no script errors in the log' + (logs.length ? ' (' + logs.length + ' lines)' : ''));
  fx.tmdbServer.close(); fx.aniServer.close();
  console.log(failed ? failed + ' of ' + step + ' checks failed' : 'all ' + step + ' checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });
