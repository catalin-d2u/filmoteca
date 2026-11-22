/* Posters, backdrops, descriptions and episode names from free sources that need no account or key:
 * TVmaze (series), AniList (anime), Apple iTunes Search and Wikipedia (films). Same rules and record
 * shape as the iOS app (ios/App/Sources/Metadata.swift), so a title looked up on one device is reused
 * by every other device through the shared "meta" collection on the stick. Only titles are sent to
 * these services; media and viewing history never leave the home network.
 * ES5 only: this file also runs in the TV's JS service on Node 12. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var sha = isNode ? require('./sha256') : g.HH.sha256;
  var RETRY_NONE_MS = 3 * 86400000;

  function newMeta(source, now) {
    return { v: 2, source: source, sourceId: null, name: null, year: null, overview: null, genres: [], poster: null, backdrop: null,
      isAnime: false, episodes: {}, absoluteOrder: [], link: null, malId: null, episodeCount: null, fetchedAt: now || Date.now() };
  }
  function stripHtml(s) {
    if (!s) return null;
    var t = String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    [['&amp;', '&'], ['&quot;', '"'], ['&#39;', "'"], ['&apos;', "'"], ['&lt;', '<'], ['&gt;', '>'], ['&nbsp;', ' ']].forEach(function (p) { t = t.split(p[0]).join(p[1]); });
    t = t.replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
    return t || null;
  }
  /** Search text and year from a library title: "Inception 2010" → ("Inception", 2010), dots and underscores become spaces. */
  function clean(title, year) {
    var q = String(title || ''), y = year || null, m = /\s*[\(\[]?((19|20)\d{2})[\)\]]?\s*$/.exec(q);
    if (m) { if (!y) y = +m[1]; q = q.slice(0, m.index); }
    q = q.replace(/[._]+/g, ' ').replace(/^\s+|\s+$/g, '');
    return { q: q || String(title || ''), year: y };
  }
  function yearOf(s) { var n = parseInt(String(s || '').slice(0, 4), 10); return isFinite(n) ? n : null; }
  function enc(s) { return encodeURIComponent(s); }

  // ---------- providers: pure parsers (tested with fixtures) ----------
  function pickShow(results, y) {
    var shows = (results || []).map(function (r) { return r && r.show; }).filter(Boolean);
    var byYear = y ? shows.filter(function (s) { return yearOf(s.premiered) === y; })[0] : null;
    return byYear || shows[0] || null;
  }
  function fromTvmaze(show, images, episodes, now) {
    var m = newMeta('tvmaze', now);
    m.sourceId = String(show.id); m.name = show.name || null; m.year = yearOf(show.premiered);
    m.overview = stripHtml(show.summary); m.genres = show.genres || []; m.isAnime = m.genres.indexOf('Anime') >= 0;
    m.poster = (show.image && show.image.original) || null; m.link = show.url || null;
    if (images) {
      var bgs = images.filter(function (i) { return i.type === 'background'; });
      var pick = bgs.filter(function (i) { return i.main === true; })[0] || bgs[0];
      m.backdrop = (pick && pick.resolutions && pick.resolutions.original && pick.resolutions.original.url) || null;
    }
    (episodes || []).forEach(function (e) {
      if (typeof e.season !== 'number' || typeof e.number !== 'number') return;
      var k = 's' + e.season + 'e' + e.number, ov = stripHtml(e.summary);
      m.episodes[k] = { name: e.name || null, still: (e.image && e.image.original) || null, overview: ov ? ov.slice(0, 320) : null, runtime: typeof e.runtime === 'number' ? e.runtime : null };
      m.absoluteOrder.push(k);
    });
    return m;
  }
  function fromAnilist(media, now) {
    if (!media || typeof media.id !== 'number') return null;
    var m = newMeta('anilist', now), t = media.title || {};
    m.sourceId = String(media.id); m.name = t.english || t.romaji || null; m.year = (media.startDate && media.startDate.year) || null;
    m.overview = stripHtml(media.description); m.genres = media.genres || []; m.isAnime = true;
    m.poster = (media.coverImage && media.coverImage.extraLarge) || null; m.backdrop = media.bannerImage || null; m.link = media.siteUrl || null;
    m.malId = typeof media.idMal === 'number' ? media.idMal : null; m.episodeCount = typeof media.episodes === 'number' ? media.episodes : null;
    return m;
  }
  function fromItunes(results, q, y, now) {
    results = results || []; if (!results.length) return null;
    var byYear = y ? results.filter(function (r) { return yearOf(r.releaseDate) === y; })[0] : null;
    var byName = results.filter(function (r) { return String(r.trackName || '').toLowerCase() === q.toLowerCase(); })[0];
    var r = byYear || byName || results[0];
    var m = newMeta('itunes', now);
    m.sourceId = r.trackId ? String(r.trackId) : null; m.name = r.trackName || null; m.year = yearOf(r.releaseDate);
    m.overview = r.longDescription || null; m.genres = r.primaryGenreName ? [r.primaryGenreName] : [];
    m.poster = r.artworkUrl100 ? String(r.artworkUrl100).replace('100x100bb', '600x900bb') : null; m.link = r.trackViewUrl || null;
    return m.poster ? m : null;
  }
  function fromWikipedia(o, y, now) {
    if (!o || o.type !== 'standard' || !o.originalimage || !o.originalimage.source) return null;
    var m = newMeta('wikipedia', now);
    m.name = o.title ? String(o.title).replace(/\s*\(.*\)$/, '') : null; m.year = y || null; m.overview = o.extract || null;
    m.poster = o.originalimage.source; m.link = (o.content_urls && o.content_urls.desktop && o.content_urls.desktop.page) || null;
    return m;
  }
  function wikiPath(s) { return encodeURIComponent(s.replace(/ /g, '_')).replace(/%28/g, '(').replace(/%29/g, ')').replace(/%27/g, "'"); }

  var ANILIST_QUERY = 'query($s:String,$y:Int){Media(search:$s,type:ANIME,seasonYear:$y){id idMal episodes siteUrl title{romaji english} coverImage{extraLarge} bannerImage description(asHtml:false) genres startDate{year}}}';

  /**
   * Looks a library title up. getJson(url, postBody) resolves the parsed JSON, or null for 404, and rejects
   * when the service cannot be reached (429/5xx/network). Resolves a meta object (source "none" when nothing
   * matched), or null when a service could not be reached, so the title is tried again next time.
   */
  function fetchTitle(t, getJson, now) {
    var c = clean(t.title, t.year), q = c.q, y = c.year;
    function tvmaze(yy, withImages) {
      return getJson('https://api.tvmaze.com/search/shows?q=' + enc(q)).then(function (arr) {
        var show = pickShow(arr, yy); if (!show || typeof show.id !== 'number') return null;
        var imgs = withImages ? getJson('https://api.tvmaze.com/shows/' + show.id + '/images').catch(function () { return null; }) : Promise.resolve(null);
        var eps = getJson('https://api.tvmaze.com/shows/' + show.id + '/episodes').catch(function () { return null; });
        return Promise.all([imgs, eps]).then(function (r) { return fromTvmaze(show, r[0], r[1], now); });
      });
    }
    function anilist(yy) {
      function run(y2) {
        var vars = { s: q }; if (y2) vars.y = y2;
        return getJson('https://graphql.anilist.co', JSON.stringify({ query: ANILIST_QUERY, variables: vars })).then(function (o) { return (o && o.data && o.data.Media) || null; });
      }
      return run(yy).then(function (media) { return media || !yy ? media : run(null); }).then(function (media) { return fromAnilist(media, now); });
    }
    function itunes() {
      return getJson('https://itunes.apple.com/search?term=' + enc(q) + '&media=movie&entity=movie&limit=15').then(function (o) { return fromItunes(o && o.results, q, y, now); });
    }
    function wikipedia() {
      var cands = (y ? [q + ' (' + y + ' film)'] : []).concat([q + ' (film)', q]);
      function next(i) {
        if (i >= cands.length) return Promise.resolve(null);
        return getJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + wikiPath(cands[i])).then(function (o) { return fromWikipedia(o, y, now) || next(i + 1); });
      }
      return next(0);
    }
    function firstOf(steps) {
      return steps.reduce(function (p, step) { return p.then(function (m) { return m || step(); }); }, Promise.resolve(null));
    }
    var chain;
    if (t.kind === 'movie') chain = firstOf([itunes, wikipedia]);
    else if (t.kind === 'anime') chain = firstOf([
      function () { return anilist(y).then(function (m) { if (!m) return null; return tvmaze(null, false).then(function (tv) { if (tv) { m.episodes = tv.episodes; m.absoluteOrder = tv.absoluteOrder; } return m; }, function () { return m; }); }); },
      function () { return tvmaze(y, true).then(function (m) { if (m) m.isAnime = true; return m; }); }]);
    else chain = firstOf([function () { return tvmaze(y, true).then(withMal); }, function () { return anilist(y); }]);
    // series that TVmaze calls anime also get their MyAnimeList id (for AniSkip intro times)
    function withMal(m) {
      if (!m || !m.isAnime || m.malId) return m;
      return anilist(m.year || y).then(function (a) { if (a) { m.malId = a.malId; m.episodeCount = a.episodeCount; } return m; }, function () { return m; });
    }
    return chain.then(function (m) { return m || newMeta('none', now); }, function () { return null; });
  }

  // ---------- sharing and lookups ----------
  function storeKey(titleKey) { return 'm' + sha.sha256Hex(titleKey).slice(0, 24); }
  /** File name of a cached picture in HouseholdPlayer/art on the stick (same as the iOS image cache). */
  function artName(url) { return sha.sha256Hex(url).slice(0, 32) + '.jpg'; }
  function toRecord(m, titleKey) { var r = {}; for (var k in m) if (m[k] !== null && m[k] !== undefined) r[k] = m[k]; r.titleKey = titleKey; return r; }
  function fromRecord(r) {
    if (!r || typeof r.titleKey !== 'string' || typeof r.source !== 'string') return null;
    var m = newMeta(r.source, r.fetchedAt);
    for (var k in m) if (r[k] !== undefined && r[k] !== null) m[k] = r[k];
    return m;
  }
  /** Titles to look up: never seen, "nothing found" more than three days ago, or anime looked up before MAL ids were kept. */
  function needsLookup(m, now) {
    return !m || (m.source === 'none' && (now || Date.now()) - m.fetchedAt > RETRY_NONE_MS) || (m.isAnime && !m.malId && (m.v || 1) < 2);
  }
  function usable(m) { return m && m.source !== 'none' ? m : null; }
  /** Episode data for a library entry: by season and number, else by absolute number (anime). */
  function episodeFor(m, entry) {
    if (!m || !entry || !m.episodes) return null;
    var p = entry.parsed || {}, eps = p.episodes, order = m.absoluteOrder || [];
    if (eps && m.episodes['s' + (p.season || 1) + 'e' + eps[0]]) return m.episodes['s' + (p.season || 1) + 'e' + eps[0]];
    if (p.absolute && p.absolute >= 1 && p.absolute <= order.length) return m.episodes[order[p.absolute - 1]] || null;
    if (eps && !p.season && eps[0] >= 1 && eps[0] <= order.length) return m.episodes[order[eps[0] - 1]] || null;
    return null;
  }
  /** Series that the metadata calls anime are listed under Anime. */
  function displayKind(t, m) { return t.kind === 'show' && m && m.isAnime ? 'anime' : t.kind; }
  function attribution(m) {
    return ({ tvmaze: 'Imagini și descrieri: TVmaze (CC BY-SA 4.0)', anilist: 'Imagini și descrieri: AniList', itunes: 'Imagine și descriere: Apple iTunes',
      wikipedia: 'Imagine și descriere: Wikipedia (CC BY-SA 4.0)' })[m && m.source] || '';
  }

  var api = { newMeta: newMeta, stripHtml: stripHtml, clean: clean, pickShow: pickShow, fromTvmaze: fromTvmaze, fromAnilist: fromAnilist, fromItunes: fromItunes,
    fromWikipedia: fromWikipedia, fetchTitle: fetchTitle, storeKey: storeKey, artName: artName, toRecord: toRecord, fromRecord: fromRecord,
    needsLookup: needsLookup, usable: usable, episodeFor: episodeFor, displayKind: displayKind, attribution: attribution };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.meta = api; }
})(this);
