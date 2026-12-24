/*
 * NEON TETRIS v5.4-mobile — core_v5.4.js
 * ---------------------------------------------------------------
 * UI-free game logic, a faithful port of GameCore from tetris.py (v5.3).
 *   - constants / SRS shapes / kick tables
 *   - rules + limits sanitizers, new_stats()
 *   - seeded PRNG (7-bag + garbage) -> deterministic for replay / multiplayer
 *   - GameCore   : board / pieces / scoring / T-spin / B2B / combo / PC / garbage / attack
 *   - GameClock  : pause-aware game clock (injectable "now")
 *   - GameRunner : the timer logic that the Tkinter UI class drove with root.after()
 *                  (gravity, lock delay + resets, line-clear animation, countdown,
 *                   pause, DAS/ARR key repeat), driven by explicit time values.
 * No DOM access here. Exposed as the global window.NT (or globalThis.NT).
 */
(function (global) {
  "use strict";

  var NT = global.NT || (global.NT = {});
  NT.VERSION = "6.1.3";
  NT.CORE_VERSION = "6.1.3";

  // ==========================================================
  // Constants (tetris.py section 2)
  // ==========================================================
  var WIDTH = 10, HEIGHT = 20;
  var SPEED = 500, MIN_SPEED = 60, SPEED_STEP = 45, LINES_PER_LEVEL = 10;
  var LOCK_DELAY = 500, MAX_LOCK_RESETS = 15;
  var DAS = 140, ARR = 35, SOFT_DELAY = 90, SOFT_ARR = 40;
  var CLEAR_FRAMES = 6, CLEAR_FRAME_MS = 55, CLEAR_TOTAL_MS = CLEAR_FRAMES * CLEAR_FRAME_MS;
  var NEXT_COUNT = 3;
  var SPRINT_LINES = 40, SPRINT_SPEED = SPEED, CHEESE_LINES = 18, CHEESE_INIT = 10, ULTRA_MS = 120000;

  // SRS shapes, order: I J L O S T Z
  var SHAPES = [
    [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
    [[1, 1], [1, 1]],
    [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    [[1, 1, 0], [0, 1, 1], [0, 0, 0]]
  ];
  var PIECE_NAMES = ["I", "J", "L", "O", "S", "T", "Z"];

  function trim(shape) {
    var rows = shape.filter(function (r) { return r.some(Boolean); });
    var cols = [];
    for (var c = 0; c < shape[0].length; c++) {
      if (shape.some(function (r) { return r[c]; })) cols.push(c);
    }
    return rows.map(function (r) { return cols.map(function (c) { return r[c]; }); });
  }
  var TIGHT = SHAPES.map(trim);

  // SRS kicks: key "from,to" -> [[dx, dy]...]  (dy: up is +)
  var JLSTZ_KICKS = {
    "0,1": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    "1,0": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    "1,2": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    "2,1": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    "2,3": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    "3,2": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    "3,0": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    "0,3": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]]
  };
  var I_KICKS = {
    "0,1": [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    "1,0": [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    "1,2": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
    "2,1": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    "2,3": [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    "3,2": [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    "3,0": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    "0,3": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]]
  };

  // Actions (same Korean names as tetris.py DEFAULT_KEYS)
  var ACT = {
    LEFT: "왼쪽 이동", RIGHT: "오른쪽 이동", SOFT: "아래 이동",
    CW: "시계 회전", CCW: "반시계 회전", HARD: "즉시 낙하",
    HOLD: "홀드", PAUSE: "일시정지"
  };
  var DEFAULT_KEYS = {};
  DEFAULT_KEYS[ACT.LEFT] = "a";
  DEFAULT_KEYS[ACT.RIGHT] = "d";
  DEFAULT_KEYS[ACT.SOFT] = "s";
  DEFAULT_KEYS[ACT.CW] = "w";
  DEFAULT_KEYS[ACT.CCW] = "q";
  DEFAULT_KEYS[ACT.HARD] = "space";
  DEFAULT_KEYS[ACT.HOLD] = "c";      // Shift is always HOLD too
  DEFAULT_KEYS[ACT.PAUSE] = "p";

  var DEFAULT_SENS = { das: DAS, arr: ARR, soft_delay: SOFT_DELAY, soft_arr: SOFT_ARR };
  var SENS_RANGE = { das: [40, 400], arr: [5, 150], soft_delay: [20, 300], soft_arr: [5, 150] };

  // replay event codes (0-8 = tetris.py). v5.4 additions so every mode replays exactly:
  //   GARB / GARB_AWAIT: one garbage line received (multiplayer) before / during a line clear
  //   LVL_ON / LVL_OFF (+ _AWAIT): level mode toggled during a classic game (set_level_mode),
  //                    before / during a line clear
  var EV = { LEFT: 0, RIGHT: 1, SOFT: 2, CW: 3, CCW: 4, HARD: 5, HOLD: 6, GRAV: 7, LOCK: 8,
             GARB: 9, GARB_AWAIT: 10, LVL_ON: 11, LVL_OFF: 12, LVL_ON_AWAIT: 13, LVL_OFF_AWAIT: 14 };

  // ==========================================================
  // Rules / limits (tetris.py section 6)
  // ==========================================================
  var FRONT_CORNERS = {
    0: [[0, 0], [2, 0]],
    1: [[2, 0], [2, 2]],
    2: [[0, 2], [2, 2]],
    3: [[0, 0], [0, 2]]
  };
  var TSPIN_SCORE = [0, 800, 1200, 1600];
  var TSPIN_MINI_SCORE = [0, 200, 400, 400];
  var LINE_SCORE = [0, 100, 300, 500, 800];
  var PC_BONUS = [0, 800, 1200, 1800, 2000];
  var ATTACK_LINES = [0, 0, 1, 2, 4];
  var COMBO_ATTACK = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5];
  var MAX_GARBAGE_PER_LOCK = 8;
  var PUYO_W = 6, PUYO_H = 12, PUYO_ROWS = 13;

  var DEFAULT_RULES = { attack: [0, 1, 2, 4], tspin_mult: 2, b2b: 1,
                        combo_pct: 100, pc: 10, max_garbage: MAX_GARBAGE_PER_LOCK,
                        puyo_div: 70, t2p: 6, p2t: 6, puyo_max_drop: 30, series_target: 1 };
  var RULE_PRESETS = {
    "기본": DEFAULT_RULES,
    "뉴비": { attack: [0, 1, 1, 2], tspin_mult: 1, b2b: 0, combo_pct: 50, pc: 5, max_garbage: 4,
              puyo_div: 90, t2p: 4, p2t: 8, puyo_max_drop: 18 },
    "하드코어": { attack: [1, 2, 4, 8], tspin_mult: 3, b2b: 2, combo_pct: 150, pc: 15, max_garbage: 12,
                  puyo_div: 50, t2p: 8, p2t: 4, puyo_max_drop: 42 },
    "콤보 중심": { attack: [0, 1, 2, 3], tspin_mult: 2, b2b: 1, combo_pct: 250, pc: 10, max_garbage: 8,
                   puyo_div: 70, t2p: 6, p2t: 6, puyo_max_drop: 30 },
    "T-스핀 특화": { attack: [0, 1, 2, 3], tspin_mult: 3, b2b: 2, combo_pct: 100, pc: 10, max_garbage: 10,
                     puyo_div: 70, t2p: 6, p2t: 6, puyo_max_drop: 30 },
    "클린 클래식": { attack: [0, 1, 2, 4], tspin_mult: 1, b2b: 0, combo_pct: 0, pc: 6, max_garbage: 6,
                     puyo_div: 80, t2p: 5, p2t: 7, puyo_max_drop: 24 },
    "원샷 PC": { attack: [0, 1, 2, 4], tspin_mult: 2, b2b: 1, combo_pct: 100, pc: 18, max_garbage: 15,
                 puyo_div: 60, t2p: 7, p2t: 5, puyo_max_drop: 36 }
  };
  var RULE_LIMITS = { attack: [0, 20], tspin_mult: [0, 6], b2b: [0, 10],
                      combo_pct: [0, 500], pc: [0, 40], max_garbage: [1, 20],
                      puyo_div: [10, 500], t2p: [1, 30], p2t: [1, 30], puyo_max_drop: [6, 60],
                      series_target: [1, 5] };
  var LIMIT_KEYS = [["no_tspin", "T-스핀 금지"], ["no_hold", "홀드 금지"], ["no_ghost", "고스트 숨김"]];

  function isDict(d) { return d !== null && typeof d === "object" && !Array.isArray(d); }

  function sanitizeLimits(data) {
    var out = {};
    if (isDict(data)) {
      Object.keys(data).forEach(function (nick) {
        var d = data[nick];
        if (isDict(d)) {
          var lim = {}, any = false;
          LIMIT_KEYS.forEach(function (k) { if (d[k[0]]) { lim[k[0]] = true; any = true; } });
          if (typeof d.atk_mult === "number" && isFinite(d.atk_mult)) {
            var am = Math.round(Math.max(0.5, Math.min(1.5, d.atk_mult)) * 100) / 100;
            if (Math.abs(am - 1.0) >= 0.01) { lim.atk_mult = am; any = true; }
          }
          if (typeof d.start_garbage === "number" && isFinite(d.start_garbage)) {
            var sg = Math.max(0, Math.min(6, Math.trunc(d.start_garbage)));
            if (sg > 0) { lim.start_garbage = sg; any = true; }
          }
          // defineProperty: a nickname such as "__proto__" stays an own key (no prototype change)
          if (any) Object.defineProperty(out, Array.from(String(nick)).slice(0, 20).join(""),
                                         { value: lim, enumerable: true, writable: true, configurable: true });
        }
      });
    }
    return out;
  }

  function rulesText(r) {
    var a = r.attack;
    return "싱글 " + a[0] + " / 더블 " + a[1] + " / 트리플 " + a[2] + " / 테트리스 " + a[3] +
      " · T-스핀 ×" + r.tspin_mult + " · B2B +" + r.b2b + " · 콤보 " + r.combo_pct +
      "% · 퍼펙트 +" + r.pc + " · 방해줄 상한 " + r.max_garbage +
      " · 뿌요÷" + r.puyo_div + " (T→P ×" + r.t2p + " / P→T ÷" + r.p2t + ")";
  }

  function sanitizeRules(data) {
    var out = {};
    Object.keys(DEFAULT_RULES).forEach(function (k) {
      var v = DEFAULT_RULES[k];
      out[k] = Array.isArray(v) ? v.slice() : v;
    });
    if (!isDict(data)) return out;
    function num(v, lim, def) {
      if (typeof v === "number" && isFinite(v)) return Math.max(lim[0], Math.min(lim[1], Math.trunc(v)));
      return def;
    }
    var att = data.attack;
    if (Array.isArray(att) && att.length === 4) {
      out.attack = att.map(function (a, i) { return num(a, RULE_LIMITS.attack, out.attack[i]); });
    }
    ["tspin_mult", "b2b", "combo_pct", "pc", "max_garbage", "puyo_div", "t2p", "p2t", "puyo_max_drop", "series_target"].forEach(function (k) {
      out[k] = num(data[k], RULE_LIMITS[k], out[k]);
    });
    return out;
  }

  function newStats() {
    return {
      singles: 0, doubles: 0, triples: 0, tetrises: 0,
      tspin: 0, tspin_mini: 0, tspin_zero: 0,
      tspin_single: 0, tspin_double: 0, tspin_triple: 0,
      max_combo: 0, max_b2b: 0,
      soft_drops: 0, hard_drops: 0, drop_dist: 0,
      pcs: 0, actions: 0, attack: 0, pieces: [0, 0, 0, 0, 0, 0, 0]
    };
  }

  // Python round() = banker's rounding (round half to even)
  function pyRound(x) {
    var f = Math.floor(x), diff = x - f;
    if (diff > 0.5) return f + 1;
    if (diff < 0.5) return f;
    return (f % 2 === 0) ? f : f + 1;
  }

  // ==========================================================
  // Seeded PRNG (mulberry32). Python used random.Random(seed); the exact
  // sequence differs, but the algorithm (Fisher-Yates shuffle, randrange)
  // mirrors Python's so a given seed is fully reproducible in JS.
  // ==========================================================
  function Rng(seed) {
    this.s = (seed >>> 0);
  }
  Rng.prototype.next = function () {           // float in [0, 1)
    var t = (this.s = (this.s + 0x6D2B79F5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Rng.prototype.randrange = function (n) { return Math.floor(this.next() * n); };
  Rng.prototype.shuffle = function (a) {      // same loop as Python's random.shuffle
    for (var i = a.length - 1; i > 0; i--) {
      var j = this.randrange(i + 1);
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  };
  Rng.prototype.getState = function () { return this.s; };
  Rng.prototype.setState = function (s) { this.s = s >>> 0; };

  function randomSeed() {
    try {
      var c = global.crypto;
      if (c && c.getRandomValues) {
        var a = new Uint32Array(1);
        c.getRandomValues(a);
        return a[0] >>> 0;
      }
    } catch (e) { /* ignore */ }
    return Math.floor(Math.random() * 4294967296) >>> 0;
  }

  function rotateCW(shape) {      // zip(*shape[::-1])
    var n = shape.length, m = shape[0].length, out = [];
    for (var r = 0; r < m; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(shape[n - 1 - c][r]);
      out.push(row);
    }
    return out;
  }
  function rotateCCW(shape) {     // [list(r) for r in zip(*shape)][::-1]
    var n = shape.length, m = shape[0].length, out = [];
    for (var r = 0; r < m; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(shape[c][m - 1 - r]);
      out.push(row);
    }
    return out;
  }
  function copyShape(s) { return s.map(function (r) { return r.slice(); }); }
  function emptyRow() { var r = []; for (var i = 0; i < WIDTH; i++) r.push(0); return r; }

  // ==========================================================
  // GameCore
  // ==========================================================
  function GameCore(seed, levelMode, sprintTarget, rules, limits, mode) {
    // accept an options object too: new GameCore({seed, levelMode, ...})
    if (isDict(seed)) {
      var o = seed;
      seed = o.seed; levelMode = o.levelMode; sprintTarget = o.sprintTarget;
      rules = o.rules; limits = o.limits; mode = o.mode;
    }
    if (levelMode === undefined) levelMode = true;
    this.rules = sanitizeRules(rules);
    var lim = {};
    LIMIT_KEYS.forEach(function (k) { if (isDict(limits) && limits[k[0]]) lim[k[0]] = true; });
    this.limits = lim;
    this.show_ghost = !this.limits.no_ghost;
    this.seed = (seed === null || seed === undefined) ? randomSeed() : (seed >>> 0);
    this.rng = new Rng(this.seed);
    this.mode = mode || (sprintTarget ? "sprint" : "classic");
    this.level_mode = !!levelMode;
    this.sprint_target = sprintTarget || 0;
    this.cheese_target = this.mode === "cheese" ? CHEESE_LINES : 0;
    this.cheese_cleared = 0;
    this.cheese_queue = this.mode === "cheese" ? (CHEESE_LINES - CHEESE_INIT) : 0;
    this.cheese_rng_state = (((this.seed >>> 0) ^ 0x9E3779B9) >>> 0) || 1;
    this.cheese_prev_hole = -1;
    this.ultra_limit_ms = this.mode === "ultra" ? ULTRA_MS : 0;

    this.board = [];
    for (var i = 0; i < HEIGHT; i++) this.board.push(emptyRow());
    this.score = 0;
    this.lines = 0;
    this.combo = -1;
    this.b2b = false;
    this.b2b_streak = 0;
    this.stats = newStats();
    this.incoming = 0;
    this.garbage_rng = new Rng((this.seed ^ 0x9E3779B9) >>> 0);

    this.hold_index = null;
    this.hold_used = false;
    this.queue = [];
    this.bag = [];

    this.game_over = false;
    this.finished = false;
    this.awaiting = null;
    this.active = false;
    this.piece_index = 0;
    this.rot = 0;
    this.shape = SHAPES[0];
    this.x = 0;
    this.y = 0;
    this.lock_resets = 0;
    this.last_rotate = false;
    this.last_kick = -1;

    if (this.cheese_target > 0) {
      var crows = [];
      for (var ci = 0; ci < CHEESE_INIT; ci++) crows.push(this._next_cheese_row());
      this.board = this.board.slice(CHEESE_INIT).concat(crows);
    }
    this.refill_queue();
    this.new_piece();
  }

  var GP = GameCore.prototype;

  /** 치즈 레이스용 독립 32-bit LCG 구멍 생성 (PC tetris.py와 100% 동일) */
  GP._next_cheese_row = function () {
    this.cheese_rng_state = (Math.imul(this.cheese_rng_state, 1664525) + 1013904223) >>> 0;
    var hole = (this.cheese_rng_state >>> 16) % WIDTH;
    if (hole === this.cheese_prev_hole) hole = (hole + 1) % WIDTH;
    this.cheese_prev_hole = hole;
    var row = [];
    for (var x = 0; x < WIDTH; x++) row.push(x === hole ? 0 : 8);
    return row;
  };

  GP.current_level = function () {
    if (!this.level_mode) return 1;
    return Math.floor(this.lines / LINES_PER_LEVEL) + 1;
  };

  GP.refill_queue = function () {
    while (this.queue.length < NEXT_COUNT + 1) {
      if (!this.bag.length) {
        this.bag = [0, 1, 2, 3, 4, 5, 6];
        this.rng.shuffle(this.bag);
      }
      this.queue.push(this.bag.pop());
    }
  };

  GP.spawn = function (index) {
    this.piece_index = index;
    this.rot = 0;
    this.shape = copyShape(SHAPES[index]);
    this.x = Math.floor((WIDTH - this.shape[0].length) / 2);
    this.y = index === 0 ? -1 : 0;
    this.active = true;
    this.lock_resets = 0;
    this.last_rotate = false;
    this.last_kick = -1;
    if (this.collides(this.x, this.y, this.shape)) {
      this.game_over = true;
      this.active = false;
    }
  };

  GP.new_piece = function () {
    this.hold_used = false;
    var index = this.queue.shift();
    this.refill_queue();
    this.spawn(index);
  };

  GP.hold = function () {
    if (this.limits.no_hold || this.hold_used || !this.active || this.game_over || this.awaiting) return false;
    if (this.hold_index === null) {
      this.hold_index = this.piece_index;
      this.new_piece();
    } else {
      var saved = this.hold_index;
      this.hold_index = this.piece_index;
      this.spawn(saved);
    }
    this.hold_used = true;
    return true;
  };

  GP.collides = function (x, y, shape) {
    for (var r = 0; r < shape.length; r++) {
      var row = shape[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c]) {
          var nx = x + c, ny = y + r;
          if (nx < 0 || nx >= WIDTH || ny >= HEIGHT) return true;
          if (ny >= 0 && this.board[ny][nx]) return true;
        }
      }
    }
    return false;
  };

  GP.ghost_y = function () {
    var gy = this.y;
    while (!this.collides(this.x, gy + 1, this.shape)) gy++;
    return gy;
  };

  GP._ready = function () { return this.active && !this.game_over && !this.awaiting; };

  GP.move = function (dx, dy) {
    if (!this._ready() || this.collides(this.x + dx, this.y + dy, this.shape)) return false;
    this.x += dx;
    this.y += dy;
    this.last_rotate = false;
    return true;
  };

  GP.soft_drop = function () {
    if (this.move(0, 1)) {
      this.score += 1;
      this.stats.soft_drops += 1;
      this.stats.drop_dist += 1;
      return true;
    }
    return false;
  };

  GP.gravity_step = function () { return this.move(0, 1); };

  GP.rotate = function (direction) {
    if (!this._ready() || this.piece_index === 3) return false;
    var rotated = direction > 0 ? rotateCW(this.shape) : rotateCCW(this.shape);
    var newRot = ((this.rot + direction) % 4 + 4) % 4;
    var table = this.piece_index === 0 ? I_KICKS : JLSTZ_KICKS;
    var kicks = table[this.rot + "," + newRot];
    for (var i = 0; i < kicks.length; i++) {
      var nx = this.x + kicks[i][0], ny = this.y - kicks[i][1];
      if (!this.collides(nx, ny, rotated)) {
        this.x = nx; this.y = ny;
        this.shape = rotated;
        this.rot = newRot;
        this.last_rotate = true;
        this.last_kick = i;
        return true;
      }
    }
    return false;
  };

  GP.hard_drop = function () {
    if (!this._ready()) return null;
    var dist = 0;
    while (!this.collides(this.x, this.y + 1, this.shape)) { this.y++; dist++; }
    if (dist) {
      this.score += 2 * dist;
      this.last_rotate = false;
    }
    this.stats.hard_drops += 1;
    this.stats.drop_dist += dist;
    return this.lock();
  };

  GP._blocked = function (x, y) {
    return x < 0 || x >= WIDTH || y >= HEIGHT || (y >= 0 && this.board[y][x] !== 0);
  };

  /** 0 = none, 1 = T-spin mini, 2 = T-spin (3-corner + front corners / 5th kick) */
  GP.detect_tspin = function () {
    if (this.limits.no_tspin || this.piece_index !== 5 || !this.last_rotate) return 0;
    var self = this, filled = 0;
    [[0, 0], [2, 0], [0, 2], [2, 2]].forEach(function (p) {
      if (self._blocked(self.x + p[0], self.y + p[1])) filled++;
    });
    if (filled < 3) return 0;
    var front = FRONT_CORNERS[this.rot].every(function (p) {
      return self._blocked(self.x + p[0], self.y + p[1]);
    });
    return (front || this.last_kick === 4) ? 2 : 1;
  };

  GP.lock = function () {
    if (!this.active || this.game_over || this.awaiting) return null;
    var tspin = this.detect_tspin();
    var lockout = false;
    for (var r = 0; r < this.shape.length; r++) {
      for (var c = 0; c < this.shape[r].length; c++) {
        if (this.shape[r][c]) {
          var nx = this.x + c, ny = this.y + r;
          if (ny < 0) lockout = true;
          else this.board[ny][nx] = this.piece_index + 1;
        }
      }
    }
    this.stats.pieces[this.piece_index] += 1;
    this.active = false;

    if (lockout) {
      this.game_over = true;
      return { rows: [], tspin: tspin, lockout: true, outcome: null };
    }
    var full = [];
    this.board.forEach(function (row, i) { if (row.every(Boolean)) full.push(i); });
    var info = { rows: full, tspin: tspin, lockout: false, outcome: null };
    if (full.length) this.awaiting = info;
    else info.outcome = this._score(info);
    return info;
  };

  GP.resolve = function () {
    var info = this.awaiting;
    if (info === null) return null;
    this.awaiting = null;
    var rows = {};
    var gc = 0;
    var selfBoard = this.board;
    var isCheese = this.cheese_target > 0;
    info.rows.forEach(function (i) {
      rows[i] = true;
      if (isCheese && selfBoard[i].indexOf(8) >= 0) gc += 1;
    });
    var keep = this.board.filter(function (row, i) { return !rows[i]; });
    var nb = [];
    for (var k = 0; k < info.rows.length; k++) nb.push(emptyRow());
    this.board = nb.concat(keep);
    if (isCheese && gc > 0) {
      this.cheese_cleared += gc;
      var refill = Math.min(gc, this.cheese_queue);
      for (var rk = 0; rk < refill; rk++) {
        if (this.board[0].some(Boolean)) this.game_over = true;
        this.board = this.board.slice(1).concat([this._next_cheese_row()]);
      }
      this.cheese_queue -= refill;
    }
    info.outcome = this._score(info);
    return info.outcome;
  };

  GP.push_garbage = function (n) {
    for (var k = 0; k < n; k++) {
      if (this.board[0].some(Boolean)) this.game_over = true;
      var gap = this.garbage_rng.randrange(WIDTH);
      var row = [];
      for (var i = 0; i < WIDTH; i++) row.push(8);
      row[gap] = 0;
      this.board = this.board.slice(1).concat([row]);
    }
  };

  /** multiplayer hook: opponent attack arrives (applied on the next lock without a clear) */
  GP.receive_garbage = function (n) {
    n = Math.max(0, Math.trunc(n) || 0);
    if (n && this.on_garbage) this.on_garbage(n, this.awaiting !== null);   // replay recorder hook
    this.incoming += n;
    return this.incoming;
  };

  GP._score = function (info) {
    var cleared = info.rows.length;
    var tspin = info.tspin;
    var st = this.stats;
    var level = this.current_level();
    var msgs = [];
    var gained = 0, b2bHit = false, pc = false;

    if (cleared) {
      var c3 = Math.min(cleared, 3);
      if (tspin === 2) {
        gained = TSPIN_SCORE[c3];
        msgs.push("T-SPIN " + ["", "SINGLE", "DOUBLE", "TRIPLE"][c3]);
        st.tspin += 1;
        st[["", "tspin_single", "tspin_double", "tspin_triple"][c3]] += 1;
      } else if (tspin === 1) {
        gained = TSPIN_MINI_SCORE[c3];
        msgs.push("T-SPIN MINI" + ["", " SINGLE", " DOUBLE", ""][c3]);
        st.tspin_mini += 1;
      } else {
        gained = LINE_SCORE[cleared];
        if (cleared === 4) msgs.push("TETRIS");
      }
      st[["", "singles", "doubles", "triples", "tetrises"][cleared]] += 1;

      var difficult = tspin > 0 || cleared === 4;
      if (difficult && this.b2b) {
        gained = Math.floor(gained * 1.5);
        msgs.push("BACK-TO-BACK");
        b2bHit = true;
        this.b2b_streak += 1;
        st.max_b2b = Math.max(st.max_b2b, this.b2b_streak);
      } else {
        this.b2b_streak = 0;
      }
      this.b2b = difficult;

      this.combo += 1;
      if (this.combo > 0) {
        gained += 50 * this.combo;
        msgs.push(this.combo + " COMBO");
        st.max_combo = Math.max(st.max_combo, this.combo);
      }

      this.lines += cleared;

      if (this.board.every(function (row) { return !row.some(Boolean); })) {
        pc = true;
        gained += PC_BONUS[cleared];
        msgs.push("PERFECT CLEAR");
        st.pcs += 1;
      }
    } else {
      this.combo = -1;
      if (tspin === 2) {
        gained = 400;
        msgs.push("T-SPIN");
        st.tspin += 1;
        st.tspin_zero += 1;
      } else if (tspin === 1) {
        gained = 100;
        msgs.push("T-SPIN MINI");
        st.tspin_mini += 1;
      }
    }

    this.score += gained * level;

    var leveled = this.level_mode && this.current_level() > level;
    if (leveled) msgs.push("LEVEL UP! → " + this.current_level());

    // multiplayer: attack -> cancel incoming -> rise garbage if no clear
    var attack = 0;
    if (cleared) {
      var rl = this.rules;
      if (tspin === 2) attack = cleared * rl.tspin_mult;
      else if (tspin === 1) attack = cleared - 1;
      else attack = rl.attack[Math.min(cleared, 4) - 1];
      if (b2bHit) attack += rl.b2b;
      if (this.combo >= 0) {
        var base = COMBO_ATTACK[Math.min(this.combo, COMBO_ATTACK.length - 1)];
        attack += pyRound(base * rl.combo_pct / 100.0);
      }
      if (pc) attack += rl.pc;
    }
    var canceled = 0, added = 0;
    if (this.incoming) {
      if (attack) {
        canceled = Math.min(this.incoming, attack);
        this.incoming -= canceled;
        attack -= canceled;
      }
      if (!cleared && this.incoming) {
        added = Math.min(this.incoming, this.rules.max_garbage);
        this.incoming -= added;
        this.push_garbage(added);
      }
    }
    st.attack += attack;

    var done = (!!this.sprint_target && this.lines >= this.sprint_target) || (!!this.cheese_target && this.cheese_cleared >= this.cheese_target);
    if (done) {
      this.finished = true;
      this.active = false;
    } else {
      this.new_piece();
    }

    return {
      cleared: cleared, tspin: tspin, b2b: b2bHit, combo: this.combo,
      pc: pc, gained: gained * level, leveled: leveled, msgs: msgs,
      rows: info.rows.slice(), finished: done, game_over: this.game_over,
      attack: attack, canceled: canceled, garbage: added
    };
  };

  /** 핸디캡 시작 방해줄을 하단에 결정론적으로 배치 (최대 6줄, PC tetris.py와 100% 동일) */
  GP.apply_start_garbage = function (count) {
    var n = Math.max(0, Math.min(6, Math.trunc(Number(count) || 0)));
    if (n <= 0) return;
    var st = (((this.seed >>> 0) ^ 0x517CC1B7) >>> 0) || 1;
    var rows = [];
    var prev = -1;
    for (var i = 0; i < n; i++) {
      st = (Math.imul(st, 1664525) + 1013904223) >>> 0;
      var hole = (st >>> 16) % WIDTH;
      if (hole === prev) hole = (hole + 1) % WIDTH;
      prev = hole;
      var row = [];
      for (var x = 0; x < WIDTH; x++) row.push(x === hole ? 0 : 8);
      rows.push(row);
    }
    this.board = this.board.slice(n).concat(rows);
  };

  /** multiplayer snapshot, 9-key object compatible with PC v5.8.0 BOARD_KEYS */
  GP.board_snapshot = function () {
    var b = "";
    for (var y = 0; y < HEIGHT; y++) for (var x = 0; x < WIDTH; x++) b += this.board[y][x];
    return { b: b, pi: this.active ? this.piece_index : -1, r: this.rot, x: this.x, y: this.y,
             sc: this.score, ln: this.lines, inc: this.incoming, k: "t" };
  };

  function convertAttack(amount, srcKind, dstKind, rules, carry) {
    var amt = Math.trunc(Number(amount) || 0);
    var c = Math.max(0, Math.trunc(Number(carry) || 0));
    if (amt <= 0) return { amount: 0, carry: c };
    var sk = (srcKind === "p") ? "p" : "t";
    var dk = (dstKind === "p") ? "p" : "t";
    var r = sanitizeRules(rules);
    if (sk === dk) return { amount: amt, carry: c };
    if (sk === "t" && dk === "p") return { amount: amt * r.t2p, carry: c };
    var total = amt + c;
    return { amount: Math.floor(total / r.p2t), carry: total % r.p2t };
  }

  /** 개인별 공격 배율(0.5x~1.5x) 적용 + 소수점 캐리 유지 (PC apply_handicap_attack 동일) */
  function applyHandicapAttack(amount, atkMult, carry) {
    var amt = Math.trunc(Number(amount) || 0);
    var c = Number(carry) || 0;
    if (amt <= 0) return { amount: 0, carry: c };
    var m = Math.max(0.5, Math.min(1.5, Number(atkMult) || 1.0));
    if (Math.abs(m - 1.0) < 0.005) return { amount: amt, carry: c };
    var total = amt * m + c;
    var out = Math.trunc(total);
    return { amount: out, carry: total - out };
  }

  /** 대기실 표시용 제약·핸디캡 태그 문자열 (PC format_limit_tags 동일) */
  function formatLimitTags(lim) {
    if (!isDict(lim)) return "";
    var parts = [];
    for (var i = 0; i < LIMIT_KEYS.length; i++) {
      if (lim[LIMIT_KEYS[i][0]]) parts.push(LIMIT_KEYS[i][1]);
    }
    var am = lim.atk_mult;
    if (typeof am === "number" && isFinite(am) && Math.abs(am - 1.0) >= 0.01) {
      parts.push("공격×" + Number(am.toFixed(2)));
    }
    var sg = Math.trunc(Number(lim.start_garbage) || 0);
    if (sg > 0) parts.push("시작+" + sg + "줄");
    return parts.join(", ");
  }

  function parseBoard(ev) {
    if (!isDict(ev)) return null;
    var k = (ev.k === "p") ? "p" : "t";
    var b = ev.b;
    if (k === "p") {
      if (!(typeof b === "string" && b.length === PUYO_W * PUYO_ROWS && /^[0-5]+$/.test(b))) return null;
    } else {
      if (!(typeof b === "string" && b.length === WIDTH * HEIGHT && /^[0-8]+$/.test(b))) return null;
    }
    var d = { b: b, k: k };
    ["pi", "r", "x", "y", "sc", "ln", "inc"].forEach(function (key) {
      var v = ev[key];
      d[key] = (typeof v === "number" && Number.isInteger(v)) ? v : 0;
    });
    if (k === "p") {
      if (!(d.pi === -1 || (d.pi >= 11 && d.pi <= 44))) d.pi = -1;
      d.r = ((d.r % 4) + 4) % 4;
    }
    if (Object.prototype.hasOwnProperty.call(ev, "h") && typeof ev.h === "number" && Number.isInteger(ev.h) && ev.h >= -1 && ev.h <= 6) {
      d.h = ev.h;
    }
    if (Object.prototype.hasOwnProperty.call(ev, "nx") && Array.isArray(ev.nx)) {
      d.nx = ev.nx.slice(0, 3).filter(function (v) { return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6; });
    }
    [["pc", 99999], ["atk", 99999], ["cmb", 99], ["b2b", 99], ["el", 36000]].forEach(function (pair) {
      var ek = pair[0], hi = pair[1];
      if (Object.prototype.hasOwnProperty.call(ev, ek) && typeof ev[ek] === "number" && Number.isInteger(ev[ek])) {
        d[ek] = Math.max(0, Math.min(hi, ev[ek]));
      }
    });
    if (Object.prototype.hasOwnProperty.call(ev, "evt") && typeof ev.evt === "string") {
      d.evt = ev.evt.slice(0, 16);
    }
    if (Object.prototype.hasOwnProperty.call(ev, "to") && typeof ev.to === "string") {
      d.to = ev.to.slice(0, 40);
    }
    return d;
  }


  // ==========================================================
  // exports (Domain)
  // ==========================================================
  Object.assign(NT, {
    WIDTH: WIDTH, HEIGHT: HEIGHT,
    SPEED: SPEED, MIN_SPEED: MIN_SPEED, SPEED_STEP: SPEED_STEP, LINES_PER_LEVEL: LINES_PER_LEVEL,
    LOCK_DELAY: LOCK_DELAY, MAX_LOCK_RESETS: MAX_LOCK_RESETS,
    DAS: DAS, ARR: ARR, SOFT_DELAY: SOFT_DELAY, SOFT_ARR: SOFT_ARR,
    CLEAR_FRAMES: CLEAR_FRAMES, CLEAR_FRAME_MS: CLEAR_FRAME_MS, CLEAR_TOTAL_MS: CLEAR_TOTAL_MS,
    NEXT_COUNT: NEXT_COUNT, SPRINT_LINES: SPRINT_LINES, SPRINT_SPEED: SPRINT_SPEED, CHEESE_LINES: CHEESE_LINES, CHEESE_INIT: CHEESE_INIT, ULTRA_MS: ULTRA_MS,
    SHAPES: SHAPES, PIECE_NAMES: PIECE_NAMES, TIGHT: TIGHT, trim: trim,
    JLSTZ_KICKS: JLSTZ_KICKS, I_KICKS: I_KICKS,
    ACT: ACT, DEFAULT_KEYS: DEFAULT_KEYS, DEFAULT_SENS: DEFAULT_SENS, SENS_RANGE: SENS_RANGE, EV: EV,
    FRONT_CORNERS: FRONT_CORNERS, TSPIN_SCORE: TSPIN_SCORE, TSPIN_MINI_SCORE: TSPIN_MINI_SCORE,
    LINE_SCORE: LINE_SCORE, PC_BONUS: PC_BONUS, ATTACK_LINES: ATTACK_LINES, COMBO_ATTACK: COMBO_ATTACK,
    MAX_GARBAGE_PER_LOCK: MAX_GARBAGE_PER_LOCK,
    DEFAULT_RULES: DEFAULT_RULES, RULE_PRESETS: RULE_PRESETS, RULE_LIMITS: RULE_LIMITS, LIMIT_KEYS: LIMIT_KEYS,
    sanitizeRules: sanitizeRules, sanitizeLimits: sanitizeLimits, rulesText: rulesText, newStats: newStats,
    pyRound: pyRound, Rng: Rng, randomSeed: randomSeed, rotateCW: rotateCW, rotateCCW: rotateCCW,
    copyShape: copyShape, emptyRow: emptyRow,
    GameCore: GameCore,
    PUYO_W: PUYO_W, PUYO_H: PUYO_H, PUYO_ROWS: PUYO_ROWS,
    convertAttack: convertAttack, applyHandicapAttack: applyHandicapAttack, formatLimitTags: formatLimitTags,
    parseBoard: parseBoard
  });
})(typeof window !== "undefined" ? window : globalThis);
