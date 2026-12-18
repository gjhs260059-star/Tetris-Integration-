/*
 * NEON TETRIS v5.11.0 — ai_tetris_v5.11.js (Domain AI Module)
 * Extracted from core_v5.8.js: TetrisAI (5 tiers, bitboard beam search, PC solver, opener book).
 * Zero DOM/browser dependencies. Load after core_v5.8.js.
 */
(function (global) {
  "use strict";
  var NT = global.NT;
  if (!NT) throw new Error("ai_tetris_v5.11.js requires core_v5.8.js");

  var WIDTH = NT.WIDTH, HEIGHT = NT.HEIGHT, NEXT_COUNT = NT.NEXT_COUNT;
  var SHAPES = NT.SHAPES, JLSTZ_KICKS = NT.JLSTZ_KICKS, I_KICKS = NT.I_KICKS;
  var FRONT_CORNERS = NT.FRONT_CORNERS, COMBO_ATTACK = NT.COMBO_ATTACK, DEFAULT_RULES = NT.DEFAULT_RULES;
  var Rng = NT.Rng, randomSeed = NT.randomSeed, rotateCW = NT.rotateCW;
  var copyShape = NT.copyShape, emptyRow = NT.emptyRow, pyRound = NT.pyRound;
  var GameCore = NT.GameCore;

  // ==========================================================
  // TetrisAI (PC tetris.py TetrisAI 와 5단계 난이도·파라미터·알고리즘 동일)
  //   step_ms ± jitter : 블록 1개당 생각+조작 시간 → PPS ≈ 1000 / step_ms
  //   noise            : 평가값 무작위 흔들림 (판단 실수)
  //   miss / miss_top  : miss 확률로 최선 대신 2~(miss_top+1)위 수를 고름 (조작 실수)
  //   look             : 다음 블록 1개 내다보기 (0/1), look_top = 2수 탐색할 후보 수
  //   hold             : 홀드 사용   style: 0 = 바로바로 줄 지우기, 1 = 우물+테트리스/B2B 공격형
  //   spin             : T-스핀 (바닥에서 회전 넣기) 탐색
  //   챔피언 전용      : style 2 = 아래 "챔피언 (style 2)" 탐색형 AI — beam × depth 빔 탐색,
  //                      book = 오프너 북, pc_budget = 퍼펙트 클리어 탐색 노드 수
  // 목표 PPS: 초급 0.59 / 중급 0.77 / 상급 1.18 / 마스터 1.92 / 챔피언 4.26 (챔피언 기존 유지: 1:1 APM ≈ 145, TSD ≈ 11/분)
  // ==========================================================
  var TETRIS_AI_LEVELS = {
    "초급": { step_ms: 1700, jitter: 500, noise: 1.0, miss: 0.18, miss_top: 4, look: 0, look_top: 0, hold: 0, style: 0, greed: 0.0, spin: 0 },
    "중급": { step_ms: 1300, jitter: 320, noise: 0.5, miss: 0.14, miss_top: 3, look: 0, look_top: 0, hold: 0, style: 0, greed: 0.0, spin: 0 },
    "상급": { step_ms: 850, jitter: 160, noise: 0.8, miss: 0.06, miss_top: 3, look: 0, look_top: 0, hold: 1, style: 1, greed: 0.5, spin: 0 },
    "마스터": { step_ms: 520, jitter: 70, noise: 0.2, miss: 0.02, miss_top: 3, look: 1, look_top: 8, hold: 1, style: 1, greed: 1.0, spin: 1 },
    "챔피언": { step_ms: 235, jitter: 30, noise: 0.0, miss: 0.0, miss_top: 0, look: 1, look_top: 10, hold: 1, style: 2, greed: 1.3, spin: 1,
               beam: 10, depth: 4, book: 1, pc_budget: 60 }
  };
  var AI_WELL = WIDTH - 1;
  var AI_ROTS = SHAPES.map(function (s) {
    var out = [copyShape(s)];
    for (var r = 1; r < 4; r++) out.push(rotateCW(out[r - 1]));
    return out;
  });

  function TetrisAI(level, seed) {
    this.level = Object.prototype.hasOwnProperty.call(TETRIS_AI_LEVELS, level) ? level : "중급";
    // per-instance copy: step_ms is re-rolled (± jitter) after every move; the controller reads cfg.step_ms
    this.cfg = Object.assign({}, TETRIS_AI_LEVELS[this.level]);
    this.base_ms = this.cfg.step_ms;
    this.rng = new Rng(seed !== undefined ? seed : randomSeed());
  }

  function aiCollide(board, x, y, sh) {
    for (var r = 0; r < sh.length; r++) {
      for (var c = 0; c < sh[r].length; c++) {
        if (sh[r][c]) {
          var nx = x + c, ny = y + r;
          if (nx < 0 || nx >= WIDTH || ny >= HEIGHT) return true;
          if (ny >= 0 && board[ny][nx]) return true;
        }
      }
    }
    return false;
  }

  function aiBlocked(board, x, y) {
    return x < 0 || x >= WIDTH || y >= HEIGHT || (y >= 0 && board[y][x] !== 0);
  }

  /** same rule as GameCore.detect_tspin (board = before the T locks) */
  function aiTspin(board, x, y, rot, kick) {
    var filled = 0, cs = [[0, 0], [2, 0], [0, 2], [2, 2]];
    for (var i = 0; i < 4; i++) if (aiBlocked(board, x + cs[i][0], y + cs[i][1])) filled++;
    if (filled < 3) return 0;
    var fc = FRONT_CORNERS[rot];
    var front = aiBlocked(board, x + fc[0][0], y + fc[0][1]) && aiBlocked(board, x + fc[1][0], y + fc[1][1]);
    return (front || kick === 4) ? 2 : 1;
  }

  /** every hard-drop landing (+ T-spin rotations) of piece pi: [{r, x, y, sh, spin, ts}] */
  function aiMoves(board, pi, spin) {
    var res = [];
    var y0 = pi === 0 ? -1 : 0;
    var nrot = pi === 3 ? 1 : 4;
    for (var r = 0; r < nrot; r++) {
      var sh = AI_ROTS[pi][r];
      for (var x = -2; x < WIDTH + 2; x++) {
        if (aiCollide(board, x, y0, sh)) continue;
        var y = y0;
        while (!aiCollide(board, x, y + 1, sh)) y++;
        res.push({ r: r, x: x, y: y, px: x, sh: sh, spin: 0, ts: 0 });
        if (spin && pi === 5) {
          for (var di = 0; di < 2; di++) {
            var dir = di === 0 ? 1 : -1;
            var nr = (r + dir + 4) % 4, sh2 = AI_ROTS[5][nr];
            var kicks = JLSTZ_KICKS[r + "," + nr], kx = 0, ky = 0, ki = -1;
            for (var k = 0; k < kicks.length; k++) {
              if (!aiCollide(board, x + kicks[k][0], y - kicks[k][1], sh2)) {
                kx = x + kicks[k][0]; ky = y - kicks[k][1]; ki = k; break;
              }
            }
            if (ki < 0 || !aiCollide(board, kx, ky + 1, sh2)) continue;
            if (aiTspin(board, kx, ky, nr, ki) === 2) {
              res.push({ r: r, x: x, y: ky, px: kx, sh: sh2, spin: dir, ts: 2 });
            }
          }
        }
      }
    }
    return res;
  }

  /** lock a move on a copy of board -> {b, cleared, pc} or null (lock-out) */
  function aiPlace(board, mv, pi) {
    var nb = board.map(function (row) { return row.slice(); });
    var sh = mv.sh;
    for (var sy = 0; sy < sh.length; sy++) {
      for (var sx = 0; sx < sh[sy].length; sx++) {
        if (sh[sy][sx]) {
          var ny = mv.y + sy, nx = mv.px + sx;
          if (ny < 0) return null;
          if (ny < HEIGHT && nx >= 0 && nx < WIDTH) nb[ny][nx] = pi + 1;
        }
      }
    }
    var rem = [];
    for (var ry = 0; ry < HEIGHT; ry++) {
      var full = true;
      for (var rx = 0; rx < WIDTH; rx++) { if (!nb[ry][rx]) { full = false; break; } }
      if (!full) rem.push(nb[ry]);
    }
    var cleared = HEIGHT - rem.length;
    while (rem.length < HEIGHT) rem.unshift(emptyRow());
    var pc = cleared > 0 && rem[HEIGHT - 1].every(function (v) { return !v; });
    return { b: rem, cleared: cleared, pc: pc };
  }

  /** attack of one lock, same table as GameCore._score -> {atk, combo, b2b} */
  function aiAttack(rules, cleared, ts, pc, combo, b2b) {
    if (!cleared) return { atk: 0, combo: -1, b2b: b2b };
    var atk;
    if (ts === 2) atk = cleared * rules.tspin_mult;
    else atk = rules.attack[Math.min(cleared, 4) - 1];
    var difficult = ts > 0 || cleared === 4;
    if (difficult && b2b) atk += rules.b2b;
    var nc = combo + 1;
    atk += pyRound(COMBO_ATTACK[Math.min(nc, COMBO_ATTACK.length - 1)] * rules.combo_pct / 100.0);
    if (pc) atk += rules.pc;
    return { atk: atk, combo: nc, b2b: difficult };
  }

  /** style 0 (초급/중급): PC v5.8 평가식 그대로 — 줄을 보이는 대로 지움 */
  TetrisAI.evalBoard = function (board, cleared) {
    var aggH = 0, holes = 0, bump = 0, prevH = 0;
    for (var x = 0; x < WIDTH; x++) {
      var top = HEIGHT, seen = false;
      for (var y = 0; y < HEIGHT; y++) {
        if (board[y][x]) {
          if (!seen) { top = y; seen = true; }
        } else if (seen) {
          holes++;
        }
      }
      var h = HEIGHT - top;
      aggH += h;
      if (x > 0) bump += Math.abs(h - prevH);
      prevH = h;
    }
    var cb = [0.0, 0.76, 1.8, 3.2, 5.5][Math.min(4, cleared)];
    return cb - aggH * 0.51 - holes * 0.82 - bump * 0.18;
  };

  /** T-스핀 자리(아래를 향한 T 가 들어갈 홈 + 한쪽 지붕) 중 가장 좋은 것: 2줄 완성 1.0 / 1줄 0.4 / 진행도 */
  function aiTslot(board, hs) {
    var best = 0;
    for (var x = 1; x < WIDTH - 1; x++) {
      var y = HEIGHT - hs[x] - 2;          // T 의 가로 3칸 줄 (그 아래 (x, y+1) 이 홈 바닥)
      if (y < 1) continue;
      if (!board[y + 1][x - 1] || !board[y + 1][x + 1] || board[y][x - 1] || board[y][x + 1]) continue;
      var lo = board[y - 1][x - 1] !== 0, ro = board[y - 1][x + 1] !== 0;
      if (lo === ro) continue;             // 지붕은 정확히 한쪽
      if (lo ? hs[x + 1] !== HEIGHT - y - 1 : hs[x - 1] !== HEIGHT - y - 1) continue;   // 반대쪽은 열려 있어야
      var f0 = 0, f1 = 0;
      for (var c = 0; c < WIDTH; c++) {
        if (board[y][c]) f0++;
        if (board[y + 1][c]) f1++;
      }
      var v = (f0 === WIDTH - 3 && f1 === WIDTH - 1) ? 1.0 : (f1 === WIDTH - 1 ? 0.4 : 0.0);
      v += 0.3 * (f0 + f1) / (2 * WIDTH - 4);
      if (v > best) best = v;
    }
    return best;
  }

  /** style 1 (상급↑): 오른쪽 우물을 비워 두고 테트리스·T-스핀·B2B 로 공격 (tslotW > 0: T-스핀 자리 만들기) */
  TetrisAI.evalBoard2 = function (board, incoming, tslotW) {
    var hs = [], holes = 0, holeRows = 0;
    for (var x = 0; x < WIDTH; x++) {
      var top = HEIGHT;
      for (var y = 0; y < HEIGHT; y++) { if (board[y][x]) { top = y; break; } }
      hs.push(HEIGHT - top);
      for (var y2 = top + 1; y2 < HEIGHT; y2++) if (!board[y2][x]) holes++;
    }
    for (var ry = 0; ry < HEIGHT; ry++) {
      var any = false;
      for (var rx = 0; rx < WIDTH; rx++) {
        if (!board[ry][rx] && hs[rx] > HEIGHT - ry) { any = true; break; }
      }
      if (any) holeRows++;
    }
    var aggH = 0, maxH = 0, bump = 0, minO = HEIGHT;
    for (var i = 0; i < WIDTH; i++) {
      aggH += hs[i];
      if (hs[i] > maxH) maxH = hs[i];
      if (i < AI_WELL && hs[i] < minO) minO = hs[i];
      if (i + 1 < AI_WELL) bump += Math.abs(hs[i] - hs[i + 1]);
    }
    // 우물 칸(AI_WELL) 말고 다른 곳에 깊게 파인 골짜기 (양옆 벽은 높은 것으로 취급)
    var wells = 0;
    for (var w = 0; w < AI_WELL; w++) {
      var lh = w > 0 ? hs[w - 1] : HEIGHT, rh = w + 1 < AI_WELL ? hs[w + 1] : HEIGHT;
      var d = Math.min(lh, rh) - hs[w];
      if (d > 1) wells += d * (d - 1) / 2;
    }
    var wellFill = Math.max(0, hs[AI_WELL] - minO);
    var depth = Math.min(4, minO - hs[AI_WELL]);
    var danger = Math.max(0, maxH + Math.min(incoming, 10) - 8);
    var v = -aggH * 0.08 - holes * 1.6 - holeRows * 1.4 - bump * 0.26 - wells * 0.3 - wellFill * 1.1
      + Math.max(0, depth) * 0.25 - danger * danger * 0.45;
    if (tslotW > 0 && danger === 0) v += tslotW * aiTslot(board, hs);
    return v;
  };

  /** value of one placement for style 1: attack + clean-clear penalty + b2b keep */
  function aiAtkTerm(cleared, a, greed, b2bW) {
    var v = a.atk * 1.8 - cleared * 1.0 * greed;
    if (cleared && a.atk === 0) v -= 1.2 * greed * cleared;
    if (a.b2b) v += b2bW;
    return v;
  }

  // ----------------------------------------------------------
  // 챔피언 (style 2) — 세계 상위권 플레이 방식을 흉내 낸 탐색형 AI (PC tetris.py 와 같은 정수 연산)
  //   · 평가식: Cold Clear(MinusKelvin) 기본 가중치 구조 — 높이/요철/행 전환/구멍(덮인 칸)/우물 +
  //     T-스핀 자리(가상의 T 를 넣어 지운 뒤 나머지 판을 평가), B2B 유지, 콤보, 퍼펙트 클리어, T 낭비 감점
  //   · 빔 탐색: 현재 블록 + 홀드 + NEXT 3개, 폭 pro_beam × 깊이 pro_depth
  //   · 오프너 북(harddrop.com wiki): PCO(퍼펙트 클리어 오프너, I 세로/I 홀드), TKI-3(개막 TSD), MKO 쌓기
  //   · 낮은 판에서는 퍼펙트 클리어 탐색(PC solver, 하드드롭+T-스핀만)
  //   · 방해줄: 대기 중인 줄은 탐색 안에서 실제로 밀어 올려 보고(구멍 = 가장 낮은 열), 상쇄를 계산
  // ----------------------------------------------------------
  var PRO_FULL = (1 << WIDTH) - 1;
  var PRO_POP = [];
  (function () {
    for (var i = 0; i < 4096; i++) { var n = 0, v = i; while (v) { n += v & 1; v >>= 1; } PRO_POP.push(n); }
  })();
  var PRO_W = {
    b2b: 52, bump: -24, bump_sq: -7, row_tr: -5, height: -39, top_half: -150, top_quarter: -511,
    jeopardy: -11, cavity: -173, cavity_sq: -3, overhang: -34, overhang_sq: -1, covered: -17, covered_sq: -1,
    tslot: [8, 148, 192, 407], well_depth: 57, max_well: 6, well_col: [20, 23, 20, 50, 59, 21, 59, 10, -10, 24],
    wasted_t: -152, b2b_clear: 104, clear: [0, -200, -150, -100, 390], tspin: [0, 121, 410, 602],
    pc: 999, combo: 150, atk: 0, death: -100000
  };
  /** per piece / rotation: rows [[dy, bits]], cols [[dx, lowest dy]], minc, maxc (bits relative to matrix x) */
  var PRO_P = AI_ROTS.map(function (rots) {
    return rots.map(function (sh) {
      var rows = [], cols = [];
      for (var r = 0; r < sh.length; r++) {
        var m = 0;
        for (var c = 0; c < sh[r].length; c++) if (sh[r][c]) m |= 1 << c;
        if (m) rows.push([r, m]);
      }
      for (var c2 = 0; c2 < sh[0].length; c2++) {
        var lo = -1;
        for (var r2 = 0; r2 < sh.length; r2++) if (sh[r2][c2]) lo = r2;
        if (lo >= 0) cols.push([c2, lo]);
      }
      return { rows: rows, cols: cols, minc: cols[0][0], maxc: cols[cols.length - 1][0] };
    });
  });
  function proShift(m, x) { return x >= 0 ? m << x : m >> -x; }
  function proBits(board) {
    var b = [];
    for (var y = 0; y < HEIGHT; y++) {
      var m = 0, row = board[y];
      for (var x = 0; x < WIDTH; x++) if (row[x]) m |= 1 << x;
      b.push(m);
    }
    return b;
  }
  /** first filled row of every column (HEIGHT = empty column) */
  function proTops(b) {
    var t = [], seen = 0;
    for (var i = 0; i < WIDTH; i++) t.push(HEIGHT);
    for (var y = 0; y < HEIGHT && seen !== PRO_FULL; y++) {
      var n = b[y] & ~seen;
      if (n) {
        for (var x = 0; x < WIDTH; x++) if ((n >> x) & 1) t[x] = y;
        seen |= n;
      }
    }
    return t;
  }
  function proCollide(b, p, x, y) {
    if (x + p.minc < 0 || x + p.maxc >= WIDTH) return true;
    for (var i = 0; i < p.rows.length; i++) {
      var yy = y + p.rows[i][0];
      if (yy >= HEIGHT) return true;
      if (yy >= 0 && (b[yy] & proShift(p.rows[i][1], x))) return true;
    }
    return false;
  }
  function proFilled(b, x, y) { return x < 0 || x >= WIDTH || y >= HEIGHT || (y >= 0 && ((b[y] >> x) & 1) === 1); }
  function proTspin(b, x, y, rot, kick) {
    var filled = 0, cs = [[0, 0], [2, 0], [0, 2], [2, 2]];
    for (var i = 0; i < 4; i++) if (proFilled(b, x + cs[i][0], y + cs[i][1])) filled++;
    if (filled < 3) return 0;
    var fc = FRONT_CORNERS[rot];
    var front = proFilled(b, x + fc[0][0], y + fc[0][1]) && proFilled(b, x + fc[1][0], y + fc[1][1]);
    return (front || kick === 4) ? 2 : 1;
  }
  /** hard-drop landing row of piece p at x (column tops), or -99 if it cannot spawn there */
  function proDrop(tops, p, x, y0) {
    var y = HEIGHT;
    for (var i = 0; i < p.cols.length; i++) {
      var v = tops[x + p.cols[i][0]] - 1 - p.cols[i][1];
      if (v < y) y = v;
    }
    return y < y0 ? -99 : y;
  }
  /** every hard-drop landing (+ T-spin rotations) -> [{r, x, y, px, nr, spin, ts}] */
  function proMoves(b, tops, pi, spin) {
    var res = [], y0 = pi === 0 ? -1 : 0, nrot = pi === 3 ? 1 : 4;
    for (var r = 0; r < nrot; r++) {
      var p = PRO_P[pi][r];
      for (var x = -p.minc; x + p.maxc < WIDTH; x++) {
        var y = proDrop(tops, p, x, y0);
        if (y === -99) continue;
        res.push({ r: r, x: x, y: y, px: x, nr: r, spin: 0, ts: 0 });
        if (spin && pi === 5) {
          for (var di = 0; di < 2; di++) {
            var dir = di === 0 ? 1 : -1, nr = (r + dir + 4) % 4, p2 = PRO_P[5][nr];
            var kicks = JLSTZ_KICKS[r + "," + nr], kx = 0, ky = 0, ki = -1;
            for (var k = 0; k < kicks.length; k++) {
              if (!proCollide(b, p2, x + kicks[k][0], y - kicks[k][1])) { kx = x + kicks[k][0]; ky = y - kicks[k][1]; ki = k; break; }
            }
            if (ki < 0 || !proCollide(b, p2, kx, ky + 1)) continue;
            if (proTspin(b, kx, ky, nr, ki) === 2) res.push({ r: r, x: x, y: ky, px: kx, nr: nr, spin: dir, ts: 2 });
          }
        }
      }
    }
    return res;
  }
  /** lock -> {b, cleared, pc} or null (lock-out) */
  function proPlace(b, mv, pi) {
    var p = PRO_P[pi][mv.nr], nb = b.slice();
    for (var i = 0; i < p.rows.length; i++) {
      var yy = mv.y + p.rows[i][0];
      if (yy < 0) return null;
      nb[yy] |= proShift(p.rows[i][1], mv.px);
    }
    var cleared = 0;
    for (var y = 0; y < HEIGHT; y++) if (nb[y] === PRO_FULL) cleared++;
    if (cleared) {
      var keep = [];
      for (var z = 0; z < cleared; z++) keep.push(0);
      for (var y2 = 0; y2 < HEIGHT; y2++) if (nb[y2] !== PRO_FULL) keep.push(nb[y2]);
      nb = keep;
    }
    return { b: nb, cleared: cleared, pc: cleared > 0 && nb[HEIGHT - 1] === 0 };
  }
  /** can a T reach final (nr, px, py) with one rotation after a hard drop (the stepCore spin)? -> kick index or -1 */
  function proReachSpin(b, tops, nr, px, py) {
    for (var di = 0; di < 2; di++) {
      var dir = di === 0 ? 1 : -1, r = (nr - dir + 4) % 4, p = PRO_P[5][r], p2 = PRO_P[5][nr];
      var kicks = JLSTZ_KICKS[r + "," + nr];
      for (var k = 0; k < kicks.length; k++) {
        var sx = px - kicks[k][0], sy = py + kicks[k][1];
        if (sx + p.minc < 0 || sx + p.maxc >= WIDTH) continue;
        if (proDrop(tops, p, sx, 0) !== sy) continue;
        var ok = true;
        for (var j = 0; j < k; j++) {
          if (!proCollide(b, p2, sx + kicks[j][0], sy - kicks[j][1])) { ok = false; break; }
        }
        if (ok) return k;
      }
    }
    return -1;
  }
  /** best reachable T-spin slot (TSD/TST/STSD...) -> {n, b} (board after the virtual T + clear) or null */
  function proFindSlot(b, tops) {
    var best = null;
    for (var x = 1; x < WIDTH - 1; x++) {
      var yc = tops[x] - 2;                // T centre row (the stem/bottom cell is (x, yc + 1))
      if (yc < 1 || tops[x - 1] >= tops[x] || tops[x + 1] >= tops[x]) continue;   // a pit: both neighbours higher
      for (var nr = 1; nr < 4; nr++) {
        var p = PRO_P[5][nr], px = x - 1, py = yc - 1, okc = true;
        for (var i = 0; i < p.rows.length; i++) {
          if (b[py + p.rows[i][0]] & proShift(p.rows[i][1], px)) { okc = false; break; }
        }
        if (!okc) continue;
        var n = 0;
        for (var i2 = 0; i2 < p.rows.length; i2++) {
          if ((b[py + p.rows[i2][0]] | proShift(p.rows[i2][1], px)) === PRO_FULL) n++;
        }
        if (n === 0 || (best !== null && n <= best.n)) continue;
        if (proTspin(b, px, py, nr, 0) === 0) continue;
        var k = proReachSpin(b, tops, nr, px, py);
        if (k < 0 || proTspin(b, px, py, nr, k) !== 2) continue;
        best = { n: n, nr: nr, px: px, py: py };
      }
    }
    if (best) best.b = proPlace(b, { nr: best.nr, px: best.px, y: best.py }, 5).b;
    return best;
  }
  /** board value (integer), Cold Clear style. inc = garbage still waiting */
  function proEval(b, inc) {
    var W = PRO_W, v = 0, tops = proTops(b);
    for (var it = 0; it < 2; it++) {       // T-spin slots: fill them virtually, then judge what is left
      var s = proFindSlot(b, tops);
      if (!s) break;
      v += W.tslot[s.n];
      b = s.b;
      tops = proTops(b);
      if (s.n < 2) break;
    }
    var h = [], maxH = 0, well = 0, top = HEIGHT;
    for (var x = 0; x < WIDTH; x++) {
      var hx = HEIGHT - tops[x];
      h.push(hx);
      if (hx > maxH) maxH = hx;
      if (hx < h[well]) well = x;
      if (tops[x] < top) top = tops[x];
    }
    var depth = 0, wm = PRO_FULL ^ (1 << well);
    for (var y = tops[well] - 1; y >= 0 && b[y] === wm; y--) depth++;
    v += W.well_depth * Math.min(depth, W.max_well) + W.well_col[well];
    var bump = 0, bumpSq = 0, prev = well === 0 ? 1 : 0;
    for (var i = 1; i < WIDTH; i++) {
      if (i === well) continue;
      var d = h[prev] - h[i];
      if (d < 0) d = -d;
      bump += d; bumpSq += d * d; prev = i;
    }
    v += W.bump * bump + W.bump_sq * bumpSq;
    var trans = 0, above = 0, cav = 0, ovh = 0, cov = 0, covSq = 0;
    for (var ry = top; ry < HEIGHT; ry++) {
      var row = b[ry], e = (row << 1) | 1 | (1 << (WIDTH + 1));
      trans += PRO_POP[(e ^ (e >> 1)) & 2047];
      var holes = above & ~row;
      above |= row;
      if (holes) {
        for (var hx2 = 0; hx2 < WIDTH; hx2++) {
          if (!((holes >> hx2) & 1)) continue;
          if ((hx2 > 0 && tops[hx2 - 1] > ry) || (hx2 < WIDTH - 1 && tops[hx2 + 1] > ry)) ovh++;
          else cav++;
          var c = ry - tops[hx2];
          if (c > 6) c = 6;
          cov += c; covSq += c * c;
        }
      }
    }
    v += W.row_tr * trans + W.cavity * cav + W.cavity_sq * cav * cav + W.overhang * ovh + W.overhang_sq * ovh * ovh +
      W.covered * cov + W.covered_sq * covSq;
    var hh = maxH + inc;
    v += W.height * hh + W.top_half * Math.max(0, hh - 10) + W.top_quarter * Math.max(0, hh - 15) + W.jeopardy * inc;
    return v;
  }
  /** push n garbage rows (hole under the lowest column) -> new board or null (topped out) */
  function proGarbage(b, n) {
    var tops = proTops(b), hole = 0;
    for (var x = 1; x < WIDTH; x++) if (tops[x] > tops[hole]) hole = x;
    for (var i = 0; i < n; i++) if (b[i]) return null;
    var nb = b.slice(n), g = PRO_FULL ^ (1 << hole);
    for (var k = 0; k < n; k++) nb.push(g);
    return nb;
  }
  /** placement reward (Cold Clear "acc" part) */
  function proReward(rules, pl, mv, pi, b2b, a) {
    var W = PRO_W, v = 0, c = pl.cleared;
    if (pl.pc) v += W.pc;
    else if (mv.ts === 2) v += W.tspin[Math.min(c, 3)];
    else v += W.clear[c];
    if (c && b2b && (mv.ts === 2 || c === 4)) v += W.b2b_clear;
    if (c) v += W.combo * pyRound(COMBO_ATTACK[Math.min(a.combo, COMBO_ATTACK.length - 1)] * rules.combo_pct / 100.0);
    if (pi === 5 && mv.ts !== 2) v += W.wasted_t;
    return v + W.atk * a.atk;
  }
  /** piece options of a search node: [{pi, hold (new hold), cur (next current), qi, held}] */
  function proOpts(cur, hold, qi, queue, canHold) {
    var o = [{ pi: cur, hold: hold, cur: qi < queue.length ? queue[qi] : -1, qi: qi + 1, held: false }];
    if (canHold) {
      if (hold === -1) {
        if (qi < queue.length) o.push({ pi: queue[qi], hold: cur, cur: qi + 1 < queue.length ? queue[qi + 1] : -1, qi: qi + 2, held: true });
      } else if (hold !== cur) {
        o.push({ pi: hold, hold: cur, cur: qi < queue.length ? queue[qi] : -1, qi: qi + 1, held: true });
      }
    }
    return o;
  }
  /** beam search over current + hold + NEXT -> {hold, rot, x, spin} or null */
  function proBeam(b0, cur, hold, queue, canHold, combo, b2b, inc, rules, spin, width, depth) {
    var W = PRO_W, level = [{ b: b0, cur: cur, hold: hold, qi: 0, combo: combo, b2b: b2b, inc: inc, acc: 0, v: 0, root: null }];
    for (var d = 0; d < depth; d++) {
      var kids = [];
      for (var n = 0; n < level.length; n++) {
        var nd = level[n];
        if (nd.cur < 0) { kids.push(nd); continue; }
        var tops = proTops(nd.b), opts = proOpts(nd.cur, nd.hold, nd.qi, queue, d > 0 || canHold);
        for (var oi = 0; oi < opts.length; oi++) {
          var o = opts[oi], moves = proMoves(nd.b, tops, o.pi, spin);
          for (var mi = 0; mi < moves.length; mi++) {
            var mv = moves[mi], pl = proPlace(nd.b, mv, o.pi);
            if (!pl) continue;
            var a = aiAttack(rules, pl.cleared, mv.ts, pl.pc, nd.combo, nd.b2b);
            var acc = nd.acc + proReward(rules, pl, mv, o.pi, nd.b2b, a), nb = pl.b, inc2 = Math.max(0, nd.inc - a.atk);
            if (!pl.cleared && inc2 > 0) {
              var g = Math.min(inc2, rules.max_garbage), gb = proGarbage(nb, g);
              inc2 -= g;
              if (gb) nb = gb; else acc += W.death;
            }
            if (mv.y < 1 && o.pi !== 0) acc += W.death;
            var kid = { b: nb, cur: o.cur, hold: o.hold, qi: o.qi, combo: a.combo, b2b: a.b2b, inc: inc2, acc: acc,
                        v: acc + proEval(nb, inc2) + (a.b2b ? W.b2b : 0),
                        root: nd.root || { hold: o.held, rot: mv.r, x: mv.x, spin: mv.spin } };
            kids.push(kid);
          }
        }
      }
      if (!kids.length) break;
      kids.sort(function (p, q) { return q.v - p.v; });
      var seen = {}, next = [];
      for (var k = 0; k < kids.length && next.length < width; k++) {
        var key = kids[k].b.join(",") + "|" + kids[k].hold + "|" + kids[k].cur;
        if (seen[key]) continue;
        seen[key] = true;
        next.push(kids[k]);
      }
      level = next;
    }
    return level.length && level[0].root ? level[0].root : null;
  }
  /** PC search moves: hard drops + one rotation after the drop for every piece (S/Z/J/L/I/T spins, same kicks as GameCore) */
  function proMovesAll(b, tops, pi) {
    var res = proMoves(b, tops, pi, false);
    if (pi === 3) return res;
    var n = res.length, table = pi === 0 ? I_KICKS : JLSTZ_KICKS, y0 = pi === 0 ? -1 : 0;
    for (var i = 0; i < n; i++) {
      var m = res[i];
      for (var di = 0; di < 2; di++) {
        var dir = di === 0 ? 1 : -1, nr = (m.r + dir + 4) % 4, p2 = PRO_P[pi][nr], kicks = table[m.r + "," + nr];
        var ki = -1, kx = 0, ky = 0;
        for (var k = 0; k < kicks.length; k++) {
          if (!proCollide(b, p2, m.x + kicks[k][0], m.y - kicks[k][1])) { kx = m.x + kicks[k][0]; ky = m.y - kicks[k][1]; ki = k; break; }
        }
        if (ki < 0) continue;
        while (!proCollide(b, p2, kx, ky + 1)) ky++;
        if (proDrop(tops, p2, kx, y0) === ky) continue;          // a plain drop reaches it too
        res.push({ r: m.r, x: m.x, y: ky, px: kx, nr: nr, spin: dir, ts: 0 });
      }
    }
    return res;
  }
  /** empty cells in the bottom `left` rows that have a block above them */
  function proCovered(b, left) {
    var above = 0, n = 0;
    for (var y = 0; y < HEIGHT; y++) {
      if (y >= HEIGHT - left) n += PRO_POP[above & ~b[y] & PRO_FULL];
      above |= b[y];
    }
    return n;
  }
  /** perfect-clear search (hard drops + one-rotation spins) on a low board -> {hold, rot, x, spin} or null */
  function proPC(b, cur, hold, queue, canHold, spin, budget) {
    var filled = 0, maxH = 0, tops0 = proTops(b);
    for (var y = 0; y < HEIGHT; y++) filled += PRO_POP[b[y]];
    for (var x = 0; x < WIDTH; x++) maxH = Math.max(maxH, HEIGHT - tops0[x]);
    if (!filled || maxH > 4) return null;
    var rows = -1;
    for (var hgt = Math.max(2, maxH); hgt <= 4; hgt++) {
      var need = WIDTH * hgt - filled;
      if (need % 4 === 0 && need / 4 <= queue.length + 1 + (hold >= 0 ? 1 : 0)) { rows = hgt; break; }
    }
    if (rows < 0) return null;
    var cnt = { n: 0 };
    function dfs(bb, cur2, hold2, qi, left, canH) {
      if (cur2 < 0 || cnt.n >= budget) return null;
      cnt.n++;
      var tops = proTops(bb), lim = HEIGHT - left, opts = proOpts(cur2, hold2, qi, queue, canH), cov0 = proCovered(bb, left);
      for (var oi = 0; oi < opts.length; oi++) {
        var o = opts[oi], moves = spin ? proMovesAll(bb, tops, o.pi) : proMoves(bb, tops, o.pi, false);
        for (var mi = 0; mi < moves.length; mi++) {
          var mv = moves[mi];
          if (mv.y + PRO_P[o.pi][mv.nr].rows[0][0] < lim) continue;
          var pl = proPlace(bb, mv, o.pi);
          if (!pl) continue;
          var mine = { hold: o.held, rot: mv.r, x: mv.x, spin: mv.spin };
          if (pl.pc) return mine;
          var left2 = left - pl.cleared;
          if (proCovered(pl.b, left2) > cov0) continue;            // never bury a new cell
          if (dfs(pl.b, o.cur, o.hold, o.qi, left2, true)) return mine;
        }
      }
      return null;
    }
    return dfs(b, cur, hold, 0, rows, canHold);
  }
  // ---- opener book (harddrop.com wiki diagrams; T/I kept in hold where the opener says so) ----
  var PRO_BOOK_SRC = [
    { keep: 0, rows: ["LLL.....SS", "LOO....SST", "JOO...ZZTT", "JJJ....ZZT"] },    // PCO (I in hold)
    { keep: -1, rows: ["LLLI....SS", "LOOI...SST", "JOOI..ZZTT", "JJJI...ZZT"] },   // PCO (I vertical)
    { keep: 5, rows: ["L..ZZ.S...", "L...ZZSSOO", "LL.IIIISOO"] },                  // TKI-3 (TSD with the 1st T)
    { keep: 5, rows: ["S.....Z..I", "SS...ZZ..I", "JS...ZLOOI", "JJJ.LLLOOI"] }     // MKO stacking
  ];
  var PRO_BOOK = (function () {
    var letters = "IJLOSTZ", mir = { I: "I", J: "L", L: "J", O: "O", S: "Z", T: "T", Z: "S" }, out = [];
    PRO_BOOK_SRC.forEach(function (src) {
      for (var m = 0; m < 2; m++) {
        var rows = src.rows.map(function (r) {
          return m ? r.split("").reverse().map(function (ch) { return mir[ch] || ch; }).join("") : r;
        });
        var y0 = HEIGHT - rows.length, all = [], pcs = [];
        for (var y = 0; y < HEIGHT; y++) all.push(0);
        for (var li = 0; li < 7; li++) {
          var cells = [];
          rows.forEach(function (r, ry) { for (var x = 0; x < WIDTH; x++) if (r[x] === letters[li]) cells.push([x, y0 + ry]); });
          if (!cells.length) continue;
          var mask = [];
          for (var yy = 0; yy < HEIGHT; yy++) mask.push(0);
          cells.forEach(function (c) { mask[c[1]] |= 1 << c[0]; all[c[1]] |= 1 << c[0]; });
          var found = null;
          for (var r = 0; r < (li === 3 ? 1 : 4) && !found; r++) {
            var p = PRO_P[li][r];
            for (var px = -p.minc; px + p.maxc < WIDTH && !found; px++) {
              for (var py = -1; py < HEIGHT && !found; py++) {
                var ok = true;
                for (var i = 0; i < p.rows.length; i++) {
                  var yy2 = py + p.rows[i][0];
                  if (yy2 < 0 || yy2 >= HEIGHT || mask[yy2] !== proShift(p.rows[i][1], px)) { ok = false; break; }
                }
                var tot = 0;
                for (var j = 0; j < HEIGHT; j++) tot += PRO_POP[mask[j]];
                if (ok && tot === 4) found = { pi: li, r: r, px: px, py: py, mask: mask, cells: cells };
              }
            }
          }
          if (!found) throw new Error("opener book: piece " + letters[li]);
          pcs.push(found);
        }
        out.push({ keep: src.keep, all: all, pcs: pcs });
      }
    });
    return out;
  })();
  /** opener-book move (stateless: works out how far the board is) -> {hold, rot, x, spin} or null */
  function proBook(b, cur, hold, queue, canHold) {
    for (var t = 0; t < PRO_BOOK.length; t++) {
      var bk = PRO_BOOK[t], ok = true, placed = [], left = 0;
      for (var y = 0; y < HEIGHT; y++) if (b[y] & ~bk.all[y]) { ok = false; break; }
      if (!ok) continue;
      for (var i = 0; i < bk.pcs.length && ok; i++) {
        var n = 0;
        for (var c = 0; c < 4; c++) n += (b[bk.pcs[i].cells[c][1]] >> bk.pcs[i].cells[c][0]) & 1;
        if (n !== 0 && n !== 4) ok = false;
        placed.push(n === 4);
        if (n === 0) left++;
      }
      if (!ok || !left) continue;
      var first = proBookRun(bk, b.slice(), placed, cur, hold, 0, queue, canHold);
      if (first) return first;
    }
    return null;
  }
  /** index of an unplaced book piece of type pi that lands exactly now and keeps the sky open for the rest */
  function proBookFit(bk, b, placed, pi) {
    if (pi < 0) return -1;
    var tops = proTops(b);
    for (var i = 0; i < bk.pcs.length; i++) {
      var q = bk.pcs[i];
      if (placed[i] || q.pi !== pi) continue;
      if (proDrop(tops, PRO_P[pi][q.r], q.px, pi === 0 ? -1 : 0) !== q.py) continue;
      var ok = true;
      for (var j = 0; j < bk.pcs.length && ok; j++) {
        if (placed[j] || j === i) continue;
        for (var c = 0; c < 4; c++) {
          var cx = bk.pcs[j].cells[c][0], cy = bk.pcs[j].cells[c][1];
          for (var yy = 0; yy < cy; yy++) if (((b[yy] | q.mask[yy]) >> cx) & 1) { ok = false; break; }
          if (!ok) break;
        }
      }
      if (ok) return i;
    }
    return -1;
  }
  /** greedy dry run with the known pieces; returns the first action or null if it gets stuck */
  function proBookRun(bk, b, placed, cur, hold, qi, queue, canHold) {
    var first = null;
    while (cur >= 0) {
      var i = proBookFit(bk, b, placed, cur), held = false, ncur, nhold = hold, nqi = qi;
      if (i >= 0) {
        ncur = qi < queue.length ? queue[qi] : -1; nqi = qi + 1;
      } else if (canHold && hold === -1 && qi < queue.length && (i = proBookFit(bk, b, placed, queue[qi])) >= 0) {
        held = true; nhold = cur; ncur = qi + 1 < queue.length ? queue[qi + 1] : -1; nqi = qi + 2;
      } else if (canHold && hold >= 0 && hold !== cur && (i = proBookFit(bk, b, placed, hold)) >= 0) {
        held = true; nhold = cur; ncur = qi < queue.length ? queue[qi] : -1; nqi = qi + 1;
      } else {
        return null;
      }
      var q = bk.pcs[i];
      if (!first) first = { hold: held, rot: q.r, x: q.px, spin: 0 };
      for (var y = 0; y < HEIGHT; y++) b[y] |= q.mask[y];
      placed[i] = true;
      if (placed.every(Boolean)) return first;
      cur = ncur; hold = nhold; qi = nqi; canHold = true;
    }
    return first;
  }

  TetrisAI.prototype._planPro = function (core) {
    var cfg = this.cfg, rules = core.rules || DEFAULT_RULES;
    var spin = !!cfg.spin && !(core.limits && core.limits.no_tspin);
    var canHold = !!cfg.hold && !(core.limits && core.limits.no_hold) && !core.hold_used;
    var b = proBits(core.board), queue = core.queue.slice(0, NEXT_COUNT);
    var hold = core.hold_index === null ? -1 : core.hold_index, inc = core.incoming || 0, mv = null;
    if (cfg.book && !inc) mv = proBook(b, core.piece_index, hold, queue, canHold);
    if (!mv && cfg.pc_budget && !inc) mv = proPC(b, core.piece_index, hold, queue, canHold, spin, cfg.pc_budget);
    if (!mv) mv = proBeam(b, core.piece_index, hold, queue, canHold, core.combo, core.b2b, inc, rules, spin, cfg.beam, cfg.depth);
    return mv;
  };

  /** decide the next move: {hold, rot, x, spin} */
  TetrisAI.prototype.plan = function (core) {
    var cfg = this.cfg, self = this;
    if (cfg.style === 2) {
      var pro = this._planPro(core);
      if (cfg.jitter > 0) this.cfg.step_ms = Math.round(this.base_ms + (this.rng.next() * 2 - 1) * cfg.jitter);
      return pro;
    }
    var rules = core.rules || DEFAULT_RULES;
    var spin = !!cfg.spin && !(core.limits && core.limits.no_tspin);
    var incoming = core.incoming || 0;
    var opts = [{ hold: false, pi: core.piece_index, nxt: core.queue[0] }];
    if (cfg.hold && !(core.limits && core.limits.no_hold) && !core.hold_used) {
      if (core.hold_index === null) {
        if (core.queue[0] !== core.piece_index) opts.push({ hold: true, pi: core.queue[0], nxt: core.queue[1] });
      } else if (core.hold_index !== core.piece_index) {
        opts.push({ hold: true, pi: core.hold_index, nxt: core.queue[0] });
      }
    }
    var cands = [];
    opts.forEach(function (o) {
      var moves = aiMoves(core.board, o.pi, spin);
      for (var i = 0; i < moves.length; i++) {
        var mv = moves[i];
        var pl = aiPlace(core.board, mv, o.pi);
        if (!pl) continue;
        var v, a = null;
        if (cfg.style === 0) {
          v = TetrisAI.evalBoard(pl.b, pl.cleared);
        } else {
          a = aiAttack(rules, pl.cleared, mv.ts, pl.pc, core.combo, core.b2b);
          v = aiAtkTerm(pl.cleared, a, cfg.greed, cfg.b2b_w || 0.6) + TetrisAI.evalBoard2(pl.b, Math.max(0, incoming - a.atk), cfg.tslot || 0);
          if (!pl.cleared && cfg.inc_w) v -= Math.min(incoming, rules.max_garbage) * cfg.inc_w;
        }
        if (o.hold) v -= 0.05;
        cands.push({ o: o, mv: mv, pl: pl, a: a, v: v });
      }
    });
    if (!cands.length) return null;
    if (cfg.look) {
      cands.sort(function (p, q) { return q.v - p.v; });
      cands = cands.slice(0, cfg.look_top);
      cands.forEach(function (c) {
        var inc2 = Math.max(0, incoming - (c.a ? c.a.atk : 0));
        var t1 = cfg.style === 0 ? 0 : aiAtkTerm(c.pl.cleared, c.a, cfg.greed, cfg.b2b_w || 0.6);
        var best2 = null;
        var moves2 = aiMoves(c.pl.b, c.o.nxt, spin);
        for (var j = 0; j < moves2.length; j++) {
          var pl2 = aiPlace(c.pl.b, moves2[j], c.o.nxt);
          if (!pl2) continue;
          var v2;
          if (cfg.style === 0) {
            v2 = TetrisAI.evalBoard(pl2.b, pl2.cleared);
          } else {
            var a2 = aiAttack(rules, pl2.cleared, moves2[j].ts, pl2.pc, c.a.combo, c.a.b2b);
            v2 = aiAtkTerm(pl2.cleared, a2, cfg.greed, cfg.b2b_w || 0.6) + TetrisAI.evalBoard2(pl2.b, Math.max(0, inc2 - a2.atk), cfg.tslot || 0);
            if (!pl2.cleared && cfg.inc_w) v2 -= Math.min(inc2, rules.max_garbage) * cfg.inc_w;
          }
          if (best2 === null || v2 > best2) best2 = v2;
        }
        c.v = t1 + (best2 === null ? -1000 : best2) - (c.o.hold ? 0.05 : 0);
      });
    }
    if (cfg.noise > 0) {
      cands.forEach(function (c) { c.v += (self.rng.next() * 2 - 1) * cfg.noise; });
    }
    cands.sort(function (p, q) { return q.v - p.v; });
    var pick = cands[0];
    if (cfg.miss > 0 && cands.length > 1 && this.rng.next() < cfg.miss) {
      pick = cands[1 + Math.floor(this.rng.next() * Math.min(cfg.miss_top, cands.length - 1))];
    }
    if (cfg.jitter > 0) this.cfg.step_ms = Math.round(this.base_ms + (this.rng.next() * 2 - 1) * cfg.jitter);
    return { hold: pick.o.hold, rot: pick.mv.r, x: pick.mv.x, spin: pick.mv.spin };
  };

  /** v5.8 호환: 홀드 없이 현재 블록의 {rot, x} */
  TetrisAI.prototype.choosePlacement = function (core) {
    if (!core || !core.active || core.game_over) {
      return { rot: core ? core.rot : 0, x: core ? core.x : 0 };
    }
    var p = this.plan(core);
    return p ? { rot: p.rot, x: p.x } : { rot: core.rot, x: core.x };
  };

  TetrisAI.prototype.stepCore = function (core) {
    if (!core || !core.active || core.game_over) return null;
    var pick = this.plan(core);
    if (!pick) pick = { hold: false, rot: core.rot, x: core.x, spin: 0 };
    if (pick.hold) {
      core.hold();
      if (!core.active || core.game_over) return null;
    }
    var rotDiff = ((pick.rot - core.rot) % 4 + 4) % 4;
    for (var i = 0; i < rotDiff; i++) core.rotate(1);
    var stepX = pick.x > core.x ? 1 : -1;
    while (core.x !== pick.x) {
      if (!core.move(stepX, 0)) break;
    }
    if (pick.spin) {
      while (core.move(0, 1)) { /* soft drop to the floor */ }
      core.rotate(pick.spin);
    }
    var info = core.hard_drop();
    if (info && info.rows && info.rows.length) return core.resolve();
    return info ? info.outcome : null;
  };


  Object.assign(NT, {
    TETRIS_AI_LEVELS: TETRIS_AI_LEVELS,
    TetrisAI: TetrisAI
  });
})(typeof window !== "undefined" ? window : globalThis);
