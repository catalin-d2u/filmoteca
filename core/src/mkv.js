/* Matroska/WebM track probe from the first bytes of a file (read via SMB or HTTP Range).
 * It reports container, codecs, languages, bit depth, HDR10/HLG/Dolby Vision hints and subtitle kind
 * (text, styled ASS or bitmap PGS/VobSub). It is used for diagnostics, track menus and the compatibility table. */
(function (g) {
  'use strict';
  var IDS = { EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
    Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63a2, Language: 0x22b59c,
    LanguageBCP47: 0x22b59d, Name: 0x536e, FlagDefault: 0x88, FlagForced: 0x55aa, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba,
    Colour: 0x55b0, BitsPerChannel: 0x55b2, Transfer: 0x55ba, Audio: 0xe1, Channels: 0x9f, BitDepth: 0x6264,
    BlockAdditionMapping: 0x41e4, BlockAddIDType: 0x41e7, Cluster: 0x1f43b675, DocType: 0x4282,
    Chapters: 0x1043a770, EditionEntry: 0x45b9, ChapterAtom: 0xb6, ChapterTimeStart: 0x91, ChapterTimeEnd: 0x92, ChapterFlagHidden: 0x98,
    ChapterDisplay: 0x80, ChapString: 0x85 };
  var MASTER = [IDS.Segment, IDS.SeekHead, IDS.Seek, IDS.Tracks, IDS.TrackEntry, IDS.Video, IDS.Colour, IDS.Audio, IDS.BlockAdditionMapping, IDS.EBML,
    IDS.Chapters, IDS.EditionEntry, IDS.ChapterAtom, IDS.ChapterDisplay];

  function readVint(b, o, keepMarker) {
    var first = b[o]; if (first === undefined) return null;
    var len = 1, mask = 0x80; while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8 || o + len > b.length) return null;
    var v = keepMarker ? first : first & (mask - 1), allOnes = (first & (mask - 1)) === mask - 1;
    for (var i = 1; i < len; i++) { v = v * 256 + b[o + i]; if (b[o + i] !== 0xff) allOnes = false; }
    return { value: v, length: len, unknown: !keepMarker && allOnes };
  }
  function uint(b, o, n) { var v = 0; for (var i = 0; i < n; i++) v = v * 256 + b[o + i]; return v; }
  function str(b, o, n) { var s = ''; for (var i = 0; i < n; i++) { if (!b[o + i]) break; s += String.fromCharCode(b[o + i]); } try { return decodeURIComponent(escape(s)); } catch (e) { return s; } }

  /** Walk elements in [start, end). cb(id, dataStart, size) returns true to descend (masters only). */
  function walk(b, start, end, cb) {
    var o = start;
    while (o < end) {
      var id = readVint(b, o, true); if (!id) return o;
      var sz = readVint(b, o + id.length, false); if (!sz) return o;
      var ds = o + id.length + sz.length, size = sz.unknown ? end - ds : sz.value;
      var descend = cb(id.value, ds, size);
      if (descend && MASTER.indexOf(id.value) >= 0) walk(b, ds, Math.min(end, ds + size, b.length), cb);
      if (ds + size > b.length && !descend) return ds + size;   // ran out of data
      o = ds + size;
    }
    return o;
  }

  var CODEC_NAMES = { 'V_MPEG4/ISO/AVC': 'H.264', 'V_MPEGH/ISO/HEVC': 'HEVC', 'V_AV1': 'AV1', 'V_VP9': 'VP9', 'V_VP8': 'VP8', 'V_MPEG2': 'MPEG-2',
    'V_MPEG4/ISO/ASP': 'MPEG-4 ASP (Xvid/DivX)', 'V_MS/VFW/FOURCC': 'VFW', 'A_AAC': 'AAC', 'A_AC3': 'AC-3', 'A_EAC3': 'E-AC-3', 'A_DTS': 'DTS',
    'A_TRUEHD': 'TrueHD', 'A_OPUS': 'Opus', 'A_VORBIS': 'Vorbis', 'A_FLAC': 'FLAC', 'A_MPEG/L3': 'MP3', 'A_MPEG/L2': 'MP2', 'A_PCM/INT/LIT': 'PCM',
    'S_TEXT/UTF8': 'SRT (text)', 'S_TEXT/ASS': 'ASS (styled)', 'S_TEXT/SSA': 'SSA (styled)', 'S_TEXT/WEBVTT': 'WebVTT', 'S_HDMV/PGS': 'PGS (bitmap)',
    'S_VOBSUB': 'VobSub (bitmap)', 'S_DVBSUB': 'DVB (bitmap)' };

  /**
   * probe(bytes) -> {container, docType, tracks:[...], complete, needOffset?}
   * If Tracks lies beyond the bytes given, needOffset tells the caller where to read next (from SeekHead);
   * chaptersOffset does the same for the chapter list (chapters: [{start, end, name}] in ms, first edition only).
   */
  function probe(b, opts) {
    var tracksOnly = opts && (opts.tracksOnly || opts.chaptersOnly);
    if (!tracksOnly && uint(b, 0, 4) !== IDS.EBML) return { container: null, error: 'not EBML' };
    var res = { container: 'matroska', docType: null, tracks: [], complete: false, chapters: null }, cur = null, sub = null, segStart = null, tracksPos = null, seek = null;
    var chaptersPos = null, editions = 0, chap = null;
    walk(b, 0, b.length, function (id, ds, size) {
      switch (id) {
        case IDS.EBML: return true;
        case IDS.DocType: res.docType = str(b, ds, size); if (res.docType === 'webm') res.container = 'webm'; return false;
        case IDS.Segment: segStart = ds; return true;
        case IDS.SeekHead: case IDS.Tracks: if (id === IDS.Tracks) res.complete = ds + size <= b.length; return true;
        case IDS.Seek: seek = {}; return true;
        case IDS.SeekID: seek.id = uint(b, ds, size); return false;
        case IDS.SeekPosition: seek.pos = uint(b, ds, size); if (seek.id === IDS.Tracks) tracksPos = seek.pos; if (seek.id === IDS.Chapters) chaptersPos = seek.pos; return false;
        case IDS.Chapters: res.chapters = res.chapters || []; return true;
        case IDS.EditionEntry: editions++; return editions === 1;
        case IDS.ChapterAtom: chap = { start: 0, end: null, name: null, hidden: false }; res.chapters.push(chap); return true;
        case IDS.ChapterTimeStart: if (chap) chap.start = Math.round(uint(b, ds, size) / 1e6); return false;
        case IDS.ChapterTimeEnd: if (chap) chap.end = Math.round(uint(b, ds, size) / 1e6); return false;
        case IDS.ChapterFlagHidden: if (chap) chap.hidden = !!uint(b, ds, size); return false;
        case IDS.ChapterDisplay: return true;
        case IDS.ChapString: if (chap && !chap.name) chap.name = str(b, ds, size); return false;
        case IDS.TrackEntry: cur = { number: null, type: null, codecId: null, lang: 'und', name: null, default: true, forced: false }; res.tracks.push(cur); return true;
        case IDS.TrackNumber: cur.number = uint(b, ds, size); return false;
        case IDS.TrackType: var t = uint(b, ds, size); cur.type = t === 1 ? 'video' : t === 2 ? 'audio' : t === 17 ? 'subtitle' : 'other'; return false;
        case IDS.CodecID: cur.codecId = str(b, ds, size); cur.codec = CODEC_NAMES[cur.codecId] || cur.codecId; return false;
        case IDS.CodecPrivate:
          if (cur && cur.codecId === 'V_MPEGH/ISO/HEVC' && size > 22) { var prof = b[ds + 1] & 0x1f; cur.profile = prof === 2 ? 'Main10' : prof === 1 ? 'Main' : 'profile ' + prof; cur.bitDepth = (b[ds + 20] & 7) + 8; }
          if (cur && cur.codecId === 'V_MPEG4/ISO/AVC' && size > 3) { cur.profile = ({ 66: 'Baseline', 77: 'Main', 100: 'High', 110: 'High 10' })[b[ds + 1]] || 'profile ' + b[ds + 1]; }
          return false;
        case IDS.Language: if (cur && cur.lang === 'und') cur.lang = str(b, ds, size); return false;
        case IDS.LanguageBCP47: if (cur) cur.lang = str(b, ds, size); return false;
        case IDS.Name: if (cur) cur.name = str(b, ds, size); return false;
        case IDS.FlagDefault: if (cur) cur.default = !!uint(b, ds, size); return false;
        case IDS.FlagForced: if (cur) cur.forced = !!uint(b, ds, size); return false;
        case IDS.Video: case IDS.Audio: case IDS.Colour: case IDS.BlockAdditionMapping: return true;
        case IDS.PixelWidth: cur.width = uint(b, ds, size); return false;
        case IDS.PixelHeight: cur.height = uint(b, ds, size); return false;
        case IDS.BitsPerChannel: cur.bitDepth = uint(b, ds, size) || cur.bitDepth; return false;
        case IDS.Transfer: var tc = uint(b, ds, size); cur.hdr = tc === 16 ? 'HDR10 (PQ)' : tc === 18 ? 'HLG' : cur.hdr || null; return false;
        case IDS.Channels: cur.channels = uint(b, ds, size); return false;
        case IDS.BitDepth: cur.bitDepth = uint(b, ds, size); return false;
        case IDS.BlockAddIDType: var ty = uint(b, ds, size); if (ty === 0x64766343 || ty === 0x64767643) cur.dolbyVision = true; return false;
        case IDS.Cluster: return false;
        default: return false;
      }
    });
    res.tracks.forEach(function (t) {
      if (t.type === 'subtitle') t.subKind = /PGS|VOBSUB|DVB/i.test(t.codecId) ? 'bitmap' : /ASS|SSA/.test(t.codecId) ? 'styled' : 'text';
      if (t.dolbyVision) t.hdr = 'Dolby Vision' + (t.hdr ? ' + ' + t.hdr : '');
    });
    if (!res.tracks.length && tracksPos !== null && segStart !== null) res.needOffset = segStart + tracksPos;
    if (res.chapters) res.chapters = res.chapters.filter(function (c) { return !c.hidden; }).map(function (c) { return { start: c.start, end: c.end, name: c.name }; });
    else if (chaptersPos !== null && segStart !== null) res.chaptersOffset = segStart + chaptersPos;
    return res;
  }
  var api = { probe: probe, readVint: readVint, CODEC_NAMES: CODEC_NAMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.mkv = api; }
})(this);
