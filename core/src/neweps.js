/* "Episoade noi" (TV, 2026-12-19): episodes of the series and anime a profile follows that have aired but are not on the
 * stick yet. A profile follows a series when it played one of its episodes in the last FOLLOW_MS. The air dates come from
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

  /** Where the last episode on the stick is in the aired list (-1: none of them could be placed). Same matching as the
   *  artwork (meta.episodeFor): season and number, else the absolute number (anime). A file with two episodes counts its last. */
  function stickIndex(aired, entries) {
    var at = {}, best = -1;
    aired.forEach(function (ep, i) { at['s' + ep.s + 'e' + ep.n] = i; });
    (entries || []).forEach(function (en) {
      var p = (en && en.parsed) || {}, eps = p.episodes, i = -1;
      if (eps && eps.length) {
        var last = eps[eps.length - 1], k = 's' + (p.season || 1) + 'e' + last;
        if (at.hasOwnProperty(k)) i = at[k];
        else if (!p.season && last >= 1 && last <= aired.length) i = last - 1;
      } else if (p.absolute && p.absolute >= 1) {
        // "Season 2/Frieren - 03.mkv": the number counts inside that season when TVmaze has it; otherwise it is absolute
        var ks = 's' + (p.season || 0) + 'e' + p.absolute;
        if (p.season && at.hasOwnProperty(ks)) i = at[ks];
        else if (p.absolute <= aired.length) i = p.absolute - 1;
      }
      if (i > best) best = i;
    });
    return best;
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

  /**
   * Everything for the screens. profiles: [{profileId, prog}], aired: {titleKey: {eps}}.
   * Answers {byProfile: {pid: [ep]}, all: [ep with followers]} where ep = {id, key, title, s, n, label, at, name}; newest first.
   */
  function build(profiles, lib, aired, now) {
    now = now || Date.now();
    var byTitle = {}, byProfile = {}, followers = {};
    profiles.forEach(function (p) {
      var f = followed(p.prog, lib, now);
      byProfile[p.profileId] = [];
      Object.keys(f).forEach(function (key) { (followers[key] = followers[key] || []).push(p.profileId); });
    });
    Object.keys(followers).forEach(function (key) {
      var t = lib.titles[key], a = aired && aired[key];
      if (!t || !a || !a.eps) return;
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
    return { byProfile: byProfile, all: all, followed: Object.keys(followers) };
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

  var api = { followed: followed, parseAired: parseAired, stickIndex: stickIndex, newEpisodes: newEpisodes, onStick: onStick, stale: stale,
    build: build, arrivals: arrivals, keepHistory: keepHistory, fetchAired: fetchAired, label: label, idOf: idOf,
    FOLLOW_MS: FOLLOW_MS, NEW_MS: NEW_MS, REFRESH_MS: REFRESH_MS, RETRY_MS: RETRY_MS, HISTORY_MS: HISTORY_MS };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.neweps = api; }
})(this);
