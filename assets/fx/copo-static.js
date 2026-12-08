/* Copo logo, TV static. The four loops draw in order, each from its own cut to its other cut
   (c, o, p, o), so the line flows from one letter into the next. Colour comes from the footer
   texture (assets/texture-footer.jpg) with live grain on top; transparent background.
   Usage: <canvas class="copo-static" data-src="/assets/copo-logo-white.png" data-tex="/assets/texture-footer.jpg"></canvas> */
(function () {
  var W = 620, H = 280, PAD = 28;
  var CW = W + PAD * 2, CH = H + PAD * 2;
  var TAU = Math.PI * 2, DEG = Math.PI / 180;
  // each loop: centre, where it starts (deg, canvas coords: 0 right, 90 down), direction, sweep
  // c and p run from the top cut anticlockwise to the right; the o's pick up from there,
  // over the top, ending at the bottom.
  var LOOPS = [
    { c: [103, 105], start: 280, dir: -1, sweep: 280 },
    { c: [207, 105], start: 180, dir: 1, sweep: 280 },
    { c: [413, 105], start: 280, dir: -1, sweep: 280 },
    { c: [516, 105], start: 180, dir: 1, sweep: 270 }
  ];
  var DRAW = 0.6, HOLD = 2.6, ERASE = 0.42, REST = 0.5;       // seconds: per loop in, hold, per loop out, empty
  var CYCLE = DRAW * 4 + HOLD + ERASE * 4 + REST;

  function along(L, x, y) {                                   // 0..1 along this loop's arc, or -1 if in its gap
    var a = Math.atan2(y - L.c[1], x - L.c[0]) / DEG;
    var d = ((L.dir * (a - L.start)) % 360 + 360) % 360;
    return d <= L.sweep + 4 ? Math.min(1, d / L.sweep) : -1;
  }

  function load(src) { return new Promise(function (ok) { var i = new Image(); i.onload = function () { ok(i); }; i.src = src; }); }

  function setup(canvas) {
    Promise.all([load(canvas.dataset.src), load(canvas.dataset.tex)]).then(function (imgs) {
      var off = document.createElement('canvas'); off.width = W; off.height = H;
      var o = off.getContext('2d');
      o.drawImage(imgs[0], 0, 0, W, H);
      var alpha = o.getImageData(0, 0, W, H).data;
      o.clearRect(0, 0, W, H);
      o.filter = 'blur(2px)';                                 // keep the colour, let the grain be live
      o.drawImage(imgs[1], 0, 0, W, H);
      var tex = o.getImageData(0, 0, W, H).data;

      var idx = [], tval = [], cov = [], col = [];
      for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
        var p4 = (y * W + x) * 4, a = alpha[p4 + 3]; if (a < 8) continue;
        var best = -1, bt = 0, bscore = 1e9;
        for (var k = 0; k < 4; k++) {
          var L = LOOPS[k], r = Math.hypot(x - L.c[0], y - L.c[1]);
          if (r < 44 || r > 112) continue;
          var t = along(L, x, y); if (t < 0) continue;
          var score = Math.abs(r - 78);                       // closest to the ring's middle wins
          if (score < bscore) { bscore = score; best = k; bt = t; }
        }
        // the o's outer edge ends at r~104, and the p's straight left edge starts at x~308: those pixels are the p's
        if (best === 1 && ((x >= 300 && Math.hypot(x - 207, y - 105) > 104) || (x >= 308 && Math.hypot(x - 207, y - 105) > 99))) best = 2;
        // the p's stem is part of the p
        if (best < 0 && x >= 300 && x <= 380 && y >= 100) best = 2;
        // the whole p (bowl and stem) is timed by angle around the bowl's centre, so one straight front
        // sweeps across both, like a clock hand: no second front, no notch where they meet
        if (best === 2) { bt = along(LOOPS[2], x, y); if (bt < 0) continue; }
        if (best < 0) continue;
        idx.push((y + PAD) * CW + x + PAD); tval.push(best + bt); cov.push(a / 255);
        col.push([tex[p4], tex[p4 + 1], tex[p4 + 2]]);
      }
      var n = idx.length;
      canvas.width = CW; canvas.height = CH;
      var ctx = canvas.getContext('2d');
      var frame = ctx.createImageData(CW, CH), px = frame.data;
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var t0 = performance.now(), visible = true, raf = 0;

      function render(now) {
        var s = reduce ? DRAW * 4 + 1 : ((now - t0) / 1000) % CYCLE;
        var prog = Math.min(4, s / DRAW);                     // drawing in
        var outAt = DRAW * 4 + HOLD;
        var erase = s > outAt ? Math.min(4, (s - outAt) / ERASE) : 0;   // rubbing out along the same path
        px.fill(0);
        for (var j = 0; j < n; j++) {
          var reveal = prog - tval[j];
          if (reveal <= 0 || erase > tval[j]) continue;
          var q = idx[j];
          var grain = 0.78 + Math.random() * 0.66;              // matches the footer's brightness on the light page
          var edge = (reveal < 0.04 && prog < (tval[j] | 0) + 1) ? 1 - reveal / 0.04 : 0;
          var gone = tval[j] - erase;                                     // tail glows as it rubs out
          if (erase > 0 && gone < 0.04 && erase < (tval[j] | 0) + 1) edge = Math.max(edge, 1 - gone / 0.04);
          var c = col[j], P = q * 4;
          px[P] = Math.min(255, c[0] * grain + edge * 180);
          px[P + 1] = Math.min(255, c[1] * grain + edge * 120);
          px[P + 2] = Math.min(255, c[2] * grain + edge * 110);
          px[P + 3] = cov[j] * 255;
        }
        ctx.putImageData(frame, 0, 0);
        if (!reduce && visible) raf = requestAnimationFrame(render);
      }
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (es) {
          var v = es[0].isIntersecting;
          if (v && !visible) { visible = true; t0 = performance.now(); raf = requestAnimationFrame(render); }
          if (!v) { visible = false; cancelAnimationFrame(raf); }
        }).observe(canvas);
      }
      raf = requestAnimationFrame(render);
    });
  }
  function init() { document.querySelectorAll('canvas.copo-static').forEach(setup); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
