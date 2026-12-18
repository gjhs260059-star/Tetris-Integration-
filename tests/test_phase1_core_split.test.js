const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function createPureContext(files) {
  const ctx = { console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) {
    const full = path.join(ROOT, f);
    vm.runInContext(fs.readFileSync(full, "utf8"), ctx, { filename: f });
  }
  return ctx;
}

test("Phase 1: core_v5.8.js contains pure Domain only (no TetrisAI or GameRunner mixed in)", () => {
  const ctx = createPureContext(["core_v5.8.js"]);
  const NT = ctx.NT;

  assert.equal(typeof NT.GameCore, "function");
  assert.equal(typeof NT.sanitizeRules, "function");
  assert.equal(typeof NT.convertAttack, "function");
  assert.equal(NT.TetrisAI, undefined, "TetrisAI must be extracted to ai_tetris_v5.11.js");
  assert.equal(NT.GameRunner, undefined, "GameRunner must be extracted to runner_v5.11.js");
  assert.equal(NT.GameClock, undefined, "GameClock must be extracted to runner_v5.11.js");
});

test("Phase 1: ai_tetris_v5.11.js loads cleanly on top of core_v5.8.js with zero DOM", () => {
  const aiPath = path.join(ROOT, "ai_tetris_v5.11.js");
  assert.ok(fs.existsSync(aiPath), "ai_tetris_v5.11.js must exist");

  const ctx = createPureContext(["core_v5.8.js", "ai_tetris_v5.11.js"]);
  const NT = ctx.NT;

  assert.equal(typeof NT.TetrisAI, "function");
  assert.ok(NT.TETRIS_AI_LEVELS && NT.TETRIS_AI_LEVELS["챔피언"]);

  const core = new NT.GameCore(42, false);
  const before = core.stats.pieces.reduce((a, b) => a + b, 0);
  const ai = new NT.TetrisAI("중급", 42);
  ai.stepCore(core);
  const after = core.stats.pieces.reduce((a, b) => a + b, 0);
  assert.ok(after >= before + 1, "TetrisAI.stepCore(core) must place at least one piece");
});

test("Phase 1: runner_v5.11.js loads cleanly on top of core_v5.8.js with zero DOM", () => {
  const runnerPath = path.join(ROOT, "runner_v5.11.js");
  assert.ok(fs.existsSync(runnerPath), "runner_v5.11.js must exist");

  const ctx = createPureContext(["core_v5.8.js", "runner_v5.11.js"]);
  const NT = ctx.NT;

  assert.equal(typeof NT.GameClock, "function");
  assert.equal(typeof NT.GameRunner, "function");
  assert.equal(typeof NT.outcomeSound, "function");
  assert.equal(typeof NT.fmtTime, "function");

  const r = new NT.GameRunner({ mode: "classic", seed: 7, now: 0 });
  r.start_game(0);
  r.update(2600);
  const before = r.core.stats.pieces.reduce((a, b) => a + b, 0);
  r.press("k:space", NT.ACT.HARD, 3100);
  const after = r.core.stats.pieces.reduce((a, b) => a + b, 0);
  assert.ok(after >= before + 1, "GameRunner hard drop must lock piece");
  assert.equal(NT.fmtTime(65430), "1:05.43");
});

test("Phase 1: HTML script order and sw.js PRECACHE_URLS include split modules", () => {
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  const iCore = html.search(/<script src="core_v5\.8\.js(\?[^"]*)?"><\/script>/);
  const iAi = html.search(/<script src="ai_tetris_v5\.11\.js(\?[^"]*)?"><\/script>/);
  const iRun = html.search(/<script src="runner_v5\.11\.js(\?[^"]*)?"><\/script>/);

  assert.ok(iCore > -1, "core_v5.8.js script tag missing");
  assert.ok(iAi > iCore, "ai_tetris_v5.11.js must load after core_v5.8.js");
  assert.ok(iRun > iAi, "runner_v5.11.js must load after ai_tetris_v5.11.js");

  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  assert.ok(sw.includes('"./ai_tetris_v5.11.js"'), "sw.js must precache ./ai_tetris_v5.11.js");
  assert.ok(sw.includes('"./runner_v5.11.js"'), "sw.js must precache ./runner_v5.11.js");
});

test("Phase 1: Domain/AI/Runner modules contain zero DOM/Storage/WebSocket references", () => {
  for (const f of ["core_v5.8.js", "ai_tetris_v5.11.js", "runner_v5.11.js"]) {
    const code = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.equal(/\b(document\.|localStorage|sessionStorage|WebSocket)\b/.test(code), false, `${f} must not reference browser APIs`);
  }
});
