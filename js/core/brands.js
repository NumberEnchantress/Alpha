/* Brand names for generics (2026-12-26). A prescription often names the brand ("Zoloft 50 mg")
   while the shelf holds the generic: with the table in data/brands.js (made by tools/gen-brands.js
   from the FDA NDC Directory), searching "zoloft 50" finds sertraline 50 mg.
   A brand is matched to a product by the generic's name and by the form's kind and release, so
   Toprol-XL goes with extended-release metoprolol succinate only, and a gel's brand stays off the
   tablets. The name is tried as written, then without the salt ("atorvastatin" finds the brands of
   "atorvastatin calcium"). No DOM; also loads in Node.

   key(generic, form) -> 'name|kind|release'   (the table's keys)
   namesFor(p, table) -> ['Zoloft', ...]        (the brands of product p; none if p is itself a brand) */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.Alpha = root.Alpha || {}).brands = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function norm(s) { return String(s || '').toLowerCase().replace(/\bhcl\b/g, 'hydrochloride').replace(/[^a-z0-9]+/g, ' ').trim(); }

  // The salt and water words dropped for the second try. (Both sides drop the same words.)
  var SALT = /\b(hydrochloride|dihydrochloride|hydrobromide|sodium|potassium|calcium|magnesium|besylate|besilate|maleate|mesylate|dimesylate|tartrate|bitartrate|succinate|citrate|sulfate|phosphate|acetate|fumarate|bromide|chloride|hyclate|monohydrate|dihydrate|trihydrate|hemihydrate|anhydrous|oxalate|tosylate|lactate|gluconate|valerate|propionate|dipropionate|hydrate|monosodium|disodium|trisodium|free base|base)\b/g;
  function bare(s) { return norm(s).replace(SALT, ' ').replace(/\b(and|with)\b/g, ' ').split(/\s+/).filter(Boolean).sort().join(' '); }

  // The kind of form: tablets and capsules are one kind (a brand often comes as both), drops are
  // not an oral liquid, and so on. Forms as the FDA writes them, in any case.
  function kind(form) {
    var f = String(form || '').toLowerCase();
    if (!f) return '';
    if (/drops|ophthalmic|otic/.test(f)) return 'drops';
    if (/^injection|injectable|syringe|cartridge|vial/.test(f)) return 'injection';
    if (/^(tablet|capsule|pill|lozenge|troche|caplet)|\b(tablet|capsule)s?\b/.test(f)) return 'oral';
    if (/^(cream|ointment|gel|lotion|foam|aerosol, foam|shampoo|paste|emulsion|cloth|swab|oil)/.test(f)) return 'skin';
    if (/^(patch|system)/.test(f)) return 'patch';
    if (/^spray|nasal/.test(f)) return 'nasal'; // (not an inhaler: Flovent is not a nasal spray)
    if (/inhal|metered|^aerosol/.test(f)) return 'inhaled';
    if (/^(solution|suspension|syrup|liquid|elixir|powder, for|for suspension|granule|concentrate|solution, concentrate)/.test(f)) return 'liquid';
    return f.split(/[ ,/]/)[0];
  }
  function release(form) {
    var f = String(form || '').toLowerCase();
    return /extended|\b(er|xr|xl|sr|cr|la)\b|24 ?h/.test(f) ? 'er' : /delayed|enteric|\bdr\b|\bec\b/.test(f) ? 'dr' : '';
  }
  function key(generic, form) { return norm(generic) + '|' + kind(form) + '|' + release(form); }
  function bareKey(generic, form) { return '~' + bare(generic) + '|' + kind(form) + '|' + release(form); }

  function namesFor(p, table) {
    var map = table && table.map;
    if (!p || !map || p.brand) return [];
    var a = map[key(p.drug, p.form)] || map[bareKey(p.drug, p.form)];
    if (!a) return [];
    // (not a name the product already goes by)
    var own = (p.aka || []).map(norm);
    // Brands that differ by a release mark (Wellbutrin SR and Wellbutrin XL) share one form here
    // ("tablet, extended release"), so the list cannot say which one a product is: such a brand
    // is named only for a product whose own name carries its mark (2026-12-27).
    var marks = {}, markOf = function (b) { var m = REL_MARK.exec(b); return m ? m[1].toUpperCase() : ''; };
    a.forEach(function (b) { var m = markOf(b); if (m) marks[m] = 1; });
    var mixed = Object.keys(marks).length > 1, mine = String(p.drug || '').toUpperCase();
    return a.filter(function (b) {
      if (own.indexOf(norm(b)) >= 0) return false;
      var m = mixed && markOf(b);
      return !m || new RegExp('\\b' + m + '\\b').test(mine);
    });
  }
  var REL_MARK = /\b(SR|XL|XR|ER|LA|CR|CD|XT|DR|ODT|EC|24|12)\b/i;

  // The generic a brand named in a search is, for a search that found no product by it:
  // genericOf('eliquis 5', table) -> { brand: 'Eliquis', generic: 'apixaban' }, or null.
  // The words must name the brand whole (its first word at least, 4 letters or more).
  var rev = null, revOf = null;
  function genericOf(text, table) {
    var map = table && table.map;
    if (!map) return null;
    if (revOf !== map) {
      rev = Object.create(null); revOf = map;
      Object.keys(map).forEach(function (k) {
        if (k.charAt(0) === '~') return;
        var g = k.split('|')[0];
        map[k].forEach(function (b) {
          // (a brand listed under two generic names: the shorter, "semaglutide" before "oral semaglutide")
          var put = function (k, brand) { if (!(k in rev) || rev[k].generic.length > g.length) rev[k] = { brand: brand, generic: g }; };
          var n = norm(b), w = n.split(' ')[0];
          put(n, b);
          if (w.length >= 4) put(w, b.split(' ')[0]);
        });
      });
    }
    var words = norm(text).split(' ').filter(function (w) { return w && !/^\d/.test(w); });
    for (var n = words.length; n > 0; n--) { var hit = rev[words.slice(0, n).join(' ')]; if (hit) return hit; }
    return null;
  }

  return { genericOf: genericOf, key: key, bareKey: bareKey, kind: kind, release: release, norm: norm, bare: bare, namesFor: namesFor };
});
