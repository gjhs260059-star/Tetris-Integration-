"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function makeCtx2D() {
  return {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    rect() {}, fillRect() {}, strokeRect() {}, clearRect() {}, arc() {}, ellipse() {},
    fill() {}, stroke() {}, quadraticCurveTo() {}, clip() {}, translate() {}, scale() {},
    rotate() {}, setTransform() {}, fillText() {}, strokeText() {}, setLineDash() {},
    measureText(t) { return { width: (t ? t.length : 0) * 8 }; },
    drawImage() {},
    createLinearGradient() { return { addColorStop() {} }; },
    canvas: { width: 300, height: 600 },
    fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textAlign: "", textBaseline: "",
  };
}

function loadScripts(files, extraGlobals) {
  const ctx = vm.createContext(Object.assign({
    console, Math, Date, JSON, Array, Object, String, Number, Boolean,
    Uint8Array, Int32Array, Float32Array, Map, Set, RegExp, Error,
    getComputedStyle() { return { fontFamily: "sans-serif" }; },
  }, extraGlobals || {}));
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  }
  return ctx;
}

test("v6.1.2: ui_renderer_v5.11.js drawBoard/drawPreviews/drawGameOver/spectating run with zero ReferenceError", () => {
  const ctx = loadScripts(["core_v5.8.js", "runner_v5.11.js", "themes_v5.4.js", "ui_renderer_v5.11.js"]);
  const NT = ctx.NT;
  const th = NT.buildTheme ? NT.buildTheme("neon") : {
    C_BG: "#000", C_GRID: "#222", C_GRID_IMG: "#333", C_CYAN: "#0ff", C_PINK: "#f0f",
    C_TEXT: "#fff", COLORS: ["#0ff", "#00f", "#f80", "#ff0", "#0f0", "#a0f", "#f00"],
  };
  let runner = new NT.GameRunner({ seed: 42, mode: "classic", levelMode: true });
  let lastSummary = { time_ms: 12345 };
  let lastRank = 0;
  let dirty = false;

  const g = makeCtx2D();
  const cv = { width: 300, height: 600, getContext: () => g, style: {} };
  const R = NT.createUIRenderer({
    T: { drawCell() {} },
    el: { boardCv: cv, nextCv: cv, holdCv: cv, fxCv: cv, specCv: cv },
    doc: { body: {} },
    ctx: g, nctx: g, hctx: g, fctx: g, sctx: g,
    num: (n) => String(n),
    ended: () => !!(runner && runner.core && runner.core.game_over),
    cellColor: () => "#0ff",
    scores: { scores: [{ score: 1000 }] },
    sprint: { best_ms: () => 50000 },
    stats: { totals: () => ({ best_time_ms: 40000, best_score: 5000 }) },
    fx: { active: () => false, tick() {}, draw() {} },
    settings: { bg_opts: {} },
    spec: { visible: false, data: null, name: "OPP" },
    layout() {},
    getCell: () => 24,
    getMcell: () => 16,
    getScell: () => 12,
    getDpr: () => 1,
    getTh: () => th,
    getRunner: () => runner,
    getLastSummary: () => lastSummary,
    getLastRank: () => lastRank,
    getBgCanvas: () => null,
    getFxShown: () => false,
    setFxShown() {},
    getFxLastT: () => 0,
    setFxLastT() {},
    getFxRaf: () => 0,
    setFxRaf() {},
    getLastKey: () => "",
    setLastKey() {},
    getScreen: () => "game",
    setDirty: (v) => { dirty = v; },
  });

  // Active board + previews + spectating
  assert.equal(R.spectating(), false);
  R.drawBoard();
  R.drawPreviews();
  runner.spectating = true;
  assert.equal(R.spectating(), true);
  R.drawBoard();
  R.drawSpectateMain(g);
  R.drawSpec();
  assert.equal(dirty, true);
  runner.spectating = false;

  // drawGameOver across all modes (no ReferenceError on runner/lastSummary/lastRank)
  for (const mode of ["classic", "sprint", "cheese", "ultra", "multi"]) {
    runner = new NT.GameRunner({ seed: 42, mode, levelMode: true });
    runner.core.game_over = true;
    R.drawGameOver(g);
    R.drawBoard();
  }
});

