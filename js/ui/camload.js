/* Camera button: loads the camera code (js/core/pillcount.js, js/core/upc.js, js/ui/camera.js) only when first opened.
   Those files are not inlined in the single-file build (size budget); the camera needs the served
   page anyway (https or localhost). */
(function (Alpha) {
  'use strict';
  var btn = document.getElementById('camera-btn'), loading = null;
  if (!btn) return;
  function load(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s);
    });
  }
  btn.addEventListener('click', function () {
    if (Alpha.camera) return Alpha.camera.open();
    loading = loading || Promise.all([load('js/core/pillcount.js'), load('js/core/upc.js')]).then(function () { return load('js/ui/camera.js'); });
    loading.then(function () { Alpha.camera.open(); }, function () {
      loading = null;
      var d = document.getElementById('camera');
      d.innerHTML = '<h2 id="camera-title">Camera</h2><p>The camera works only on the served page ' +
        '(https or localhost), not in this single file.</p><div class="dialog-actions">' +
        '<button type="button" class="btn" data-act="close">Close</button></div>';
      d.querySelector('[data-act=close]').onclick = function () { d.close(); };
      d.showModal();
    });
  });
})(window.Alpha = window.Alpha || {});
