/* The keepAlive subscription holds a webOS activity while at least one app subscription is open. */
process.env.HH_SERVICE_TEST = '1';
var test = require('node:test'), assert = require('assert');
var svc = require('../index.js');

test('keepAlive: activity held while the app is subscribed, released when the last subscription ends', function () {
  var methods = {}, cancels = {}, created = 0, completed = 0;
  var fake = {
    register: function (name, fn, cancel) { methods[name] = fn; cancels[name] = cancel; },
    activityManager: { create: function (n, cb) { created++; cb({ name: n }); }, complete: function (a, cb) { completed++; cb && cb(); } }
  };
  svc.keepAlive(fake);
  var replies = [];
  function msg(token, sub) { return { uniqueToken: token, isSubscription: sub, respond: function (r) { replies.push(r); } }; }
  methods.keepAlive(msg('a', true)); methods.keepAlive(msg('b', true)); methods.keepAlive(msg('c', false));
  assert.strictEqual(created, 1);
  assert.deepStrictEqual(replies.map(function (r) { return r.subscribed; }), [true, true, false]);
  cancels.keepAlive(msg('a')); assert.strictEqual(completed, 0, 'one app still subscribed');
  cancels.keepAlive(msg('b')); assert.strictEqual(completed, 1);
  methods.keepAlive(msg('d', true)); assert.strictEqual(created, 2, 'a new subscription holds a new activity');
});
