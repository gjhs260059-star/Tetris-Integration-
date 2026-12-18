/**
 * fusion_core_v5.12.js — Pure Domain engine for Puyo Puyo Tetris Fusion Mode.
 * Zero DOM / zero network dependencies.
 * Single 10x20 board mixing Tetriminos (1..7) and Puyos (11..14) with
 * Tetrimino-squish Puyo pop-up and simultaneous Active Chain resolution.
 */
(function (global) {
  "use strict";
  var NT = global.NT || (global.NT = {});

  var W = 10;
  var H = 20;
  var PUYO_MIN = 11;
  var PUYO_MAX = 14;
  var DIR_OFFSETS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  var DEFAULT_SHAPES = [
    [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]], // I
    [[1, 1], [1, 1]],                                         // O
    [[0, 1, 0], [1, 1, 1], [0, 0, 0]],                        // T
    [[0, 1, 1], [1, 1, 0], [0, 0, 0]],                        // S
    [[1, 1, 0], [0, 1, 1], [0, 0, 0]],                        // Z
    [[1, 0, 0], [1, 1, 1], [0, 0, 0]],                        // J
    [[0, 0, 1], [1, 1, 1], [0, 0, 0]],                        // L
  ];

  function cloneShape(sh) {
    var out = [];
    for (var r = 0; r < sh.length; r++) out.push(sh[r].slice());
    return out;
  }

  function rotateMatrix(sh, dir) {
    var h = sh.length, w = sh[0].length;
    var out = [];
    for (var c = 0; c < w; c++) {
      var row = [];
      for (var r = 0; r < h; r++) {
        row.push(dir >= 0 ? sh[h - 1 - r][c] : sh[r][w - 1 - c]);
      }
      out.push(row);
    }
    return out;
  }

  function isMino(v) { return v >= 1 && v <= 7; }
  function isPuyo(v) { return v >= PUYO_MIN && v <= PUYO_MAX; }

  function makeRng(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function FusionCore(opts) {
    opts = opts || {};
    this.seed = (opts.seed !== undefined && opts.seed !== null)
      ? (opts.seed >>> 0)
      : ((Math.floor(Math.random() * 0xFFFFFFFF) >>> 0) || 1);
    this.W = W;
    this.H = H;
    this.reset();
  }

  var FP = FusionCore.prototype;

  FP.reset = function () {
    this.rng = makeRng(this.seed);
    this.board = [];
    for (var y = 0; y < H; y++) {
      var row = [];
      for (var x = 0; x < W; x++) row.push(0);
      this.board.push(row);
    }
    this.queue = [];
    this._minoBag = [];
    this._spawnSeq = 0;
    this.held = null;
    this.canHold = true;
    this.current = null;
    this.score = 0;
    this.lines = 0;
    this.clearedPuyos = 0;
    this.chain = 0;
    this.maxChain = 0;
    this.level = 1;
    this.piecesPlaced = 0;
    this.incoming = 0;
    this.game_over = false;

    this._refillQueue();
    this.spawnNext();
  };

  FP._nextMinoId = function () {
    if (!this._minoBag.length) {
      var bag = [0, 1, 2, 3, 4, 5, 6];
      for (var i = bag.length - 1; i > 0; i--) {
        var j = Math.floor(this.rng() * (i + 1));
        var tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp;
      }
      this._minoBag = bag;
    }
    return this._minoBag.pop();
  };

  FP._nextPuyoColor = function () {
    return PUYO_MIN + Math.floor(this.rng() * (PUYO_MAX - PUYO_MIN + 1));
  };

  FP._makeQueueEntry = function () {
    // 2 Puyo pairs, then 1 Tetrimino (repeating Fusion cadence)
    var slot = this._spawnSeq % 3;
    this._spawnSeq += 1;
    if (slot === 2) {
      return { kind: "mino", shapeId: this._nextMinoId() };
    }
    return {
      kind: "puyo",
      c1: this._nextPuyoColor(),
      c2: this._nextPuyoColor(),
    };
  };

  FP._refillQueue = function () {
    while (this.queue.length < 6) {
      this.queue.push(this._makeQueueEntry());
    }
  };

  FP._activateEntry = function (entry) {
    if (entry.kind === "mino") {
      var shapes = (NT.SHAPES && NT.SHAPES.length >= 7) ? NT.SHAPES : DEFAULT_SHAPES;
      var sh = cloneShape(shapes[entry.shapeId % shapes.length]);
      var sx = Math.floor((W - sh[0].length) / 2);
      var piece = {
        kind: "mino",
        shapeId: entry.shapeId,
        shape: sh,
        x: sx,
        y: 0,
      };
      if (this._minoCollides(piece.x, piece.y, piece.shape)) {
        this.game_over = true;
      }
      return piece;
    }
    var p = {
      kind: "puyo",
      c1: entry.c1,
      c2: entry.c2,
      x: 4,
      y: 1,
      dir: 0,
    };
    if (this._puyoCollides(p.x, p.y, p.dir)) {
      this.game_over = true;
    }
    return p;
  };

  FP.spawnNext = function () {
    if (this.game_over) return false;
    this._refillQueue();
    var entry = this.queue.shift();
    this._refillQueue();
    this.current = this._activateEntry(entry);
    return !this.game_over;
  };

  FP._minoCollides = function (px, py, shape) {
    for (var r = 0; r < shape.length; r++) {
      for (var c = 0; c < shape[r].length; c++) {
        if (!shape[r][c]) continue;
        var x = px + c;
        var y = py + r;
        if (x < 0 || x >= W || y >= H) return true;
        if (y >= 0 && isMino(this.board[y][x])) return true;
      }
    }
    return false;
  };

  FP.puyoCells = function (px, py, dir) {
    var d = DIR_OFFSETS[((dir % 4) + 4) % 4];
    return [[px, py], [px + d[0], py + d[1]]];
  };

  FP._puyoCollides = function (px, py, dir) {
    var cells = this.puyoCells(px, py, dir);
    for (var i = 0; i < cells.length; i++) {
      var x = cells[i][0], y = cells[i][1];
      if (x < 0 || x >= W || y >= H) return true;
      if (y >= 0 && this.board[y][x] !== 0) return true;
    }
    return false;
  };

  FP.move = function (dx, dy) {
    if (this.game_over || !this.current) return false;
    var cur = this.current;
    if (cur.kind === "mino") {
      if (!this._minoCollides(cur.x + dx, cur.y + dy, cur.shape)) {
        cur.x += dx;
        cur.y += dy;
        return true;
      }
      return false;
    }
    if (!this._puyoCollides(cur.x + dx, cur.y + dy, cur.dir)) {
      cur.x += dx;
      cur.y += dy;
      return true;
    }
    return false;
  };

  FP.rotate = function (dir) {
    if (this.game_over || !this.current) return false;
    var cur = this.current;
    if (cur.kind === "mino") {
      var rot = rotateMatrix(cur.shape, dir);
      var kicks = [0, -1, 1, -2, 2];
      for (var i = 0; i < kicks.length; i++) {
        if (!this._minoCollides(cur.x + kicks[i], cur.y, rot)) {
          cur.x += kicks[i];
          cur.shape = rot;
          return true;
        }
      }
      return false;
    }
    var nd = ((cur.dir + (dir >= 0 ? 1 : -1)) % 4 + 4) % 4;
    var pkicks = [[0, 0], [-1, 0], [1, 0], [0, -1]];
    for (var j = 0; j < pkicks.length; j++) {
      if (!this._puyoCollides(cur.x + pkicks[j][0], cur.y + pkicks[j][1], nd)) {
        cur.x += pkicks[j][0];
        cur.y += pkicks[j][1];
        cur.dir = nd;
        return true;
      }
    }
    return false;
  };

  FP.ghostY = function () {
    if (!this.current) return 0;
    var cur = this.current;
    var gy = cur.y;
    if (cur.kind === "mino") {
      while (!this._minoCollides(cur.x, gy + 1, cur.shape)) gy += 1;
      return gy;
    }
    while (!this._puyoCollides(cur.x, gy + 1, cur.dir)) gy += 1;
    return gy;
  };

  FP.softDrop = function () {
    if (this.move(0, 1)) {
      this.score += 1;
      return true;
    }
    return false;
  };

  FP.hardDrop = function () {
    if (this.game_over || !this.current) return 0;
    var steps = 0;
    while (this.move(0, 1)) steps += 1;
    this.score += steps * 2;
    return steps;
  };

  FP.hold = function () {
    if (this.game_over || !this.current || !this.canHold) return false;
    var curEntry = this.current.kind === "mino"
      ? { kind: "mino", shapeId: this.current.shapeId }
      : { kind: "puyo", c1: this.current.c1, c2: this.current.c2 };
    if (this.held) {
      var prev = this.held;
      this.held = curEntry;
      this.current = this._activateEntry(prev);
    } else {
      this.held = curEntry;
      this.spawnNext();
    }
    this.canHold = false;
    return true;
  };

  FP.applyPuyoGravity = function () {
    var moved = false;
    for (var x = 0; x < W; x++) {
      for (var y = H - 2; y >= 0; y--) {
        var v = this.board[y][x];
        if (!isPuyo(v)) continue;
        var ny = y;
        while (ny + 1 < H && this.board[ny + 1][x] === 0) {
          ny += 1;
        }
        if (ny !== y) {
          this.board[ny][x] = v;
          this.board[y][x] = 0;
          moved = true;
        }
      }
    }
    return moved;
  };

  FP.lockCurrent = function () {
    if (this.game_over || !this.current) return false;
    var cur = this.current;
    if (cur.kind === "mino") {
      var displacedByCol = {};
      var topYByCol = {};
      var colorVal = (cur.shapeId % 7) + 1;

      for (var r = cur.shape.length - 1; r >= 0; r--) {
        for (var c = 0; c < cur.shape[r].length; c++) {
          if (!cur.shape[r][c]) continue;
          var gx = cur.x + c;
          var gy = cur.y + r;
          if (gx < 0 || gx >= W || gy < 0 || gy >= H) continue;
          if (isPuyo(this.board[gy][gx])) {
            if (!displacedByCol[gx]) displacedByCol[gx] = [];
            displacedByCol[gx].push(this.board[gy][gx]);
          }
          this.board[gy][gx] = colorVal;
          if (topYByCol[gx] === undefined || gy < topYByCol[gx]) {
            topYByCol[gx] = gy;
          }
        }
      }

      // Pop squished Puyos straight up above the locked Tetrimino in each column
      var cols = Object.keys(displacedByCol);
      for (var i = 0; i < cols.length; i++) {
        var cx = Number(cols[i]);
        var list = displacedByCol[cx];
        var placeY = topYByCol[cx] - 1;
        for (var k = 0; k < list.length; k++) {
          while (placeY >= 0 && this.board[placeY][cx] !== 0) placeY -= 1;
          if (placeY >= 0) {
            this.board[placeY][cx] = list[k];
            placeY -= 1;
          } else {
            this.game_over = true;
          }
        }
      }
    } else {
      var cells = this.puyoCells(cur.x, cur.y, cur.dir);
      var colors = [cur.c1, cur.c2];
      for (var p = 0; p < cells.length; p++) {
        var px = cells[p][0], py = cells[p][1];
        if (px >= 0 && px < W && py >= 0 && py < H) {
          this.board[py][px] = colors[p];
        } else if (py < 0) {
          this.game_over = true;
        }
      }
    }

    this.applyPuyoGravity();
    this.piecesPlaced += 1;
    this.canHold = true;
    this.chain = 0;
    this.current = null;
    return true;
  };

  FP.findFullMinoLines = function () {
    var full = [];
    for (var y = 0; y < H; y++) {
      var ok = true;
      for (var x = 0; x < W; x++) {
        if (!isMino(this.board[y][x])) { ok = false; break; }
      }
      if (ok) full.push(y);
    }
    return full;
  };

  FP.findPuyoGroups = function () {
    var seen = [];
    for (var y = 0; y < H; y++) seen.push(new Uint8Array(W));
    var groups = [];
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (var sy = 0; sy < H; sy++) {
      for (var sx = 0; sx < W; sx++) {
        var col = this.board[sy][sx];
        if (!isPuyo(col) || seen[sy][sx]) continue;
        var q = [[sx, sy]];
        var cells = [];
        seen[sy][sx] = 1;
        while (q.length) {
          var cur = q.pop();
          cells.push(cur);
          for (var d = 0; d < 4; d++) {
            var nx = cur[0] + dirs[d][0];
            var ny = cur[1] + dirs[d][1];
            if (nx >= 0 && nx < W && ny >= 0 && ny < H && !seen[ny][nx] && this.board[ny][nx] === col) {
              seen[ny][nx] = 1;
              q.push([nx, ny]);
            }
          }
        }
        if (cells.length >= 4) groups.push({ color: col, cells: cells });
      }
    }
    return groups;
  };

  FP.resolveStep = function () {
    this.applyPuyoGravity();
    var fullLines = this.findFullMinoLines();
    var puyoGroups = this.findPuyoGroups();

    if (!fullLines.length && !puyoGroups.length) {
      return { clearedLines: 0, clearedPuyos: 0, chain: this.chain, scoreGain: 0, more: false };
    }

    this.chain += 1;
    if (this.chain > this.maxChain) this.maxChain = this.chain;

    var clearedPuyos = 0;
    for (var g = 0; g < puyoGroups.length; g++) {
      var cells = puyoGroups[g].cells;
      for (var i = 0; i < cells.length; i++) {
        this.board[cells[i][1]][cells[i][0]] = 0;
        clearedPuyos += 1;
      }
    }

    var clearedLines = fullLines.length;
    if (clearedLines > 0) {
      var lineSet = {};
      for (var l = 0; l < fullLines.length; l++) lineSet[fullLines[l]] = true;
      var kept = [];
      for (var y = 0; y < H; y++) {
        if (!lineSet[y]) kept.push(this.board[y]);
      }
      while (kept.length < H) {
        var empty = [];
        for (var x = 0; x < W; x++) empty.push(0);
        kept.unshift(empty);
      }
      this.board = kept;
    }

    this.applyPuyoGravity();

    var mult = Math.max(1, this.chain * this.chain);
    var scoreGain = (clearedLines * 150 + clearedPuyos * 40) * mult;
    this.score += scoreGain;
    this.lines += clearedLines;
    this.clearedPuyos += clearedPuyos;
    this.level = Math.min(20, 1 + Math.floor((this.lines + Math.floor(this.clearedPuyos / 10)) / 8));

    return {
      clearedLines: clearedLines,
      clearedPuyos: clearedPuyos,
      chain: this.chain,
      scoreGain: scoreGain,
      more: true,
    };
  };

  FP.receiveGarbage = function (lines) {
    var n = Math.max(0, Math.trunc(lines) || 0);
    if (n <= 0 || this.game_over) return 0;
    this.incoming = Math.min(20, this.incoming + n);
    return n;
  };

  FP.applyIncomingGarbage = function () {
    var n = Math.min(this.incoming, 8);
    if (n <= 0) return 0;
    this.incoming -= n;
    var hole = Math.floor(this.rng() * W);
    for (var i = 0; i < n; i++) {
      // Check if top row is occupied -> top out
      for (var x = 0; x < W; x++) {
        if (this.board[0][x] !== 0) this.game_over = true;
      }
      var row = [];
      for (var c = 0; c < W; c++) row.push(c === hole ? 0 : 7);
      this.board.shift();
      this.board.push(row);
    }
    return n;
  };

  FP.calcAttack = function (res) {
    if (!res) return 0;
    var lines = Math.max(0, Math.trunc(res.clearedLines) || 0);
    var puyos = Math.max(0, Math.trunc(res.clearedPuyos) || 0);
    var chain = Math.max(0, Math.trunc(res.chain) || 0);
    var base = (lines >= 4 ? 4 : lines === 3 ? 2 : lines >= 1 ? lines : 0) + Math.floor(puyos / 4);
    var chainBonus = chain >= 2 ? chain : 0;
    return base + chainBonus;
  };

  FP.boardSnapshot = function () {
    var chars = [];
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var v = this.board[y][x];
        if (v >= 1 && v <= 7) chars.push(String(v));
        else if (v >= PUYO_MIN && v <= PUYO_MAX) chars.push(String((v - PUYO_MIN) + 1));
        else chars.push("0");
      }
    }
    return {
      b: chars.join(""),
      pi: this.current && this.current.kind === "mino" ? this.current.shapeId : 0,
      r: 0,
      x: this.current ? this.current.x : 4,
      y: this.current ? this.current.y : 0,
      sc: this.score,
      ln: this.lines,
      inc: this.incoming,
      k: "t",
    };
  };

  FP.stats = function () {
    return {
      score: this.score,
      lines: this.lines,
      clearedPuyos: this.clearedPuyos,
      maxChain: this.maxChain,
      level: this.level,
      piecesPlaced: this.piecesPlaced,
      gameOver: this.game_over,
    };
  };

  NT.FusionCore = FusionCore;
  NT.FUSION_PUYO_MIN = PUYO_MIN;
  NT.FUSION_PUYO_MAX = PUYO_MAX;
})(typeof self !== "undefined" ? self : globalThis);
