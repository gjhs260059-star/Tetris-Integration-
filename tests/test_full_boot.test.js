"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.resolve(__dirname, "..");

function createFullBootEnv() {
  const html = fs.readFileSync(path.join(REPO, "tetris_mobile_v5.8.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1].split("?")[0]);
  assert.ok(scripts.length >= 20);

  const byId = new Map();
  const canvasStats = { fillRect: 0, strokeRect: 0, fillText: 0, arc: 0 };

  const mockCtx = new Proxy(
    {
      canvas: { width: 390, height: 720 },
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 20 }),
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      fillRect() { canvasStats.fillRect++; },
      strokeRect() { canvasStats.strokeRect++; },
      fillText() { canvasStats.fillText++; },
      arc() { canvasStats.arc++; },
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return typeof prop === "string" ? () => {} : undefined;
      },
    }
  );

  function makeEl(id, tag = "div") {
    const listeners = {};
    const cls = new Set();
    let _innerHTML = "";
    const el = {
      id,
      tagName: tag.toUpperCase(),
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
      textContent: "",
      value: "",
      checked: false,
      disabled: false,
      children: [],
      parentNode: null,
      clientWidth: 390,
      clientHeight: 720,
      offsetWidth: 390,
      offsetHeight: 720,
      width: 390,
      height: 720,
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) {
        _innerHTML = String(v || "");
        for (const m of _innerHTML.matchAll(/\bid=["']([^"']+)["']/g)) {
          if (!byId.has(m[1])) byId.set(m[1], makeEl(m[1]));
        }
      },
      classList: {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (x, f) =>
          f === undefined
            ? cls.has(x)
              ? (cls.delete(x), false)
              : (cls.add(x), true)
            : f
            ? (cls.add(x), true)
            : (cls.delete(x), false),
        contains: (x) => cls.has(x),
      },
      setAttribute() {},
      getAttribute() { return null; },
      removeAttribute() {},
      addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
      removeEventListener() {},
      dispatchEvent(ev) { (listeners[ev.type] || []).forEach((fn) => fn(ev)); },
      click() {
        (listeners.click || []).forEach((fn) =>
          fn({ type: "click", target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} })
        );
      },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
      removeChild(c) { return c; },
      insertBefore(c) { this.children.push(c); return c; },
      closest() { return null; },
      querySelector(sel) {
        if (sel && sel.startsWith("#")) return byId.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { width: 390, height: 720, top: 0, left: 0, right: 390, bottom: 720 }; },
      getContext() { return mockCtx; },
      focus() {},
      blur() {},
      remove() {},
      _listeners: listeners,
    };
    return el;
  }

  for (const m of html.matchAll(/\bid=["']([^"']+)["']/g)) {
    if (!byId.has(m[1])) byId.set(m[1], makeEl(m[1]));
  }

  const doc = {
    readyState: "complete",
    body: makeEl("body", "body"),
    documentElement: makeEl("html", "html"),
    head: makeEl("head", "head"),
    activeElement: null,
    title: "NEON TETRIS",
    hidden: false,
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, makeEl(id));
      return byId.get(id);
    },
    createElement(tag) { return makeEl("", tag); },
    querySelector(sel) {
      if (sel && sel.startsWith("#")) return byId.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
  };

  const tabBtns = ["tabVs", "tabSolo", "tabMore"].map((target) => {
    const b = makeEl("", "button");
    b.getAttribute = (k) => (k === "data-tab" ? target : null);
    return b;
  });
  const menuTabsEl = doc.getElementById("menuTabs");
  menuTabsEl.querySelectorAll = (sel) => (sel === ".menuTabBtn" ? tabBtns : []);

  const rafQueue = [];
  const lsData = {};
  const ctx = {
    console, Math, Date, Number, String, Array, Object, Boolean, RegExp, JSON, Error, TypeError,
    Int32Array, Uint8Array, Float64Array, ArrayBuffer, DataView, Buffer, TextEncoder, TextDecoder, URLSearchParams,
    Map, Set, Promise,
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame() {},
    performance: { now: () => 1000 },
    devicePixelRatio: 2, innerWidth: 390, innerHeight: 720,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ fontFamily: "Arial" }),
    localStorage: {
      getItem: (k) => (k in lsData ? lsData[k] : null),
      setItem: (k, v) => { lsData[k] = String(v); },
      removeItem: (k) => { delete lsData[k]; },
      key: (i) => Object.keys(lsData)[i] || null,
      get length() { return Object.keys(lsData).length; },
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: "Mobile", maxTouchPoints: 5, vibrate() {}, serviceWorker: { register: async () => ({}) } },
    location: { href: "https://example.com/tetris_mobile_v5.8.html", search: "", hash: "", hostname: "example.com", protocol: "https:" },
    history: { replaceState() {}, pushState() {} },
    Image: function () {},
    AudioContext: function () {
      this.state = "running";
      this.currentTime = 0;
      this.createGain = () => ({ gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} });
      this.createOscillator = () => ({ type: "", frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} });
    },
    Notification: { permission: "denied" },
    addEventListener() {}, removeEventListener() {},
    document: doc,
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  for (const s of scripts) {
    const code = fs.readFileSync(path.join(REPO, s), "utf8");
    vm.runInContext(code, ctx, { filename: s });
  }

  function stepFrames(count = 6, startT = 1000, dt = 600) {
    for (let i = 0; i < count; i++) {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const fn of batch) fn(startT + i * dt);
    }
  }

  return { ctx, byId, tabBtns, rafQueue, stepFrames, canvasStats };
}

