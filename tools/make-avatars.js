#!/usr/bin/env node
/* Draws the profile faces of core/src/avatars.js as transparent PNGs for the iPhone/iPad app, with the Chromium that
 * Playwright uses: ios/App/Resources/Assets.xcassets/Avatar-<id>.imageset/Avatar-<id>.png (480 × 480, enough for the
 * largest square, 150 pt at 3×). The app lays each one over the profile's colour, as the TV does with the SVG.
 * Run after changing a face: node tools/make-avatars.js */
'use strict';
var fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var A = require('../core/src/avatars');
var root = path.join(__dirname, '..'), assets = path.join(root, 'ios/App/Resources/Assets.xcassets'), SIZE = 480;
(async function () {
  var browser = await chromium.launch();
  try {
    var page = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 });
    for (var i = 0; i < A.IDS.length; i++) {
      var id = A.IDS[i], name = 'Avatar-' + id, dir = path.join(assets, name + '.imageset');
      fs.mkdirSync(dir, { recursive: true });
      await page.setContent('<html><body style="margin:0;background:transparent">' + A.svg(id).replace('<svg ', '<svg width="' + SIZE + '" height="' + SIZE + '" ') + '</body></html>');
      await page.screenshot({ path: path.join(dir, name + '.png'), omitBackground: true, clip: { x: 0, y: 0, width: SIZE, height: SIZE } });
      fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images: [{ filename: name + '.png', idiom: 'universal' }], info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
      console.log('wrote ' + path.relative(root, path.join(dir, name + '.png')));
    }
  } finally { await browser.close(); }
})().catch(function (e) { console.error(e); process.exit(1); });
