#!/usr/bin/env node
/* Draws the app icons from tools/icon.svg with the Chromium that Playwright uses:
 *   iOS   ios/App/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png  (1024 x 1024, opaque)
 *   webOS webos/app/img/icon.png (80 x 80) and webos/app/img/largeIcon.png (130 x 130)
 * Run: node tools/make-icons.js */
'use strict';
var fs = require('fs'), path = require('path');
var { chromium } = require('playwright');
var root = path.join(__dirname, '..'), svg = fs.readFileSync(path.join(__dirname, 'icon.svg'), 'utf8');
var out = [
  [1024, 'ios/App/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png'],
  [130, 'webos/app/img/largeIcon.png'],
  [80, 'webos/app/img/icon.png']
];
(async function () {
  var browser = await chromium.launch();
  try {
    for (var i = 0; i < out.length; i++) {
      var size = out[i][0], file = path.join(root, out[i][1]);
      var page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent('<html><body style="margin:0;background:#E0701F">' + svg.replace('<svg ', '<svg width="' + size + '" height="' + size + '" ') + '</body></html>');
      await page.screenshot({ path: file, clip: { x: 0, y: 0, width: size, height: size } });   // opaque: the page has no transparency
      await page.close();
      console.log('wrote ' + out[i][1] + ' (' + size + ' px)');
    }
  } finally { await browser.close(); }
})().catch(function (e) { console.error(e); process.exit(1); });
