/* Live check of the free artwork/metadata sources through the TV service code (runs on CI, which has internet).
 * Prints one line per title; exits 1 only if every lookup failed. */
'use strict';
process.env.HH_SERVICE_TEST = '1';
var H = require('../../webos/service/index.js').handlers;
var titles = [{ kind: 'show', title: 'Bleach' }, { kind: 'show', title: 'Desperate Housewives' }, { kind: 'anime', title: 'Fairy Tail' },
  { kind: 'movie', title: 'Inception', year: 2010 }, { kind: 'movie', title: 'Monster', year: 2004 }];
var ok = 0;
titles.reduce(function (p, t) {
  return p.then(function () {
    var t0 = Date.now();
    return H.metaFetch(t).then(function (r) {
      var m = r.meta; ok++;
      console.log('OK   ' + t.kind + ' ' + t.title + ' → ' + m.source + ' "' + m.name + '" ' + (m.year || '') + ' poster=' + !!m.poster + ' backdrop=' + !!m.backdrop + ' episodes=' + m.absoluteOrder.length + ' malId=' + m.malId + ' count=' + m.episodeCount + ' (' + (Date.now() - t0) + ' ms)');
      if (!m.malId) return null;
      return H.aniskip({ malId: m.malId, episodes: [1, 2, 3] }).then(function (a) {
        console.log('     AniSkip ' + t.title + ': ' + JSON.stringify(a.found));
      }, function (e) { console.log('FAIL AniSkip ' + t.title + ': ' + e.message); });
    }, function (e) { console.log('FAIL ' + t.kind + ' ' + t.title + ': ' + e.message); });
  });
}, Promise.resolve()).then(function () { console.log(ok + '/' + titles.length + ' lookups answered'); process.exit(ok ? 0 : 1); });
