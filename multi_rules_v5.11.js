/*
 * NEON TETRIS v5.11.0 — multi_rules_v5.11.js (Domain / Pure Multiplayer Rules)
 * Extracted from multi_v5.8.js: series scoring (FT1~FT3), handicap cycling, random roulette,
 * target selection, spectate AUTO-CAM / grid ordering, danger / ghost Y / PPS-APM telemetry.
 * Zero DOM/browser/network dependencies. Load after core_v5.8.js.
 */
(function (global) {
  "use strict";
  var NT = global.NT || (global.NT = {});

  var MOBILE_GRID_PAGE = 6;
  var ATK_MULT_STEPS = [1.0, 1.25, 1.5, 0.5, 0.75];
  var START_GARBAGE_STEPS = [0, 2, 4, 6];

  function cycleHandicapLimit(currentLim, field) {
    var d = Object.assign({}, currentLim || {});
    if (field === "atk_mult") {
      var cur = (typeof d.atk_mult === "number") ? d.atk_mult : 1.0;
      var idx = ATK_MULT_STEPS.indexOf(cur);
      var nxt = ATK_MULT_STEPS[(idx + 1) % ATK_MULT_STEPS.length];
      if (Math.abs(nxt - 1.0) < 0.01) delete d.atk_mult;
      else d.atk_mult = nxt;
    } else if (field === "start_garbage") {
      var gcur = Math.trunc(Number(d.start_garbage) || 0);
      var gidx = START_GARBAGE_STEPS.indexOf(gcur);
      var gnxt = START_GARBAGE_STEPS[(gidx + 1) % START_GARBAGE_STEPS.length];
      if (gnxt <= 0) delete d.start_garbage;
      else d.start_garbage = gnxt;
    }
    return Object.keys(d).length ? d : null;
  }

  function applySeriesOutcome(seriesScores, sessionWins, winner, seriesTarget) {
    var nextSeries = Object.assign({}, seriesScores || {});
    var nextSession = Object.assign({}, sessionWins || {});
    var ft = Math.max(1, Math.trunc(Number(seriesTarget) || 1));
    if (!winner) {
      return {
        seriesScores: nextSeries,
        sessionWins: nextSession,
        seriesMsg: "",
        shouldScheduleNext: false,
        finishedSeries: false
      };
    }
    if (ft >= 2) {
      nextSeries[winner] = (nextSeries[winner] || 0) + 1;
      var wSc = nextSeries[winner];
      if (wSc >= ft) {
        nextSession[winner] = (nextSession[winner] || 0) + 1;
        return {
          seriesScores: {},
          sessionWins: nextSession,
          seriesMsg: " (FT" + ft + " 최종 우승! 누적 " + nextSession[winner] + "승)",
          shouldScheduleNext: false,
          finishedSeries: true
        };
      }
      return {
        seriesScores: nextSeries,
        sessionWins: nextSession,
        seriesMsg: " (세트 " + wSc + "/" + ft + " — 4초 후 다음 세트)",
        shouldScheduleNext: true,
        finishedSeries: false
      };
    }
    nextSession[winner] = (nextSession[winner] || 0) + 1;
    return {
      seriesScores: nextSeries,
      sessionWins: nextSession,
      seriesMsg: " (누적 " + nextSession[winner] + "승)",
      shouldScheduleNext: false,
      finishedSeries: true
    };
  }

  function pickRandomRulePreset(presets, randFn) {
    var names = Object.keys(presets || {});
    if (!names.length) return null;
    var r = typeof randFn === "function" ? randFn() : Math.random();
    var idx = Math.max(0, Math.min(names.length - 1, Math.floor(r * names.length)));
    return names[idx];
  }

  function isDead(deadIds, nick) {
    if (!deadIds) return false;
    return typeof deadIds.has === "function" ? deadIds.has(nick) : deadIds.indexOf(nick) >= 0;
  }

  function aliveOthers(matchIds, deadIds, myNick) {
    return (matchIds || []).filter(function (p) { return p !== myNick && !isDead(deadIds, p); });
  }

  function resolveTarget(matchIds, deadIds, myNick, targetMode, lastAttacker) {
    var others = aliveOthers(matchIds, deadIds, myNick);
    if (targetMode === "COUNTER") return others.indexOf(lastAttacker) >= 0 ? lastAttacker : "RANDOM";
    return others.indexOf(targetMode) >= 0 ? targetMode : "RANDOM";
  }

  function nextTargetMode(matchIds, deadIds, myNick, currentMode) {
    var options = ["RANDOM", "COUNTER"].concat(aliveOthers(matchIds, deadIds, myNick));
    var cur = options.indexOf(currentMode) >= 0 ? currentMode : "RANDOM";
    return options[(options.indexOf(cur) + 1) % options.length];
  }

  function gridOrder(matchIds, deadIds, myNick) {
    var others = (matchIds || []).filter(function (p) { return p !== myNick; });
    return others.filter(function (p) { return !isDead(deadIds, p); })
      .concat(others.filter(function (p) { return isDead(deadIds, p); }));
  }

  function gridPages(orderLen, pageSize) {
    var ps = pageSize || MOBILE_GRID_PAGE;
    return Math.max(1, Math.ceil((orderLen || 0) / ps));
  }

  function gridPageSlice(order, page, pageSize) {
    var ps = pageSize || MOBILE_GRID_PAGE;
    var pages = gridPages(order.length, ps);
    var safePage = Math.max(0, Math.min(page || 0, pages - 1));
    var s = safePage * ps;
    return { page: safePage, ids: order.slice(s, s + ps) };
  }

  function effectiveSpecView(specView, orderLen) {
    if (specView === "auto") return orderLen <= 2 ? "vs" : "grid";
    if (specView === "focus" || specView === "single") return "focus";
    return "grid";
  }

  function pickBestSpecTarget(order, deadIds, specBoards) {
    if (!order || !order.length) return null;
    var alive = order.filter(function (p) { return !isDead(deadIds, p); });
    if (alive.length) {
      alive.sort(function (a, b) {
        return ((specBoards && specBoards[b] && specBoards[b].ln) || -1) -
               ((specBoards && specBoards[a] && specBoards[a].ln) || -1);
      });
      return alive[0];
    }
    return order[0];
  }

  function boardInDanger(d) {
    if (!d) return false;
    if ((d.inc || 0) >= 6) return true;
    var b = d.b || "";
    if (d.k === "p") {
      for (var i = 6; i < Math.min(18, b.length); i++) if (b[i] !== "0") return true;
      return false;
    }
    for (var j = 0; j < Math.min(40, b.length); j++) if (b[j] !== "0") return true;
    return false;
  }

  function rotateShapeJS(shape, rot) {
    var cur = shape.map(function (row) { return row.slice(); });
    var times = ((rot % 4) + 4) % 4;
    for (var t = 0; t < times; t++) {
      var rows = cur.length, cols = cur[0].length, next = [];
      for (var c = 0; c < cols; c++) {
        var nr = [];
        for (var r = rows - 1; r >= 0; r--) nr.push(cur[r][c]);
        next.push(nr);
      }
      cur = next;
    }
    return cur;
  }

  function calcGhostY(d, width, height, shapes) {
    var pi = d && d.pi;
    if (!(pi >= 0 && pi < 7) || d.k === "p") return null;
    var b = d.b || "";
    var W = width || NT.WIDTH || 10, HH = height || NT.HEIGHT || 20;
    var SH = shapes || NT.SHAPES;
    if (b.length !== W * HH || !SH || !SH[pi]) return null;
    var shape = rotateShapeJS(SH[pi], d.r || 0);
    var px = d.x || 0, py = d.y || 0, gy = py;
    while (true) {
      var nyBase = gy + 1, blocked = false;
      for (var r = 0; r < shape.length && !blocked; r++) {
        for (var c = 0; c < shape[r].length; c++) {
          if (!shape[r][c]) continue;
          var nx = px + c, ny = nyBase + r;
          if (nx < 0 || nx >= W || ny >= HH) { blocked = true; break; }
          if (ny >= 0 && b[ny * W + nx] !== "0") { blocked = true; break; }
        }
      }
      if (blocked) break;
      gy = nyBase;
      if (gy > HH) break;
    }
    return gy !== py ? gy : null;
  }

  function formatRateJS(d) {
    var el = (d && d.el) || 0;
    if (el < 3) return { pps: "--", apm: "--" };
    return { pps: ((d.pc || 0) / el).toFixed(2), apm: (((d.atk || 0) * 60) / el).toFixed(1) };
  }


  function applyAiSeriesOutcome(seriesScores, winner, seriesTarget) {
    var nextSeries = Object.assign({}, seriesScores || {});
    var ft = Math.max(1, Math.trunc(Number(seriesTarget) || 1));
    if (!winner || ft < 2) {
      return { seriesScores: {}, seriesMsg: "", shouldScheduleNext: false, finishedSeries: true };
    }
    nextSeries[winner] = (nextSeries[winner] || 0) + 1;
    var wSc = nextSeries[winner];
    if (wSc >= ft) {
      return {
        seriesScores: {},
        seriesMsg: " (FT" + ft + " 최종 종료!)",
        shouldScheduleNext: false,
        finishedSeries: true
      };
    }
    return {
      seriesScores: nextSeries,
      seriesMsg: " (세트 " + wSc + "/" + ft + " — 3초 후 다음 세트)",
      shouldScheduleNext: true,
      finishedSeries: false
    };
  }

  NT.MultiRules = {
    MOBILE_GRID_PAGE: MOBILE_GRID_PAGE,
    ATK_MULT_STEPS: ATK_MULT_STEPS,
    START_GARBAGE_STEPS: START_GARBAGE_STEPS,
    cycleHandicapLimit: cycleHandicapLimit,
    applySeriesOutcome: applySeriesOutcome,
    applyAiSeriesOutcome: applyAiSeriesOutcome,
    pickRandomRulePreset: pickRandomRulePreset,
    aliveOthers: aliveOthers,
    resolveTarget: resolveTarget,
    nextTargetMode: nextTargetMode,
    gridOrder: gridOrder,
    gridPages: gridPages,
    gridPageSlice: gridPageSlice,
    effectiveSpecView: effectiveSpecView,
    pickBestSpecTarget: pickBestSpecTarget,
    boardInDanger: boardInDanger,
    rotateShapeJS: rotateShapeJS,
    calcGhostY: calcGhostY,
    formatRateJS: formatRateJS
  };
})(typeof window !== "undefined" ? window : globalThis);
