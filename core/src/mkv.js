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
    ChapterDisplay: 0x80, ChapString: 0x85, Info: 0x1549a966, TimestampScale: 0x2ad7b1, Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3,
    CueTrackPositions: 0xb7, CueClusterPosition: 0xf1, Timestamp: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b };
  var MASTER = [IDS.Segment, IDS.SeekHead, IDS.Seek, IDS.Tracks, IDS.TrackEntry, IDS.Video, IDS.Colour, IDS.Audio, IDS.BlockAdditionMapping, IDS.EBML,
    IDS.Chapters, IDS.EditionEntry, IDS.ChapterAtom, IDS.ChapterDisplay, IDS.Info, IDS.Cues, IDS.CuePoint, IDS.CueTrackPositions];

  function readVint(b, o, keepMarker) {
    var first = b[o]; if (first === undefined) return null;
    var len = 1, mask = 0x80; while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8 || o + len > b.length) return null;
    var v = keepMarker ? first : first & (mask - 1), allOnes = (first & (mask - 1)) === mask - 1;
    for (var i = 1; i < len; i++) { v = v * 256 + b[o + i]; if (b[o + i] !== 0xff) allOnes = false; }
    return { value: v, length: len, unknown: !keepMarker && allOnes };
  }
  function uint(b, o, n) { var v = 0; n = Math.min(n, 8, b.length - o); for (var i = 0; i < n; i++) v = v * 256 + b[o + i]; return v; }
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
    var chaptersPos = null, editions = 0, chap = null, cuesPos = null;
    res.timestampScale = 1000000;
    var TRACK_FIELDS = [IDS.TrackNumber, IDS.TrackType, IDS.CodecID, IDS.CodecPrivate, IDS.Language, IDS.LanguageBCP47, IDS.Name, IDS.FlagDefault, IDS.FlagForced,
      IDS.Video, IDS.Audio, IDS.Colour, IDS.BlockAdditionMapping, IDS.PixelWidth, IDS.PixelHeight, IDS.BitsPerChannel, IDS.Transfer, IDS.Channels, IDS.BitDepth, IDS.BlockAddIDType];
    walk(b, 0, b.length, function (id, ds, size) {
      // a damaged file can put a field outside the element it belongs to: it is ignored
      if (!cur && TRACK_FIELDS.indexOf(id) >= 0) return false;
      if (!seek && (id === IDS.SeekID || id === IDS.SeekPosition)) return false;
      if (size > b.length - ds && id !== IDS.Segment && id !== IDS.Cluster && MASTER.indexOf(id) < 0) return false;   // a value cut short
      switch (id) {
        case IDS.EBML: return true;
        case IDS.DocType: res.docType = str(b, ds, size); if (res.docType === 'webm') res.container = 'webm'; return false;
        case IDS.Segment: segStart = ds; res.segmentStart = ds; return true;
        case IDS.Info: return true;
        case IDS.TimestampScale: res.timestampScale = (size <= 8 && uint(b, ds, size)) || 1000000; return false;
        case IDS.SeekHead: case IDS.Tracks: if (id === IDS.Tracks) res.complete = ds + size <= b.length; return true;
        case IDS.Seek: seek = {}; return true;
        case IDS.SeekID: seek.id = uint(b, ds, size); return false;
        case IDS.SeekPosition: seek.pos = uint(b, ds, size); if (seek.id === IDS.Tracks) tracksPos = seek.pos; if (seek.id === IDS.Chapters) chaptersPos = seek.pos; if (seek.id === IDS.Cues) cuesPos = seek.pos; return false;
        case IDS.Chapters: res.chapters = res.chapters || []; return true;
        case IDS.EditionEntry: editions++; return editions === 1;
        case IDS.ChapterAtom: chap = { start: 0, end: null, name: null, hidden: false }; (res.chapters = res.chapters || []).push(chap); return true;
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
    if (cuesPos !== null && segStart !== null) res.cuesOffset = segStart + cuesPos;
    return res;
  }

  /** The Cues element (bytes start at its ID) -> [{ms, pos}]: where each indexed cluster starts in the file. */
  function parseCues(b, segStart, scale) {
    var out = [], pt = null, k = (scale || 1000000) / 1e6;
    walk(b, 0, b.length, function (id, ds, size) {
      if (id === IDS.Cues || id === IDS.CueTrackPositions) return true;
      if (id === IDS.CuePoint) { pt = { ms: 0, pos: null }; out.push(pt); return true; }
      if (id === IDS.CueTime && pt) { pt.ms = Math.round(uint(b, ds, size) * k); return false; }
      if (id === IDS.CueClusterPosition && pt && pt.pos === null) { pt.pos = segStart + uint(b, ds, size); return false; }
      return false;
    });
    return out.filter(function (p) { return p.pos !== null; }).sort(function (a, c) { return a.ms - c.ms; });
  }

  function blockHead(b, o, end) {
    var tn = readVint(b, o, false); if (!tn || o + tn.length + 3 > Math.min(end, b.length)) return null;
    var rel = b[o + tn.length] * 256 + b[o + tn.length + 1]; if (rel >= 0x8000) rel -= 0x10000;
    return { track: tn.value, rel: rel, flags: b[o + tn.length + 2], data: o + tn.length + 3 };
  }
  /**
   * Subtitle blocks of the wanted tracks in a piece of the file (b starts at file offset `base`), for subtitles the TV's
   * player keeps to itself. Everything else (video, audio, fonts, tags) is skipped by its size. Returns
   * {blocks:[{track, ts, dur, data}], next, ctx}: `next` is where to continue (a block cut by the end of the piece is read
   * again from its start) and ctx carries the cluster timestamp into the next call. ts and dur are in TimestampScale units.
   */
  // what can sit between clusters or inside one; anything else means the bytes are damaged
  var KNOWN = [IDS.EBML, IDS.Segment, IDS.SeekHead, IDS.Info, IDS.Tracks, IDS.Chapters, IDS.Cluster, IDS.Cues, 0x1941a469 /* Attachments */, 0x1254c367 /* Tags */,
    0xec /* Void */, 0xbf /* CRC-32 */, IDS.Timestamp, 0xa7 /* Position */, 0xab /* PrevSize */, IDS.SimpleBlock, IDS.BlockGroup, 0xaf /* EncryptedBlock */, 0x5854 /* SilentTracks */];
  var BLOCK_MAX = 64 * 1024 * 1024, SUB_MAX = 1024 * 1024;
  // Block, BlockVirtual, BlockAdditions, BlockDuration, ReferencePriority, ReferenceBlock, CodecState, DiscardPadding, Slices
  var GROUP_KIDS = [0xa1, 0xa2, 0x75a1, 0x9b, 0xfa, 0xfb, 0xa4, 0x75a2, 0x8e];
  function nextCluster(b, from) {
    for (var i = from; i + 3 < b.length; i++) if (b[i] === 0x1f && b[i + 1] === 0x43 && b[i + 2] === 0xb6 && b[i + 3] === 0x75) return i;
    return -1;
  }
  function extractBlocks(b, base, tracks, ctx) {
    var want = {}; (tracks || []).forEach(function (n) { want[n] = 1; });
    var out = [], o = 0, ts = ctx && typeof ctx.ts === 'number' ? ctx.ts : null, resyncs = 0;
    while (o < b.length) {
      var id = readVint(b, o, true), sz = id && id.length <= 4 ? readVint(b, o + id.length, false) : null;
      var bad = !id || id.length > 4 || (!sz && o + 12 <= b.length) || (sz && KNOWN.indexOf(id.value) < 0) ||
        (sz && !sz.unknown && (id.value === IDS.SimpleBlock || id.value === IDS.BlockGroup) && sz.value > BLOCK_MAX);
      if (bad) {
        if (!id && o + 12 > b.length) break;                                    // cut by the end of the piece: read it again
        // damaged bytes (a bad sector, a cut download): go on from the next cluster instead of stopping for good
        var q = nextCluster(b, o + 1); resyncs++; ts = null;
        if (q < 0) { o = Math.max(o + 1, b.length - 3); return { blocks: out, next: base + o, ctx: { ts: null }, resyncs: resyncs }; }
        o = q; continue;
      }
      if (!sz) break;
      var ds = o + id.length + sz.length, v = id.value;
      if (v === IDS.Segment || v === IDS.Cluster) { if (v === IDS.Cluster) ts = null; o = ds; continue; }
      if (sz.unknown) { o = ds; continue; }
      var end = ds + sz.value, full = end <= b.length;
      if (v === IDS.Timestamp && sz.value > 8) { var q2 = nextCluster(b, o + 1); resyncs++; ts = null; if (q2 < 0) return { blocks: out, next: base + Math.max(o + 1, b.length - 3), ctx: { ts: null }, resyncs: resyncs }; o = q2; continue; }
      if (v === IDS.Timestamp) { if (!full) break; ts = uint(b, ds, sz.value); o = end; continue; }
      if (v === IDS.SimpleBlock || v === IDS.BlockGroup) {
        var bh = null, dur = null, bend = end, groupBad = false;
        if (v === IDS.SimpleBlock) bh = blockHead(b, ds, end);
        else {
          for (var p = ds, gEnd = Math.min(end, b.length); p < gEnd;) {
            var cid = readVint(b, p, true); if (!cid) { groupBad = p + 12 <= b.length; break; }
            if (GROUP_KIDS.indexOf(cid.value) < 0) { groupBad = true; break; }
            var csz = readVint(b, p + cid.length, false); if (!csz) { groupBad = p + 12 <= b.length; break; }
            var cds = p + cid.length + csz.length;
            if (cid.value === IDS.Block) { bh = blockHead(b, cds, cds + csz.value); bend = cds + csz.value; }
            else if (cid.value === IDS.BlockDuration && cds + csz.value <= b.length) dur = uint(b, cds, csz.value);
            p = cds + csz.value;
          }
        }
        if (groupBad) {                                  // not what a block group holds: damaged bytes
          var q4 = nextCluster(b, o + 1); resyncs++; ts = null;
          if (q4 < 0) return { blocks: out, next: base + Math.max(o + 1, b.length - 3), ctx: { ts: null }, resyncs: resyncs };
          o = q4; continue;
        }
        if (!bh) { if (full) { o = end; continue; } break; }   // an empty block is skipped; a header cut by the end is read again
        if (!want[bh.track]) { o = end; continue; }      // video/audio: skip, even past the end of the piece
        if (sz.value > SUB_MAX) {                        // no subtitle line is that big: damaged bytes that look like one
          var q3 = nextCluster(b, o + 1); resyncs++; ts = null;
          if (q3 < 0) return { blocks: out, next: base + Math.max(o + 1, b.length - 3), ctx: { ts: null }, resyncs: resyncs };
          o = q3; continue;
        }
        if (!full) break;                                // a wanted block cut by the end: read it again
        if (!((bh.flags >> 1) & 3) && ts !== null) out.push({ track: bh.track, ts: ts + bh.rel, dur: dur, data: b.subarray(bh.data, Math.min(bend, end)) });
        o = end; continue;
      }
      o = end;                                           // SeekHead, Info, Tracks, Attachments, Cues, Tags, cluster extras
    }
    return { blocks: out, next: base + o, ctx: { ts: ts }, resyncs: resyncs };
  }
  /** Block text -> what to show: ASS events keep only their text field, without override tags. */
  function subText(s, ass) {
    s = String(s || '');
    if (ass) { var parts = s.split(','); if (parts.length >= 9) s = parts.slice(8).join(','); s = s.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '); }
    return s.replace(/\r/g, '').trim();
  }
  var api = { probe: probe, readVint: readVint, parseCues: parseCues, extractBlocks: extractBlocks, subText: subText, CODEC_NAMES: CODEC_NAMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.mkv = api; }
})(this);
