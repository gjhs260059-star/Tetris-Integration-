"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.resolve(__dirname, "..");

function loadLayout() {
  const ctx = { Math, Date, console, Number, String, Array, Object, Boolean, JSON };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(REPO, "ui_layout_v5.11.js"), "utf8");
  vm.runInContext(code, ctx, { filename: "ui_layout_v5.11.js" });
  return ctx.NT;
}

test("NT.MixRecords tracks and updates Swap and Fusion best records cleanly", () => {
  const NT = loadLayout();
  assert.ok(NT.MixRecords, "NT.MixRecords should exist");

  let rec = NT.MixRecords.parse(null);
  assert.equal(rec.swap.score, 0);
  assert.equal(rec.fusion.score, 0);

  const r1 = NT.MixRecords.update(rec, "swap", { score: 4200, maxSwapCombo: 3, swapCount: 5 });
  assert.equal(r1.isNewRecord, true);
  assert.equal(r1.records.swap.score, 4200);
  assert.equal(r1.records.swap.maxSwapCombo, 3);
  assert.equal(r1.records.swap.swaps, 5);

  // Lower score does not overwrite best score
  const r2 = NT.MixRecords.update(r1.records, "swap", { score: 1500, maxSwapCombo: 4, swapCount: 2 });
  assert.equal(r2.isNewRecord, false);
  assert.equal(r2.records.swap.score, 4200);
  assert.equal(r2.records.swap.maxSwapCombo, 4);

  // Fusion update
  const f1 = NT.MixRecords.update(r2.records, "fusion", { score: 8900, maxChain: 5, lines: 12 });
  assert.equal(f1.isNewRecord, true);
  assert.equal(f1.records.fusion.score, 8900);
  assert.equal(f1.records.fusion.maxChain, 5);
  assert.equal(f1.records.fusion.lines, 12);
});

test("ui_pages_v5.8.js includes Swap/Fusion guide tab and v6.0.0 Web/PWA patch notes", () => {
  const src = fs.readFileSync(path.join(REPO, "ui_pages_v5.8.js"), "utf8");
  assert.ok(src.includes("스왑·퓨전"), "Guide should include Swap/Fusion tab");
  assert.ok(src.includes("스왑 콤보"), "Guide should explain Swap Combo");
  assert.ok(src.includes("액티브 체인"), "Guide should explain Fusion Active Chain");
  assert.ok(src.includes("WEB_PATCH_NOTES"), "ui_pages should define WEB_PATCH_NOTES");
  assert.ok(src.includes('"6.0.0"'), "WEB_PATCH_NOTES should include v6.0.0 entry");
});

test("swap_ui_v5.12.js and fusion_ui_v5.12.js persist and display BEST score", () => {
  const swapUi = fs.readFileSync(path.join(REPO, "swap_ui_v5.12.js"), "utf8");
  const fusionUi = fs.readFileSync(path.join(REPO, "fusion_ui_v5.12.js"), "utf8");
  assert.ok(swapUi.includes("nt54_mix_best") && swapUi.includes("swapBest"), "SwapUI should persist & render BEST");
  assert.ok(fusionUi.includes("nt54_mix_best") && fusionUi.includes("fusionBest"), "FusionUI should persist & render BEST");
});
