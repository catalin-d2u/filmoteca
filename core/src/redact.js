/* Redaction for diagnostics, logs and anything shown or shared. */
(function (g) {
  'use strict';
  function redact(s) {
    return String(s)
      .replace(/([a-z][a-z0-9+.-]*:\/\/)([^\/\s:@]+)(:[^\/\s@]*)?@/gi, '$1***@')                 // user:pass@ in URLs
      .replace(/((?:password|passwd|pass|pwd|token|api[_-]?key|secret|authorization)["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, '$1***')
      .replace(/([?&](?:api_key|key|token|sig|signature|auth)=)[^&\s]+/gi, '$1***')
      .replace(/(NTLMSSP|Basic|Bearer)\s+[A-Za-z0-9+\/=._-]{8,}/g, '$1 ***');
  }
  /** Hide the LAN host part too (for results the user sends back). 192.168.0.1 -> 192.168.x.1 */
  function redactHost(s) { return String(s).replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, '$1.$2.x.$4'); }
  var api = { redact: redact, redactHost: redactHost };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.redact = api; }
})(this);
