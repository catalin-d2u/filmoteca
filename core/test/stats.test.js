/* "Statisticile tale": the watch log on a shared stick and the numbers worked out from it and from older progress. */
var test = require('node:test'), assert = require('assert');
var core = require('../src'), MemShare = require('./memfs.js'), St = core.stats;

function at(y, m, d, h, min) { return new Date(y, m - 1, d, h || 0, min || 0).getTime(); }
function hlcAt(ms, dev) { return core.store.formatHlc ? core.store.formatHlc(ms, 0, dev) : String(ms).padStart(15, '0') + '-0000-' + dev; }
var FILES = [
  { itemId: 'e1', path: 'Seriale/Proba/Season 1/Proba.S01E01.mkv', size: 1 },
  { itemId: 'e2', path: 'Seriale/Proba/Season 1/Proba.S01E02.mkv', size: 1 },
  { itemId: 'm1', path: 'Filme/Dune (2021)/Dune (2021).mkv', size: 1 }
];
var lib = core.library.build(FILES, {});
var showKey = lib.byItem.e1.titleKey, movieKey = lib.byItem.m1.titleKey;
function info(id) { var e = lib.byItem[id]; return { itemId: id, titleKey: e.titleKey, title: lib.titles[e.titleKey].title, kind: e.kind }; }
function device(share, name, since, clock) {
  var saved = null, store = new core.store.Store(share.view(name), 'HouseholdPlayer', new core.store.Hlc(name, function () { return clock.t; }));
  var deps = { store: store, device: name, since: since, now: function () { return clock.t; }, load: function () { return saved; }, save: function (s) { saved = JSON.parse(JSON.stringify(s)); } };
  return { store: store, log: new St.Log(deps), deps: deps, saved: function () { return saved; } };
}
function play(log, pid, id, from, ms) { for (var t = 0; t < ms; t += 1000) log.add(pid, info(id), 1000, from + t); }

test('stats: the log adds playback per month and the numbers come out of it', function () {
  var share = new MemShare(), clock = { t: at(2026, 11, 29, 21) }, tv = device(share, 'tv1', at(2026, 11, 1), clock);
  play(tv.log, 'ana1', 'e1', at(2026, 11, 29, 21), 20 * 60000); tv.log.done('ana1', info('e1'), at(2026, 11, 29, 21, 20));
  play(tv.log, 'ana1', 'e2', at(2026, 11, 29, 21, 30), 20 * 60000); tv.log.done('ana1', info('e2'), at(2026, 11, 29, 21, 50));
  play(tv.log, 'ana1', 'm1', at(2026, 12, 2, 20), 30 * 60000); tv.log.done('ana1', info('m1'), at(2026, 12, 2, 20, 30));
  return tv.log.flush().then(function (n) {
    assert.strictEqual(n, 2);   // November and December
    assert.strictEqual(tv.log.pending(), 0);
    return tv.store.getAll(St.collectionFor('ana1'));
  }).then(function (logs) {
    var nov = St.compute({ logs: logs, progress: {}, lib: lib, period: '2026-11', genresOf: function (k) { return k === showKey ? ['Dramă'] : ['SF']; } });
    assert.strictEqual(nov.totalMs, 40 * 60000);
    assert.strictEqual(nov.episodes, 2); assert.strictEqual(nov.movies, 0); assert.strictEqual(nov.titles, 1);
    assert.strictEqual(nov.top[0].name, 'Proba');
    assert.deepStrictEqual(nov.genres, [{ name: 'Dramă', pct: 100 }]);
    assert.strictEqual(nov.bestHour, 21);
    assert.deepStrictEqual(nov.binge, { date: '2026-11-29', n: 2, films: 0, ms: 40 * 60000 });
    assert.strictEqual(nov.weekday, 0);   // 29 November 2026 is a Sunday
    var all = St.compute({ logs: logs, progress: {}, lib: lib, period: 'all' });
    assert.strictEqual(all.totalMs, 70 * 60000); assert.strictEqual(all.movies, 1); assert.strictEqual(all.titles, 2);
    assert.strictEqual(all.top[0].key, showKey); assert.strictEqual(all.top[1].key, movieKey);
  });
});

