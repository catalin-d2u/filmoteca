/* Release-name parsing: films (name + year), series (S01E03, multi-episode, 1x03) and
 * anime (absolute episode numbers). Folder hints come from top-level folders such as Movies/, Seriale/ or Anime/. */
(function (g) {
  'use strict';
  var VIDEO_EXT = ['mkv', 'mp4', 'm4v', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'vob', 'wmv', 'flv', '3gp', 'ogm', 'divx', 'rmvb'];
  var JUNK = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dovi|dolby[ .]?vision|sdr|bluray|blu-ray|bdrip|brrip|bdremux|remux|web[ .-]?dl|webrip|web|hdtv|dvdrip|dvd|hdrip|x264|x265|h[ .]?264|h[ .]?265|hevc|avc|av1|vp9|xvid|divx|10bit|8bit|aac(2[ .]0|5[ .]1)?|ac3|eac3|e-ac-3|ddp?5[ .]1|ddp|dts(-hd)?|truehd|atmos|flac|opus|mp3|proper|repack|extended|unrated|remastered|internal|multi|dual[ .-]?audio|subbed|dubbed|nf|amzn|dsnp|hmax|atvp|imax)\b.*$/i;

  function ext(name) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(name); return m ? m[1].toLowerCase() : ''; }
  function isVideo(name) { return VIDEO_EXT.indexOf(ext(name)) >= 0; }
  function stripExt(name) { return name.replace(/\.[A-Za-z0-9]{1,5}$/, ''); }
  function tidy(s) {
    return s.replace(/[._]+/g, ' ').replace(/\s*[-–]\s*$/, '').replace(/\s{2,}/g, ' ').replace(/^[\s\-–]+|[\s\-–]+$/g, '').trim();
  }
  function titleCase(s) { return s && s === s.toLowerCase() ? s.replace(/\b([a-z])/g, function (c) { return c.toUpperCase(); }) : s; }

  function categoryHint(path) {
    var parts = String(path || '').replace(/\\/g, '/').toLowerCase().split('/');
    for (var i = 0; i < parts.length - 1; i++) {
      var p = parts[i];
      if (/^(anime|animeuri)$/.test(p)) return 'anime';
      if (/^(tv|tv ?shows|shows|series|seriale)$/.test(p)) return 'show';
      if (/^(movies|films|filme)$/.test(p)) return 'movie';
    }
    return null;
  }

  var YEAR = /^(19|20)\d\d$/;
  /** Episode number of a name without a season: "Show - 05", "Show Ep 05", "Show 05", or only the number ("01",
   *  "Ep01", "01 - Title": the show is then named by its folder). s has no tags in brackets any more.
   *  Returns {title, n, raw, how: 'dash'|'lead'|'mark'|'bare'} or null. */
  function episodeNumber(s, dirs) {
    s = s.replace(JUNK, '');
    // " - 05" at the end of the name wins over a number inside the title ("Mob Psycho 100 - 05", "Overlord 2 - 05")
    var m = /^(.*?[^\s._-])[\s._]+-[\s._]+(?:(?:ep|episode|e|#)\s*\.?\s*)?(\d{1,4})(?:v\d)?(?:[\s._]+(?:end|final))?(?=[\s._]*$|\s*[\[(]|[\s._]+-[\s._])/i.exec(s);
    if (m) {
      var before = /(?:^|[\s._])(\d{1,4})$/.exec(m[1]);   // "Naruto 12 - 13" is a file with two episodes, not "Naruto 12"
      if (!before || +m[2] !== +before[1] + 1 || !(before[1].charAt(0) === '0' || +before[1] >= 10)) return named(m, 'dash');
    }
    m = /^[\s._]*(?:(?:ep|episode|episodul|e|#)[\s._]*(\d{1,4})(?=v\d|$|[\s._\-\[(])|(\d{1,4})(?:v\d)?(?=[\s._]*$|[\s._]+-|\.\s|\s*[\[(])|(0\d{1,3})(?:v\d)?(?=[\s._]))/i.exec(s);
    if (m) {
      var raw = m[1] || m[2] || m[3], folder = showFromDirs(dirs);
      if (folder && (m[1] || showKey(folder) !== raw)) return { title: folder, n: parseInt(raw, 10), raw: raw, how: 'lead', rest: s.slice(m[0].length) };   // "86/86.mkv" is not episode 86
    }
    m = /^(.*?)(?:\s+-\s+|[\s._]+(ep|episode|e|#)\s*\.?\s*|[\s._]+)(\d{1,4})(?:v\d)?(?=$|[\s._\-\[(])/i.exec(s);
    if (!m || !(tidy(m[1]) || dirs.length)) return null;
    return named([m[0], m[1], m[3]], m[2] ? 'mark' : 'bare');
    function named(x, how) {
      var t = tidy(x[1]); if (generic(t)) { t = showFromDirs(dirs); how = 'mark'; }
      return { title: t, n: parseInt(x[2], 10), raw: x[2], how: how, rest: s.slice(x[0].length) };
    }
  }
  /** Leading "[Group]" and the name without tags; "[01] Title" is an episode number, not a group. */
  function untag(base) {
    var group = null, gm = /^\s*\[([^\]]+)\]\s*/.exec(base);
    if (gm && /^\d{1,3}$/.test(gm[1])) base = gm[1] + ' - ' + base.slice(gm[0].length);
    else if (gm) { group = gm[1]; base = base.slice(gm[0].length); }
    var s = base;
    if (group) s = s.replace(/\[(?!480|576|720)(\d{1,3})(?:v\d)?(?:\s*end)?\]/i, ' - $1 ');   // "[Group] Show [05][1080p]"
    // strip trailing bracket tags such as [1080p] [ABCD1234] (Dual Audio)
    return { group: group, base: base, clean: s.replace(/\[[^\]]*\]/g, ' ').replace(/\((?!(19|20)\d\d\))[^)]*\)/g, ' ') };
  }

  /** Files outside Anime/, Seriale/ and Filme/ whose names have only an episode number ("Frieren - 01.mkv", "01.mkv")
   *  look like films one by one. Read together with their neighbours they are a series. Returns {path: 'anime'|'show'}
   *  for them, to be handed to parse(): 'anime' when a folder is named like a release, "[Group] Show [1080p]". */
  function findSeries(paths) {
    var sets = {}, out = {};
    paths.forEach(function (path) {
      var norm = String(path || '').replace(/\\/g, '/');
      if (categoryHint(norm) || parse(norm).kind !== 'movie') return;
      var dirs = norm.split('/').slice(0, -1), u = untag(stripExt(norm.split('/').pop()));
      var e = u.group ? null : episodeNumber(u.clean, dirs);
      if (!e || !e.title || !isEpisode(e)) return;
      var k = dirs.join('/') + '|' + showKey(e.title), set = sets[k] || (sets[k] = { nums: {}, count: 0, min: Infinity, padded: 0, two: false, sure: false, titled: 0, dirs: dirs, paths: [] });
      if (!set.nums['n' + e.n]) { set.nums['n' + e.n] = 1; set.count++; if (e.raw.charAt(0) === '0') set.padded++; }
      set.min = Math.min(set.min, e.n);
      if (/^0\d$/.test(e.raw)) set.two = true;                                       // "01", not "007"
      if (e.how === 'mark' || e.how === 'dash' && e.raw.length > 1) set.sure = true;
      if (e.how === 'lead') set.lead = true;
      if (/[a-z\u0370-\u1fff\u2070-\uffff]/i.test(e.rest)) set.titled++;
      set.paths.push(path);
    });
    Object.keys(sets).forEach(function (k) {
      var s = sets[k], release = s.dirs.some(function (d) { return /^\s*\[[^\]]+\]\s*[^\s\[]/.test(d); });
      var ok;
      if (release || seasonFromDirs(s.dirs) !== null) ok = s.count > 1 || s.two || s.sure;
      else if (s.titled * 2 > s.paths.length) ok = s.count >= 6 && (s.sure || s.two || s.lead);   // "01 - Iron Man", "02 - Hulk": rather films
      else ok = s.count > 1 && (s.sure || s.two || s.padded > 1) || s.count > 2 && s.lead && s.min <= 3 || s.count >= 10;   // "Toy Story 2" and "Toy Story 3" stay films
      if (ok) s.paths.forEach(function (p) { out[p] = release ? 'anime' : 'show'; });
    });
    return out;
  }
  /** Not a year, and no year after it ("Rocky 2 (1979)" is a film). */
  function isEpisode(e) { return !YEAR.test(e.raw) && !/(^|[\s._(\[-])(19|20)\d\d(?=$|[\s._)\]-])/.test(e.rest); }

  /** Parse one file. Returns {kind, title, year?, season?, episodes?, absolute?, group?, edition?}.
   *  series: what findSeries() said about this file, if anything. */
  function parse(path, series) {
    var norm = String(path || '').replace(/\\/g, '/');
    var file = norm.split('/').pop();
    var parentDirs = norm.split('/').slice(0, -1);
    var base = stripExt(file), hint = categoryHint(norm), m;
    var tags = untag(base), group = tags.group, clean = tags.clean; base = tags.base;

    // S01E03, S01E03E04, S01E03-E04, S01E03-04, s1e3
    m = /(^|[\s._\-\[(])s(\d{1,2})[\s._-]?e(\d{1,4})((?:[\s._]?(?:-[\s._]?e?|e)\d{1,4})*)(?![0-9pi])/i.exec(clean);
    if (m) {
      var season = parseInt(m[2], 10), first = parseInt(m[3], 10), eps = [first];
      var rest = m[4] || '', em, re = /-?\s*e?(\d{1,4})/gi;
      while ((em = re.exec(rest))) { var n = parseInt(em[1], 10); if (n > eps[eps.length - 1] && n - first < 20) eps.push(n); }
      if (eps.length === 2 && /-/.test(rest)) { var a = eps[0], b = eps[1]; eps = []; for (var k = a; k <= b; k++) eps.push(k); }
      var showTitle = tidy(clean.slice(0, m.index + m[1].length)) || showFromDirs(parentDirs);
      var epTitle = tidy(clean.slice(m.index + m[0].length).replace(JUNK, ''));
      return finish({ kind: hint === 'anime' ? 'anime' : 'show', title: showTitle, season: season, episodes: eps, episodeTitle: epTitle || null, group: group });
    }
    // 1x03
    m = /(^|[\s._-])(\d{1,2})x(\d{2,3})(?=$|[\s._-])/i.exec(clean);
    if (m) {
      return finish({ kind: hint === 'anime' ? 'anime' : 'show', title: tidy(clean.slice(0, m.index + m[1].length)) || showFromDirs(parentDirs),
        season: parseInt(m[2], 10), episodes: [parseInt(m[3], 10)], group: group });
    }
    // Film: Title (2019) / Title.2019.1080p
    var ym = /^(.*?)\s*\(((?:19|20)\d\d)\)/.exec(base) || lastYear(clean);
    var isAnimeLike = !!group || hint === 'anime';
    // Anime absolute: "Show - 012", "Show Ep 12", "Show E12", "Show #12", "Show 12 [1080p]"
    if (isAnimeLike || hint === 'show' || series) {
      var e = episodeNumber(clean, parentDirs);
      if (e && (isAnimeLike || (series ? isEpisode(e) : !YEAR.test(e.raw)))) {
        var sd = seasonFromDirs(parentDirs), show = !group && (hint === 'show' || !hint && series === 'show');
        if (show && sd !== null) return finish({ kind: 'show', title: e.title, season: sd, episodes: [e.n] });
        return finish({ kind: show ? 'show' : 'anime', title: e.title, absolute: e.n, group: group, season: sd });
      }
    }
    if (ym && tidy(ym[1])) return finish({ kind: hint === 'show' ? 'show' : 'movie', title: tidy(ym[1]), year: parseInt(ym[2], 10), edition: edition(base) });
    var t = tidy(clean.replace(JUNK, ''));
    return finish({ kind: hint || 'movie', title: t || tidy(base), edition: edition(base), unmatched: !t || undefined });
  }
  function lastYear(s) {
    var re = /[\s._(\[-]+((?:19|20)\d\d)(?=[\s._)\]-]|$)/g, m, best = null;
    while ((m = re.exec(s))) { if (m.index > 0) best = [null, s.slice(0, m.index), m[1]]; }
    return best;
  }
  function generic(t) { return !t || /^(episode|ep|e|part|chapter|capitolul|episodul)$/i.test(t); }
  function edition(s) {
    var m = /(director'?s[ ._]cut|extended([ ._]edition)?|theatrical|unrated|remastered|imax|2160p|1080p|720p)/i.exec(s);
    return m ? tidy(m[1]).toLowerCase() : null;
  }
  function showFromDirs(dirs) {
    for (var i = dirs.length - 1; i >= 0; i--) {
      var d = dirs[i];
      if (!d || /^(season|sezon(ul)?|s)\s*\d+$/i.test(d) || categoryHint(d + '/x')) continue;
      return tidy(d.replace(/\[[^\]]*\]/g, ' ').replace(/\b(19|20)\d\d\b.*$/, ''));
    }
    return '';
  }
  function seasonFromDirs(dirs) {
    var d = dirs[dirs.length - 1] || '', m = /^(?:season|sezon(?:ul)?|s)\s*(\d+)$/i.exec(d);
    return m ? parseInt(m[1], 10) : null;
  }
  function finish(r) {
    r.title = titleCase(r.title);
    for (var k in r) if (r[k] === null || r[k] === undefined) delete r[k];
    return r;
  }
  /** Stable key for a show and its sort order: lowercase ASCII folding with Romanian diacritics removed. */
  function showKey(title) {
    var s = String(title || '').toLowerCase();
    if (s.normalize) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
    var k = s.replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '-');
    // a title in another script leaves nothing (or only its number) here: without this all such titles were one title
    if (/[a-z]/.test(k) || !/[\u0370-\u1fff\u2070-\uffff]/.test(s)) return k;
    var raw = String(title).toLowerCase(), u = 'u'; if (raw.normalize) raw = raw.normalize('NFC');
    for (var i = 0; i < raw.length && i < 60; i++) u += '-' + raw.charCodeAt(i).toString(16);
    return u;
  }

  var api = { parse: parse, findSeries: findSeries, isVideo: isVideo, ext: ext, stripExt: stripExt, categoryHint: categoryHint, showKey: showKey, VIDEO_EXT: VIDEO_EXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.naming = api; }
})(this);
