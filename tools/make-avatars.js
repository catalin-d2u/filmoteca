#!/usr/bin/env node
/* Draws the profile faces of core/src/avatars.js as transparent PNGs for the iPhone/iPad app, with the Chromium that
 * Playwright uses: ios/App/Resources/Assets.xcassets/Avatar-<id>.imageset/Avatar-<id>.png (480 × 480, enough for the
 * largest square, 150 pt at 3×). The app lays each one over the profile's colour, as the TV does with the SVG.
 * The pictures (2026-12-19, A.PICS) are not drawn: their squares in webos/app/img/av (tools/avatars/crop-avatars.py) are
 * copied as they are (Avatar-<id>.jpg, 480 × 480, their own background).
 * Run after changing a face or a picture: node tools/make-avatars.js */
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
      if (A.isPic(id)) {
        fs.copyFileSync(path.join(root, 'webos/app/img/av', id + '.jpg'), path.join(dir, name + '.jpg'));
        fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images: [{ filename: name + '.jpg', idiom: 'universal' }], info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
        console.log('copied ' + path.relative(root, path.join(dir, name + '.jpg')));
        if (A.WINTER.indexOf(id) >= 0) {   // its winter version (1 December – 15 January)
          var wn = name + '-winter', wdir = path.join(assets, wn + '.imageset');
          fs.mkdirSync(wdir, { recursive: true });
          fs.copyFileSync(path.join(root, 'webos/app/img/av', id + '-winter.jpg'), path.join(wdir, wn + '.jpg'));
          fs.writeFileSync(path.join(wdir, 'Contents.json'), JSON.stringify({ images: [{ filename: wn + '.jpg', idiom: 'universal' }], info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
          console.log('copied ' + path.relative(root, path.join(wdir, wn + '.jpg')));
        }
        continue;
      }
      await page.setContent('<html><body style="margin:0;background:transparent">' + A.svg(id).replace('<svg ', '<svg width="' + SIZE + '" height="' + SIZE + '" ') + '</body></html>');
      await page.screenshot({ path: path.join(dir, name + '.png'), omitBackground: true, clip: { x: 0, y: 0, width: SIZE, height: SIZE } });
      fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images: [{ filename: name + '.png', idiom: 'universal' }], info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
      console.log('wrote ' + path.relative(root, path.join(dir, name + '.png')));
    }
  } finally { await browser.close(); }
})().catch(function (e) { console.error(e); process.exit(1); });
