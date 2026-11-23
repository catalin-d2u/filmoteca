/* Subtitles: sidecar discovery, text decoding (Romanian-aware), SRT/ASS/VTT parsing,
 * conversion to WebVTT (the only subtitle format listed for webOS 23/25), and labels. */
(function (g) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var CP = isNode ? require('./codepages') : g.HH.codepages;
  var naming = isNode ? require('./naming') : g.HH.naming;

  var SUB_EXT = ['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup'];
  var LANGS = {
    ro: ['ro', 'rum', 'ron', 'romanian', 'romana', 'română', 'rom'],
    en: ['en', 'eng', 'english', 'engleza'],
    hu: ['hu', 'hun', 'hungarian'], fr: ['fr', 'fre', 'fra', 'french'], de: ['de', 'ger', 'deu', 'german'],
    es: ['es', 'spa', 'spanish'], it: ['it', 'ita', 'italian'], ja: ['ja', 'jpn', 'japanese'], ru: ['ru', 'rus', 'russian']
  };
  var FLAG_TAGS = { forced: 'forced', sdh: 'sdh', cc: 'sdh', hi: 'sdh', default: 'default' };

  function langOf(tag) {
    tag = String(tag || '').toLowerCase().trim();
    if (tag.normalize) tag = tag.normalize('NFC');
    for (var code in LANGS) if (LANGS[code].indexOf(tag) >= 0) return code;
    var m = /^([a-z]{2,3})[-_][a-z0-9-_]+$/.exec(tag);   // BCP 47 with a region or script, as newer MKVs carry it: en-US, ro-RO
    return m ? langOf(m[1]) : null;
  }
  function kindOf(ext) {
    if (ext === 'sup' || ext === 'idx' || ext === 'sub') return 'bitmap';
    if (ext === 'ass' || ext === 'ssa') return 'styled';
    return 'text';
  }

  /**
   * Find sidecar subtitles for a video.
   * videoName: file name of the video. siblings: names in the same folder.
   * subsDir: optional names inside a "Subs"/"Subtitrari" folder next to it, as [{dir, name}].
   * Returns [{name, dir?, lang, flags[], format, kind, label, score}], best first.
   */
  function findSidecars(videoName, siblings, subsDir) {
    var base = naming.stripExt(videoName), lower = base.toLowerCase(), out = [];
    var videosHere = (siblings || []).filter(naming.isVideo).length;
    function consider(name, dir, looseOk) {
      var e = naming.ext(name); if (SUB_EXT.indexOf(e) < 0) return;
      if (e === 'sub' && (siblings || []).indexOf(naming.stripExt(name) + '.idx') >= 0) return; // idx/sub pair, keep the .idx entry
      var sb = naming.stripExt(name), sl = sb.toLowerCase(), tags;
      if (sl === lower) tags = [];
      else if (sl.indexOf(lower + '.') === 0 || sl.indexOf(lower + '_') === 0 || sl.indexOf(lower + ' ') === 0) tags = sb.slice(base.length + 1).split(/[._ \-\[\]()]+/);
      else if (looseOk) tags = sb.split(/[._ \-\[\]()]+/);
      else return;
      var lang = null, flags = [];
      tags.forEach(function (t) {
        if (!t) return; var l = langOf(t); if (l && !lang) lang = l;
        var f = FLAG_TAGS[t.toLowerCase()]; if (f && flags.indexOf(f) < 0) flags.push(f);
      });
      var score = (dir ? 0 : 10) + (sl === lower ? 1 : 3) + (lang ? 2 : 0) - (flags.indexOf('forced') >= 0 ? 1 : 0);
      out.push({ name: name, dir: dir || null, lang: lang, flags: flags, format: e, kind: kindOf(e), score: score, label: label(lang, flags, e) });
    }
    (siblings || []).forEach(function (n) { consider(n, null, false); });
    (subsDir || []).forEach(function (s) { consider(s.name, s.dir, videosHere <= 1); });
    out.sort(function (a, b) { return b.score - a.score || (a.name < b.name ? -1 : 1); });
    return out;
  }
  var LANG_NAMES = { ro: 'Română', en: 'English', hu: 'Magyar', fr: 'Français', de: 'Deutsch', es: 'Español', it: 'Italiano', ja: '日本語', ru: 'Русский' };
  function label(lang, flags, format) {
    var s = lang ? LANG_NAMES[lang] : 'Unknown language';
    if (flags.indexOf('forced') >= 0) s += ' (forced)';
    if (flags.indexOf('sdh') >= 0) s += ' (SDH)';
    if (format === 'ass' || format === 'ssa') s += ' · styled';
    if (kindOf(format) === 'bitmap') s += ' · image-based (not supported for conversion)';
    return s;
  }
  /** Choose a default track: preferred language order, non-forced first. Returns index or -1 (off). */
  function pickDefault(tracks, prefs) {
    prefs = prefs || ['ro', 'en'];
    for (var p = 0; p < prefs.length; p++)
      for (var i = 0; i < tracks.length; i++)
        if (tracks[i].lang === prefs[p] && tracks[i].kind !== 'bitmap' && tracks[i].flags.indexOf('forced') < 0) return i;
    return -1;
  }

  // ---------- choosing a track in the player (same rules as ios HouseholdCore Subtitles.swift) ----------
  /** Language of a track as a player names it: "Romanian", "Track 2 - [Română]", "rum", "English (SDH)".
   *  Whole words win over two-letter codes, so "Subtitrare de Ion" is not taken as German. */
  function langOfTrackName(name) {
    var t = String(name || '').toLowerCase(); if (t.normalize) t = t.normalize('NFC');
    var words = t.split(/[^a-zăâîșțşţáéíóöőúüűàèìòùçñßäëïôûœæ]+/).filter(Boolean), i, l;
    for (i = 0; i < words.length; i++) if (words[i].length >= 3 && (l = langOf(words[i]))) return l;
    for (i = 0; i < words.length; i++) if (words[i].length === 2 && (l = langOf(words[i]))) return l;
    return null;
  }
  function isForcedTrackName(name) { var n = String(name || '').toLowerCase(); return n.indexOf('forced') >= 0 || n.indexOf('forțate') >= 0 || n.indexOf('fortate') >= 0; }
  /** What to remember after the viewer picks a track: "off", a language code, or "name:<label>" when the language is unknown. */
  function preference(track) {
    if (!track) return 'off';
    return track.lang || langOfTrackName(track.label || track.name) || 'name:' + (track.label || track.name || '');
  }
  /** The subtitle choice for a title is shared through the stick (collection prefs/<profileId>, one key per title),
   *  so the phone, the tablet and the TVs all start the next episode with it. Body: { titleKey, sub, at }. */
  function prefCollection(profileId) {
    if (!/^[a-z0-9]{4,32}$/.test(profileId)) throw new Error('bad profileId');
    return 'prefs/' + profileId;
  }
  function prefKey(titleKey) { var sha = isNode ? require('./sha256') : g.HH.sha256; return 'u' + sha.sha256Hex(String(titleKey || '')).slice(0, 24); }
  /** The newer of two saved choices ({sub, at}); a plain string is an older local copy. */
  function newerPref(a, b) {
    if (typeof a === 'string') a = { sub: a, at: 0 };
    if (typeof b === 'string') b = { sub: b, at: 0 };
    if (!a || !a.sub) return b && b.sub ? b : null;
    if (!b || !b.sub) return a;
    return (b.at || 0) > (a.at || 0) ? b : a;
  }
  /** Track to turn on: the choice remembered for this title first, then prefs in order. Returns an index, or -1 for off.
   *  tracks: [{lang?, label, kind?, flags?, disabled?}] */
  function chooseTrack(tracks, remembered, prefs) {
    if (remembered === 'off') return -1;
    var i, usable = function (t) { return t && !t.disabled && t.kind !== 'bitmap'; };
    if (remembered && remembered.indexOf('name:') === 0) for (i = 0; i < tracks.length; i++) if (usable(tracks[i]) && tracks[i].label === remembered.slice(5)) return i;
    var order = [];
    [remembered].concat(prefs || ['ro', 'en']).forEach(function (l) { if (l && l.indexOf('name:') !== 0 && order.indexOf(l) < 0) order.push(l); });
    // a full track in the first language that has one; a "forced" track (signs and foreign lines only) just when the
    // language has nothing else, since some files mark their only subtitle track as forced
    for (var pass = 0; pass < 2; pass++)
      for (var p = 0; p < order.length; p++)
        for (i = 0; i < tracks.length; i++) {
          var t = tracks[i], forced = (t.flags || []).indexOf('forced') >= 0 || isForcedTrackName(t.label);
          if (usable(t) && forced === (pass === 1) && (t.lang || langOfTrackName(t.label)) === order[p]) return i;
        }
    return -1;
  }
  /** "Off" saved before 2026-11-23 is not used: on the TVs, subtitles inside MKV files could not be shown before 0.3.2,
   *  so "off" was often the only choice there. A later "off" is a real choice and is kept. */
  var OFF_VALID_FROM = Date.UTC(2026, 10, 22, 23, 0);
  function rememberedChoice(pref) {
    if (!pref) return null;
    if (typeof pref === 'string') return pref === 'off' ? null : pref;   // an old local copy without a date
    if (pref.sub === 'off' && (pref.at || 0) < OFF_VALID_FROM) return null;
    return pref.sub || null;
  }

  // ---------- decoding ----------
  function decodeSingleByte(bytes, table) {
    var s = '', chunk = [];
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i];
      chunk.push(b < 0x80 ? b : table.charCodeAt(b - 0x80));
      if (chunk.length > 4096) { s += String.fromCharCode.apply(null, chunk); chunk = []; }
    }
    return s + String.fromCharCode.apply(null, chunk);
  }
  function decodeUtf8Strict(bytes) {
    var out = [], i = 0, s = '', multi = false;
    while (i < bytes.length) {
      var b = bytes[i], cp, need;
      if (b < 0x80) { cp = b; need = 0; } else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; need = 1; }
      else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; need = 2; } else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; need = 3; } else return null;
      if (need && i + need >= bytes.length) {   // a file cut inside its last letter is still UTF-8: the half letter is dropped
        for (var r = i + 1; r < bytes.length; r++) if ((bytes[r] & 0xc0) !== 0x80) return null;
        if (!multi) return null;   // nothing else proves UTF-8 (a legacy file ending in "ă" looks the same)
        break;
      }
      for (var k = 1; k <= need; k++) { var c = bytes[i + k]; if ((c & 0xc0) !== 0x80) return null; cp = (cp << 6) | (c & 0x3f); }
      if (need && cp < [0, 0x80, 0x800, 0x10000][need]) return null;
      i += need + 1; if (need) multi = true;
      if (cp >= 0x10000) { cp -= 0x10000; out.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); } else out.push(cp);
      if (out.length > 4096) { s += String.fromCharCode.apply(null, out); out = []; }
    }
    return s + String.fromCharCode.apply(null, out);
  }
  function decodeUtf16(bytes, le) {
    var s = '', chunk = [];
    for (var i = 2; i + 1 < bytes.length; i += 2) {
      chunk.push(le ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
      if (chunk.length > 4096) { s += String.fromCharCode.apply(null, chunk); chunk = []; }
    }
    return s + String.fromCharCode.apply(null, chunk);
  }
  var RO_CHARS = /[ăâîșțşţĂÂÎȘȚŞŢ]/g, BAD_FOR_RO = /[ºþªÞãÃ]/g;
  /** Decode subtitle bytes. Returns {text, encoding}. hintLang helps choose a legacy code page. */
  function decodeText(bytes, hintLang) {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: decodeUtf8Strict(bytes.subarray(3)) || '', encoding: 'utf-8-bom' };
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { text: decodeUtf16(bytes, true), encoding: 'utf-16le' };
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { text: decodeUtf16(bytes, false), encoding: 'utf-16be' };
    var u = decodeUtf8Strict(bytes); if (u !== null) return { text: u, encoding: 'utf-8' };
    var cands = hintLang === 'en' ? ['windows-1252', 'windows-1250'] : ['windows-1250', 'iso-8859-16', 'windows-1252'];
    var best = null;
    cands.forEach(function (enc, order) {
      var t = decodeSingleByte(bytes, CP[enc]);
      var good = (t.match(RO_CHARS) || []).length, bad = (t.match(BAD_FOR_RO) || []).length;
      var score = (hintLang === 'en' ? 0 : good * 2 - bad * 3) - order * 0.5 - (t.match(/\ufffd/g) || []).length * 5;
      if (!best || score > best.score) best = { text: t, encoding: enc, score: score };
    });
    return { text: best.text, encoding: best.encoding };
  }
  /** Romanian: convert legacy cedilla letters (ş ţ) to the correct comma-below letters (ș ț). */
  function fixRomanianCedilla(s) {
    return s.replace(/ş/g, 'ș').replace(/Ş/g, 'Ș').replace(/ţ/g, 'ț').replace(/Ţ/g, 'Ț');
  }

  // ---------- parsing ----------
  function parseTime(t) {
    var m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(t);
    if (!m) return NaN;
    var ms = m[4] ? parseInt((m[4] + '00').slice(0, 3), 10) : 0;
    return ((parseInt(m[1] || '0', 10) * 60 + parseInt(m[2], 10)) * 60 + parseInt(m[3], 10)) * 1000 + ms;
  }
  function fmtVtt(ms) {
    ms = Math.max(0, Math.round(ms));
    var h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, x = ms % 1000;
    function p(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
    return p(h, 2) + ':' + p(m, 2) + ':' + p(s, 2) + '.' + p(x, 3);
  }
  /** SRT -> [{start, end, text}] ; text keeps <i>/<b>/<u> and line breaks. */
  function parseSrt(text) {
    var cues = [], blocks = text.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '').split(/\n{2,}/);
    blocks.forEach(function (b) {
      var lines = b.split('\n').filter(function (l, i) { return i > 0 || l.trim() !== ''; });
      var ti = -1;
      for (var i = 0; i < Math.min(lines.length, 3); i++) if (lines[i].indexOf('-->') >= 0) { ti = i; break; }
      if (ti < 0) return;
      var parts = lines[ti].split('-->'), start = parseTime(parts[0]), end = parseTime((parts[1] || '').trim().split(/\s+/)[0]);
      if (isNaN(start) || isNaN(end)) return;
      var body = lines.slice(ti + 1).join('\n')
        .replace(/\{\\[^}]*\}/g, '')                                   // {\an8} style codes
        .replace(/<font[^>]*>|<\/font>/gi, '')
        .replace(/<(\/?)(i|b|u)>/gi, function (_, sl, t) { return '<' + sl + t.toLowerCase() + '>'; })
        .trim();
      if (body) cues.push({ start: start, end: end > start ? end : start + 2000, text: body });
    });
    return sortCues(cues);
  }
  /** Files edited by hand often have lines out of order; the player looks lines up by time, so they are sorted (stable). */
  function sortCues(cues) {
    cues.forEach(function (c, i) { c._i = i; });
    cues.sort(function (a, b) { return a.start - b.start || a._i - b._i; });
    cues.forEach(function (c) { delete c._i; });
    return cues;
  }
  /** ASS/SSA -> {cues:[{start,end,text,style}], styles:{name:{...}}, plainFallback:true}.
   * Override tags are stripped. Text style info is kept per cue so a renderer can style it.
   * The VTT output is labelled as a plain-text fallback. */
  function parseAss(text) {
    var lines = text.replace(/\r\n?/g, '\n').split('\n'), section = '', fmt = null, sfmt = null, cues = [], styles = {};
    lines.forEach(function (line) {
      var sm = /^\s*\[(.+)\]\s*$/.exec(line); if (sm) { section = sm[1].toLowerCase(); return; }
      var kv = /^([A-Za-z]+):\s*(.*)$/.exec(line); if (!kv) return;
      if (section.indexOf('styles') >= 0) {
        if (kv[1] === 'Format') sfmt = kv[2].split(',').map(function (s) { return s.trim().toLowerCase(); });
        else if (kv[1] === 'Style' && sfmt) {
          var sv = kv[2].split(','), st = {}; sfmt.forEach(function (f, i) { st[f] = (sv[i] || '').trim(); });
          styles[st.name] = { font: st.fontname, size: parseFloat(st.fontsize) || null, primary: assColor(st.primarycolour), bold: st.bold === '-1', italic: st.italic === '-1', alignment: parseInt(st.alignment, 10) || 2 };
        }
      } else if (section === 'events') {
        if (kv[1] === 'Format') fmt = kv[2].split(',').map(function (s) { return s.trim().toLowerCase(); });
        else if (kv[1] === 'Dialogue' && fmt) {
          var vals = kv[2].split(','), o = {};
          for (var i = 0; i < fmt.length; i++) o[fmt[i]] = i === fmt.length - 1 ? vals.slice(i).join(',') : (vals[i] || '').trim();
          var raw = o.text || '', italic = /\{[^}]*\\i1[^}]*\}/.test(raw), pos = /\\an?(\d)/.exec(raw);
          var t = raw.replace(/\{[^}]*\}/g, '').replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' ').trim();
          if (!t || /\\p[1-9]/.test(raw)) return;   // drawing commands are not text
          var st0 = parseTime(o.start), en0 = parseTime(o.end);
          if (isNaN(st0)) return;   // a line with a broken time would break the order the player relies on
          cues.push({ start: st0, end: en0 > st0 ? en0 : st0 + 2000, text: italic ? '<i>' + t + '</i>' : t, style: o.style || null,
            top: pos ? (parseInt(pos[1], 10) >= 7) : null });
        }
      }
    });
    return { cues: sortCues(cues), styles: styles, plainFallback: true };
  }
  function assColor(c) {
    var m = /&H([0-9A-Fa-f]{2})?([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})/.exec(c || ''); if (!m) return null;
    return '#' + m[4] + m[3] + m[2];
  }
  function parseVtt(text) {
    var body = text.replace(/\r\n?/g, '\n').replace(/^\ufeff?WEBVTT[^\n]*\n/, '');
    return parseSrt(body.replace(/(\d\d:\d\d)\.(\d{3})/g, '$1,$2'));
  }
  function escapeVtt(t) { return t.replace(/&/g, '&amp;').replace(/<(?!\/?(i|b|u)>)/g, '&lt;').replace(/-->/g, '--&gt;'); }
  /** Cues -> WebVTT text. offsetMs shifts timing (user sync adjustment). */
  function toVtt(cues, opts) {
    opts = opts || {}; var off = opts.offsetMs || 0, out = ['WEBVTT', ''];
    if (opts.note) out.push('NOTE ' + opts.note.replace(/-->/g, ''), '');
    cues.forEach(function (c) {
      var line = fmtVtt(c.start + off) + ' --> ' + fmtVtt(c.end + off) + (c.top ? ' line:0' : '');
      out.push(line, escapeVtt(c.text), '');
    });
    return out.join('\n');
  }
  /** Full pipeline: bytes + format -> {vtt, cues, encoding, styled, plainFallback}. */
  function convert(bytes, format, opts) {
    opts = opts || {};
    var dec = decodeText(bytes, opts.lang), text = dec.text;
    if (opts.lang === 'ro' && opts.fixCedilla !== false) text = fixRomanianCedilla(text);
    var cues, styled = false, fallback = false, styles = null;
    if (format === 'ass' || format === 'ssa') { var a = parseAss(text); cues = a.cues; styles = a.styles; styled = true; fallback = true; }
    else if (format === 'vtt') cues = parseVtt(text);
    else if (format === 'srt') cues = parseSrt(text);
    else throw new Error('unsupported subtitle format: ' + format);
    return { vtt: toVtt(cues, { offsetMs: opts.offsetMs, note: fallback ? 'plain-text fallback converted from ' + format.toUpperCase() : null }),
      cues: cues, encoding: dec.encoding, styled: styled, plainFallback: fallback, styles: styles };
  }
  /** Active cues at time t (ms), for a custom overlay renderer. cues must be sorted by start. */
  function activeCues(cues, t) {
    var lo = 0, hi = cues.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (cues[mid].start <= t) lo = mid + 1; else hi = mid; }
    var out = [];
    for (var i = lo - 1; i >= 0 && i >= lo - 20; i--) if (cues[i].end > t) out.unshift(cues[i]);
    return out;
  }

  var api = { findSidecars: findSidecars, pickDefault: pickDefault, langOf: langOf, langOfTrackName: langOfTrackName, isForcedTrackName: isForcedTrackName,
    preference: preference, chooseTrack: chooseTrack, rememberedChoice: rememberedChoice, prefCollection: prefCollection, prefKey: prefKey, newerPref: newerPref, decodeText: decodeText, fixRomanianCedilla: fixRomanianCedilla,
    parseSrt: parseSrt, parseAss: parseAss, parseVtt: parseVtt, toVtt: toVtt, convert: convert, activeCues: activeCues,
    parseTime: parseTime, fmtVtt: fmtVtt, SUB_EXT: SUB_EXT, kindOf: kindOf };
  if (isNode) module.exports = api; else { g.HH = g.HH || {}; g.HH.subtitles = api; }
})(this);
