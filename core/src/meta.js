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
  var VERSION = 3;   // 3: first and last year, still running, IMDb id

  function newMeta(source, now) {
    return { v: VERSION, source: source, sourceId: null, name: null, year: null, endYear: null, running: false, imdbId: null, overview: null, genres: [], poster: null, backdrop: null,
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
  function imdbId(s) { return typeof s === 'string' && /^tt\d{7,10}$/.test(s) ? s : null; }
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
    m.running = show.status === 'Running';
    m.imdbId = imdbId(show.externals && show.externals.imdb);
    // last year: the last regular episode's (TVmaze's "ended" can be a later special or film, Breaking Bad 2019)
    var lastAired = null;
    (episodes || []).forEach(function (e) { var y = typeof e.season === 'number' && typeof e.number === 'number' ? yearOf(e.airdate) : null; if (y && (!lastAired || y > lastAired)) lastAired = y; });
    m.endYear = show.status === 'Ended' ? lastAired || yearOf(show.ended) : null;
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
    m.running = media.status === 'RELEASING'; m.endYear = media.status === 'FINISHED' ? (media.endDate && media.endDate.year) || null : null;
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
  /** Wikidata item of a Wikipedia summary when it is about a film (from that year, give or take one). */
  function filmItem(o, y) {
    if (!o || o.type !== 'standard' || !/^Q\d+$/.test(o.wikibase_item || '') || !/film/i.test(o.description || '')) return null;
    var dy = /\b(19|20)\d{2}\b/.exec(o.description || '');
    return !y || !dy || Math.abs(+dy[0] - y) <= 1 ? o.wikibase_item : null;
  }
  /** IMDb id from a Wikidata wbgetclaims answer for property P345. */
  function imdbFromClaims(o) {
    var c = o && o.claims && o.claims.P345, v = c && c[0] && c[0].mainsnak && c[0].mainsnak.datavalue && c[0].mainsnak.datavalue.value;
    return imdbId(v);
  }
  function wikiPath(s) { return encodeURIComponent(s.replace(/ /g, '_')).replace(/%28/g, '(').replace(/%29/g, ')').replace(/%27/g, "'"); }

  var ANILIST_QUERY = 'query($s:String,$y:Int){Media(search:$s,type:ANIME,seasonYear:$y){id idMal episodes siteUrl title{romaji english} coverImage{extraLarge} bannerImage description(asHtml:false) genres startDate{year} endDate{year} status}}';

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
    var wikiSeen = {};   // summaries already fetched, so the IMDb step does not ask twice
    function summary(name) {
      if (wikiSeen[name] !== undefined) return Promise.resolve(wikiSeen[name]);
      return getJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + wikiPath(name)).then(function (o) { wikiSeen[name] = o; return o; });
    }
    function filmNames(yy) { return (yy ? [q + ' (' + yy + ' film)'] : []).concat([q + ' (film)', q]); }
    function wikipedia() {
      var cands = filmNames(y);
      function next(i) {
        if (i >= cands.length) return Promise.resolve(null);
        return summary(cands[i]).then(function (o) { return fromWikipedia(o, y, now) || next(i + 1); });
      }
      return next(0);
    }
    // films: IMDb id through Wikipedia's page about the film and its Wikidata item (property P345)
    function withImdb(m) {
      if (!m) return m;
      var cands = filmNames(m.year || y);
      function next(i) {
        if (i >= cands.length) return Promise.resolve(null);
        return summary(cands[i]).then(function (o) { return filmItem(o, m.year || y) || next(i + 1); });
      }
      return next(0).then(function (item) {
        if (!item) return m;
        return getJson('https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&property=P345&entity=' + item).then(function (o) { m.imdbId = imdbFromClaims(o); return m; });
      }).catch(function () { return m; });
    }
    function firstOf(steps) {
      return steps.reduce(function (p, step) { return p.then(function (m) { return m || step(); }); }, Promise.resolve(null));
    }
    var chain;
    if (t.kind === 'movie') chain = firstOf([itunes, wikipedia]).then(withImdb);
    else if (t.kind === 'anime') chain = firstOf([
      function () { return anilist(y).then(function (m) { if (!m) return null; return tvmaze(m.year, false).then(function (tv) { if (tv) withTvmaze(m, tv); return m; }, function () { return m; }); }); },
      function () { return tvmaze(y, true).then(function (m) { if (m) m.isAnime = true; return m; }); }]);
    else chain = firstOf([function () { return tvmaze(y, true).then(withMal); }, function () { return anilist(y); }]);
    /* AniList describes one season at a time; TVmaze describes the whole series, as the files on the stick usually are:
     * its episode list, its first-to-last years and its IMDb id are used when both name the same series (same first year). */
    function withTvmaze(m, tv) {
      m.episodes = tv.episodes; m.absoluteOrder = tv.absoluteOrder;
      if (m.year && tv.year && Math.abs(m.year - tv.year) > 1) return;
      m.imdbId = tv.imdbId;
      if (tv.running || tv.endYear) { m.running = tv.running; m.endYear = tv.endYear; }
    }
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
  /** Titles to look up: never seen, "nothing found" more than three days ago, or found before the years and the IMDb id were kept. */
  function needsLookup(m, now) {
    return !m || (m.source === 'none' ? (now || Date.now()) - m.fetchedAt > RETRY_NONE_MS : (m.v || 1) < VERSION);
  }
  /** What to keep after a new lookup: the new answer, unless it found nothing where an older lookup had found the title. */
  function merge(old, fresh) {
    if (!fresh || (fresh.source === 'none' && old && old.source !== 'none')) { if (!old) return fresh; var k = {}; for (var f in old) k[f] = old[f]; k.v = VERSION; return k; }
    return fresh;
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
  var ATTRIB_EN = { tvmaze: 'Pictures and descriptions: TVmaze (CC BY-SA 4.0)', anilist: 'Pictures and descriptions: AniList', itunes: 'Picture and description: Apple iTunes',
    wikipedia: 'Picture and description: Wikipedia (CC BY-SA 4.0)' };
  /** Where the pictures and texts come from; Romanian unless lang is 'en'. */
  function attribution(m, lang) {
    if (lang === 'en') return ATTRIB_EN[m && m.source] || '';
    return ({ tvmaze: 'Imagini și descrieri: TVmaze (CC BY-SA 4.0)', anilist: 'Imagini și descrieri: AniList', itunes: 'Imagine și descriere: Apple iTunes',
      wikipedia: 'Imagine și descriere: Wikipedia (CC BY-SA 4.0)' })[m && m.source] || '';
  }

  // ---------- years and IMDb ratings ----------
  /** "2004–2012", "2021–prezent" or "2010": first and last year of a series, the year of a film. */
  function yearsLabel(m, fallbackYear) {
    var start = (m && m.year) || fallbackYear || null;
    if (!start) return '';
    if (m && m.running) return start + '–prezent';
    if (m && m.endYear && m.endYear > start) return start + '–' + m.endYear;
    return String(start);
  }
  /** "8,2" for [8.2, votes]; '' when there is no rating. */
  function ratingText(r) {
    return r && typeof r[0] === 'number' && r[0] > 0 ? (Math.round(r[0] * 10) / 10).toFixed(1).replace('.', ',') : '';
  }
  /* IMDb publishes every title's rating in one file, free for personal, non-commercial use. The whole file is downloaded
   * (about 8 MB, once a week), so nothing about the library is sent to IMDb, and only the household's titles are kept,
   * in one shared record (collection "ratings", key "imdb") that every device reads. */
  var RATINGS_URL = 'https://datasets.imdbws.com/title.ratings.tsv.gz';
  var IMDB_NOTICE = 'Information courtesy of IMDb (https://www.imdb.com). Used with permission.';
  var RATINGS_MAX_AGE_MS = 7 * 86400000, RATINGS_NEW_TITLE_MS = 3600000;
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  /** IMDb ids of the titles looked up so far (each once). */
  function imdbIds(metas) {
    var seen = {}, out = [];
    metas.forEach(function (m) { var id = m && imdbId(m.imdbId); if (id && !has(seen, id)) { seen[id] = true; out.push(id); } });
    return out;
  }
  /** The shared ratings need a new download: none yet, older than a week, or titles found since then (after an hour). */
  function ratingsStale(rec, ids, now) {
    if (!ids.length) return false;
    if (!rec || typeof rec.fetchedAt !== 'number' || !rec.values || typeof rec.values !== 'object') return true;
    var age = (now || Date.now()) - rec.fetchedAt;
    if (age > RATINGS_MAX_AGE_MS || age < -86400000) return true;
    return age > RATINGS_NEW_TITLE_MS && ids.some(function (id) { return !has(rec.values, id); });
  }
  /** Reads title.ratings.tsv ("tt0000001\t5.7\t2100" lines) piece by piece and keeps only the ids asked for.
   *  end() answers {id: [rating, votes]} with null for the ids that the file does not have. */
  function ratingsScanner(ids) {
    var want = {}, found = {}, rest = '';
    ids.forEach(function (id) { want[id] = true; });
    function line(s, a, b) {
      var t = s.indexOf('\t', a); if (t < 0 || t > b) return;
      var id = s.slice(a, t); if (want[id] !== true) return;
      var u = s.indexOf('\t', t + 1); if (u < 0 || u > b) return;
      var r = parseFloat(s.slice(t + 1, u)), v = parseInt(s.slice(u + 1, b), 10);
      if (isFinite(r)) found[id] = [r, isFinite(v) ? v : 0];
    }
    return {
      push: function (chunk) {
        var s = rest + chunk, a = 0, b;
        while ((b = s.indexOf('\n', a)) >= 0) { line(s, a, b); a = b + 1; }
        rest = s.slice(a);
      },
      end: function () {
        if (rest) line(rest, 0, rest.length);
        rest = ''; var out = {};
        ids.forEach(function (id) { out[id] = found[id] || null; });
        return out;
      }
    };
  }
  /** The new shared record: this download's values over the earlier ones. */
  function ratingsRecord(old, values, now) {
    var v = {}, k;
    if (old && old.values) for (k in old.values) if (has(old.values, k)) v[k] = old.values[k];
    for (k in values) if (has(values, k)) v[k] = values[k];
    return { fetchedAt: now || Date.now(), values: v };
  }
  function ratingFor(rec, m) { var id = m && imdbId(m.imdbId); return id && rec && rec.values && has(rec.values, id) ? rec.values[id] : null; }

  var api = { newMeta: newMeta, stripHtml: stripHtml, clean: clean, pickShow: pickShow, fromTvmaze: fromTvmaze, fromAnilist: fromAnilist, fromItunes: fromItunes,
    fromWikipedia: fromWikipedia, fetchTitle: fetchTitle, storeKey: storeKey, artName: artName, toRecord: toRecord, fromRecord: fromRecord,
    needsLookup: needsLookup, merge: merge, usable: usable, episodeFor: episodeFor, displayKind: displayKind, attribution: attribution,
    filmItem: filmItem, imdbFromClaims: imdbFromClaims, yearsLabel: yearsLabel, ratingText: ratingText, imdbIds: imdbIds, ratingsStale: ratingsStale,
    ratingsScanner: ratingsScanner, ratingsRecord: ratingsRecord, ratingFor: ratingFor, RATINGS_URL: RATINGS_URL, IMDB_NOTICE: IMDB_NOTICE, VERSION: VERSION };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.meta = api; }
})(this);