test("All scripts in tetris_mobile_v5.8.html boot cleanly and bind menu & tab buttons", () => {
  const { ctx, byId, tabBtns } = createFullBootEnv();

  assert.ok(ctx.NT && ctx.NT.UI && ctx.NT.UI.helpers, "NT.UI.helpers must be defined");
  for (const fn of ["drawCell", "drawGrid", "drawBoardCore", "drawGauge", "drawMini"]) {
    assert.equal(typeof ctx.NT.UI.helpers[fn], "function", `NT.UI.helpers.${fn} must be a function`);
  }

  for (const id of ["mClassic", "mLevel", "mSprint", "mCheese", "mUltra", "mPuyo", "mSwap", "mFusion", "mMulti", "mAiVs", "mStats", "mAch", "mTheme", "mSettings", "mGuide", "mNotes"]) {
    const el = byId.get(id);
    assert.ok(el && (el._listeners.click || []).length > 0, `#${id} must have a click listener bound`);
  }

  tabBtns[1]._listeners.click[0]();
  assert.equal(byId.get("tabSolo").classList.contains("on"), true);
  assert.equal(byId.get("tabVs").classList.contains("on"), false);
});

test("All game modes start, run animation frames, handle controls, and draw blocks cleanly", () => {
  const { byId, rafQueue, stepFrames, canvasStats } = createFullBootEnv();

  // Pages & toggles
  for (const id of ["mStats", "mReplay", "mAch", "mTheme", "mSettings", "mGuide", "mNotes", "mLevel"]) {
    byId.get(id).click();
  }

  // Solo Tetris modes: start -> 10 frames (past countdown) -> controls -> 4 frames
  for (const id of ["mClassic", "mSprint", "mCheese", "mUltra"]) {
    canvasStats.fillRect = 0;
    canvasStats.strokeRect = 0;
    rafQueue.length = 0;
    byId.get(id).click();
    stepFrames(10, 1000, 600);
    for (const ctrl of ["bLeft", "bRight", "bRotL", "bRotR", "bHold", "bSoft", "bHard"]) {
      const btn = byId.get(ctrl);
      if (btn) btn.click();
    }
    stepFrames(4, 8000, 200);
    assert.ok(canvasStats.fillRect > 0, `${id} must paint board/cells via fillRect`);
  }

  // Puyo, Swap, Fusion single modes + AI VS + Multi menu open
  for (const id of ["mPuyo", "mSwap", "mFusion", "mAiVs", "mMulti"]) {
    rafQueue.length = 0;
    byId.get(id).click();
    stepFrames(6, 1000, 600);
  }
});