test("v6.1.2: ui_v5.8.js wires spectating(), getLastSummary, and getLastRank", () => {
  const src = fs.readFileSync(path.join(ROOT, "ui_v5.8.js"), "utf8");
  assert.match(src, /function spectating\(\)\s*\{\s*return R\.spectating\(\);/);
  assert.match(src, /getLastSummary:\s*function\s*\(\)\s*\{\s*return lastSummary;\s*\}/);
  assert.match(src, /getLastRank:\s*function\s*\(\)\s*\{\s*return lastRank;\s*\}/);
});

test("v6.1.2: swap_ui_v5.12.js avoids double-lock on hard_drop and uses res.cleared / t.piece_index", () => {
  const src = fs.readFileSync(path.join(ROOT, "swap_ui_v5.12.js"), "utf8");
  // doHardDrop passes return value to lockTetrisPiece
  assert.match(src, /var hdInfo = swap\.tetris\.hard_drop\(\);\s*lockTetrisPiece\(hdInfo\);/);
  assert.match(src, /function lockTetrisPiece\(existingInfo\)/);
  assert.match(src, /var info = \(existingInfo !== undefined\) \? existingInfo : t\.lock\(\);/);
  // uses res.cleared instead of res.lines
  assert.match(src, /res\.cleared/);
  assert.doesNotMatch(src, /res\.lines/);
  // uses t.piece_index instead of t.kind
  assert.match(src, /t\.piece_index/);
  assert.doesNotMatch(src, /t\.kind/);

  // Behavioral check: 5 hard drops in SwapCore using single lock do NOT top out
  const ctx = loadScripts(["core_v5.8.js", "puyo_core_v5.9.js", "swap_core_v5.12.js"]);
  const swap = new ctx.NT.SwapCore({ seed: 12345 });
  for (let i = 0; i < 5; i++) {
    const hdInfo = swap.tetris.hard_drop();
    assert.ok(hdInfo !== null, `drop ${i + 1} should return info`);
    assert.equal(swap.checkGameOver(), false, `drop ${i + 1} must not cause instant game over`);
    assert.equal(swap.tetris.active, true, `next piece should be active after drop ${i + 1}`);
  }
});

test("v6.1.2: version constants are synchronized across core, puyo, mqtt, sw, html, manifest", () => {
  const core = fs.readFileSync(path.join(ROOT, "core_v5.8.js"), "utf8");
  const puyo = fs.readFileSync(path.join(ROOT, "puyo_core_v5.9.js"), "utf8");
  const mqtt = fs.readFileSync(path.join(ROOT, "mqtt_client_v5.11.js"), "utf8");
  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  const idx = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const uiPages = fs.readFileSync(path.join(ROOT, "ui_pages_v5.8.js"), "utf8");

  assert.match(core, /NT\.VERSION = "6\.1\.2";/);
  assert.match(puyo, /VERSION: "6\.1\.2"/);
  assert.match(mqtt, /var VERSION = "6\.1\.2";/);
  assert.match(sw, /const CACHE_NAME = "neontetris-mobile-v6\.1\.2";/);
  assert.match(html, /<title>NEON TETRIS v6\.1\.2<\/title>/);
  assert.match(html, /id="menuSub">v6\.1\.2</);
  assert.match(html, /id="ver">v6\.1\.2</);
  assert.match(html, /style_v5\.8\.css\?v=6\.1\.2/);
  assert.match(idx, /NEON TETRIS v6\.1\.2/);
  assert.match(manifest.description, /v6\.1\.2/);
  assert.match(uiPages, /version: "6\.1\.2"/);
});
