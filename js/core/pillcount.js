/* Pill counting from one camera frame. No DOM, no libraries; also loads in Node.
 *
 * For a tray holding one product (all pills alike), single layer, on a tray colour that contrasts with
 * the pills, framed so the tray fills the frame's edges:
 *   1. tray colour = median of the frame's border pixels; each pixel's colour distance from it;
 *      Otsu threshold on that distance (so light or dark pills on any contrasting tray work)
 *   2. a 3x3 opening drops specks; connected blobs (4-neighbour)
 *   3. one-pill area = median area of the convex blobs (solidity >= SOLID): touching pills make
 *      non-convex blobs, so they don't skew it
 *   4. each blob: pills = round(area / one-pill area), cross-checked against the number of peaks
 *      (h-maxima) of its distance transform. A blob is flagged when the two disagree, when the ratio is
 *      near a half, or when it touches the frame edge (a pill may be cut off)
 * The result is advice ("counted N, check it"): nothing here decides a fill.
 * Frames are read and dropped; nothing is kept.
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.Alpha = root.Alpha || {}).pillcount = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SOLID = 0.93;        // a blob at least this convex is taken as one pill when sizing
  var MIN_CONTRAST = 24;   // colour distance below which nothing counts as a pill
  var UNCLEAR = 0.8;       // median blob solidity below this: the frame shows edges/shadows, not pills

  function median(a) {
    if (!a.length) return 0;
    var s = a.slice().sort(function (x, y) { return x - y; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // median of each channel over a border band `b` pixels wide
  function borderColour(d, w, h, b) {
    var hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)], n = 0;
    for (var y = 0; y < h; y++) {
      var edgeRow = y < b || y >= h - b;
      for (var x = 0; x < w; x++) {
        if (!edgeRow && x >= b && x < w - b) { x = w - b - 1; continue; }
        var i = (y * w + x) * 4;
        hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; n++;
      }
    }
    return hist.map(function (hh) {
      var half = n / 2, acc = 0;
      for (var v = 0; v < 256; v++) { acc += hh[v]; if (acc >= half) return v; }
      return 255;
    });
  }

  function otsu(hist, total) {
    var sum = 0, v;
    for (v = 0; v < 256; v++) sum += v * hist[v];
    var sumB = 0, wB = 0, best = 0, t = 0;
    for (v = 0; v < 256; v++) {
      wB += hist[v]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += v * hist[v];
      var mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; t = v; }
    }
    return t;
  }

  function erode(m, w, h) {
    var o = new Uint8Array(m.length);
    for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) {
      var i = y * w + x;
      if (m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] && m[i - w - 1] && m[i - w + 1] && m[i + w - 1] && m[i + w + 1]) o[i] = 1;
    }
    return o;
  }
  function dilate(m, w, h) {
    var o = new Uint8Array(m.length);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var i = y * w + x;
      if (!m[i]) continue;
      for (var dy = -1; dy <= 1; dy++) {
        var yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (var dx = -1; dx <= 1; dx++) { var xx = x + dx; if (xx >= 0 && xx < w) o[yy * w + xx] = 1; }
      }
    }
    return o;
  }

  // convex hull (monotone chain) area of points [x0,y0,x1,y1,...]
  function hullArea(pts) {
    var p = [];
    for (var i = 0; i < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
    p.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    if (p.length < 3) return 0;
    var cross = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); };
    var lo = [], up = [], k;
    for (k = 0; k < p.length; k++) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p[k]) <= 0) lo.pop(); lo.push(p[k]); }
    for (k = p.length - 1; k >= 0; k--) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p[k]) <= 0) up.pop(); up.push(p[k]); }
    var hull = lo.slice(0, -1).concat(up.slice(0, -1)), a = 0;
    for (k = 0; k < hull.length; k++) { var q = hull[k], r = hull[(k + 1) % hull.length]; a += q[0] * r[1] - r[0] * q[1]; }
    return Math.abs(a) / 2;
  }

  // chamfer (3-4) distance transform of one blob inside its box; returns Float32 distances in pixels
  function distBox(labels, w, id, x0, y0, bw, bh) {
    var INF = 1e9, d = new Float32Array(bw * bh), x, y, i;
    for (y = 0; y < bh; y++) for (x = 0; x < bw; x++) d[y * bw + x] = labels[(y0 + y) * w + x0 + x] === id ? INF : 0;
    var at = function (xx, yy) { return xx < 0 || yy < 0 || xx >= bw || yy >= bh ? 0 : d[yy * bw + xx]; };
    for (y = 0; y < bh; y++) for (x = 0; x < bw; x++) {
      i = y * bw + x; if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
    for (y = bh - 1; y >= 0; y--) for (x = bw - 1; x >= 0; x--) {
      i = y * bw + x; if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
    for (i = 0; i < d.length; i++) d[i] /= 3;
    return d;
  }

  // number of h-maxima: peaks that stand at least h above any saddle joining them to a higher peak
  function countPeaks(d, bw, bh, h, minHeight) {
    var order = [], i;
    for (i = 0; i < d.length; i++) if (d[i] >= minHeight) order.push(i);
    order.sort(function (a, b) { return d[b] - d[a]; });
    var owner = new Int32Array(d.length).fill(-1), peaks = 0, stack = [];
    for (var k = 0; k < order.length; k++) {
      var s = order[k]; if (owner[s] !== -1) continue;
      var floor = d[s] - h, hitsOther = false, seen = [s];
      owner[s] = -2; stack.length = 0; stack.push(s);
      while (stack.length) {
        var p = stack.pop(), px = p % bw, py = (p / bw) | 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
          var q = ny * bw + nx; if (d[q] < floor) continue;
          if (owner[q] >= 0) { hitsOther = true; continue; }
          if (owner[q] === -2) continue;
          owner[q] = -2; seen.push(q); stack.push(q);
        }
      }
      var mark = hitsOther ? -3 : peaks;
      for (var j = 0; j < seen.length; j++) owner[seen[j]] = mark;
      if (!hitsOther) peaks++;
    }
    return peaks;
  }

  /* img: { data: RGBA bytes, width, height }. opts.minArea: smallest blob kept (pixels).
   * Returns { count, flagged, unclear (true: low confidence, pills and tray look alike; still counted), outlines, singleArea, tray: [r,g,b], threshold, blobs: [{ x0,y0,x1,y1, cx,cy, area,
   *   ratio, n, peaks, solidity, edge, flag }] } */
  // per-pixel tray colour [r,g,b,...]: mean of the non-pill pixels in each cell of a GxG grid,
  // bilinear between cell centres. Cells with too little tray fall back to the border colour.
  function localTray(d, w, h, tray) {
    // per cell: the mean of the pixels that read as tray on a first, global pass. Where too little of a
    // cell reads as tray (strong uneven light, e.g. a bright corner), the cell's median is used instead.
    var G = 8, cw = w / G, ch = h / G, N = w * h, i, x, y, k;
    var sum = new Float64Array(G * G * 3), cnt = new Float64Array(G * G), all = new Uint32Array(G * G);
    var hist = new Uint32Array(G * G * 3 * 256), dh = new Uint32Array(256), dist = new Uint8Array(N);
    for (i = 0; i < N; i++) {
      var r = d[i * 4] - tray[0], g = d[i * 4 + 1] - tray[1], b = d[i * 4 + 2] - tray[2];
      dist[i] = Math.min(255, Math.round(Math.sqrt(r * r + g * g + b * b))); dh[dist[i]]++;
    }
    var t = Math.max(otsu(dh, N), MIN_CONTRAST) * 0.7;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      var c = Math.min(G - 1, (y / ch) | 0) * G + Math.min(G - 1, (x / cw) | 0);
      for (k = 0; k < 3; k++) hist[(c * 3 + k) * 256 + d[i * 4 + k]]++;
      all[c]++;
      if (dist[i] > t) continue;
      sum[c * 3] += d[i * 4]; sum[c * 3 + 1] += d[i * 4 + 1]; sum[c * 3 + 2] += d[i * 4 + 2]; cnt[c]++;
    }
    var cell = new Float64Array(G * G * 3);
    for (var c2 = 0; c2 < G * G; c2++) for (k = 0; k < 3; k++) {
      if (cnt[c2] > all[c2] * 0.1) { cell[c2 * 3 + k] = sum[c2 * 3 + k] / cnt[c2]; continue; }
      if (all[c2] < 16) { cell[c2 * 3 + k] = tray[k]; continue; }
      var half = all[c2] / 2, acc = 0, base = (c2 * 3 + k) * 256, v = 0;
      for (; v < 256; v++) { acc += hist[base + v]; if (acc >= half) break; }
      cell[c2 * 3 + k] = v;
    }
    var out = new Float32Array(N * 3);
    for (y = 0; y < h; y++) {
      var fy = Math.min(G - 1, Math.max(0, y / ch - 0.5)), y0 = Math.floor(fy), y1 = Math.min(G - 1, y0 + 1), ty = fy - y0;
      for (x = 0; x < w; x++) {
        var fx = Math.min(G - 1, Math.max(0, x / cw - 0.5)), x0 = Math.floor(fx), x1 = Math.min(G - 1, x0 + 1), tx = fx - x0;
        for (k = 0; k < 3; k++) {
          var top = cell[(y0 * G + x0) * 3 + k] * (1 - tx) + cell[(y0 * G + x1) * 3 + k] * tx;
          var bot = cell[(y1 * G + x0) * 3 + k] * (1 - tx) + cell[(y1 * G + x1) * 3 + k] * tx;
          out[(y * w + x) * 3 + k] = top * (1 - ty) + bot * ty;
        }
      }
    }
    return out;
  }

  // pills from their outlines: brightness edges (Sobel), Otsu on edge strength, closed by dilating,
  // holes filled (anything not reachable from the frame edge through non-edge pixels), then eroded back
  function edgeMask(d, w, h) {
    var N = w * h, L = new Float32Array(N), g = new Uint8Array(N), hist = new Uint32Array(256), i, x, y;
    for (i = 0; i < N; i++) L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
      i = y * w + x;
      var gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1];
      var gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
      var v = Math.min(255, Math.round(Math.sqrt(gx * gx + gy * gy) / 4));
      g[i] = v; hist[v]++;
    }
    var t = Math.max(otsu(hist, N), 6), m = new Uint8Array(N);
    for (i = 0; i < N; i++) m[i] = g[i] > t ? 1 : 0;
    m = dilate(m, w, h);
    // flood the background from the frame edge; what it can't reach is inside an outline
    var out = new Uint8Array(N), st = [];
    for (x = 0; x < w; x++) { st.push(x, (h - 1) * w + x); }
    for (y = 0; y < h; y++) { st.push(y * w, y * w + w - 1); }
    while (st.length) {
      var p = st.pop(); if (out[p] || m[p]) continue; out[p] = 1;
      var px = p % w;
      if (px > 0) st.push(p - 1); if (px < w - 1) st.push(p + 1); if (p >= w) st.push(p - w); if (p < N - w) st.push(p + w);
    }
    // enclosed areas: a pill's inside is filled; the small gaps between touching pills (well under a
    // pill's inside) are left open, so they don't add area to a clump
    var lab = new Int32Array(N), sizes = [0], k = 0;
    for (i = 0; i < N; i++) {
      if (out[i] || m[i] || lab[i]) continue;
      k++; var n = 0; st.length = 0; st.push(i); lab[i] = k;
      while (st.length) {
        var q = st.pop(), qx = q % w; n++;
        var nb = [qx > 0 ? q - 1 : -1, qx < w - 1 ? q + 1 : -1, q >= w ? q - w : -1, q < N - w ? q + w : -1];
        for (var j = 0; j < 4; j++) { var z = nb[j]; if (z >= 0 && !out[z] && !m[z] && !lab[z]) { lab[z] = k; st.push(z); } }
      }
      sizes.push(n);
    }
    var big = median(sizes.slice(1)) * 0.35;
    for (i = 0; i < N; i++) m[i] = m[i] || (lab[i] && sizes[lab[i]] >= big) ? 1 : 0;
    for (i = 0; i < N; i++) if (lab[i] && sizes[lab[i]] < big) m[i] = 0;
    return erode(erode(m, w, h), w, h);
  }

  // blobs from a 0/1 mask: area, box, centre, frame-edge contact, solidity
  function blobsOf(m, w, h, minArea) {
    var N = w * h, labels = new Int32Array(N), blobs = [], stack = [], i, x, y;
    for (i = 0; i < N; i++) {
      if (!m[i] || labels[i]) continue;
      var id = blobs.length + 1, area = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, edge = false, corners = [];
      labels[i] = id; stack.length = 0; stack.push(i);
      while (stack.length) {
        var p = stack.pop(); x = p % w; y = (p / w) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
        var boundary = false;
        if (x > 0 && m[p - 1]) { if (!labels[p - 1]) { labels[p - 1] = id; stack.push(p - 1); } } else boundary = true;
        if (x < w - 1 && m[p + 1]) { if (!labels[p + 1]) { labels[p + 1] = id; stack.push(p + 1); } } else boundary = true;
        if (y > 0 && m[p - w]) { if (!labels[p - w]) { labels[p - w] = id; stack.push(p - w); } } else boundary = true;
        if (y < h - 1 && m[p + w]) { if (!labels[p + w]) { labels[p + w] = id; stack.push(p + w); } } else boundary = true;
        if (boundary) corners.push(x, y, x + 1, y, x, y + 1, x + 1, y + 1);
      }
      if (area < minArea) continue;
      blobs.push({ id: id, x0: x0, y0: y0, x1: x1, y1: y1, cx: sx / area, cy: sy / area, area: area, edge: edge,
        solidity: area / Math.max(area, hullArea(corners)) });
    }
    return { labels: labels, blobs: blobs };
  }

  function maskFrom(dist, N, w, h) {
    var hist = new Uint32Array(256), i;
    for (i = 0; i < N; i++) hist[dist[i]]++;
    var t = Math.max(otsu(hist, N), MIN_CONTRAST), m = new Uint8Array(N);
    for (i = 0; i < N; i++) m[i] = dist[i] > t ? 1 : 0;
    return { m: dilate(erode(m, w, h), w, h), t: t };
  }

  /* img: { data: RGBA bytes, width, height }. opts.minArea: smallest blob kept (pixels).
   * Returns { count, flagged, singleArea, tray: [r,g,b], threshold, shadowsIgnored, blobs: [{ x0,y0,x1,y1,
   *   cx,cy, area, ratio, n, peaks, solidity, edge, flag }] } */
  function count(img, opts) {
    opts = opts || {};
    var w = img.width, h = img.height, d = img.data, N = w * h, i;
    var tray = borderColour(d, w, h, Math.max(2, Math.round(Math.min(w, h) * 0.01)));
    // uneven light: a first pass finds the pills, then the tray colour is re-measured per cell of a
    // coarse grid from the pixels that aren't pill, and blended across the frame
    var local = localTray(d, w, h, tray);
    var tl = tray[0] + tray[1] + tray[2] || 1;
    // two readings of the frame: every colour difference, and the same with shadows (darker copies of
    // the tray colour) treated as tray. The one whose blobs are more pill-like (more convex) wins.
    var dist = new Uint8Array(N), noShadow = new Uint8Array(N), shadowy = 0;
    for (i = 0; i < N; i++) {
      var R0 = d[i * 4], G0 = d[i * 4 + 1], B0 = d[i * 4 + 2];
      var lr = local[i * 3], lg = local[i * 3 + 1], lb = local[i * 3 + 2];
      var r = R0 - lr, g = G0 - lg, b = B0 - lb;
      var v = Math.min(255, Math.round(Math.sqrt(r * r + g * g + b * b)));
      dist[i] = noShadow[i] = v;
      var k = (R0 + G0 + B0) / ((lr + lg + lb) || tl);
      if (k > 0.3 && k < 0.95) {
        var er = R0 - k * lr, eg = G0 - k * lg, eb = B0 - k * lb;
        if (er * er + eg * eg + eb * eb < 14 * 14) { noShadow[i] = 0; shadowy++; }
      }
    }
    var minArea = opts.minArea || Math.max(12, Math.round(N * 0.00015));
    var A = maskFrom(dist, N, w, h), segA = blobsOf(A.m, w, h, minArea), pick = segA, t = A.t, ignored = false;
    if (shadowy > N * 0.002) {
      var B = maskFrom(noShadow, N, w, h), segB = blobsOf(B.m, w, h, minArea);
      var sol = function (s) { return median(s.blobs.map(function (bl) { return bl.solidity; })); };
      if (segB.blobs.length && sol(segB) > sol(segA) + 0.02) { pick = segB; t = B.t; ignored = true; }
    }
    // third reading, for pills that look like the tray (white on white): their outlines. Edges (Sobel on
    // brightness), joined up, holes filled. Used when its blobs are more pill-like than the others'.
    var sol2 = function (s) { return median(s.blobs.map(function (bl) { return bl.solidity; })); };
    var edgy = false;
    if (pick.blobs.length && sol2(pick) < 0.85) {   // (an empty tray stays empty: edges of noise are not pills)
      var segC = blobsOf(edgeMask(d, w, h), w, h, minArea);
      if (segC.blobs.length && sol2(segC) > sol2(pick) + 0.05) { pick = segC; edgy = true; }
    }
    var labels = pick.labels, blobs = pick.blobs;

    var convex = blobs.filter(function (bl) { return bl.solidity >= SOLID && !bl.edge; });
    var single = median((convex.length ? convex : blobs).map(function (bl) { return bl.area; }));
    // inscribed radius of one pill, from the convex blobs' distance transforms (a few are enough)
    var rIn = 0;
    if (single) {
      rIn = median((convex.length ? convex : blobs).slice(0, 15).map(function (bl) {
        var bw = bl.x1 - bl.x0 + 1, bh = bl.y1 - bl.y0 + 1, dd = distBox(labels, w, bl.id, bl.x0, bl.y0, bw, bh), mx = 0;
        for (var j = 0; j < dd.length; j++) if (dd[j] > mx) mx = dd[j];
        return mx;
      }));
    }

    var total = 0, flagged = 0;
    blobs.forEach(function (bl) {
      bl.ratio = single ? bl.area / single : 1;
      bl.n = Math.max(1, Math.round(bl.ratio));
      bl.peaks = bl.n;
      if (bl.ratio >= 1.4 && rIn) {
        var bw = bl.x1 - bl.x0 + 1, bh = bl.y1 - bl.y0 + 1;
        bl.peaks = countPeaks(distBox(labels, w, bl.id, bl.x0, bl.y0, bw, bh), bw, bh, 0.3 * rIn, 0.5 * rIn);
      }
      var frac = Math.abs(bl.ratio - Math.round(bl.ratio));
      bl.flag = bl.edge ? 'edge' : bl.peaks !== bl.n ? 'peaks' : (bl.ratio >= 0.6 && frac > 0.3) ? 'size' : '';
      if (bl.ratio < 0.6 && !bl.edge) bl.flag = 'small';
      total += bl.n;
      if (bl.flag) flagged++;
      delete bl.id;
    });
    // When the pills barely differ from the tray (white pills on clear plastic over white), what is found
    // is mostly edges and shadows: crescents, not pill shapes. Then no count is given at all.
    var shapes = median(blobs.map(function (bl) { return bl.solidity; }));
    // low confidence: the shapes found aren't pill-like, or only the outline reading could find them.
    // A count is always given; this only adds a warning.
    var unclear = blobs.length > 0 && (shapes < UNCLEAR || edgy);
    return { count: total, flagged: flagged, unclear: unclear, outlines: edgy, singleArea: single, tray: tray, threshold: t, shadowsIgnored: ignored, blobs: blobs };
  }

  return { count: count, _otsu: otsu, _hullArea: hullArea };
});