test('stats: a batch sent again after a lost answer is not counted twice; a later flush adds to the month', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 3, 22) }, tv = device(share, 'tv1', at(2026, 12, 1), clock);
  play(tv.log, 'ana1', 'e1', at(2026, 12, 3, 22), 60000);
  var b = tv.log.batches[0];
  return tv.log._write(b).then(function () { return tv.log.flush(); })   // written, the answer "lost", sent again
    .then(function () { play(tv.log, 'ana1', 'e1', at(2026, 12, 3, 22, 5), 60000); return tv.log.flush(); })
    .then(function () { return tv.store.getAll(St.collectionFor('ana1')); })
    .then(function (logs) {
      var r = logs['2026-12-tv1'];
      assert.strictEqual(r.items.e1.ms, 120000);
      assert.strictEqual(r.hours[22], 120000);
      assert.strictEqual(r.days['03'].ms, 120000);
    });
});

test('stats: what was not written yet survives a restart and is written later; offline keeps it', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 4, 20) }, tv = device(share, 'tv1', at(2026, 12, 1), clock);
  play(tv.log, 'ana1', 'e2', at(2026, 12, 4, 20), 5000);
  tv.store.a.online = false;
  return tv.log.flush().then(function () { assert.fail('should fail offline'); }, function () {
    assert.strictEqual(tv.log.pending(), 1);
    var again = new St.Log(tv.deps);   // the app restarted
    assert.strictEqual(again.pending(), 1);
    tv.store.a.online = true;
    return again.flush();
  }).then(function () { return tv.store.getAll(St.collectionFor('ana1')); }).then(function (logs) {
    assert.strictEqual(logs['2026-12-tv1'].items.e2.ms, 5000);
  });
});

test('stats: two devices keep their own month records and both count', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 4, 20) };
  var tv = device(share, 'tv1', at(2026, 12, 1), clock), ph = device(share, 'ip1', at(2026, 12, 2), clock);
  play(tv.log, 'ana1', 'e1', at(2026, 12, 4, 20), 10000); play(ph.log, 'ana1', 'e1', at(2026, 12, 4, 20), 7000);
  return Promise.all([tv.log.flush(), ph.log.flush()]).then(function () { return tv.store.getAll(St.collectionFor('ana1')); }).then(function (logs) {
    assert.deepStrictEqual(Object.keys(logs).sort(), ['2026-12-ip1', '2026-12-tv1']);
    assert.strictEqual(St.compute({ logs: logs, lib: lib, period: '2026-12' }).totalMs, 17000);
  });
});

test('stats: progress from before a device kept a log is an estimate; after it, only the log counts', function () {
  var since = at(2026, 12, 1);
  var logs = { '2026-12-tv1': { v: 1, month: '2026-12', device: 'tv1', since: since, run: since, applied: 1, items: { e2: { ms: 600000, n: 1, tk: showKey, k: 'show' } }, hours: [], days: { '02': { ms: 600000, n: 1 } } } };
  var progress = {
    e1: { itemId: 'e1', watched: true, positionMs: 1400000, durationMs: 1440000, hlc: hlcAt(at(2026, 11, 25, 21), 'tv1') },   // before the log: counted whole
    e2: { itemId: 'e2', watched: true, positionMs: 1400000, durationMs: 1440000, hlc: hlcAt(at(2026, 12, 2, 21), 'tv1') },    // in the log already
    m1: { itemId: 'm1', watched: false, positionMs: 1800000, durationMs: 9000000, hlc: hlcAt(at(2026, 12, 3, 19), 'ip1') }     // a device with no log yet
  };
  var nov = St.compute({ logs: logs, progress: progress, lib: lib, period: '2026-11' });
  assert.strictEqual(nov.totalMs, 1440000); assert.strictEqual(nov.episodes, 1); assert.strictEqual(nov.bestHour, 21);   // a tie (20–22 and 21–23): the window starting at the busy hour
  var dec = St.compute({ logs: logs, progress: progress, lib: lib, period: '2026-12' });
  assert.strictEqual(dec.totalMs, 600000 + 1800000); assert.strictEqual(dec.episodes, 1); assert.strictEqual(dec.movies, 0);
  var all = St.compute({ logs: logs, progress: progress, lib: lib, period: 'all' });
  assert.strictEqual(all.totalMs, 1440000 + 600000 + 1800000);
  assert.strictEqual(all.since, at(2026, 11, 25, 21));
  assert.strictEqual(all.seasons, 1);   // both episodes of season 1 watched, the last one in December
  assert.strictEqual(all.estimated, true); assert.strictEqual(St.compute({ logs: logs, progress: {}, lib: lib, period: 'all' }).estimated, false);
  assert.strictEqual(St.compute({ logs: logs, progress: progress, lib: lib, period: '2026-11' }).seasons, 0);
});

