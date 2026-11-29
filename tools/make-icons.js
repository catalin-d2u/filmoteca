#!/usr/bin/env node
/* Draws the app icons from tools/icon.svg with the Chromium that Playwright uses:
 *   iOS   ios/App/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png  (1024 x 1024, opaque)
 *   webOS webos/app/img/icon.png (80 x 80) and webos/app/img/largeIcon.png (130 x 130)
 *   webOS webos/app/img/splash.png (1920 x 1080): the launch screen (appinfo.json splashBackground) that the TV shows instead
 *         of its spinning dots; index.html paints the same picture first and fades it into "Cine se uită?"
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
    // the launch screen: dark like the app, the rounded icon in the middle and the name under it (variant A, 2026-11-29)
    var sp = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await sp.setContent('<html><body style="margin:0;width:1920px;height:1080px;background:#0b0d12;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:Inter,\'Segoe UI\',Roboto,Arial,sans-serif">' +
      '<div style="width:300px;height:300px;border-radius:59px;overflow:hidden;box-shadow:0 30px 60px rgba(0,0,0,.6)">' + svg.replace('<svg ', '<svg width="300" height="300" ') + '</div>' +
      '<div style="margin-top:48px;font-size:92px;font-weight:800;letter-spacing:1px;color:#F5A93A">Filmoteca</div></body></html>');
    await sp.screenshot({ path: path.join(root, 'webos/app/img/splash.png') });
    await sp.close();
    console.log('wrote webos/app/img/splash.png (1920 x 1080)');
  } finally { await browser.close(); }
})().catch(function (e) { console.error(e); process.exit(1); });
