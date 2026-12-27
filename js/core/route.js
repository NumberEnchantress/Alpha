/* Pick list route: the order to walk to several places on the floor, and the way there.
   The floor is a grid of small cells; shelving units and features (except doors) are in the way.
   Walking distances come from a shortest-path search on that grid (around the shelving, not
   through it), the order from nearest-first improved by 2-opt, and each leg's path is pulled
   straight where nothing is in the way. Where to stand at a unit is the same point the map's
   marker uses (standPoint). No DOM; also loads in Node.

   plan(layout, stops, opts) -> { order: [stop index...], legs: [[[x, y]...]...], start: [x, y] | null,
                                  length, unreachable: [stop index...] }
     stops: [{ unit }]   (the unit of each place to visit; stops at one unit should be merged first)
     opts.start: [x, y] to start (and end) at; else the counter's staff side, if the layout has a
     counter, else the walk starts at whichever stop makes it shortest and does not come back. */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.Alpha = root.Alpha || {}).route = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function scale(layout) { return Math.max(layout.width, layout.depth) / 100; }

  function turnPoint(r, p) {
    if (!r.rot) return p;
    var a = r.rot * Math.PI / 180, cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = p[0] - cx, dy = p[1] - cy;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  }
  // Where to stand in front of a unit: 3.6 standard units out from its face, at the middle
  // (or moved along the face by unit.stand). The map's YOU marker uses this point too.
  function standPoint(u, k) {
    var r = u.rect, gap = 3.6 * k, p = null;
    switch (u.face) {
      case 'N': p = [r.x + r.w / 2, r.y - gap]; break;
      case 'S': p = [r.x + r.w / 2, r.y + r.h + gap]; break;
      case 'W': p = [r.x - gap, r.y + r.h / 2]; break;
      case 'E': p = [r.x + r.w + gap, r.y + r.h / 2]; break;
    }
    if (p && u.stand) { if (u.face === 'N' || u.face === 'S') p[0] += u.stand; else p[1] += u.stand; }
    return p && turnPoint(r, p);
  }
  // A unit without a face (or with an unknown one): its middle, which the grid moves to the nearest free cell.
  function placeOf(u, k) { return standPoint(u, k) || turnPoint(u.rect, [u.rect.x + u.rect.w / 2, u.rect.y + u.rect.h / 2]); }

  function inside(r, x, y, pad) {
    if (r.rot) { var q = turnPoint({ x: r.x, y: r.y, w: r.w, h: r.h, rot: -r.rot }, [x, y]); x = q[0]; y = q[1]; }
    return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
  }

  // The walk grid: about 0.5 standard units a cell, at most ~60,000 cells.
  function grid(layout) {
    var k = scale(layout), W = layout.width, D = layout.depth;
    var c = Math.max(0.5 * k, Math.sqrt(W * D / 60000));
    var nx = Math.max(1, Math.ceil(W / c)), ny = Math.max(1, Math.ceil(D / c));
    var blocked = new Uint8Array(nx * ny), rects = [], pad = 0.15 * k;
    layout.locations.forEach(function (l) { l.units.forEach(function (u) { rects.push(u.rect); }); });
    (layout.features || []).forEach(function (f) { if (f.kind !== 'door' && f.rect) rects.push(f.rect); });
    rects.forEach(function (r) {
      // only the cells near the rect's level box are tested
      var ext = Math.hypot(r.w, r.h) / 2 + pad, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      var i0 = Math.max(0, Math.floor((cx - ext) / c)), i1 = Math.min(nx - 1, Math.floor((cx + ext) / c));
      var j0 = Math.max(0, Math.floor((cy - ext) / c)), j1 = Math.min(ny - 1, Math.floor((cy + ext) / c));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        if (!blocked[j * nx + i] && inside(r, (i + 0.5) * c, (j + 0.5) * c, pad)) blocked[j * nx + i] = 1;
      }
    });
    return { k: k, c: c, nx: nx, ny: ny, blocked: blocked };
  }
  function cellOf(g, p) {
    var i = Math.min(g.nx - 1, Math.max(0, Math.floor(p[0] / g.c))), j = Math.min(g.ny - 1, Math.max(0, Math.floor(p[1] / g.c)));
    return j * g.nx + i;
  }
  function centre(g, n) { return [(n % g.nx + 0.5) * g.c, (Math.floor(n / g.nx) + 0.5) * g.c]; }
  // The nearest free cell (breadth first), or -1 if the floor has none.
  function freeNear(g, n) {
    if (!g.blocked[n]) return n;
    var seen = new Uint8Array(g.nx * g.ny), q = [n], h = 0;
    seen[n] = 1;
    while (h < q.length) {
      var m = q[h++], i = m % g.nx, j = (m - i) / g.nx;
      var nb = [i > 0 ? m - 1 : -1, i < g.nx - 1 ? m + 1 : -1, j > 0 ? m - g.nx : -1, j < g.ny - 1 ? m + g.nx : -1];
      for (var t = 0; t < 4; t++) {
        var o = nb[t];
        if (o < 0 || seen[o]) continue;
        if (!g.blocked[o]) return o;
        seen[o] = 1; q.push(o);
      }
    }
    return -1;
  }

  // Shortest walking distances (in floor units) from one cell to every cell, 8 ways (no corner cutting),
  // with each cell's previous cell on the way.
  function dijkstra(g, src) {
    var N = g.nx * g.ny, dist = new Float64Array(N), prev = new Int32Array(N), done = new Uint8Array(N);
    for (var n = 0; n < N; n++) dist[n] = Infinity;
    prev.fill(-1);
    var heap = [], hd = [];
    function push(node, d) {
      var i = heap.length; heap.push(node); hd.push(d);
      while (i > 0) { var p = (i - 1) >> 1; if (hd[p] <= d) break; heap[i] = heap[p]; hd[i] = hd[p]; i = p; }
      heap[i] = node; hd[i] = d;
    }
    function pop() {
      var top = heap[0], last = heap.pop(), ld = hd.pop(), len = heap.length;
      if (len) {
        var i = 0;
        for (;;) {
          var l = 2 * i + 1, r = l + 1, s = i, sd = ld;
          if (l < len && hd[l] < sd) { s = l; sd = hd[l]; }
          if (r < len && hd[r] < sd) { s = r; sd = hd[r]; }
          if (s === i) break;
          heap[i] = heap[s]; hd[i] = hd[s]; i = s;
        }
        heap[i] = last; hd[i] = ld;
      }
      return top;
    }
    var c = g.c, cd = c * Math.SQRT2, nx = g.nx, ny = g.ny, B = g.blocked;
    dist[src] = 0; push(src, 0);
    while (heap.length) {
      var m = pop();
      if (done[m]) continue;
      done[m] = 1;
      var i = m % nx, j = (m - i) / nx, dm = dist[m];
      for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        var ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        var o = jj * nx + ii;
        if (B[o] || done[o]) continue;
        if (di && dj && (B[j * nx + ii] || B[jj * nx + i])) continue; // no cutting a corner of a shelf
        var nd = dm + (di && dj ? cd : c);
        if (nd < dist[o]) { dist[o] = nd; prev[o] = m; push(o, nd); }
      }
    }
    return { dist: dist, prev: prev };
  }

  // Is the straight line from a to b clear of shelving? (sampled every third of a cell)
  function clear(g, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], steps = Math.ceil(Math.hypot(dx, dy) / (g.c / 3));
    for (var s = 1; s < steps; s++) {
      var x = a[0] + dx * s / steps, y = a[1] + dy * s / steps;
      if (x < 0 || y < 0 || x >= g.nx * g.c || y >= g.ny * g.c || g.blocked[cellOf(g, [x, y])]) return false;
    }
    return true;
  }
  // The cells from one search's source to `to`, as points, pulled straight where the way is clear.
  function path(g, tree, to, from, a, b) {
    var cells = [], n = to;
    while (n >= 0 && n !== from) { cells.push(n); n = tree.prev[n]; }
    var pts = [a];
    for (var t = cells.length - 1; t >= 0; t--) pts.push(centre(g, cells[t]));
    pts.push(b);
    var out = [pts[0]], at = 0;
    while (at < pts.length - 1) {
      var far = at + 1;
      for (var q = pts.length - 1; q > at + 1; q--) if (clear(g, pts[at], pts[q])) { far = q; break; }
      out.push(pts[far]); at = far;
    }
    return out;
  }

  // The counter's side away from the door (where the staff work), if the layout has a counter.
  function counterStart(layout, g) {
    var f = (layout.features || []).filter(function (x) { return x.kind === 'counter' && x.rect; })[0];
    if (!f) return null;
    var r = f.rect, door = (layout.features || []).filter(function (x) { return x.kind === 'door' && x.rect; })[0];
    var gap = 2 * g.k, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    var sides = r.w >= r.h ? [[cx, r.y - gap], [cx, r.y + r.h + gap]] : [[r.x - gap, cy], [r.x + r.w + gap, cy]];
    if (!door) return sides[0];
    var dc = [door.rect.x + door.rect.w / 2, door.rect.y + door.rect.h / 2];
    var far = function (p) { return Math.hypot(p[0] - dc[0], p[1] - dc[1]); };
    return far(sides[0]) >= far(sides[1]) ? sides[0] : sides[1];
  }

  // The order of nodes 0..n-1 by distance matrix d: from node `fixed` round and back (closed), or the
  // shortest open walk through all (fixed < 0). Nearest first, then 2-opt until nothing improves.
  function tour(d, n, fixed) {
    function len(t) { var s = 0; for (var i = 0; i + 1 < t.length; i++) s += d[t[i]][t[i + 1]]; return fixed >= 0 ? s + d[t[t.length - 1]][t[0]] : s; }
    function nearest(first) {
      var t = [first], used = {}; used[first] = 1;
      while (t.length < n) {
        var last = t[t.length - 1], best = -1;
        for (var j = 0; j < n; j++) if (!used[j] && (best < 0 || d[last][j] < d[last][best])) best = j;
        t.push(best); used[best] = 1;
      }
      return t;
    }
    var starts = fixed >= 0 ? [fixed] : Array.apply(null, Array(n)).map(function (_, i) { return i; });
    if (starts.length > 12) starts = starts.filter(function (_, i) { return i % Math.ceil(n / 12) === 0; }); // a long list: some starts
    var best = null, bestLen = Infinity;
    starts.forEach(function (s) {
      var t = nearest(s);
      // 2-opt: reverse t[i..j] while that shortens the walk (the distances are the same both ways)
      for (var improved = true, rounds = 0; improved && rounds < 100; rounds++) {
        improved = false;
        for (var i = fixed >= 0 ? 1 : 0; i < n - 1; i++) for (var j = i + 1; j < n; j++) {
          var before = i > 0 ? t[i - 1] : -1, after = j + 1 < n ? t[j + 1] : fixed >= 0 ? t[0] : -1;
          var delta = (before >= 0 ? d[before][t[j]] - d[before][t[i]] : 0) + (after >= 0 ? d[t[i]][after] - d[t[j]][after] : 0);
          if (delta < -1e-9) {
            for (var a = i, b = j; a < b; a++, b--) { var x = t[a]; t[a] = t[b]; t[b] = x; }
            improved = true;
          }
        }
      }
      var L = len(t);
      if (L < bestLen) { best = t; bestLen = L; }
    });
    return { order: best || [], length: bestLen === Infinity ? 0 : bestLen };
  }

  function plan(layout, stops, opts) {
    opts = opts || {};
    var g = grid(layout), n = stops.length;
    if (!n) return { order: [], legs: [], start: null, length: 0, unreachable: [] };
    var start = opts.start || counterStart(layout, g);
    var pts = stops.map(function (s) { return placeOf(s.unit, g.k); });
    if (start) pts.push(start);
    var cells = pts.map(function (p) { return freeNear(g, cellOf(g, p)); });
    var trees = cells.map(function (c) { return c >= 0 ? dijkstra(g, c) : null; });
    var m = pts.length, d = [], unreachable = [];
    for (var i = 0; i < m; i++) {
      d.push([]);
      for (var j = 0; j < m; j++) {
        var w = trees[i] && cells[j] >= 0 ? trees[i].dist[cells[j]] : Infinity;
        // walled off (a closed room, say): as the crow flies, made dearer
        d[i].push(w === Infinity ? 3 * Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) : w);
      }
    }
    for (i = 0; i < n; i++) {
      var some = start ? (trees[n] && cells[i] >= 0 && trees[n].dist[cells[i]] < Infinity) : true;
      if (!some || cells[i] < 0) unreachable.push(i);
    }
    var t = tour(d, m, start ? n : -1);
    var seq = t.order;
    if (start) { var at = seq.indexOf(n); seq = seq.slice(at + 1).concat(seq.slice(0, at)); }
    // the walk: (start ->) first stop -> ... -> last stop (the way back is not drawn)
    var legs = [], walk = start ? [n].concat(seq) : seq;
    for (i = 0; i + 1 < walk.length; i++) {
      var a = walk[i], b = walk[i + 1], tr = trees[a];
      if (tr && cells[b] >= 0 && tr.dist[cells[b]] < Infinity) legs.push(path(g, tr, cells[b], cells[a], pts[a], pts[b]));
      else legs.push([pts[a], pts[b]]);
    }
    return { order: seq, legs: legs, start: start, length: t.length, unreachable: unreachable };
  }

  return { plan: plan, standPoint: standPoint, scale: scale, _grid: grid, _tour: tour };
});
