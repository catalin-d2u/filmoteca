/* Cozy touches (TV, 2026-12-21, mockups 5a and 7 picked by the user): the greeting by the hour above "Cine se uită?" and
 * the changing messages of the pause screen, some with the profile's name ("{name}"). Only the choosing is here (pure
 * functions, tested in core/test/cozy.test.js); the texts are in webos/app/js/i18n.js (pauseMsgs, one list per language),
 * each with a tag that says when it may appear:
 *   any                 always
 *   morning | noon      05:00–11:59 | 11:00–14:59
 *   eve | night         18:00–22:59 | 23:00–04:59
 * Only generic messages, none about winter, the cold or a holiday (the user, 2026-12-21: nothing to take out
 * when winter is over). A message never comes twice in a row; one with {name} is left out when the profile has no name. */
(function (g) {
  'use strict';

  /** Which greeting fits this hour: morning 05–11, day 12–17, evening 18–22, night 23–04. */
  function greeting(d) {
    var h = d.getHours();
    return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'day' : h >= 18 && h < 23 ? 'evening' : 'night';
  }
  function hhmm(d) { var h = d.getHours(), m = d.getMinutes(); return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m; }

  /** Whether a message with this tag may appear at this moment (local time). */
  function fits(tag, d) {
    var h = d.getHours();
    switch (tag) {
      case 'any': return true;
      case 'morning': return h >= 5 && h < 12;
      case 'noon': return h >= 11 && h < 15;
      case 'eve': return h >= 18 && h < 23;
      case 'night': return h >= 23 || h < 5;
      default: return false;
    }
  }

  /** Picks a pause message: list = [[text, tag], ...]; last = the text shown last time (not repeated); rnd = 0..1.
   *  Returns {text, raw} (raw = the text before the name is put in, to pass back as last) or null for an empty list. */
  function pausePick(list, d, name, last, rnd) {
    var nm = typeof name === 'string' ? name.trim() : '', pool = [];
    (list || []).forEach(function (m) {
      if (!m || typeof m[0] !== 'string' || !fits(m[1], d)) return;
      if (!nm && m[0].indexOf('{name}') >= 0) return;
      if (m[0] === last) return;
      pool.push(m[0]);
    });
    if (!pool.length) return null;
    var r = typeof rnd === 'number' && rnd >= 0 && rnd < 1 ? rnd : Math.random();
    var raw = pool[Math.floor(r * pool.length)];
    return { raw: raw, text: raw.split('{name}').join(nm) };
  }

  var api = { greeting: greeting, hhmm: hhmm, fits: fits, pausePick: pausePick };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else { g.HH = g.HH || {}; g.HH.cozy = api; }
})(this);
