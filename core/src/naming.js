/* Release-name parsing: films (name + year), series (S01E03, multi-episode, 1x03) and
 * anime (absolute episode numbers). Folder hints come from top-level folders such as Movies/, Seriale/ or Anime/. */
(function (g) {
  'use strict';
  var VIDEO_EXT = ['mkv', 'mp4', 'm4v', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'vob', 'wmv', 'flv', '3gp'];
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

  /** Parse one file. Returns {kind, title, year?, season?, episodes?, absolute?, group?, edition?}. */
  function parse(path) {
    var norm = String(path || '').replace(/\\/g, '/');
    var file = norm.split('/').pop();
    var parentDirs = norm.split('/').slice(0, -1);
    var base = stripExt(file), hint = categoryHint(norm), m;
    var group = null;
    var gm = /^\s*\[([^\]]+)\]\s*/.exec(base);
    if (gm) { group = gm[1]; base = base.slice(gm[0].length); }
    // strip trailing bracket tags such as [1080p] [ABCD1234] (Dual Audio)
    var clean = base.replace(/\[[^\]]*\]/g, ' ').replace(/\((?!(19|20)\d\d\))[^)]*\)/g, ' ');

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
    if (isAnimeLike || hint === 'show') {
      m = /^(.*?)(?:\s+-\s+|[\s._]+(?:ep|episode|e|#)\s*\.?\s*|[\s._]+)(\d{1,4})(?:v\d)?(?=$|[\s._\-\[(])/i.exec(clean.replace(JUNK, ''));
      if (m && (tidy(m[1]) || parentDirs.length) && !(m[2].length === 4 && /^(19|20)/.test(m[2]) && !isAnimeLike)) {
        var t0 = tidy(m[1]); if (generic(t0)) t0 = showFromDirs(parentDirs);
        var sd = seasonFromDirs(parentDirs);
        if (hint === 'show' && !group && sd !== null) return finish({ kind: 'show', title: t0, season: sd, episodes: [parseInt(m[2], 10)] });
        return finish({ kind: hint === 'show' && !group ? 'show' : 'anime', title: t0, absolute: parseInt(m[2], 10), group: group,
          season: seasonFromDirs(parentDirs) });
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
    return s.replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '-');
  }

  var api = { parse: parse, isVideo: isVideo, ext: ext, stripExt: stripExt, categoryHint: categoryHint, showKey: showKey, VIDEO_EXT: VIDEO_EXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.naming = api; }
})(this);
