/* Camera screen: one dialog with modes. Count works now; Scan and Identify are coming (PLAN-scan.md,
   PLAN-camera.md). Frames live in memory only, one at a time: nothing is saved, logged or sent, and the
   camera stops when the screen closes. The count is an aid ("counted N, check it"); it never feeds a
   fill or a record. */
(function (Alpha) {
  'use strict';
  var dlg = document.getElementById('camera'), built = false;
  var session = 0, said = '', stream = null, video = null, view = null, work = null, raf = 0, last = 0, frozen = false, result = null, recent = [];
  var MAX = 480, EVERY = 250;   // work size (longest side, px) and ms between counts

  function $(sel) { return dlg.querySelector(sel); }

  function build() {
    dlg.innerHTML =
      '<h2 id="camera-title">Camera</h2>' +
      '<div class="cam-modes" role="radiogroup" aria-label="Mode">' +
      '<label><input type="radio" name="cam-mode" value="count" checked> Count pills</label>' +
      '<label class="cam-soon"><input type="radio" name="cam-mode" value="scan" disabled> Scan code <span>(coming)</span></label>' +
      '<label class="cam-soon"><input type="radio" name="cam-mode" value="identify" disabled> Identify pill <span>(coming)</span></label>' +
      '</div>' +
      '<div class="cam-stage"><canvas class="cam-view" role="img" aria-label="Camera view with each counted pill outlined"></canvas>' +
      '<p class="cam-msg" hidden></p></div>' +
      '<p class="cam-count" aria-live="polite"></p>' +
      '<p class="cam-tip">The grey tray works for every pill colour; white pills on clear plastic over white are counted with less confidence. Even light, one layer, ' +
      'and the tray filling the edges of the picture. Outlined in red: check these.</p>' +
      '<div class="dialog-actions"><button type="button" class="btn" data-act="freeze" aria-pressed="false">Freeze</button> ' +
      '<button type="button" class="btn" data-act="close">Close</button></div>';
    view = $('.cam-view');
    work = document.createElement('canvas');
    video = document.createElement('video'); video.muted = true; video.playsInline = true; video.setAttribute('playsinline', '');
    $('[data-act=close]').addEventListener('click', function () { dlg.close(); });
    $('[data-act=freeze]').addEventListener('click', toggleFreeze);
    dlg.addEventListener('close', stop);
    built = true;
  }

  function say(msg) { var m = $('.cam-msg'); m.textContent = msg || ''; m.hidden = !msg; }

  function open() {
    if (!built) build();
    if (stream || raf) stop();   // a running camera is let go first, so no stream is left live (2026-12-26)
    frozen = false; result = null; recent = []; said = '';
    var mine = ++session;   // a later open or a close makes this one stale
    $('[data-act=freeze]').textContent = 'Freeze'; $('[data-act=freeze]').setAttribute('aria-pressed', 'false');
    $('.cam-count').textContent = 'Starting the camera…';
    say('');
    if (!dlg.open) dlg.showModal();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('.cam-count').textContent = '';
      return say('This browser gives no camera here. The camera needs the page on https or localhost.');
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then(function (s) {
        if (mine !== session || !dlg.open) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s; video.srcObject = s;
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
    result = null; recent = [];
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (frozen || !video.videoWidth || now - last < EVERY) return;
    last = now;
    var k = Math.min(1, MAX / Math.max(video.videoWidth, video.videoHeight));
    var w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    if (work.width !== w || work.height !== h) { work.width = view.width = w; work.height = view.height = h; }
    var wx = work.getContext('2d', { willReadFrequently: true });
    wx.drawImage(video, 0, 0, w, h);
    try { result = Alpha.pillcount.count(wx.getImageData(0, 0, w, h)); }
    catch (e) {
      // Stop counting rather than fail on every frame; the picture stays until the screen is closed.
      cancelAnimationFrame(raf); raf = 0; result = null; recent = [];
      $('.cam-count').textContent = '';
      say('Counting stopped: something went wrong (' + (e && e.name || 'error') + '). Close and open the camera to try again.');
      return;
    }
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
