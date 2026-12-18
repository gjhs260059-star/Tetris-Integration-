/*
 * NEON TETRIS v5.11.0 — ui_renderer_v5.11.js (UI/Canvas: Board, Previews, FX & Spectate Panel)
 * Extracted from ui_v5.8.js. Receives live state via env object; zero global DOM bootstrap.
 */
(function (global) {
  "use strict";
  var NT = global.NT;
  if (!NT) throw new Error("ui_renderer_v5.11.js requires core_v5.8.js");

  NT.createUIRenderer = function (env) {
    var W = NT.WIDTH, H = NT.HEIGHT, SPRINT_LINES = NT.SPRINT_LINES;
    var T = env.T, el = env.el, doc = env.doc;
    var ctx = env.ctx, nctx = env.nctx, hctx = env.hctx, fctx = env.fctx, sctx = env.sctx;
    var num = env.num, ended = env.ended, cellColor = env.cellColor;
    var scores = env.scores, sprint = env.sprint, stats = env.stats, fx = env.fx;
    var settings = env.settings;
    var spec = env.spec;

    function _cell() { return env.getCell(); }
    function _mcell() { return env.getMcell(); }
    function _scell() { return env.getScell(); }
    function _dpr() { return env.getDpr(); }
    function _th() { return env.getTh(); }
    function _runner() { return env.getRunner(); }
    function _lastSummary() { return env.getLastSummary ? env.getLastSummary() : null; }
    function _lastRank() { return env.getLastRank ? env.getLastRank() : -1; }
    function _bgCanvas() { return env.getBgCanvas(); }
    function _fxShown() { return env.getFxShown(); }
    function _setFxShown(v) { env.setFxShown(v); }
    function _fxLastT() { return env.getFxLastT(); }
    function _setFxLastT(v) { env.setFxLastT(v); }
    function _fxRaf() { return env.getFxRaf(); }
    function _setFxRaf(v) { env.setFxRaf(v); }
    function _lastKey() { return env.getLastKey(); }
    function _setLastKey(v) { env.setLastKey(v); }
    function _screen() { return env.getScreen(); }
    function _dirty(v) { env.setDirty(v); }
    function layout() { return env.layout(); }

  function drawCell(g, x1, y1, x2, y2, color) { T.drawCell(g, x1, y1, x2, y2, color, _th(), _dpr()); }

  function drawGrid(g, c, color) {
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.beginPath();
    for (var i = 1; i < W; i++) { g.moveTo(i * c + 0.5, 0); g.lineTo(i * c + 0.5, H * c); }
    for (var j = 1; j < H; j++) { g.moveTo(0, j * c + 0.5); g.lineTo(W * c, j * c + 0.5); }
    g.stroke();
  }

  function text(g, s, x, y, color, px, bold) {
    g.font = (bold === false ? "" : "bold ") + Math.max(7, Math.trunc(px)) + "px Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = color;
    g.fillText(s, x, y, W * _cell() - 8);
  }

  function drawGameOver(g) {
    var c = _cell(), w = W * c, h = H * c, core = _runner().core;
    g.fillStyle = _th().C_BG;
    g.fillRect(c * 0.8, h * 0.22, w - c * 1.6, h * 0.56);
    g.strokeStyle = _th().C_PINK;
    g.lineWidth = 2;
    g.strokeRect(c * 0.8, h * 0.22, w - c * 1.6, h * 0.56);
    if (_runner().mode === "multi") {
      var mr = _runner().match_result || null;
      var won = !!(mr && mr.won);
      text(g, won ? "VICTORY!" : "ELIMINATED", w / 2, h * 0.34, won ? _th().C_CYAN : _th().C_PINK, c * 0.65);
      text(g, mr && mr.text ? mr.text : "결과 대기 중...", w / 2, h * 0.47, _th().C_TEXT, c * 0.6);
      text(g, "LINES " + core.lines + "   ATK " + core.stats.attack, w / 2, h * 0.58, _th().C_TEXT, c * 0.42, false);
      return;
    }
    if (_runner().mode === "sprint") {
      var done = core.finished;
      text(g, done ? "SPRINT CLEAR!" : "FAILED", w / 2, h * 0.32, done ? _th().C_CYAN : _th().C_PINK, c * 0.65);
      var t = _lastSummary() ? _lastSummary().time_ms : _runner().ms();
      text(g, done ? NT.fmtTime(t) : Math.min(core.lines, SPRINT_LINES) + " / " + SPRINT_LINES,
           w / 2, h * 0.43, _th().C_TEXT, c * 0.8);
      text(g, "LINES " + core.lines + "   SCORE " + num(core.score), w / 2, h * 0.55, _th().C_TEXT, c * 0.42, false);
      var best = sprint.best_ms();
      text(g, best ? "BEST " + NT.fmtTime(best) : "BEST --", w / 2, h * 0.64, _th().C_PINK, c * 0.42);
      return;
    }
    if (_runner().mode === "cheese") {
      var cdone = core.finished;
      text(g, cdone ? "CHEESE CLEAR!" : "CHEESE FAILED", w / 2, h * 0.32, cdone ? _th().C_CYAN : _th().C_PINK, c * 0.65);
      var ct = _lastSummary() ? _lastSummary().time_ms : _runner().ms();
      text(g, cdone ? NT.fmtTime(ct) : "🧀 " + core.cheese_cleared + " / " + (NT.CHEESE_LINES || 18),
           w / 2, h * 0.43, _th().C_TEXT, c * 0.78);
      text(g, "LINES " + core.lines + "   SCORE " + num(core.score), w / 2, h * 0.55, _th().C_TEXT, c * 0.42, false);
      var cbest = stats.totals("cheese").best_time_ms;
      text(g, cbest ? "BEST " + NT.fmtTime(cbest) : "BEST --", w / 2, h * 0.64, _th().C_PINK, c * 0.42);
      return;
    }
    if (_runner().mode === "ultra") {
      var udone = core.finished;
      text(g, udone ? "ULTRA FINISH!" : "ULTRA OVER", w / 2, h * 0.32, udone ? _th().C_CYAN : _th().C_PINK, c * 0.65);
      text(g, num(core.score), w / 2, h * 0.43, _th().C_TEXT, c * 0.8);
      text(g, "LINES " + core.lines, w / 2, h * 0.55, _th().C_TEXT, c * 0.42, false);
      var ubest = stats.totals("ultra").best_score || 0;
      text(g, ubest ? "BEST " + num(ubest) : "BEST --", w / 2, h * 0.64, _th().C_PINK, c * 0.42);
      return;
    }
    text(g, "GAME OVER", w / 2, h * 0.30, _th().C_PINK, c * 0.7);
    text(g, "TOP 5", w / 2, h * 0.38, _th().C_CYAN, c * 0.45);
    scores.scores.forEach(function (e, i) {
      var hit = i === _lastRank();
      text(g, (i + 1) + ".  " + num(e.score), w / 2, h * (0.44 + 0.065 * i),
           hit ? _th().C_PINK : _th().C_TEXT, c * 0.45, hit);
    });
  }

  /** draw_board: background / grid / stack / line-clear flash / ghost / piece.
   *  The live game and the replay (replay_v5.4.js) share it. anim = [rows, step] or null */
  function drawBoardCore(g, core, c, anim, bg) {
    if (bg === "screen") {
      g.clearRect(0, 0, W * c, H * c);
      g.fillStyle = "rgba(15,16,22,0.25)";
      g.fillRect(0, 0, W * c, H * c);
    } else {
      g.fillStyle = _th().C_BG;
      g.fillRect(0, 0, W * c, H * c);
      if (bg) g.drawImage(bg, 0, 0, W * c, H * c);
    }
    drawGrid(g, c, bg ? (_th().C_GRID_IMG || "#4A4F73") : _th().C_GRID);
    if (!core) return;

    for (var y = 0; y < H; y++) {
      var row = core.board[y];
      for (var x = 0; x < W; x++) {
        if (row[x]) drawCell(g, x * c + 1, y * c + 1, (x + 1) * c - 1, (y + 1) * c - 1, cellColor(row[x]));
      }
    }

    if (anim) {
      g.fillStyle = anim[1] % 2 ? "#FFFFFF" : _th().C_CYAN;
      anim[0].forEach(function (ry) {
        for (var x = 0; x < W; x++) g.fillRect(x * c + 1, ry * c + 1, c - 2, c - 2);
      });
    }

    if (core.active && !core.game_over) {
      var color = _th().COLORS[core.piece_index];
      var gy = core.ghost_y();
      var shape = core.shape, r, col;
      if (gy !== core.y && core.show_ghost) {
        g.save();
        g.strokeStyle = color;
        g.lineWidth = 2;
        g.setLineDash([3, 3]);
        for (r = 0; r < shape.length; r++) for (col = 0; col < shape[r].length; col++) {
          if (shape[r][col] && gy + r >= 0) {
            g.strokeRect((core.x + col) * c + 3, (gy + r) * c + 3, c - 6, c - 6);
          }
        }
        g.restore();
      }
      for (r = 0; r < shape.length; r++) for (col = 0; col < shape[r].length; col++) {
        if (shape[r][col] && core.y + r >= 0) {
          var px = core.x + col, py = core.y + r;
          drawCell(g, px * c + 1, py * c + 1, (px + 1) * c - 1, (py + 1) * c - 1, color);
        }
      }
    }
  }

  /** incoming garbage gauge (multiplayer) */
  function drawGauge(g, core, c) {
    if (core.incoming > 0) {
      var n = Math.min(core.incoming, H);
      g.fillStyle = "#FF3B3B";
      g.fillRect(W * c - 7, (H - n) * c, 5, n * c);
      g.strokeStyle = "#FFB0B0";
      g.strokeRect(W * c - 7 + 0.5, (H - n) * c + 0.5, 4, n * c - 1);
      g.fillStyle = "#FF8080";
      g.font = "bold " + Math.floor(c * 0.45) + "px Arial";
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(String(core.incoming), W * c - 10, (H - n) * c - 8);
    }
  }

  /** spectator (joined mid-game, or a Puyo player knocked out): tetris.py draw_spectate —
   *  the main board shows the watched player's board, never the GAME OVER / ELIMINATED card */
  function spectating() { return !!(_runner() && _runner().spectating); }
  function drawSpectateMain(g) {
    var c = _cell(), w = W * c;
    paintSpec(g, c, c * 0.6);
    var label = _runner().spec_title || "👁 관전 중";
    if (spec.name && !_runner().spec_over) label += "  ·  " + spec.name;
    g.fillStyle = "rgba(8,8,20,0.72)";
    g.fillRect(0, 0, w, c * 1.1);
    text(g, label, w / 2, c * 0.55, _runner().spec_dead ? _th().C_PINK : _th().C_CYAN, c * 0.48);
  }

  function drawBoard() {
    var g = ctx, c = _cell(), core = _runner() ? _runner().core : null;
    g.setTransform(_dpr(), 0, 0, _dpr(), 0, 0);
    if (spectating()) { drawSpectateMain(g); return; }
    drawBoardCore(g, core, c, _runner() && _runner().animating ? [_runner().clearing, _runner().anim_step] : null, _bgCanvas());
    if (!core) return;
    drawGauge(g, core, c);

    // overlays
    if (ended()) { drawGameOver(g); return; }
    var t = null, tcol = _th().C_CYAN, size = 0.77;
    if (_runner().counting) { t = _runner().count_text; size = 1.5; }
    else if (_runner().paused) t = "PAUSED";
    else if (!_runner().started) t = "READY";
    if (t) {
      g.font = "bold " + Math.floor(c * size) + "px Arial, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineWidth = 4;
      g.strokeStyle = _th().C_BG;
      g.strokeText(t, W * c / 2, H * c / 2);
      g.fillStyle = tcol;
      g.fillText(t, W * c / 2, H * c / 2);
    }
  }

  function drawMini(g, index, w, h, y0, bs, dim) {
    var shape = NT.TIGHT[index];
    var color = dim ? "#444455" : _th().COLORS[index];
    var ox = Math.floor((w - shape[0].length * bs) / 2);
    var oy = y0 + Math.floor((h - shape.length * bs) / 2);
    for (var r = 0; r < shape.length; r++) for (var c = 0; c < shape[r].length; c++) {
      if (shape[r][c]) {
        var x1 = ox + c * bs, y1 = oy + r * bs;
        drawCell(g, x1 + 1, y1 + 1, x1 + bs - 1, y1 + bs - 1, color);
      }
    }
  }

  function drawPreviews() {
    var core = _runner() ? _runner().core : null;
    var nw = el.nextCv.width / _dpr(), nh = el.nextCv.height / _dpr();
    nctx.setTransform(_dpr(), 0, 0, _dpr(), 0, 0);
    nctx.clearRect(0, 0, nw, nh);
    var hw = el.holdCv.width / _dpr(), hh = el.holdCv.height / _dpr();
    hctx.setTransform(_dpr(), 0, 0, _dpr(), 0, 0);
    hctx.clearRect(0, 0, hw, hh);
    if (!core || spectating()) return;          // tetris.py: no NEXT / HOLD for a spectator
    var slot = nh / NT.NEXT_COUNT;
    core.queue.slice(0, NT.NEXT_COUNT).forEach(function (idx, i) {
      drawMini(nctx, idx, nw, slot, Math.round(i * slot), _mcell(), false);
    });
    if (core.hold_index !== null) drawMini(hctx, core.hold_index, hw, hh, 0, _mcell(), core.hold_used);
  }

  // ---------------- effects layer ----------------
  var fxLast = 0;
  var FONT = "system-ui, -apple-system, 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";
  function fxFrame(t) {
    var active = fx.active();
    var dt = fxLast ? (t - fxLast) / 1000 : 0;
    fxLast = t;
    if (active) fx.tick(dt);
    if (_screen() !== "game") return;
    if (active || _fxShown()) {
      fctx.setTransform(1, 0, 0, 1, 0, 0);
      fctx.clearRect(0, 0, el.fxCv.width, el.fxCv.height);
      _setFxShown(false);
      if (fx.active()) {
        fctx.setTransform(_dpr(), 0, 0, _dpr(), 0, 0);
        fx.draw(fctx, _cell(), _th(), FONT);
        _setFxShown(true);
      }
    }
  }

  // ---------------- spectate panel (stage 4 fills the data) ----------------
  

  function drawSpec() {
    if (spectating()) _dirty(true);             // the main board mirrors the watched player too
    if (!spec.visible) return;
    sctx.setTransform(_dpr(), 0, 0, _dpr(), 0, 0);
    paintSpec(sctx, _scell(), 11);
  }

  /** paint the watched player's board (spec.data) into g at _cell() size c (side panel or main board) */
  function paintSpec(g, c, fontPx) {
    g.fillStyle = _th().C_BG;
    g.fillRect(0, 0, W * c, H * c);
    var d = spec.data;
    var hasOppBg = !!(settings.bg_opts && settings.bg_opts.show_opp_bg &&
                      spec.bgImg && spec.bgImg.complete && spec.bgImg.naturalWidth > 0);
    if (!d) {
      if (hasOppBg) g.drawImage(spec.bgImg, 0, 0, W * c, H * c);
      drawGrid(g, c, hasOppBg ? (_th().C_GRID_IMG || "#4A4F73") : _th().C_GRID);
      g.fillStyle = _th().C_CYAN;
      g.font = "bold " + Math.round(fontPx) + "px " + getComputedStyle(doc.body).fontFamily;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("대기 중...", W * c / 2, H * c / 2);
      return;
    }
    if (d.k === "p") {
      var PW = 6, PH = 12;
      var pc = Math.max(4, Math.floor(Math.min((W * c) / PW, (H * c) / PH)));
      var ox = Math.floor((W * c - PW * pc) / 2), oy = Math.floor((H * c - PH * pc) / 2);
      var PCOL = [null, "#FF3B5C", "#29D4FF", "#38E54D", "#FFD93D", "#9AA3B2"];
      if (hasOppBg) g.drawImage(spec.bgImg, ox, oy, PW * pc, PH * pc);
      g.strokeStyle = hasOppBg ? (_th().C_GRID_IMG || _th().C_GRID) : _th().C_GRID;
      g.lineWidth = 1;
      for (var gx = 0; gx <= PW; gx++) { g.beginPath(); g.moveTo(ox + gx * pc, oy); g.lineTo(ox + gx * pc, oy + PH * pc); g.stroke(); }
      for (var gy = 0; gy <= PH; gy++) { g.beginPath(); g.moveTo(ox, oy + gy * pc); g.lineTo(ox + PW * pc, oy + gy * pc); g.stroke(); }
      function drawPuyoDot(px, py, colIdx) {
        var col = PCOL[colIdx];
        if (!col || py < 0 || py >= PH || px < 0 || px >= PW) return;
        var cx = ox + px * pc + pc / 2, cy = oy + py * pc + pc / 2, rad = Math.max(2, pc * 0.42);
        g.fillStyle = col;
        g.beginPath(); g.arc(cx, cy, rad, 0, Math.PI * 2); g.fill();
        if (colIdx === 5) {
          g.strokeStyle = "#E6E6FF"; g.lineWidth = 1; g.stroke();
        }
      }
      var vis = d.b.slice(PW);
      for (var pi2 = 0; pi2 < vis.length; pi2++) {
        var pv = vis.charCodeAt(pi2) - 48;
        if (pv > 0) drawPuyoDot(pi2 % PW, Math.floor(pi2 / PW), pv);
      }
      if (d.pi >= 11 && d.pi <= 44) {
        var c1 = Math.floor(d.pi / 10), c2 = d.pi % 10;
        var dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        var dd = dirs[((d.r % 4) + 4) % 4];
        drawPuyoDot(d.x, d.y - 1, c1);
        drawPuyoDot(d.x + dd[0], d.y + dd[1] - 1, c2);
      }
      var incP = Math.max(0, Math.min(d.inc, 30));
      if (incP) {
        var barH = Math.max(3, Math.round((incP / 30) * PH * pc));
        g.fillStyle = "#FF3B3B";
        g.fillRect(ox + PW * pc - 4, oy + PH * pc - barH, 4, barH);
      }
      return;
    }
    if (hasOppBg) g.drawImage(spec.bgImg, 0, 0, W * c, H * c);
    drawGrid(g, c, hasOppBg ? (_th().C_GRID_IMG || "#4A4F73") : _th().C_GRID);
    for (var i = 0; i < d.b.length; i++) {
      var v = d.b.charCodeAt(i) - 48;
      if (v) {
        var y = Math.floor(i / W), x = i % W;
        drawCell(g, x * c + 1, y * c + 1, (x + 1) * c - 1, (y + 1) * c - 1, cellColor(v));
      }
    }
    if (d.pi >= 0 && d.pi < 7) {
      var shape = NT.SHAPES[d.pi].map(function (r) { return r.slice(); });
      for (var k = 0; k < ((d.r % 4) + 4) % 4; k++) shape = NT.rotateCW(shape);
      for (var r = 0; r < shape.length; r++) for (var col = 0; col < shape[r].length; col++) {
        var yy = d.y + r;
        if (shape[r][col] && yy >= 0) {
          var xx = d.x + col;
          drawCell(g, xx * c + 1, yy * c + 1, (xx + 1) * c - 1, (yy + 1) * c - 1, _th().COLORS[d.pi]);
        }
      }
    }
    var n = Math.max(0, Math.min(d.inc, H));
    if (n) { g.fillStyle = "#FF3B3B"; g.fillRect(W * c - 5, (H - n) * c, 4, n * c); }
  }


    return {
      drawCell: drawCell,
      drawGrid: drawGrid,
      text: text,
      drawGameOver: drawGameOver,
      drawBoardCore: drawBoardCore,
      drawGauge: drawGauge,
      drawSpectateMain: drawSpectateMain,
      drawBoard: drawBoard,
      drawMini: drawMini,
      drawPreviews: drawPreviews,
      fxFrame: fxFrame,
      drawSpec: drawSpec,
      paintSpec: paintSpec,
      FONT: FONT
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
