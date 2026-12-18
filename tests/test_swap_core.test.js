"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.resolve(__dirname, "..");

function loadSwapEnv() {
  const ctx = {
    Math, Date, console, Number, String, Array, Object, Boolean, RegExp, JSON,
    Int32Array, Uint8Array, Float64Array,
    setTimeout, clearTimeout,
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["core_v5.8.js", "puyo_core_v5.9.js", "swap_core_v5.12.js"]) {
    const code = fs.readFileSync(path.join(REPO, f), "utf8");
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx.NT;
}

test("SwapCore initializes both Tetris and Puyo boards and swaps on interval with 3-2-1 countdown", () => {
  const NT = loadSwapEnv();
  const sw = new NT.SwapCore({ seed: 12345, swapIntervalMs: 10000 });
  assert.equal(sw.active, "tetris");
  assert.ok(sw.tetris && sw.puyo);
  assert.equal(sw.swapCount, 0);

  // Advance to 2.5s remaining -> countdown should be 3
  let r = sw.tick(7500);
  assert.equal(r.swapped, false);
  assert.equal(r.countdown, 3);

  // Advance 1s -> 1.5s remaining -> countdown 2
  r = sw.tick(1000);
  assert.equal(r.countdown, 2);

  // Advance 1s -> 0.5s remaining -> countdown 1
  r = sw.tick(1000);
  assert.equal(r.countdown, 1);

  // Advance 600ms -> swap triggers to puyo
  r = sw.tick(600);
  assert.equal(r.swapped, true);
  assert.equal(sw.active, "puyo");
  assert.equal(sw.swapCount, 1);

  // Next full interval swaps back to tetris
  r = sw.tick(10000);
  assert.equal(r.swapped, true);
  assert.equal(sw.active, "tetris");
  assert.equal(sw.swapCount, 2);
});

test("SwapCore awards Swap Combo bonus when clearing across a board swap within window", () => {
  const NT = loadSwapEnv();
  const sw = new NT.SwapCore({ seed: 42, swapIntervalMs: 10000 });

  // Clear on tetris at t=8500 (1.5s before swap)
  sw.tick(8500);
  const c1 = sw.recordClear("tetris", 2);
  assert.equal(c1.swapCombo, 0);
  assert.equal(c1.bonus, 0);

  // Swap happens at t=10000
  sw.tick(1500);
  assert.equal(sw.active, "puyo");

  // Clear on puyo at t=11500 (1.5s after swap) -> Swap Combo 1!
  sw.tick(1500);
  const c2 = sw.recordClear("puyo", 4);
  assert.equal(c2.swapCombo, 1);
  assert.equal(c2.bonus, 500);
  assert.equal(sw.maxSwapCombo, 1);
  assert.equal(sw.totalScore(), sw.tetris.score + sw.puyo.score + 500);
});

test("SwapCore ends game if either Tetris or Puyo board tops out", () => {
  const NT = loadSwapEnv();
  const sw = new NT.SwapCore({ seed: 7 });
  assert.equal(sw.gameOver, false);

  sw.puyo.game_over = true;
  const r = sw.tick(100);
  assert.equal(r.gameOver, true);
  assert.equal(sw.gameOver, true);
  assert.equal(sw.loserKind, "puyo");
});

test("swap_core_v5.12.js has zero DOM or network references", () => {
  const raw = fs.readFileSync(path.join(REPO, "swap_core_v5.12.js"), "utf8");
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");
  for (const tok of ["document.", "window.", "localStorage", "WebSocket", "MQTT"]) {
    assert.equal(stripped.includes(tok), false, `Found forbidden token: ${tok}`);
  }
});
