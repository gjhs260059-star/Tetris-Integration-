/*
 * NEON TETRIS v5.9.1-mobile — puyo_core_v5.9.js
 * ---------------------------------------------------------------
 * Pure JS Puyo Puyo engine + 4-tier PuyoAI + Canvas jelly renderer.
 * 100% rule/score/protocol parity with PC puyo.py v5.9.1:
 *   - 6x12 visible board + 13th ghost row (row 0 excluded from chains)
 *   - 4 colors (1..4) + Ojama (5), NEXT 2 pairs, classic scoring + ALL CLEAR (+2100)
 *   - Wall/floor kicks, 2-tap 180° quick-turn (450ms), chigiri gravity, 420ms lock delay (6 resets)
 *   - Versus incoming offset, 0-chain ojama drop (puyo_max_drop carry), 9-key boardSnapshot (k: "p")
 */
(function (global) {
  "use strict";

  var NT = global.NT || (global.NT = {});

  var PUYO_W = 6;
  var PUYO_VISIBLE_H = 12;
  var PUYO_TOTAL_H = 13;
  var SPAWN_X = 2;
  var DEAD_ROW = 1;
  var NUM_COLORS = 4;
  var OJAMA_COLOR = 5;

  var DIR_OFFSETS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  var CHAIN_POWER = [
    0, 0, 8, 16, 32, 64, 96, 128, 160, 192,
    224, 256, 288, 320, 352, 384, 416, 448, 480, 512
  ];
  var GROUP_BONUS = { 4: 0, 5: 2, 6: 3, 7: 4, 8: 5, 9: 6, 10: 7 };
  var COLOR_BONUS = { 1: 0, 2: 3, 3: 6, 4: 12, 5: 24 };
  var ALL_CLEAR_BONUS = 2100;

  var QUICK_TURN_WINDOW = 450;   // ms
  var LOCK_DELAY = 420;          // ms
  var MAX_LOCK_RESETS = 6;
  var SOFT_DROP_MS = 45;
  var MAX_LEVEL = 15;
  var COUNTDOWN_NUM_MS = 700;
  var COUNTDOWN_GO_MS = 500;

  // [base, highlight, dark]
  var PUYO_COLORS = {
    1: ["#FF3B6B", "#FF9BB3", "#8A1030"],
    2: ["#2BFF88", "#A8FFCE", "#0C7A3D"],
    3: ["#29C7FF", "#A8E8FF", "#0E5A8A"],
    4: ["#FFD93D", "#FFF2A8", "#8F6B00"],
    5: ["#9AA3B8", "#E6ECF8", "#4A5264"]
  };

  // PuyoAI 난이도 (PC puyo.py PUYO_AI_LEVELS 와 동일).
  // 측정(헤드리스): 초당 쌍 0.6 / 1.0 / 1.65 / 2.6 / 3.3 · 최대 연쇄 2.5 / 4 / 6 / 8 / 11~13
  var AI_LEVELS = {
    "초급": { step_ms: 1650, jitter: 450, noise: 30.0, miss: 0.12, miss_top: 4, style: 0, fire: 1, pot_w: 0 },
    "중급": { step_ms: 1000, jitter: 250, noise: 20.0, miss: 0.08, miss_top: 3, style: 1, fire: 2, pot_w: 15 },
    "상급": { step_ms: 600, jitter: 120, noise: 6.0, miss: 0.02, miss_top: 3, style: 1, fire: 5, pot_w: 40 },
    "마스터": { step_ms: 380, jitter: 50, noise: 0.0, miss: 0.0, miss_top: 0, style: 1, fire: 8, pot_w: 45 },
    "챔피언": { step_ms: 300, jitter: 40, noise: 0.0, miss: 0.0, miss_top: 0, style: 1, fire: 10, pot_w: 70,
               look: 1, look_top: 6, harass: 1, hmax: 13, hpen: 10, c2max: 10, waste: 80, inc_danger: 6, fill: 60,
               pat: 2, pat_max: 30, inc_big: 30, ctr_min: 4, c2w: 2, h_loss: 1 }
  };

  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mixHex(c1, c2, ratio) {
    c1 = String(c1 || "#000000").replace("#", "");
    c2 = String(c2 || "#000000").replace("#", "");
    var r = Math.floor(parseInt(c1.slice(0, 2), 16) * (1 - ratio) + parseInt(c2.slice(0, 2), 16) * ratio);
    var g = Math.floor(parseInt(c1.slice(2, 4), 16) * (1 - ratio) + parseInt(c2.slice(2, 4), 16) * ratio);
    var b = Math.floor(parseInt(c1.slice(4, 6), 16) * (1 - ratio) + parseInt(c2.slice(4, 6), 16) * ratio);
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  function levelGravityMs(level) {
    var lv = Math.max(1, Math.min(MAX_LEVEL, Math.trunc(level || 1)));
    return Math.max(110, Math.floor(760 * Math.pow(0.875, lv - 1)));
  }

  function calcScore(groups, chain) {
    if (!groups || !groups.length || chain <= 0) {
      return { gained: 0, totalPuyos: 0, mult: 1, bonuses: [0, 0, 0] };
    }
    var totalPuyos = 0, gb = 0, colorSet = {};
    for (var i = 0; i < groups.length; i++) {
      var col = groups[i][0], cells = groups[i][1];
      totalPuyos += cells.length;
      gb += (GROUP_BONUS[cells.length] !== undefined ? GROUP_BONUS[cells.length] : 10);
      colorSet[col] = true;
    }
    var cb = chain < CHAIN_POWER.length ? CHAIN_POWER[chain] : CHAIN_POWER[CHAIN_POWER.length - 1];
    var colors = Object.keys(colorSet).length;
    var colb = COLOR_BONUS[colors] !== undefined ? COLOR_BONUS[colors] : 24;
    var mult = Math.max(1, Math.min(999, cb + gb + colb));
    return { gained: totalPuyos * 10 * mult, totalPuyos: totalPuyos, mult: mult, bonuses: [cb, gb, colb] };
  }

  // ==========================================================
  // Canvas 2D Neon Jelly Renderer (single / versus / opponent)
  // ==========================================================
  function drawCell(g, x0, y0, size, colorId, opts) {
    opts = opts || {};
    var links = opts.links || 0;
    var flash = !!opts.flash;
    var isPivot = !!opts.isPivot;
    var dim = !!opts.dim;
    var bg = opts.bg || "#080814";

    var pal = PUYO_COLORS[colorId] || PUYO_COLORS[5];
    var base = pal[0], hi = pal[1], dark = pal[2];
    if (dim) {
      base = mixHex(base, bg, 0.58);
      hi = mixHex(hi, bg, 0.58);
      dark = mixHex(dark, bg, 0.58);
    }
    var fill = flash ? "#FFFFFF" : base;
    var pad = Math.max(1, Math.floor(size * 0.08));
    var cx = x0 + size * 0.5;
    var cy = y0 + size * 0.5;
    var half = size * 0.5 - pad;

    // Adjacent same-color jelly bridges (not for ojama)
    if (!flash && colorId !== OJAMA_COLOR && links) {
      g.fillStyle = fill;
      if (links & 1) g.fillRect(cx - half * 0.72, y0, half * 1.44, size * 0.5);
      if (links & 2) g.fillRect(cx, cy - half * 0.72, size * 0.5, half * 1.44);
      if (links & 4) g.fillRect(cx - half * 0.72, cy, half * 1.44, size * 0.5);
      if (links & 8) g.fillRect(x0, cy - half * 0.72, size * 0.5, half * 1.44);
    }

    // Main jelly circle
    var rad = Math.max(1.5, half);
    g.beginPath();
    g.arc(cx, cy, rad, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = isPivot ? 2 : 1;
    g.strokeStyle = isPivot ? hi : dark;
    g.stroke();

    if (flash || size < 10) return;

    // Gloss highlight
    g.beginPath();
    g.ellipse(x0 + size * 0.34, y0 + size * 0.30, size * 0.14, size * 0.10, -0.35, 0, Math.PI * 2);
    g.fillStyle = hi;
    g.fill();

    // Eyes (colored puyos only)
    if (colorId === OJAMA_COLOR) {
      g.beginPath();
      g.arc(cx, cy, Math.max(1.5, size * 0.14), 0, Math.PI * 2);
      g.strokeStyle = dark;
      g.lineWidth = 1.2;
      g.stroke();
      return;
    }
    var er = Math.max(1.6, size * 0.11);
    var ey = y0 + size * 0.50;
    var exL = x0 + size * 0.36;
    var exR = x0 + size * 0.64;
    g.fillStyle = "#FFFFFF";
    g.beginPath(); g.arc(exL, ey, er, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(exR, ey, er, 0, Math.PI * 2); g.fill();
    var pr = Math.max(1.0, er * 0.55);
    g.fillStyle = "#10121C";
    g.beginPath(); g.arc(exL + pr * 0.25, ey + pr * 0.15, pr, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(exR - pr * 0.25, ey + pr * 0.15, pr, 0, Math.PI * 2); g.fill();
  }

  // ==========================================================
  // PuyoCore
  // ==========================================================
  function PuyoCore(opts) {
    opts = opts || {};
    this.seed = (opts.seed !== undefined && opts.seed !== null)
      ? (opts.seed >>> 0)
      : ((Math.floor(Math.random() * 0xFFFFFFFF) >>> 0) || 1);
    this.puyo_div = Math.max(1, Math.trunc(opts.puyo_div || 70));
    this.puyo_max_drop = Math.max(1, Math.trunc(opts.puyo_max_drop || 30));
    this.reset();
  }

  var PP = PuyoCore.prototype;

  PP.reset = function () {
    this.rng = makeRng(this.seed);
    this.ojamaRng = makeRng((this.seed ^ 0x5A3C9E17) >>> 0);
    this.board = [];
    for (var y = 0; y < PUYO_TOTAL_H; y++) {
      var row = [];
      for (var x = 0; x < PUYO_W; x++) row.push(0);
      this.board.push(row);
    }
    this.queue = [];
    this.score = 0;
    this.cleared_puyos = 0;
    this.level = 1;
    this.chain = 0;
    this.max_chain = 0;
    this.all_clears = 0;
    this.pairs_placed = 0;
    this.incoming = 0;
    this.attack_carry = 0;
    this.game_over = false;
    this.active = false;

    this.px = SPAWN_X;
    this.py = DEAD_ROW;
    this.pdir = 0;
    this.p_color = 1;
    this.c_color = 1;
    this._lastBlockedRot = [0, 0];

    this._refillQueue();
    this.spawnPair();
  };

  PP._refillQueue = function () {
    while (this.queue.length < 4) {
      var c1 = 1 + Math.floor(this.rng() * NUM_COLORS);
      var c2 = 1 + Math.floor(this.rng() * NUM_COLORS);
      this.queue.push([c1, c2]);
    }
  };

  PP.nextPairs = function (count) {
    this._refillQueue();
    return this.queue.slice(0, count || 2);
  };

  PP.childPos = function (px, py, pdir) {
    var x = (px === undefined || px === null) ? this.px : px;
    var y = (py === undefined || py === null) ? this.py : py;
    var d = ((pdir === undefined || pdir === null) ? this.pdir : pdir) & 3;
    var off = DIR_OFFSETS[d];
    return [x + off[0], y + off[1]];
  };

  PP.pairCells = function (px, py, pdir) {
    var x = (px === undefined || px === null) ? this.px : px;
    var y = (py === undefined || py === null) ? this.py : py;
    var ch = this.childPos(x, y, pdir);
    return [[x, y], ch];
  };

  PP._cellFree = function (x, y) {
    if (x < 0 || x >= PUYO_W || y < 0 || y >= PUYO_TOTAL_H) return false;
    return this.board[y][x] === 0;
  };

  PP._pairFits = function (px, py, pdir) {
    var cells = this.pairCells(px, py, pdir);
    return this._cellFree(cells[0][0], cells[0][1]) && this._cellFree(cells[1][0], cells[1][1]);
  };

  PP.spawnPair = function () {
    if (this.board[DEAD_ROW][SPAWN_X] !== 0) {
      this.active = false;
      this.game_over = true;
      return false;
    }
    this._refillQueue();
    var pair = this.queue.shift();
    this._refillQueue();
    this.px = SPAWN_X;
    this.py = DEAD_ROW;
    this.pdir = 0;
    this.p_color = pair[0];
    this.c_color = pair[1];
    this.chain = 0;
    this._lastBlockedRot = [0, 0];
    this.active = true;
    return true;
  };

  PP.move = function (dx) {
    if (!this.active || this.game_over) return false;
    if (this._pairFits(this.px + dx, this.py, this.pdir)) {
      this.px += dx;
      this._lastBlockedRot = [0, 0];
      return true;
    }
    return false;
  };

  PP.rotate = function (delta, nowMs) {
    if (!this.active || this.game_over) return false;
    var now = (nowMs === undefined || nowMs === null) ? (global.performance ? global.performance.now() : Date.now()) : nowMs;
    var d = delta >= 0 ? 1 : -1;
    var nd = (this.pdir + d + 4) % 4;

    var kicks = [[0, 0]];
    if (nd === 1) kicks.push([-1, 0]);
    else if (nd === 3) kicks.push([1, 0]);
    else if (nd === 2) kicks.push([0, -1]);
    if (nd === 0 && this.py === 0) kicks.push([0, 1]);

    for (var i = 0; i < kicks.length; i++) {
      var kx = kicks[i][0], ky = kicks[i][1];
      if (this._pairFits(this.px + kx, this.py + ky, nd)) {
        this.px += kx;
        this.py += ky;
        this.pdir = nd;
        this._lastBlockedRot = [0, 0];
        return true;
      }
    }

    // 2-tap 180° quick-turn when wedged vertically
    if (this.pdir === 0 || this.pdir === 2) {
      var prevD = this._lastBlockedRot[0], prevT = this._lastBlockedRot[1];
      if (prevD === d && (now - prevT) <= QUICK_TURN_WINDOW) {
        var flipDir = (this.pdir + 2) % 4;
        var fk = flipDir === 2 ? [[0, 0], [0, -1], [0, 1]] : [[0, 0], [0, 1], [0, -1]];
        for (var j = 0; j < fk.length; j++) {
          if (this._pairFits(this.px + fk[j][0], this.py + fk[j][1], flipDir)) {
            this.px += fk[j][0];
            this.py += fk[j][1];
            this.pdir = flipDir;
            this._lastBlockedRot = [0, 0];
            return true;
          }
        }
      }
      this._lastBlockedRot = [d, now];
    }
    return false;
  };

  PP.isGrounded = function () {
    if (!this.active) return false;
    return !this._pairFits(this.px, this.py + 1, this.pdir);
  };

  PP.gravityStep = function () {
    if (!this.active || this.game_over) return false;
    if (this._pairFits(this.px, this.py + 1, this.pdir)) {
      this.py += 1;
      return true;
    }
    return false;
  };

  PP.softDrop = function () {
    if (!this.active || this.game_over) return false;
    if (this._pairFits(this.px, this.py + 1, this.pdir)) {
      this.py += 1;
      this.score += 1;
      return true;
    }
    return false;
  };

  PP.lockPair = function () {
    if (!this.active) return 0;
    var cells = this.pairCells();
    var x1 = cells[0][0], y1 = cells[0][1];
    var x2 = cells[1][0], y2 = cells[1][1];
    if (y1 >= 0 && y1 < PUYO_TOTAL_H && x1 >= 0 && x1 < PUYO_W) this.board[y1][x1] = this.p_color;
    if (y2 >= 0 && y2 < PUYO_TOTAL_H && x2 >= 0 && x2 < PUYO_W) this.board[y2][x2] = this.c_color;
    this.active = false;
    this.pairs_placed += 1;
    return this.applyGravity();
  };

  PP.applyGravity = function () {
    var moved = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var writeY = PUYO_TOTAL_H - 1;
      for (var y = PUYO_TOTAL_H - 1; y >= 0; y--) {
        var c = this.board[y][x];
        if (c !== 0) {
          if (y !== writeY) {
            this.board[writeY][x] = c;
            this.board[y][x] = 0;
            moved += 1;
          }
          writeY -= 1;
        }
      }
    }
    return moved;
  };

  PP.findGroups = function () {
    var visited = [];
    for (var vy = 0; vy < PUYO_TOTAL_H; vy++) {
      visited.push([false, false, false, false, false, false]);
    }
    var groups = [];
    for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) {
        var col = this.board[y][x];
        if (col === 0 || col === OJAMA_COLOR || visited[y][x]) continue;
        var comp = [];
        var q = [[x, y]];
        var head = 0;
        visited[y][x] = true;
        while (head < q.length) {
          var cur = q[head++];
          var cx = cur[0], cy = cur[1];
          comp.push([cx, cy]);
          for (var d = 0; d < 4; d++) {
            var nx = cx + DIR_OFFSETS[d][0], ny = cy + DIR_OFFSETS[d][1];
            if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H &&
                !visited[ny][nx] && this.board[ny][nx] === col) {
              visited[ny][nx] = true;
              q.push([nx, ny]);
            }
          }
        }
        if (comp.length >= 4) groups.push([col, comp]);
      }
    }
    return groups;
  };

  PP.clearGroups = function (groups, elapsedSec) {
    if (!groups || !groups.length) return null;
    this.chain += 1;
    if (this.chain > this.max_chain) this.max_chain = this.chain;
    var sc = calcScore(groups, this.chain);
    var cells = [], popped = {};
    for (var i = 0; i < groups.length; i++) {
      var col = groups[i][0], comp = groups[i][1];
      for (var j = 0; j < comp.length; j++) {
        var gx = comp[j][0], gy = comp[j][1];
        this.board[gy][gx] = 0;
        cells.push([gx, gy, col]);
        popped[gx + "," + gy] = [gx, gy];
      }
    }
    // Adjacent visible ojama removal
    var ojamaCells = [], seenOj = {};
    var keys = Object.keys(popped);
    for (var k = 0; k < keys.length; k++) {
      var px = popped[keys[k]][0], py = popped[keys[k]][1];
      for (var d = 0; d < 4; d++) {
        var nx = px + DIR_OFFSETS[d][0], ny = py + DIR_OFFSETS[d][1];
        var nk = nx + "," + ny;
        if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H &&
            !seenOj[nk] && this.board[ny][nx] === OJAMA_COLOR) {
          this.board[ny][nx] = 0;
          seenOj[nk] = true;
          ojamaCells.push([nx, ny, OJAMA_COLOR]);
        }
      }
    }
    this.score += sc.gained;
    this.cleared_puyos += sc.totalPuyos;
    var levelUp = this.updateLevel(elapsedSec || 0);

    var totalPts = sc.gained + this.attack_carry;
    var rawAtk = Math.floor(totalPts / this.puyo_div);
    this.attack_carry = totalPts % this.puyo_div;
    var canceled = Math.min(this.incoming, rawAtk);
    this.incoming -= canceled;
    var attack = rawAtk - canceled;

    return {
      chain: this.chain,
      gained: sc.gained,
      puyos: sc.totalPuyos,
      mult: sc.mult,
      bonuses: sc.bonuses,
      level_up: levelUp,
      cells: cells,
      ojama_cells: ojamaCells,
      attack: attack,
      canceled: canceled
    };
  };

  PP.addIncoming = function (count) {
    var n = Math.max(0, Math.trunc(count || 0));
    if (n > 0) this.incoming += n;
  };

  PP.dropIncoming = function () {
    if (this.incoming <= 0) return 0;
    var dropN = Math.min(this.incoming, this.puyo_max_drop);
    this.incoming -= dropN;
    var fullRows = Math.floor(dropN / PUYO_W);
    var rem = dropN % PUYO_W;
    var colCounts = [fullRows, fullRows, fullRows, fullRows, fullRows, fullRows];
    if (rem > 0) {
      var cols = [0, 1, 2, 3, 4, 5];
      for (var i = cols.length - 1; i > 0; i--) {
        var j = Math.floor(this.ojamaRng() * (i + 1));
        var tmp = cols[i]; cols[i] = cols[j]; cols[j] = tmp;
      }
      for (var r = 0; r < rem; r++) colCounts[cols[r]] += 1;
    }
    var placed = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var need = colCounts[x];
      if (need <= 0) continue;
      for (var y = 0; y < PUYO_TOTAL_H && need > 0; y++) {
        if (this.board[y][x] === 0) {
          this.board[y][x] = OJAMA_COLOR;
          placed += 1;
          need -= 1;
        }
      }
    }
    if (placed > 0) this.applyGravity();
    return placed;
  };

  PP.boardSnapshot = function () {
    var b = "";
    for (var y = 0; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) b += String(this.board[y][x]);
    }
    var pi = this.active ? (this.p_color * 10 + this.c_color) : -1;
    return {
      b: b, pi: pi, r: this.pdir, x: this.px, y: this.py,
      sc: this.score, ln: this.cleared_puyos, inc: this.incoming, k: "p"
    };
  };

  PP.isBoardEmpty = function () {
    for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) {
        if (this.board[y][x] !== 0) return false;
      }
    }
    return true;
  };

  PP.finishChainCycle = function () {
    var allClear = false, acAttack = 0, acCanceled = 0;
    if (this.chain > 0 && this.isBoardEmpty()) {
      allClear = true;
      this.all_clears += 1;
      this.score += ALL_CLEAR_BONUS;
      var totalPts = ALL_CLEAR_BONUS + this.attack_carry;
      var rawAc = Math.floor(totalPts / this.puyo_div);
      this.attack_carry = totalPts % this.puyo_div;
      acCanceled = Math.min(this.incoming, rawAc);
      this.incoming -= acCanceled;
      acAttack = rawAc - acCanceled;
    }
    var droppedOjama = 0;
    if (this.chain === 0 && this.incoming > 0) {
      droppedOjama = this.dropIncoming();
    }
    if (this.board[DEAD_ROW][SPAWN_X] !== 0) {
      this.game_over = true;
      this.active = false;
      return {
        all_clear: allClear, game_over: true,
        dropped_ojama: droppedOjama, ac_attack: acAttack, ac_canceled: acCanceled
      };
    }
    var ok = this.spawnPair();
    return {
      all_clear: allClear, game_over: !ok,
      dropped_ojama: droppedOjama, ac_attack: acAttack, ac_canceled: acCanceled
    };
  };

  PP.updateLevel = function (elapsedSec) {
    var lvClear = Math.floor(this.cleared_puyos / 28) + 1;
    var lvTime = Math.floor(Math.max(0, elapsedSec || 0) / 45) + 1;
    var newLv = Math.max(1, Math.min(MAX_LEVEL, Math.max(this.level, lvClear, lvTime)));
    if (newLv > this.level) {
      this.level = newLv;
      return true;
    }
    return false;
  };

  // ==========================================================
  // PuyoAI (PC puyo.py PuyoAI 와 5단계 난이도·파라미터·알고리즘 동일)
  //   step_ms ± jitter : 한 쌍당 생각+조작 시간 → 초당 쌍 ≈ 1000 / step_ms
  //   noise / miss     : 평가 흔들림 / miss 확률로 2~(miss_top+1)위 수 선택
  //   style 0          : 보이는 대로 바로 터뜨림 (PC v5.9 평가식)
  //   style 1          : 연쇄 잠재력(한 색을 1~2개 더 놓으면 몇 연쇄?)을 쌓고,
  //                      fire 연쇄 이상이거나 위험할 때만 발화
  //   챔피언 전용      : look = 다음 쌍까지 2수 탐색(look_top 후보), harass = 본선을 안 깎는 2연쇄+ 견제,
  //                      hmax/hpen/c2max = 높이 위험·감점 기준, waste = 작은 연쇄 낭비 감점,
  //                      inc_danger = 이만큼 방해뿌요가 오면 맞불, fill = 판이 이만큼 차면 발화,
  //                      pat = GTR/NEWGTR/SUBMARINE 패턴 북 가중치(pat_max 개 이하일 때), c2w = 3열 높이 감점,
  //                      inc_big = 무조건 맞불, ctr_min = 중간 방해엔 이 연쇄 이상(또는 전부 상쇄)일 때만 맞불,
  //                      h_loss = 견제(2~3연쇄)로 본선 잠재력을 이만큼까지 깎아도 됨
  // ==========================================================
  function PuyoAI(level, seed) {
    this.level = AI_LEVELS[level] ? level : "중급";
    // per-instance copy: step_ms is re-rolled (± jitter) after every move; the controller reads cfg.step_ms
    this.cfg = Object.assign({}, AI_LEVELS[this.level]);
    this.base_ms = this.cfg.step_ms;
    this.rng = makeRng((seed || Date.now()) >>> 0);
  }

  var PA = PuyoAI.prototype;

  PA._clone = function (core) {
    var c = new PuyoCore({ seed: core.seed, puyo_div: core.puyo_div, puyo_max_drop: core.puyo_max_drop });
    c.board = core.board.map(function (r) { return r.slice(); });
    c.px = core.px; c.py = core.py; c.pdir = core.pdir;
    c.p_color = core.p_color; c.c_color = core.c_color;
    c.active = core.active;
    c.incoming = core.incoming;
    c.attack_carry = core.attack_carry;
    return c;
  };

  function aiDrop(board, x, col) {
    for (var y = PUYO_TOTAL_H - 1; y >= 0; y--) {
      if (board[y][x] === 0) { board[y][x] = col; return y; }
    }
    return -1;
  }

  function aiGravity(board) {
    for (var x = 0; x < PUYO_W; x++) {
      var w = PUYO_TOTAL_H - 1;
      for (var y = PUYO_TOTAL_H - 1; y >= 0; y--) {
        var c = board[y][x];
        if (c !== 0) {
          if (y !== w) { board[w][x] = c; board[y][x] = 0; }
          w -= 1;
        }
      }
    }
  }

  /** same groups as PuyoCore.findGroups */
  function aiFind(board) {
    var seen = [];
    for (var vy = 0; vy < PUYO_TOTAL_H; vy++) seen.push([false, false, false, false, false, false]);
    var groups = [];
    for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) {
        var col = board[y][x];
        if (col === 0 || col === OJAMA_COLOR || seen[y][x]) continue;
        var comp = [[x, y]], head = 0;
        seen[y][x] = true;
        while (head < comp.length) {
          var cx = comp[head][0], cy = comp[head][1];
          head++;
          for (var d = 0; d < 4; d++) {
            var nx = cx + DIR_OFFSETS[d][0], ny = cy + DIR_OFFSETS[d][1];
            if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H &&
                !seen[ny][nx] && board[ny][nx] === col) {
              seen[ny][nx] = true;
              comp.push([nx, ny]);
            }
          }
        }
        if (comp.length >= 4) groups.push([col, comp]);
      }
    }
    return groups;
  }

  /** size of the same-colour group touching (x, y) (visible rows only) */
  function aiGroupSize(board, x, y) {
    var col = board[y][x], seen = {}, st = [[x, y]], n = 0;
    seen[y * PUYO_W + x] = true;
    while (st.length) {
      var p = st.pop();
      n++;
      for (var d = 0; d < 4; d++) {
        var nx = p[0] + DIR_OFFSETS[d][0], ny = p[1] + DIR_OFFSETS[d][1];
        if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H &&
            !seen[ny * PUYO_W + nx] && board[ny][nx] === col) {
          seen[ny * PUYO_W + nx] = true;
          st.push([nx, ny]);
        }
      }
    }
    return n;
  }

  /** run the whole chain in place (same pop / ojama / gravity rules as PuyoCore) -> {chains, score} */
  function aiResolve(board) {
    var chains = 0, score = 0;
    while (true) {
      var gr = aiFind(board);
      if (!gr.length) break;
      chains += 1;
      score += calcScore(gr, chains).gained;
      var popped = [];
      for (var i = 0; i < gr.length; i++) {
        var comp = gr[i][1];
        for (var j = 0; j < comp.length; j++) { board[comp[j][1]][comp[j][0]] = 0; popped.push(comp[j]); }
      }
      for (var k = 0; k < popped.length; k++) {
        for (var d = 0; d < 4; d++) {
          var nx = popped[k][0] + DIR_OFFSETS[d][0], ny = popped[k][1] + DIR_OFFSETS[d][1];
          if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H && board[ny][nx] === OJAMA_COLOR) {
            board[ny][nx] = 0;
          }
        }
      }
      aiGravity(board);
    }
    return { chains: chains, score: score };
  }

  /** chain potential: best chain started by adding 1-2 puyos of a neighbouring colour on any column */
  function aiPotential(board) {
    var best = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var ty = -1;
      for (var y = PUYO_TOTAL_H - 1; y >= DEAD_ROW; y--) {
        if (board[y][x] === 0) { ty = y; break; }
      }
      if (ty <= DEAD_ROW) continue;
      var tried = [false, false, false, false, false, false];
      var nb = [[x - 1, ty], [x + 1, ty], [x, ty + 1]];
      for (var i = 0; i < 3; i++) {
        var nx = nb[i][0], ny = nb[i][1];
        if (nx < 0 || nx >= PUYO_W || ny >= PUYO_TOTAL_H) continue;
        var c = board[ny][nx];
        if (c === 0 || c === OJAMA_COLOR || tried[c]) continue;
        tried[c] = true;
        board[ty][x] = c;
        var size = aiGroupSize(board, x, ty), added = 1;
        if (size < 4 && ty - 1 > DEAD_ROW) {
          board[ty - 1][x] = c;
          added = 2;
          size = aiGroupSize(board, x, ty);
        }
        if (size >= 4) {
          var b2 = board.map(function (r) { return r.slice(); });
          var n = aiResolve(b2).chains;
          if (n > best) best = n;
        }
        board[ty][x] = 0;
        if (added === 2) board[ty - 1][x] = 0;
      }
    }
    return best;
  }

  // 챔피언 패턴 북 (puyoai mayah pattern.toml 의 GTR · NEWGTR · SUBMARINE 바닥 모양, 좌우 대칭 포함)
  //   대문자 = 같은 글자는 같은 색 · 다른 글자는 다른 색, '.' '&' = 상관없음. [점수×10, 위→아래 줄]
  var PAT_SRC = [
    [105, ["A.....", "ABC...", "AABCC.", "BBC&&."]],
    [105, ["A.....", "ABC...", "AABCCC", "BBC&&&"]],
    [75, ["A.C...", "ABC...", "AABC..", "BBC&.."]],
    [75, ["A.....", "ABC...", "AABC..", "BBCC.."]],
    [70, ["A.C...", "ABCC..", "AAB&..", "BBC&.."]],
    [83, ["A.....", "ABC...", "AABC..", "BB.CC."]],
    [91, ["A.....", "ABC...", "AABCC.", "BB..C."]],
    [91, ["A.....", "ABC...", "AABCC.", "BB.C.."]],
    [75, ["A.....", "ABC...", "AAB...", "BBCCC."]],
    [100, ["A.BC..", "AAABCC", "BBBC&&"]],
    [100, [".ABC..", "AAABCC", "BBBC&&"]],
    [80, ["A.BC..", "AAABC.", "BBBCC."]],
    [80, ["A..C..", "AB.BCC", "AABBC&"]],
    [80, ["A..C..", "ABCBC.", "AABBC."]]
  ];
  var PATS = [];
  PAT_SRC.forEach(function (src) {
    for (var m = 0; m < 2; m++) {
      var cells = [], y0 = PUYO_TOTAL_H - src[1].length;
      for (var r = 0; r < src[1].length; r++) {
        for (var x = 0; x < PUYO_W; x++) {
          var ch = src[1][r].charCodeAt(x) - 65;
          if (ch >= 0 && ch < 26) cells.push([m ? PUYO_W - 1 - x : x, y0 + r, ch]);
        }
      }
      PATS.push({ score: src[0], cells: cells });
    }
  });

  /** best pattern-book match: score×10 × (matched cells / pattern cells), 0 if no pattern fits */
  function aiPattern(board) {
    var best = 0;
    for (var p = 0; p < PATS.length; p++) {
      var P = PATS[p], asg = [0, 0, 0], used = [0, 0, 0, 0, 0, 0], n = 0, ok = true;
      for (var i = 0; i < P.cells.length; i++) {
        var cl = P.cells[i], c = board[cl[1]][cl[0]];
        if (c === 0) continue;
        if (c === OJAMA_COLOR) { ok = false; break; }
        var v = cl[2];
        if (asg[v] === 0) {
          if (used[c]) { ok = false; break; }
          asg[v] = c; used[c] = 1;
        } else if (asg[v] !== c) { ok = false; break; }
        n++;
      }
      if (ok) {
        var val = P.score * n / P.cells.length;
        if (val > best) best = val;
      }
    }
    return best;
  }

  /** style 0 (초급): PC v5.9 평가식 그대로 */
  PA._evalBoard = function (board, chainScore, chains) {
    var heights = [], adjSame = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var h = 0;
      for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
        var col = board[y][x];
        if (col !== 0) {
          if (h === 0) h = PUYO_TOTAL_H - y;
          if (col !== OJAMA_COLOR) {
            if (x + 1 < PUYO_W && board[y][x + 1] === col) adjSame += 1;
            if (y + 1 < PUYO_TOTAL_H && board[y + 1][x] === col) adjSame += 1;
          }
        }
      }
      heights.push(h);
    }
    var maxH = 0, bump = 0;
    for (var i = 0; i < heights.length; i++) {
      if (heights[i] > maxH) maxH = heights[i];
      if (i + 1 < heights.length) bump += Math.abs(heights[i] - heights[i + 1]);
    }
    var col2H = heights[SPAWN_X] || 0;
    var deathPen = board[DEAD_ROW][SPAWN_X] !== 0 ? 500.0 : 0.0;
    return (chainScore * 0.25 + chains * 28.0 + adjSame * 11.0
            - maxH * 7.5 - col2H * 14.0 - bump * 2.5 - deathPen);
  };

  /** style 1 (중급↑): 연쇄 쌓기형 -> [발화 가치, 나머지 판 가치]
   *  pot0 >= 0 (harass): 본 연쇄 잠재력을 깎지 않는 2연쇄 이상은 견제로 바로 쏨 */
  PA._evalParts = function (board, chainScore, chains, incoming, div, pot0, pre) {
    var cfg = this.cfg;
    var heights = [], adjSame = 0, ojama = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var h = 0;
      for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
        var col = board[y][x];
        if (col !== 0) {
          if (h === 0) h = PUYO_TOTAL_H - y;
          if (col !== OJAMA_COLOR) {
            if (x + 1 < PUYO_W && board[y][x + 1] === col) adjSame += 1;
            if (y + 1 < PUYO_TOTAL_H && board[y + 1][x] === col) adjSame += 1;
          } else {
            ojama += 1;
          }
        }
      }
      heights.push(h);
    }
    var maxH = 0, bump = 0;
    for (var i = 0; i < heights.length; i++) {
      if (heights[i] > maxH) maxH = heights[i];
      if (i + 1 < heights.length) bump += Math.abs(heights[i] - heights[i + 1]);
    }
    var col2H = heights[SPAWN_X] || 0;
    var deathPen = board[DEAD_ROW][SPAWN_X] !== 0 ? 1000.0 : 0.0;
    var hmax = cfg.hmax || 9;
    var danger = incoming >= (cfg.inc_danger || 12) || maxH >= hmax || col2H >= (cfg.c2max || hmax - 1) ||
      pre >= (cfg.fill || 99);
    var pot = aiPotential(board);
    var fireV = 0, extra = 0;
    if (cfg.pat) {
      // 챔피언: 작은 방해(inc_danger~inc_big)는 맞받아칠 만할 때만 (다 상쇄되거나 ctr_min 연쇄 이상), 큰 방해는 무조건 맞불
      var oj = Math.floor(chainScore / div);
      danger = incoming >= cfg.inc_big || maxH >= hmax || col2H >= cfg.c2max || pre >= cfg.fill ||
        (incoming >= cfg.inc_danger && (oj >= incoming || chains >= cfg.ctr_min));
      if (pre <= cfg.pat_max) extra += cfg.pat * aiPattern(board);
    }
    if (chains > 0) {
      if (chains >= cfg.fire || danger) fireV = chains * 80.0 + chainScore * 0.04;
      else if (pot0 >= 0 && chains >= 2 && pot >= pot0 - (cfg.h_loss || 0)) fireV = chains * 40.0 + chainScore * 0.03;
      else fireV = -(cfg.waste || 30.0) * chains;
      fireV += Math.min(incoming, Math.floor(chainScore / div)) * 20.0;
    }
    return [fireV, pot * cfg.pot_w + adjSame * 6.0 - bump * 3.0 - col2H * (cfg.c2w === undefined ? 10.0 : cfg.c2w)
            - Math.max(0, maxH - (cfg.hpen || hmax)) * 25.0 - Math.max(0, col2H - (cfg.c2max || 99) + 2) * 60.0
            - ojama * 4.0 - deathPen + extra];
  };

  PA._evalBuild = function (board, chainScore, chains, incoming, div) {
    var p = this._evalParts(board, chainScore, chains, incoming, div, -1, 0);
    return p[0] + p[1];
  };

  /** every placement of pair (pc, cc) on board (same-colour pairs: no mirrored duplicates) */
  function aiPairMoves(board, pc, cc) {
    var res = [];
    for (var d = 0; d < 4; d++) {
      if (pc === cc && d >= 2) continue;
      for (var x = 0; x < PUYO_W; x++) {
        var cx = x + DIR_OFFSETS[d][0], cy = DEAD_ROW + DIR_OFFSETS[d][1];
        if (board[DEAD_ROW][x] !== 0 || cx < 0 || cx >= PUYO_W || cy < 0 || board[cy][cx] !== 0) continue;
        var b = board.map(function (r) { return r.slice(); });
        if (d === 2) { aiDrop(b, cx, cc); aiDrop(b, x, pc); }
        else { aiDrop(b, x, pc); aiDrop(b, cx, cc); }
        var pre = 0;                       // 터뜨리기 전 뿌요 수 (판이 꽉 찼는지)
        for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
          for (var k = 0; k < PUYO_W; k++) if (b[y][k] !== 0) pre++;
        }
        var r = aiResolve(b);
        res.push({ x: x, d: d, b: b, chains: r.chains, score: r.score, pre: pre });
      }
    }
    return res;
  }

  /** look (챔피언): 다음 쌍까지 2수 탐색 (1수 평가 상위 look_top 개만) */
  PA._chooseLook = function (core) {
    var cfg = this.cfg, self = this, div = core.puyo_div, inc = core.incoming;
    var pot0 = cfg.harass ? aiPotential(core.board) : -1;
    var nxt = core.queue[0];
    var cands = aiPairMoves(core.board, core.p_color, core.c_color);
    cands.forEach(function (c) {
      var p = self._evalParts(c.b, c.score, c.chains, inc, div, pot0, c.pre);
      c.fire = p[0];
      c.v = p[0] + p[1];
    });
    cands.sort(function (p, q) { return q.v - p.v; });
    cands = cands.slice(0, cfg.look_top);
    if (nxt) {
      cands.forEach(function (c) {
        if (c.b[DEAD_ROW][SPAWN_X] !== 0) return;
        var inc1 = Math.max(0, inc - Math.floor(c.score / div));
        var best2 = null, m2 = aiPairMoves(c.b, nxt[0], nxt[1]);
        for (var j = 0; j < m2.length; j++) {
          var p2 = self._evalParts(m2[j].b, m2[j].score, m2[j].chains, inc1, div, pot0, m2[j].pre);
          var v2 = p2[0] + p2[1];
          if (best2 === null || v2 > best2) best2 = v2;
        }
        if (best2 !== null) c.v = c.fire + best2;
      });
      cands.sort(function (p, q) { return q.v - p.v; });
    }
    return cands;
  };

  PA.choosePlacement = function (core) {
    if (!core.active || core.game_over) return [core.px, core.pdir];
    var cfg = this.cfg, cands = [];
    if (cfg.look) {
      cands = this._chooseLook(core);
    } else {
      for (var d = 0; d < 4; d++) {
        for (var x = 0; x < PUYO_W; x++) {
          if (!core._pairFits(x, DEAD_ROW, d)) continue;
          var b = core.board.map(function (r) { return r.slice(); });
          var cx = x + DIR_OFFSETS[d][0];
          if (d === 2) { aiDrop(b, cx, core.c_color); aiDrop(b, x, core.p_color); }
          else { aiDrop(b, x, core.p_color); aiDrop(b, cx, core.c_color); }
          var r = aiResolve(b);
          var sc = cfg.style === 0 ? this._evalBoard(b, r.score, r.chains)
            : this._evalBuild(b, r.score, r.chains, core.incoming, core.puyo_div);
          if (cfg.noise > 0) sc += (this.rng() * 2 - 1) * cfg.noise;
          cands.push({ x: x, d: d, v: sc });
        }
      }
      cands.sort(function (p, q) { return q.v - p.v; });
    }
    if (cfg.jitter > 0) this.cfg.step_ms = Math.round(this.base_ms + (this.rng() * 2 - 1) * cfg.jitter);
    if (!cands.length) return [core.px, core.pdir];
    var pick = cands[0];
    if (cfg.miss > 0 && cands.length > 1 && this.rng() < cfg.miss) {
      pick = cands[1 + Math.floor(this.rng() * Math.min(cfg.miss_top, cands.length - 1))];
    }
    return [pick.x, pick.d];
  };

  PA.stepCore = function (core) {
    if (!core || core.game_over) return { attack: 0, game_over: true };
    var move = this.choosePlacement(core);
    var tx = move[0], td = move[1];
    if (core._pairFits(tx, DEAD_ROW, td)) {
      core.px = tx; core.py = DEAD_ROW; core.pdir = td;
    }
    while (core.gravityStep()) {}
    core.lockPair();
    var atk = 0;
    while (true) {
      var gr = core.findGroups();
      if (!gr.length) break;
      var r = core.clearGroups(gr, 0);
      if (r && r.attack > 0) atk += r.attack;
      core.applyGravity();
    }
    var fin = core.finishChainCycle();
    atk += (fin && fin.ac_attack) ? fin.ac_attack : 0;
    return { attack: atk, game_over: !!core.game_over };
  };

  NT.Puyo = {
    VERSION: "5.10.3",
    W: PUYO_W, VISIBLE_H: PUYO_VISIBLE_H, TOTAL_H: PUYO_TOTAL_H,
    SPAWN_X: SPAWN_X, DEAD_ROW: DEAD_ROW, NUM_COLORS: NUM_COLORS, OJAMA_COLOR: OJAMA_COLOR,
    DIR_OFFSETS: DIR_OFFSETS, ALL_CLEAR_BONUS: ALL_CLEAR_BONUS,
    QUICK_TURN_WINDOW: QUICK_TURN_WINDOW, LOCK_DELAY: LOCK_DELAY,
    MAX_LOCK_RESETS: MAX_LOCK_RESETS, SOFT_DROP_MS: SOFT_DROP_MS,
    MAX_LEVEL: MAX_LEVEL, COUNTDOWN_NUM_MS: COUNTDOWN_NUM_MS, COUNTDOWN_GO_MS: COUNTDOWN_GO_MS,
    COLORS: PUYO_COLORS, AI_LEVELS: AI_LEVELS,
    levelGravityMs: levelGravityMs,
    calcScore: calcScore,
    drawCell: drawCell,
    PuyoCore: PuyoCore,
    PuyoAI: PuyoAI
  };
})(window);
