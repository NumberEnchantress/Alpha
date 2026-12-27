/* What a tablet or capsule looks like, and which products a loose one may be (2026-12-27).
   The looks come from data/pills.js (the makers' labels, made by tools/gen-pills.js), keyed by the
   NDC's labeler and product parts ("00093-0058"). A look: { i: imprint, sides or lines split by ";",
   c: colours, s: shape, z: size in mm, sc: pieces a score line breaks it into }. Any of them may be missing.
     looksOf(p, table)        -> [look, ...] ([] when the label has none)
     describe(look, form)     -> { text: "white round tablet, 8 mm, scored", mark: "M 365" }
     find(products, table, q) -> [{ product, look, score }], best first; q = { imprint, color, shape }
   Read off a pill, 0 and O, 1 and I, 5 and S, 8 and B look alike: such a match counts, ranked
   after one spelled the same. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.Alpha = root.Alpha || {}; root.Alpha.pills = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function code(ndc) { var d = String(ndc || '').replace(/\D/g, ''); return d.length === 11 ? d.slice(0, 5) + '-' + d.slice(5, 9) : null; }

  function looksOf(p, table) {
    var k = p && table && table.map ? code(p.ndc) : null;
    return (k && table.map[k]) || [];
  }

  function tokens(s) { return String(s || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean); }
  var LIKE = { O: '0', D: '0', Q: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };
  function fold(t) { return t.replace(/[ODQILSBZG]/g, function (c) { return LIKE[c]; }); }

  function mark(l) { return l && l.i ? tokens(l.i).join(' ') : ''; }

  var NOUN_SHAPES = { CAPSULE: 1 };
  function describe(l, form) {
    var words = [];
    if (l.c && l.c.length) words.push(l.c.map(function (c) { return c.toLowerCase(); }).join(' and '));
    var capsule = /capsule/i.test(form || '') || l.s === 'CAPSULE';
    if (l.s && !NOUN_SHAPES[l.s]) words.push(l.s.toLowerCase());
    words.push(capsule ? 'capsule' : /tablet|pill/i.test(form || '') || !form ? 'tablet' : String(form).split(',')[0].toLowerCase());
    var bits = [words.join(' ')];
    if (l.z) bits.push(l.z + ' mm');
    if (l.sc === 2) bits.push('scored'); else if (l.sc > 2) bits.push('scored in ' + l.sc);
    return { text: bits.join(', '), mark: mark(l) };
  }

  // How well typed imprint words match a label's: 4 the whole imprint, 3 every typed word,
  // 2 the last typed word only begun, 1 found inside; less 0.5 when only by look-alike characters.
  function imprintScore(q, l) {
    var ct = tokens(l.i);
    if (!q.length || !ct.length) return 0;
    function by(f) {
      var c = ct.map(f), t = q.map(f), cj = c.join(''), tj = t.join('');
      if (tj === cj) return 4;
      var all = t.every(function (w) { return c.indexOf(w) >= 0; });
      if (all) return t.length >= c.length ? 4 : 3;
      var head = t.slice(0, -1), last = t[t.length - 1];
      if (head.every(function (w) { return c.indexOf(w) >= 0; }) && c.some(function (w) { return w.indexOf(last) === 0; })) return 2;
      if (tj.length >= 2 && cj.indexOf(tj) >= 0) return 1;
      return 0;
    }
    var exact = by(function (x) { return x; });
    if (exact) return exact;
    var near = by(fold);
    return near ? near - 0.5 : 0;
  }

  function find(products, table, q) {
    var words = tokens(q && q.imprint), color = q && q.color ? String(q.color).toUpperCase() : '', shape = q && q.shape ? String(q.shape).toUpperCase() : '';
    if (!words.length && !color && !shape) return [];
    var out = [];
    (products || []).forEach(function (p) {
      var best = null;
      looksOf(p, table).forEach(function (l) {
        if (color && !(l.c && l.c.indexOf(color) >= 0)) return;
        if (shape && l.s !== shape) return;
        var s = words.length ? imprintScore(words, l) : 1;
        if (s > 0 && (!best || s > best.score)) best = { product: p, look: l, score: s };
      });
      if (best) out.push(best);
    });
    return out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var x = (a.product.drug || '').toLowerCase(), y = (b.product.drug || '').toLowerCase();
      return x < y ? -1 : x > y ? 1 : (a.product.rank || 1e9) - (b.product.rank || 1e9);
    });
  }

  // The colours and shapes the looks of these products use, commonest first (for the choosers).
  function choices(products, table) {
    var c = {}, s = {};
    (products || []).forEach(function (p) {
      looksOf(p, table).forEach(function (l) { (l.c || []).forEach(function (x) { c[x] = (c[x] || 0) + 1; }); if (l.s) s[l.s] = (s[l.s] || 0) + 1; });
    });
    function order(o) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a] || (a < b ? -1 : 1); }); }
    return { colors: order(c), shapes: order(s) };
  }

  return { code: code, looksOf: looksOf, describe: describe, find: find, choices: choices, tokens: tokens, fold: fold, imprintScore: imprintScore };
}));
