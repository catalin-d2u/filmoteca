/* Diagnostics: device and OS versions, discovery, the write-path probe, resume accuracy samples,
 * and a redacted report saved to HouseholdPlayer/diagnostics/ on the share (readable from the laptop). */
(function () {
  'use strict';
  var HH = window.HH, logLines = Data.lsGet('hh.diag.log', []), samples = Data.lsGet('hh.diag.samples', []);
  var sysInfo = null, svcInfo = null;
  var saveT = null;
  function saveLog() { clearTimeout(saveT); saveT = null; Data.lsSet('hh.diag.log', logLines); }
  window.addEventListener('beforeunload', saveLog);
  document.addEventListener('visibilitychange', function () { if (document.hidden && saveT) saveLog(); });
  function now() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
  function log(level, msg) {
    msg = HH.redact.redact(String(msg));
    logLines.push({ t: now(), level: level, msg: msg }); if (logLines.length > 300) logLines = logLines.slice(-300);
    clearTimeout(saveT); saveT = setTimeout(saveLog, 1000);   // not the whole log on every line
    var el = document.getElementById('diag-log'); if (el) render(el);
  }
  function render(el) { el.innerHTML = logLines.slice(-18).map(function (l) { return '<div class="' + (l.level === 'info' ? '' : l.level) + '">' + l.t.slice(11) + '  ' + l.msg.replace(/</g, '&lt;') + '</div>'; }).join(''); }
  function sample(s) {
    s.at = new Date().toISOString(); s.device = Data.settings.deviceLabel || Data.settings.deviceId; s.model = sysInfo && sysInfo.modelName;
    samples.push(s); if (samples.length > 100) samples = samples.slice(-100); Data.lsSet('hh.diag.samples', samples);
    var ok = Math.abs(s.diffSec) <= 2;
    log(ok ? 'ok' : 'warn', 'Resume sample: target ' + Player.fmt(s.targetSec) + ' observed ' + s.observedSec.toFixed(2) + ' s (diff ' + s.diffSec.toFixed(2) + ' s, first frame ' + s.firstFrameMs + ' ms)');
  }
  function trackSummary(pr) {
    if (!pr || !pr.tracks) return (pr && pr.container) || 'unknown';
    return pr.container + ': ' + pr.tracks.map(function (t) {
      var s = t.type + '#' + t.number + ' ' + t.codec;
      if (t.profile) s += ' ' + t.profile; if (t.bitDepth && t.type === 'video') s += ' ' + t.bitDepth + '-bit';
      if (t.width) s += ' ' + t.width + 'x' + t.height; if (t.hdr) s += ' ' + t.hdr;
      if (t.channels) s += ' ' + t.channels + 'ch'; if (t.lang && t.lang !== 'und') s += ' [' + t.lang + ']';
      return s;
    }).join(', ');
  }
  function info() {
    return Promise.all([Luna.systemInfo(), Luna.svc('ping', {}, 8000).catch(function (e) { return { error: e.message }; })]).then(function (r) { sysInfo = r[0]; svcInfo = r[1]; return { sys: sysInfo, svc: svcInfo }; });
  }
  function report() {
    var s = Data.settings, c = Data.cache();
    var lines = ['Filmoteca diagnostic report', 'generated: ' + new Date().toISOString(), 'device: ' + (s.deviceLabel || '') + ' (' + s.deviceId + ')',
      'tv: ' + JSON.stringify(sysInfo || {}), 'service: ' + JSON.stringify(svcInfo || {}),
      'dlna: ' + JSON.stringify(s.dlna ? { name: s.dlna.name, location: s.dlna.location, controlURL: s.dlna.controlURL } : null),
      'share: ' + JSON.stringify(s.share ? { proto: s.share.proto, host: s.share.host, share: s.share.share, root: s.share.root, user: s.share.username ? 'set' : 'none' } : null),
      'library: ' + JSON.stringify({ files: c.files.length, scannedAt: c.scannedAt, counts: c.counts }),
      'pending saves: ' + Data.pendingCount(), '', 'resume samples (target, observed, diff, first frame):'];
    samples.forEach(function (x) { lines.push('  ' + x.at + ' ' + (x.model || '') + ' ' + x.mode + ' target=' + x.targetSec + ' observed=' + x.observedSec + ' diff=' + x.diffSec + ' firstFrameMs=' + x.firstFrameMs + ' ' + (Math.abs(x.diffSec) <= 2 ? 'PASS' : 'FAIL')); });
    lines.push('', 'log:'); logLines.forEach(function (l) { lines.push('  ' + l.t + ' [' + l.level + '] ' + l.msg); });
    return HH.redact.redact(lines.join('\n'));
  }
  function saveReport() {
    var name = 'HouseholdPlayer/diagnostics/' + (Data.settings.deviceId) + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.txt';
    return Data.adapter.mkdirp('HouseholdPlayer/diagnostics').then(function () { return Data.adapter.writeNew(name, report()); }).then(function () { log('ok', 'Report saved to \\\\<router>\\' + (Data.settings.share.share || '') + '\\' + name.replace(/\//g, '\\')); return name; });
  }
  window.Diag = { log: log, sample: sample, samples: function () { return samples; }, trackSummary: trackSummary, info: info, report: report, saveReport: saveReport, render: render,
    clear: function () { logLines = []; samples = []; Data.lsSet('hh.diag.log', []); Data.lsSet('hh.diag.samples', []); } };
})();
