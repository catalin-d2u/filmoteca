/* "Caută" (2026-12-13, variant B: a magnifier at the top, next to the profile): one search over the titles on the stick
 * and over TMDB (films and series, anime included), as the letters are typed.
 *  - the stick answers at once and offline: its titles' names, and the names their pictures were found under;
 *  - TMDB answers what is not on the stick (one /search/multi call per pause in typing), with the household's key;
 *  - the last searches of a profile are kept on the device (never on the stick).
 * Words match from their start, so "spy" finds "SPY x FAMILY" and "Bridge of Spies", accents and case do not count
 * ("pădure" finds "Padure"), and letters typed without the spaces still find the title ("spyx" → "SPY x FAMILY"). */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var R = isNode ? require('./recs') : g.HH.recs;
  var MAX_QUERY = 60, MAX_RECENT = 6, MAX_NET = 20;

  /** Comparable form keeping the words apart: lower case, no accents, letters and digits only. */
  function norm(s) {
    var t = String(s == null ? '' : s).toLowerCase();
    if (t.normalize) t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    t = t.replace(/[şș]/g, 's').replace(/[ţț]/g, 't').replace(/&/g, ' and ').replace(/['’`]/g, '');
    return t.replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
  }
  /** norm() of names, kept: the stick's titles are matched again at every letter (on an old TV, with a big library). */
  var NORMED = {}, nNormed = 0;
  function normed(s) {
    if (s == null || s === '') return '';
    var k = String(s), v = NORMED[k];
    if (v === undefined) { if (++nNormed > 20000) { NORMED = {}; nNormed = 1; } v = NORMED[k] = norm(k); }
    return v;
  }
  /** The text typed, as it is searched for ('' when there is nothing to search). */
  function clean(q) { return String(q == null ? '' : q).replace(/\s+/g, ' ').replace(/^\s+/, '').slice(0, MAX_QUERY); }

  /** How well a name matches (lower is better), or -1: 0 the whole name, 1 its start, 2 the start of a later word,
   *  3 the letters without their spaces, from the start of a word (3 letters or more). */
  function score(name, q) { return scoreNorm(norm(name), q); }
  function scoreNorm(n, q) {
    if (!n || !q) return -1;
    if (n === q) return 0;
    if (n.indexOf(q) === 0) return 1;
    if ((' ' + n).indexOf(' ' + q) >= 0) return 2;
    // typed without the spaces: from the start of a word on ("spyx", "xfamily"), never from the middle of one
    var cq = q.replace(/ /g, ''), words = n.split(' ');
    if (cq.length < 3) return -1;
    for (var i = 0; i < words.length; i++) if (words.slice(i).join('').indexOf(cq) === 0) return 3;
    return -1;
  }
  /** The titles on the stick matching the text, best first: [{t (the library title), score}]. metaOf(key): what was
   *  found about a title (its name there may differ from the folder's). */
  function stick(lib, metaOf, query, max) {
    var q = norm(clean(query)); if (!q) return [];
    var out = [];
    Object.keys((lib && lib.titles) || {}).forEach(function (k) {
      var t = lib.titles[k], m = metaOf ? metaOf(t.key) : null, best = -1;
      [t.title, m && m.name, m && m.original].forEach(function (n) { var s = scoreNorm(normed(n), q); if (s >= 0 && (best < 0 || s < best)) best = s; });
      if (best >= 0) out.push({ t: t, score: best, n: normed(t.title) });
    });
    out.sort(function (a, b) { return a.score - b.score || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0); });
    return out.slice(0, max || 40).map(function (x) { return { t: x.t, score: x.score }; });
  }

  /** The TMDB call for the text (titles in English, like everywhere else in the app), or null. */
  function request(query) {
    var q = clean(query).replace(/\s+$/, '');
    if (!norm(q)) return null;
    return { path: '/search/multi', query: { query: q, language: 'en-US', include_adult: 'false', page: 1 } };
  }
  /** TMDB's answer as suggestions, in its order: films and series only (no people), without the ones on the stick
   *  (onStick(c) → truthy; they are shown from the stick) and without the nameless or unknown ones with no picture. */
  function fromTmdb(answer, onStick, max) {
    var seen = {}, out = [];
    ((answer && answer.results) || []).forEach(function (r) {
      if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv')) return;
      var c = R.fromTmdb(r, r.media_type);
      if (!c || seen[c.id] || (!c.poster && !(c.votes >= 20)) || (onStick && onStick(c))) return;
      seen[c.id] = 1; out.push(c);
    });
    return out.slice(0, max || MAX_NET);
  }

  /** The last searches with this one first (one per text, accents and case aside). */
  function remember(list, query) {
    var q = clean(query).replace(/\s+$/, ''), k = norm(q);
    var rest = (Array.isArray(list) ? list : []).filter(function (x) { return typeof x === 'string' && norm(x) && norm(x) !== k; });
    return (k ? [q] : []).concat(rest).slice(0, MAX_RECENT);
  }

  var api = { norm: norm, clean: clean, score: score, stick: stick, request: request, fromTmdb: fromTmdb, remember: remember, MAX_RECENT: MAX_RECENT, MAX_QUERY: MAX_QUERY };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.search = api; }
})(this);
