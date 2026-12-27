/* Top-down floor map, drawn once from the layout as SVG. Showing a product
   only moves classes and one marker, so it stays cheap on slow machines.
   Highlight: the location's units get a heavy outline; the chosen unit is
   filled. An estimated unit is hatched with a dashed outline and says
   "EST." next to the marker, on whichever side covers no unit; an unknown unit leaves every unit of the
   location outlined. A marker shows where to stand (the side the unit is
   approached from). Sizes scale with the floor (k), and strokes are in
   screen pixels, so any layout size works. */
(function (Alpha) {
  'use strict';
  var esc = Alpha.ui.esc;
  var minFont = Infinity, minW = 0, minH = 0, mapRO = null, box = null, focus = null;
  var el = null, svg = null, layout = null, marker = null, markerEst = null, markerRing = null, title = null, lastHi = [];
  var k = 1; // floor units per "standard" unit: a 100-wide floor has k = 1
  var unitOrder = [];
  // Zoom: the viewBox shows 1/z of the floor (same shape as the whole), z from 1 (whole floor) to ZMAX.
  // On a phone (fitMode) a zoomed view takes the pane's shape instead, so it fills the pane (viewSize).
  var full = null, view = null, z = 1, ZMAX = 5, fitMode = false, picking = false, hiBox = null;

  // A rect may be turned (rect.rot, degrees clockwise about its centre), for
  // shelving set at an angle. Its face (N, E, S, W) is a side of the turned
  // rect; its label stays level so it reads easily.
  function turned(r) { return r.rot ? ' transform="rotate(' + r.rot + ' ' + (r.x + r.w / 2) + ' ' + (r.y + r.h / 2) + ')"' : ''; }
  function turnPoint(r, p) {
    if (!r.rot) return p;
    var a = r.rot * Math.PI / 180, cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = p[0] - cx, dy = p[1] - cy;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  }
  // The level box a turned rect covers.
  function bbox(r) {
    if (!r.rot) return r;
    var c = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(function (p) { return turnPoint(r, p); });
    var xs = c.map(function (p) { return p[0]; }), ys = c.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
    return { x: x0, y: y0, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 };
  }
  // A turned rect's label is sized for the rect as drawn, set level.
  function labelBox(r) { return r; }

  function unitLabel(loc, unit) {
    // A label for the map only: shorter ("OTC" for "OTC 1"), or empty for the
    // later sections of a run that is labelled once.
    if (unit.mapLabel != null) return unit.mapLabel;
    if (loc.units.length === 1) return unit.label || loc.code; // a short label ("86" for 086) when the data gives one
    return unit.label || unit.id;
  }

  // Labels in tall, narrow boxes run vertically.
  function vertical(r) { return r.h > r.w * 1.2; }
  function fontFor(r, text) {
    var w = vertical(r) ? r.h : r.w, h = vertical(r) ? r.w : r.h;
    // Fit the label in the box, but never smaller than 2 (scaled) floor units.
    var byW = w / Math.max(2.2, text.length * 0.6), byH = h * 0.7;
    return Math.max(2 * k, Math.min(2.6 * k, byW, byH));
  }
  // The space a label takes (bold text is about 0.62 em a character, wide
  // letters such as W, M, @ and Æ about 1 em); a label can be wider than its
  // box, and the EST. tag must not cover it.
  var textBoxes = [];
  function textWidth(text) { return Alpha.ui.textEm(text); }
  // The angle a label is drawn at: along the box's long side, turned with a
  // turned box, and never upside down (kept between -90 and 90 degrees).
  function textAngle(r) {
    var a = (r.rot || 0) - (vertical(r) ? 90 : 0);
    while (a <= -90) a += 180;
    while (a > 90) a -= 180;
    return a;
  }
  function label(r, text) {
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2, f = fontFor(r, text), a = textAngle(r);
    if (f < minFont) minFont = f;
    var tw = textWidth(text) * f, th = f * 1.15, v = vertical(r);
    // (a turned label: the level box its rect covers, which holds it)
    textBoxes.push(r.rot ? bbox(r) : { x: cx - (v ? th : tw) / 2, y: cy - (v ? tw : th) / 2, w: v ? th : tw, h: v ? tw : th });
    return '<text x="' + cx + '" y="' + cy + '" font-size="' + f + '"' +
      (a ? ' transform="rotate(' + a + ' ' + cx + ' ' + cy + ')"' : '') + '>' + esc(text) + '</text>';
  }

  function init(container, lay) {
    el = container; layout = lay; minFont = Infinity; textBoxes = [];
    title = document.getElementById('map-title');
    var W = lay.width, D = lay.depth, parts = [];
    k = Math.max(W, D) / 100;
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (-k) + ' ' + (-k) + ' ' + (W + 2 * k) + ' ' + (D + 2 * k) + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Floor map of ' + esc(lay.name) + '">');
    var hw = 1.6 * k;
    parts.push('<defs><pattern id="hatch" width="' + hw + '" height="' + hw + '" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
      '<rect width="' + hw + '" height="' + hw + '" class="hatch-a"/><rect width="' + hw * 0.45 + '" height="' + hw + '" class="hatch-b"/></pattern></defs>');
    parts.push('<rect class="floor" x="0" y="0" width="' + W + '" height="' + D + '"/>');
    (lay.features || []).forEach(function (f) {
      var r = f.rect;
      parts.push('<g class="feature ' + esc(f.kind || '') + '"><rect x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '"' + turned(r) + '/>' +
        label(labelBox(r), f.label) + '</g>');
    });
    lay.locations.forEach(function (loc) {
      loc.units.forEach(function (u) {
        var r = u.rect, text = unitLabel(loc, u);
        parts.push('<g class="unit kind-' + esc(loc.kind) + '" data-loc="' + esc(loc.code) + '" data-unit="' + esc(u.id) + '" role="button" tabindex="-1" aria-label="' +
          esc('Show ' + loc.code + (loc.units.length > 1 ? ' ' + (u.label || u.id) : '') + (loc.name && loc.name !== loc.code ? ', ' + loc.name : '') + ' in the shelf view') + '">' +
          '<g' + turned(r) + '><rect class="u-box" x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '"/>' +
          faceLine(u) + '</g>' +
          label(labelBox(r), text) +
          '</g>');
      });
    });
    // The pick list's walk, drawn by route(): over the sections, under the marker.
    parts.push('<g id="map-route" class="route" visibility="hidden"></g>');
    // Where to stand: a disc with a pointer, placed by show().
    // Drawn last, so nothing covers it. Its contents are in standard units and
    // the group is scaled by k.
    parts.push('<g id="map-marker" class="marker" visibility="hidden"><circle class="marker-ring" r="4.3" visibility="hidden"/><circle class="marker-dot" r="3"/><text class="marker-text" y="0.1" font-size="2.3">YOU</text>' +
      '<g class="marker-est" visibility="hidden"><rect x="' + (-TAG_W / 2) + '" y="' + (-TAG_H / 2) + '" width="' + TAG_W + '" height="' + TAG_H + '" rx="0.5"/><text y="0.1" font-size="2.3">EST.</text></g></g>');
    parts.push('</svg>');
    el.innerHTML = parts.join('');
    svg = el.firstChild;
    full = { x: -k, y: -k, w: W + 2 * k, h: D + 2 * k }; z = 1; setView(full.x, full.y, 1);
    // Click, tap, or Enter / Space on a section shows it in the shelf view.
    // The map is one stop for Tab; the arrow keys move between sections.
    var units = svg.querySelectorAll('g.unit');
    if (units.length) units[0].setAttribute('tabindex', '0');
    // The order the arrow keys follow: as drawn at first (a highlighted
    // section is moved to the end of the drawing to sit on top).
    unitOrder = Array.prototype.slice.call(units);
    if (!el.__picks) {
      el.__picks = true;
      el.addEventListener('click', function (e) { var g = e.target.closest && e.target.closest('g.unit'); if (g) pick(g); });
      el.addEventListener('keydown', function (e) {
        var g = e.target.closest && e.target.closest('g.unit');
        if (!g) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pick(g); return; }
        var d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        var all = unitOrder, i = all.indexOf(g), next = all[(i + d + all.length) % all.length];
        g.setAttribute('tabindex', '-1'); next.setAttribute('tabindex', '0'); next.focus();
      });
      zoomEvents();
    }
    marker = el.querySelector('#map-marker');
    markerEst = marker.querySelector('.marker-est');
    markerRing = marker.querySelector('.marker-ring');
    // The smallest text on the map (unit and feature labels, and YOU / EST.
    // at 2.3 x k) sets the smallest size the map is drawn at: 11 px. A pane
    // smaller than that scrolls, and keeps the marker in view.
    var smallest = Math.min(minFont, 2.3 * k), per = 11 / smallest;
    minW = (W + 2 * k) * per; minH = (D + 2 * k) * per;
    // On a narrow screen (a phone) the whole floor fits the pane at 1x instead, and pinch or the
    // wheel zooms in to read the labels; elsewhere the smallest size stands.
    var narrow = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
    var applyMin = function () {
      var fit = fitMode = !!(narrow && narrow.matches);
      svg.style.minWidth = fit ? '' : Math.ceil(minW) + 'px'; svg.style.minHeight = fit ? '' : Math.ceil(minH) + 'px';
    };
    applyMin();
    if (narrow && !narrow._alphaMin) { narrow._alphaMin = true; (narrow.addEventListener ? narrow.addEventListener('change', function () { applyMin(); reshape(); keepInView(); }) : narrow.addListener(applyMin)); }
    if (window.ResizeObserver && !mapRO) {
      mapRO = new ResizeObserver(function (en) { var r = en[0].contentRect; box = { w: r.width, h: r.height }; reshape(); keepInView(); }); // also after a resize
      mapRO.observe(el);
    }
  }

  // A thick strip on the side the unit is approached from.
  function faceLine(u) {
    var r = u.rect, t = 0.55 * k, x = r.x, y = r.y, w = r.w, h = r.h;
    if (u.face === 'N') h = t;
    else if (u.face === 'S') { y = r.y + r.h - t; h = t; }
    else if (u.face === 'W') w = t;
    else if (u.face === 'E') { x = r.x + r.w - t; w = t; }
    else return '';
    return '<rect class="u-face" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>';
  }

  function standPoint(u) {
    var r = u.rect, gap = 3.6 * k, p = null;
    switch (u.face) {
      case 'N': p = [r.x + r.w / 2, r.y - gap]; break;
      case 'S': p = [r.x + r.w / 2, r.y + r.h + gap]; break;
      case 'W': p = [r.x - gap, r.y + r.h / 2]; break;
      case 'E': p = [r.x + r.w + gap, r.y + r.h / 2]; break;
    }
    // u.stand slides the marker along the face (a section in a corner, so it clears its neighbour)
    if (p && u.stand) { if (u.face === 'N' || u.face === 'S') p[0] += u.stand; else p[1] += u.stand; }
    return p && turnPoint(r, p);
  }

  function show(loc) {
    if (!svg) return;
    lastHi.forEach(function (g) { g.classList.remove('loc-hi', 'unit-hi', 'unit-est'); });
    lastHi = [];
    marker.setAttribute('visibility', 'hidden');
    markerEst.setAttribute('visibility', 'hidden');
    markerRing.setAttribute('visibility', 'hidden');
    hiBox = null;
    if (!loc || !loc.location) {
      focus = null;
      title.textContent = !loc ? 'Floor map' : loc.code != null ? 'Floor map · ' + loc.code + ' is not on the map yet' : 'Floor map · location unknown';
      return;
    }
    var L = loc.location;
    var groups = svg.querySelectorAll('g.unit[data-loc="' + cssEsc(L.code) + '"]');
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      g.classList.add('loc-hi');
      lastHi.push(g);
      if (loc.unit && g.getAttribute('data-unit') === loc.unit.id) {
        g.classList.add(loc.unitStatus === 'estimated' ? 'unit-est' : 'unit-hi');
      }
    }
    // Draw highlighted units last so their outlines sit on top. (Moving a
    // focused section drops its focus, so a section chosen by key keeps it.)
    var hadFocus = document.activeElement;
    var routeLayer = svg.querySelector('#map-route') || marker;
    lastHi.forEach(function (g) { g.parentNode.insertBefore(g, routeLayer); });
    if (hadFocus && lastHi.indexOf(hadFocus) >= 0 && document.activeElement !== hadFocus) try { hadFocus.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
    var where = L.code + (L.name && L.name !== L.code ? ' · ' + L.name : '');
    if (L.units.length > 1) {
      where += loc.unit ? ' · ' + (loc.unit.label || loc.unit.id) + (loc.unitStatus === 'estimated' ? ' (estimated)' : '') : ' · which unit: unknown';
    }
    title.textContent = 'Floor map · ' + where;
    svg.setAttribute('aria-label', 'Floor map of ' + layout.name + '. Highlighted: ' + where);
    // What to keep in view when the map scrolls: the marker (below), or else the middle of the location.
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    L.units.forEach(function (u) { var b = bbox(u.rect); x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x + b.w); y0 = Math.min(y0, b.y); y1 = Math.max(y1, b.y + b.h); });
    focus = [(x0 + x1) / 2, (y0 + y1) / 2];
    hiBox = { x0: x0, y0: y0, x1: x1, y1: y1 };
    if (loc.unit) {
      var ub = bbox(loc.unit.rect); // the chosen unit, not the whole location
      hiBox = { x0: ub.x, y0: ub.y, x1: ub.x + ub.w, y1: ub.y + ub.h };
      var p = standPoint(loc.unit);
      if (p) {
        marker.setAttribute('transform', 'translate(' + p[0] + ' ' + p[1] + ') scale(' + k + ')');
        marker.setAttribute('visibility', 'visible');
        if (loc.unitStatus === 'estimated') {
          var off = tagOffset(p);
          if (off) {
            markerEst.setAttribute('transform', 'translate(' + off[0] + ' ' + off[1] + ')');
            markerEst.setAttribute('visibility', 'visible');
          } else markerRing.setAttribute('visibility', 'visible'); // no free spot: a dashed ring says "estimated"
        }
        focus = p;
        hiBox = { x0: Math.min(hiBox.x0, p[0] - 1.8 * k), y0: Math.min(hiBox.y0, p[1] - 1.8 * k), x1: Math.max(hiBox.x1, p[0] + 1.8 * k), y1: Math.max(hiBox.y1, p[1] + 1.8 * k) }; // and the marker
      }
    }
    if (!picking) zoomToReadable();
    keepInView();
  }
  // A phone shows the whole floor at 1x; a newly chosen place zooms in once until the labels are
  // readable (the same 11 px floor as minW and minH), with the place in the middle. The user can
  // zoom out again; this runs only when a place is chosen, not on every resize.
  function zoomToReadable() {
    if (!fitMode || !focus) return;
    var bw = box ? box.w : el.clientWidth, bh = box ? box.h : el.clientHeight;
    var need = bw && bh ? Math.max(minW / bw, minH / bh) : 1;
    if (z < need - 0.001) {
      var zz = Math.min(ZMAX, need), vs = viewSize(zz), c = focus;
      // Centre the unit and the marker together when both fit; otherwise the marker.
      if (hiBox && hiBox.x1 - hiBox.x0 <= vs.w * 0.9 && hiBox.y1 - hiBox.y0 <= vs.h * 0.9) c = [(hiBox.x0 + hiBox.x1) / 2, (hiBox.y0 + hiBox.y1) / 2];
      setView(c[0] - vs.w / 2, c[1] - vs.h / 2, zz);
    }
  }
  function keepInView() {
    if (focus && z > 1) panToSee(focus);
    if (!fitMode && focus && box && (box.w < minW - 1 || box.h < minH - 1)) scrollTo(focus);
  }

  // When the pane is smaller than the map's smallest size, it scrolls: bring
  // the marker to the middle. Sizes come from the ResizeObserver, so this
  // reads no layout.
  function scrollTo(p) {
    var W = view.w, D = view.h; // the part of the floor drawn (all of it unless zoomed)
    var sw = Math.max(box.w, minW), sh = Math.max(box.h, minH), s = Math.min(sw / W, sh / D);
    var x = (sw - W * s) / 2 + (p[0] - view.x) * s, y = (sh - D * s) / 2 + (p[1] - view.y) * s;
    el.scrollLeft = Math.max(0, x - box.w / 2); el.scrollTop = Math.max(0, y - box.h / 2);
  }

  // Where the EST. tag goes, relative to the marker (standard units): the
  // first spot, nearest first, whose box (with a margin, so outlines never
  // touch) covers no unit, label or feature and stays on the floor. Spots are
  // tried in three rings of eight around the marker. If none is free there is
  // no tag; a dashed ring round the marker shows "estimated" instead.
  var TAG_W = 8.6, TAG_H = 3.4, TAG_PAD = 0.7, R = 3; // tag box, margin, marker radius
  var DIRS = [[0, 1], [1, 0], [-1, 0], [0, -1], [-1, 1], [1, 1], [-1, -1], [1, -1]];
  var TAG_SPOTS = [];
  [0, 3, 6.5].forEach(function (extra) {
    DIRS.forEach(function (d) {
      TAG_SPOTS.push([d[0] * (R + TAG_PAD + TAG_W / 2 + extra), d[1] * (R + TAG_PAD + TAG_H / 2 + extra)]);
    });
  });
  function tagOffset(p) {
    var boxes = [];
    layout.locations.forEach(function (l) { l.units.forEach(function (u) { boxes.push(bbox(u.rect)); }); });
    (layout.features || []).forEach(function (f) { boxes.push(bbox(f.rect)); });
    boxes = boxes.concat(textBoxes); // labels can be wider than their boxes
    var hw = (TAG_W / 2 + TAG_PAD) * k, hh = (TAG_H / 2 + TAG_PAD) * k;
    for (var i = 0; i < TAG_SPOTS.length; i++) {
      var cx = p[0] + TAG_SPOTS[i][0] * k, cy = p[1] + TAG_SPOTS[i][1] * k;
      if (cx - hw < 0 || cy - hh < 0 || cx + hw > layout.width || cy + hh > layout.depth) continue;
      var hit = boxes.some(function (r) { return cx + hw > r.x && cx - hw < r.x + r.w && cy + hh > r.y && cy - hh < r.y + r.h; });
      if (!hit) return TAG_SPOTS[i];
    }
    return null;
  }

  // The section a click, tap or key chose: it keeps the one Tab stop, and the app is told.
  function pick(g) {
    var all = svg.querySelectorAll('g.unit');
    for (var i = 0; i < all.length; i++) all[i].setAttribute('tabindex', all[i] === g ? '0' : '-1');
    if (document.activeElement !== g) try { g.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
    picking = true; // chosen on the map itself: keep the user's own zoom (no zoomToReadable)
    try { if (Alpha.map.onPick) Alpha.map.onPick(g.getAttribute('data-loc'), g.getAttribute('data-unit')); } finally { picking = false; }
  }

  /* Zoom and pan. The wheel (with or without Ctrl) zooms about the pointer;
     two fingers pinch-zoom about the point between them; a drag (mouse or
     one finger) pans when zoomed in, and otherwise scrolls the pane (and, for
     a finger, the page), since touch-action: none hands every touch to us. A
     press that does not move more than a few pixels is still a click or tap
     on a section. Only the viewBox changes, so strokes and the readable-size
     floor (minW, minH) are untouched. */
  // The part of the floor shown at zoom zz. On a phone it has the pane's shape (up to the whole
  // floor's width or depth), so a zoomed map fills the pane instead of keeping the floor's shape
  // and leaving a strip empty while sections at the sides are cut off. Elsewhere, the floor's shape.
  function viewSize(zz) {
    var bw = box ? box.w : 0, bh = box ? box.h : 0;
    if (!fitMode || !bw || !bh || zz <= 1.0001) return { w: full.w / zz, h: full.h / zz };
    var s = zz * Math.min(bw / full.w, bh / full.h); // screen px per floor unit
    return { w: Math.min(full.w, bw / s), h: Math.min(full.h, bh / s) };
  }
  // After the pane changes size or mode, keep the middle of the view where it was.
  function reshape() {
    if (!svg || !view || z <= 1.0001) return;
    var vs = viewSize(z);
    if (Math.abs(vs.w - view.w) > 1e-6 || Math.abs(vs.h - view.h) > 1e-6) setView(view.x + view.w / 2 - vs.w / 2, view.y + view.h / 2 - vs.h / 2, z);
  }
  function setView(x, y, zz) {
    z = Math.max(1, Math.min(ZMAX, zz));
    var vs = viewSize(z), w = vs.w, h = vs.h;
    x = Math.max(full.x, Math.min(full.x + full.w - w, x));
    y = Math.max(full.y, Math.min(full.y + full.h - h, y));
    view = { x: x, y: y, w: w, h: h };
    svg.setAttribute('viewBox', x + ' ' + y + ' ' + w + ' ' + h);
    el.classList.toggle('zoomed', z > 1.001);
  }
  function toFloor(cx, cy) {
    var m = svg.getScreenCTM();
    if (!m) return null;
    var pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy;
    return pt.matrixTransform(m.inverse());
  }
  // Zoom by f keeping the floor point under (cx, cy) where it is on screen.
  function zoomAt(cx, cy, f) {
    var p = toFloor(cx, cy);
    if (!p) return;
    var z2 = Math.max(1, Math.min(ZMAX, z * f)), r = z / z2;
    setView(p.x - (p.x - view.x) * r, p.y - (p.y - view.y) * r, z2);
    // On a phone the view's shape can change with the zoom (viewSize): put the point back under (cx, cy).
    if (fitMode) { var q = toFloor(cx, cy); if (q && (Math.abs(q.x - p.x) > 1e-6 || Math.abs(q.y - p.y) > 1e-6)) setView(view.x + p.x - q.x, view.y + p.y - q.y, z); }
  }
  // Pan by (dx, dy) screen pixels; returns what the viewBox could not take.
  function panBy(dx, dy) {
    var m = svg.getScreenCTM(), s = m ? m.a : 1, x = view.x, y = view.y;
    setView(x - dx / s, y - dy / s, z);
    return [dx - (x - view.x) * s, dy - (y - view.y) * s];
  }
  // When zoomed in, bring a floor point into view (to the middle) if it is near or past the edge.
  function panToSee(p) {
    var mx = view.w * 0.1, my = view.h * 0.1;
    if (p[0] < view.x + mx || p[0] > view.x + view.w - mx || p[1] < view.y + my || p[1] > view.y + view.h - my)
      setView(p[0] - view.w / 2, p[1] - view.h / 2, z);
  }
  function zoomEvents() {
    var pts = new Map(), start = null, moved = false, endAt = 0, SLOP = 6;
    el.addEventListener('wheel', function (e) {
      if (!svg) return;
      e.preventDefault();
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      zoomAt(e.clientX, e.clientY, Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.002));
    }, { passive: false });
    el.addEventListener('pointerdown', function (e) {
      if (!svg || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.isPrimary) { pts.clear(); start = { x: e.clientX, y: e.clientY }; moved = false; }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' });
      if (pts.size > 1) moved = true; // a pinch is never a tap
    });
    el.addEventListener('pointermove', function (e) {
      var prev = pts.get(e.pointerId);
      if (!prev) return;
      var cur = { x: e.clientX, y: e.clientY, touch: prev.touch };
      if (pts.size === 1) {
        if (!moved && Math.hypot(cur.x - start.x, cur.y - start.y) <= SLOP) return;
        if (!moved) { moved = true; try { el.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ } el.classList.add('panning'); }
        pts.set(e.pointerId, cur);
        var left = panBy(cur.x - prev.x, cur.y - prev.y);
        var t0 = el.scrollTop, l0 = el.scrollLeft;
        el.scrollLeft = l0 - left[0]; el.scrollTop = t0 - left[1];
        var restY = left[1] + (el.scrollTop - t0);
        if (cur.touch && Math.abs(restY) > 0.5) window.scrollBy(0, -restY);
        return;
      }
      // Two fingers: the first two pressed.
      var ids = Array.from(pts.keys()).slice(0, 2);
      if (ids.indexOf(e.pointerId) < 0) { pts.set(e.pointerId, cur); return; }
      var a0 = pts.get(ids[0]), b0 = pts.get(ids[1]);
      pts.set(e.pointerId, cur);
      var a1 = pts.get(ids[0]), b1 = pts.get(ids[1]);
      var d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y), d1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
      var mx0 = (a0.x + b0.x) / 2, my0 = (a0.y + b0.y) / 2, mx1 = (a1.x + b1.x) / 2, my1 = (a1.y + b1.y) / 2;
      // zoom about where the middle was, then move that point to where the middle is
      if (d0 > 0 && d1 > 0) zoomAt(mx0, my0, d1 / d0);
      panBy(mx1 - mx0, my1 - my0);
    });
    function end(e) {
      pts.delete(e.pointerId);
      if (!pts.size) { el.classList.remove('panning'); endAt = Date.now(); }
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // A press that panned or pinched is not a click on a section.
    el.addEventListener('click', function (e) {
      if (moved && !pts.size && Date.now() - endAt < 500) { e.stopPropagation(); e.preventDefault(); }
      moved = false;
    }, true);
    // A section reached by the arrow keys comes into view when zoomed in.
    el.addEventListener('focusin', function (e) {
      var g = e.target.closest && e.target.closest('g.unit');
      if (!g || z <= 1) return;
      var b = g.getBBox();
      panToSee([b.x + b.width / 2, b.y + b.height / 2]);
    });
  }

  // The pick list's walk (picklist.js, 2026-12-26): the way as a line, a numbered disc at each
  // stop (where to stand), and a small square where it starts. r = { start, legs, stops: [{ unit,
  // n, done, current }] }, or null to clear it.
  function route(r) {
    var g = svg && svg.querySelector('#map-route');
    if (!g) return;
    if (!r || !r.stops || !r.stops.length) { g.innerHTML = ''; g.setAttribute('visibility', 'hidden'); return; }
    var f = function (v) { return Math.round(v * 100) / 100; };
    var parts = [];
    var d = (r.legs || []).map(function (leg) { return 'M' + leg.map(function (p) { return f(p[0]) + ' ' + f(p[1]); }).join('L'); }).join('');
    if (d) parts.push('<path class="route-line" d="' + d + '"/>');
    if (r.start) parts.push('<rect class="route-start" x="' + f(r.start[0] - 1.3 * k) + '" y="' + f(r.start[1] - 1.3 * k) + '" width="' + f(2.6 * k) + '" height="' + f(2.6 * k) + '" rx="' + f(0.4 * k) + '"/>');
    r.stops.forEach(function (s) {
      var u = s.unit, p = standPoint(u);
      if (!p) { var b = bbox(u.rect); p = [b.x + b.w / 2, b.y + b.h / 2]; }
      parts.push('<g class="route-stop' + (s.done ? ' done' : '') + (s.current ? ' current' : '') + '" transform="translate(' + f(p[0]) + ' ' + f(p[1]) + ') scale(' + k + ')">' +
        '<circle r="2.3"/><text y="0.1" font-size="' + (s.n > 9 ? 2.4 : 2.9) + '">' + esc(String(s.n)) + '</text></g>');
    });
    g.innerHTML = parts.join('');
    g.setAttribute('visibility', 'visible');
  }

  function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }

  Alpha.map = { init: init, show: show, route: route, zoom: function () { return z; } };
})(window.Alpha);
