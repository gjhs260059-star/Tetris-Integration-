const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function loadPure(files) {
  const ctx = { console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  }
  return ctx;
}

test("Phase 2: multi_rules_v5.11.js exists and has zero DOM/browser references", () => {
  const p = path.join(ROOT, "multi_rules_v5.11.js");
  assert.ok(fs.existsSync(p), "multi_rules_v5.11.js must exist");
  const code = fs.readFileSync(p, "utf8");
  assert.equal(/\b(document\.|localStorage|sessionStorage|WebSocket)\b/.test(code), false);
});

test("Phase 2: cycleHandicapLimit cycles atk_mult and start_garbage cleanly", () => {
  const { NT } = loadPure(["core_v5.8.js", "multi_rules_v5.11.js"]);
  const R = NT.MultiRules;
  assert.ok(R, "NT.MultiRules must be exported");

  let lim = {};
  lim = R.cycleHandicapLimit(lim, "atk_mult");
  assert.equal(lim.atk_mult, 1.25);
  lim = R.cycleHandicapLimit(lim, "atk_mult");
  assert.equal(lim.atk_mult, 1.5);
  lim = R.cycleHandicapLimit(lim, "atk_mult");
  assert.equal(lim.atk_mult, 0.5);
  lim = R.cycleHandicapLimit(lim, "atk_mult");
  assert.equal(lim.atk_mult, 0.75);
  lim = R.cycleHandicapLimit(lim, "atk_mult");
  assert.equal(lim, null, "Returning to 1.0 with no other limits should clear object to null");

  lim = R.cycleHandicapLimit({}, "start_garbage");
  assert.equal(lim.start_garbage, 2);
  lim = R.cycleHandicapLimit(lim, "start_garbage");
  assert.equal(lim.start_garbage, 4);
  lim = R.cycleHandicapLimit(lim, "start_garbage");
  assert.equal(lim.start_garbage, 6);
  lim = R.cycleHandicapLimit(lim, "start_garbage");
  assert.equal(lim, null);
});

test("Phase 2: applySeriesOutcome handles FT1 and FT3 progression", () => {
  const { NT } = loadPure(["core_v5.8.js", "multi_rules_v5.11.js"]);
  const R = NT.MultiRules;

  // FT1
  const ft1 = R.applySeriesOutcome({}, {}, "Alice", 1);
  assert.equal(ft1.sessionWins.Alice, 1);
  assert.equal(ft1.shouldScheduleNext, false);
  assert.match(ft1.seriesMsg, /누적 1승/);

  // FT3
  let sc = {}, sw = {};
  const g1 = R.applySeriesOutcome(sc, sw, "Alice", 3);
  assert.equal(g1.seriesScores.Alice, 1);
  assert.equal(g1.shouldScheduleNext, true);
  assert.match(g1.seriesMsg, /세트 1\/3/);

  const g2 = R.applySeriesOutcome(g1.seriesScores, g1.sessionWins, "Alice", 3);
  assert.equal(g2.seriesScores.Alice, 2);
  assert.equal(g2.shouldScheduleNext, true);

  const g3 = R.applySeriesOutcome(g2.seriesScores, g2.sessionWins, "Alice", 3);
  assert.deepEqual(Object.keys(g3.seriesScores), []);
  assert.equal(g3.sessionWins.Alice, 1);
  assert.equal(g3.shouldScheduleNext, false);
  assert.match(g3.seriesMsg, /FT3 최종 우승/);
});

test("Phase 2: resolveTarget, nextTargetMode, and spectate selection/telemetry rules", () => {
  const { NT } = loadPure(["core_v5.8.js", "multi_rules_v5.11.js"]);
  const R = NT.MultiRules;

  const ids = ["Me", "P1", "P2", "P3"];
  const dead = new Set(["P2"]);

  assert.deepEqual(Array.from(R.aliveOthers(ids, dead, "Me")), ["P1", "P3"]);
  assert.equal(R.resolveTarget(ids, dead, "Me", "COUNTER", "P3"), "P3");
  assert.equal(R.resolveTarget(ids, dead, "Me", "COUNTER", "P2"), "RANDOM");
  assert.equal(R.nextTargetMode(ids, dead, "Me", "RANDOM"), "COUNTER");
  assert.equal(R.nextTargetMode(ids, dead, "Me", "COUNTER"), "P1");
  assert.equal(R.nextTargetMode(ids, dead, "Me", "P3"), "RANDOM");

  // Spectate order & AUTO-CAM
  const order = R.gridOrder(ids, dead, "Me");
  assert.deepEqual(Array.from(order), ["P1", "P3", "P2"]);
  assert.equal(R.effectiveSpecView("auto", 2), "vs");
  assert.equal(R.effectiveSpecView("auto", 3), "grid");
  assert.equal(R.effectiveSpecView("focus", 5), "focus");
  assert.equal(R.pickBestSpecTarget(order, dead, { P1: { ln: 4 }, P3: { ln: 12 }, P2: { ln: 99 } }), "P3");

  // Danger, ghost Y, PPS/APM warmup
  assert.equal(R.boardInDanger({ inc: 6, b: "0".repeat(200), k: "t" }), true);
  assert.equal(R.boardInDanger({ inc: 0, b: "0".repeat(200), k: "t" }), false);
  assert.deepEqual({ ...R.formatRateJS({ el: 2.5, pc: 10, atk: 5 }) }, { pps: "--", apm: "--" });
  assert.deepEqual({ ...R.formatRateJS({ el: 10, pc: 20, atk: 15 }) }, { pps: "2.00", apm: "90.0" });

  // Ghost Y on empty 10x20 board for O-piece (index 1, 2x2) at y=0 -> should land at y=18
  const gy = R.calcGhostY({ k: "t", pi: 1, r: 0, x: 4, y: 0, b: "0".repeat(200) }, NT.WIDTH, NT.HEIGHT, NT.SHAPES);
  assert.equal(gy, 18);
});

test("Phase 2: spectate_stage_v5.11.js, HTML load order, and sw.js precache are synced", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "spectate_stage_v5.11.js")), "spectate_stage_v5.11.js must exist");
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  const iRules = html.search(/<script src="multi_rules_v5\.11\.js(\?[^"]*)?"><\/script>/);
  const iSpec = html.search(/<script src="spectate_stage_v5\.11\.js(\?[^"]*)?"><\/script>/);
  const iMulti = html.search(/<script src="multi_v5\.8\.js(\?[^"]*)?"><\/script>/);

  assert.ok(iRules > -1, "multi_rules_v5.11.js script tag missing");
  assert.ok(iSpec > iRules, "spectate_stage_v5.11.js must load after multi_rules_v5.11.js");
  assert.ok(iMulti > iSpec, "multi_v5.8.js must load after spectate_stage_v5.11.js");

  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  assert.ok(sw.includes('"./multi_rules_v5.11.js"'), "sw.js must precache ./multi_rules_v5.11.js");
  assert.ok(sw.includes('"./spectate_stage_v5.11.js"'), "sw.js must precache ./spectate_stage_v5.11.js");
});