test('stats: nothing watched gives an empty answer; text helpers', function () {
  var r = St.compute({ logs: {}, progress: {}, lib: lib, period: 'all' });
  assert.strictEqual(r.empty, true); assert.strictEqual(r.totalMs, 0); assert.strictEqual(r.bestHour, -1); assert.strictEqual(r.binge, null);
  assert.strictEqual(St.duration(0), '0 min'); assert.strictEqual(St.duration(45 * 60000), '45 min');
  assert.strictEqual(St.duration(23 * 3600000 + 40 * 60000), '23 h 40 min'); assert.strictEqual(St.duration(2 * 3600000), '2 h');
  assert.strictEqual(St.hourRange(21), '21:00–23:00'); assert.strictEqual(St.hourRange(23), '23:00–01:00');
  assert.strictEqual(St.previousMonth(at(2026, 12, 5, 12)), '2026-11'); assert.strictEqual(St.previousMonth(at(2027, 1, 3, 12)), '2026-12');
  assert.strictEqual(St.previousMonth(at(2026, 3, 31, 12)), '2026-02');
});

test('stats: a step longer than a few seconds adds only the cap (a stalled player or a clock jump)', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 4, 20) }, tv = device(share, 'tv1', at(2026, 12, 1), clock);
  tv.log.add('ana1', info('e1'), 3600000, at(2026, 12, 4, 20));
  assert.strictEqual(tv.log.batches[0].items.e1.ms, St.MAX_STEP_MS);
});

test('stats: playback added after a lost answer is not lost with the batch that was already on the stick', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 5, 21) }, tv = device(share, 'tv1', at(2026, 12, 1), clock);
  var put = tv.store.put.bind(tv.store), lose = 1;
  tv.store.put = function () { return put.apply(null, arguments).then(function (r) { if (lose-- > 0) throw new Error('answer lost'); return r; }); };
  play(tv.log, 'ana1', 'e1', at(2026, 12, 5, 21), 1000);
  return tv.log.flush().then(function () { assert.fail('the answer was lost'); }, function () {
    play(tv.log, 'ana1', 'e1', at(2026, 12, 5, 21, 1), 2000); tv.log.done('ana1', info('e1'), at(2026, 12, 5, 21, 2));
    assert.strictEqual(tv.log.pending(), 2);
    assert.strictEqual(new St.Log(tv.deps).batches[0].tried, true);   // a restart keeps it closed too
    return tv.log.flush();
  }).then(function () { return tv.store.getAll(St.collectionFor('ana1')); }).then(function (logs) {
    var r = logs['2026-12-tv1'];
    assert.strictEqual(r.items.e1.ms, 3000); assert.strictEqual(r.items.e1.n, 1); assert.strictEqual(r.days['05'].n, 1);
  });
});

