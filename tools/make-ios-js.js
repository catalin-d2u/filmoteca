#!/usr/bin/env node
/* Builds ios/App/Resources/filmoteca-web.js: tools/ios-js/prelude.js, then the TV's own files for "Pentru tine", "Lista
 * mea" and "Descoperă" (the rules in core/src, the data side in webos/app/js), run by the iOS app in JavaScriptCore.
 * Run after changing any of them: node tools/make-ios-js.js   (--check: fails when the file is not up to date; CI) */
'use strict';
var fs = require('fs'), path = require('path');
var root = path.join(__dirname, '..');
var parts = ['tools/ios-js/prelude.js', 'core/src/sha256.js', 'core/src/store.js', 'core/src/recs.js', 'core/src/discover.js', 'core/src/cinema.js', 'core/src/stats.js', 'core/src/search.js',
  'webos/app/js/i18n.js', 'webos/app/js/recs.js', 'webos/app/js/discover.js', 'webos/app/js/cinema.js', 'webos/app/js/stats.js', 'webos/app/js/search.js', 'tools/ios-js/after.js'];
var out = '/* made by tools/make-ios-js.js from ' + parts.join(', ') + ': do not edit here */\n' +
  parts.map(function (p) { return '\n// ===== ' + p + '\n' + fs.readFileSync(path.join(root, p), 'utf8'); }).join('');
var file = path.join(root, 'ios/App/Resources/filmoteca-web.js');
if (process.argv.indexOf('--check') >= 0) {
  var have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (have !== out) { console.error('ios/App/Resources/filmoteca-web.js is not up to date: run node tools/make-ios-js.js'); process.exit(1); }
  console.log('filmoteca-web.js is up to date');
} else { fs.writeFileSync(file, out); console.log('wrote ios/App/Resources/filmoteca-web.js (' + out.length + ' bytes)'); }