test("ui_renderer_v5.11.js renders all modes, drawGameOver, fxFrame, and Tetris/Puyo spectate panels", () => {
  const rCode = fs.readFileSync(path.join(REPO, "ui_renderer_v5.11.js"), "utf8");
  assert.equal(/"_screen\(\)"/.test(rCode), false, 'ui_renderer must not contain "_screen()" typo');
  assert.equal(/(?<![.\w_])th\./.test(rCode), false, "ui_renderer must use _th(), not bare th.");
  assert.equal(/(?<![.\w_])runner\./.test(rCode), false, "ui_renderer must use _runner(), not bare runner.");
  assert.equal(/(?<![.\w_])lastSummary\b/.test(rCode), false, "ui_renderer must use _lastSummary()");
  assert.equal(/(?<![.\w_])lastRank\b/.test(rCode), false, "ui_renderer must use _lastRank()");

  const ctx = {
    console, Math, Array, Object, String, Number, Boolean, Date, RegExp, JSON,
    getComputedStyle: () => ({ fontFamily: "Arial" }),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["core_v5.8.js", "runner_v5.11.js", "ui_renderer_v5.11.js"]) {
    vm.runInContext(fs.readFileSync(path.join(REPO, f), "utf8"), ctx, { filename: f });
  }

  const g = new Proxy({ canvas: { width: 390, height: 720 } }, { get: (t, p) => (p in t ? t[p] : () => {}) });
  const th = { C_BG: "#000", C_PINK: "#f0f", C_CYAN: "#0ff", C_TEXT: "#fff", C_GRID: "#222", COLORS: ["#0ff", "#ff0", "#f0f", "#0f0", "#f00", "#00f", "#fa0"] };
  let curRunner = null;

  function makeR(specObj) {
    return ctx.NT.createUIRenderer({
      T: { drawCell() {} },
      el: { nextCv: { width: 100, height: 300 }, holdCv: { width: 100, height: 100 }, fxCv: { width: 390, height: 720 } },
      doc: { body: {} }, ctx: g, nctx: g, hctx: g, fctx: g, sctx: g,
      num: (n) => String(n), ended: () => false, cellColor: () => "#0ff",
      scores: { scores: [{ score: 1000 }] },
      sprint: { best_ms: () => 40000 },
      stats: { totals: () => ({ best_time_ms: 50000, best_score: 2000 }) },
      fx: { active: () => true, tick() {}, draw() {} },
      settings: { bg_opts: {} },
      spec: specObj,
      layout() {},
      getCell: () => 24, getMcell: () => 16, getScell: () => 10, getDpr: () => 2,
      getTh: () => th, getRunner: () => curRunner,
      getLastSummary: () => ({ time_ms: 42150 }), getLastRank: () => 0,
      getBgCanvas: () => null, getFxShown: () => false, setFxShown() {},
      getFxLastT: () => 0, setFxLastT() {}, getFxRaf: () => 0, setFxRaf() {},
      getLastKey: () => "", setLastKey() {}, getScreen: () => "game", setDirty() {},
    });
  }

  const R = makeR({ visible: true, name: "Opp", data: null, bgImg: null });
  const core = new ctx.NT.GameCore(1, false);
  for (const mode of ["classic", "sprint", "cheese", "ultra", "multi"]) {
    curRunner = {
      mode, core, started: true, paused: false, counting: false, animating: false,
      spectating: false, match_result: { won: true, text: "1위" }, ms: () => 42150,
    };
    R.drawBoard();
    R.drawPreviews();
    R.drawGameOver(g);
    R.fxFrame(100);
  }

  curRunner.spectating = true;
  curRunner.spec_title = "👁 관전 중";
  R.drawBoard();
  R.paintSpec(g, 10, 11);

  for (const d of [
    { k: "t", b: "1".repeat(20) + "0".repeat(180), pi: 2, r: 1, x: 3, y: 4, inc: 5 },
    { k: "p", b: "1".repeat(6) + "0".repeat(72), pi: 12, r: 0, x: 2, y: 3, inc: 4 },
  ]) {
    makeR({ visible: true, name: "Opp", data: d, bgImg: null }).drawSpec();
  }
});

test("Swap mode Space / hard drop does not double-lock or trigger instant game over", () => {
  const { byId, stepFrames, rafQueue } = createFullBootEnv();
  rafQueue.length = 0;
  byId.get("mSwap").click();
  stepFrames(4, 1000, 100);

  const hardBtn = byId.get("swapHardBtn");
  assert.ok(hardBtn, "swapHardBtn must exist after starting Swap mode");

  // Hard drop 5 pieces in a row
  for (let i = 0; i < 5; i++) {
    hardBtn.click();
    stepFrames(2, 1500 + i * 200, 100);
  }
  const modeText = byId.get("swapMode") ? byId.get("swapMode").textContent : "";
  const statusText = byId.get("swapStatus") ? byId.get("swapStatus").textContent : "";
  assert.equal(/OVER|탈락|종료/i.test(modeText + " " + statusText), false, `Swap mode ended prematurely after hard drop: mode="${modeText}" status="${statusText}"`);
  assert.equal(byId.get("swapPauseBtn").disabled, false, "Game must still be active (not game over)");
});