test('stats: what is added during a slow write is saved on the device at once', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 5, 21) }, tv = device(share, 'tv1', at(2026, 12, 1), clock);
  play(tv.log, 'ana1', 'e1', at(2026, 12, 5, 21), 1000);
  var first = tv.log.flush();
  play(tv.log, 'ana1', 'e2', at(2026, 12, 5, 21, 1), 1000);
  tv.log.flush();   // while the first write is still going
  assert.ok(tv.saved().batches.some(function (b) { return b.items.e2; }), 'the new batch is kept on the device');
  return first;
});

test('stats: one session over midnight at the end of the month goes into both months', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 1, 0, 30) }, tv = device(share, 'tv1', at(2026, 11, 1), clock);
  play(tv.log, 'ana1', 'm1', at(2026, 11, 30, 23, 50), 20 * 60000); tv.log.done('ana1', info('m1'), at(2026, 12, 1, 0, 10));
  return tv.log.flush().then(function () { return tv.store.getAll(St.collectionFor('ana1')); }).then(function (logs) {
    assert.strictEqual(logs['2026-11-tv1'].items.m1.ms, 10 * 60000); assert.strictEqual(logs['2026-12-tv1'].items.m1.ms, 10 * 60000);
    var dec = St.compute({ logs: logs, lib: lib, period: '2026-12' });
    assert.strictEqual(dec.movies, 1); assert.deepStrictEqual(dec.binge, { date: '2026-12-01', n: 1, films: 1, ms: 10 * 60000 });
    assert.strictEqual(St.compute({ logs: logs, lib: lib, period: '2026-11' }).movies, 0);
  });
});

test('stats: a device whose own storage was wiped starts a new run and its old batches still count', function () {
  var share = new MemShare(), clock = { t: at(2026, 12, 3, 20) }, tv = device(share, 'tv1', at(2026, 12, 1), clock);
  play(tv.log, 'ana1', 'e1', at(2026, 12, 3, 20), 5000);
  return tv.log.flush().then(function () {
    var fresh = device(share, 'tv1', at(2026, 12, 4), clock);   // same device id, new start time, batch ids from 1 again
    play(fresh.log, 'ana1', 'e1', at(2026, 12, 4, 20), 4000);
    return fresh.log.flush().then(function () { return fresh.store.getAll(St.collectionFor('ana1')); });
  }).then(function (logs) {
    var r = logs['2026-12-tv1'];
    assert.strictEqual(r.items.e1.ms, 9000); assert.strictEqual(r.since, at(2026, 12, 1)); assert.strictEqual(r.run, at(2026, 12, 4));
  });
});

test('stats: a season with one episode on the stick is not counted as finished; a broken day record is skipped', function () {
  var one = core.library.build([{ itemId: 'x1', path: 'Seriale/Solo/Season 1/Solo.S01E01.mkv', size: 1 }], {});
  var progress = { x1: { itemId: 'x1', watched: true, positionMs: 1, durationMs: 1, hlc: hlcAt(at(2026, 11, 3, 20), 'tv1') } };
  assert.strictEqual(St.seasonsDone(progress, one, 'all'), 0);
  var logs = { '2026-12-tv1': { v: 1, month: '2026-12', device: 'tv1', since: 1, run: 1, applied: 1, items: { e1: { ms: 1000, n: 0 } }, hours: [], days: { '02': null } } };
  assert.strictEqual(St.compute({ logs: logs, lib: lib, period: 'all' }).totalMs, 1000);
});

test('stats: the busiest day says episodes and films apart', function () {
  var logs = { '2026-12-tv1': { v: 1, month: '2026-12', device: 'tv1', since: 1, run: 1, applied: 1,
    items: { e1: { ms: 1000, n: 2 }, m1: { ms: 1000, n: 1 } }, hours: [], days: { '02': { ms: 2000, n: 3, f: 1 } } } };
  assert.deepStrictEqual(St.compute({ logs: logs, lib: lib, period: 'all' }).binge, { date: '2026-12-02', n: 3, films: 1, ms: 2000 });
});
