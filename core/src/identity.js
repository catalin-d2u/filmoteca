/* Media identity shared by every client.
 *
 * itemId = "f1_" + first 32 hex chars of
 *          SHA-256("hhfp1\n" + <size in bytes> + "\n" + head + tail)
 * head = the first min(size, 64 KiB) bytes, and tail = the last 64 KiB that do not overlap head.
 *
 * Both SMB clients (byte-range reads) and DLNA clients (HTTP "Range" requests against
 * the <res> URL) read the same bytes, so the same file gets the same id whatever its
 * name or URL. Two different files that are both named "Episode 01.mkv" get different ids
 * because their content differs. Cost is bounded: at most 128 KiB is read per file, and only once,
 * because results are cached by (source, path/objectId, size, mtime).
 */
(function (g) {
  'use strict';
  var sha = (typeof module !== 'undefined' && module.exports) ? require('./sha256') : g.HH.sha256;
  var CHUNK = 65536;

  /** Byte ranges a client must read for a file of `size` bytes. Inclusive end, as in HTTP Range. */
  function fingerprintRanges(size) {
    if (!(size >= 0)) throw new Error('size required');
    if (size === 0) return [];
    var headEnd = Math.min(size, CHUNK);
    var ranges = [{ start: 0, end: headEnd - 1 }];
    var tailStart = Math.max(headEnd, size - CHUNK);
    if (tailStart < size) ranges.push({ start: tailStart, end: size - 1 });
    return ranges;
  }

  /** chunks: array of Uint8Array in the order of fingerprintRanges(size). */
  function fingerprint(size, chunks) {
    var ranges = fingerprintRanges(size);
    if (chunks.length !== ranges.length) throw new Error('expected ' + ranges.length + ' chunks');
    for (var i = 0; i < ranges.length; i++) {
      var want = ranges[i].end - ranges[i].start + 1;
      if (chunks[i].length !== want) throw new Error('chunk ' + i + ' has ' + chunks[i].length + ' bytes, expected ' + want);
    }
    var h = new sha.Sha256();
    h.update('hhfp1\n' + size + '\n');
    for (var j = 0; j < chunks.length; j++) h.update(chunks[j]);
    return 'f1_' + sha.hex(h.digest()).slice(0, 32);
  }

  /** Fingerprint using an async reader(start, endInclusive) -> Promise<Uint8Array>. */
  function fingerprintWith(size, reader) {
    var ranges = fingerprintRanges(size);
    return Promise.all(ranges.map(function (r) { return reader(r.start, r.end); }))
      .then(function (chunks) { return fingerprint(size, chunks); });
  }

  /** Cache key for a local mapping (source location -> itemId). */
  function locatorKey(loc) {
    // loc: {kind:'smb'|'dlna'|'ftp', path|objectId, size, mtime?}
    var where = loc.kind === 'dlna' ? (loc.objectId || loc.url) : normalizePath(loc.path);
    return loc.kind + '|' + where + '|' + loc.size + '|' + (loc.mtime || '');
  }

  function normalizePath(p) {
    p = String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/');
    if (p.charAt(0) !== '/') p = '/' + p;
    if (p.normalize) p = p.normalize('NFC');
    return p;
  }

  /** Map from locator to itemId. Persist it locally, and share it via the store's "ids" collection. */
  function IdentityMap(initial) { this.map = {}; var k; if (initial) for (k in initial) this.map[k] = initial[k]; }
  IdentityMap.prototype.get = function (loc) { return this.map[locatorKey(loc)] || null; };
  IdentityMap.prototype.set = function (loc, id) { this.map[locatorKey(loc)] = id; };
  IdentityMap.prototype.toJSON = function () { return this.map; };
  IdentityMap.prototype.resolve = function (loc, reader) {
    var self = this, hit = this.get(loc);
    if (hit) return Promise.resolve(hit);
    return fingerprintWith(loc.size, reader).then(function (id) { self.set(loc, id); return id; });
  };

  /** Build candidate pairs between SMB files and DLNA items, using size as a cheap prefilter.
   * Only pairs with equal size need fingerprinting, and the final match is always by fingerprint. */
  function candidatePairs(smbFiles, dlnaItems) {
    var bySize = {}, out = [];
    smbFiles.forEach(function (f) { (bySize[f.size] = bySize[f.size] || []).push(f); });
    dlnaItems.forEach(function (d) { (bySize[d.size] || []).forEach(function (f) { out.push({ smb: f, dlna: d }); }); });
    return out;
  }

  var api = { CHUNK: CHUNK, fingerprintRanges: fingerprintRanges, fingerprint: fingerprint, fingerprintWith: fingerprintWith,
    locatorKey: locatorKey, normalizePath: normalizePath, IdentityMap: IdentityMap, candidatePairs: candidatePairs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.identity = api; }
})(this);
