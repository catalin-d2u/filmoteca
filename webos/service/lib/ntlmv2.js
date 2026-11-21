/* NTLMv2 for the @marsaud/smb2 client. The bundled 'ntlm' module only speaks NTLMv1/LM, which current
 * Samba servers refuse by default (ntlm auth = ntlmv2-only). It also needs MD4 from OpenSSL, which
 * OpenSSL 3 builds no longer provide. This module is pure JS for MD4. HMAC-MD5 comes from node's crypto.
 * Interface matches the 'ntlm' module: encodeType1, decodeType2, encodeType3. */
'use strict';
var crypto = require('crypto');

// ---------- MD4 (RFC 1320) ----------
function md4(msg) {
  var n = msg.length, words = ((n + 8) >> 6) + 1, x = new Array(words * 16), i;
  for (i = 0; i < x.length; i++) x[i] = 0;
  for (i = 0; i < n; i++) x[i >> 2] |= msg[i] << ((i % 4) * 8);
  x[n >> 2] |= 0x80 << ((n % 4) * 8);
  x[words * 16 - 2] = (n * 8) >>> 0; x[words * 16 - 1] = Math.floor(n / 0x20000000);
  var a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
  function rl(v, s) { return (v << s) | (v >>> (32 - s)); }
  function F(x1, y, z) { return (x1 & y) | (~x1 & z); } function G(x1, y, z) { return (x1 & y) | (x1 & z) | (y & z); } function H(x1, y, z) { return x1 ^ y ^ z; }
  for (var k = 0; k < x.length; k += 16) {
    var aa = a, bb = b, cc = c, dd = d, j, X = x.slice(k, k + 16);
    var r1 = [3, 7, 11, 19], r2 = [3, 5, 9, 13], r3 = [3, 9, 11, 15], o3 = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];
    for (j = 0; j < 16; j++) { var t = (a + F(b, c, d) + X[j]) | 0; t = rl(t, r1[j % 4]); a = d; d = c; c = b; b = t; }
    for (j = 0; j < 16; j++) { var idx = (j % 4) * 4 + (j >> 2); var t2 = (a + G(b, c, d) + X[idx] + 0x5a827999) | 0; t2 = rl(t2, r2[j % 4]); a = d; d = c; c = b; b = t2; }
    for (j = 0; j < 16; j++) { var t3 = (a + H(b, c, d) + X[o3[j]] + 0x6ed9eba1) | 0; t3 = rl(t3, r3[j % 4]); a = d; d = c; c = b; b = t3; }
    a = (a + aa) | 0; b = (b + bb) | 0; c = (c + cc) | 0; d = (d + dd) | 0;
  }
  var out = Buffer.alloc(16); out.writeInt32LE(a, 0); out.writeInt32LE(b, 4); out.writeInt32LE(c, 8); out.writeInt32LE(d, 12);
  return out;
}
function hmac(key, data) { return crypto.createHmac('md5', key).update(data).digest(); }

var FLAGS = 0x00000001 /*UNICODE*/ | 0x00000004 /*REQUEST_TARGET*/ | 0x00000200 /*NTLM*/ | 0x00008000 /*ALWAYS_SIGN*/ |
  0x00080000 /*EXTENDED_SESSIONSECURITY*/ | 0x00800000 /*TARGET_INFO*/ | 0x20000000 /*128*/ | 0x80000000 /*56*/;

function encodeType1() {
  var buf = Buffer.alloc(32);
  buf.write('NTLMSSP\0', 0, 'ascii'); buf.writeUInt32LE(1, 8); buf.writeUInt32LE(FLAGS >>> 0, 12);
  // empty domain/workstation security buffers (offset 32)
  buf.writeUInt32LE(32, 20); buf.writeUInt32LE(32, 28);
  return buf;
}
function decodeType2(buf) {
  if (buf.toString('ascii', 0, 7) !== 'NTLMSSP' || buf.readUInt32LE(8) !== 2) throw new Error('not an NTLM challenge');
  var nonce = Buffer.from(buf.slice(24, 32));
  var tiLen = buf.length >= 48 ? buf.readUInt16LE(40) : 0, tiOff = buf.length >= 48 ? buf.readUInt32LE(44) : 0;
  nonce.targetInfo = tiLen ? Buffer.from(buf.slice(tiOff, tiOff + tiLen)) : Buffer.alloc(0);
  nonce.serverFlags = buf.readUInt32LE(20);
  return nonce;
}
function filetime(ms) {
  var b = Buffer.alloc(8), ft = (ms + 11644473600000) * 10000; // 100ns since 1601
  var hi = Math.floor(ft / 0x100000000), lo = ft - hi * 0x100000000;
  b.writeUInt32LE(lo >>> 0, 0); b.writeUInt32LE(hi >>> 0, 4); return b;
}
function encodeType3(username, hostname, ntdomain, nonce, password, opts) {
  opts = opts || {};
  var user = Buffer.from(username || '', 'ucs2'), dom = Buffer.from(ntdomain || '', 'ucs2'), ws = Buffer.from(String(hostname || 'WEBOSTV').toUpperCase().slice(0, 15), 'ucs2');
  var ntHash = md4(Buffer.from(password || '', 'ucs2'));
  var ntowf2 = hmac(ntHash, Buffer.from(String(username || '').toUpperCase() + (ntdomain || ''), 'ucs2'));
  var cc = opts.clientChallenge || crypto.randomBytes(8);
  var ti = nonce.targetInfo || Buffer.alloc(0);
  var blob = Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]), opts.timestamp || filetime(Date.now()), cc, Buffer.alloc(4), ti, Buffer.alloc(4)]);
  var proof = hmac(ntowf2, Buffer.concat([nonce.slice(0, 8), blob]));
  var nt = Buffer.concat([proof, blob]);
  var lm = Buffer.concat([hmac(ntowf2, Buffer.concat([nonce.slice(0, 8), cc])), cc]);
  var off = 64, parts = [lm, nt, dom, user, ws], hdr = Buffer.alloc(64);
  hdr.write('NTLMSSP\0', 0, 'ascii'); hdr.writeUInt32LE(3, 8);
  var fieldsAt = [12, 20, 28, 36, 44];
  parts.forEach(function (p, i) { hdr.writeUInt16LE(p.length, fieldsAt[i]); hdr.writeUInt16LE(p.length, fieldsAt[i] + 2); hdr.writeUInt32LE(off, fieldsAt[i] + 4); off += p.length; });
  hdr.writeUInt32LE(off, 56); // empty session key
  hdr.writeUInt32LE(FLAGS >>> 0, 60);
  return Buffer.concat([hdr].concat(parts));
}
module.exports = { encodeType1: encodeType1, decodeType2: decodeType2, encodeType3: encodeType3, md4: md4, _ntowfv2: function (u, d, p) { return hmac(md4(Buffer.from(p, 'ucs2')), Buffer.from(u.toUpperCase() + d, 'ucs2')); } };
