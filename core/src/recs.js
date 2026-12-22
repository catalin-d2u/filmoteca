/* Recommendations per profile: titles that are NOT on the stick, chosen from what the profile watched.
 *
 * Everything here is plain data in, plain data out (no network, no store), so the TV app, the iOS app (later, by the
 * same rules) and the tests use it the same way. The app feeds it:
 *   - what the profile watched (`history`, kept on the stick per profile so it survives files being deleted),
 *   - the answers of TMDB (films and series, "recommendations" of one title) and AniList (anime),
 * and gets back ranked suggestions, the rows to show and the reasons ("De ce").
 *
 * Shared records (collection recs/<profileId>):
 *   seen   {items: {titleKey: SeenEntry}}       what the profile watched, with the TMDB/AniList id once known
 *   list   {items: {id: {c, at, from, removed}}} "Lista mea": wanted titles; an entry is removed, never deleted
 *   nope   {items: {id: {at, name}}}             "Nu mă interesează"
 *   cache  {at, basis, items, rows}              the last computed result, so the page opens at once
 */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var store = isNode ? require('./store') : g.HH.store;
  var DAY = 864e5;
  var MAX_SEEN = 400, MAX_SEEDS = 10, MAX_ITEMS = 120;
  var STALE_MS = DAY;              // the page is computed again in the background after a day…
  var RETRY_UNKNOWN_MS = 7 * DAY;  // …and a title TMDB did not know is asked about again after a week

  // ---------- titles ----------
  /** Comparable form of a title: lower case, no accents, no "the"/"a", letters and digits only. */
  function norm(s) {
    var t = String(s || '').toLowerCase();
    if (t.normalize) t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    t = t.replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
    t = t.replace(/^(the|a|an) /, '');
    return t.replace(/ /g, '');
  }
  function yearOf(s) { var n = parseInt(String(s || '').slice(0, 4), 10); return isFinite(n) && n > 1800 ? n : null; }
  function wallOf(hlc) { var p = store.parseHlc(hlc); return p ? p.wall : 0; }

  // ---------- genres ----------
  /* TMDB genre ids (films and series share most of them); series-only ones are mapped to the film ones so a film and a
   * series can be compared. AniList names its genres; those TMDB also has map to the same ids. */
  var GENRES = {
    28: ['Acțiune', 'Action'], 12: ['Aventură', 'Adventure'], 16: ['Animație', 'Animation'], 35: ['Comedie', 'Comedy'], 80: ['Crimă', 'Crime'],
    99: ['Documentar', 'Documentary'], 18: ['Dramă', 'Drama'], 10751: ['Familie', 'Family'], 14: ['Fantezie', 'Fantasy'], 36: ['Istoric', 'History'],
    27: ['Groază', 'Horror'], 10402: ['Muzică', 'Music'], 9648: ['Mister', 'Mystery'], 10749: ['Romantic', 'Romance'], 878: ['SF', 'Sci-Fi'],
    10770: ['Film TV', 'TV movie'], 53: ['Thriller', 'Thriller'], 10752: ['Război', 'War'], 37: ['Western', 'Western'],
    10762: ['Copii', 'Kids'], 10763: ['Știri', 'News'], 10764: ['Reality', 'Reality'], 10766: ['Telenovelă', 'Soap'], 10767: ['Talk-show', 'Talk'],
    'a:Psychological': ['Psihologic', 'Psychological'], 'a:Slice of Life': ['Viața de zi cu zi', 'Slice of life'], 'a:Sports': ['Sport', 'Sports'],
    'a:Supernatural': ['Supranatural', 'Supernatural'], 'a:Mecha': ['Mecha', 'Mecha'], 'a:Ecchi': ['Ecchi', 'Ecchi'], 'a:Mahou Shoujo': ['Mahou shoujo', 'Mahou shoujo']
  };
  var TV_TO_FILM = { 10759: [28, 12], 10765: [878, 14], 10768: [10752, 36] };
  var ANILIST_TO_ID = { Action: 28, Adventure: 12, Comedy: 35, Drama: 18, Fantasy: 14, Horror: 27, Music: 10402, Mystery: 9648, Romance: 10749, 'Sci-Fi': 878, Thriller: 53 };
  /** Genre keys of a TMDB id list or AniList name list, series ids folded into film ids. */
  function genreKeys(ids, names) {
    var out = [];
    function add(k) { k = String(k); if (out.indexOf(k) < 0) out.push(k); }
    (ids || []).forEach(function (id) { if (TV_TO_FILM[id]) TV_TO_FILM[id].forEach(add); else add(id); });
    (names || []).forEach(function (n) { add(ANILIST_TO_ID[n] || 'a:' + n); });
    return out;
  }
  function genreLabel(k, lang) { var g2 = GENRES[k]; return g2 ? g2[lang === 'en' ? 1 : 0] : null; }

  // ---------- what the profile watched ----------
  /**
   * The profile's progress records grouped by library title: films count by how much was seen, series by the number of
   * episodes watched. Files no longer on the stick are not in the library and are left out here; mergeSeen keeps what
   * an earlier run remembered about them.
   * metaOf(titleKey) -> the title's artwork lookup (name, year, imdbId, source, sourceId, malId, isAnime) or null.
   */
  function history(progress, lib, metaOf) {
    var out = {};
    Object.keys(progress || {}).forEach(function (id) {
      var r = progress[id], e = lib && lib.byItem && lib.byItem[id];
      if (!r || !e || r.event === 'hide' && !r.positionMs && !r.watched) return;
      var t = lib.titles[e.titleKey]; if (!t) return;
      var m = metaOf ? metaOf(t.key) : null, at = wallOf(r.hlc);
      var s = out[t.key];
      if (!s) {
        var kind = t.kind === 'show' && m && m.isAnime ? 'anime' : t.kind;
        s = out[t.key] = { name: (m && m.name) || t.title, year: (m && m.year) || t.year || null, kind: kind, imdbId: (m && m.imdbId) || null,
          anilistId: m && m.source === 'anilist' && /^\d+$/.test(m.sourceId || '') ? +m.sourceId : null, malId: (m && m.malId) || null,
          eps: 0, started: 0, frac: 0, total: t.entries.length, at: 0, firstAt: 0 };
      }
      s.started++;
      if (r.watched) s.eps++;
      var f = r.watched ? 1 : r.durationMs ? Math.min(1, (r.positionMs || 0) / r.durationMs) : 0;
      if (f > s.frac) s.frac = f;
      if (at > s.at) s.at = at;
      if (at && (!s.firstAt || at < s.firstAt)) s.firstAt = at;
    });
    return out;
  }
  /**
   * The stored history with the fresh one laid over it: names and counts from now, the TMDB/AniList ids found earlier
   * kept, titles no longer on the stick kept. Only the newest MAX_SEEN titles stay. Answers {items, changed}.
   */
  function mergeSeen(stored, fresh) {
    var items = {}, changed = false, k;
    stored = stored || {};
    for (k in stored) items[k] = stored[k];
    for (k in fresh) {
      var o = stored[k], n = fresh[k], m = {};
      for (var f in n) m[f] = n[f];
      if (o) {
        if (o.tmdb && !m.tmdb) m.tmdb = o.tmdb;
        if (o.anilistId && !m.anilistId) m.anilistId = o.anilistId;
        if (o.imdbId && !m.imdbId) m.imdbId = o.imdbId;
        m.eps = Math.max(m.eps || 0, o.eps || 0); m.started = Math.max(m.started || 0, o.started || 0); m.frac = Math.max(m.frac || 0, o.frac || 0);
        m.at = Math.max(m.at || 0, o.at || 0); m.firstAt = o.firstAt && (!m.firstAt || o.firstAt < m.firstAt) ? o.firstAt : m.firstAt;
        if (o.total > (m.total || 0)) m.total = o.total;
        if (!same(o, m)) changed = true;
      } else changed = true;
      items[k] = m;
    }
    var keys = Object.keys(items);
    if (keys.length > MAX_SEEN) {
      keys.sort(function (a, b) { return (items[b].at || 0) - (items[a].at || 0); }).slice(MAX_SEEN).forEach(function (x) { delete items[x]; });
      changed = true;
    }
    return { items: items, changed: changed };
  }
  function same(a, b) { return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b)); }
  function sorted(o) { var r = {}; Object.keys(o || {}).sort().forEach(function (k) { r[k] = o[k]; }); return r; }

  /** How much a title says about the profile's taste, 0..1: finished > several episodes > a taste of it; recent weighs more. */
  function interest(s, now) {
    var base;
    if (s.kind === 'movie') base = s.frac >= 0.9 ? 1 : s.frac >= 0.5 ? 0.6 : s.frac >= 0.2 ? 0.25 : 0;
    else base = s.eps >= 6 || (s.total && s.eps >= s.total && s.eps >= 2) ? 1 : s.eps >= 3 ? 0.75 : s.eps >= 1 ? 0.4 : s.frac >= 0.5 ? 0.2 : 0;
    var age = Math.max(0, ((now || Date.now()) - (s.at || 0)) / DAY);
    if (s.kind !== 'movie' && s.eps <= 1 && age > 21) base = Math.min(base, 0.1);   // tried one episode long ago and stopped
    return base * (0.4 + 0.6 * Math.exp(-age / 120));
  }
  /** The titles the suggestions start from: the ones that say most about the taste, at most MAX_SEEDS. */
  function seeds(seen, now, max) {
    return Object.keys(seen || {}).map(function (k) { return { key: k, s: seen[k], w: interest(seen[k], now) }; })
      .filter(function (x) { return x.w > 0.05; })
      .sort(function (a, b) { return b.w - a.w || (b.s.at || 0) - (a.s.at || 0); })
      .slice(0, max || MAX_SEEDS)
      .map(function (x) { return { key: x.key, name: x.s.name, kind: x.s.kind, weight: x.w, src: seedSource(x.s), entry: x.s }; });
  }
  /** Anime with an AniList id are asked about on AniList (its fans' suggestions are better for anime); the rest on TMDB. */
  function seedSource(s) { return s.kind === 'anime' && s.anilistId ? 'anilist' : 'tmdb'; }
  /** Whether the TMDB id of a watched title still has to be found (never asked, or not found more than a week ago). */
  function needsTmdbLookup(s, now) { return !s.tmdb || (!!s.tmdb.none && (now || Date.now()) - (s.tmdb.at || 0) > RETRY_UNKNOWN_MS); }
  /** What changes the result: the seeds and how much of each was seen. */
  function basis(seedList) { return seedList.map(function (s) { return s.key + ':' + (s.entry.eps || 0) + ':' + Math.round((s.entry.frac || 0) * 10); }).join('|'); }
  function stale(cache, seedList, now) { return !cache || !cache.at || (now || Date.now()) - cache.at > STALE_MS || cache.basis !== basis(seedList); }

  // ---------- TMDB and AniList answers ----------
  var IMG = 'https://image.tmdb.org/t/p/';
  /** A TMDB search/recommendation result as a suggestion. type: 'movie' | 'tv'. */
  function fromTmdb(r, type) {
    if (!r || typeof r.id !== 'number' || r.adult) return null;
    type = r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : type;
    if (type !== 'movie' && type !== 'tv') return null;
    var ids = r.genre_ids || (r.genres || []).map(function (x) { return x.id; });
    var anime = ids.indexOf(16) >= 0 && (r.original_language === 'ja' || (r.origin_country || []).indexOf('JP') >= 0);
    var c = { id: 'tm' + (type === 'movie' ? 'm' : 't') + r.id, src: 'tmdb', type: type, tmdbId: r.id, name: r.title || r.name || r.original_title || r.original_name || '',
      original: r.original_title || r.original_name || null, year: yearOf(r.release_date || r.first_air_date), overview: r.overview || null,
      poster: r.poster_path ? IMG + 'w342' + r.poster_path : null, backdrop: r.backdrop_path ? IMG + 'w1280' + r.backdrop_path : null,
      vote: typeof r.vote_average === 'number' ? Math.round(r.vote_average * 10) / 10 : null, votes: r.vote_count || 0,
      genres: genreKeys(ids), kind: anime ? 'anime' : type === 'movie' ? 'movie' : 'show' };
    return c.name ? c : null;
  }
  /** An AniList media (from a recommendation or a lookup) as a suggestion. */
  function fromAnilist(media) {
    if (!media || typeof media.id !== 'number' || media.isAdult || (media.type && media.type !== 'ANIME')) return null;
    var t = media.title || {};
    var c = { id: 'al' + media.id, src: 'anilist', type: 'anime', anilistId: media.id, malId: typeof media.idMal === 'number' ? media.idMal : null,
      name: t.english || t.romaji || '', original: t.romaji || null, year: media.seasonYear || (media.startDate && media.startDate.year) || null,
      overview: stripHtml(media.description), poster: (media.coverImage && (media.coverImage.large || media.coverImage.extraLarge)) || null, backdrop: media.bannerImage || null,
      vote: typeof media.averageScore === 'number' ? media.averageScore / 10 : null, votes: media.popularity || 0, genres: genreKeys(null, media.genres),
      kind: 'anime', episodes: typeof media.episodes === 'number' ? media.episodes : null, format: media.format || null };
    return c.name ? c : null;
  }
  function stripHtml(s) {
    if (!s) return null;
    var t = String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    [['&amp;', '&'], ['&quot;', '"'], ['&#039;', "'"], ['&#39;', "'"], ['&lt;', '<'], ['&gt;', '>'], ['&nbsp;', ' ']].forEach(function (p) { t = t.split(p[0]).join(p[1]); });
    t = t.replace(/\(Source:[^)]*\)\s*$/i, '').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
    return t || null;
  }
  /** TMDB id of a watched title from a /find (IMDb id) or /search answer: the result of the right year, else the first. */
  function pickTmdb(answer, type, year) {
    if (!answer) return null;
    var list = type === 'movie' ? (answer.movie_results || answer.results || []) : (answer.tv_results || answer.results || []);
    list = list.filter(function (r) { return r && typeof r.id === 'number'; });
    if (!list.length && answer.movie_results && answer.tv_results) {   // /find: an IMDb id may name the other kind
      list = (type === 'movie' ? answer.tv_results : answer.movie_results) || []; type = type === 'movie' ? 'tv' : 'movie';
    }
    var byYear = year ? list.filter(function (r) { var y = yearOf(r.release_date || r.first_air_date); return y && Math.abs(y - year) <= 1; })[0] : null;
    var r = byYear || list[0];
    return r ? { type: type, id: r.id, genres: genreKeys(r.genre_ids || []) } : null;
  }

  // ---------- what is left out ----------
  /** Titles on the stick, watched before, in the list or turned down, by comparable name (and year when known). */
  function excluder(opts) {
    var names = {}, ids = {};
    function addName(n, y) { var k = norm(n); if (!k) return; (names[k] = names[k] || []).push(y || null); }
    var lib = opts.lib, metaOf = opts.metaOf;
    if (lib && lib.titles) Object.keys(lib.titles).forEach(function (k) {
      var t = lib.titles[k], m = metaOf ? metaOf(k) : null;
      addName(t.title, t.year); if (m && m.name) addName(m.name, m.year || t.year);
    });
    var seen = opts.seen || {};
    Object.keys(seen).forEach(function (k) {
      var s = seen[k]; addName(s.name, s.year);
      if (s.tmdb && s.tmdb.id) ids['tm' + (s.tmdb.type === 'movie' ? 'm' : 't') + s.tmdb.id] = 1;
      if (s.anilistId) ids['al' + s.anilistId] = 1;
    });
    [opts.list, opts.nope].forEach(function (rec) { var it = (rec && rec.items) || {}; Object.keys(it).forEach(function (id) { if (!it[id].removed || rec === opts.nope) ids[id] = 1; }); });
    return function (c) {
      if (!c || ids[c.id]) return true;
      return [c.name, c.original].some(function (n) {
        var ys = names[norm(n)]; if (!ys) return false;
        return ys.some(function (y) { return !y || !c.year || Math.abs(y - c.year) <= 1; });
      });
    };
  }
  /** Films are told apart from series: a film and a series may share a name (an anime film counts as a film). */
  function isFilm(c) { return c.type === 'movie' || c.format === 'MOVIE'; }
  /** The library's titles by comparable name, built once for many lookups (the home checks the whole list). */
  function stickIndex(lib, metaOf) {
    var idx = {};
    Object.keys((lib && lib.titles) || {}).forEach(function (k) {
      var t = lib.titles[k], m = metaOf ? metaOf(t.key) : null, e = { t: t, y: (m && m.year) || t.year || null, film: t.kind === 'movie' };
      [t.title, m && m.name].forEach(function (n) { var key = norm(n); if (key && (idx[key] = idx[key] || []).indexOf(e) < 0) idx[key].push(e); });
    });
    return idx;
  }
  /** The library title that is this wanted title (for "A apărut pe stick"), or null. index: from stickIndex (optional). */
  function onStick(c, lib, metaOf, index) {
    if (!c) return null;
    index = index || stickIndex(lib, metaOf);
    var want = [norm(c.name), norm(c.original)], film = isFilm(c);
    for (var i = 0; i < want.length; i++) {
      var hits = want[i] ? index[want[i]] || [] : [];
      for (var j = 0; j < hits.length; j++) if (hits[j].film === film && (!hits[j].y || !c.year || Math.abs(hits[j].y - c.year) <= 1)) return hits[j].t;
    }
    return null;
  }

  // ---------- ranking ----------
  /**
   * seedResults: [{seed, items: [suggestion, in the order the source ranked them]}]
   * Answers suggestions with score (0..1), pct (shown as "92% pe gustul tău"), because (seed names, strongest first),
   * shared (genre keys shared with the taste) and seed (the key of the strongest seed), best first.
   */
  function rank(seedResults, exclude, opts) {
    opts = opts || {};
    var acc = {}, byName = {}, taste = {}, tasteSum = 0;
    seedResults.forEach(function (sr) {
      var gs = sr.genres || (sr.seed.entry && sr.seed.entry.tmdb && sr.seed.entry.tmdb.genres) || [];
      gs.forEach(function (gk) { taste[gk] = (taste[gk] || 0) + sr.seed.weight; tasteSum += sr.seed.weight; });
    });
    seedResults.forEach(function (sr) {
      (sr.items || []).forEach(function (c, i) {
        if (!c || (exclude && exclude(c))) return;
        var dk = c.kind + ':' + norm(c.name), a = acc[c.id] || (byName[dk] && acc[byName[dk]]) || (c.original && byName[c.kind + ':' + norm(c.original)] && acc[byName[c.kind + ':' + norm(c.original)]]);
        if (!a) {
          a = acc[c.id] = { c: c, raw: 0, because: [] };
          byName[dk] = c.id; if (c.original) byName[c.kind + ':' + norm(c.original)] = c.id;
        }
        var part = sr.seed.weight / (1 + i * 0.12);
        a.raw += part;
        var b = a.because.filter(function (x) { return x.key === sr.seed.key; })[0];
        if (b) b.w += part; else a.because.push({ key: sr.seed.key, name: sr.seed.name, w: part });
      });
    });
    var list = Object.keys(acc).map(function (k) { return acc[k]; });
    var maxRaw = list.reduce(function (m, a) { return Math.max(m, a.raw); }, 0) || 1;
    var topTaste = Object.keys(taste).map(function (k) { return taste[k]; }).sort(function (a, b) { return b - a; }).slice(0, 3).reduce(function (s, v) { return s + v; }, 0) || 1;
    var out = list.map(function (a) {
      var c = a.c, shared = (c.genres || []).filter(function (gk) { return taste[gk]; }).sort(function (x, y) { return taste[y] - taste[x]; });
      var fit = Math.min(1, shared.slice(0, 3).reduce(function (s, gk) { return s + taste[gk]; }, 0) / topTaste);
      var q = typeof c.vote === 'number' && (c.votes >= 30 || c.src === 'anilist') ? Math.max(0, Math.min(1, (c.vote - 5) / 4)) : 0.35;
      var score = 0.6 * Math.sqrt(a.raw / maxRaw) + 0.25 * fit + 0.15 * q;
      a.because.sort(function (x, y) { return y.w - x.w; });
      var r = {}; for (var f in c) r[f] = c[f];
      r.score = Math.round(score * 1000) / 1000; r.pct = Math.min(98, Math.round(60 + 38 * Math.pow(score, 0.8)));
      r.because = a.because.slice(0, 3).map(function (x) { return x.name; }); r.seed = a.because[0].key; r.shared = shared.slice(0, 3);
      return r;
    });
    out.sort(function (x, y) { return y.score - x.score || (y.votes || 0) - (x.votes || 0); });
    return out.slice(0, opts.max || MAX_ITEMS);
  }
  /**
   * The page: the best suggestion first (the big picture), then a row per strong seed ("Pentru că ai văzut X", each
   * suggestion in the row of the seed it owes most to), then the rest by kind. A title shows in one row only.
   * Answers [{type: 'seed'|'kind', key, name, kind, ids: [...]}]
   */
  function rows(ranked, seedList, opts) {
    opts = opts || {};
    var perRow = opts.perRow || 20, minRow = opts.minRow || 4, used = {}, out = [];
    seedList.slice(0, opts.seedRows || 4).forEach(function (s) {
      var mine = ranked.filter(function (c) { return !used[c.id] && c.seed === s.key; }).slice(0, perRow);
      if (mine.length < minRow) return;
      mine.forEach(function (c) { used[c.id] = 1; });
      out.push({ type: 'seed', key: s.key, name: s.name, kind: s.kind, ids: mine.map(function (c) { return c.id; }) });
    });
    ['movie', 'show', 'anime'].forEach(function (k) {
      var mine = ranked.filter(function (c) { return !used[c.id] && c.kind === k; }).slice(0, perRow);
      if (mine.length < 2) return;
      mine.forEach(function (c) { used[c.id] = 1; });
      out.push({ type: 'kind', key: k, kind: k, ids: mine.map(function (c) { return c.id; }) });
    });
    return out;
  }
  /** The record kept on the stick: suggestions without what is not shown (descriptions cut short). */
  function slim(c) {
    var r = {}; ['id', 'src', 'type', 'tmdbId', 'anilistId', 'malId', 'name', 'original', 'year', 'poster', 'backdrop', 'vote', 'votes', 'genres', 'kind', 'episodes', 'format', 'pct', 'score', 'because', 'seed', 'shared', 'names', 'yt', 'runtime']
      .forEach(function (k) { if (c[k] !== undefined && c[k] !== null) r[k] = c[k]; });
    if (c.overview) r.overview = String(c.overview).slice(0, 420);
    return r;
  }

  // ---------- "Lista mea" and "Nu mă interesează" ----------
  /** Two copies of a list record joined item by item: the newer change of each item wins (added or removed). */
  function mergeItems(a, b) {
    var items = {}, k, ia = (a && a.items) || {}, ib = (b && b.items) || {};
    for (k in ia) items[k] = ia[k];
    for (k in ib) if (!items[k] || (ib[k].at || 0) > (items[k].at || 0)) items[k] = ib[k];
    return { items: items };
  }
  /** A change's time: now, but always after the item's last change (a device whose clock is behind still wins). */
  function nextAt(rec, id, now) { var cur = rec && rec.items && rec.items[id]; return Math.max(now || Date.now(), cur ? (cur.at || 0) + 1 : 0); }
  /** from: where it was added from, e.g. {t: 'because', name: 'Breaking Bad'} (shown in the app's language). */
  function listAdd(rec, c, from, now) { var it = {}; it[c.id] = { c: slim(c), at: nextAt(rec, c.id, now), from: from || null }; return mergeItems(rec, { items: it }); }
  /** Removed items stay as a short note (so another device does not bring them back), without the whole suggestion. */
  /** extra.stickKey: the library title it came as (removed because it arrived), kept for "Episoade noi". */
  function listRemove(rec, id, why, now, extra) {
    var cur = rec && rec.items && rec.items[id]; if (!cur) return rec || { items: {} };
    var it = {}, c = cur.c;
    // the note keeps what tells the title apart (names, year, film or series): "Episoade noi" still follows one that arrived
    var note = c ? slim({ id: c.id, name: c.name, original: c.original, year: c.year, type: c.type, format: c.format, kind: c.kind }) : null;
    if (note && extra && typeof extra.stickKey === 'string') note.stickKey = extra.stickKey;
    it[id] = { c: note, at: nextAt(rec, id, now), removed: why || 'user' };
    return mergeItems(rec, { items: it });
  }
  /** A title of the list with some of its facts changed (e.g. its English name): same place and "added from", and
   *  the change wins the join on every device. A removed title stays removed. */
  function listRefresh(rec, id, patch) {
    var cur = rec && rec.items && rec.items[id]; if (!cur || cur.removed || !cur.c) return rec || { items: {} };
    var c = {}, k; for (k in cur.c) c[k] = cur.c[k];
    for (k in patch) if (patch[k] !== undefined && patch[k] !== null) c[k] = patch[k];
    var it = {}; it[id] = { c: slim(c), at: (cur.at || 0) + 1, from: cur.from || null };
    return mergeItems(rec, { items: it });
  }
  /** What the list shows: not removed, newest first. */
  function listItems(rec) {
    var it = (rec && rec.items) || {};
    return Object.keys(it).filter(function (k) { return !it[k].removed && it[k].c; }).map(function (k) { return it[k]; })
      .sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  }
  /** Items that are on the stick now: they leave the list by themselves ("A apărut pe stick"). */
  function arrived(rec, lib, metaOf) {
    var items = listItems(rec); if (!items.length) return [];
    var idx = stickIndex(lib, metaOf);
    return items.filter(function (x) { return !!onStick(x.c, lib, metaOf, idx); });
  }
  function nopeAdd(rec, c, now) { var it = {}; it[c.id] = { at: nextAt(rec, c.id, now), name: c.name }; return mergeItems(rec, { items: it }); }

  // ---------- queries ----------
  /** AniList: the fans' suggestions for one anime (no key needed). */
  var ANILIST_RECS = 'query($id:Int){Media(id:$id,type:ANIME){id genres recommendations(sort:RATING_DESC,perPage:25){nodes{rating mediaRecommendation{' +
    'id idMal type format isAdult title{romaji english} coverImage{large} bannerImage description(asHtml:false) genres averageScore popularity seasonYear startDate{year} episodes status}}}}}';
  /** AniList: one anime for its page ("Mai multe"). */
  var ANILIST_DETAILS = 'query($id:Int){Media(id:$id,type:ANIME){id idMal type format isAdult title{romaji english} coverImage{large} bannerImage description(asHtml:false) genres averageScore popularity ' +
    'seasonYear startDate{year} endDate{year} episodes status duration trailer{id site} studios(isMain:true){nodes{name}} recommendations(sort:RATING_DESC,perPage:12){nodes{mediaRecommendation{' +
    'id idMal type format isAdult title{romaji english} coverImage{large} bannerImage description(asHtml:false) genres averageScore popularity seasonYear startDate{year} episodes status}}}}}';
  /** AniList: only the trailer of one anime (the page of a title on the stick). */
  var ANILIST_TRAILER = 'query($id:Int){Media(id:$id,type:ANIME){id trailer{id site}}}';
  /** TMDB paths the TV service may ask for (anything else is refused). */
  function tmdbPathOk(path) {
    return /^\/(search\/(movie|tv|multi)|find\/tt\d{7,10}|(movie|tv)\/\d{1,9}(\/(recommendations|videos|watch\/providers))?|discover\/(movie|tv)|trending\/(all|movie|tv)\/week|movie\/(now_playing|upcoming|top_rated)|tv\/top_rated|watch\/providers\/(movie|tv))$/.test(String(path || ''));
  }
  /** A title's text in another language, from a details answer with "translations" appended: {name, overview}. */
  function translationOf(d, lang) {
    var list = (d && d.translations && d.translations.translations) || [], hit = null, best = -1;
    list.forEach(function (t) {   // the one with a text first, then the language's own country (ro-RO before ro-MD)
      if (!t || t.iso_639_1 !== lang || !t.data) return;
      var score = (t.data.overview ? 2 : 0) + (t.iso_3166_1 === lang.toUpperCase() ? 1 : 0);
      if (score > best) { best = score; hit = t.data; }
    });
    return hit ? { name: hit.title || hit.name || null, overview: hit.overview ? String(hit.overview) : null } : null;
  }
  /** A YouTube video id as YouTube makes them (anything else is not opened). */
  function ytKey(k) { return typeof k === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(k) ? k : null; }
  var VIDEO_KIND = { Trailer: 2, Teaser: 1 }, VIDEO_LANG = { ro: 3, en: 2 };
  /** The trailer to open from TMDB's videos of a title: a trailer before a teaser, the studio's own before a fan's,
   *  Romanian, then English, then any other language, the newest of equals. Only YouTube ones; null when there is none. */
  function pickTrailer(list) {
    var best = null, bestScore = -1, bestAt = '';
    (list || []).forEach(function (v) {
      if (!v || v.site !== 'YouTube' || !ytKey(v.key) || !VIDEO_KIND[v.type]) return;
      var score = VIDEO_KIND[v.type] * 100 + (v.official ? 10 : 0) + (VIDEO_LANG[v.iso_639_1] || (v.iso_639_1 ? 0 : 1)), at = String(v.published_at || '');
      if (score > bestScore || (score === bestScore && at > bestAt)) { best = v.key; bestScore = score; bestAt = at; }
    });
    return best;
  }
  /** The trailer of an AniList anime (YouTube only), or null. */
  function anilistTrailer(media) { var t = media && media.trailer; return t && /^youtube$/i.test(String(t.site || '')) ? ytKey(t.id) : null; }
  function episodeOf(x) { return x && /^\d{4}-\d{2}-\d{2}$/.test(x.air_date || '') ? { date: x.air_date, s: x.season_number || null, e: x.episode_number || null } : null; }
  /** Page of a title ("Mai multe") from a TMDB details answer (with credits and recommendations appended). */
  function tmdbDetails(d, type, lang) {
    if (!d || typeof d.id !== 'number') return null;
    var c = fromTmdb(d, type); if (!c) return null;
    var crew = (d.credits && d.credits.crew) || [], cast = ((d.credits && d.credits.cast) || (d.aggregate_credits && d.aggregate_credits.cast) || []);
    c.genres = genreKeys((d.genres || []).map(function (x) { return x.id; }));
    // TMDB is asked in English (titles keep their English names); the text comes from its translations in the TV's
    // language, English when there is none. Genre names come in English too, so the app names them itself.
    var tr = lang && lang !== 'en' ? translationOf(d, lang) : null;
    if (tr && tr.overview) { c.overview = tr.overview; c.translated = true; }
    c.genreNames = !lang || lang === 'en' ? (d.genres || []).map(function (x) { return x.name; }).filter(Boolean) : [];
    if (typeof d.imdb_id === 'string' && /^tt\d{7,10}$/.test(d.imdb_id)) c.imdbId = d.imdb_id;
    c.runtime = typeof d.runtime === 'number' ? d.runtime : (d.episode_run_time && d.episode_run_time[0]) || null;
    c.directors = crew.filter(function (x) { return x.job === 'Director'; }).map(function (x) { return x.name; }).slice(0, 2);
    c.creators = (d.created_by || []).map(function (x) { return x.name; }).slice(0, 2);
    c.cast = cast.slice(0, 5).map(function (x) { return x.name; });
    c.collection = d.belongs_to_collection ? d.belongs_to_collection.name : null;
    if (type === 'tv') {
      c.endYear = yearOf(d.last_air_date); c.ended = d.status === 'Ended' || d.status === 'Canceled'; c.running = d.status === 'Returning Series' || d.in_production === true;
      c.seasonCount = d.number_of_seasons || null; c.episodeCount = d.number_of_episodes || null;
      c.nextEp = episodeOf(d.next_episode_to_air); c.lastEp = episodeOf(d.last_episode_to_air);
      c.seasons = (d.seasons || []).filter(function (s) { return s.season_number > 0 && s.episode_count > 0; })
        .map(function (s) { return { n: s.season_number, year: yearOf(s.air_date), eps: s.episode_count, vote: typeof s.vote_average === 'number' && s.vote_average > 0 ? Math.round(s.vote_average * 10) / 10 : null }; });
    }
    c.similar = (((d.recommendations && d.recommendations.results) || []).map(function (r) { return fromTmdb(r, type); })).filter(Boolean).slice(0, 20);
    c.trailer = pickTrailer(d.videos && d.videos.results);
    c.lang = lang || null;
    return c;
  }
  function anilistDetails(media) {
    var c = fromAnilist(media); if (!c) return null;
    c.endYear = (media.endDate && media.endDate.year) || null; c.ended = media.status === 'FINISHED'; c.running = media.status === 'RELEASING';
    c.runtime = media.duration || null; c.studios = ((media.studios && media.studios.nodes) || []).map(function (s) { return s.name; }).slice(0, 2);
    // no genreNames: AniList names its genres in English; the app shows them from the genre keys, in its own language
    c.similar = (((media.recommendations && media.recommendations.nodes) || []).map(function (n) { return fromAnilist(n.mediaRecommendation); })).filter(Boolean);
    c.trailer = anilistTrailer(media);
    return c;
  }

  var api = { norm: norm, genreKeys: genreKeys, genreLabel: genreLabel, history: history, mergeSeen: mergeSeen, interest: interest, seeds: seeds,
    needsTmdbLookup: needsTmdbLookup, basis: basis, stale: stale, fromTmdb: fromTmdb, fromAnilist: fromAnilist, pickTmdb: pickTmdb, excluder: excluder,
    onStick: onStick, stickIndex: stickIndex, rank: rank, rows: rows, slim: slim, mergeItems: mergeItems, listAdd: listAdd, listRemove: listRemove, listRefresh: listRefresh, listItems: listItems,
    arrived: arrived, nopeAdd: nopeAdd, tmdbPathOk: tmdbPathOk, stripHtml: stripHtml, tmdbDetails: tmdbDetails, anilistDetails: anilistDetails, pickTrailer: pickTrailer, anilistTrailer: anilistTrailer, ytKey: ytKey,
    ANILIST_RECS: ANILIST_RECS, ANILIST_DETAILS: ANILIST_DETAILS, ANILIST_TRAILER: ANILIST_TRAILER, STALE_MS: STALE_MS, MAX_SEEDS: MAX_SEEDS };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.recs = api; }
})(this);
