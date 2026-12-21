/* Cozy touches: the greeting by the hour and the pause screen's messages (tags, {name}, no repeat). */
var test = require('node:test'), assert = require('assert');
var C = require('../src').cozy;

function at(y, mo, d, h, mi) { return new Date(y, mo - 1, d, h, mi || 0); }

test('greeting follows the hour (05-11 morning, 12-17 day, 18-22 evening, 23-04 night)', function () {
  assert.strictEqual(C.greeting(at(2026, 12, 21, 4, 59)), 'night');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 5, 0)), 'morning');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 11, 59)), 'morning');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 12, 0)), 'day');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 17, 59)), 'day');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 18, 0)), 'evening');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 22, 59)), 'evening');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 23, 0)), 'night');
  assert.strictEqual(C.greeting(at(2026, 12, 21, 0, 30)), 'night');
});

test('hhmm pads hours and minutes', function () {
  assert.strictEqual(C.hhmm(at(2026, 1, 2, 7, 5)), '07:05');
  assert.strictEqual(C.hhmm(at(2026, 1, 2, 21, 47)), '21:47');
});

test('tags: time of day only', function () {
  assert.ok(C.fits('any', at(2026, 7, 1, 3)));
  assert.ok(C.fits('morning', at(2026, 7, 1, 5)) && C.fits('morning', at(2026, 7, 1, 11, 59)) && !C.fits('morning', at(2026, 7, 1, 12)) && !C.fits('morning', at(2026, 7, 1, 4, 59)));
  assert.ok(C.fits('noon', at(2026, 7, 1, 11)) && C.fits('noon', at(2026, 7, 1, 14, 59)) && !C.fits('noon', at(2026, 7, 1, 15)) && !C.fits('noon', at(2026, 7, 1, 10, 59)));
  assert.ok(!C.fits('day', at(2026, 7, 1, 12)));
  assert.ok(C.fits('eve', at(2026, 7, 1, 18)) && C.fits('eve', at(2026, 7, 1, 22, 59)) && !C.fits('eve', at(2026, 7, 1, 23)));
  assert.ok(C.fits('night', at(2026, 7, 1, 23)) && C.fits('night', at(2026, 7, 1, 4, 59)) && !C.fits('night', at(2026, 7, 1, 5)));
  ['treats', 'xmas', 'newyear', 'winter'].forEach(function (t) { assert.ok(!C.fits(t, at(2026, 12, 25, 12)), t + ': generic messages only (the user, 2026-12-21)'); });
  assert.ok(!C.fits('nonsense', at(2027, 1, 10, 12)));
});

var LIST = [['{name}, ia-ți un ceai.', 'any'], ['Pauză de pop-corn?', 'any'], ['E târziu, {name}.', 'night'], ['Seară bună.', 'eve']];

test('only messages that fit the moment, with the name put in', function () {
  var seen = {};
  for (var i = 0; i < 50; i++) { var m = C.pausePick(LIST, at(2026, 7, 1, 20), 'Cătălin', null, i / 50); seen[m.text] = true; }
  assert.deepStrictEqual(Object.keys(seen).sort(), ['Cătălin, ia-ți un ceai.', 'Pauză de pop-corn?', 'Seară bună.']);
  var n = C.pausePick(LIST, at(2026, 7, 1, 23, 30), 'Ana', null, 0.99);
  assert.strictEqual(n.raw, 'E târziu, {name}.'); assert.strictEqual(n.text, 'E târziu, Ana.');
});

test('never the same message twice in a row', function () {
  var last = null;
  for (var i = 0; i < 200; i++) {
    var m = C.pausePick(LIST, at(2026, 7, 1, 20), 'Cătălin', last, (i * 0.37) % 1);
    assert.notStrictEqual(m.raw, last); last = m.raw;
  }
  // a list with one message that fits: none rather than a repeat
  assert.strictEqual(C.pausePick([['Doar unul.', 'any']], at(2026, 7, 1, 20), 'X', 'Doar unul.', 0.5), null);
});

test('no name: the messages with {name} are left out', function () {
  for (var i = 0; i < 20; i++) {
    var m = C.pausePick(LIST, at(2026, 7, 1, 20), '  ', null, i / 20);
    assert.ok(m.raw.indexOf('{name}') < 0, m.raw);
  }
  assert.strictEqual(C.pausePick([['{name}!', 'any']], at(2026, 7, 1, 20), undefined, null, 0), null);
});

test('empty or missing list: nothing', function () {
  assert.strictEqual(C.pausePick([], at(2026, 12, 25, 20), 'Ana', null, 0), null);
  assert.strictEqual(C.pausePick(null, at(2026, 12, 25, 20), 'Ana', null, 0), null);
});

test('the TV texts: every message has a known tag and none is about winter or a holiday', function () {
  var src = require('fs').readFileSync(require('path').join(__dirname, '../../webos/app/js/i18n.js'), 'utf8');
  global.window = {}; global.document = { documentElement: {} }; global.localStorage = { getItem: function () { return null; } };
  var RO, EN;
  (function () { eval(src + '\nRO_ = RO; EN_ = EN;'); }).call(global);   // eslint-disable-line no-eval
  RO = global.RO_; EN = global.EN_;
  [RO, EN].forEach(function (L) {
    assert.ok(L.pauseMsgs.length >= 15, L.pauseMsgs.length);
    L.pauseMsgs.forEach(function (m) {
      assert.ok(['any', 'morning', 'noon', 'eve', 'night'].indexOf(m[1]) >= 0, m[1]);
      assert.ok(!/frig|cold|ninge|snow|crăciun|christmas|cozonac|cake|la mulți ani|new year/i.test(m[0]), m[0]);
      assert.ok(!/episod/i.test(m[0]), 'fits films too: ' + m[0]);
    });
    ['greet_morning', 'greet_day', 'greet_evening', 'greet_night', 'pauseEndsAt'].forEach(function (k) { assert.ok(L[k], k); });
  });
  assert.strictEqual(RO.pauseMsgs.length, EN.pauseMsgs.length);
});
