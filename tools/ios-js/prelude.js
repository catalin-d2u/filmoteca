/* The iOS app runs the TV's own "Pentru tine", "Lista mea" and "Descoperă" code (core/src recs.js and discover.js, and
 * webos/app/js recs.js and discover.js) in JavaScriptCore, so both apps pick, rank, keep and share the suggestions the
 * same way. This prelude stands in for what those files expect from the TV: localStorage, setTimeout, the stick (Data),
 * the TV's JS service (Luna: TMDB, AniList and the key file), the artwork lookups (Meta) and the player (Player).
 * __native is set by ios/App/Sources/JSCore.swift before this runs; every call to it is answered later through
 * __done(id, error, json). Made into ios/App/Resources/filmoteca-web.js by tools/make-ios-js.js. */
var window = this, self = this;
var __cbs = {}, __n = 0, __timers = {}, __lib = { titles: {}, byItem: {} }, __meta = {}, __share = false, __device = '';
function __call(fn, args) {
  return new Promise(function (resolve, reject) { var id = ++__n; __cbs[id] = [resolve, reject]; __native[fn].apply(null, args.concat([id])); });
}
function __done(id, err, json) {
  var c = __cbs[id]; delete __cbs[id]; if (!c) return;
  if (err) { var o = JSON.parse(err), e = new Error(o.message || 'error'); if (o.code) e.code = o.code; c[1](e); }
  else c[0](json === null || json === undefined ? null : JSON.parse(json));
}
function setTimeout(fn, ms) { var id = ++__n; __timers[id] = fn; __native.setTimeout(Math.max(0, +ms || 0), id); return id; }
function clearTimeout(id) { delete __timers[id]; }
function __fire(id) { var f = __timers[id]; delete __timers[id]; if (f) f(); }
var localStorage = {
  getItem: function (k) { var v = __native.lsGet(String(k)); return v === undefined ? null : v; },
  setItem: function (k, v) { __native.lsSet(String(k), String(v)); },
  removeItem: function (k) { __native.lsSet(String(k), null); }
};
var document = { documentElement: {} };
var Diag = { log: function (level, msg) { __native.log(String(level), String(msg)); } };
var Player = { isOpen: function () { return !!__native.playerOpen(); } };
var Meta = { get: function (k) { return __meta[k] || null; } };
var Data = {
  settings: {
    get share() { return __share ? { host: 'ios' } : null; },
    get deviceId() { return __device; },   // the iPhone's own id on the stick ("Statisticile tale": its month records)
    get statsSince() { var v = +localStorage.getItem('hh.statsSince'); return v > 0 ? v : 0; },
    set statsSince(v) { localStorage.setItem('hh.statsSince', String(v)); }
  },
  saveSettings: function () {},
  lsGet: function (k, d) { var v = localStorage.getItem(k); if (v === null) return d; try { return JSON.parse(v); } catch (e) { return d; } },
  lsSet: function (k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  lib: function () { return __lib; },
  store: {
    getAll: function (c) { return __call('storeGetAll', [c]).then(function (o) { return o || {}; }); },
    get: function (c, k) { return __call('storeGet', [c, k]); },
    put: function (c, k, body) { return __call('storePut', [c, k, JSON.stringify(body)]); }
  }
};
/** The library and the artwork lookups as the TV has them (Swift sends them when they change). */
function __setLib(titles) {
  var byItem = {};
  Object.keys(titles).forEach(function (k) { (titles[k].entries || []).forEach(function (e) { byItem[e.itemId] = e; }); });
  __lib = { titles: titles, byItem: byItem };
}
function __setMeta(m) { __meta = m || {}; }
function __setLang(l) { window.LANG = l === 'en' ? 'en' : 'ro'; window.T = window.LANG === 'en' ? EN : RO; }
function __setShare(on) { __share = !!on; }
function __setDevice(id) { if (/^[a-z0-9]{1,16}$/.test(id || '')) __device = id; }

// ---------- the TV's JS service, the parts these pages use (webos/service/index.js tmdb, anilist, cinema, imdbRatings, shareRead) ----------
var UA = 'Filmoteca/0.3 (personal home media player)';
function __http(method, url, headers, body, maxBytes) { return __call('http', [method, url, JSON.stringify(headers || {}), body || null, maxBytes || 4194304]); }
function __tmdb(p) {
  var path = String(p.path || ''), key = String(p.key || '').replace(/\s+/g, ''), core = window.HH;
  if (!core.recs.tmdbPathOk(path)) return Promise.reject(new Error('TMDB path not allowed'));
  if (!/^[A-Za-z0-9._-]{20,600}$/.test(key)) { var bad = new Error('no usable TMDB key'); bad.code = 'HH_TMDB_KEY'; return Promise.reject(bad); }
  var q = p.query || {}, parts = [], APPEND = '(credits|aggregate_credits|recommendations|watch/providers|translations|videos)';
  Object.keys(q).forEach(function (k) {
    if (!core.discover.QUERY_FIELDS.test(k) || k === 'include_adult' || q[k] === null || q[k] === undefined || q[k] === '') return;
    if (k === 'append_to_response' && !new RegExp('^' + APPEND + '(,' + APPEND + ')*$').test(String(q[k]))) return;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(q[k])));
  });
  if (/^\/(discover|search)\//.test(path)) parts.push('include_adult=false');
  var bearer = key.length > 40, headers = { 'User-Agent': UA, Accept: 'application/json' };
  if (!bearer) parts.push('api_key=' + encodeURIComponent(key)); else headers.Authorization = 'Bearer ' + key;
  var url = 'https://api.themoviedb.org/3' + path + (parts.length ? '?' + parts.join('&') : '');
  return __http('GET', url, headers, null, 4194304).then(function (r) {
    if (r.status === 401) { var e = new Error('TMDB did not accept the key'); e.code = 'HH_TMDB_KEY'; throw e; }
    if (r.status === 404) return { data: null };
    if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from TMDB');
    try { return { data: JSON.parse(r.body) }; } catch (e2) { throw new Error('TMDB answered something that is not JSON'); }
  });
}
function __anilist(p) {
  var id = +p.id, R = window.HH.recs; if (!(id > 0) || id % 1 !== 0) return Promise.reject(new Error('id required'));
  var query = p.query === 'details' ? R.ANILIST_DETAILS : p.query === 'trailer' ? R.ANILIST_TRAILER : R.ANILIST_RECS;
  return __http('POST', 'https://graphql.anilist.co', { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' },
    JSON.stringify({ query: query, variables: { id: id } }), 8388608).then(function (r) {
    if (r.status === 404) return { media: null };
    if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status + ' from graphql.anilist.co');
    var o; try { o = JSON.parse(r.body); } catch (e) { throw new Error('not JSON from graphql.anilist.co'); }
    return { media: (o && o.data && o.data.Media) || null };
  });
}
function __cinema(p) {
  var C = window.HH.cinema, url = C.url(String(p.what || ''), p.date); if (!url) return Promise.reject(new Error('unknown programme'));
  return __http('GET', url, { 'User-Agent': UA, Accept: 'application/json' }, null, 4194304).then(function (r) {
    if (r.status !== 200) throw new Error('HTTP ' + r.status + ' from the cinema programme');
    var data; try { data = JSON.parse(r.body); } catch (e) { throw new Error('the cinema programme is not JSON'); }
    return C.parse(String(p.what), data);
  });
}
var Luna = {
  svc: function (name, p) {
    if (name === 'tmdb') return __tmdb(p || {});
    if (name === 'anilist') return __anilist(p || {});
    if (name === 'cinema') return __cinema(p || {});
    if (name === 'imdbRatings') return __call('imdbRatings', [JSON.stringify((p && p.ids) || [])]).then(function (v) { return { values: v || {} }; });
    if (name === 'shareRead') return __call('readKeyFile', []).then(function (text) { return { text: text }; });
    return Promise.reject(new Error('no service ' + name + ' on iOS'));
  }
};

/** Runs fn(...args) for Swift and answers through __native.result(id, error, json). */
function __run(id, fn, argsJson) {
  Promise.resolve().then(function () { return fn.apply(null, JSON.parse(argsJson)); }).then(function (v) {
    __native.result(id, null, JSON.stringify(v === undefined ? null : v));
  }).catch(function (e) {   // also an answer that could not be sent: Swift waits for exactly one
    __native.result(id, JSON.stringify({ message: String((e && e.message) || e), code: (e && e.code) || null }), null);
  });
}
