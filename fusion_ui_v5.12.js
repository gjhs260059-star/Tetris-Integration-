/**
 * fusion_ui_v5.12.js — UI / Canvas / Input Driver for Puyo Puyo Tetris Fusion Mode.
 * Wraps NT.FusionCore in a full-screen overlay mixing neon Tetriminos and jelly Puyos.
 */
(function (global) {
  "use strict";
  var NT = global.NT || (global.NT = {});
  var doc = global.document;

  var MINO_COLORS = [
    "#00f5ff", "#ffd60a", "#c77dff", "#38ff8c", "#ff4d6d", "#4ea8de", "#ff9f1c"
  ];
  var FALLBACK_PUYO_COLORS = ["#ff4d6d", "#38ff8c", "#4ea8de", "#ffd60a"];

  function initFusionUI() {
    var root = null;
    var el = {};
    var isOpen = false;
    var isVersus = false;
    var vsHooks = {};
    var phase = "idle"; // idle | play | pause | over
    var core = null;
    var rafId = 0;
    var lastFrameMs = 0;
    var gravAcc = 0;
    var resolveDelayMs = 0;
    var bannerText = "";
    var bannerSub = "";
    var bannerColor = "#c77dff";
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
      bannerColor = color || "#c77dff";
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

    function drawPuyo(ctx, x, y, cs, cellVal) {
      var pIdx = (cellVal - 11) + 1; // 1..4 for NT.Puyo.drawCell
      if (NT.Puyo && NT.Puyo.drawCell) {
        NT.Puyo.drawCell(ctx, x, y, cs, pIdx, 1);
      } else {
        ctx.fillStyle = FALLBACK_PUYO_COLORS[(cellVal - 11) % 4] || "#ff4d6d";
        ctx.beginPath();
        ctx.arc(x + cs / 2, y + cs / 2, cs * 0.44, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function drawMinoCell(ctx, x, y, cs, colorIdx) {
      ctx.fillStyle = MINO_COLORS[(colorIdx - 1) % MINO_COLORS.length] || "#00f5ff";
      ctx.fillRect(x + 1, y + 1, cs - 2, cs - 2);
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(x + 2, y + 2, cs - 4, Math.max(2, cs * 0.22));
    }

    function buildDom() {
      if (root) return;
      root = doc.createElement("div");
      root.id = "pgFusion";
      root.className = "page puyoPage fusionPage";
      root.innerHTML =
        '<div id="fusionTop">' +
          '<div id="fusionBoardWrap"><canvas id="fusionBoard"></canvas></div>' +
          '<div id="fusionSide">' +
            '<div class="panel" id="fusionHoldBox">' +
              '<div class="plabel">HOLD</div>' +
              '<canvas id="fusionHoldCv"></canvas>' +
            '</div>' +
            '<div class="panel cyan" id="fusionNextBox">' +
              '<div class="plabel cyan">NEXT (MIX)</div>' +
              '<canvas id="fusionNextCv"></canvas>' +
            '</div>' +
            '<div class="panel" id="fusionStatsBox">' +
              '<div class="modeTitle">FUSION MODE</div>' +
              '<div class="stat big"><span class="k">SCORE</span><span class="v" id="fusionScore">0</span></div>' +
              '<div class="stat"><span class="k">BEST</span><span class="v cyan" id="fusionBest">0</span></div>' +
              '<div class="stat"><span class="k">LINES</span><span class="v cyan" id="fusionLines">0</span></div>' +
              '<div class="stat"><span class="k">PUYOS</span><span class="v" id="fusionPuyos">0</span></div>' +
              '<div class="stat"><span class="k">MAX CHAIN</span><span class="v pink" id="fusionChain">0</span></div>' +
              '<div class="stat"><span class="k">LEVEL</span><span class="v" id="fusionLv">1</span></div>' +
            '</div>' +
            '<div id="fusionMini">' +
              '<button class="mbtn" id="fusionHoldBtn">⇄<small>홀드</small></button>' +
              '<button class="mbtn" id="fusionHardBtn">⤓<small>드롭</small></button>' +
              '<button class="mbtn pink" id="fusionPauseBtn">Ⅱ<small>일시정지</small></button>' +
              '<button class="mbtn" id="fusionRestartBtn">↻<small>재시작</small></button>' +
              '<button class="mbtn target" id="fusionTargetBtn" style="display:none">🎯 무작위<small>공격 대상</small></button>' +
              '<button class="mbtn surrender" id="fusionSurrenderBtn" style="display:none">🏳 서렌<small>항복</small></button>' +
              '<button class="mbtn pink puyoMenuBtn" id="fusionMenuBtn">☰ 메뉴</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="fusionStatus" style="text-align:center;font-size:12px;color:#c77dff;min-height:16px;padding:2px 8px"></div>' +
        '<div id="fusionControls">' +
          '<button class="bigbtn" id="fusionLeft" aria-label="왼쪽">◀</button>' +
          '<button class="bigbtn" id="fusionSoft" aria-label="아래">▼</button>' +
          '<button class="bigbtn wide" id="fusionRot">회전</button>' +
          '<button class="bigbtn" id="fusionRight" aria-label="오른쪽">▶</button>' +
        '</div>';
      doc.body.appendChild(root);

      var ids = [
        "fusionTop", "fusionBoardWrap", "fusionBoard", "fusionSide",
        "fusionHoldCv", "fusionNextCv",
        "fusionScore", "fusionBest", "fusionLines", "fusionPuyos", "fusionChain", "fusionLv",
        "fusionHoldBtn", "fusionHardBtn", "fusionPauseBtn", "fusionRestartBtn", "fusionTargetBtn", "fusionSurrenderBtn", "fusionMenuBtn", "fusionStatus",
        "fusionControls", "fusionLeft", "fusionSoft", "fusionRot", "fusionRight"
      ];
      for (var i = 0; i < ids.length; i++) el[ids[i]] = doc.getElementById(ids[i]);

      bindEvents();
    }

    function lockAndResolve() {
      if (!core) return;
      core.lockCurrent();
      playSfx("drop");
      if (core.game_over) {
        triggerGameOver();
        return;
      }
      stepResolve();
    }

    function stepResolve() {
      if (!core) return;
      var res = core.resolveStep();
      if (res.more) {
        playSfx("clear");
        if (isVersus && vsHooks.onAttack) {
          var atkF = core.calcAttack(res);
          if (atkF > 0) vsHooks.onAttack(atkF);
        }
        var label = res.chain >= 2
          ? ("ACTIVE CHAIN x" + res.chain + "!")
          : (res.clearedLines > 0 && res.clearedPuyos > 0 ? "FUSION CLEAR!" : res.clearedLines > 0 ? (res.clearedLines + " LINE!") : "PUYO POP!");
        setBanner(label, "+" + res.scoreGain, res.chain >= 2 ? "#ffd60a" : "#c77dff", 950);
        resolveDelayMs = 240;
      } else {
        resolveDelayMs = 0;
        if (isVersus && core.chain === 0 && core.incoming > 0) core.applyIncomingGarbage();
        if (!core.game_over) core.spawnNext();
        if (core.game_over) triggerGameOver();
      }
    }

    function loadBest() {
      try { return NT.MixRecords ? NT.MixRecords.parse(localStorage.getItem("nt54_mix_best")).fusion.score : 0; } catch (_) { return 0; }
    }
    function saveBest() {
      if (!core || !NT.MixRecords) return false;
      try {
        var cur = NT.MixRecords.parse(localStorage.getItem("nt54_mix_best"));
        var res = NT.MixRecords.update(cur, "fusion", core.stats());
        localStorage.setItem("nt54_mix_best", JSON.stringify(res.records));
        return res.isNewRecord;
      } catch (_) { return false; }
    }
    function triggerGameOver() {
      phase = "over";
      var isNew = isVersus ? false : saveBest();
      playSfx("gameover");
      setBanner(isNew ? "NEW BEST!" : "GAME OVER", isVersus ? "TOP OUT" : "R 또는 Space로 재시작", isNew ? "#ffd60a" : "#ff4d6d", 60000);
      if (isVersus && vsHooks.onDead) vsHooks.onDead();
    }

    function doMove(dx) {
      if (phase !== "play" || !core || resolveDelayMs > 0) return;
      if (core.move(dx, 0)) playSfx("move");
    }

    function doRotate(dir) {
      if (phase !== "play" || !core || resolveDelayMs > 0) return;
      if (core.rotate(dir)) playSfx("rotate");
    }

    function doSoftDrop() {
      if (phase !== "play" || !core || resolveDelayMs > 0) return;
      if (!core.softDrop()) lockAndResolve();
      gravAcc = 0;
    }

    function doHardDrop() {
      if (phase !== "play" || !core || resolveDelayMs > 0) return;
      core.hardDrop();
      lockAndResolve();
      gravAcc = 0;
    }

    function doHold() {
      if (phase !== "play" || !core || resolveDelayMs > 0) return;
      if (core.hold()) playSfx("hold");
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
      el.fusionLeft.addEventListener("pointerdown", function (e) { e.preventDefault(); doMove(-1); });
      el.fusionRight.addEventListener("pointerdown", function (e) { e.preventDefault(); doMove(1); });
      el.fusionSoft.addEventListener("pointerdown", function (e) { e.preventDefault(); doSoftDrop(); });
      el.fusionRot.addEventListener("pointerdown", function (e) { e.preventDefault(); doRotate(1); });
      el.fusionHoldBtn.addEventListener("click", doHold);
      el.fusionHardBtn.addEventListener("click", doHardDrop);
      el.fusionPauseBtn.addEventListener("click", function () { if (!isVersus) togglePause(); });
      el.fusionRestartBtn.addEventListener("click", function () { if (!isVersus) restart(); });
      if (el.fusionTargetBtn) el.fusionTargetBtn.addEventListener("click", function () { if (vsHooks.onTarget) vsHooks.onTarget(); });
      if (el.fusionSurrenderBtn) el.fusionSurrenderBtn.addEventListener("click", function () { if (vsHooks.onSurrender) vsHooks.onSurrender(); });
      el.fusionMenuBtn.addEventListener("click", function () {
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
      el.fusionControls.style.display = shouldHideTouchControls() ? "none" : "flex";
      var wrap = el.fusionBoardWrap;
      var availW = Math.max(180, wrap.clientWidth - 8);
      var availH = Math.max(260, wrap.clientHeight - 8);
      var cell = Math.floor(Math.min(availW / 10, availH / 20));
      cell = Math.max(12, Math.min(34, cell));
      sizeCanvas(el.fusionBoard, cell * 10, cell * 20);
      sizeCanvas(el.fusionHoldCv, 96, 52);
      sizeCanvas(el.fusionNextCv, 96, 138);
    }

    function drawEntryPreview(ctx, entry, ox, oy) {
      if (!entry) return;
      if (entry.kind === "mino") {
        var shapes = NT.SHAPES || [];
        var sh = shapes[entry.shapeId] || [[1, 1], [1, 1]];
        for (var r = 0; r < sh.length; r++) {
          for (var c = 0; c < sh[r].length; c++) {
            if (sh[r][c]) drawMinoCell(ctx, ox + c * 11, oy + r * 11, 11, entry.shapeId + 1);
          }
        }
      } else {
        drawPuyo(ctx, ox + 10, oy, 16, entry.c2);
        drawPuyo(ctx, ox + 10, oy + 16, 16, entry.c1);
      }
    }

    function drawAll() {
      if (!core) return;
      var cv = el.fusionBoard;
      var mw = parseFloat(cv.style.width) || 200;
      var mh = parseFloat(cv.style.height) || 400;
      var ctx = cv.getContext("2d");
      ctx.clearRect(0, 0, mw, mh);

      var cs = Math.min(mw / core.W, mh / core.H);
      var ox = (mw - cs * core.W) / 2;
      var oy = (mh - cs * core.H) / 2;

      ctx.fillStyle = "#080c18";
      ctx.fillRect(ox, oy, cs * core.W, cs * core.H);

      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      for (var gx = 0; gx <= core.W; gx++) {
        ctx.beginPath(); ctx.moveTo(ox + gx * cs, oy); ctx.lineTo(ox + gx * cs, oy + core.H * cs); ctx.stroke();
      }
      for (var gy = 0; gy <= core.H; gy++) {
        ctx.beginPath(); ctx.moveTo(ox, oy + gy * cs); ctx.lineTo(ox + core.W * cs, oy + gy * cs); ctx.stroke();
      }

      // Locked board cells
      for (var y = 0; y < core.H; y++) {
        for (var x = 0; x < core.W; x++) {
          var v = core.board[y][x];
          if (!v) continue;
          if (v >= 1 && v <= 7) drawMinoCell(ctx, ox + x * cs, oy + y * cs, cs, v);
          else if (v >= 11 && v <= 14) drawPuyo(ctx, ox + x * cs, oy + y * cs, cs, v);
        }
      }

      // Ghost & active piece
      if (core.current && !core.game_over) {
        var cur = core.current;
        var gY = core.ghostY();
        if (cur.kind === "mino") {
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          for (var r = 0; r < cur.shape.length; r++) {
            for (var c = 0; c < cur.shape[r].length; c++) {
              if (!cur.shape[r][c]) continue;
              if (gY + r >= 0 && gY + r < core.H) {
                ctx.fillRect(ox + (cur.x + c) * cs + 2, oy + (gY + r) * cs + 2, cs - 4, cs - 4);
              }
            }
          }
          for (var r2 = 0; r2 < cur.shape.length; r2++) {
            for (var c2 = 0; c2 < cur.shape[r2].length; c2++) {
              if (!cur.shape[r2][c2]) continue;
              if (cur.y + r2 >= 0 && cur.y + r2 < core.H) {
                drawMinoCell(ctx, ox + (cur.x + c2) * cs, oy + (cur.y + r2) * cs, cs, cur.shapeId + 1);
              }
            }
          }
        } else {
          var gcells = core.puyoCells(cur.x, gY, cur.dir);
          ctx.fillStyle = "rgba(255,255,255,0.15)";
          for (var gi = 0; gi < gcells.length; gi++) {
            if (gcells[gi][1] >= 0 && gcells[gi][1] < core.H) {
              ctx.beginPath();
              ctx.arc(ox + (gcells[gi][0] + 0.5) * cs, oy + (gcells[gi][1] + 0.5) * cs, cs * 0.36, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          var pcells = core.puyoCells(cur.x, cur.y, cur.dir);
          var cols = [cur.c1, cur.c2];
          for (var pi = 0; pi < pcells.length; pi++) {
            if (pcells[pi][1] >= 0 && pcells[pi][1] < core.H) {
              drawPuyo(ctx, ox + pcells[pi][0] * cs, oy + pcells[pi][1] * cs, cs, cols[pi]);
            }
          }
        }
      }

      if (bannerText && nowMs() < bannerUntil) {
        ctx.save();
        ctx.fillStyle = "rgba(8,12,24,0.8)";
        ctx.fillRect(8, mh * 0.38, mw - 16, bannerSub ? 66 : 46);
        ctx.strokeStyle = bannerColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(8, mh * 0.38, mw - 16, bannerSub ? 66 : 46);
        ctx.fillStyle = bannerColor;
        ctx.font = "900 19px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(bannerText, mw / 2, mh * 0.38 + 28);
        if (bannerSub) {
          ctx.fillStyle = "#e8eefc";
          ctx.font = "600 12px system-ui, sans-serif";
          ctx.fillText(bannerSub, mw / 2, mh * 0.38 + 50);
        }
        ctx.restore();
      }

      // Hold & Next previews
      var hctx = el.fusionHoldCv.getContext("2d");
      hctx.clearRect(0, 0, 96, 52);
      drawEntryPreview(hctx, core.held, 24, 8);

      var nctx = el.fusionNextCv.getContext("2d");
      nctx.clearRect(0, 0, 96, 138);
      for (var i = 0; i < Math.min(3, core.queue.length); i++) {
        drawEntryPreview(nctx, core.queue[i], 24, 6 + i * 44);
      }
    }

    function updateHud() {
      if (!core) return;
      el.fusionScore.textContent = String(core.score);
      if (el.fusionBest) el.fusionBest.textContent = String(Math.max(loadBest(), core.score));
      el.fusionLines.textContent = String(core.lines);
      el.fusionPuyos.textContent = String(core.clearedPuyos);
      el.fusionChain.textContent = String(core.maxChain);
      el.fusionLv.textContent = String(core.level);
    }

    function stepFrame(ts) {
      if (!isOpen) return;
      rafId = global.requestAnimationFrame(stepFrame);
      var dt = Math.min(100, Math.max(0, ts - lastFrameMs));
      lastFrameMs = ts;

      if (phase === "play" && core) {
        if (resolveDelayMs > 0) {
          resolveDelayMs -= dt;
          if (resolveDelayMs <= 0) stepResolve();
        } else {
          var gravMs = Math.max(110, 760 - (core.level - 1) * 45);
          gravAcc += dt;
          if (gravAcc >= gravMs) {
            gravAcc -= gravMs;
            if (!core.move(0, 1)) lockAndResolve();
          }
        }
      }

      updateHud();
      drawAll();
    }

    function restart() {
      core = new NT.FusionCore();
      phase = "play";
      gravAcc = 0;
      resolveDelayMs = 0;
      lastFrameMs = nowMs();
      setBanner("FUSION START!", "테트리미노로 뿌요를 밟고 연쇄!", "#c77dff", 1400);
      updateHud();
      drawAll();
    }

    function syncVersusUi() {
      if (el.fusionPauseBtn) el.fusionPauseBtn.style.display = isVersus ? "none" : "";
      if (el.fusionRestartBtn) el.fusionRestartBtn.style.display = isVersus ? "none" : "";
      if (el.fusionTargetBtn) el.fusionTargetBtn.style.display = isVersus ? "" : "none";
      if (el.fusionSurrenderBtn) el.fusionSurrenderBtn.style.display = isVersus ? "" : "none";
      if (el.fusionStatus) el.fusionStatus.textContent = isVersus ? "⚔️ 퓨전 멀티 대전 중!" : "";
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
      core = new NT.FusionCore({ seed: vsHooks.seed });
      if (vsHooks.startGarbage > 0) { core.receiveGarbage(vsHooks.startGarbage); core.applyIncomingGarbage(); }
      phase = "play"; gravAcc = 0; resolveDelayMs = 0; lastFrameMs = nowMs();
      setBanner("FUSION VERSUS!", "테트리미노+뿌요 동시 연쇄!", "#c77dff", 1300);
      updateHud(); drawAll();
      if (rafId) global.cancelAnimationFrame(rafId);
      rafId = global.requestAnimationFrame(stepFrame);
    }
    function receiveAttack(from, n) {
      if (!core || phase !== "play") return;
      core.receiveGarbage(n);
      setStatus("⚠️ " + from + " 에게 " + n + "줄 공격 받음!");
    }
    function setStatus(text) { if (el.fusionStatus) el.fusionStatus.textContent = text || ""; }
    function setTargetLabel(text) {
      if (!el.fusionTargetBtn) return;
      el.fusionTargetBtn.textContent = "🎯 " + (text || "무작위");
      var sm = doc.createElement("small");
      sm.textContent = "공격 대상";
      el.fusionTargetBtn.appendChild(sm);
    }
    function stopForResult(text) { phase = "over"; setBanner(text || "대전 종료", "", "#ffd60a", 4000); }

    function close() {
      isOpen = false;
      phase = "idle";
      if (rafId) { global.cancelAnimationFrame(rafId); rafId = 0; }
      if (root) root.classList.remove("show");
      doc.body.classList.remove("puyo-open");
    }

    NT.FusionUI = {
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
      boardSnapshot: function () { return core ? core.boardSnapshot() : null; },
      lastStats: function () {
        var s = core ? core.stats() : {};
        return { score: s.score || 0, max_chain: s.maxChain || 0, cleared_puyos: s.clearedPuyos || 0 };
      },
      close: close,
      stats: function () { return core ? core.stats() : null; },
    };
  }

  if (doc) {
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", initFusionUI);
    else initFusionUI();
  }
})(typeof window !== "undefined" ? window : globalThis);
