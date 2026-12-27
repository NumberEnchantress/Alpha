/* Pill ID (2026-12-27): which product is a loose tablet or capsule? Type what is printed on it,
   and pick a colour and shape if that helps; the products on this list that match are shown with
   where they sit. Choosing one opens it. From the makers' labels (data/pills.js), so the stock
   bottle's label is the last word. Opened by the header's Pill button or Alt+I. */
(function (Alpha) {
  'use strict';
  var esc = Alpha.ui.esc, P = Alpha.pills, MAX = 40, ctx = null, found = [];

  function table() { return window.ALPHA_PILLS; }
  function products() { var ds = ctx && ctx.ds(); return (ds && ds.products) || []; }
  function title(s) { return s.charAt(0) + s.slice(1).toLowerCase(); }

  function build(el) {
    var ch = P.choices(products(), table());
    function opts(list) { return '<option value="">any</option>' + list.map(function (v) { return '<option value="' + esc(v) + '">' + esc(title(v)) + '</option>'; }).join(''); }
    el.innerHTML =
      // a close button that stays in sight while a long list scrolls (a phone has no Esc)
      '<form method="dialog" class="pid-x-form"><button class="btn pid-x" aria-label="Close Pill ID">×</button></form>' +
      '<h2 id="pillid-title">Identify a pill</h2>' +
      '<div class="pid-fields">' +
        '<label class="pid-imprint">Printed on it <input id="pid-imprint" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. ML 35"></label>' +
        '<label>Colour <select id="pid-color">' + opts(ch.colors) + '</select></label>' +
        '<label>Shape <select id="pid-shape">' + opts(ch.shapes) + '</select></label>' +
      '</div>' +
      '<p id="pid-status" class="pid-status" role="status" aria-live="polite"></p>' +
      '<ol id="pid-results" class="pid-results"></ol>' +
      '<p class="pid-note">From the makers\' labels: 0 and O, 1 and I, 5 and S count as alike. Check the stock bottle\'s label before using a match.</p>' +
      '<form method="dialog" class="dialog-actions"><button class="btn">Close</button></form>';
    el.querySelector('#pid-imprint').addEventListener('input', update);
    el.querySelector('#pid-color').addEventListener('change', update);
    el.querySelector('#pid-shape').addEventListener('change', update);
    el.querySelector('#pid-imprint').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (found.length) choose(0); }
      else if (e.key === 'ArrowDown') { var b = el.querySelector('.pid-row'); if (b) { e.preventDefault(); b.focus(); } }
    });
    el.querySelector('#pid-results').addEventListener('click', function (e) {
      var b = e.target.closest('.pid-row'); if (b) choose(+b.dataset.i);
    });
    el.querySelector('#pid-results').addEventListener('keydown', function (e) {
      var b = e.target.closest('.pid-row'); if (!b) return;
      var rows = [].slice.call(el.querySelectorAll('.pid-row')), i = rows.indexOf(b);
      if (e.key === 'ArrowDown' && rows[i + 1]) { e.preventDefault(); rows[i + 1].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (rows[i - 1] || el.querySelector('#pid-imprint')).focus(); }
    });
  }

  function where(p) {
    var ds = ctx.ds();
    try { return Alpha.info.whereText(Alpha.locate.locate(p, ds.layout)).text; } catch (e) { return ''; }
  }

  function update() {
    var el = document.getElementById('pillid');
    var q = { imprint: el.querySelector('#pid-imprint').value, color: el.querySelector('#pid-color').value, shape: el.querySelector('#pid-shape').value };
    var any = P.tokens(q.imprint).length || q.color || q.shape;
    found = any ? P.find(products(), table(), q) : [];
    var shown = found.slice(0, MAX), st = el.querySelector('#pid-status');
    if (!table() || !Object.keys(table().map || {}).length) st.textContent = 'No pill looks are loaded.';
    else if (!any) st.textContent = 'Type what is printed on the pill (both sides, any order), or choose a colour and shape.';
    else if (!found.length) st.textContent = 'No product on this list matches. Try one side only, or fewer choices.';
    else {
      var exact = found.filter(function (r) { return r.score >= 3; }).length;
      st.textContent = (found.length === 1 ? '1 product matches' : found.length + ' products match') +
        (found.length > MAX ? ' (showing ' + MAX + ')' : '') +
        (P.tokens(q.imprint).length && !exact ? ': none by the whole imprint, so check closely' : '') +
        '. Enter opens the first.';
    }
    el.querySelector('#pid-results').innerHTML = shown.map(function (r, i) {
      var p = r.product, d = P.describe(r.look, p.form);
      var near = r.score % 1 ? ' <span class="pid-near">look-alike characters</span>' : '';
      return '<li><button type="button" class="pid-row" data-i="' + i + '">' +
        '<span class="pid-name">' + esc(p.drug) + ' ' + esc(p.strength || '') + ' <span class="pid-form">' + esc(p.form || '') + '</span></span>' +
        '<span class="pid-look">' + (d.mark ? '<b class="pid-mark">' + esc(d.mark) + '</b> · ' : '') + esc(d.text) + near + '</span>' +
        '<span class="pid-where">' + esc(where(p)) + (p.manufacturer ? ' · ' + esc(p.manufacturer) : '') + '</span>' +
      '</button></li>';
    }).join('');
  }

  function choose(i) {
    var r = found[i]; if (!r) return;
    document.getElementById('pillid').close();
    ctx.open(r.product.ndc);
  }

  function open(imprint) {
    var el = document.getElementById('pillid');
    if (!el || !ctx) return;
    build(el);
    if (imprint) el.querySelector('#pid-imprint').value = imprint;
    update();
    if (!el.open) el.showModal();
    var inp = el.querySelector('#pid-imprint'); inp.focus(); inp.select();
  }

  // What a search that found no drug may be instead: an imprint read off a pill. The best
  // product whose label imprint is the whole of it, or null.
  function byImprint(text) {
    if (!/\d/.test(text) || !/[a-z]/i.test(text) || String(text).length > 14) return null;
    var r = P.find(products(), table(), { imprint: text });
    return r.length && r[0].score >= 3 ? { product: r[0].product, count: r.filter(function (x) { return x.score >= 3; }).length } : null;
  }

  function init(c) {
    ctx = c;
    var b = document.getElementById('pill-btn');
    if (b) b.addEventListener('click', function () { open(); });
    document.addEventListener('keydown', function (e) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyI' && !document.querySelector('dialog[open]')) { e.preventDefault(); open(ctx.query ? ctx.query() : ''); }
    });
  }

  Alpha.pillid = { init: init, open: open, byImprint: byImprint };
}(window.Alpha));
