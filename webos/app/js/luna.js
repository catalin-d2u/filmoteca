/* Luna bus calls. On the TV we use PalmServiceBridge (what webOSTV.js wraps). In a desktop
 * browser the dev server (tools/dev-server.js) exposes the same service methods at /luna/<method>. */
(function () {
  'use strict';
  var SERVICE = 'luna://com.household.player.service/';
  var keep = {};   // hold bridges until they answer (prevents GC)
  var seq = 0;
  function bridgeCall(uri, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var id = ++seq, b = new window.PalmServiceBridge(), timer = null;
      keep[id] = b;
      // a call that never answers lets its bridge go (they used to pile up in memory for the app's whole life)
      if (timeoutMs) timer = setTimeout(function () { if (!keep[id]) return; delete keep[id]; try { b.cancel(); } catch (e) { /* older engines */ } reject(new Error('timeout ' + uri)); }, timeoutMs);
      b.onservicecallback = function (msg) {
        if (!keep[id]) return;   // answered after the time limit
        delete keep[id]; clearTimeout(timer);
        var r; try { r = JSON.parse(msg); } catch (e) { return reject(new Error('bad luna reply')); }
        if (r.returnValue === false) { var e2 = new Error(r.errorText || r.errorCode || 'luna error'); e2.code = r.errorCode; reject(e2); } else resolve(r);
      };
      b.call(uri, JSON.stringify(params || {}));
    });
  }
  function devCall(uri, params) {
    var m = /^luna:\/\/([^/]+)\/(.*)$/.exec(uri);
    var url = m[1] === 'com.household.player.service' ? '/luna/' + m[2] : '/luna-sys/' + encodeURIComponent(m[1]) + '/' + m[2];
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params || {}) })
      .then(function (r) { return r.json(); })
      .then(function (r) { if (r.returnValue === false) { var e = new Error(r.errorText || 'error'); e.code = r.errorCode; throw e; } return r; });
  }
  var onTv = typeof window.PalmServiceBridge === 'function';
  function call(uri, params, timeoutMs) {
    if (onTv) return bridgeCall(uri, params, timeoutMs);
    var p = devCall(uri, params);
    if (!timeoutMs) return p;
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout ' + uri)); }, timeoutMs); })]);
  }
  /** Keeps the service running while the app is open (see keepAlive in the service). The bridge is held for the app's
   *  lifetime; if the service restarts anyway, the subscription is made again. */
  var keeper = null;
  function holdService() {
    if (!onTv) return;
    try {
      keeper = new window.PalmServiceBridge();
      keeper.onservicecallback = function (msg) {
        var r = {}; try { r = JSON.parse(msg); } catch (e) { /* ignore */ }
        if (r.returnValue === false || r.subscribed === false) setTimeout(holdService, 5000);
      };
      keeper.call(SERVICE + 'keepAlive', JSON.stringify({ subscribe: true }));
    } catch (e) { /* the app still works, the first call after a pause is just slower */ }
  }
  window.Luna = {
    onTv: onTv,
    holdService: holdService,
    svc: function (method, params, timeoutMs) { return call(SERVICE + method, params, timeoutMs || 60000); },
    call: call,
    systemInfo: function () {
      return call('luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName', 'firmwareVersion', 'sdkVersion', 'UHD'] }, 5000)
        .catch(function () { return {}; })
        .then(function (r) {
          var ua = navigator.userAgent, m = /Chrome\/(\d+)/.exec(ua);
          return { modelName: r.modelName || null, firmwareVersion: r.firmwareVersion || null, sdkVersion: r.sdkVersion || null, uhd: r.UHD || null, chromium: m ? m[1] : null, userAgent: ua };
        });
    }
  };
})();
