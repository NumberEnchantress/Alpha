/* Pick list (2026-12-26): several products to fetch or put away in one walk. Add the open product
   (the button on its card, or Shift+Enter), or set "When I open a product" to add it and scan or
   type one NDC after another. Set it to tick off, and each product scanned while picking is ticked
   off, or, if it is not on the list, the card says so (a wrong bottle shows at once). The list is in walking order (js/core/route.js): numbered like the stops on
   the map, where the route is drawn, and products at one section share a number, top shelf first.
   Tick each off as it is picked. Only NDCs are kept, in this browser (localStorage alpha.pick);
   no quantities and nothing about a patient. */
(function (Alpha) {
  'use strict';
  var esc = Alpha.ui.esc, KEY = 'alpha.pick';
  var ctx = null, items = [], done = {}, mode = 'show', MODES = { show: 1, add: 1, tick: 1 }, showRoute = true, current = null, undo = null, undoTimer = 0;
  var planned = null; // { key, rows, stops, plan }

  function load() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (v && Array.isArray(v.ndcs)) {
        items = v.ndcs.filter(function (n) { return typeof n === 'string' && /^\d{11}$/.test(n); });
        done = {}; (v.done || []).forEach(function (n) { if (items.indexOf(n) >= 0) done[n] = true; });
        mode = MODES[v.mode] ? v.mode : 'show'; showRoute = v.route !== false;
      }
    } catch (e) { /* no storage: the list lasts until the page closes */ }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, ndcs: items, done: Object.keys(done), mode: mode, route: showRoute })); } catch (e) { /* not kept */ }
  }

  function byNdc() {
    var ds = ctx.ds(), m = ds && ds.__pickByNdc;
    if (!m && ds) { m = {}; ds.products.forEach(function (p) { m[p.ndc] = p; }); ds.__pickByNdc = m; }
    return m || {};
  }

  // The rows in walking order, with the stop number each shares, and the route (cached until the list changes).
  function plan() {
    var ds = ctx.ds(), key = items.join(',') + '|' + (ds && ds.meta && ds.meta.id);
    if (planned && planned.key === key && planned.ds === ds) return planned;
    var m = byNdc(), stops = [], at = {}, rows = [], off = [];
    items.forEach(function (n) {
      var p = m[n], loc = p ? Alpha.locate.locate(p, ds.layout) : null;
      var row = { ndc: n, p: p, loc: loc, stop: -1 };
      if (loc && loc.unit) {
        var id = loc.location.code + '|' + loc.unit.id;
        if (!(id in at)) { at[id] = stops.length; stops.push({ unit: loc.unit, rows: [] }); }
        row.stop = at[id]; stops[at[id]].rows.push(row);
      } else off.push(row);
    });
    var r = stops.length && ds.layout ? Alpha.route.plan(ds.layout, stops) : { order: [], legs: [], start: null };
    var shelf = function (x) { return x.loc && x.loc.shelf != null ? Number(x.loc.shelf) : 999; };
    r.order.forEach(function (si, k) {
      stops[si].n = k + 1;
      stops[si].rows.sort(function (a, b) { return shelf(a) - shelf(b) || (Alpha.ui.name(a.p) < Alpha.ui.name(b.p) ? -1 : 1); })
        .forEach(function (row) { row.n = k + 1; rows.push(row); });
    });
    off.forEach(function (row) { rows.push(row); });
    planned = { key: key, ds: ds, rows: rows, stops: stops, plan: r };
    return planned;
  }

  function where(row) {
    if (!row.p) return 'not in this list of products';
    var L = row.loc;
    if (!L || !L.location) return L && L.code != null ? esc(L.code) + ' · not on the map' : 'location unknown';
    var s = esc(L.location.code) + (L.location.units.length > 1 && L.unit ? ' ' + esc(L.unit.label || L.unit.id) : '');
    if (L.shelfStatus === 'known') s += ' · shelf ' + esc(L.shelf);
    else if (L.shelfStatus === 'estimated') s += ' · shelf ≈' + esc(L.shelf);
    return s;
  }

  function render() {
    var el = document.getElementById('pick');
    if (!el || !ctx) return;
    var pl = plan(), left = items.filter(function (n) { return !done[n]; }).length;
    if (!items.length && !undo) { el.hidden = true; el.innerHTML = ''; drawRoute(); return; }
    el.hidden = false;
    var h = '<div class="pick-head"><h2 class="pick-title">Pick list <span class="pick-left">' +
      (items.length ? (left ? left + ' of ' + items.length + ' to go' : 'all ' + items.length + ' picked') : 'empty') + '</span></h2>' +
      '<div class="pick-tools">' +
      (pl.stops.length ? '<button type="button" class="btn small" id="pick-route" aria-pressed="' + showRoute + '">Route on map</button>' : '') +
      (items.length ? '<button type="button" class="btn small" id="pick-print">Print</button>' : '') +
      (items.length ? '<button type="button" class="btn small" id="pick-clear">Clear</button>' : '') +
      '</div></div>' +
      // (its own line, so the buttons share the title's and more of the list shows; 2026-12-27)
      '<label class="pick-auto">When I open a product: <select id="pick-mode">' +
        [['show', 'just show it'], ['add', 'add it to the list'], ['tick', 'tick it off the list']].map(function (o) {
          return '<option value="' + o[0] + '"' + (mode === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></label>';
    if (undo) h += '<p class="pick-undo">List cleared. <button type="button" class="btn small" id="pick-undo">Undo</button></p>';
    if (items.length) {
      h += '<ol class="pick-list">' + pl.rows.map(function (row) {
        var p = row.p, name = p ? Alpha.ui.name(p) + (p.strength ? ' ' + p.strength : '') + (p.form ? ' ' + p.form : '') : Alpha.ndc.format(row.ndc);
        var cls = (done[row.ndc] ? ' done' : '') + (current === row.ndc ? ' current' : '');
        return '<li class="pk' + cls + '" data-ndc="' + esc(row.ndc) + '">' +
          '<input type="checkbox" class="pk-done" aria-label="Picked: ' + esc(name) + '"' + (done[row.ndc] ? ' checked' : '') + '>' +
          '<span class="pk-n" aria-hidden="true">' + (row.n || '–') + '</span>' +
          '<button type="button" class="pk-open" title="Show it on the map and shelf"' + (p ? '' : ' disabled') + '>' + esc(name) +
          ' <span class="pk-where">' + where(row) + '</span></button>' +
          '<button type="button" class="pk-del btn small" aria-label="Take ' + esc(name) + ' off the list" title="Take off the list">×</button></li>';
      }).join('') + '</ol>';
    }
    el.innerHTML = h;
    drawRoute();
  }

  function drawRoute() {
    if (!Alpha.map || !Alpha.map.route) return;
    if (!showRoute || !items.length) { Alpha.map.route(null); return; }
    var pl = plan();
    Alpha.map.route({
      start: pl.plan.start, legs: pl.plan.legs,
      stops: pl.plan.order.map(function (si) {
        var s = pl.stops[si];
        return { unit: s.unit, n: s.n, done: s.rows.every(function (r) { return done[r.ndc]; }), current: s.rows.some(function (r) { return r.ndc === current; }) };
      })
    });
  }

  // A sheet to carry: the floor with the walk drawn, and the list in walking order with a box to
  // tick by hand, each product's NDC, place, look (from its label) and maker. Printed in light colours
  // whatever the theme; the screen is left as it was. (2026-12-27)
  function sheet() {
    var ds = ctx.ds(), pl = plan(), lay = ds && ds.layout;
    var h = '<h1>Pick list <span>' + items.length + (items.length === 1 ? ' product' : ' products') +
      (pl.stops.length ? ', ' + pl.stops.length + (pl.stops.length === 1 ? ' stop' : ' stops') : '') + '</span></h1>' +
      '<p class="ps-sub">' + esc((ds && ds.meta && ds.meta.name) || '') + ' · printed ' + esc(new Date().toLocaleDateString()) + '</p>';
    var svg = document.querySelector('#map svg');
    if (svg && lay && pl.stops.length) {
      var was = showRoute; showRoute = true; drawRoute();
      var c = svg.cloneNode(true);
      showRoute = was; drawRoute();
      var k = Math.max(lay.width, lay.depth) / 100;
      c.setAttribute('viewBox', -k + ' ' + -k + ' ' + (lay.width + 2 * k) + ' ' + (lay.depth + 2 * k));
      c.removeAttribute('role'); c.setAttribute('aria-hidden', 'true');
      var mk = c.querySelector('#map-marker'); if (mk) mk.parentNode.removeChild(mk);
      [].forEach.call(c.querySelectorAll('.loc-hi, .unit-hi, .unit-est'), function (g) { g.classList.remove('loc-hi', 'unit-hi', 'unit-est'); });
      [].forEach.call(c.querySelectorAll('.route-stop.current'), function (g) { g.classList.remove('current'); });
      [].forEach.call(c.querySelectorAll('[id]'), function (g) { if (g.tagName.toLowerCase() !== 'pattern') g.removeAttribute('id'); });
      [].forEach.call(c.querySelectorAll('[tabindex]'), function (g) { g.removeAttribute('tabindex'); });
      h += '<div class="map ps-map"></div>';
      var mapHtml = c;
    }
    h += '<table class="ps-list"><thead><tr><th>✓</th><th>Stop</th><th>Product</th><th>NDC</th><th>Where</th><th>Looks like</th><th>Maker</th></tr></thead><tbody>' +
      pl.rows.map(function (row) {
        var p = row.p, look = '';
        if (p && Alpha.pills && window.ALPHA_PILLS) {
          var L = Alpha.pills.looksOf(p, window.ALPHA_PILLS)[0];
          if (L) { var d = Alpha.pills.describe(L, p.form); look = (d.mark ? '<b>' + esc(d.mark) + '</b> · ' : '') + esc(d.text); }
        }
        return '<tr' + (done[row.ndc] ? ' class="ps-done"' : '') + '><td class="ps-box">' + (done[row.ndc] ? '☑' : '☐') + '</td>' +
          '<td class="ps-n">' + (row.n || '–') + '</td>' +
          '<td>' + (p ? '<b>' + esc(Alpha.ui.name(p)) + (p.strength ? ' ' + esc(p.strength) : '') + '</b>' + (p.form ? ' ' + esc(p.form) : '') : 'not in this list of products') + '</td>' +
          '<td class="ps-ndc">' + esc(Alpha.ndc.format(row.ndc)) + '</td>' +
          '<td>' + where(row) + '</td><td>' + look + '</td><td>' + esc((p && p.manufacturer) || '') + '</td></tr>';
      }).join('') + '</tbody></table>';
    var el = document.getElementById('pick-sheet');
    if (!el) { el = document.createElement('div'); el.id = 'pick-sheet'; el.className = 'pick-sheet'; document.body.appendChild(el); }
    el.innerHTML = h;
    if (mapHtml) el.querySelector('.ps-map').appendChild(mapHtml);
    return el;
  }

  var themeBefore = null;
  function donePrinting() {
    document.body.classList.remove('printing-pick');
    if (themeBefore) { document.documentElement.setAttribute('data-theme', themeBefore); themeBefore = null; }
  }
  function print() {
    if (!items.length) return;
    donePrinting();
    sheet();
    themeBefore = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', 'light');
    document.body.classList.add('printing-pick');
    window.addEventListener('afterprint', donePrinting, { once: true });
    window.print();
  }

  // The button on the open product's card.
  function decorate(info, p) {
    current = p ? p.ndc : null;
    if (info && p) {
      var on = items.indexOf(p.ndc) >= 0;
      var at = info.querySelector('.i-ndc-src') || info.querySelector('.i-ndc');
      (at || info).insertAdjacentHTML(at ? 'afterend' : 'beforeend', '<p class="pick-add"><button type="button" class="btn small" id="pick-toggle" aria-pressed="' + on + '">' +
        (on ? 'On the pick list ✓' : 'Add to pick list') + '</button> <span class="small muted pick-key">Shift+Enter</span></p>' +
        (mode === 'tick' && !on && items.length ? '<p class="pick-warn" role="alert"><strong>NOT ON THE PICK LIST.</strong> Check this is the product you meant.</p>' : ''));
    }
    // the current row and stop are marked; the list itself stays as it is
    var el = document.getElementById('pick');
    if (el && !el.hidden) {
      var lis = el.querySelectorAll('.pk');
      for (var i = 0; i < lis.length; i++) lis[i].classList.toggle('current', lis[i].getAttribute('data-ndc') === current);
    }
    if (items.length && showRoute) drawRoute();
  }

  function add(p) {
    if (!p || items.indexOf(p.ndc) >= 0) return false;
    items.push(p.ndc); undo = null; save(); render(); refreshCard(p); return true;
  }
  function remove(n) {
    var i = items.indexOf(n);
    if (i < 0) return;
    items.splice(i, 1); delete done[n]; save(); render();
  }
  function toggle(p) { if (!p) return; if (items.indexOf(p.ndc) >= 0) remove(p.ndc); else add(p); refreshCard(p); }
  function refreshCard(p) {
    var b = document.getElementById('pick-toggle');
    if (b && p && current === p.ndc) { var on = items.indexOf(p.ndc) >= 0; b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'On the pick list ✓' : 'Add to pick list'; }
  }
  function say(text) { var s = document.getElementById('status'); if (s) s.textContent = text; }

  function init(c) {
    ctx = c;
    load();
    var el = document.getElementById('pick');
    // a click keeps the focus in the search box, as the results list does (a scanner keeps typing there)
    el.addEventListener('mousedown', function (e) { if (e.target.closest('button')) e.preventDefault(); });
    el.addEventListener('change', function (e) {
      if (e.target.id === 'pick-mode') {
        mode = MODES[e.target.value] ? e.target.value : 'show'; save();
        say(mode === 'add' ? 'Each product you open now goes on the pick list.' : mode === 'tick' ? 'Each product you open now is ticked off the pick list; one not on it is flagged.' : 'Opening a product leaves the pick list as it is.');
        ctx.focus();
        return;
      }
      if (e.target.classList.contains('pk-done')) {
        var n = e.target.closest('.pk').getAttribute('data-ndc');
        if (e.target.checked) done[n] = true; else delete done[n];
        save(); render();
        var left = items.filter(function (x) { return !done[x]; }).length;
        say(left ? left + ' to go on the pick list.' : 'Everything on the pick list is picked.');
      }
    });
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'pick-route') { showRoute = !showRoute; save(); render(); return; }
      if (b.id === 'pick-print') { print(); return; }
      if (b.id === 'pick-clear') {
        undo = { items: items.slice(), done: Object.assign({}, done) };
        items = []; done = {}; save(); render();
        clearTimeout(undoTimer); undoTimer = setTimeout(function () { undo = null; render(); }, 20000);
        var u = document.getElementById('pick-undo'); if (u) u.focus();
        return;
      }
      if (b.id === 'pick-undo') {
        if (undo) { items = undo.items; done = undo.done; undo = null; save(); render(); }
        return;
      }
      var li = b.closest('.pk');
      if (!li) return;
      var n = li.getAttribute('data-ndc');
      if (b.classList.contains('pk-del')) { remove(n); return; }
      if (b.classList.contains('pk-open')) ctx.open(n);
    });
    document.getElementById('info').addEventListener('mousedown', function (e) { if (e.target.closest('#pick-toggle')) e.preventDefault(); });
    document.getElementById('info').addEventListener('click', function (e) {
      if (e.target.closest('#pick-toggle')) toggle(ctx.product());
    });
    render();
  }

  Alpha.pick = {
    init: init, render: render, decorate: decorate, add: add, toggle: toggle, print: print,
    has: function (p) { return !!p && items.indexOf(p.ndc) >= 0; },
    // a product opened on purpose (Enter, a click, a scan): added when "add each" is on
    opened: function (p) {
      if (!p) return;
      if (mode === 'add' && add(p)) say('Added to the pick list: ' + Alpha.ui.name(p) + '.');
      else if (mode === 'tick' && items.length) {
        if (items.indexOf(p.ndc) < 0) { say('Not on the pick list: ' + Alpha.ui.name(p) + '.'); return; }
        var was = done[p.ndc];
        done[p.ndc] = true; save(); render();
        var left = items.filter(function (x) { return !done[x]; }).length;
        say((was ? 'Already ticked: ' : 'Picked: ') + Alpha.ui.name(p) + '. ' + (left ? left + ' to go.' : 'Everything on the pick list is picked.'));
      }
    },
    // another list of products was loaded: the same NDCs are looked up in it
    reload: function () { planned = null; render(); },
    list: function () { return items.slice(); }
  };
})(window.Alpha);
