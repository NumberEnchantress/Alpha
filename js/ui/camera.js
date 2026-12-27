/* Camera screen: one dialog with modes. Count and Scan work; Identify is coming (PLAN-scan.md,
   PLAN-camera.md). Scan reads the bottle's barcode (UPC-A, GS1-128 or GS1 DataMatrix) with the browser's own BarcodeDetector when it
   passes a self-test, and with js/core/upc.js otherwise; only drug-package codes (a US drug UPC, or a
   GS1 DataMatrix's GTIN holding one) are kept, anything else is dropped unread. Frames live in memory only, one at a time: nothing is saved, logged or sent, and the
   camera stops when the screen closes. The count is an aid ("counted N, check it"); it never feeds a
   fill or a record. */
(function (Alpha) {
  'use strict';
  var dlg = document.getElementById('camera'), built = false;
  var session = 0, said = '', stream = null, video = null, view = null, work = null, raf = 0, last = 0, frozen = false, result = null, recent = [];
  var MAX = 480, EVERY = 250;   // work size (longest side, px) and ms between counts
  var SCAN_MAX = 1280, SCAN_EVERY = 150;   // the same for Scan: barcodes need the detail
  var mode = 'count', native = null, testing = null, testedAt = 0, busy = false, lastCode = '', hits = 0, torch = false;
  var TIPS = {
    count: 'The grey tray works for every pill colour; white pills on clear plastic over white are counted with less confidence. Even light, one layer, ' +
      'and the tray filling the edges of the picture. Outlined in red: check these.',
    scan: 'Hold the barcode on the stock bottle (the stripes, or the small square code) close, so it fills the middle of the picture. ' +
      'Codes that are not drug-package codes, such as on patient labels, are ignored and not shown. Nothing is saved.'
  };

  function $(sel) { return dlg.querySelector(sel); }

  function build() {
    dlg.innerHTML =
      '<h2 id="camera-title">Camera</h2>' +
      '<div class="cam-modes" role="radiogroup" aria-label="Mode">' +
      '<label><input type="radio" name="cam-mode" value="count" checked> Count pills</label>' +
      '<label><input type="radio" name="cam-mode" value="scan"> Scan code</label>' +
      '<label class="cam-soon"><input type="radio" name="cam-mode" value="identify" disabled> Identify pill <span>(coming)</span></label>' +
      '</div>' +
      '<div class="cam-stage"><canvas class="cam-view" role="img" aria-label="Camera view with each counted pill outlined"></canvas>' +
      '<p class="cam-msg" hidden></p></div>' +
      '<p class="cam-count" aria-live="polite"></p>' +
      '<p class="cam-tip"></p>' +
      '<div class="dialog-actions"><button type="button" class="btn" data-act="light" aria-pressed="false" hidden>Light</button> ' +
      '<button type="button" class="btn" data-act="freeze" aria-pressed="false">Freeze</button> ' +
      '<button type="button" class="btn" data-act="close">Close</button></div>';
    view = $('.cam-view');
    work = document.createElement('canvas');
    video = document.createElement('video'); video.muted = true; video.playsInline = true; video.setAttribute('playsinline', '');
    $('[data-act=close]').addEventListener('click', function () { dlg.close(); });
    $('[data-act=freeze]').addEventListener('click', toggleFreeze);
    $('[data-act=light]').addEventListener('click', function () { setTorch(!torch); });
    $('.cam-modes').addEventListener('change', function (e) { if (e.target.name === 'cam-mode') setMode(e.target.value); });
    dlg.addEventListener('close', stop);
    built = true;
  }

  function say(msg) { var m = $('.cam-msg'); m.textContent = msg || ''; m.hidden = !msg; }

  function open() {
    if (!built) build();
    if (stream || raf) stop();   // a running camera is let go first, so no stream is left live (2026-12-26)
    var saved = null;
    try { saved = localStorage.getItem('alpha.camMode'); } catch (e) { /* storage off: Count */ }
    var mine = ++session;   // a later open or a close makes this one stale
    setMode(saved === 'scan' ? 'scan' : 'count', true);
    $('.cam-count').textContent = 'Starting the camera…';
    if (!dlg.open) dlg.showModal();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('.cam-count').textContent = '';
      return say('This browser gives no camera here. The camera needs the page on https or localhost.');
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then(function (s) {
        if (mine !== session || !dlg.open) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s; video.srcObject = s;
        tune(s);
        return video.play().then(function () { raf = requestAnimationFrame(tick); });
      })
      .catch(function (e) {
        if (mine !== session) return;
        $('.cam-count').textContent = '';
        say(e && e.name === 'NotAllowedError' ? 'Camera permission was refused. Allow it in the browser to count.' :
          e && e.name === 'NotFoundError' ? 'No camera was found.' : 'The camera could not start (' + (e && e.name || 'error') + ').');
      });
  }

  function stop() {
    session++;
    cancelAnimationFrame(raf); raf = 0;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null; if (video) video.srcObject = null;
    // drop the last frame: nothing of it stays
    [view, work].forEach(function (c) { if (c) { c.width = 1; c.height = 1; } });
    result = null; recent = []; busy = false; lastCode = ''; hits = 0; torch = false;
  }

  // Count or Scan. `quiet`: on open, without saving the choice again.
  function setMode(m, quiet) {
    mode = m;
    if (!quiet) try { localStorage.setItem('alpha.camMode', m); } catch (e) { /* not kept */ }
    var r = $('input[name=cam-mode][value=' + m + ']'); if (r) r.checked = true;
    frozen = false; result = null; recent = []; said = ''; lastCode = ''; hits = 0;
    var f = $('[data-act=freeze]');
    f.hidden = m === 'scan'; f.textContent = 'Freeze'; f.setAttribute('aria-pressed', 'false');
    $('.cam-tip').textContent = TIPS[m];
    $('.cam-view').setAttribute('aria-label', m === 'scan' ? 'Camera view for reading a barcode' : 'Camera view with each counted pill outlined');
    say('');
    if (stream) $('.cam-count').textContent = m === 'scan' ? 'Looking for a barcode…' : '';
    if (m === 'scan') selfTest();
  }

  // The browser's BarcodeDetector, if it really reads: on Android it needs a Google Play services
  // module, and without it detect() finds nothing rather than failing. So it must read a UPC drawn
  // here before it is trusted; until then, and if it fails, js/core/upc.js reads.
  // The phone's own light (if the camera has one) and continuous focus (labels are read close up).
  function tune(s) {
    var t = s.getVideoTracks && s.getVideoTracks()[0], caps = {};
    try { caps = (t && t.getCapabilities && t.getCapabilities()) || {}; } catch (e) { /* none */ }
    var b = $('[data-act=light]');
    torch = false; b.hidden = !caps.torch; b.setAttribute('aria-pressed', 'false'); b.textContent = 'Light';
    if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) {
      t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () { /* keeps its own */ });
    }
  }
  function setTorch(on) {
    var t = stream && stream.getVideoTracks()[0], b = $('[data-act=light]');
    if (!t) return;
    t.applyConstraints({ advanced: [{ torch: on }] }).then(function () {
      torch = on; b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Light off' : 'Light';
    }, function () { b.hidden = true; });
  }

  // A failed test is tried again on a later open (after half a minute): on a phone the reader's
  // module may still have been downloading the first time.
  function selfTest() {
    if (native === false && !testing && Date.now() - testedAt > 30000) native = null;
    if (native !== null || testing || !('BarcodeDetector' in window)) return;
    testedAt = Date.now();
    testing = Promise.resolve().then(function () { return BarcodeDetector.getSupportedFormats(); }).then(function (have) {
      var want = ['data_matrix', 'upc_a', 'ean_13', 'code_128'].filter(function (f) { return have.indexOf(f) >= 0; });
      if (want.indexOf('upc_a') < 0 && want.indexOf('ean_13') < 0) return false;
      var det = new BarcodeDetector({ formats: want }), code = Alpha.ndc.upcFor('9999900101');
      var bits = Alpha.upc.upcModules(code), c = document.createElement('canvas'), m = 3;
      c.width = (95 + 24) * m; c.height = 120;
      var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
      for (var i = 0; i < 95; i++) if (bits[i] === '1') x.fillRect((12 + i) * m, 10, m, 100);
      return det.detect(c).then(function (r) {
        return r.some(function (b) { return toUpc(b) === code; }) ? det : false;
      });
    }).then(function (d) { native = d; testing = null; }, function () { native = false; testing = null; });
  }

  // The 12-digit drug UPC a detected code holds, or null (then it is dropped unread).
  function toUpc(b) {
    var raw = String(b.rawValue || ''), u = null;
    if (b.format === 'upc_a' && /^\d{12}$/.test(raw)) u = raw;
    else if (b.format === 'ean_13' && /^0\d{12}$/.test(raw)) u = raw.slice(1);
    else if (b.format === 'data_matrix' || b.format === 'code_128') {
      // GS1 (a DataMatrix, or GS1-128): an optional symbology mark and FNC1, then (01) and the
      // GTIN-14. Only the GTIN is read; lot and expiry after it are not looked at.
      var s = raw.replace(/^\](d2|C1)/, '').replace(/^\x1d/, ''), g = /^01(\d{14})/.exec(s) || /^\(01\)(\d{14})/.exec(s);
      if (g && g[1].slice(0, 2) === '00') u = g[1].slice(2);
    }
    return u && Alpha.ndc.fromUpc(u) ? u : null;
  }

  function scanTick(now) {
    if (busy || now - last < SCAN_EVERY) return;
    last = now;
    var k = Math.min(1, SCAN_MAX / Math.max(video.videoWidth, video.videoHeight));
    var w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    if (work.width !== w || work.height !== h) { work.width = view.width = w; work.height = view.height = h; }
    var wx = work.getContext('2d', { willReadFrequently: true });
    wx.drawImage(video, 0, 0, w, h);
    var vx = view.getContext('2d');
    vx.drawImage(work, 0, 0);
    vx.strokeStyle = 'rgba(255,60,60,.8)'; vx.lineWidth = Math.max(2, h / 240);
    vx.beginPath(); vx.moveTo(w * 0.1, h / 2); vx.lineTo(w * 0.9, h / 2); vx.stroke();
    var own = function () {
      try { return Alpha.upc.decode(wx.getImageData(0, 0, w, h)); }
      catch (e) { failed(e, 'Reading'); return null; }   // as in Count: stop, with a message, not an error every frame
    };
    if (!native) return found(own());
    var mine = session;
    busy = true;
    native.detect(work).then(function (r) {
      busy = false;
      if (mine === session && mode === 'scan') found(r.length ? r : own());
    }, function () { busy = false; native = false; });
  }

  // A code read the same on two frames in a row is taken: the screen closes and the search opens it.
  function found(list) {
    if (!list) return;
    var code = null, other = false;
    list.forEach(function (b) { var u = toUpc(b); if (u) code = code || u; else other = true; });
    if (!code) {
      lastCode = ''; hits = 0;
      var text = other ? 'That code is not a drug-package code, so it was ignored. Try the barcode on the stock bottle.' : 'Looking for a barcode…';
      if (text !== said) { said = text; $('.cam-count').textContent = text; }
      return;
    }
    hits = code === lastCode ? hits + 1 : 1; lastCode = code;
    if (hits < 2) return;
    dlg.close();
    var q = document.getElementById('q');
    if (q) { q.value = code; q.dispatchEvent(new Event('input', { bubbles: true })); }
  }

  // Stop counting or reading rather than fail on every frame; the picture stays until the screen is closed.
  function failed(e, what) {
    cancelAnimationFrame(raf); raf = 0; result = null; recent = [];
    $('.cam-count').textContent = '';
    say(what + ' stopped: something went wrong (' + (e && e.name || 'error') + '). Close and open the camera to try again.');
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (mode === 'scan') { if (video.videoWidth) scanTick(now); return; }
    if (frozen || !video.videoWidth || now - last < EVERY) return;
    last = now;
    var k = Math.min(1, MAX / Math.max(video.videoWidth, video.videoHeight));
    var w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    if (work.width !== w || work.height !== h) { work.width = view.width = w; work.height = view.height = h; }
    var wx = work.getContext('2d', { willReadFrequently: true });
    wx.drawImage(video, 0, 0, w, h);
    try { result = Alpha.pillcount.count(wx.getImageData(0, 0, w, h)); }
    catch (e) { return failed(e, 'Counting'); }
    recent.push(result.count); if (recent.length > 5) recent.shift();
    draw();
  }

  function draw() {
    var vx = view.getContext('2d'), css = getComputedStyle(document.documentElement);
    vx.drawImage(work, 0, 0);
    if (!result) return;
    var ok = css.getPropertyValue('--accent').trim() || '#0b4f9c', bad = css.getPropertyValue('--danger-line').trim() || '#a00018';
    vx.lineWidth = 2; vx.font = 'bold 13px system-ui, sans-serif'; vx.textAlign = 'center'; vx.textBaseline = 'middle';
    result.blobs.forEach(function (b) {
      vx.strokeStyle = b.flag || result.unclear ? bad : ok;
      vx.setLineDash(b.flag ? [4, 3] : []);
      vx.strokeRect(b.x0 - 1.5, b.y0 - 1.5, b.x1 - b.x0 + 3, b.y1 - b.y0 + 3);
      if (b.n > 1 || b.flag) {
        var label = (b.n > 1 ? b.n : '') + (b.flag ? '?' : '');
        vx.fillStyle = '#000'; vx.fillRect(b.cx - 11, b.cy - 9, 22, 18);
        vx.fillStyle = '#fff'; vx.fillText(label, b.cx, b.cy);
      }
    });
    vx.setLineDash([]);
    var steady = recent.length >= 5 && recent.every(function (c) { return c === recent[0]; });
    var n = result.count;
    var text = n === 0 ? 'No pills found. Is the tray filling the picture?' :
      'Counted ' + n + ', check it.' + (result.flagged ? ' ' + result.flagged + ' place' + (result.flagged > 1 ? 's' : '') + ' to check (red).' : '') +
      (result.unclear && n ? ' Low confidence: the pills look a lot like the tray, so check this count closely.' : '') +
      (frozen ? ' (frozen)' : steady ? ' Steady.' : '');
    if (text !== said) { said = text; $('.cam-count').textContent = text; }
  }

  function toggleFreeze() {
    frozen = !frozen;
    var b = $('[data-act=freeze]');
    b.textContent = frozen ? 'Resume' : 'Freeze'; b.setAttribute('aria-pressed', String(frozen));
    if (result) draw();
  }

  Alpha.camera = { open: open, close: function () { if (dlg.open) dlg.close(); } };
})(window.Alpha = window.Alpha || {});
