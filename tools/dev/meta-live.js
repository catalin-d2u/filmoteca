/* Live check of the free artwork/metadata sources through the TV service code (runs on CI, which has internet):
 * artwork, first and last years, IMDb ids (TVmaze, Wikidata), then IMDb's ratings file for those ids.
 * Prints one line per title; exits 1 only if every lookup failed or the ratings file could not be read. */
'use strict';
process.env.HH_SERVICE_TEST = '1';
var H = require('../../webos/service/index.js').handlers;
var M = require('../../core/src').meta;
var titles = [{ kind: 'show', title: 'Bleach' }, { kind: 'show', title: 'Desperate Housewives' }, { kind: 'anime', title: 'Fairy Tail' },
  { kind: 'show', title: 'Breaking Bad' }, { kind: 'anime', title: 'One Piece' },
  { kind: 'movie', title: 'Inception', year: 2010 }, { kind: 'movie', title: 'Monster', year: 2004 }, { kind: 'movie', title: 'The Matrix', year: 1999 }];
var ok = 0, metas = [];
titles.reduce(function (p, t) {
  return p.then(function () {
    var t0 = Date.now();
    return H.metaFetch(t).then(function (r) {
      var m = r.meta; ok++; metas.push([t, m]);
      console.log('OK   ' + t.kind + ' ' + t.title + ' → ' + m.source + ' "' + m.name + '" ' + M.yearsLabel(m, t.year) + ' imdb=' + m.imdbId + ' poster=' + !!m.poster + ' backdrop=' + !!m.backdrop + ' episodes=' + m.absoluteOrder.length + ' malId=' + m.malId + ' count=' + m.episodeCount + ' (' + (Date.now() - t0) + ' ms)');
      var seg = m.imdbId && t.kind === 'show' ? H.segdb({ imdbId: m.imdbId, episodes: [[1, 1], [1, 2], [2, 1]] }).then(function (a) {
        console.log('     TheIntroDB/IntroDB ' + t.title + ': ' + JSON.stringify(a.found));
      }, function (e) { console.log('FAIL TheIntroDB/IntroDB ' + t.title + ': ' + e.message); }) : Promise.resolve();
      if (!m.malId) return seg;
      return seg.then(function () { return H.aniskip({ malId: m.malId, episodes: [1, 2, 3] }).then(function (a) {
        console.log('     AniSkip ' + t.title + ': ' + JSON.stringify(a.found));
      }, function (e) { console.log('FAIL AniSkip ' + t.title + ': ' + e.message); }); });
    }, function (e) { console.log('FAIL ' + t.kind + ' ' + t.title + ': ' + e.message); });
  });
}, Promise.resolve()).then(function () {
  console.log(ok + '/' + titles.length + ' lookups answered');
  var ids = M.imdbIds(metas.map(function (x) { return x[1]; }));
  return H.imdbRatings({ ids: ids }).then(function (r) {
    metas.forEach(function (x) { console.log('     IMDb ' + x[0].title + ' (' + (x[1].imdbId || 'no id') + '): ' + (M.ratingText(M.ratingFor({ values: r.values }, x[1])) || '—')); });
    console.log('IMDb ratings file: ' + Math.round(r.bytes / 1048576) + ' MB unpacked, read in ' + r.ms + ' ms, ' + Object.keys(r.values).filter(function (k) { return r.values[k]; }).length + '/' + ids.length + ' rated');
    return Object.keys(r.values).some(function (k) { return r.values[k]; });
  }, function (e) { console.log('FAIL IMDb ratings: ' + e.message); return false; });
}).then(function (rated) { process.exit(ok && rated ? 0 : 1); });
