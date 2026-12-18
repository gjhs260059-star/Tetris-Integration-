"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.resolve(__dirname, "..");

function loadMixNetEnv() {
  const ctx = {
    Math, Date, console, Number, String, Array, Object, Boolean, RegExp, JSON,
    Int32Array, Uint8Array, Float64Array, setTimeout, clearTimeout,
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["core_v5.8.js", "puyo_core_v5.9.js", "mqtt_client_v5.11.js", "swap_core_v5.12.js", "fusion_core_v5.12.js"]) {
    const code = fs.readFileSync(path.join(REPO, f), "utf8");
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx.NT;
}

test("mqtt_client VALID_KINDS accepts t, p, s (Swap), and f (Fusion)", () => {
  const NT = loadMixNetEnv();
  const vk = NT.NET_UTIL.VALID_KINDS;
  assert.equal(Boolean(vk.t), true);
  assert.equal(Boolean(vk.p), true);
  assert.equal(Boolean(vk.s), true);
  assert.equal(Boolean(vk.f), true);
});

test("SwapCore supports multiplayer garbage, attack calculation, and cleanBoard-compatible snapshots", () => {
  const NT = loadMixNetEnv();
  const sw = new NT.SwapCore({ seed: 77 });

  // Active is tetris -> garbage goes to tetris incoming
  sw.receiveGarbage(3);
  assert.equal(sw.tetris.incoming, 3);

  // Swap to puyo -> garbage goes to puyo incoming (1 line = 6 ojama)
  sw.performSwap();
  assert.equal(sw.active, "puyo");
  sw.receiveGarbage(2);
  assert.equal(sw.puyo.incoming, 12);

  // Attack calculation
  assert.ok(sw.calcAttack("tetris", 4, 1) >= 4);
  assert.ok(sw.calcAttack("puyo", 8, 1) >= 2);

  // Snapshot passes cleanBoard
  const snapP = sw.boardSnapshot();
  const cleanP = NT.NET_UTIL.cleanBoard(snapP);
  assert.equal(cleanP.k, "p");

  sw.performSwap();
  const snapT = sw.boardSnapshot();
  const cleanT = NT.NET_UTIL.cleanBoard(snapT);
  assert.equal(cleanT.k, "t");
  assert.equal(cleanT.b.length, 200);
});

test("FusionCore supports multiplayer garbage, attack calculation, and cleanBoard-compatible snapshots", () => {
  const NT = loadMixNetEnv();
  const fc = new NT.FusionCore({ seed: 88 });

  fc.receiveGarbage(2);
  assert.equal(fc.incoming, 2);
  const pushed = fc.applyIncomingGarbage();
  assert.equal(pushed, 2);
  assert.equal(fc.incoming, 0);
  // Bottom row should have 9 filled cells + 1 hole
  const filledBottom = fc.board[19].filter((v) => v !== 0).length;
  assert.equal(filledBottom, 9);

  // Attack calculation
  assert.ok(fc.calcAttack({ clearedLines: 1, clearedPuyos: 4, chain: 2 }) >= 3);

  // Snapshot passes cleanBoard
  const snap = fc.boardSnapshot();
  const clean = NT.NET_UTIL.cleanBoard(snap);
  assert.equal(clean.k, "t");
  assert.equal(clean.b.length, 200);
});

test("SwapUI, FusionUI, and multi_v5.8.js wire Swap (s) and Fusion (f) versus hooks", () => {
  const swapUi = fs.readFileSync(path.join(REPO, "swap_ui_v5.12.js"), "utf8");
  const fusionUi = fs.readFileSync(path.join(REPO, "fusion_ui_v5.12.js"), "utf8");
  const multi = fs.readFileSync(path.join(REPO, "multi_v5.8.js"), "utf8");

  for (const [name, src] of [["SwapUI", swapUi], ["FusionUI", fusionUi]]) {
    for (const fn of ["startVersus", "isVersus", "receiveAttack", "setStatus", "stopForResult", "boardSnapshot", "lastStats"]) {
      assert.ok(src.includes(fn), `${name} must expose ${fn}`);
    }
  }
  assert.ok(multi.includes("NT.SwapUI") && multi.includes("NT.FusionUI"), "multi_v5.8.js must integrate SwapUI and FusionUI");
  assert.ok(multi.includes("🔄스왑") && multi.includes("🧬퓨전"), "multi_v5.8.js lobby must label Swap and Fusion kinds");
});
