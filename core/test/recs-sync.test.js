/* "Lista mea" and the "Nu mă interesează" records of the TV app (webos/app/js/recs.js) saved on a shared stick, with the
 * real store: quick presses on one TV, two TVs saving at the same moment, titles that arrive on the stick. */
var test = require('node:test'), assert = require('assert'), vm = require('vm'), fs = require('fs'), path = require('path');
var core = require('../src'), MemShare = require('./memfs.js');
var APP = fs.readFileSync(path.join(__dirname, '../../webos/app/js/recs.js'), 'utf8');

/** The share answers after `ms`, like a slow USB stick behind the router. */
function slow(view, ms) {
  var o = {};
  Object.keys(view).forEach(function (k) {
    if (typeof view[k] !== 'function') return;
    o[k] = function () { var a = arguments; return new Promise(function (r) { setTimeout(r, ms); }).then(function () { return view[k].apply(view, a); }); };
  });
  return o;
}
function tv(share, name, files) {
  var ls = {}, lib = core.library.build(files || [], {});
  var store = new core.store.Store(slow(share.view(name), 15), 'HouseholdPlayer', new core.store.Hlc(name));
  var ctx = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise,
    Data: { settings: { share: { host: 'x' } }, store: store, lib: function () { return lib; },
      lsGet: function (k, d) { return k in ls ? JSON.parse(ls[k]) : d; }, lsSet: function (k, v) { ls[k] = JSON.stringify(v); } },
    Meta: { get: function () { return null; } }, Player: { isOpen: function () { return false; } }, Luna: {}, Diag: { log: function () {} } };
  ctx.window = { HH: { recs: core.recs, store: core.store }, LANG: 'ro', Data: ctx.Data };
  vm.createContext(ctx);
  vm.runInContext(APP, ctx);
  return { Recs: ctx.window.Recs, store: store };
}
function names(rec) { return core.recs.listItems(rec).map(function (x) { return x.c.name; }).sort(); }
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var DUNE = { id: 'tmm1', name: 'Dune', year: 2021, type: 'movie' }, ARRIVAL = { id: 'tmm2', name: 'Arrival', year: 2016, type: 'movie' };

test('two quick presses on one TV keep both titles, here and on the stick', async function () {
  var a = tv(new MemShare(), 'tva');
  await Promise.all([a.Recs.addToList('p1', DUNE), a.Recs.addToList('p1', ARRIVAL)]);
  assert.deepStrictEqual(a.Recs.list('p1').map(function (x) { return x.c.name; }).sort(), ['Arrival', 'Dune']);
  assert.deepStrictEqual(names(await a.store.get('recs/p1', 'list')), ['Arrival', 'Dune']);
});

test('two TVs saving at the same moment: the stick gets both once a TV opens the tab again', async function () {
  var share = new MemShare(), a = tv(share, 'tva'), b = tv(share, 'tvb');
  await Promise.all([a.Recs.addToList('p1', DUNE), b.Recs.addToList('p1', ARRIVAL)]);
  await Promise.all([a.Recs.load('p1'), b.Recs.load('p1')]);
  await wait(200);
  assert.deepStrictEqual(names(await a.store.get('recs/p1', 'list')), ['Arrival', 'Dune']);
  var c = tv(share, 'tvc');
  await c.Recs.load('p1');
  assert.deepStrictEqual(c.Recs.list('p1').map(function (x) { return x.c.name; }).sort(), ['Arrival', 'Dune'], 'a third TV sees both');
});

test('a title removed on one TV stays removed when the other TV (which still had it) opens the tab', async function () {
  var share = new MemShare(), a = tv(share, 'tva'), b = tv(share, 'tvb');
  await a.Recs.addToList('p1', DUNE);
  await b.Recs.load('p1');
  assert.ok(b.Recs.inList('p1', 'tmm1'));
  await wait(5);
  await a.Recs.removeFromList('p1', 'tmm1');
  var b2 = tv(share, 'tvb2');
  await b2.Recs.load('p1');
  assert.ok(!b2.Recs.inList('p1', 'tmm1'));
});

test('two titles of the list arriving on the stick at once leave it once, both on the stick too', async function () {
  var files = [{ itemId: 'f1_a', path: 'Filme/Dune (2021).mkv', size: 1 }, { itemId: 'f1_b', path: 'Filme/Arrival (2016).mkv', size: 2 }];
  var share = new MemShare(), a = tv(share, 'tva', files);
  await a.Recs.addToList('p1', DUNE); await a.Recs.addToList('p1', ARRIVAL);
  assert.deepStrictEqual(a.Recs.arrived('p1').sort(), ['Arrival', 'Dune']);
  await wait(300);
  assert.deepStrictEqual(a.Recs.arrived('p1'), [], 'the toast is shown once');
  assert.deepStrictEqual(names(await a.store.get('recs/p1', 'list')), []);
  var b = tv(share, 'tvb', files);
  await b.Recs.load('p1');
  assert.deepStrictEqual(b.Recs.arrived('p1'), [], 'another TV does not show it again');
});
