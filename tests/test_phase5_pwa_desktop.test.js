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

test("Phase 5: index.html routes PC, tablet, and mobile directly to unified Web/PWA app", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "index.html inline script missing");

  function route(ua, maxTouchPoints, coarse, search = "") {
    let target = null;
    const mem = new Map();
    const c = {
      URLSearchParams,
      navigator: { userAgent: ua, maxTouchPoints },
      location: { search, hash: "", replace(u) { target = u; } },
      localStorage: {
        getItem: (k) => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => mem.set(k, String(v)),
        removeItem: (k) => mem.delete(k),
      },
      window: { matchMedia: () => ({ matches: coarse }) },
    };
    vm.createContext(c);
    vm.runInContext(scriptMatch[1], c);
    return target;
  }

  // PC, Tablet, Mobile all go straight to the unified Web/PWA app by default
  assert.equal(route("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, false), "tetris_mobile_v5.8.html");
  assert.equal(route("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5, true), "tetris_mobile_v5.8.html");
  assert.equal(route("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", 5, true), "tetris_mobile_v5.8.html");
  // Explicit ?legacy=1 or ?pc=1 still lets users inspect archived pc.html
  assert.equal(route("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, false, "?pc=1"), "pc.html?pc=1");
});

test("Phase 5: NT.Layout.shouldShowControls handles auto/on/off & zero control height when hidden", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.equal(typeof NT.Layout.shouldShowControls, "function");

  assert.equal(NT.Layout.shouldShowControls("auto", true), false, "Fine pointer (PC) hides touch bar in auto mode");
  assert.equal(NT.Layout.shouldShowControls("auto", false), true, "Touch device shows touch bar in auto mode");
  assert.equal(NT.Layout.shouldShowControls("on", true), true, "Forced on shows touch bar even on PC");
  assert.equal(NT.Layout.shouldShowControls("off", false), false, "Forced off hides touch bar even on mobile");
  assert.equal(NT.Layout.computeControlHeight(800, 1.0, false), 0, "Hidden touch bar takes 0px height");
  assert.ok(NT.Layout.computeControlHeight(800, 1.0, true) >= 54);
});

test("Phase 5: style_v5.8.css hides #controls when #app.no-controls is active", () => {
  const css = fs.readFileSync(path.join(ROOT, "style_v5.8.css"), "utf8");
  assert.ok(css.includes("#app.no-controls #controls"), "CSS rule for #app.no-controls #controls missing");
});

test("Phase 5: GEMINI.md documents Clean Architecture rules & SW precache covers all local JS modules", () => {
  const gPath = path.join(ROOT, "GEMINI.md");
  assert.ok(fs.existsSync(gPath), "GEMINI.md must exist");
  const md = fs.readFileSync(gPath, "utf8");
  assert.match(md, /core_v5\.8\.js/);
  assert.match(md, /sw\.js/);

  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  const scriptSrcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1].split("?")[0]);
  assert.ok(scriptSrcs.length >= 15, "Expected all split JS modules in HTML");
  for (const s of scriptSrcs) {
    assert.ok(fs.existsSync(path.join(ROOT, s)), `HTML script missing on disk: ${s}`);
    assert.ok(sw.includes(`"./${s}"`), `sw.js missing precache entry for: ${s}`);
  }
});
