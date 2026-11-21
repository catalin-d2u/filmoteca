/* Runs a JSON scenario (core/vectors/scenarios.json) against the JS core.
 * The Swift tests run the same file, so both clients follow identical conflict rules. */
var core = require('../src');
var MemShare = require('./memfs');

function run(sc) {
  var share = new MemShare(), clock = { t: Date.parse(sc.startTime || '2026-11-21T20:00:00Z') }, devices = {}, log = [];
  Object.keys(sc.devices).forEach(function (name) {
    var cfg = sc.devices[name], view = share.view(name);
    var now = function () { return clock.t + (cfg.clockSkewMs || 0); };
    var hlc = new core.store.Hlc(cfg.id, now);
    devices[name] = { cfg: cfg, view: view, now: now, store: new core.store.Store(view, '/HouseholdPlayer', hlc), sessions: {} };
  });
  var chain = Promise.resolve();
  sc.steps.forEach(function (st, i) {
    chain = chain.then(function () {
      var d = devices[st.device], key = st.profile + '|' + st.item, s = d && d.sessions[key];
      function rec(r) { log.push({ step: i, op: st.op, result: r }); return r; }
      function check(actual) {
        var e = st.expect; if (!e) return;
        Object.keys(e).forEach(function (k) {
          if (JSON.stringify(actual[k]) !== JSON.stringify(e[k])) throw new Error('step ' + i + ' (' + st.op + ' on ' + st.device + '): expected ' + k + '=' + JSON.stringify(e[k]) + ' got ' + JSON.stringify(actual[k]) + (st.note ? ' — ' + st.note : ''));
        });
      }
      switch (st.op) {
        case 'advance': clock.t += st.ms; return;
        case 'offline': d.view.online = false; return;
        case 'online': d.view.online = true; return;
        case 'truncateNextWrite': d.view.truncateNext = true; return;
        case 'start':
          s = d.sessions[key] = new core.progress.ProgressSession({ store: d.store, now: d.now, sessionId: st.session }, st.profile, st.item, st.durationMs || 1440000);
          return s.start().then(function (r) { check({ resumeMs: r.resumeMs }); rec(r.resumeMs); });
        case 'refresh': return s.refresh().then(function (r) { check({ changed: r.changed, resumeMs: r.changed ? r.resumeMs : null }); });
        case 'tick': case 'pause': case 'stop': case 'seeked': case 'background': case 'startOver': case 'complete':
          var p = s[st.op](st.pos * 1000);
          return p.then(function (w) { check({ written: w, waitingToSync: s.state().waitingToSync, superseded: !!s.state().superseded }); },
            function () { check({ written: 'error', waitingToSync: s.state().waitingToSync }); });
        case 'flush':
          return s.flush().then(function (w) { check({ written: w, waitingToSync: s.state().waitingToSync, superseded: !!s.state().superseded }); },
            function () { check({ written: 'error', waitingToSync: s.state().waitingToSync }); });
        case 'restart':   // abrupt exit: keep only the persisted queue
          var q = s ? s.pending.slice() : [], obs = s ? s.observed : '';
          d.sessions[key] = null;
          var ns = new core.progress.ProgressSession({ store: d.store, now: d.now, sessionId: s.sessionId }, st.profile, st.item, s.durationMs);
          ns.restoreQueue(q, obs); d.sessions[key] = ns; return;
        case 'read':
          return d.store.get(core.progress.collectionFor(st.profile), st.item).then(function (r) {
            check({ positionSec: r ? r.positionMs / 1000 : null, watched: r ? r.watched : null, device: r ? r.device : null });
          });
        case 'compact': return d.store.compact(core.progress.collectionFor(st.profile)).then(function () {});
        default: throw new Error('unknown op ' + st.op);
      }
    });
  });
  return chain.then(function () { return log; });
}
module.exports = run;
