/* "Episoade noi" (TV, 2026-12-19): episodes of the series and anime a profile follows that have aired but are not on the
 * stick yet. A profile follows a series when it saw at least one season of it (2026-12-20, the user's rule: a series
 * started and dropped after an episode or two gives no news); see seasonSeen. The air dates come from
 * TVmaze (free, no key; only the series name and year go out, never what was watched). An episode counts as new when it
 * aired in the last NEW_MS and comes after the last episode that the stick has, so a series with old seasons missing does
 * not flood the list. Pure functions, tested in core/test; the TV's JS service runs fetchAired (Node 12, ES5 only).
 * The app (webos/app/js/neweps.js) keeps the answers, the "seen" marks and the "A apărut pe stick" history. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var P = isNode ? require('./progress') : g.HH.progress, M = isNode ? require('./meta') : g.HH.meta;
  var DAY = 86400000;
  var FOLLOW_MS = 60 * DAY, NEW_MS = 30 * DAY, REFRESH_MS = 12 * 3600000, RETRY_MS = 3600000, HISTORY_MS = 30 * DAY;

  function two(n) { return n < 10 ? '0' + n : String(n); }
  function label(ep) { return 'S' + two(ep.s) + 'E' + two(ep.n); }
  function idOf(titleKey, ep) { return titleKey + '|s' + ep.s + 'e' + ep.n; }

  /** The series (and anime) that a profile played in the last FOLLOW_MS: {titleKey: last played ms}. */
  function followed(prog, lib, now) {
    var out = {}, since = (now || Date.now()) - FOLLOW_MS;
    Object.keys(prog || {}).forEach(function (itemId) {
      var r = prog[itemId], e = lib && lib.byItem && lib.byItem[itemId];
      if (!r || !e || e.kind === 'movie' || !lib.titles[e.titleKey]) return;
      var at = P.playedAt(r);
      if (at >= since && !(out[e.titleKey] >= at)) out[e.titleKey] = at;
    });
    return out;
  }

  /** TVmaze's episode list → regular episodes in order, with the air time: [{s, n, at, name}]. Specials (no number) are left out. */
  function parseAired(list) {
    var out = [];
    (list || []).forEach(function (e) {
      if (!e || typeof e.season !== 'number' || typeof e.number !== 'number' || e.season < 1) return;
      var at = Date.parse(e.airstamp || '') || (e.airdate ? Date.parse(e.airdate + 'T12:00:00Z') : NaN);
      out.push({ s: e.season, n: e.number, at: isFinite(at) ? at : null, name: e.name ? String(e.name).slice(0, 120) : null });
    });
    return out;
  }

  function placesIndex(aired) { var at = {}; aired.forEach(function (ep, i) { at['s' + ep.s + 'e' + ep.n] = i; }); return at; }
  /** Where one file sits in the aired list: its indexes (a file with two episodes has two; none when it cannot be placed).
   *  Same matching as the artwork (meta.episodeFor): season and number, else the absolute number (anime). */
  function places(aired, at, p) {
    var out = [];
    if (p.episodes && p.episodes.length) {
      p.episodes.forEach(function (n) {
        var k = 's' + (p.season || 1) + 'e' + n;
        if (at.hasOwnProperty(k)) out.push(at[k]);
        else if (!p.season && n >= 1 && n <= aired.length) out.push(n - 1);
      });
    } else if (p.absolute && p.absolute >= 1) {
      // "Season 2/Frieren - 03.mkv": the number counts inside that season when TVmaze has it; otherwise it is absolute
      var ks = 's' + (p.season || 0) + 'e' + p.absolute;
      if (p.season && at.hasOwnProperty(ks)) out.push(at[ks]);
      else if (p.absolute <= aired.length) out.push(p.absolute - 1);
    }
    return out;
  }
  /** Where the last episode on the stick is in the aired list (-1: none of them could be placed). */
  function stickIndex(aired, entries) {
    var at = placesIndex(aired), best = -1;
    (entries || []).forEach(function (en) { places(aired, at, (en && en.parsed) || {}).forEach(function (i) { if (i > best) best = i; }); });
    return best;
  }

  /** Seen to the end for this rule: marked watched, or stopped in the last tenth (a season finale has no next-episode
   *  countdown to mark it, and is often left during the end credits). */
  function seenToEnd(r) { return !!r && (!!r.watched || (r.durationMs > 0 && r.positionMs >= 0.9 * r.durationMs)); }

  /** Did the profile see at least one season? A season counts when every episode of it on the stick is seen to the end (two
   *  at least, or all it aired if fewer; one is enough past the first episode of the season, or in a later season when
   *  no earlier season on the stick was left unwatched; one aired in the last NEW_MS may still wait), and none of the episodes after the last one there aired more than NEW_MS ago:
   *  a whole season seen, or one still airing that the profile is caught up with. Episodes deleted from the stick to make
   *  room do not count against it. A series tried for an episode or two and left gives no news: the rest of its season
   *  is on the stick unwatched, or aired long ago and was never put there. prog: {itemId: progress record}.
   *  (An old missing episode put on the stick and not watched yet stops the news until it is watched.) */
  function seasonSeen(prog, aired, entries, now) {
    now = now || Date.now();
    var at = placesIndex(aired), old = now - NEW_MS, S = {}, first = Infinity;
    aired.forEach(function (ep) { if (ep.s < first) first = ep.s; });
    (entries || []).forEach(function (en) {
      if (!en) return;
      var w = seenToEnd(prog && prog[en.itemId]);
      places(aired, at, en.parsed || {}).forEach(function (i) {
        var g = S[aired[i].s] || (S[aired[i].s] = { last: -1, all: true, seen: {}, n: 0, top: -1 });
        if (i > g.last) g.last = i;
        if (w) { if (!g.seen[i]) { g.seen[i] = true; g.n++; } if (i > g.top) g.top = i; }
        else if (!(aired[i].at !== null && aired[i].at >= old)) g.all = false;   // a new one just put on the stick may wait
      });
    });
    function done(k) { return S[k].all; }
    return Object.keys(S).some(function (k) {
      var g = S[k], out = 0, gap = false, start = -1;
      if (!g.all) return false;
      aired.forEach(function (ep, j) {
        if (String(ep.s) !== k) return;
        if (start < 0) start = j;
        if (ep.at === null) return;
        if (ep.at <= now) out++;
        if (j > g.last && ep.at < old) gap = true;   // aired long ago and never put on the stick
      });
      if (gap || !g.n) return false;
      if (g.n >= Math.min(2, out)) return true;
      // one episode watched: enough past the season's first one (the ones before deleted to make room), or in a later
      // season when no earlier season on the stick was left unwatched by this profile (not just a taste of it)
      if (+k === first) return g.top > start;
      return Object.keys(S).every(function (e) { return +e >= +k || done(e); });
    });
  }

  /** The series worth asking TVmaze about (their seasons are checked with the air dates): played in the last FOLLOW_MS, or
   *  with every file of one season on the stick watched (finished a while ago, its next season may be out now). */
  function candidates(prog, lib, now) {
    var out = followed(prog, lib, now), keys = {};
    Object.keys(prog || {}).forEach(function (itemId) {
      var e = lib && lib.byItem && lib.byItem[itemId];
      if (e && e.kind !== 'movie' && lib.titles[e.titleKey] && !out.hasOwnProperty(e.titleKey)) keys[e.titleKey] = true;
    });
    Object.keys(keys).forEach(function (key) {
      var groups = {};
      lib.titles[key].entries.forEach(function (en) {
        var p = en.parsed || {}, s = p.season || (p.absolute ? 1 : 0), r = prog[en.itemId], g = groups[s] || (groups[s] = { all: true, at: 0, n: 0, past1: false });
        g.n++;
        if (!seenToEnd(r)) g.all = false;
        else { g.at = Math.max(g.at, P.playedAt(r)); if ((p.episodes && p.episodes[0] > 1) || p.absolute > 1) g.past1 = true; }
      });
      // a single first episode tried and left is not asked about for ever
      Object.keys(groups).forEach(function (s) { var g = groups[s]; if (g.all && (g.n > 1 || g.past1) && !(out[key] >= g.at)) out[key] = g.at; });
    });
    return out;
  }

  /** The new episodes of one series: aired after the last one on the stick, in the last NEW_MS, not in the future. */
  function newEpisodes(aired, entries, now) {
    now = now || Date.now();
    var i = stickIndex(aired, entries);
    if (i < 0) return [];
    return aired.slice(i + 1).filter(function (ep) { return ep.at !== null && ep.at <= now && ep.at >= now - NEW_MS; });
  }

  /** Is this episode on the stick now? (to move it from "new" to "A apărut pe stick") */
  function onStick(aired, entries, ep) {
    var j = -1; aired.forEach(function (x, i) { if (x.s === ep.s && x.n === ep.n) j = i; });
    return j >= 0 && stickIndex(aired, entries) >= j;
  }

  /** Answers kept per series (TVmaze id, episodes, when) are asked again after REFRESH_MS, a failed one after RETRY_MS. */
  function stale(rec, now) {
    if (!rec || typeof rec.at !== 'number') return true;
    var age = (now || Date.now()) - rec.at;
    return age < 0 || age > (rec.failed ? RETRY_MS : REFRESH_MS);
  }

  /** "Lista mea" (2026-12-20, the user's wish): a series a profile keeps in its list is followed even before it is on the
   *  stick and without a season seen. Its key in the aired answers and in the episodes' ids: LIST + the list item's id. */
  var LIST = 'list:';
  function isListKey(key) { return typeof key === 'string' && key.indexOf(LIST) === 0; }
  function listSeries(it) { return !!(it && typeof it.id === 'string' && it.name && it.kind !== 'movie' && it.type !== 'movie' && it.format !== 'MOVIE'); }
  /** The episodes of a series not on the stick that are news: aired in the last NEW_MS, not in the future. */
  function recentAired(aired, now) { return (aired || []).filter(function (ep) { return ep.at !== null && ep.at <= now && ep.at >= now - NEW_MS; }); }

  /**
   * Everything for the screens. profiles: [{profileId, prog, listed: [list item {id, name, original, year, kind, poster}],
   * arrived: [{key: titleKey, listId} of a series of the list that is on the stick (came lately)]}], aired: {key: {eps, tvmazeId}}.
   * opts.tvmaze: {TVmaze id: titleKey} of the stick's series known from their details (a list item that is one of them
   * under another name is followed as that title).
   * Answers {byProfile: {pid: [ep]}, all: [ep with followers], followed: [key], candidates: [key to ask TVmaze about],
   * listed: {key: list item}, listToStick: {list key: titleKey}} where ep = {id, key, title, s, n, label, at, name,
   * listId?, poster?}; newest first.
   */
  function build(profiles, lib, aired, now, opts) {
    now = now || Date.now();
    var byTitle = {}, byProfile = {}, followers = {}, cand = {}, listed = {}, listToStick = {}, byTv = {};
    Object.keys((opts && opts.tvmaze) || {}).forEach(function (id) { if (lib.titles[opts.tvmaze[id]]) byTv[id] = opts.tvmaze[id]; });
    Object.keys(aired || {}).forEach(function (k) { var a = aired[k]; if (!isListKey(k) && a && a.tvmazeId && lib.titles[k]) byTv[a.tvmazeId] = k; });
    function follow(key, pid) { var f = followers[key] || (followers[key] = []); if (f.indexOf(pid) < 0) f.push(pid); }
    function played(prog, key) { return lib.titles[key].entries.some(function (en) { return !!(prog && prog[en.itemId]); }); }
    profiles.forEach(function (p) {
      var c = candidates(p.prog, lib, now), pid = p.profileId;
      byProfile[pid] = [];
      Object.keys(c).forEach(function (key) {
        cand[key] = true;
        var t = lib.titles[key], a = aired && aired[key];
        if (t && a && a.eps && seasonSeen(p.prog, a.eps, t.entries, now)) follow(key, pid);
      });
      // a series of the list now on the stick: followed there until the profile plays it (then its seasons decide,
      // the user's rule: one started and not liked gives no news)
      function asStick(key, listId) {
        if (!lib.titles[key] || lib.titles[key].kind === 'movie') return;
        if (listId) listToStick[LIST + listId] = key;
        cand[key] = true;
        if (!played(p.prog, key)) follow(key, pid);
      }
      (p.arrived || []).forEach(function (x) { if (typeof x === 'string') asStick(x, null); else if (x && x.key) asStick(x.key, x.listId || null); });
      (p.listed || []).forEach(function (it) {
        if (!listSeries(it)) return;
        var key = LIST + it.id, a = aired && aired[key];
        cand[key] = true;
        if (a && a.tvmazeId && byTv[a.tvmazeId]) { asStick(byTv[a.tvmazeId], it.id); return; }   // on the stick under another name
        listed[key] = it; follow(key, pid);
      });
    });
    Object.keys(followers).forEach(function (key) {
      var a = aired && aired[key];
      if (!a || !a.eps) return;
      if (isListKey(key)) {
        var it = listed[key];
        byTitle[key] = recentAired(a.eps, now).map(function (ep) {
          return { id: idOf(key, ep), key: key, title: it.name, s: ep.s, n: ep.n, label: label(ep), at: ep.at, name: ep.name, listId: it.id, poster: it.poster || null };
        });
        return;
      }
      var t = lib.titles[key];
      if (!t) return;
      byTitle[key] = newEpisodes(a.eps, t.entries, now).map(function (ep) {
        return { id: idOf(key, ep), key: key, title: t.title, s: ep.s, n: ep.n, label: label(ep), at: ep.at, name: ep.name };
      });
    });
    var all = [];
    Object.keys(byTitle).forEach(function (key) {
      byTitle[key].forEach(function (ep) {
        followers[key].forEach(function (pid) { byProfile[pid].push(ep); });
        var c = {}; for (var f in ep) c[f] = ep[f]; c.followers = followers[key].slice(); all.push(c);
      });
    });
    function newest(a, b) { return (b.at - a.at) || (a.id < b.id ? -1 : 1); }
    Object.keys(byProfile).forEach(function (pid) { byProfile[pid].sort(newest); });
    all.sort(newest);
    return { byProfile: byProfile, all: all, followed: Object.keys(followers), candidates: Object.keys(cand), listed: listed, listToStick: listToStick };
  }

  /** Episodes that were new before and are on the stick now: they go to the profile's history ("A apărut pe stick"). */
  function arrivals(before, lib, aired) {
    return (before || []).filter(function (ep) {
      var t = lib.titles[ep.key], a = aired && aired[ep.key];
      return t && a && a.eps && onStick(a.eps, t.entries, ep);
    });
  }
  /** The history kept for the bell: the newest first, nothing older than HISTORY_MS, each episode once, at most 30. */
  function keepHistory(hist, add, now) {
    now = now || Date.now();
    var seen = {}, out = [];
    (add || []).concat(hist || []).forEach(function (h) {
      if (!h || typeof h.id !== 'string' || seen[h.id] || !(h.arrivedAt > now - HISTORY_MS)) return;
      seen[h.id] = true; out.push(h);
    });
    out.sort(function (a, b) { return b.arrivedAt - a.arrivedAt; });
    return out.slice(0, 30);
  }

  /**
   * The air dates of one series from TVmaze. q: {title, year, kind, tvmazeId}. getJson(url) resolves the parsed JSON (null
   * for 404) and rejects when TVmaze cannot be reached. Resolves {tvmazeId, eps} or {tvmazeId: null, eps: null} when
   * TVmaze does not know the series.
   */
  function fetchAired(q, getJson) {
    var id = typeof q.tvmazeId === 'number' && q.tvmazeId > 0 ? q.tvmazeId : null;
    function episodes(showId) {
      return getJson('https://api.tvmaze.com/shows/' + showId + '/episodes').then(function (list) { return { tvmazeId: showId, eps: list ? parseAired(list) : null }; });
    }
    if (id) return episodes(id);
    var c = M.clean(q.title, q.year);
    return getJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(c.q)).then(function (arr) {
      var show = M.pickShow(arr, c.year);
      return show && typeof show.id === 'number' ? episodes(show.id) : { tvmazeId: null, eps: null };
    });
  }

  var api = { followed: followed, candidates: candidates, LIST: LIST, isListKey: isListKey, listSeries: listSeries, seasonSeen: seasonSeen, parseAired: parseAired, stickIndex: stickIndex, newEpisodes: newEpisodes, onStick: onStick, stale: stale,
    build: build, arrivals: arrivals, keepHistory: keepHistory, fetchAired: fetchAired, label: label, idOf: idOf,
    FOLLOW_MS: FOLLOW_MS, NEW_MS: NEW_MS, REFRESH_MS: REFRESH_MS, RETRY_MS: RETRY_MS, HISTORY_MS: HISTORY_MS };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.neweps = api; }
})(this);
