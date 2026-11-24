/* Profile avatars: simple drawn faces on the profile's colour, in the spirit of a streaming service's profile squares
 * but our own drawings. Each face is SVG on a 100 × 100 grid, transparent, drawn in dark ink with a few white or pink
 * parts, so it reads on every profile colour. The TV draws them inline; tools/make-avatars.js renders the same SVG to
 * the PNGs the iPhone app uses. Profiles made before 0.3.8 have animal ids (fox, owl, …): `resolve` maps them. */
(function (g) {
  'use strict';
  var K = '#15161c', W = '#ffffff', PINK = '#ff6f87';
  function line(d, w) { return '<path d="' + d + '" fill="none" stroke="' + K + '" stroke-width="' + (w || 6.5) + '" stroke-linecap="round" stroke-linejoin="round"/>'; }
  function eyes(ry) { return '<ellipse cx="35" cy="41" rx="6.2" ry="' + (ry || 8.6) + '" fill="' + K + '"/><ellipse cx="65" cy="41" rx="6.2" ry="' + (ry || 8.6) + '" fill="' + K + '"/>'; }
  function cheeks() { return '<circle cx="22" cy="60" r="7" fill="' + W + '" opacity=".28"/><circle cx="78" cy="60" r="7" fill="' + W + '" opacity=".28"/>'; }
  function star(cx, cy, R, r) {
    var p = [];
    for (var i = 0; i < 10; i++) { var a = Math.PI / 5 * i - Math.PI / 2, d = i % 2 ? r : R; p.push((cx + d * Math.cos(a)).toFixed(1) + ' ' + (cy + d * Math.sin(a)).toFixed(1)); }
    return '<path d="M' + p.join(' L') + ' Z" fill="' + W + '" stroke="' + K + '" stroke-width="3.5" stroke-linejoin="round"/>';
  }
  var FACES = {
    smile: eyes() + line('M27 58 Q50 84 73 58', 7),
    grin: line('M25 44 Q34 32 43 44') + line('M57 44 Q66 32 75 44') +
      '<path d="M26 55 H74 Q73 85 50 85 Q27 85 26 55 Z" fill="' + K + '"/><path d="M31 55 H69 V60.5 Q50 64 31 60.5 Z" fill="' + W + '"/>' +
      '<path d="M37 77 Q50 67 63 77 Q58 83 50 83 Q42 83 37 77 Z" fill="' + PINK + '"/>',
    wink: '<ellipse cx="35" cy="41" rx="6.2" ry="8.6" fill="' + K + '"/>' + line('M56 43 Q65 34 74 43') + line('M32 62 Q52 78 71 57', 7),
    glasses: '<circle cx="32" cy="43" r="13.5" fill="' + W + '" fill-opacity=".38" stroke="' + K + '" stroke-width="5"/>' +
      '<circle cx="68" cy="43" r="13.5" fill="' + W + '" fill-opacity=".38" stroke="' + K + '" stroke-width="5"/>' +
      line('M45 41 Q50 36 55 41', 5) + line('M18.5 40 L10 36', 5) + line('M81.5 40 L90 36', 5) +
      '<circle cx="33" cy="44" r="4.8" fill="' + K + '"/><circle cx="69" cy="44" r="4.8" fill="' + K + '"/>' + line('M38 68 Q50 77 62 68', 6),
    wow: line('M23 25 Q32 18 41 24', 5) + line('M59 24 Q68 18 77 25', 5) +
      '<circle cx="33" cy="42" r="10.5" fill="' + W + '" stroke="' + K + '" stroke-width="4.5"/><circle cx="67" cy="42" r="10.5" fill="' + W + '" stroke="' + K + '" stroke-width="4.5"/>' +
      '<circle cx="34" cy="43" r="4.8" fill="' + K + '"/><circle cx="66" cy="43" r="4.8" fill="' + K + '"/><ellipse cx="50" cy="71" rx="7.5" ry="9.5" fill="' + K + '"/>',
    cool: '<path d="M13 35 H87 V40.5 H83 Q81 59 64 59 Q51.5 59 51 45 H49 Q48.5 59 36 59 Q19 59 17 40.5 H13 Z" fill="' + K + '"/>' +
      '<path d="M25 46 L31 41 M59 46 L65 41" stroke="' + W + '" stroke-width="3" stroke-linecap="round" opacity=".75"/>' + line('M37 72 Q53 78 67 67', 6.5),
    sleepy: line('M24 44 Q33 52 42 44') + line('M58 44 Q67 52 76 44') + '<ellipse cx="50" cy="69" rx="5.5" ry="6.5" fill="' + K + '"/>' +
      line('M68 12 H80 L68 24 H80', 3.6) + line('M84 28 H91 L84 35 H91', 2.8) + cheeks(),
    tongue: eyes() + line('M27 58 Q50 76 73 58', 6.5) +
      '<path d="M50 65 Q50 86 60 86 Q70 86 69 62" fill="' + PINK + '" stroke="' + K + '" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<path d="M59.5 70 V79" stroke="' + K + '" stroke-opacity=".35" stroke-width="2.4" stroke-linecap="round"/>',
    cat: '<path d="M12 36 L17 7 L40 22 Z M88 36 L83 7 L60 22 Z" fill="' + K + '" fill-opacity=".24"/>' +
      '<ellipse cx="34" cy="46" rx="7" ry="9.5" fill="' + K + '"/><ellipse cx="66" cy="46" rx="7" ry="9.5" fill="' + K + '"/>' +
      '<circle cx="36.5" cy="42.5" r="2.4" fill="' + W + '"/><circle cx="68.5" cy="42.5" r="2.4" fill="' + W + '"/>' +
      '<path d="M45 59 H55 L50 65 Z" fill="' + K + '" stroke="' + K + '" stroke-width="2" stroke-linejoin="round"/>' +
      line('M50 65 Q50 72 42.5 71 M50 65 Q50 72 57.5 71', 3.6) + line('M9 57 L29 61 M9 68 L29 66 M91 57 L71 61 M91 68 L71 66', 2.6),
    bear: '<circle cx="19" cy="19" r="13" fill="' + K + '" fill-opacity=".24"/><circle cx="81" cy="19" r="13" fill="' + K + '" fill-opacity=".24"/>' +
      '<circle cx="34" cy="43" r="5.8" fill="' + K + '"/><circle cx="66" cy="43" r="5.8" fill="' + K + '"/>' +
      '<ellipse cx="50" cy="66" rx="18" ry="14" fill="' + W + '" fill-opacity=".72"/><ellipse cx="50" cy="60.5" rx="6.5" ry="4.8" fill="' + K + '"/>' +
      line('M50 64 V69.5 M43 70.5 Q50 76.5 57 70.5', 3.6),
    robot: line('M50 9 V21', 4.5) + '<circle cx="50" cy="8" r="5.5" fill="' + K + '"/>' +
      '<rect x="20" y="31" width="25" height="21" rx="5" fill="' + W + '" stroke="' + K + '" stroke-width="4.5"/><rect x="55" y="31" width="25" height="21" rx="5" fill="' + W + '" stroke="' + K + '" stroke-width="4.5"/>' +
      '<circle cx="32.5" cy="41.5" r="4.5" fill="' + K + '"/><circle cx="67.5" cy="41.5" r="4.5" fill="' + K + '"/>' +
      '<rect x="30" y="62" width="40" height="16" rx="4" fill="' + K + '"/><path d="M40 62 V78 M50 62 V78 M60 62 V78" stroke="' + W + '" stroke-opacity=".6" stroke-width="2.6"/>' +
      '<circle cx="10" cy="46" r="4" fill="' + K + '"/><circle cx="90" cy="46" r="4" fill="' + K + '"/>',
    stars: star(34, 41, 12.5, 5.4) + star(66, 41, 12.5, 5.4) +
      '<path d="M29 58 H71 Q70 82 50 82 Q30 82 29 58 Z" fill="' + K + '"/><path d="M33.5 58 H66.5 V62.5 Q50 65.5 33.5 62.5 Z" fill="' + W + '"/>' + cheeks()
  };
  var IDS = ['smile', 'grin', 'wink', 'glasses', 'wow', 'cool', 'sleepy', 'tongue', 'cat', 'bear', 'robot', 'stars'];
  var NAMES = { smile: 'Zâmbet', grin: 'Râs', wink: 'Cu ochiul', glasses: 'Ochelari', wow: 'Uimit', cool: 'Ochelari de soare', sleepy: 'Somnoros',
    tongue: 'Cu limba', cat: 'Pisică', bear: 'Ursuleț', robot: 'Robot', stars: 'Steluțe' };
  var LEGACY = { fox: 'smile', owl: 'glasses', cat: 'cat', panda: 'bear', robot: 'robot', rocket: 'cool', star: 'stars', wave: 'grin', leaf: 'wink', moon: 'sleepy' };
  function resolve(id) { return FACES.hasOwnProperty(id) && IDS.indexOf(id) >= 0 ? id : (LEGACY.hasOwnProperty(id) ? LEGACY[id] : IDS[0]); }
  /* The face as an <svg> element (markup); `cls` is its class. */
  function svg(id, cls) { return '<svg viewBox="0 0 100 100"' + (cls ? ' class="' + cls + '"' : '') + ' aria-hidden="true">' + FACES[resolve(id)] + '</svg>'; }
  var api = { IDS: IDS, NAMES: NAMES, LEGACY: LEGACY, resolve: resolve, svg: svg, inner: function (id) { return FACES[resolve(id)]; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.avatars = api; }
})(this);
