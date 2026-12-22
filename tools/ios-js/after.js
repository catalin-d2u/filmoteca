/* What the iOS screens (SwiftUI) ask of the TV's code: one call per screen action, plain data back. The texts are
 * made here from the TV's own strings and rules (webos/app/js/ui.js recMeta, whyChips, srcLine, subText, whereBox), as
 * plain text, so the iPhone says exactly what the TV says. */
var IOS = (function () {
  'use strict';
  var R = HH.recs, D = HH.discover, cancelled = {};
  function T() { return window.T; }
  function L() { return window.LANG; }
  function esc(s) { return s; }   // the TV's helpers escape HTML; the iPhone draws plain text
  function genreText(keys, n) { return (keys || []).map(function (k) { return R.genreLabel(k, L()); }).filter(Boolean).slice(0, n || 2); }
  function voteText(v) { return L() === 'en' ? v.toFixed(1) : v.toFixed(1).replace('.', ','); }
  function runtimeText(m) { if (!m) return ''; var h = Math.floor(m / 60); return h ? h + 'h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + 'm' : m + ' ' + T().minutesShort; }
  /** recMeta as parts: {match, years, vote: {text, src}, rest: [...]}. */
  function meta(c, d, noPct, nGenres) {
    var x = d || c, years = x.year ? String(x.year) : '', rest = [];
    if (x.year && x.type !== 'movie' && (x.running || (x.endYear && x.endYear > x.year))) years = x.year + '–' + (x.running ? (L() === 'en' ? 'present' : 'prezent') : x.endYear);
    ((d && d.genreNames && d.genreNames.length ? d.genreNames : genreText((d && d.genres) || c.genres, 3))).slice(0, nGenres || 3).forEach(function (g) { rest.push(g); });
    if (x.type === 'movie' && ((d && d.runtime) || c.runtime)) rest.push(runtimeText((d && d.runtime) || c.runtime));
    if (d && x.type !== 'movie' && d.seasonCount) rest.push(d.seasonCount === 1 ? T().seasonOne : T().seasonsN.replace('{n}', d.seasonCount));
    if (d && x.type === 'anime' && d.episodes) rest.push(d.episodes + T().episodesN);
    if (d && x.type !== 'movie' && (d.ended || d.running)) rest.push(d.ended ? T().endedL : T().runningL);
    return { match: c.pct && !noPct ? T().matchPct.replace('{n}', c.pct) : null, years: years || null,
      vote: c.imdb ? { text: Cine.ratingText(c), src: 'IMDb' } : c.cine && c.cine.soon ? null   // in cinemas now / not out yet
        : typeof x.vote === 'number' && x.vote > 0 ? { text: voteText(x.vote), src: c.src === 'anilist' ? 'AniList' : 'TMDB' } : null, rest: rest };
  }
  function why(c) {
    var out = [];
    if (c.because && c.because[0]) out.push({ text: T().becauseYouWatched.replace('{name}', c.because[0]), main: true });
    if (c.because && c.because[1]) out.push({ text: T().alsoWatched.replace('{name}', c.because[1]) });
    var g = genreText(c.shared, 2); if (g.length) out.push({ text: T().likeYourTaste.replace('{genres}', g.join(', ')) });
    return out;
  }
  function blurb(c, d) { return d ? d.overview || c.overview || '' : L() === 'en' || c.src === 'anilist' ? c.overview || '' : ''; }
  function recSub(c) { return genreText(c.shared && c.shared.length ? c.shared : c.genres, 2).join(' • ') || String(c.year || ''); }
  function fromText(f) {
    if (!f) return '';
    if (typeof f === 'string') return f;
    return f.t === 'because' ? T().becauseYouWatched.replace('{name}', f.name) : f.t === 'like' ? T().likeTitle.replace('{name}', f.name) : f.t === 'disc' ? T().fromDiscover.replace('{name}', f.name) : f.t === 'search' ? T().fromSearch.replace('{name}', f.name) : '';
  }
  function whenAdded(at) {
    var d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
    return d <= 0 ? T().addedToday : d === 1 ? T().addedYesterday : T().addedDaysAgo.replace('{n}', d);
  }
  function provName(k) { return k === 'cin' ? T().dcCinema : (D.provider(k) || {}).name || ''; }
  function provFull(k) { var r = D.regionOf(k); return provName(k) + (r !== D.REGION && T()['dcIn_' + r] ? ' (' + T()['dcIn_' + r] + ')' : ''); }
  function provColor(k) { var p = D.provider(k); return p ? p.color : null; }
  /** "Unde îl vezi" lines: [{label, items: [{name, color}]}] and the next or latest episode. */
  function where(d) {
    if (!d) return [];
    var parts = [], w = d.where, now = Date.now();
    function items(list) { return list.map(function (x) { var p = x.key && D.provider(x.key), there = x.region && T()['dcIn_' + x.region] ? ' (' + T()['dcIn_' + x.region] + ')' : ''; return { name: x.name + there, color: p ? p.color : '#9aa3b5' }; }); }
    if (w && w.sub.length) parts.push({ label: T().whereSub, items: items(w.sub) });
    if (w && w.free && w.free.length) parts.push({ label: T().whereFree, items: items(w.free) });
    if (w && w.buy.length) parts.push({ label: T().whereBuy, items: items(w.buy) });
    if (!w && d.whereAsked) parts.push({ label: '', text: T().whereNone });
    var last = d.lastEp, lastAt = last ? Date.parse(last.date) : NaN;
    if (d.nextEp && d.nextEp.s && d.nextEp.e) parts.push({ label: T().nextEpisode, text: T().nextEpisodeText.replace('{s}', d.nextEp.s).replace('{e}', d.nextEp.e).replace('{date}', D.dayMonth(d.nextEp.date, L(), true)) });
    else if (last && last.s && lastAt <= now && now - lastAt < 45 * 864e5) parts.push({ label: T().season + ' ' + last.s, text: T().lastEpisodeText.replace('{date}', D.dayMonth(last.date, L(), true)) });
    return parts;
  }
  /** A film in "Cinema Craiova": which cinemas have it and, when it is not out yet, from when. */
  function whereCinema(c) {
    if (!c.cine) return [];
    var s = Cine.srcParts(c);
    return [{ label: T().whereCinema, text: s.soon ? s.text : undefined, items: c.cine.at.map(function (k) { var x = HH.cinema.cinema(k); return { name: x.name, color: x.color }; }) }];
  }
  function crew(d) {
    var lines = [];
    if (!d) return lines;
    if (d.directors && d.directors.length) lines.push({ label: T().director, text: d.directors.join(', ') });
    if (d.creators && d.creators.length) lines.push({ label: T().createdBy, text: d.creators.join(', ') });
    if (d.studios && d.studios.length) lines.push({ label: T().studio, text: d.studios.join(', ') });
    if (d.cast && d.cast.length) lines.push({ label: T().starring, text: d.cast.join(', ') });
    if (d.collection) lines.push({ label: T().partOf, text: d.collection });
    return lines;
  }
  function seasons(d) {
    return ((d && d.seasons) || []).map(function (s) {
      return { title: T().season + ' ' + s.n, text: [s.year, s.eps + ' ' + T().epsShort, s.vote ? '★ ' + voteText(s.vote) : ''].filter(Boolean).join(' • ') };
    });
  }
  // ---------- Descoperă texts ----------
  function genreName(g) { return g.name[L() === 'en' ? 1 : 0]; }
  function rowName(r) { var g = D.genre(Disc.genre()); return (T()['dcRow_' + r.name] || '').replace('{p}', r.p ? provFull(r.p) : '') + (g ? ' · ' + genreName(g) : ''); }
  function srcLine(c, d, onStick) {
    if (onStick) return { text: T().dcSrc_stick, stick: true };
    if (c.cine) return Cine.srcParts(c);
    var s = c.dsrc || {}, p = s.p ? (s.here ? provName(s.p) : provFull(s.p)) : '', date = s.date ? D.dayMonth(s.date, L(), true) : '', text = '', soon = false, last = d && d.lastEp;
    if (s.t === 'newOn') {
      text = T().dcSrc_newOn.replace('{p}', p);
      if (last && last.s && Date.parse(last.date) <= Date.now() && Date.now() - Date.parse(last.date) < 45 * 864e5) text += ' · ' + T().dcSeasonDate.replace('{s}', last.s).replace('{date}', D.dayMonth(last.date, L(), true));
    } else if (s.t === 'on') text = T().dcSrc_on.replace('{p}', p);
    else if (s.t === 'popular') text = T().dcSrc_popular;
    else if (s.t === 'popularNow') text = T().dcSrc_popularNow;
    else if (s.t === 'cinema') text = T().dcSrc_cinema;
    else if (s.t === 'cinemaOn') { text = T().dcSrc_cinemaOn.replace('{date}', date); soon = true; }
    else if (s.t === 'episodeOn') {
      soon = true;
      text = (s.e === 1 && s.s ? (p ? T().dcSrc_seasonOn : T().dcSrc_season) : (p ? T().dcSrc_episodeOn : T().dcSrc_episode)).replace('{s}', s.s).replace('{p}', p).replace('{date}', date);
    } else if (s.t === 'top') text = T().dcSrc_top;
    else if (s.t === 'gem') text = T().dcSrc_gem;
    else if (s.t === 'premiere') text = T().dcSrc_premiere.replace('{date}', date);
    return text ? { text: text, soon: soon, color: s.p ? provColor(s.p) : null } : null;
  }
  function discSub(c) {
    if (c.cine) return Cine.subText(c);
    var n = c.note;
    if (n === 'newSeries') return T().dcNewSeries;
    if (n === 'newEpisodes') return T().dcNewEpisodes;
    if (n === 'film') return T().dcFilm + (c.year ? ' · ' + c.year : '');
    if (n === 'series') return T().dcSeries + (c.year ? ' · ' + c.year : '');
    if (n && n.s) return T().season + ' ' + n.s;
    return genreText(c.genres, 2).join(' • ') || String(c.year || '');
  }
  function noteOf(p, has) {
    p = p || {};
    if (p.cineIn || p.cineCx) return Cine.note(p, has).replace('apasă din nou OK pe', 'apasă din nou pe').replace('press OK on “Craiova cinemas” again', 'tap “Craiova cinemas” again');   // no remote here
    return p.badKey ? T().recsBadKey : p.noKey ? T().dcNoKey : p.keyUnread ? T().dcKeyUnread : p.offline ? (has ? T().dcOfflineOld : T().dcOffline) : '';
  }
  function troubled(p) { return !!(p && (p.noKey || p.badKey || p.keyUnread || p.offline || p.cineIn || p.cineCx)); }

  /** A suggestion with what the iPhone draws on its card and cover. */
  function dress(pid, c, stick, disc) {
    var o = {}; for (var k in c) o[k] = c[k];
    var st = stick(c);
    o.ui = { stickKey: st ? st.key : null, inList: Recs.inList(pid, c.id), sub: disc ? discSub(c) : recSub(c), meta: meta(c, null, !!disc, 2), why: disc ? [] : why(c),
      blurb: blurb(c, null), src: disc ? srcLine(c, null, !!st) : null, prov: c.prov ? { name: provName(c.prov), color: provColor(c.prov) } : null,
      date: c.date ? D.dayMonth(c.date, L()) : null };
    if (c.cine) {   // "Cinema Craiova": the cinemas' dots, the next hours, the trailer the cinema has
      o.ui.cine = { soon: !!c.cine.soon, dots: c.cine.at.map(function (k) { return HH.cinema.cinema(k).color; }), next: Cine.nextText(c, 1), nextAll: Cine.nextText(c, 3), yt: c.yt || null };
    }
    return o;
  }
  // ---------- Pentru tine ----------
  function forYouPage(pid, cache, refreshing) {
    var stick = Recs.stickCheck(), p = (cache && cache.problems) || {};
    if (!cache) return { loading: true };
    var vis = Recs.visible(pid, cache), items = {};
    Object.keys(vis.items).forEach(function (id) { items[id] = dress(pid, vis.items[id], stick, false); });
    var note = p.badKey ? T().recsBadKey : p.keyUnread ? T().recsKeyUnread : p.offline ? (vis.rows.length ? T().recsOfflineOld : T().recsOffline) : p.noKey ? T().recsNoKey : '';
    var rows = vis.rows.map(function (r) {
      return { name: r.type === 'seed' ? T().becauseYouWatched.replace('{name}', r.name) : ({ movie: T().moviesForYou, show: T().showsForYou, anime: T().animeForYou })[r.kind], ids: r.ids };
    });
    var empty = !rows.length ? (p.noHistory ? T().recsNoHistory : note || T().recsNone) : null;
    return { items: items, rows: rows, note: rows.length ? note || null : (note && p.noHistory ? note : null), empty: empty, refreshing: !!refreshing };
  }
  // ---------- Descoperă ----------
  function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, L() === 'en' ? ',' : '.'); }
  function discPage(pid, st) {
    if (!st) return null;
    var stick = Recs.stickCheck(), nope = Recs.local(pid).nope.items || {}, items = {}, rows = [];
    (st.rows || []).forEach(function (r) {
      var ids = r.ids.filter(function (id) { return !nope[id] && st.items[id]; }); if (!ids.length && !st.cine) return;
      var row = { name: r.name, title: rowName(r), ids: ids, canAsk: !!D.ROW_CALLS[r.name], pages: Disc.pagesOf(Disc.chip(), r.name), maxPages: D.maxPages(r.name) };
      if (typeof r.total === 'number') row.count = T()['allCount_' + Disc.all().type].replace('{n}', num(r.total));
      if (r.name === 'cineSoon') row.groups = Cine.soonGroups(ids, st.items);
      rows.push(row);
      ids.forEach(function (id) { if (!items[id]) { items[id] = dress(pid, st.items[id], stick, true); Recs.know(st.items[id]); } });
    });
    var g = D.genre(Disc.genre()), chip = Disc.chip();
    var empty = !g ? T().dcEmpty : !g.tv && chip === 'series' ? T().genFilmsOnlyHere.replace('{g}', genreName(g)) : T().genEmpty.replace('{g}', genreName(g));
    var note = noteOf(st.problems, rows.length > 0);
    if (st.cine) {
      return { items: items, rows: rows, note: note || null, empty: rows.length ? null : (note || T().cineEmpty), stale: !!st.stale, troubled: troubled(st.problems), maxPages: 1,
        cine: { empty: T().cineEmpty, updated: st.at ? Cine.updatedText(st.at) : '', filter: Cine.filter(), filters: [{ key: 'all', name: T().cineAll, color: null }].concat(HH.cinema.CINEMAS.map(function (x) { return { key: x.key, name: x.name, color: x.color }; })) } };
    }
    return { items: items, rows: rows, note: note || null, empty: rows.length ? null : (note || empty), stale: !!st.stale, troubled: troubled(st.problems), maxPages: D.MAX_PAGES };
  }

  // ---------- "Caută" (as webos/app/js/ui.js SCREENS.search writes it) ----------
  function kindText(kind, year) { return (kind === 'anime' ? T().srAnime : kind === 'movie' ? T().srFilm : T().srSeries) + (year ? ' · ' + year : ''); }
  function provOf(w) { if (!w) return null; var p = w.key && D.provider(w.key); return { name: w.name, color: p ? p.color : '#9aa3b5' }; }
  function searchDress(pid, c, stick) {
    var o = dress(pid, c, stick, false), w = Find.whereKnown(c.id);
    o.ui.sub = kindText(c.kind, c.year); if (w) o.ui.prov = provOf(w);
    return o;
  }
  function searchNote(p) { p = p || {}; return p.badKey ? T().srBadKey : p.noKey ? T().srNoKey : p.keyUnread ? T().srKeyUnread : p.offline ? T().srOffline : null; }
  function netPage(pid, q, r) {
    var stick = Recs.stickCheck(), text = String(q || '').replace(/\s+$/, '');
    return { items: r.items.filter(function (c) { return !stick(c); }).map(function (c) { return searchDress(pid, c, stick); }),
      note: searchNote(r.problems), empty: T().srNothing.replace('{q}', text) };
  }

  // ---------- "Statisticile tale" texts (as webos/app/js/ui.js statsRow and statsPanel write them) ----------
  var SD = HH.stats.duration;
  function countText(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function playedText(r) {
    var bits = [];
    if (r.episodes || !r.movies) bits.push(countText(r.episodes, T().statsEp1, T().statsEps));
    if (r.movies) bits.push(countText(r.movies, T().statsMovie1, T().statsMovies));
    return bits.join(' · ');
  }
  function topLine(t) { return (t.eps ? countText(t.eps, T().statsEp1, T().statsEps) + ' · ' : '') + SD(t.ms); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function statsPanel(res, tab) {
    var r = tab === 'all' ? res.all : res.last, mName = Stats.monthName(res.month), since = res.all.since, out = {};
    var sinceIn = since && HH.stats.monthOf(since) === res.month, monthStart = Date.parse(res.month + '-01T00:00:00'), sd = since ? new Date(since) : null;
    out.note = tab === 'all' ? (sd ? T().statsSinceAll.replace('{date}', Stats.dayText(HH.stats.monthOf(since) + '-' + pad2(sd.getDate())) + ' ' + sd.getFullYear()) : '')
      : sinceIn ? T().statsSince.replace('{date}', Stats.dayText(res.month + '-' + pad2(sd.getDate()))) : (since && since > monthStart ? '' : Stats.monthName(res.month, true));
    if (r.estimated) out.note = (out.note ? out.note + ' · ' : '') + T().statsEstimate;
    if (r.empty) { out.empty = tab === 'all' ? T().statsNothing : T().statsNothingMonth.replace('{month}', mName.toLowerCase()); return out; }
    var top = r.top[0], max = top ? top.ms || 1 : 1;
    out.nr1 = top ? { key: top.key, kicker: tab === 'all' ? T().statsNr1All : T().statsNr1.replace('{month}', mName.toLowerCase()), name: top.name, line: topLine(top) } : null;
    out.nums = [{ value: SD(r.totalMs), label: T().statsWatched }, { value: String(r.episodes), label: r.episodes === 1 ? T().statsEp1 : T().statsEps },
      { value: String(r.movies), label: r.movies === 1 ? T().statsMovie1 : T().statsMovies }, { value: String(r.seasons), label: r.seasons === 1 ? T().statsSeason1 : T().statsSeasons }];
    out.top = r.top.map(function (t) { return { key: t.key, name: t.name, line: topLine(t), frac: Math.max(0.03, t.ms / max) }; });
    var gmax = r.genres.length ? r.genres[0].pct || 1 : 1;
    out.genres = r.genres.map(function (x) { return { name: x.name, pct: x.pct + '%', frac: x.pct / gmax }; });
    out.genreNone = T().statsNoGenre;
    var hmax = Math.max.apply(null, r.hours) || 1;
    out.hour = { range: HH.stats.hourRange(r.bestHour), bars: r.hours.map(function (x) { return x / hmax; }), hi: r.bestHour < 0 ? [] : [r.bestHour, (r.bestHour + 1) % 24] };
    out.binge = r.binge ? { big: Stats.bingeText(r.binge, T()), line: T().statsBingeDay.replace('{day}', Stats.dayText(r.binge.date)) + ' · ' + SD(r.binge.ms) } : null;
    out.weekday = r.weekday >= 0 ? T().statsWeekday + T().statsDays[r.weekday] : '';
    return out;
  }
  function statsPage(res) {
    if (!res || res.all.empty) return null;
    var L0 = res.last, A = res.all, mName = Stats.monthName(res.month), src = L0.empty ? A : L0, tab = L0.empty ? 'all' : 'month', tiles = [];
    tiles.push({ id: 'month', tab: 'month', kicker: mName, big: L0.empty ? '—' : SD(L0.totalMs), sub: L0.empty ? T().statsNothingMonth.replace('{month}', mName.toLowerCase()) : playedText(L0), wide: true });
    tiles.push({ id: 'all', tab: 'all', kicker: T().statsAll, big: SD(A.totalMs), sub: playedText(A), wide: true });
    var top = src.top[0];
    if (top) tiles.push({ id: 'top', tab: tab, kicker: L0.empty ? T().statsNr1All : T().statsNr1.replace('{month}', mName.toLowerCase()), big: top.name, sub: top.eps ? countText(top.eps, T().statsEp1, T().statsEps) : SD(top.ms), art: top.key });
    if (src.genres.length) tiles.push({ id: 'genre', tab: tab, kicker: T().statsGenre, big: src.genres[0].name, sub: T().statsOfTime.replace('{n}', src.genres[0].pct) });
    if (src.bestHour >= 0) tiles.push({ id: 'hour', tab: tab, kicker: T().statsHour, big: HH.stats.hourRange(src.bestHour).replace(/:00/g, ''), sub: src.weekday >= 0 ? T().statsMostly.replace('{day}', T().statsDays[src.weekday]) : '' });
    if (src.binge && src.binge.n > 1) tiles.push({ id: 'binge', tab: tab, kicker: T().statsBinge, big: Stats.bingeText(src.binge, T()), sub: Stats.dayText(src.binge.date) });
    return { row: T().statsRow, tabs: [{ key: 'month', label: mName }, { key: 'all', label: T().statsAll }], tiles: tiles,
      labels: { top: T().statsTop, genre: T().statsGenre, hour: T().statsHour, binge: T().statsBinge, title: T().statsTitle },
      panels: { month: statsPanel(res, 'month'), all: statsPanel(res, 'all') } };
  }

  return {
    statsCached: function (pid, progress) { return statsPage(Stats.cached(pid, progress)); },
    statsFresh: function (pid, progress) { return Stats.fresh(pid, progress).then(function (f) { return statsPage(f.res); }); },
    statsPlayed: function (pid, itemId, ms) { return Stats.playedMs(pid, itemId, ms); },
    statsDone: function (pid, itemId) { return Stats.doneId(pid, itemId); },
    statsFlush: function () { return Stats.flush(); },
    strings: function () { return { ro: RO, en: EN }; },
    setLang: function (l) { __setLang(l); return true; },
    arrived: function (pid) { return Recs.arrived(pid); },
    remember: function (pid, progress) { Recs.remember(pid, progress); return true; },
    cancel: function () { Recs.cancel(); Disc.cancel(); return true; },
    listCount: function (pid) { return Recs.listCount(pid); },
    forYouCached: function (pid, progress) { var st = Recs.cached(pid, progress); return { page: forYouPage(pid, st.cache, st.cache && st.stale), stale: st.stale }; },
    forYouCompute: function (pid, progress) { return Recs.compute(pid, progress).then(function (c) { return forYouPage(pid, c, false); }); },
    myList: function (pid) {
      var stick = Recs.stickCheck();
      return Recs.list(pid).map(function (x) {
        Recs.find(pid, x.c.id);
        var c = dress(pid, x.c, stick, false);
        c.ui.added = whenAdded(x.at); c.ui.from = fromText(x.from); c.ui.meta = meta(x.c, null, true, 2);
        return c;
      });
    },
    myListRefresh: function (pid) { return Recs.load(pid).then(function () { return Recs.englishNames(pid); }).then(function () { return true; }, function () { return true; }); },
    add: function (pid, c, from) { Recs.addToList(pid, c, from || null); return Recs.listCount(pid); },
    remove: function (pid, id) { Recs.removeFromList(pid, id); return Recs.listCount(pid); },
    nope: function (pid, c) { Recs.nope(pid, c); return Recs.listCount(pid); },
    inList: function (pid, id) { return Recs.inList(pid, id); },
    find: function (pid, id) { return Recs.find(pid, id); },
    /** from: where an add from this page counts as made ({t: 'because'|'like'|'disc', name}). */
    fromFor: function (c, parent, via, q) { return via ? { t: 'disc', name: via } : q ? { t: 'search', name: q } : c.because && c.because[0] ? { t: 'because', name: c.because[0] } : parent ? { t: 'like', name: parent } : null; },
    /** "Mai multe": the details with every text the page shows; similar titles without the ones left out for the profile. */
    details: function (pid, c) {
      c = Cine.film(c.id) || c;   // a film in cinemas: with its rating and where it plays, wherever it was opened from
      return Recs.details(c).then(function (d) {
        var ex = Recs.excluder(pid), stick = Recs.stickCheck(), st = stick(c);
        var sim = ((d && d.similar) || []).filter(function (s) { return !ex(s) && s.id !== c.id; }).map(function (s) { return dress(pid, s, stick, false); });
        return { d: d, ui: { meta: meta(c, d, false, 3), metaNoPct: meta(c, d, true, 2), why: why(c), blurb: blurb(c, d), where: whereCinema(c).concat(where(d)), crew: crew(d), seasons: seasons(d),
          trailer: (d && d.trailer) || null, stickKey: st ? st.key : null, name: (d && d.name) || c.name, src: c.dsrc || c.cine ? srcLine(c, d, !!st) : null,
          attrib: d && d.where ? T().whereAttrib : null }, similar: sim };
      });
    },
    /** The trailer of a title on the stick; token: IOS.cancelToken(token) stops it between requests. */
    stickTrailer: function (titleKey, token) {
      var t = __lib.titles[titleKey]; if (!t) return null;
      return Recs.stickTrailer(t, Meta.get(titleKey), function () { return !cancelled[token] && !Player.isOpen(); }).then(function (k) {
        if (k) return k;
        // none found: say so when it is the key that is missing (tmdbGet throws HH_NO_KEY / HH_KEY_UNREAD)
        return Recs.tmdbGet('/configuration', {}).then(function () { return null; }, function (e) { if (e.code === 'HH_NO_KEY' || e.code === 'HH_KEY_UNREAD') throw e; return null; });
      });
    },
    cancelToken: function (token) { cancelled[token] = true; return true; },
    // Descoperă
    discSetup: function () {
      return { chips: D.CHIPS.map(function (k) { var p = D.provider(k); return { key: k, label: p && p.name ? p.name : T()['dc_' + k], color: p && k !== 'cin' ? p.color : null, sep: k === 'series', ticket: k === 'cine' }; }),
        genres: D.GENRES.map(function (x) { return { key: x.key, name: genreName(x), filmsOnly: !x.tv }; }),
        chip: Disc.chip(), genre: Disc.genre(), genreLabel: Disc.genre() ? T().genOn.replace('{g}', genreName(D.genre(Disc.genre()))) : T().genAll,
        allTypes: D.ALL_TYPES.map(function (k) { return { key: k, name: T()['allType_' + k] }; }), allSorts: D.ALL_SORTS.map(function (k) { return { key: k, name: T()['allSort_' + k] }; }),
        allType: Disc.all().type, allSort: Disc.all().sort };
    },
    discCached: function (pid, chip) { Disc.setChip(chip); return discPage(pid, Disc.cached(chip)); },
    /** more: "Cinema Craiova" comes in parts; a page with partial: true is followed by another call with more. */
    discLoad: function (pid, chip, more) {
      Disc.setChip(chip);
      if (chip === 'cine') { if (!more) Disc.idle(); return Cine.step(Disc.genre(), !!more).then(function (r) { var p = discPage(pid, r.page); p.partial = r.partial; return p; }); }
      return Disc.load(chip).then(function (st) { return discPage(pid, st); });
    },
    /** The page keeps to one cinema ('all' or its key). */
    cineFilter: function (k) { return Cine.setFilter(k); },
    /** A film's hours on a day (null: today or the next day it plays): {days, day, cinemas, updated}, or only `none`. */
    cineProgramme: function (id, date) {
      var c = Cine.film(id), p = c && Cine.programme(c, date); if (!p) return { none: T().cineNoTimes };
      p.updated = Cine.updatedText(Cine.updatedAt()); return p;
    },
    discMore: function (pid, chip, row) { var p = Disc.more(chip, row); return p ? p.then(function (st) { return discPage(pid, st); }) : false; },
    setGenre: function (k) { Disc.setGenre(k || null); return Disc.genre(); },
    /** "Toate pe X": films and/or series (all|movie|tv), the order (pop|new|top|az); null keeps one. */
    setAll: function (type, sort) { Disc.setAll(type, sort); return Disc.all(); },
    dayMonth: function (iso, long) { return D.dayMonth(iso, L(), !!long); },
    // Caută: the stick's titles at once (their keys, best first), TMDB's a moment later (searchNet), kept answers
    // without asking (searchCached: null when not asked yet), the service of one title, the popular ones, the last searches
    searchStick: function (q) {
      return Find.stick(q, 40).map(function (x) {
        var t = x.t, m = Meta.get(t.key), kind = t.kind === 'show' && m && m.isAnime ? 'anime' : t.kind;   // core/src/meta.js displayKind
        return { key: t.key, sub: kindText(kind, (m && m.year) || t.year) };
      });
    },
    searchCached: function (pid, q) { var r = Find.cached(q); return r ? netPage(pid, q, r) : null; },
    searchNet: function (pid, q) { return Find.net(q).then(function (r) { return netPage(pid, q, r); }); },
    searchWhere: function (pid, id) { var c = Recs.find(pid, id); return c ? Find.where(c).then(provOf, function () { return null; }) : null; },
    searchPopular: function (pid) { return Find.trending().then(function (items) { var stick = Recs.stickCheck(); return items.filter(function (c) { return !stick(c); }).map(function (c) { return searchDress(pid, c, stick); }); }); },
    searchRecent: function (pid) { return Find.recent(pid); },
    searchRemember: function (pid, q) { return Find.remember(pid, q); },
    searchTexts: function () { return { type: T().srType, recent: T().srRecent, popular: T().srPopular, onStick: T().srOnStick, notOnStick: T().srNotOnStick, looking: T().srLooking, cancel: T().cancel || '' }; }
  };
})();
