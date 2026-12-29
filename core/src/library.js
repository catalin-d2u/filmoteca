/* Library model: files -> items -> movies / shows / anime, with shared corrections and next episode.
 * An entry is one playable FILE (an edition), identified by itemId (content fingerprint).
 * A title (film or show) groups entries. Unmatched files stay browsable by filename. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var naming = isNode ? require('./naming') : g.HH.naming;

  /**
   * files: [{itemId, path, name?, size, dlna?:{url, objectId}, durationMs?}]
   * corrections: {itemId: {kind?, title?, year?, season?, episodes?, absolute?, tmdbId?}}
   * Returns {movies:[title], shows:[title], anime:[title], byItem:{itemId: entry}}
   * where title = {key, kind, title, year?, entries:[entry]} and entry has parse info.
   */
  function build(files, corrections) {
    corrections = corrections || {};
    var titles = {}, byItem = {}, series = naming.findSeries(files.map(function (f) { return f.path || f.name || ''; }));
    files.forEach(function (f) {
      if (byItem[f.itemId]) {                                                     // same content, second location
        var ex = byItem[f.itemId]; ex.locators.push(f);
        if (!ex.dlna && f.dlna) ex.dlna = f.dlna;
        if ((!ex.subs || !ex.subs.length) && f.subs) ex.subs = f.subs;
        return;
      }
      var p = naming.parse(f.path || f.name || '', series[f.path || f.name || '']);
      var c = corrections[f.itemId];
      if (c) for (var k in c) if (k !== 'itemId' && c[k] !== undefined && c[k] !== null && ['kind', 'title', 'year', 'season', 'episodes', 'absolute', 'tmdbId'].indexOf(k) >= 0) p[k] = c[k];
      var kind = p.kind === 'anime' ? 'anime' : (p.season || p.episodes || p.absolute) && p.kind !== 'movie' ? (p.kind === 'anime' ? 'anime' : 'show') : p.kind === 'show' ? 'show' : 'movie';
      var tkey = kind + ':' + naming.showKey(p.title) + (kind === 'movie' && p.year ? ':' + p.year : '');
      var entry = {};
      for (var fk in f) entry[fk] = f[fk];          // keep per-client fields such as dlna, subs and size
      entry.itemId = f.itemId; entry.locators = [f]; entry.parsed = p; entry.kind = kind; entry.titleKey = tkey; entry.corrected = !!c;
      entry.fileName = String(f.path || f.name || '').split(/[\\\/]/).pop(); entry.sortKey = sortKey(p); entry.durationMs = f.durationMs || null;
      byItem[f.itemId] = entry;
      var t = titles[tkey] || (titles[tkey] = { key: tkey, kind: kind, title: p.title, year: p.year || null, entries: [], tmdbId: p.tmdbId || null });
      t.entries.push(entry);
    });
    var out = { movies: [], shows: [], anime: [], byItem: byItem, titles: titles };
    Object.keys(titles).forEach(function (k) {
      var t = titles[k];
      t.entries.sort(function (a, b) { return a.sortKey - b.sortKey || (a.fileName < b.fileName ? -1 : 1); });
      (t.kind === 'movie' ? out.movies : t.kind === 'anime' ? out.anime : out.shows).push(t);
    });
    var coll = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator('ro') : null;   // one collator: localeCompare(…, 'ro') builds one per call
    [out.movies, out.shows, out.anime].forEach(function (list) { list.sort(function (a, b) { return coll ? coll.compare(a.title, b.title) : a.title.localeCompare(b.title); }); });
    return out;
  }
  function sortKey(p) {
    if (p.episodes) return (p.season || 0) * 100000 + p.episodes[0];
    if (p.absolute) return (p.season || 0) * 100000 + p.absolute;
    return 0;
  }
  /** Seasons of a show title: [{season, entries}] */
  function seasons(title) {
    var map = {};
    title.entries.forEach(function (e) { var s = e.parsed.season || (e.parsed.absolute ? 1 : 0); (map[s] = map[s] || []).push(e); });
    return Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (s) { return { season: s, entries: map[s] }; });
  }
  /** Next episode after itemId within its title; skips entries that repeat the same episode (other editions). */
  function nextEpisode(lib, itemId) {
    var e = lib.byItem[itemId]; if (!e || e.kind === 'movie') return null;
    var list = lib.titles[e.titleKey].entries, idx = list.indexOf(e);
    for (var i = idx + 1; i < list.length; i++) if (list[i].sortKey > e.sortKey + (e.parsed.episodes ? e.parsed.episodes.length - 1 : 0)) return list[i];
    return null;
  }
  /** The episode before this one ("Episodul anterior"): the closest earlier file of the same title, null on the first. */
  function previousEpisode(lib, itemId) {
    var e = lib.byItem[itemId]; if (!e || e.kind === 'movie') return null;
    var list = lib.titles[e.titleKey].entries, idx = list.indexOf(e);
    for (var i = idx - 1; i >= 0; i--) if (list[i].sortKey < e.sortKey) return list[i];
    return null;
  }
  /** Episode label: "S01E03", "S01E03–E04", "Ep. 12". */
  function episodeLabel(entry) {
    var p = entry.parsed;
    function two(n) { return n < 10 ? '0' + n : String(n); }
    if (p.episodes) return 'S' + two(p.season || 0) + 'E' + two(p.episodes[0]) + (p.episodes.length > 1 ? '–E' + two(p.episodes[p.episodes.length - 1]) : '');
    if (p.absolute) return 'Ep. ' + p.absolute;
    return entry.fileName;
  }
  var api = { build: build, seasons: seasons, nextEpisode: nextEpisode, previousEpisode: previousEpisode, episodeLabel: episodeLabel };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.library = api; }
})(this);
