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

test("Phase 4: ui_layout_v5.11.js exists with zero DOM/Storage/WebSocket references", () => {
  const p = path.join(ROOT, "ui_layout_v5.11.js");
  assert.ok(fs.existsSync(p), "ui_layout_v5.11.js must exist");
  const code = fs.readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.equal(/\b(document\.|localStorage|sessionStorage|WebSocket)\b/.test(code), false);
});

test("Phase 4: NT.BG geometry & sanitizer work standalone without DOM", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.ok(NT.BG, "NT.BG must be exported");

  const opts = NT.BG.sanitizeBgOpts({ fit: "contain", scope: "screen", zoom: 9, dim: 120, pos_x: -1 });
  assert.equal(opts.fit, "contain");
  assert.equal(opts.scope, "screen");
  assert.equal(opts.zoom, 3);
  assert.equal(opts.dim, 80);
  assert.equal(opts.pos_x, 0);

  const r = NT.BG.computeBgRect(1000, 500, 400, 400, { fit: "cover", zoom: 1, pos_x: 0.5, pos_y: 0.5 });
  assert.equal(r.dh, 400);
  assert.equal(r.dw, 800);
  assert.equal(r.dx, -200);
  assert.equal(r.dy, 0);
});

test("Phase 4: NT.Layout computes tablet landscape/portrait & key mappings purely", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.ok(NT.Layout, "NT.Layout must be exported");

  const land = NT.Layout.computeBoardLayout({ tw: 1024, thh: 660, W: 10, H: 20, specVisible: false });
  assert.equal(land.wide, true);
  assert.equal(land.cols, 2);
  assert.ok(land.bw + land.sideW <= 1024);

  const port = NT.Layout.computeBoardLayout({ tw: 390, thh: 720, W: 10, H: 20, specVisible: false });
  assert.equal(port.wide, false);
  assert.ok(port.cell >= 8);

  assert.equal(NT.Layout.keysym({ code: "KeyA", key: "a" }), "a");
  assert.equal(NT.Layout.keysym({ code: "Space", key: " " }), "space");
  assert.equal(NT.Layout.keysym({ code: "ShiftLeft", key: "Shift" }), "shift_l");
  assert.equal(NT.Layout.keysym({ code: "", key: "ArrowDown" }), "down");
  assert.equal(NT.Layout.actionOf("shift_l", NT.DEFAULT_KEYS, NT.ACT), NT.ACT.HOLD);
  assert.equal(NT.Layout.actionOf("a", NT.DEFAULT_KEYS, NT.ACT), NT.ACT.LEFT);
});

test("Phase 4: ui_renderer_v5.11.js, HTML load order, and sw.js precache are synced", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "ui_renderer_v5.11.js")), "ui_renderer_v5.11.js must exist");
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  const iLayout = html.search(/<script src="ui_layout_v5\.11\.js(\?[^"]*)?"><\/script>/);
  const iRend = html.search(/<script src="ui_renderer_v5\.11\.js(\?[^"]*)?"><\/script>/);
  const iUi = html.search(/<script src="ui_v5\.8\.js(\?[^"]*)?"><\/script>/);

  assert.ok(iLayout > -1, "ui_layout_v5.11.js script tag missing");
  assert.ok(iRend > iLayout, "ui_renderer_v5.11.js must load after ui_layout_v5.11.js");
  assert.ok(iUi > iRend, "ui_v5.8.js must load after ui_renderer_v5.11.js");

  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  assert.ok(sw.includes('"./ui_layout_v5.11.js"'), "sw.js must precache ./ui_layout_v5.11.js");
  assert.ok(sw.includes('"./ui_renderer_v5.11.js"'), "sw.js must precache ./ui_renderer_v5.11.js");
});
