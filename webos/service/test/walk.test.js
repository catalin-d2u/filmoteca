'use strict';
var test = require('node:test'), assert = require('node:assert');
var share = require('../lib/share');
var cfg = { host: 'h', share: 's' }, VID = /\.mkv$/i;
function fake(t, tree, bad) {
  var o = share.ops(cfg), was = o.list; t.after(function () { o.list = was; });
  o.list = function (c, d) { return bad.indexOf(d) >= 0 ? Promise.reject(new Error('STATUS_ACCESS_DENIED')) : Promise.resolve(tree[d] || []); };
}
function dir(n) { return { name: n, isDir: true }; }
function file(n) { return { name: n, isDir: false, size: 1 }; }
test('walk: one folder that does not answer is skipped and told, the others are read', async function (t) {
  fake(t, { '': [dir('Bad'), dir('[SubsPlease] Chainsaw Man [1080p]')], '[SubsPlease] Chainsaw Man [1080p]': [file('[SubsPlease] Chainsaw Man - 01 (1080p) [FE86A50F].mkv')] }, ['Bad']);
  var w = await share.walk(cfg, '', 8, 100, VID);
  assert.deepStrictEqual(w.failedDirs, ['Bad']); assert.strictEqual(w.files.length, 1);
});
test('walk: the top folder must answer, and four silent folders in a row stop the scan', async function (t) {
  fake(t, { '': ['a', 'b', 'c', 'd', 'e'].map(dir) }, ['a', 'b', 'c', 'd']);
  await assert.rejects(share.walk(cfg, '', 8, 100, VID));
  fake(t, {}, ['']); await assert.rejects(share.walk(cfg, '', 8, 100, VID));
});
