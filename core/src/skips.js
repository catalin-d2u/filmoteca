/* Recap, intro and end-credits times for an episode: the "Sari peste rezumat" / "Sari peste intro" buttons and the
 * next-episode countdown. Sources, best first:
 *   1. a mark the household made on this very file ("Introul începe acum" / "se termină acum" / "Genericul începe acum"),
 *   2. chapters in the file named like "Recap" / "Previously" / "Opening" / "Intro" / "Ending" / "Credits",
 *   3. AniSkip, a free community database of anime recaps, openings and endings,
 *   4. TheIntroDB and IntroDB, free community databases of recaps, intros and credits of TV series (by IMDb id,
 *      season and episode). 3 and 4 are looked up per title in the background for every episode in the library,
 *      never at play time, so they never learn what is being watched,
 *   5. the last mark made on another episode of the same season (intros tend to be the same length and place).
 * Marks, AniSkip and series answers are shared through the stick (collections "marks", "skips", "segs"). All times in ms.
 * ES5 only: this file also runs in the TV's JS service on Node 12. Same rules as ios/HouseholdCore Skips.swift. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var sha = isNode ? require('./sha256') : g.HH.sha256;
  var RETRY_EMPTY_MS = 14 * 86400000, MAX_INTRO_MS = 240000, MIN_INTRO_MS = 8000, FALLBACK_UPNEXT_MS = 20000, LENGTH_TOLERANCE_MS = 90000;
  var MIN_RECAP_MS = 5000, MAX_RECAP_MS = 360000, MAX_DB_CREDITS_MS = 600000;
  var ANISKIP_V = 2;   // 2: recaps asked too (answers saved before that are asked again once)

  var INTRO_RE = /(^|[^a-z])(op|opening|intro|introduction|title sequence|g[eé]n[eé]rique|generic)([^a-z]|$)/i;
  var CREDITS_RE = /(^|[^a-z])(ed|ending|credits|end credits|outro|closing)([^a-z]|$)/i;
  var PREVIEW_RE = /(^|[^a-z])(preview|next episode|next time|yokoku)([^a-z]|$)/i;
  var RECAP_RE = /(^|[^a-z])(recap|recaps|previously|previously on|story so far|last time|rezumat|anterior|anterior [iî]n|r[eé]cap|r[eé]capitulatif|r[eé]sum[eé]|zusammenfassung|was bisher geschah|riassunto|resumen|anteriormente)([^a-z]|$)/i;

  /** A recap starts in the first third of the episode and lasts 5 s to 6 min. */
  function recapOk(s, e, durMs) { return typeof s === 'number' && typeof e === 'number' && s >= 0 && e - s >= MIN_RECAP_MS && e - s <= MAX_RECAP_MS && (!durMs || s < durMs / 3); }

  /** chapters: [{start, end?, name}] in ms. Returns {intro: [start, end] | null, recap: [start, end] | null, credits: start | null}. */
  function fromChapters(chapters, durMs) {
    var out = { intro: null, recap: null, credits: null };
    if (!chapters || !chapters.length) return out;
    var ch = chapters.slice().sort(function (a, b) { return a.start - b.start; });
    ch.forEach(function (c, i) {
      var name = String(c.name || ''), end = c.end || (ch[i + 1] && ch[i + 1].start) || durMs || 0;
      if (!out.recap && RECAP_RE.test(name) && !INTRO_RE.test(name)) {
        if (recapOk(c.start, end, durMs)) out.recap = [c.start, end];
      } else if (!out.intro && INTRO_RE.test(name) && !/prolog/i.test(name)) {
        var len = end - c.start;
        if (len >= MIN_INTRO_MS && len <= MAX_INTRO_MS && (!durMs || c.start < durMs / 2)) out.intro = [c.start, end];
      } else if (out.credits === null && CREDITS_RE.test(name) && !INTRO_RE.test(name) && (!durMs || c.start > durMs / 2)) out.credits = c.start;
    });
    if (out.credits === null && durMs) {
      var pv = ch.filter(function (c) { return PREVIEW_RE.test(String(c.name || '')) && c.start > durMs * 0.75; })[0];
      if (pv) out.credits = pv.start;
    }
    return out;
  }

  // ---------- AniSkip ----------
  function aniskipUrl(malId, n) {
    return 'https://api.aniskip.com/v2/skip-times/' + malId + '/' + n + '?types=op&types=ed&types=mixed-op&types=mixed-ed&types=recap&episodeLength=0';
  }
  /** AniSkip answer -> compact list [[type "op"|"ed"|"recap", startMs, endMs, episodeLengthMs], ...] ([] when nothing is known). */
  function parseAniskip(o) {
    if (!o || !o.results) return [];
    return o.results.map(function (r) {
      var t = String(r.skipType || r.skip_type || '').replace('mixed-', ''), iv = r.interval || {};
      var s = iv.startTime !== undefined ? iv.startTime : iv.start_time, e = iv.endTime !== undefined ? iv.endTime : iv.end_time;
      if ((t !== 'op' && t !== 'ed' && t !== 'recap') || typeof s !== 'number' || typeof e !== 'number' || e <= s) return null;
      return [t, Math.round(s * 1000), Math.round(e * 1000), Math.round((r.episodeLength || r.episode_length || 0) * 1000)];
    }).filter(Boolean);
  }
  /** Picks the submission whose episode length is closest to this file; drops ones made for a much longer or shorter cut. */
  function fromAniskip(list, durMs) {
    var out = { intro: null, recap: null, credits: null };
    function best(type) {
      var c = (list || []).filter(function (x) { return x[0] === type; });
      if (durMs) c = c.filter(function (x) { return !x[3] || Math.abs(x[3] - durMs) <= LENGTH_TOLERANCE_MS; })
        .sort(function (a, b) { return (a[3] ? Math.abs(a[3] - durMs) : LENGTH_TOLERANCE_MS) - (b[3] ? Math.abs(b[3] - durMs) : LENGTH_TOLERANCE_MS); });
      return c[0] || null;
    }
    var op = best('op'), ed = best('ed'), rc = best('recap');
    if (op && op[2] - op[1] <= MAX_INTRO_MS) out.intro = [op[1], op[2]];
    if (rc && recapOk(rc[1], rc[2], durMs)) out.recap = [rc[1], rc[2]];
    if (ed && (!durMs || ed[1] > durMs / 2)) out.credits = ed[1];
    return out;
  }
  /** AniSkip numbers episodes per MyAnimeList entry: the absolute number, while it stays inside that entry. */
  function aniskipEpisode(meta, entry) {
    if (!meta || !meta.malId || !entry) return null;
    var p = entry.parsed || {}, n = null;
    if (p.absolute) n = p.absolute;
    else if (p.episodes && (!p.season || p.season === 1)) n = p.episodes[0];
    else if (p.episodes && p.season) { var i = (meta.absoluteOrder || []).indexOf('s' + p.season + 'e' + p.episodes[0]); n = i >= 0 ? i + 1 : null; }
    if (!n || n < 1 || (meta.episodeCount && n > meta.episodeCount)) return null;
    return n;
  }
  function skipsKey(titleKey) { return 's' + sha.sha256Hex(titleKey).slice(0, 24); }
  /** Episode numbers of one title still to ask AniSkip about (never asked, or nothing known two weeks ago). */
  function aniskipTodo(rec, malId, numbers, now) {
    var eps = rec && rec.malId === malId && rec.v >= ANISKIP_V ? rec.eps || {} : {};
    return numbers.filter(function (n, i) {
      if (numbers.indexOf(n) !== i) return false;
      var x = eps[n]; return !x || (!x.r.length && (now || Date.now()) - x.at > RETRY_EMPTY_MS);
    });
  }
  function mergeAniskip(rec, titleKey, malId, found, now) {
    var out = { titleKey: titleKey, malId: malId, v: ANISKIP_V, eps: {} }, old = rec && rec.malId === malId && rec.v >= ANISKIP_V ? rec.eps || {} : {};
    Object.keys(old).forEach(function (k) { out.eps[k] = old[k]; });
    Object.keys(found).forEach(function (k) { out.eps[k] = { r: found[k], at: now || Date.now() }; });
    return out;
  }

  // ---------- TheIntroDB and IntroDB (TV series, by IMDb id) ----------
  function imdbOk(id) { return typeof id === 'string' && /^tt\d{7,10}$/.test(id); }
  /** The two addresses asked for one episode: TheIntroDB first, IntroDB second. */
  function segUrls(imdbId, season, episode) {
    var q = 'imdb_id=' + imdbId + '&season=' + season + '&episode=' + episode;
    return ['https://api.theintrodb.org/v4/media?' + q, 'https://api.introdb.app/segments?' + q];
  }
  function msOrNull(x) { return typeof x === 'number' && isFinite(x) && x >= 0 ? Math.round(x) : null; }
  /** TheIntroDB answer ({intro: [{start_ms, end_ms}], recap: [...], credits: [...]}; null start = from the beginning,
   *  null end = to the end) -> compact list [[type "intro"|"recap"|"credits", startMs, endMs | null], ...]. */
  function parseTheIntroDb(o) {
    var out = [];
    if (!o || typeof o !== 'object') return out;
    ['intro', 'recap', 'credits'].forEach(function (t) {
      (Array.isArray(o[t]) ? o[t] : []).forEach(function (r) {
        if (!r || typeof r !== 'object') return;
        var s = r.start_ms === null || r.start_ms === undefined ? 0 : msOrNull(r.start_ms), e = msOrNull(r.end_ms);
        if (s === null || (e !== null && e <= s) || (e === null && t !== 'credits')) return;
        out.push([t, s, e]);
      });
    });
    return out;
  }
  /** IntroDB answer ({intro|recap|outro: {start_ms, end_ms} | null}) -> the same compact list (outro = credits). */
  function parseIntroDb(o) {
    var out = [];
    if (!o || typeof o !== 'object') return out;
    [['intro', 'intro'], ['recap', 'recap'], ['outro', 'credits']].forEach(function (p) {
      var r = o[p[0]]; if (!r || typeof r !== 'object') return;
      var s = msOrNull(r.start_ms), e = msOrNull(r.end_ms);
      if (s === null && typeof r.start_sec === 'number') s = msOrNull(r.start_sec * 1000);
      if (e === null && typeof r.end_sec === 'number') e = msOrNull(r.end_sec * 1000);
      if (s === null || (e !== null && e <= s) || (e === null && p[1] !== 'credits')) return;
      out.push([p[1], s, e]);
    });
    return out;
  }
  /** These databases do not say which cut of the episode they timed, so they are checked harder than AniSkip:
   *  an intro in the first half, a recap in the first third, credits only in the last quarter and the last 10 minutes. */
  function fromSegDb(list, durMs) {
    var out = { intro: null, recap: null, credits: null };
    (list || []).forEach(function (x) {
      if (!x || typeof x[1] !== 'number') return;
      var s = x[1], e = x[2];
      if (durMs && s >= durMs) return;
      if (x[0] === 'intro' && !out.intro && typeof e === 'number' && e - s >= MIN_INTRO_MS && e - s <= MAX_INTRO_MS && (!durMs || s < durMs / 2)) out.intro = [s, e];
      else if (x[0] === 'recap' && !out.recap && recapOk(s, e, durMs)) out.recap = [s, e];
      else if (x[0] === 'credits' && out.credits === null && durMs && s >= durMs * 0.75 && durMs - s <= MAX_DB_CREDITS_MS) out.credits = s;
    });
    return out;
  }
  /** "s2e5" for a normal episode file; null for anime numbered only by absolute episode, films and odd names. */
  function segEpisode(entry) {
    var p = (entry && entry.parsed) || {};
    if (!p.episodes || !p.episodes.length || p.absolute) return null;
    var s = p.season || 1, e = p.episodes[0];
    return s >= 0 && s < 200 && e > 0 && e < 5000 ? 's' + s + 'e' + e : null;
  }
  function segsKey(titleKey) { return 'g' + sha.sha256Hex(titleKey).slice(0, 24); }
  function segsTodo(rec, imdbId, keys, now) {
    var eps = rec && rec.imdbId === imdbId ? rec.eps || {} : {};
    return keys.filter(function (k, i) {
      if (!k || keys.indexOf(k) !== i) return false;
      var x = eps[k]; return !x || (!x.r.length && (now || Date.now()) - x.at > RETRY_EMPTY_MS);
    });
  }
  function mergeSegs(rec, titleKey, imdbId, found, now) {
    var out = { titleKey: titleKey, imdbId: imdbId, eps: {} }, old = rec && rec.imdbId === imdbId ? rec.eps || {} : {};
    Object.keys(old).forEach(function (k) { out.eps[k] = old[k]; });
    Object.keys(found).forEach(function (k) { out.eps[k] = { r: found[k], at: now || Date.now() }; });
    return out;
  }

  // ---------- marks made by the household ----------
  function seasonOf(entry) { var p = entry.parsed || {}; return p.season || 1; }
  function marksKey(titleKey, season) { return 'k' + sha.sha256Hex(titleKey + '|' + season).slice(0, 24); }
  /** what: "intro" (value [start, end]), "credits" (value start) or "clear". Returns the new record. */
  function applyMark(rec, entry, what, value, durMs) {
    var out = { titleKey: entry.titleKey, season: seasonOf(entry), intro: null, introFrom: null, creditsLeft: null, creditsFrom: null, items: {} };
    if (rec) { for (var k in out) if (rec[k] !== undefined && rec[k] !== null && k !== 'items') out[k] = rec[k]; for (var i in (rec.items || {})) out.items[i] = rec.items[i]; }
    var own = out.items[entry.itemId] ? { intro: out.items[entry.itemId].intro || null, credits: out.items[entry.itemId].credits === undefined ? null : out.items[entry.itemId].credits } : { intro: null, credits: null };
    if (what === 'intro') { own.intro = [Math.round(value[0]), Math.round(value[1])]; out.intro = own.intro; out.introFrom = entry.itemId; }
    else if (what === 'credits') {
      own.credits = Math.round(value);
      if (durMs) { out.creditsLeft = Math.round(durMs - value); out.creditsFrom = entry.itemId; }
    } else if (what === 'clear') {
      own = { intro: null, credits: null };
      if (out.introFrom === entry.itemId) { out.intro = null; out.introFrom = null; }
      if (out.creditsFrom === entry.itemId) { out.creditsLeft = null; out.creditsFrom = null; }
    }
    if (own.intro || own.credits !== null) out.items[entry.itemId] = own; else delete out.items[entry.itemId];
    return out;
  }

  /**
   * src: {marks: season record | null, chapters: [...] | null, aniskip: compact list | null, segs: compact list | null, durationMs}.
   * Returns {intro: {start, end, source} | null, recap: {start, end, source} | null, credits: {start, source} | null};
   * source is mark | chapters | aniskip | db | season.
   */
  function resolve(entry, src) {
    src = src || {};
    var dur = src.durationMs || 0, marks = src.marks || null, own = (marks && marks.items && marks.items[entry.itemId]) || {};
    var ch = fromChapters(src.chapters, dur), as = fromAniskip(src.aniskip, dur), db = fromSegDb(src.segs, dur), res = { intro: null, recap: null, credits: null };
    if (own.intro) res.intro = { start: own.intro[0], end: own.intro[1], source: 'mark' };
    else if (ch.intro) res.intro = { start: ch.intro[0], end: ch.intro[1], source: 'chapters' };
    else if (as.intro) res.intro = { start: as.intro[0], end: as.intro[1], source: 'aniskip' };
    else if (db.intro) res.intro = { start: db.intro[0], end: db.intro[1], source: 'db' };
    else if (marks && marks.intro && (!dur || marks.intro[1] < dur / 2)) res.intro = { start: marks.intro[0], end: marks.intro[1], source: 'season' };
    if (typeof own.credits === 'number') res.credits = { start: own.credits, source: 'mark' };
    else if (ch.credits !== null) res.credits = { start: ch.credits, source: 'chapters' };
    else if (as.credits !== null) res.credits = { start: as.credits, source: 'aniskip' };
    else if (db.credits !== null) res.credits = { start: db.credits, source: 'db' };
    else if (marks && typeof marks.creditsLeft === 'number' && dur && dur - marks.creditsLeft > dur / 2) res.credits = { start: dur - marks.creditsLeft, source: 'season' };
    var rc = ch.recap || as.recap || db.recap;
    if (rc) {
      res.recap = { start: rc[0], end: rc[1], source: ch.recap ? 'chapters' : as.recap ? 'aniskip' : 'db' };
      // a recap that runs into the intro ends where the intro starts, so "Sari peste intro" still gets its turn
      if (res.intro && res.recap.start < res.intro.start && res.recap.end > res.intro.start) res.recap.end = res.intro.start;
      if (res.intro && res.recap.start >= res.intro.start && res.recap.start < res.intro.end) res.recap = null;   // inside the intro: not a recap
      if (res.recap && res.recap.end - res.recap.start < MIN_RECAP_MS) res.recap = null;
    }
    return res;
  }
  /** True while the "Sari peste intro" button should show (not in the last second of the intro). */
  function inIntro(res, tMs) { return !!(res && res.intro && tMs >= res.intro.start && tMs < res.intro.end - 1000); }
  /** True while the "Sari peste rezumat" button should show (not in the last second of the recap). */
  function inRecap(res, tMs) { return !!(res && res.recap && tMs >= res.recap.start && tMs < res.recap.end - 1000); }
  /** When the next-episode card shows: at the end credits, else 20 s before the end. */
  function upNextAt(res, durMs) {
    if (!durMs || durMs < 120000) return null;
    if (res && res.credits && res.credits.start > durMs / 2 && res.credits.start < durMs - 3000) return res.credits.start;
    return durMs - FALLBACK_UPNEXT_MS;
  }

  var api = { fromChapters: fromChapters, aniskipUrl: aniskipUrl, parseAniskip: parseAniskip, fromAniskip: fromAniskip, aniskipEpisode: aniskipEpisode,
    skipsKey: skipsKey, aniskipTodo: aniskipTodo, mergeAniskip: mergeAniskip, marksKey: marksKey, seasonOf: seasonOf, applyMark: applyMark,
    segUrls: segUrls, parseTheIntroDb: parseTheIntroDb, parseIntroDb: parseIntroDb, fromSegDb: fromSegDb, segEpisode: segEpisode, segsKey: segsKey,
    segsTodo: segsTodo, mergeSegs: mergeSegs, imdbOk: imdbOk,
    resolve: resolve, inIntro: inIntro, inRecap: inRecap, upNextAt: upNextAt, COUNTDOWN_S: 10 };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.skips = api; }
})(this);
