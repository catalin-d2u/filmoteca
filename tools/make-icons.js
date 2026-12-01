#!/usr/bin/env node
/* Draws the app icons from tools/icon.svg with the Chromium that Playwright uses:
 *   iOS   ios/App/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png  (1024 x 1024, opaque)
 *   webOS webos/app/img/icon.png (80 x 80) and webos/app/img/largeIcon.png (130 x 130)
 *   webOS webos/app/img/splash.png (1920 x 1080): the launch screen (appinfo.json splashBackground) that the TV shows instead
 *         of its spinning dots; the first screen then appears at once, with no entrance animation
 *   iOS   ios/App/Resources/Assets.xcassets/LaunchLogo.imageset (300 x 250 pt, @2x and @3x, transparent): the same icon and
 *         name at half the TV's size, centred by iOS on the launch screen (Info.plist UILaunchScreen) and again by the
 *         app's LaunchIntro, which zooms through the play sign like the TV (no sound on iOS)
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
    // the launch screen: dark like the app, the rounded icon in the middle and the name under it (variant A, 2026-11-29).
    // Fixed places (icon 300 px at 810,310): webos/app/css/app.css #intro cuts its hole through the play sign right there.
    var sp = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await sp.setContent('<html><body style="margin:0;width:1920px;height:1080px;background:#0b0d12;position:relative;font-family:Inter,\'Segoe UI\',Roboto,Arial,sans-serif">' +
      '<div style="position:absolute;left:810px;top:310px;width:300px;height:300px;border-radius:59px;overflow:hidden;box-shadow:0 30px 60px rgba(0,0,0,.6)">' + svg.replace('<svg ', '<svg width="300" height="300" ') + '</div>' +
      '<div style="position:absolute;left:0;right:0;top:658px;text-align:center;font-size:92px;line-height:111px;font-weight:800;letter-spacing:1px;color:#F5A93A">Filmoteca</div></body></html>');
    await sp.screenshot({ path: path.join(root, 'webos/app/img/splash.png') });
    await sp.close();
    // the same picture inside a stylesheet that index.html loads before it paints, so the app's first frame already has it
    // (an image fetched on its own can arrive a frame late, and the screen blinked dark between the TV's picture and ours)
    fs.writeFileSync(path.join(root, 'webos/app/css/intro.css'), '/* made by tools/make-icons.js: img/splash.png, for #intro (see app.css) */\n#intro { background: url(data:image/png;base64,' +
      fs.readFileSync(path.join(root, 'webos/app/img/splash.png')).toString('base64') + ') 0 0 / 1920px 1080px no-repeat; }\n');
    console.log('wrote webos/app/img/splash.png (1920 x 1080)');
    // iOS: icon 150 pt at (75, 20), name under it; LaunchIntro.swift cuts its hole through the play sign at these places
    var dir = path.join(root, 'ios/App/Resources/Assets.xcassets/LaunchLogo.imageset');
    fs.mkdirSync(dir, { recursive: true });
    for (var sc of [2, 3]) {
      var lp = await browser.newPage({ viewport: { width: 300, height: 250 }, deviceScaleFactor: sc });
      await lp.setContent('<html><body style="margin:0;width:300px;height:250px;background:transparent;position:relative;font-family:Inter,\'Segoe UI\',Roboto,Arial,sans-serif">' +
        '<div style="position:absolute;left:75px;top:20px;width:150px;height:150px;border-radius:29.5px;overflow:hidden;box-shadow:0 15px 30px rgba(0,0,0,.6)">' + svg.replace('<svg ', '<svg width="150" height="150" ') + '</div>' +
        '<div style="position:absolute;left:0;right:0;top:194px;text-align:center;font-size:46px;line-height:55.5px;font-weight:800;letter-spacing:.5px;color:#F5A93A">Filmoteca</div></body></html>');
      await lp.screenshot({ path: path.join(dir, 'LaunchLogo@' + sc + 'x.png'), omitBackground: true });
      await lp.close();
    }
    fs.writeFileSync(path.join(dir, 'Contents.json'), JSON.stringify({ images: [{ idiom: 'universal', scale: '1x' },
      { idiom: 'universal', filename: 'LaunchLogo@2x.png', scale: '2x' }, { idiom: 'universal', filename: 'LaunchLogo@3x.png', scale: '3x' }],
      info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
    console.log('wrote ios LaunchLogo (300 x 250 pt)');
  } finally { await browser.close(); }
})().catch(function (e) { console.error(e); process.exit(1); });
