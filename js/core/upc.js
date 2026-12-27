/* UPC-A, EAN-13 and Code 128 (GS1-128) reader for camera frames, in plain JS (no library, no download). Scan uses the
   browser's own BarcodeDetector when it works and this otherwise (PLAN-scan.md). It reads straight
   lines across the picture (rows, then columns, so a code held on its side also reads), in both
   directions, and returns only codes whose check digit is right. No DOM; also loads in Node.

   Code 128 is read because the FDA's bar code rule allows GS1-128 ("(01)" and the GTIN) on drug
   packages instead of a UPC. Its text comes back with each FNC1 after the first as "\x1d", like
   the browser's reader; Scan keeps only the GTIN, and only when it holds an NDC.

   decode(img, opts) -> [{ format: 'upc_a' | 'ean_13' | 'code_128', rawValue }]   img: ImageData-like {width, height, data RGBA}
   opts.lines: how many lines to try each way (default 24). */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.Alpha = root.Alpha || {}).upc = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Bar/space widths (in modules) of each digit's L code, which starts with a space. R codes are the
  // same widths starting with a bar; G codes are the L widths reversed.
  var L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map(function (s) {
    return s.split('').map(Number);
  });
  var G = L.map(function (w) { return w.slice().reverse(); });
  // EAN-13 first digit, from which of the six left digits are G (1) or L (0).
  var PARITY = ['000000', '001011', '001101', '001110', '010011', '011001', '011100', '010101', '010110', '011010'];

  // Code 128 symbols as bar/space widths (the ISO/IEC 15417 table; 103-105 start A/B/C, 106 stop).
  var C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 ' +
    '122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 ' +
    '322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 ' +
    '132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 ' +
    '332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 ' +
    '142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 ' +
    '212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 ' +
    '211214 211232 2331112').split(' ').map(function (w) { return w.split('').map(Number); });

  // The symbol best matching six runs (normalised to 11 modules); -1 if none is close.
  function c128Symbol(runs, at) {
    var tot = 0, k;
    for (k = 0; k < 6; k++) tot += runs[at + k];
    var best = -1, err = 1e9;
    for (var c = 0; c < 106; c++) {
      var e = 0;
      for (k = 0; k < 6; k++) e += Math.abs(runs[at + k] * 11 / tot - C128[c][k]);
      if (e < err) { err = e; best = c; }
    }
    return err <= 1.6 ? best : -1;
  }

  // Try a Code 128 whose start symbol begins at runs[i] (a bar). Returns its text or null.
  function read128At(runs, i) {
    if (i + 6 > runs.length) return null;
    var start = c128Symbol(runs, i);
    if (start < 103 || start > 105) return null;
    var m = 0, k;
    for (k = 0; k < 6; k++) m += runs[i + k];
    m /= 11;
    if (i > 0 && runs[i - 1] < 4 * m) return null;   // quiet zone (the picture's edge also counts)
    var codes = [start], at = i + 6;
    for (;;) {
      if (at + 7 > runs.length) return null;
      // the stop: 2331112, 13 modules
      var w = 0;
      for (k = 0; k < 7; k++) w += runs[at + k];
      var stopErr = 0;
      for (k = 0; k < 7; k++) stopErr += Math.abs(runs[at + k] * 13 / w - C128[106][k]);
      if (stopErr <= 1.6 && Math.abs(w / 13 / m - 1) < 0.35 && codes.length >= 3) break;
      var sw = 0;
      for (k = 0; k < 6; k++) sw += runs[at + k];
      if (Math.abs(sw / 11 / m - 1) > 0.35) return null;
      var c = c128Symbol(runs, at);
      if (c < 0 || c >= 103) return null;
      codes.push(c); at += 6;
      if (codes.length > 60) return null;
    }
    if (at + 7 < runs.length && runs[at + 7] < 4 * m) return null;
    var sum = codes[0];
    for (k = 1; k < codes.length - 1; k++) sum += codes[k] * k;
    if (sum % 103 !== codes[codes.length - 1]) return null;
    // text, by code set (A: control and upper case, B: printable, C: digit pairs)
    var set = start === 103 ? 'A' : start === 104 ? 'B' : 'C', out = '';
    for (k = 1; k < codes.length - 1; k++) {
      c = codes[k];
      if (c === 102) { if (k > 1) out += '\x1d'; continue; }   // FNC1: GS1 marker first, separator later
      if (set === 'C') {
        if (c < 100) out += (c < 10 ? '0' : '') + c;
        else if (c === 100) set = 'B'; else if (c === 101) set = 'A';
        continue;
      }
      if (c === 99) { set = 'C'; continue; }
      if (c === 100 && set === 'A') { set = 'B'; continue; }
      if (c === 101 && set === 'B') { set = 'A'; continue; }
      if (c >= 96) continue;   // shift, FNC2-4: not used on drug packages
      out += String.fromCharCode(set === 'B' ? c + 32 : c < 64 ? c + 32 : c - 64);
    }
    return out || null;
  }

  function checkOk(d13) {
    var s = 0;
    for (var i = 0; i < 12; i++) s += Number(d13[i]) * (i % 2 ? 3 : 1);
    return (10 - s % 10) % 10 === Number(d13[12]);
  }

  // The best digit for four run widths, from a table; returns [digit, error] (error 0 is perfect).
  function bestDigit(runs, at, table) {
    var tot = runs[at] + runs[at + 1] + runs[at + 2] + runs[at + 3], best = -1, err = 1e9;
    for (var d = 0; d < 10; d++) {
      var w = table[d], e = 0;
      for (var k = 0; k < 4; k++) e += Math.abs(runs[at + k] * 7 / tot - w[k]);
      if (e < err) { err = e; best = d; }
    }
    return [best, err];
  }

  // Try reading a code whose start guard is runs[i..i+2] (bar, space, bar). Returns 13 digits or null.
  var MAXERR = 1.5;   // per digit, in modules
  function readAt(runs, i) {
    if (i + 59 > runs.length) return null;
    var span = 0;
    for (var k = 0; k < 59; k++) span += runs[i + k];
    var m = span / 95;   // module width
    // the guards: bars and spaces of one module each, give or take
    function guard(at, n) { for (var j = 0; j < n; j++) if (Math.abs(runs[at + j] / m - 1) > 0.7) return false; return true; }
    if (!guard(i, 3) || !guard(i + 27, 5) || !guard(i + 56, 3)) return null;
    // a quiet zone before and after (at least 3 modules of space; the picture's edge also counts)
    if (i > 0 && runs[i - 1] < 3 * m) return null;
    if (i + 59 < runs.length && runs[i + 59] < 3 * m) return null;
    var digits = '', parity = '';
    for (var p = 0; p < 6; p++) {
      var a = bestDigit(runs, i + 3 + 4 * p, L), b = bestDigit(runs, i + 3 + 4 * p, G);
      var use = a[1] <= b[1] ? a : b;
      if (use[1] > MAXERR) return null;
      digits += use[0]; parity += a[1] <= b[1] ? '0' : '1';
    }
    for (p = 0; p < 6; p++) {
      var r = bestDigit(runs, i + 32 + 4 * p, L);
      if (r[1] > MAXERR) return null;
      digits += r[0];
    }
    var first = PARITY.indexOf(parity);
    if (first < 0) return null;
    var d13 = first + digits;
    return checkOk(d13) ? d13 : null;
  }

  // Runs of one line of grey values: [first is bar?, widths...]. Threshold: the middle of the local
  // darkest and lightest values, so uneven light across a bottle still reads.
  function runsOf(line, win) {
    // Darkest and lightest per block of half a window; each pixel looks at its block and the two
    // beside it (about one window), which costs one pass instead of one window per pixel.
    var n = line.length, bits = new Uint8Array(n), thr = new Float32Array(n), B = Math.max(4, win >> 1);
    var nb = Math.ceil(n / B), bl = new Uint8Array(nb).fill(255), bh = new Uint8Array(nb), x, k, v;
    for (x = 0; x < n; x++) { k = (x / B) | 0; v = line[x]; if (v < bl[k]) bl[k] = v; if (v > bh[k]) bh[k] = v; }
    for (x = 0; x < n; x++) {
      k = (x / B) | 0;
      var lo = bl[k], hi = bh[k];
      if (k > 0) { lo = Math.min(lo, bl[k - 1]); hi = Math.max(hi, bh[k - 1]); }
      if (k < nb - 1) { lo = Math.min(lo, bl[k + 1]); hi = Math.max(hi, bh[k + 1]); }
      thr[x] = (lo + hi) / 2;
      bits[x] = hi - lo < 24 ? 0 : (line[x] < thr[x] ? 1 : 0);   // flat: paper, not bars
    }
    // Edges where the grey crosses the threshold, placed between pixels by linear interpolation, so
    // run widths are not rounded to whole pixels (small codes have bars under 2 px wide).
    var runs = [], firstBar = bits[0] === 1, prev = 0;
    for (x = 1; x < n; x++) {
      if (bits[x] === bits[x - 1]) continue;
      var d0 = line[x - 1] - thr[x - 1], d1 = line[x] - thr[x], f = d0 === d1 ? 0.5 : d0 / (d0 - d1);
      var edge = x - 1 + Math.min(1, Math.max(0, f)) + 0.5;
      runs.push(edge - prev); prev = edge;
    }
    runs.push(n - prev);
    return { firstBar: firstBar, runs: runs };
  }

  function scanLine(line, win, out) {
    for (var dir = 0; dir < 2; dir++) {
      var r = runsOf(dir ? Array.prototype.slice.call(line).reverse() : line, win);
      // bars are runs at even index when the line starts with a bar
      for (var i = r.firstBar ? 0 : 1; i < r.runs.length; i += 2) {
        var d = readAt(r.runs, i);
        if (d) { out[d] = (out[d] || 0) + 1; i += 58; continue; }
        var t = read128At(r.runs, i);
        if (t) out['c' + t] = (out['c' + t] || 0) + 1;
      }
    }
  }

  // grey of one pixel (only the lines being read are converted)
  function px(d, i) { i *= 4; return (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; }

  function decode(img, opts) {
    var lines = (opts && opts.lines) || 24, w = img.width, h = img.height, d = img.data, seen = {};
    var row = new Uint8Array(w), col = new Uint8Array(h), k, x, y;
    var winR = Math.max(15, Math.round(w / 12)) | 1, winC = Math.max(15, Math.round(h / 12)) | 1;
    for (k = 0; k < lines; k++) {
      y = Math.floor((k + 0.5) * h / lines);
      for (x = 0; x < w; x++) row[x] = px(d, y * w + x);
      scanLine(row, winR, seen);
    }
    if (!Object.keys(seen).length) {
      for (k = 0; k < lines; k++) {
        x = Math.floor((k + 0.5) * w / lines);
        for (y = 0; y < h; y++) col[y] = px(d, y * w + x);
        scanLine(col, winC, seen);
      }
    }
    // the code read on the most lines first; a misread digit rarely passes the check digit, and
    // almost never on two lines
    return Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a]; }).map(function (d13) {
      if (d13[0] === 'c') return { format: 'code_128', rawValue: d13.slice(1), lines: seen[d13] };
      return d13[0] === '0' ? { format: 'upc_a', rawValue: d13.slice(1), lines: seen[d13] } : { format: 'ean_13', rawValue: d13, lines: seen[d13] };
    });
  }

  // The bars of a UPC-A (12 digits) as a string of 95 '1'/'0' modules: for tests and the self-test.
  function upcModules(d12) {
    var d13 = '0' + d12, out = '101';
    for (var p = 0; p < 6; p++) out += widthsToBits(L[Number(d13[1 + p])], '0');
    out += '01010';
    for (p = 0; p < 6; p++) out += widthsToBits(L[Number(d13[7 + p])], '1');
    return out + '101';
  }
  function widthsToBits(w, startBit) {
    var s = '', b = startBit;
    for (var k = 0; k < w.length; k++) { for (var j = 0; j < w[k]; j++) s += b; b = b === '1' ? '0' : '1'; }
    return s;
  }

  // The bars of a GS1-128 holding (01) and a GTIN-14, in code set C: for tests.
  function gs1Modules(gtin14) {
    var codes = [105, 102], d = '01' + gtin14, k;
    for (k = 0; k < d.length; k += 2) codes.push(Number(d.slice(k, k + 2)));
    var sum = codes[0];
    for (k = 1; k < codes.length; k++) sum += codes[k] * k;
    codes.push(sum % 103, 106);
    return codes.map(function (c) { return widthsToBits(C128[c], '1'); }).join('');
  }

  return { decode: decode, upcModules: upcModules, gs1Modules: gs1Modules, checkOk: checkOk };
});
