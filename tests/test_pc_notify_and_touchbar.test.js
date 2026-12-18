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

test("PC polish: NT.Layout.sanitizeTouchControls normalizes auto/on/off safely", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.equal(typeof NT.Layout.sanitizeTouchControls, "function");
  assert.equal(NT.Layout.sanitizeTouchControls("on"), "on");
  assert.equal(NT.Layout.sanitizeTouchControls("off"), "off");
  assert.equal(NT.Layout.sanitizeTouchControls("auto"), "auto");
  assert.equal(NT.Layout.sanitizeTouchControls("invalid"), "auto");
  assert.equal(NT.Layout.sanitizeTouchControls(undefined), "auto");
});

test("PC polish: NT.TitleFlash flashes document.title on hidden match start and restores cleanly", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.ok(NT.TitleFlash, "NT.TitleFlash must be exported");

  let tickFn = null;
  let cleared = 0;
  const fakeDoc = { title: "NEON TETRIS", hidden: true };
  const fakeTimers = {
    setInterval(fn) { tickFn = fn; return 77; },
    clearInterval(id) { if (id === 77) { cleared++; tickFn = null; } },
  };

  const flasher = NT.TitleFlash.create(fakeDoc, fakeTimers);
  flasher.start("⚔ 매치 시작!");
  assert.equal(fakeDoc.title, "⚔ 매치 시작!");
  assert.equal(typeof tickFn, "function");

  tickFn();
  assert.equal(fakeDoc.title, "NEON TETRIS");
  tickFn();
  assert.equal(fakeDoc.title, "⚔ 매치 시작!");

  // Calling stop restores base title and clears interval (idempotent)
  flasher.stop();
  flasher.stop();
  assert.equal(fakeDoc.title, "NEON TETRIS");
  assert.equal(cleared, 1);

  // When tab is visible, start() does not flash
  fakeDoc.hidden = false;
  tickFn = null;
  flasher.start("⚔ 매치 시작!");
  assert.equal(tickFn, null);
  assert.equal(fakeDoc.title, "NEON TETRIS");
});

test("PC polish: ui_v5.8.js persists touchControls and exposes UI.notifyMatchStart", () => {
  const ui = fs.readFileSync(path.join(ROOT, "ui_v5.8.js"), "utf8");
  assert.ok(ui.includes("touchControls:"), "settings default & save must include touchControls");
  assert.ok(ui.includes("notifyMatchStart"), "UI.notifyMatchStart must be exposed");

  const pages = fs.readFileSync(path.join(ROOT, "ui_pages_v5.8.js"), "utf8");
  assert.ok(pages.includes("settings.touchControls"), "Settings page must expose touchControls buttons");
  assert.ok(pages.includes("항상 켜기") && pages.includes("항상 끄기"), "Settings labels missing");

  const multi = fs.readFileSync(path.join(ROOT, "multi_v5.8.js"), "utf8");
  assert.ok(multi.includes("notifyMatchStart"), "multi_v5.8.js must trigger notifyMatchStart on match begin");
});
