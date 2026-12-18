/**
 * swap_ui_v5.12.js — UI / Canvas / Input Driver for Puyo Puyo Tetris Swap Mode.
 * Wraps NT.SwapCore (Tetris GameCore + PuyoCore) in a full-screen overlay.
 */
(function (global) {
  "use strict";
  var NT = global.NT || (global.NT = {});
  var doc = global.document;

  var TETRIS_COLORS = [
    "#00f5ff", "#ffd60a", "#c77dff", "#38ff8c", "#ff4d6d", "#4ea8de", "#ff9f1c", "#8d99ae"
  ];

  function initSwapUI() {
    var root = null;
    var el = {};
    var isOpen = false;
    var isVersus = false;
    var vsHooks = {};
    var phase = "idle"; // idle | play | pause | over
    var swap = null;
    var rafId = 0;
    var lastFrameMs = 0;
    var gravAcc = 0;
    var puyoFlashMs = 0;
    var puyoFlashCells = null;
    var lastCountdown = 0;
    var bannerText = "";
    var bannerSub = "";
    var bannerColor = "#00f5ff";
    var bannerUntil = 0;

    function nowMs() {
      return (global.performance && performance.now) ? performance.now() : Date.now();
    }

    function playSfx(name) {
      try { if (NT.Audio && NT.Audio.play) NT.Audio.play(name); } catch (_) {}
    }

    function setBanner(title, sub, color, durMs) {
      bannerText = title || "";
      bannerSub = sub || "";
      bannerColor = color || "#00f5ff";
      bannerUntil = nowMs() + (durMs || 1100);
    }

    function shouldHideTouchControls() {
      if (!NT.Layout || !NT.Layout.shouldShowControls) return false;
      var mode = "auto";
      try {
        var s = global.localStorage && localStorage.getItem("nt_settings");
        if (s) {
          var parsed = JSON.parse(s);
          if (parsed && parsed.touchControls) mode = parsed.touchControls;
        }
      } catch (_) {}
      var fine = !!(global.matchMedia && global.matchMedia("(pointer: fine)").matches);
      return !NT.Layout.shouldShowControls(mode, fine);
    }

    function buildDom() {
      if (root) return;
      root = doc.createElement("div");
      root.id = "pgSwap";
      root.className = "page puyoPage swapPage";
      root.innerHTML =
        '<div id="swapTop">' +
          '<div id="swapBoardWrap"><canvas id="swapBoard"></canvas></div>' +
          '<div id="swapSide">' +
            '<div class="panel cyan" id="swapStandbyBox">' +
              '<div class="plabel cyan" id="swapStandbyLabel">대기: 뿌요</div>' +
              '<canvas id="swapStandbyCv"></canvas>' +
              '<div class="swapBarWrap"><div id="swapBarFill"></div></div>' +
            '</div>' +
            '<div class="panel" id="swapNextBox">' +
              '<div class="plabel" id="swapNextLabel">NEXT / HOLD</div>' +
              '<canvas id="swapNextCv"></canvas>' +
            '</div>' +
            '<div class="panel" id="swapStatsBox">' +
              '<div class="modeTitle" id="swapMode">SWAP · TETRIS</div>' +
              '<div class="stat big"><span class="k">SCORE</span><span class="v" id="swapScore">0</span></div>' +
              '<div class="stat"><span class="k">BEST</span><span class="v cyan" id="swapBest">0</span></div>' +
              '<div class="stat"><span class="k">SWAP IN</span><span class="v cyan" id="swapTimer">25.0s</span></div>' +
              '<div class="stat"><span class="k">COMBO</span><span class="v pink" id="swapCombo">0</span></div>' +
              '<div class="stat"><span class="k">SWAPS</span><span class="v" id="swapCount">0</span></div>' +
            '</div>' +
            '<div id="swapMini">' +
              '<button class="mbtn" id="swapHoldBtn">⇄<small>홀드</small></button>' +
              '<button class="mbtn" id="swapHardBtn">⤓<small>드롭</small></button>' +
              '<button class="mbtn pink" id="swapPauseBtn">Ⅱ<small>일시정지</small></button>' +
              '<button class="mbtn" id="swapRestartBtn">↻<small>재시작</small></button>' +
              '<button class="mbtn target" id="swapTargetBtn" style="display:none">🎯 무작위<small>공격 대상</small></button>' +
              '<button class="mbtn surrender" id="swapSurrenderBtn" style="display:none">🏳 서렌<small>항복</small></button>' +
              '<button class="mbtn pink puyoMenuBtn" id="swapMenuBtn">☰ 메뉴</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="swapStatus" style="text-align:center;font-size:12px;color:#00f5ff;min-height:16px;padding:2px 8px"></div>' +
        '<div id="swapControls">' +
          '<button class="bigbtn" id="swapLeft" aria-label="왼쪽">◀</button>' +
          '<button class="bigbtn" id="swapSoft" aria-label="아래">▼</button>' +
          '<button class="bigbtn wide" id="swapRot">회전</button>' +
          '<button class="bigbtn" id="swapRight" aria-label="오른쪽">▶</button>' +
        '</div>';
      doc.body.appendChild(root);

      var ids = [
        "swapTop", "swapBoardWrap", "swapBoard", "swapSide",
        "swapStandbyBox", "swapStandbyLabel", "swapStandbyCv", "swapBarFill",
        "swapNextBox", "swapNextLabel", "swapNextCv",
        "swapMode", "swapScore", "swapBest", "swapTimer", "swapCombo", "swapCount",
        "swapHoldBtn", "swapHardBtn", "swapPauseBtn", "swapRestartBtn", "swapTargetBtn", "swapSurrenderBtn", "swapMenuBtn", "swapStatus",
        "swapControls", "swapLeft", "swapSoft", "swapRot", "swapRight"
      ];
      for (var i = 0; i < ids.length; i++) el[ids[i]] = doc.getElementById(ids[i]);

      bindEvents();
    }

    function doMove(dx) {
      if (phase !== "play" || !swap || puyoFlashMs > 0) return;
      if (swap.active === "tetris") {
        if (swap.tetris.move(dx, 0)) playSfx("move");
      } else {
        if (swap.puyo.move(dx)) playSfx("move");
      }
    }

    function doRotate(dir) {
      if (phase !== "play" || !swap || puyoFlashMs > 0) return;
      if (swap.active === "tetris") {
        if (swap.tetris.rotate(dir)) playSfx("rotate");
      } else {
        if (swap.puyo.rotate(dir, nowMs())) playSfx("rotate");
      }
    }

    function doSoftDrop() {
      if (phase !== "play" || !swap || puyoFlashMs > 0) return;
      if (swap.active === "tetris") {
        if (!swap.tetris.soft_drop()) lockTetrisPiece();
      } else {
        if (!swap.puyo.softDrop()) lockPuyoPair();
      }
      gravAcc = 0;
    }

    function doHardDrop() {
      if (phase !== "play" || !swap || puyoFlashMs > 0) return;
      if (swap.active === "tetris") {
        swap.tetris.hard_drop();
        lockTetrisPiece();
      } else {
        while (swap.puyo.softDrop()) {}
        lockPuyoPair();
      }
      gravAcc = 0;
    }

    function doHold() {
      if (phase !== "play" || !swap || swap.active !== "tetris") return;
      if (swap.tetris.hold()) playSfx("hold");
    }

    function lockTetrisPiece() {
      if (!swap) return;
      var t = swap.tetris;
      var info = t.lock();
      playSfx("drop");
      if (t.awaiting) {
        var res = t.resolve();
        var cleared = (res && (res.cleared || res.lines)) || (info && info.rows ? info.rows.length : 0) || 0;
        if (cleared > 0) {
          playSfx("clear");
          var sc = swap.recordClear("tetris", cleared);
          if (sc.bonus > 0) {
            setBanner("SWAP COMBO x" + sc.swapCombo + "!", "+" + sc.bonus + " BONUS", "#ff5ea8", 1300);
          }
          if (isVersus && vsHooks.onAttack) {
            var atkT = swap.calcAttack("tetris", cleared, sc.swapCombo);
            if (atkT > 0) vsHooks.onAttack(atkT);
          }
        }
      }
      if (swap.checkGameOver()) triggerGameOver();
    }

    function lockPuyoPair() {
      if (!swap) return;
      var p = swap.puyo;
      p.lockPair();
      p.applyGravity();
      playSfx("drop");
      checkPuyoChains();
    }

    function checkPuyoChains() {
      if (!swap) return;
      var p = swap.puyo;
      var groups = p.findGroups();
      if (groups && groups.length > 0) {
        puyoFlashCells = [];
        for (var i = 0; i < groups.length; i++) {
          for (var j = 0; j < groups[i].cells.length; j++) {
            puyoFlashCells.push(groups[i].cells[j]);
          }
        }
        puyoFlashMs = 260;
        var res = p.clearGroups(groups, swap.elapsedMs / 1000);
        playSfx("clear");
        var cleared = res ? (res.cleared || groups.length * 4) : 4;
        var sc = swap.recordClear("puyo", cleared);
        if (isVersus && vsHooks.onAttack) {
          var atkP = swap.calcAttack("puyo", cleared, sc.swapCombo);
          if (atkP > 0) vsHooks.onAttack(atkP);
        }
        if (sc.bonus > 0) {
          setBanner("SWAP COMBO x" + sc.swapCombo + "!", "+" + sc.bonus + " BONUS", "#38ff8c", 1300);
        } else if (p.chain >= 2) {
          setBanner(p.chain + " CHAIN!", "", "#ffd60a", 850);
        }
      } else {
        p.finishChainCycle();
        if (isVersus && p.incoming > 0 && p.dropIncoming) p.dropIncoming();
        p.updateLevel(swap.elapsedMs / 1000);
        if (!p.game_over) p.spawnPair();
        if (swap.checkGameOver()) triggerGameOver();
      }
    }

    function loadBest() {
      try { return NT.MixRecords ? NT.MixRecords.parse(localStorage.getItem("nt54_mix_best")).swap.score : 0; } catch (_) { return 0; }
    }
    function saveBest() {
      if (!swap || !NT.MixRecords) return false;
      try {
        var cur = NT.MixRecords.parse(localStorage.getItem("nt54_mix_best"));
        var res = NT.MixRecords.update(cur, "swap", swap.stats());
        localStorage.setItem("nt54_mix_best", JSON.stringify(res.records));
        return res.isNewRecord;
      } catch (_) { return false; }
    }
    function triggerGameOver() {
      phase = "over";
      var isNew = isVersus ? false : saveBest();
      playSfx("gameover");
      var who = swap && swap.loserKind === "puyo" ? "PUYO TOP OUT" : "TETRIS TOP OUT";
      setBanner(isNew ? "NEW BEST!" : "GAME OVER", isVersus ? who : (who + " · R 재시작"), isNew ? "#ffd60a" : "#ff4d6d", 60000);
      if (isVersus && vsHooks.onDead) vsHooks.onDead();
    }

    function togglePause() {
      if (phase === "play") {
        phase = "pause";
        setBanner("PAUSED", "P 또는 버튼으로 재개", "#ffd60a", 60000);
      } else if (phase === "pause") {
        phase = "play";
        bannerUntil = 0;
        lastFrameMs = nowMs();
      }
    }

    function onKeyDown(e) {
      if (!isOpen) return;
      var k = (e.key || "").toLowerCase();
      if (k === "escape") {
        e.preventDefault();
        if (isVersus && vsHooks.onLeave) { vsHooks.onLeave(); return; }
        close();
        if (NT.UI && NT.UI.goMenu) NT.UI.goMenu();
        return;
      }
      if (k === "p" && !isVersus) { e.preventDefault(); togglePause(); return; }
      if (k === "r" && !isVersus) { e.preventDefault(); restart(); return; }
      if (phase === "over") {
        if (!isVersus && (k === " " || k === "enter")) { e.preventDefault(); restart(); }
        return;
      }
      if (phase !== "play") return;

      if (k === "arrowleft" || k === "a") { e.preventDefault(); doMove(-1); }
      else if (k === "arrowright" || k === "d") { e.preventDefault(); doMove(1); }
      else if (k === "arrowdown" || k === "s") { e.preventDefault(); doSoftDrop(); }
      else if (k === "arrowup" || k === "x" || k === "w") { e.preventDefault(); doRotate(1); }
      else if (k === "z" || k === "q") { e.preventDefault(); doRotate(-1); }
      else if (k === " ") { e.preventDefault(); doHardDrop(); }
      else if (k === "c" || k === "shift") { e.preventDefault(); doHold(); }
    }

    function bindEvents() {
      el.swapLeft.addEventListener("pointerdown", function (e) { e.preventDefault(); doMove(-1); });
      el.swapRight.addEventListener("pointerdown", function (e) { e.preventDefault(); doMove(1); });
      el.swapSoft.addEventListener("pointerdown", function (e) { e.preventDefault(); doSoftDrop(); });
      el.swapRot.addEventListener("pointerdown", function (e) { e.preventDefault(); doRotate(1); });
      el.swapHoldBtn.addEventListener("click", doHold);
      el.swapHardBtn.addEventListener("click", doHardDrop);
      el.swapPauseBtn.addEventListener("click", function () { if (!isVersus) togglePause(); });
      el.swapRestartBtn.addEventListener("click", function () { if (!isVersus) restart(); });
      if (el.swapTargetBtn) el.swapTargetBtn.addEventListener("click", function () { if (vsHooks.onTarget) vsHooks.onTarget(); });
      if (el.swapSurrenderBtn) el.swapSurrenderBtn.addEventListener("click", function () { if (vsHooks.onSurrender) vsHooks.onSurrender(); });
      el.swapMenuBtn.addEventListener("click", function () {
        if (isVersus && vsHooks.onLeave) { vsHooks.onLeave(); return; }
        close();
        if (NT.UI && NT.UI.goMenu) NT.UI.goMenu();
      });
      global.addEventListener("keydown", onKeyDown);
      global.addEventListener("resize", function () { if (isOpen) layout(); });
    }

    function sizeCanvas(cv, w, h) {
      var dpr = Math.min(global.devicePixelRatio || 1, 2);
      cv.width = Math.max(1, Math.floor(w * dpr));
      cv.height = Math.max(1, Math.floor(h * dpr));
      cv.style.width = w + "px";
      cv.style.height = h + "px";
      var ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx;
    }

    function layout() {
      if (!root) return;
      var hideTouch = shouldHideTouchControls();
      el.swapControls.style.display = hideTouch ? "none" : "flex";
      var wrap = el.swapBoardWrap;
      var availW = Math.max(180, wrap.clientWidth - 8);
      var availH = Math.max(260, wrap.clientHeight - 8);
      var cell = Math.floor(Math.min(availW / 10, availH / 20));
      cell = Math.max(12, Math.min(34, cell));
      sizeCanvas(el.swapBoard, cell * 10, cell * 20);
      sizeCanvas(el.swapStandbyCv, 96, 132);
      sizeCanvas(el.swapNextCv, 96, 76);
    }

    function drawTetrisBoard(ctx, t, w, h, mini) {
      var cols = 10, rows = 20;
      var cs = Math.min(w / cols, h / rows);
      var ox = (w - cs * cols) / 2;
      var oy = (h - cs * rows) / 2;

      ctx.fillStyle = "#080c18";
      ctx.fillRect(ox, oy, cs * cols, cs * rows);

      if (!mini) {
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 1;
        for (var gx = 0; gx <= cols; gx++) {
          ctx.beginPath(); ctx.moveTo(ox + gx * cs, oy); ctx.lineTo(ox + gx * cs, oy + rows * cs); ctx.stroke();
        }
        for (var gy = 0; gy <= rows; gy++) {
          ctx.beginPath(); ctx.moveTo(ox, oy + gy * cs); ctx.lineTo(ox + cols * cs, oy + gy * cs); ctx.stroke();
        }
      }

      for (var y = 0; y < rows; y++) {
        var row = t.board[y];
        if (!row) continue;
        for (var x = 0; x < cols; x++) {
          var v = row[x];
          if (!v) continue;
          ctx.fillStyle = TETRIS_COLORS[(v - 1) % TETRIS_COLORS.length] || "#8d99ae";
          ctx.fillRect(ox + x * cs + 1, oy + y * cs + 1, cs - 2, cs - 2);
        }
      }

      // Ghost & active piece
      if (t.active && t.shape) {
        if (!mini) {
          var gy2 = t.ghost_y();
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          for (var r = 0; r < t.shape.length; r++) {
            for (var c = 0; c < t.shape[r].length; c++) {
              if (!t.shape[r][c]) continue;
              var py = gy2 + r;
              if (py >= 0 && py < rows) {
                ctx.fillRect(ox + (t.x + c) * cs + 2, oy + py * cs + 2, cs - 4, cs - 4);
              }
            }
          }
        }
        var pIdx = (t.piece_index !== undefined ? t.piece_index : (t.kind || 0));
        ctx.fillStyle = TETRIS_COLORS[pIdx % TETRIS_COLORS.length] || "#00f5ff";
        for (var r2 = 0; r2 < t.shape.length; r2++) {
          for (var c2 = 0; c2 < t.shape[r2].length; c2++) {
            if (!t.shape[r2][c2]) continue;
            var py2 = t.y + r2;
            if (py2 >= 0 && py2 < rows) {
              ctx.fillRect(ox + (t.x + c2) * cs + 1, oy + py2 * cs + 1, cs - 2, cs - 2);
            }
          }
        }
      }
    }

    function drawPuyoBoard(ctx, p, w, h, mini) {
      var P = NT.Puyo;
      var cols = P.W, rows = P.VISIBLE_H;
      var cs = Math.min(w / cols, h / rows);
      var ox = (w - cs * cols) / 2;
      var oy = (h - cs * rows) / 2;

      ctx.fillStyle = "#080c18";
      ctx.fillRect(ox, oy, cs * cols, cs * rows);

      for (var y = 1; y < P.TOTAL_H; y++) {
        for (var x = 0; x < cols; x++) {
          var col = p.board[y][x];
          if (!col) continue;
          P.drawCell(ctx, ox + x * cs, oy + (y - 1) * cs, cs, col, 1);
        }
      }

      if (p.active && !p.game_over) {
        var cells = p.pairCells(p.px, p.py, p.pdir);
        for (var i = 0; i < cells.length; i++) {
          var cx = cells[i][0], cy = cells[i][1];
          var cc = i === 0 ? p.p_color : p.c_color;
          if (cy >= 1 && cy < P.TOTAL_H) {
            P.drawCell(ctx, ox + cx * cs, oy + (cy - 1) * cs, cs, cc, 1);
          }
        }
      }

      if (!mini && puyoFlashMs > 0 && puyoFlashCells) {
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        for (var f = 0; f < puyoFlashCells.length; f++) {
          var fx = puyoFlashCells[f][0], fy = puyoFlashCells[f][1];
          if (fy >= 1) ctx.fillRect(ox + fx * cs, oy + (fy - 1) * cs, cs, cs);
        }
      }
    }

    function drawNext() {
      var cv = el.swapNextCv;
      var w = parseFloat(cv.style.width) || 96;
      var h = parseFloat(cv.style.height) || 76;
      var ctx = cv.getContext("2d");
      ctx.clearRect(0, 0, w, h);
      if (!swap) return;

      if (swap.active === "tetris") {
        var q = swap.tetris.queue || [];
        var SHAPES = NT.SHAPES || [];
        for (var i = 0; i < Math.min(2, q.length); i++) {
          var k = q[i];
          var sh = SHAPES[k];
          if (!sh) continue;
          ctx.fillStyle = TETRIS_COLORS[k % TETRIS_COLORS.length];
          for (var r = 0; r < sh.length; r++) {
            for (var c = 0; c < sh[r].length; c++) {
              if (sh[r][c]) ctx.fillRect(10 + c * 9 + i * 44, 18 + r * 9, 8, 8);
            }
          }
        }
      } else {
        var pairs = swap.puyo.nextPairs(2);
        for (var j = 0; j < pairs.length; j++) {
          NT.Puyo.drawCell(ctx, 18 + j * 40, 14, 18, pairs[j][1], 1);
          NT.Puyo.drawCell(ctx, 18 + j * 40, 34, 18, pairs[j][0], 1);
        }
      }
    }

    function drawAll() {
      if (!swap) return;
      var mainCv = el.swapBoard;
      var mw = parseFloat(mainCv.style.width) || 200;
      var mh = parseFloat(mainCv.style.height) || 400;
      var mctx = mainCv.getContext("2d");
      mctx.clearRect(0, 0, mw, mh);

      var stCv = el.swapStandbyCv;
      var sw = parseFloat(stCv.style.width) || 96;
      var sh = parseFloat(stCv.style.height) || 132;
      var sctx = stCv.getContext("2d");
      sctx.clearRect(0, 0, sw, sh);

      if (swap.active === "tetris") {
        drawTetrisBoard(mctx, swap.tetris, mw, mh, false);
        drawPuyoBoard(sctx, swap.puyo, sw, sh, true);
      } else {
        drawPuyoBoard(mctx, swap.puyo, mw, mh, false);
        drawTetrisBoard(sctx, swap.tetris, sw, sh, true);
      }

      // Dim standby board slightly
      sctx.fillStyle = "rgba(8,12,24,0.32)";
      sctx.fillRect(0, 0, sw, sh);

      // Swap countdown big overlay (3..2..1)
      var cd = swap.countdownSec();
      if (phase === "play" && cd > 0) {
        mctx.save();
        mctx.fillStyle = "rgba(0,0,0,0.35)";
        mctx.fillRect(0, mh * 0.36, mw, 64);
        mctx.fillStyle = "#ffd60a";
        mctx.font = "900 34px system-ui, sans-serif";
        mctx.textAlign = "center";
        mctx.fillText("SWAP " + cd, mw / 2, mh * 0.36 + 44);
        mctx.restore();
      } else if (bannerText && nowMs() < bannerUntil) {
        mctx.save();
        mctx.fillStyle = "rgba(8,12,24,0.78)";
        mctx.fillRect(8, mh * 0.38, mw - 16, bannerSub ? 68 : 48);
        mctx.strokeStyle = bannerColor;
        mctx.lineWidth = 2;
        mctx.strokeRect(8, mh * 0.38, mw - 16, bannerSub ? 68 : 48);
        mctx.fillStyle = bannerColor;
        mctx.font = "900 20px system-ui, sans-serif";
        mctx.textAlign = "center";
        mctx.fillText(bannerText, mw / 2, mh * 0.38 + 30);
        if (bannerSub) {
          mctx.fillStyle = "#e8eefc";
          mctx.font = "600 12px system-ui, sans-serif";
          mctx.fillText(bannerSub, mw / 2, mh * 0.38 + 52);
        }
        mctx.restore();
      }

      drawNext();
    }

    function updateHud() {
      if (!swap) return;
      var isT = swap.active === "tetris";
      el.swapMode.textContent = isT ? "SWAP · TETRIS" : "SWAP · PUYO";
      el.swapStandbyLabel.textContent = isT ? "대기: 뿌요" : "대기: 테트리스";
      el.swapNextLabel.textContent = isT ? "NEXT (TETRIS)" : "NEXT (PUYO)";
      var scNow = swap.totalScore();
      el.swapScore.textContent = String(scNow);
      if (el.swapBest) el.swapBest.textContent = String(Math.max(loadBest(), scNow));
      el.swapTimer.textContent = (Math.max(0, swap.swapTimerMs) / 1000).toFixed(1) + "s";
      el.swapCombo.textContent = String(swap.swapCombo);
      el.swapCount.textContent = String(swap.swapCount);
      var pct = Math.max(0, Math.min(100, (swap.swapTimerMs / swap.swapIntervalMs) * 100));
      el.swapBarFill.style.width = pct + "%";
      el.swapHoldBtn.style.opacity = isT ? "1" : "0.4";
    }

    function stepFrame(ts) {
      if (!isOpen) return;
      rafId = global.requestAnimationFrame(stepFrame);
      var dt = Math.min(100, Math.max(0, ts - lastFrameMs));
      lastFrameMs = ts;

      if (phase === "play" && swap) {
        if (puyoFlashMs > 0) {
          puyoFlashMs -= dt;
          if (puyoFlashMs <= 0) {
            puyoFlashMs = 0;
            puyoFlashCells = null;
            swap.puyo.applyGravity();
            checkPuyoChains();
          }
        } else {
          var tickRes = swap.tick(dt);
          if (tickRes.gameOver) {
            triggerGameOver();
          } else {
            if (tickRes.countdown > 0 && tickRes.countdown !== lastCountdown) {
              lastCountdown = tickRes.countdown;
              playSfx("countdown");
            }
            if (tickRes.swapped) {
              lastCountdown = 0;
              gravAcc = 0;
              playSfx("rotate");
              setBanner(
                swap.active === "puyo" ? "SWAP → PUYO!" : "SWAP → TETRIS!",
                "보드 교체!",
                swap.active === "puyo" ? "#38ff8c" : "#00f5ff",
                1000
              );
            }
            // Active board gravity
            var gravMs = swap.active === "tetris"
              ? Math.max(120, 750 - (swap.tetris.current_level() - 1) * 55)
              : NT.Puyo.levelGravityMs(swap.puyo.level);
            gravAcc += dt;
            if (gravAcc >= gravMs) {
              gravAcc -= gravMs;
              if (swap.active === "tetris") {
                if (!swap.tetris.gravity_step()) lockTetrisPiece();
              } else {
                if (!swap.puyo.gravityStep()) lockPuyoPair();
              }
            }
          }
        }
      }

      updateHud();
      drawAll();
    }

    function restart() {
      swap = new NT.SwapCore({ swapIntervalMs: NT.SWAP_INTERVAL_MS });
      phase = "play";
      gravAcc = 0;
      puyoFlashMs = 0;
      puyoFlashCells = null;
      lastCountdown = 0;
      lastFrameMs = nowMs();
      setBanner("SWAP START!", "25초마다 테트리스 ↔ 뿌요 교체", "#00f5ff", 1400);
      updateHud();
      drawAll();
    }

    function syncVersusUi() {
      if (el.swapPauseBtn) el.swapPauseBtn.style.display = isVersus ? "none" : "";
      if (el.swapRestartBtn) el.swapRestartBtn.style.display = isVersus ? "none" : "";
      if (el.swapTargetBtn) el.swapTargetBtn.style.display = isVersus ? "" : "none";
      if (el.swapSurrenderBtn) el.swapSurrenderBtn.style.display = isVersus ? "" : "none";
      if (el.swapStatus) el.swapStatus.textContent = isVersus ? "⚔️ 스왑 멀티 대전 중!" : "";
    }
    function startSingle() {
      buildDom();
      isVersus = false;
      vsHooks = {};
      isOpen = true;
      syncVersusUi();
      root.classList.add("show");
      doc.body.classList.add("puyo-open");
      layout();
      restart();
      if (rafId) global.cancelAnimationFrame(rafId);
      rafId = global.requestAnimationFrame(stepFrame);
    }
    function startVersus(opts) {
      buildDom();
      isVersus = true;
      vsHooks = opts || {};
      isOpen = true;
      syncVersusUi();
      if (vsHooks.targetLabel) setTargetLabel(vsHooks.targetLabel);
      root.classList.add("show");
      doc.body.classList.add("puyo-open");
      layout();
      swap = new NT.SwapCore({ seed: vsHooks.seed, swapIntervalMs: NT.SWAP_INTERVAL_MS });
      if (vsHooks.startGarbage > 0) swap.receiveGarbage(vsHooks.startGarbage);
      phase = "play"; gravAcc = 0; puyoFlashMs = 0; puyoFlashCells = null; lastCountdown = 0; lastFrameMs = nowMs();
      setBanner("SWAP VERSUS!", "25초마다 테트리스 ↔ 뿌요 교체", "#00f5ff", 1300);
      updateHud(); drawAll();
      if (rafId) global.cancelAnimationFrame(rafId);
      rafId = global.requestAnimationFrame(stepFrame);
    }
    function receiveAttack(from, n) {
      if (!swap || phase !== "play") return;
      swap.receiveGarbage(n);
      setStatus("⚠️ " + from + " 에게 " + n + "줄 공격 받음!");
    }
    function setStatus(text) { if (el.swapStatus) el.swapStatus.textContent = text || ""; }
    function setTargetLabel(text) {
      if (!el.swapTargetBtn) return;
      el.swapTargetBtn.textContent = "🎯 " + (text || "무작위");
      var sm = doc.createElement("small");
      sm.textContent = "공격 대상";
      el.swapTargetBtn.appendChild(sm);
    }
    function stopForResult(text) { phase = "over"; setBanner(text || "대전 종료", "", "#ffd60a", 4000); }

    function close() {
      isOpen = false;
      phase = "idle";
      if (rafId) { global.cancelAnimationFrame(rafId); rafId = 0; }
      if (root) root.classList.remove("show");
      doc.body.classList.remove("puyo-open");
    }

    NT.SwapUI = {
      active: function () { return isOpen; },
      isVersus: function () { return isOpen && isVersus; },
      isCounting: function () { return false; },
      startSingle: startSingle,
      startVersus: startVersus,
      receiveAttack: receiveAttack,
      setStatus: setStatus,
      setTargetLabel: setTargetLabel,
      refreshOpponent: function () {},
      stopForResult: stopForResult,
      boardSnapshot: function () { return swap ? swap.boardSnapshot() : null; },
      lastStats: function () {
        var s = swap ? swap.stats() : {};
        return { score: s.score || 0, max_chain: s.maxChain || 0, cleared_puyos: s.clearedPuyos || 0 };
      },
      close: close,
      stats: function () { return swap ? swap.stats() : null; },
    };
  }

  if (doc) {
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", initSwapUI);
    else initSwapUI();
  }
})(typeof window !== "undefined" ? window : globalThis);
