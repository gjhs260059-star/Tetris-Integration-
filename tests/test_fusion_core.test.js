"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.resolve(__dirname, "..");

function loadFusionEnv() {
  const ctx = {
    Math, Date, console, Number, String, Array, Object, Boolean, RegExp, JSON,
    Int32Array, Uint8Array, Float64Array,
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["core_v5.8.js", "fusion_core_v5.12.js"]) {
    const code = fs.readFileSync(path.join(REPO, f), "utf8");
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx.NT;
}

test("FusionCore spawns mixed Tetriminos and Puyo pairs in a 10x20 board", () => {
  const NT = loadFusionEnv();
  const fc = new NT.FusionCore({ seed: 101 });
  assert.equal(fc.W, 10);
  assert.equal(fc.H, 20);
  assert.ok(fc.current && (fc.current.kind === "mino" || fc.current.kind === "puyo"));

  const kinds = new Set([fc.current.kind]);
  for (const q of fc.queue) kinds.add(q.kind);
  assert.equal(kinds.has("mino"), true, "queue should include Tetriminos");
  assert.equal(kinds.has("puyo"), true, "queue should include Puyo pairs");
});

test("FusionCore Tetrimino squishes Puyos underneath and pops them above the locked Tetrimino", () => {
  const NT = loadFusionEnv();
  const fc = new NT.FusionCore({ seed: 202 });

  // Place two red Puyos (11) at bottom row y=19, x=4 and x=5
  fc.board[19][4] = 11;
  fc.board[19][5] = 11;

  // Force current piece to be an O-tetrimino (2x2 block) at x=4, y=0
  fc.current = {
    kind: "mino",
    shapeId: 1,
    shape: [[1, 1], [1, 1]],
    x: 4,
    y: 0,
  };

  // Hard drop should pass through Puyos and land on y=18..19
  fc.hardDrop();
  fc.lockCurrent();

  // Bottom 2x2 at x=4..5, y=18..19 should now be Tetrimino blocks (1..7)
  assert.ok(fc.board[19][4] >= 1 && fc.board[19][4] <= 7);
  assert.ok(fc.board[19][5] >= 1 && fc.board[19][5] <= 7);
  assert.ok(fc.board[18][4] >= 1 && fc.board[18][4] <= 7);
  assert.ok(fc.board[18][5] >= 1 && fc.board[18][5] <= 7);

  // Squished Puyos should have popped up on top of the O-piece at y=17, x=4 and x=5
  assert.equal(fc.board[17][4], 11);
  assert.equal(fc.board[17][5], 11);
});

test("FusionCore resolves both 10-cell Tetrimino line clear and 4+ Puyo pop chain", () => {
  const NT = loadFusionEnv();
  const fc = new NT.FusionCore({ seed: 303 });

  // Fill row 19 with Tetrimino blocks (full line!)
  for (let x = 0; x < 10; x++) fc.board[19][x] = 2;

  // Place 3 blue Puyos (13) at row 18 (x=0,1,2) and 1 blue Puyo floating at row 16 (x=2)
  // After gravity, all 4 blue Puyos connect and pop!
  fc.board[18][0] = 13;
  fc.board[18][1] = 13;
  fc.board[18][2] = 13;
  fc.board[16][2] = 13;

  const r1 = fc.resolveStep();
  assert.equal(r1.clearedLines, 1);
  assert.equal(r1.clearedPuyos, 4);
  assert.equal(r1.chain, 1);
  assert.ok(r1.scoreGain > 0);
  assert.equal(fc.lines, 1);
  assert.equal(fc.clearedPuyos, 4);
});

test("FusionCore hold swaps current piece once per lock", () => {
  const NT = loadFusionEnv();
  const fc = new NT.FusionCore({ seed: 404 });
  const first = fc.current.kind;
  assert.equal(fc.hold(), true);
  assert.ok(fc.held && fc.held.kind === first);
  // Cannot hold twice before locking
  assert.equal(fc.hold(), false);
});

test("fusion_core_v5.12.js has zero DOM or network references", () => {
  const raw = fs.readFileSync(path.join(REPO, "fusion_core_v5.12.js"), "utf8");
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");
  for (const tok of ["document.", "window.", "localStorage", "WebSocket", "MQTT"]) {
    assert.equal(stripped.includes(tok), false, `Found forbidden token: ${tok}`);
  }
});
