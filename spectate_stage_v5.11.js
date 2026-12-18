/*
 * NEON TETRIS v5.11.0 — spectate_stage_v5.11.js (UI/Canvas: TETR.IO Full-Stage Spectate)
 * Extracted from multi_v5.8.js. Pure calculations delegated to NT.MultiRules (multi_rules_v5.11.js).
 */
(function (global) {
  "use strict";
  var NT = global.NT;
  if (!NT || !NT.MultiRules) throw new Error("spectate_stage_v5.11.js requires multi_rules_v5.11.js");
  var MR = NT.MultiRules;

  NT.createSpectateStage = function (deps) {
    var st = deps.st;
    var net = deps.net;
    var UI = deps.UI;
    var doc = deps.doc;
    var aiVs = deps.aiVs;
    var settings = deps.settings;
    var QUICK_EMOTES = deps.QUICK_EMOTES;
    var isMulti = deps.isMulti;
    var runner = deps.runner;
    var me = deps.me;
    var leaveMatch = deps.leaveMatch;
    var specEnsure = deps.specEnsure;
    var mk = deps.mk;

    if (typeof st.specChatOpen !== "boolean") st.specChatOpen = false;
    if (typeof st.specChatUnread !== "number") st.specChatUnread = 0;

    function appendSpecChat(nick, txt) {
      var log = doc.getElementById("ssChatLog");
      if (!log) return;
      var row = mk("div", "ssChatMsg", null, log);
      mk("b", "", nick + ":", row);
      row.appendChild(doc.createTextNode(txt));
      while (log.children.length > 60) log.removeChild(log.firstChild);
      log.scrollTop = log.scrollHeight;
      if (!st.specChatOpen) {
        st.specChatUnread += 1;
        var ub = doc.getElementById("ssChatUnread");
        if (ub) { ub.textContent = String(st.specChatUnread); ub.style.display = ""; }
      }
    }

  // ==========================================================
  // TETR.IO-style Full-Stage Spectate Renderer (Mobile)
  // ==========================================================
  var MOBILE_GRID_PAGE = 6;
  var PUYO_PALETTE = { 1: "#FF5252", 2: "#448AFF", 3: "#69F0AE", 4: "#FFD740", 5: "#9AA3B8" };

  function resetSpecFx() {
    st.specBoards = {};
    st.elimRank = {};
    st.specKillFeed = [];
    st.specBeams = [];
    st.specFloatEmotes = [];
    st.specLastAtkSeq = {};
    st.specLastAttacker = {};
    st.specHitFlash = {};
    st.specBoardBoxes = {};
    st.specCardRects = [];
    st.specAutoCamTs = 0;
    st.specMatchStart = Date.now();
    st.puyoSentTotal = 0;
    st.lastEvtText = "";
    st.lastEvtTs = 0;
    st.atkSeq = 0;
    st.lastAtkTo = "";
    st.lastAtkTs = 0;
  }

  function specStageActive() {
    if (!isMulti() || !st.matchIds.length) return false;
    if (aiVs.active || (aiVs.lastMatch && !net.connected)) return false;
    var r = runner();
    return !!(st.spectator || st.puyoDead || (r && r.game_over));
  }

  function gridOrder() {
    return MR.gridOrder(st.matchIds, st.deadIds, me());
  }

  function gridPages() {
    return MR.gridPages(gridOrder().length, MOBILE_GRID_PAGE);
  }

  function gridPageIds() {
    var sl = MR.gridPageSlice(gridOrder(), st.specPage, MOBILE_GRID_PAGE);
    st.specPage = sl.page;
    return sl.ids;
  }

  function effectiveSpecView() {
    return MR.effectiveSpecView(st.specView, gridOrder().length);
  }

  function ensureFocusTarget() {
    var order = gridOrder();
    if (!order.length) { st.specTarget = null; return; }
    if (order.indexOf(st.specTarget) < 0) {
      st.specTarget = MR.pickBestSpecTarget(order, st.deadIds, st.specBoards);
    }
  }

  function specPickBest() {
    st.specTarget = MR.pickBestSpecTarget(gridOrder(), st.deadIds, st.specBoards);
    updateSpecWatch();
  }

  function requestOppBgIfNeeded(nick) {
    if (!aiVs.active && net.connected && st.netInMatch &&
        settings.bg_opts && settings.bg_opts.show_opp_bg &&
        nick && !st.specBgRequested.has(nick)) {
      if (net.requestBg(nick)) st.specBgRequested.add(nick);
    }
  }

  function updateSpecWatch() {
    if (!isMulti() || !net.connected) return;
    if (!specStageActive()) { specEnsure(); return; }
    var mode = effectiveSpecView();
    var targets = [];
    if (mode === "vs") {
      targets = gridOrder().slice(0, 2);
      targets.forEach(requestOppBgIfNeeded);
    } else if (mode === "grid") {
      targets = gridPageIds();
    } else {
      ensureFocusTarget();
      var order = gridOrder();
      if (st.specTarget) {
        targets.push(st.specTarget);
        requestOppBgIfNeeded(st.specTarget);
      }
      order.forEach(function (p) {
        if (p !== st.specTarget && targets.length < 5) targets.push(p);
      });
    }
    net.setWatch(targets);
  }

  function toggleSpecView() {
    if (!specStageActive()) return;
    if (effectiveSpecView() === "focus") {
      st.specView = "auto";
    } else {
      st.specView = "focus";
      ensureFocusTarget();
    }
    updateSpecWatch();
    markSpecStageDirty();
  }

  function stepSpecStage(step) {
    if (!specStageActive()) return;
    if (effectiveSpecView() === "grid") {
      var pages = gridPages();
      st.specPage = ((st.specPage + step) % pages + pages) % pages;
    } else {
      var order = gridOrder();
      if (!order.length) return;
      var i = order.indexOf(st.specTarget);
      if (i < 0) i = -step;
      st.specTarget = order[((i + step) % order.length + order.length) % order.length];
    }
    updateSpecWatch();
    markSpecStageDirty();
  }

  function onBoardTelemetry(nick, d) {
    var nowMs = Date.now();
    if (d.to && d.to.indexOf(":") >= 0) {
      var parts = d.to.split(":");
      if (parts.length === 3) {
        var seq = parseInt(parts[0], 10) || 0;
        var target = parts[1];
        var lines = parseInt(parts[2], 10) || 0;
        if (seq > (st.specLastAtkSeq[nick] || 0) && lines > 0) {
          st.specLastAtkSeq[nick] = seq;
          if (target && target !== "RANDOM" && st.matchIds.indexOf(target) >= 0) {
            st.specLastAttacker[target] = { by: nick, ts: nowMs };
            st.specHitFlash[target] = nowMs;
            st.specBeams.push({ src: nick, dst: target, n: lines, t0: nowMs });
            if (st.specBeams.length > 20) st.specBeams = st.specBeams.slice(-20);
            if (specStageActive()) markSpecStageDirty();
          }
        }
      }
    }
    if (st.specAutoCam && specStageActive() && effectiveSpecView() === "focus" &&
        !st.deadIds.has(nick) && nick !== st.specTarget && (nowMs - st.specAutoCamTs) >= 4000) {
      var score = ((d.cmb || 0) * 2) + ((d.b2b || 0) >= 2 ? 3 : 0) + (d.evt ? 4 : 0) + ((d.inc || 0) >= 6 ? 3 : 0);
      if (score >= 4) {
        st.specTarget = nick;
        st.specAutoCamTs = nowMs;
        updateSpecWatch();
      }
    }
  }

  function showSpecStage() {
    var elStage = doc.getElementById("specStage");
    if (!elStage) return;
    st.stageOpen = true;
    elStage.classList.add("on");
    elStage.setAttribute("aria-hidden", "false");
    markSpecStageDirty();
  }

  function hideSpecStage() {
    st.stageOpen = false;
    if (st.specRaf) {
      try { global.cancelAnimationFrame(st.specRaf); } catch (e) {}
      st.specRaf = 0;
    }
    var elStage = doc.getElementById("specStage");
    if (elStage) {
      elStage.classList.remove("on");
      elStage.setAttribute("aria-hidden", "true");
    }
  }

  function markSpecStageDirty() {
    st.specDirty = true;
    if (!st.stageOpen || st.specRaf) return;
    if (typeof global.requestAnimationFrame === "function") {
      st.specRaf = global.requestAnimationFrame(specStageFrame);
    } else {
      drawSpecStage();
    }
  }

  function specStageFrame() {
    st.specRaf = 0;
    if (!st.stageOpen || !specStageActive()) { hideSpecStage(); return; }
    var keepAnim = drawSpecStage();
    st.specDirty = false;
    if (keepAnim && typeof global.requestAnimationFrame === "function") {
      st.specRaf = global.requestAnimationFrame(specStageFrame);
    }
  }

  function boardInDanger(d) { return MR.boardInDanger(d); }
  function calcGhostY(d) { return MR.calcGhostY(d, NT.WIDTH, NT.HEIGHT, NT.SHAPES); }
  function formatRateJS(d) { return MR.formatRateJS(d); }

  function drawMiniPieceJS(ctx, pi, x, y, w, h, colors) {
    if (!(pi >= 0 && pi < 7) || !NT.SHAPES || !NT.SHAPES[pi]) return;
    var shape = NT.SHAPES[pi];
    var rows = shape.length, cols = shape[0].length;
    var cs = Math.max(2, Math.floor(Math.min((w - 4) / cols, (h - 4) / rows)));
    var ox = x + (w - cols * cs) / 2, oy = y + (h - rows * cs) / 2;
    ctx.fillStyle = (colors && colors[pi]) || "#38e8ff";
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        if (shape[r][c]) ctx.fillRect(ox + c * cs + 0.5, oy + r * cs + 0.5, Math.max(1, cs - 1), Math.max(1, cs - 1));
      }
    }
  }

  function drawStageBoardCard(ctx, nick, bx, by, bw, bh, th, detailed, fast, nowMs) {
    var d = st.specBoards[nick] || null;
    var dead = st.deadIds.has(nick);
    var isP = d ? (d.k === "p") : (st.matchKinds[nick] === "p");
    var W = isP ? 6 : (NT.WIDTH || 10);
    var HH = isP ? 12 : (NT.HEIGHT || 20);
    var danger = !dead && boardInDanger(d);
    var hit = (nowMs - (st.specHitFlash[nick] || 0)) < 350;
    var colors = (th && th.COLORS) || ["#00f0f0", "#f0f000", "#a000f0", "#00f000", "#f00000", "#0000f0", "#f0a000"];

    ctx.fillStyle = (th && th.C_PANEL) || "#12182b";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = (danger || hit) ? "#ff4757" : (dead ? "#48526e" : ((th && th.C_CYAN) || "#38e8ff"));
    ctx.lineWidth = (danger || hit) ? 2 : 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

    var hdrH = detailed ? Math.max(18, Math.min(26, Math.floor(bh * 0.08))) : Math.max(15, Math.min(20, Math.floor(bh * 0.13)));
    var ftrH = detailed ? Math.max(18, Math.min(24, Math.floor(bh * 0.08))) : Math.max(14, Math.min(18, Math.floor(bh * 0.11)));
    var sideW = (detailed && !isP && bw >= 180) ? Math.max(26, Math.min(48, Math.floor(bw * 0.17))) : 0;
    var gbW = Math.max(4, Math.min(7, Math.floor(bw * 0.025)));

    // Header
    var rk = st.elimRank[nick];
    var nameTxt = (nick || "-") + (dead ? (rk ? (" #" + rk) : " 💀") : "");
    ctx.fillStyle = dead ? "#8a96b8" : ((th && th.C_TEXT) || "#e8eefc");
    ctx.font = "700 " + Math.max(9, Math.min(12, Math.floor(hdrH * 0.55))) + "px sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(nameTxt.slice(0, 14), bx + 6, by + hdrH / 2);
    if (d) {
      ctx.fillStyle = dead ? "#8a96b8" : ((th && th.C_CYAN) || "#38e8ff");
      ctx.textAlign = "right";
      ctx.fillText(d.ln + "L", bx + bw - 6, by + hdrH / 2);
    }

    var availW = Math.max(18, bw - sideW * 2 - gbW - 12);
    var availH = Math.max(18, bh - hdrH - ftrH - 6);
    var cell = Math.max(3, Math.floor(Math.min(availW / W, availH / HH)));
    var pbw = cell * W, pbh = cell * HH;
    var ox = bx + (bw - pbw) / 2;
    var oy = by + hdrH + (availH - pbh) / 2;

    st.specBoardBoxes[nick] = [ox, oy, ox + pbw, oy + pbh];
    st.specCardRects.push({ x1: bx, y1: by, x2: bx + bw, y2: by + bh, nick: nick });

    // Board BG + Opp BG
    ctx.fillStyle = (th && th.C_BG) || "#0a0e1a";
    ctx.fillRect(ox, oy, pbw, pbh);
    if (detailed && !fast && settings.bg_opts && settings.bg_opts.show_opp_bg && st.specBgImgs[nick]) {
      try {
        ctx.save();
        ctx.globalAlpha = dead ? 0.25 : 0.45;
        ctx.drawImage(st.specBgImgs[nick], ox, oy, pbw, pbh);
        ctx.restore();
      } catch (e) {}
    }

    // Ghost piece (detailed Tetris only, y=-1 safe)
    if (d && detailed && !fast && !dead && !isP) {
      var gy = calcGhostY(d);
      if (gy !== null && NT.SHAPES && NT.SHAPES[d.pi]) {
        var gShape = rotateShapeJS(NT.SHAPES[d.pi], d.r || 0);
        ctx.strokeStyle = colors[d.pi] || "#ffffff";
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 1;
        for (var gr = 0; gr < gShape.length; gr++) {
          for (var gc = 0; gc < gShape[gr].length; gc++) {
            var yy = gy + gr;
            if (gShape[gr][gc] && yy >= 0) {
              ctx.strokeRect(ox + (d.x + gc) * cell + 1, oy + yy * cell + 1, Math.max(1, cell - 2), Math.max(1, cell - 2));
            }
          }
        }
        ctx.globalAlpha = 1;
      }
    }

    // Cells + active piece
    if (d) {
      ctx.save();
      if (dead) ctx.globalAlpha = 0.45;
      if (isP) {
        var vis = d.b.slice(6);
        for (var i = 0; i < vis.length; i++) {
          var pv = vis.charCodeAt(i) - 48;
          if (!pv) continue;
          var vy = Math.floor(i / 6), vx = i % 6;
          ctx.fillStyle = PUYO_PALETTE[pv] || "#9aa3b8";
          ctx.beginPath();
          ctx.arc(ox + (vx + 0.5) * cell, oy + (vy + 0.5) * cell, Math.max(1.5, cell * 0.42), 0, Math.PI * 2);
          ctx.fill();
        }
        if (d.pi >= 11 && d.pi <= 44 && !dead) {
          var pc = Math.floor(d.pi / 10), cc = d.pi % 10;
          var dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
          var dr = dirs[((d.r || 0) % 4 + 4) % 4];
          [[d.x, d.y, pc], [d.x + dr[0], d.y + dr[1], cc]].forEach(function (pt) {
            var pvy = pt[1] - 1;
            if (pt[0] >= 0 && pt[0] < 6 && pvy >= 0 && pvy < 12 && PUYO_PALETTE[pt[2]]) {
              ctx.fillStyle = PUYO_PALETTE[pt[2]];
              ctx.beginPath();
              ctx.arc(ox + (pt[0] + 0.5) * cell, oy + (pvy + 0.5) * cell, Math.max(1.5, cell * 0.42), 0, Math.PI * 2);
              ctx.fill();
            }
          });
        }
      } else {
        for (var j = 0; j < d.b.length; j++) {
          var v = d.b.charCodeAt(j) - 48;
          if (!v) continue;
          var ty = Math.floor(j / W), tx = j % W;
          ctx.fillStyle = v === 8 ? "#6c7486" : (colors[v - 1] || "#38e8ff");
          ctx.fillRect(ox + tx * cell + (fast ? 0 : 0.5), oy + ty * cell + (fast ? 0 : 0.5),
            fast ? cell : Math.max(1, cell - 1), fast ? cell : Math.max(1, cell - 1));
        }
        if (d.pi >= 0 && d.pi < 7 && !dead && NT.SHAPES && NT.SHAPES[d.pi]) {
          var shape = rotateShapeJS(NT.SHAPES[d.pi], d.r || 0);
          ctx.fillStyle = colors[d.pi] || "#ffffff";
          for (var sr = 0; sr < shape.length; sr++) {
            for (var sc = 0; sc < shape[sr].length; sc++) {
              var ay = d.y + sr;
              if (shape[sr][sc] && ay >= 0) {
                ctx.fillRect(ox + (d.x + sc) * cell + 0.5, oy + ay * cell + 0.5, Math.max(1, cell - 1), Math.max(1, cell - 1));
              }
            }
          }
        }
      }
      ctx.restore();
    } else {
      ctx.fillStyle = "#6c7486";
      ctx.font = "600 10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("대기 중...", ox + pbw / 2, oy + pbh / 2);
    }

    // Garbage bar
    var gx = ox - gbW - 2;
    ctx.fillStyle = "#1b1f2e";
    ctx.fillRect(gx, oy, gbW, pbh);
    if (d && d.inc > 0 && !dead) {
      var gh = Math.min(pbh, pbh * (Math.min(d.inc, HH) / HH));
      ctx.fillStyle = d.inc >= 6 ? "#ff3b3b" : "#ff8c42";
      ctx.fillRect(gx, oy + pbh - gh, gbW, gh);
    }

    // HOLD & NEXT(3)
    if (sideW >= 26) {
      var hx = Math.max(bx + 3, gx - sideW - 3);
      var hw = Math.min(sideW, Math.max(20, gx - hx - 2));
      var hh = Math.min(hw + 12, Math.floor(pbh * 0.28));
      ctx.fillStyle = "#0a0e1a";
      ctx.fillRect(hx, oy, hw, hh);
      ctx.strokeStyle = "#232c47";
      ctx.strokeRect(hx + 0.5, oy + 0.5, hw - 1, hh - 1);
      ctx.fillStyle = "#8a96b8";
      ctx.font = "700 7px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("HOLD", hx + hw / 2, oy + 6);
      if (d && d.h >= 0) drawMiniPieceJS(ctx, d.h, hx, oy + 10, hw, hh - 10, colors);

      var nxX = ox + pbw + 4;
      var nw = Math.min(sideW, Math.max(20, bx + bw - nxX - 3));
      var nh = Math.min(Math.floor(pbh * 0.58), nw * 3 + 14);
      ctx.fillStyle = "#0a0e1a";
      ctx.fillRect(nxX, oy, nw, nh);
      ctx.strokeStyle = "#232c47";
      ctx.strokeRect(nxX + 0.5, oy + 0.5, nw - 1, nh - 1);
      ctx.fillStyle = "#8a96b8";
      ctx.fillText("NEXT", nxX + nw / 2, oy + 6);
      var q = (d && Array.isArray(d.nx)) ? d.nx : [];
      var slotH = Math.max(10, (nh - 12) / 3);
      for (var qi = 0; qi < Math.min(3, q.length); qi++) {
        drawMiniPieceJS(ctx, q[qi], nxX, oy + 10 + qi * slotH, nw, slotH, colors);
      }
    }

    // Callout badge
    if (d && !dead) {
      var badges = [];
      if (d.evt) badges.push(d.evt);
      if ((d.cmb || 0) >= 2) badges.push(d.cmb + " CMB");
      if ((d.b2b || 0) >= 2) badges.push("B2B x" + d.b2b);
      if (badges.length) {
        ctx.fillStyle = "rgba(17,22,36,0.88)";
        ctx.fillRect(ox + 2, oy + 3, pbw - 4, 16);
        ctx.strokeStyle = "#ffca3a";
        ctx.strokeRect(ox + 2.5, oy + 3.5, pbw - 5, 15);
        ctx.fillStyle = "#ffca3a";
        ctx.font = "700 9px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(badges.slice(0, 2).join(" · "), ox + pbw / 2, oy + 11);
      }
    }

    // KO overlay
    if (dead) {
      ctx.fillStyle = "rgba(20,9,13,0.82)";
      ctx.fillRect(ox, oy + pbh * 0.38, pbw, pbh * 0.24);
      ctx.strokeStyle = "#ff4757";
      ctx.strokeRect(ox + 0.5, oy + pbh * 0.38, pbw - 1, pbh * 0.24);
      ctx.fillStyle = "#ff5c6c";
      ctx.font = "800 " + Math.max(10, Math.min(18, Math.floor(pbw * 0.16))) + "px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(rk ? ("KO #" + rk) : "KO", ox + pbw / 2, oy + pbh / 2);
    }

    // Footer PPS / APM
    var rate = formatRateJS(d);
    ctx.fillStyle = dead ? "#8a96b8" : ((th && th.C_TEXT) || "#e8eefc");
    ctx.font = "700 " + Math.max(8, Math.min(10, Math.floor(ftrH * 0.5))) + "px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(detailed ? ("PPS " + rate.pps + " · APM " + rate.apm) : ("PPS " + rate.pps), bx + bw / 2, by + bh - ftrH / 2);
  }

  function drawSpecStage() {
    var cv = doc.getElementById("specStageCv");
    if (!cv) return false;
    var wrap = cv.parentElement;
    var W = Math.max(280, (wrap && wrap.clientWidth) || global.innerWidth || 360);
    var Hh = Math.max(240, (wrap && wrap.clientHeight) || (global.innerHeight - 90) || 480);
    var dpr = Math.min(2, global.devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hh * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(Hh * dpr);
    }
    var ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var th = UI.theme || {};
    var nowMs = Date.now();
    ctx.fillStyle = th.C_BG || "#0a0e1a";
    ctx.fillRect(0, 0, W, Hh);

    // Update top bar labels
    var elTitle = doc.getElementById("ssTitle");
    var elAlive = doc.getElementById("ssAlive");
    var elView = doc.getElementById("ssViewBtn");
    var elAuto = doc.getElementById("ssAutoBtn");
    var mode = effectiveSpecView();
    if (elTitle) {
      if (st.matchResult) elTitle.textContent = "🏆 우승: " + (st.matchResult.winner || "없음");
      else if (!st.spectator) elTitle.textContent = "💀 탈락 관전";
      else elTitle.textContent = "● LIVE SPECTATE";
    }
    if (elAlive) elAlive.textContent = "ALIVE " + st.aliveNow + "/" + st.matchIds.length;
    if (elView) elView.textContent = mode === "vs" ? "1v1" : (mode === "focus" ? "FOCUS" : ("GRID " + (st.specPage + 1) + "/" + gridPages()));
    if (elAuto) {
      elAuto.textContent = st.specAutoCam ? "AUTO ON" : "AUTO";
      elAuto.classList.toggle("on", !!st.specAutoCam);
    }

    st.specBoardBoxes = {};
    st.specCardRects = [];
    var pad = 8, sw = W - pad * 2, sh = Hh - pad * 2;
    var order = gridOrder();
    if (!order.length) {
      ctx.fillStyle = "#8a96b8";
      ctx.font = "700 13px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("관전할 플레이어가 없어요.", W / 2, Hh / 2);
    } else if (mode === "vs") {
      var pair = order.slice(0, 2);
      var gap = pair.length === 2 ? 20 : 0;
      var cw = (sw - gap) / pair.length;
      for (var vi = 0; vi < pair.length; vi++) {
        drawStageBoardCard(ctx, pair[vi], pad + vi * (cw + gap), pad, cw, sh, th, true, false, nowMs);
      }
      if (pair.length === 2) {
        ctx.fillStyle = "#ffca3a";
        ctx.font = "800 14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("VS", pad + cw + gap / 2, pad + sh / 2);
      }
    } else if (mode === "focus") {
      ensureFocusTarget();
      var others = order.filter(function (p) { return p !== st.specTarget; }).slice(0, 4);
      var landscape = W >= Hh;
      if (landscape && others.length) {
        var stripW = Math.min(150, Math.max(100, Math.floor(sw * 0.26)));
        var mainW = sw - stripW - 8;
        drawStageBoardCard(ctx, st.specTarget, pad, pad, mainW, sh, th, true, false, nowMs);
        var ch = (sh - 6 * (others.length - 1)) / others.length;
        for (var fi = 0; fi < others.length; fi++) {
          drawStageBoardCard(ctx, others[fi], pad + mainW + 8, pad + fi * (ch + 6), stripW, ch, th, false, true, nowMs);
        }
      } else if (others.length) {
        var stripH = Math.min(130, Math.max(88, Math.floor(sh * 0.24)));
        var mainH = sh - stripH - 8;
        drawStageBoardCard(ctx, st.specTarget, pad, pad, sw, mainH, th, true, false, nowMs);
        var mcw = (sw - 6 * (others.length - 1)) / others.length;
        for (var pi = 0; pi < others.length; pi++) {
          drawStageBoardCard(ctx, others[pi], pad + pi * (mcw + 6), pad + mainH + 8, mcw, stripH, th, false, true, nowMs);
        }
      } else {
        drawStageBoardCard(ctx, st.specTarget, pad, pad, sw, sh, th, true, false, nowMs);
      }
    } else {
      var pageIds = gridPageIds();
      var fastMode = order.length >= 5;
      var cols = (W >= Hh) ? (pageIds.length <= 2 ? 2 : 3) : 2;
      var rows = Math.max(1, Math.ceil(pageIds.length / cols));
      var gGap = 6;
      var gcw = (sw - gGap * (cols - 1)) / cols;
      var gch = (sh - gGap * (rows - 1)) / rows;
      for (var gi = 0; gi < pageIds.length; gi++) {
        var gr = Math.floor(gi / cols), gc = gi % cols;
        drawStageBoardCard(ctx, pageIds[gi], pad + gc * (gcw + gGap), pad + gr * (gch + gGap),
          gcw, gch, th, !fastMode, fastMode, nowMs);
      }
    }

    // Prune & draw beams, kill feed, floating emotes
    st.specBeams = st.specBeams.filter(function (b) { return (nowMs - b.t0) <= 550; });
    st.specKillFeed = st.specKillFeed.filter(function (k) { return (nowMs - k.ts) <= 6000; });
    st.specFloatEmotes = st.specFloatEmotes.filter(function (e) { return (nowMs - e.ts) <= 4000; });

    st.specBeams.forEach(function (b) {
      var sb = st.specBoardBoxes[b.src], db = st.specBoardBoxes[b.dst];
      if (!sb || !db) return;
      var t = Math.min(1, (nowMs - b.t0) / 550);
      var x0 = (sb[0] + sb[2]) / 2, y0 = (sb[1] + sb[3]) / 2;
      var x2 = (db[0] + db[2]) / 2, y2 = (db[1] + db[3]) / 2;
      var cx = (x0 + x2) / 2, cy = Math.min(y0, y2) - 42;
      var u = 1 - t;
      var hx = u * u * x0 + 2 * u * t * cx + t * t * x2;
      var hy = u * u * y0 + 2 * u * t * cy + t * t * y2;
      var tTail = Math.max(0, t - 0.25), ut = 1 - tTail;
      var tx = ut * ut * x0 + 2 * ut * tTail * cx + tTail * tTail * x2;
      var ty = ut * ut * y0 + 2 * ut * tTail * cy + tTail * tTail * y2;
      var bCol = b.n >= 4 ? "#ff4757" : "#ffca3a";
      ctx.strokeStyle = bCol;
      ctx.lineWidth = Math.max(3, Math.min(7, b.n + 2));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(hx, hy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = bCol;
      ctx.font = "800 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("+" + b.n, hx, hy - 12);
    });

    // Kill feed (top-right)
    var fy = 10;
    st.specKillFeed.slice(-3).forEach(function (kf) {
      ctx.fillStyle = "rgba(22,18,29,0.88)";
      ctx.fillRect(W - 196, fy, 188, 20);
      ctx.strokeStyle = "#ff5c6c";
      ctx.lineWidth = 1;
      ctx.strokeRect(W - 195.5, fy + 0.5, 187, 19);
      ctx.fillStyle = "#ffd6dc";
      ctx.font = "700 10px sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(kf.text.slice(0, 26), W - 14, fy + 10);
      fy += 24;
    });

    // Floating emotes (bottom-left)
    var ey = Hh - 24;
    st.specFloatEmotes.slice(-3).forEach(function (fe) {
      var lift = Math.floor((nowMs - fe.ts) / 140);
      ctx.fillStyle = "rgba(20,32,51,0.88)";
      ctx.fillRect(10, ey - lift - 10, Math.min(W - 20, 210), 20);
      ctx.strokeStyle = "#4dd0e1";
      ctx.lineWidth = 1;
      ctx.strokeRect(10.5, ey - lift - 9.5, Math.min(W - 20, 210) - 1, 19);
      ctx.fillStyle = "#e8f8ff";
      ctx.font = "700 10px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText((fe.nick + ": " + fe.text).slice(0, 26), 16, ey - lift);
      ey -= 24;
    });

    // Winner banner for non-participant spectators (4s before returning to waiting)
    if (st.matchResult && st.spectator) {
      ctx.fillStyle = "rgba(10,14,26,0.85)";
      ctx.fillRect(W * 0.12, Hh * 0.38, W * 0.76, 74);
      ctx.strokeStyle = "#ffca3a";
      ctx.lineWidth = 2;
      ctx.strokeRect(W * 0.12, Hh * 0.38, W * 0.76, 74);
      ctx.fillStyle = "#ffca3a";
      ctx.font = "800 18px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("🏆 우승: " + (st.matchResult.winner || "없음"), W / 2, Hh * 0.38 + 26);
      ctx.fillStyle = "#e8eefc";
      ctx.font = "600 11px sans-serif";
      ctx.fillText("잠시 후 대기실로 돌아가요...", W / 2, Hh * 0.38 + 52);
    }

    return !!(st.specBeams.length || st.specKillFeed.length || st.specFloatEmotes.length);
  }

  // Bind #specStage controls
  (function bindSpecStageControls() {
    var vBtn = doc.getElementById("ssViewBtn");
    var aBtn = doc.getElementById("ssAutoBtn");
    var pBtn = doc.getElementById("ssPrevBtn");
    var nBtn = doc.getElementById("ssNextBtn");
    var lBtn = doc.getElementById("ssLeaveBtn");
    var cv = doc.getElementById("specStageCv");
    var emBar = doc.getElementById("ssEmotes");
    if (vBtn) vBtn.addEventListener("click", toggleSpecView);
    if (aBtn) aBtn.addEventListener("click", function () { st.specAutoCam = !st.specAutoCam; markSpecStageDirty(); });
    if (pBtn) pBtn.addEventListener("click", function () { stepSpecStage(-1); });
    if (nBtn) nBtn.addEventListener("click", function () { stepSpecStage(1); });
    if (lBtn) lBtn.addEventListener("click", function () { leaveMatch(); UI.goMenu(); });
    if (emBar) {
      QUICK_EMOTES.forEach(function (em) {
        var b = mk("button", "", em, emBar);
        b.addEventListener("click", function () { net.sendChat(em, true); });
      });
    }
    var cToggle = doc.getElementById("ssChatToggle");
    var cBody = doc.getElementById("ssChatBody");
    var cIn = doc.getElementById("ssChatIn");
    var cCnt = doc.getElementById("ssChatCnt");
    var cSend = doc.getElementById("ssChatSend");
    var cUnread = doc.getElementById("ssChatUnread");
    function updateChatCnt() {
      if (!cIn || !cCnt) return;
      var chars = Array.from(cIn.value);
      if (chars.length > 100) {
        cIn.value = chars.slice(0, 100).join("");
        chars = chars.slice(0, 100);
      }
      cCnt.textContent = chars.length + "/100";
      cCnt.classList.toggle("warn", chars.length >= 90);
    }
    function doSendSpecChat() {
      if (!cIn) return;
      var txt = Array.from(cIn.value.trim()).slice(0, 100).join("");
      if (txt && net.connected) {
        if (net.sendChat(txt, false)) {
          cIn.value = "";
          updateChatCnt();
        }
      }
      cIn.blur();
    }
    if (cToggle && cBody) {
      cToggle.addEventListener("click", function () {
        st.specChatOpen = !st.specChatOpen;
        cBody.style.display = st.specChatOpen ? "" : "none";
        if (st.specChatOpen) {
          st.specChatUnread = 0;
          if (cUnread) cUnread.style.display = "none";
        } else if (cIn) {
          cIn.blur();
        }
        markSpecStageDirty();
      });
    }
    if (cIn) {
      cIn.addEventListener("input", updateChatCnt);
      cIn.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cIn.blur(); }
        else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); doSendSpecChat(); }
      });
    }
    if (cSend) cSend.addEventListener("click", doSendSpecChat);
    if (cv) {
      cv.addEventListener("pointerdown", function (e) {
        if (!specStageActive()) return;
        var rect = cv.getBoundingClientRect();
        var x = e.clientX - rect.left, y = e.clientY - rect.top;
        for (var i = 0; i < st.specCardRects.length; i++) {
          var rc = st.specCardRects[i];
          if (x >= rc.x1 && x <= rc.x2 && y >= rc.y1 && y <= rc.y2) {
            st.specTarget = rc.nick;
            st.specView = "focus";
            updateSpecWatch();
            markSpecStageDirty();
            return;
          }
        }
      });
    }
    global.addEventListener("resize", function () {
      if (st.stageOpen && specStageActive()) markSpecStageDirty();
    });
  })();

    return {
      resetSpecFx: resetSpecFx,
      specStageActive: specStageActive,
      gridOrder: gridOrder,
      gridPages: gridPages,
      gridPageIds: gridPageIds,
      effectiveSpecView: effectiveSpecView,
      ensureFocusTarget: ensureFocusTarget,
      specPickBest: specPickBest,
      requestOppBgIfNeeded: requestOppBgIfNeeded,
      updateSpecWatch: updateSpecWatch,
      toggleSpecView: toggleSpecView,
      stepSpecStage: stepSpecStage,
      onBoardTelemetry: onBoardTelemetry,
      showSpecStage: showSpecStage,
      hideSpecStage: hideSpecStage,
      markSpecStageDirty: markSpecStageDirty,
      drawSpecStage: drawSpecStage,
      appendSpecChat: appendSpecChat
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
