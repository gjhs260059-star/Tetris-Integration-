"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO = path.resolve(__dirname, "..");

test("All scripts in tetris_mobile_v5.8.html boot cleanly and bind menu & tab buttons", () => {
  const html = fs.readFileSync(path.join(REPO, "tetris_mobile_v5.8.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1].split("?")[0]);
  assert.ok(scripts.length >= 20);

  const byId = new Map();
  function makeEl(id, tag = "div") {
    const listeners = {};
    const cls = new Set();
    return {
      id,
      tagName: tag.toUpperCase(),
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
      textContent: "",
      innerHTML: "",
      value: "",
      children: [],
      parentNode: null,
      clientWidth: 320,
      clientHeight: 480,
      width: 320,
      height: 480,
      classList: {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (x, f) =>
          f === undefined
            ? cls.has(x)
              ? cls.delete(x)
              : cls.add(x)
            : f
            ? cls.add(x)
            : cls.delete(x),
        contains: (x) => cls.has(x),
      },
      setAttribute() {},
      getAttribute() { return null; },
      removeAttribute() {},
      addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
      removeEventListener() {},
      appendChild(c) { this.children.push(c); return c; },
      removeChild() {},
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { width: 320, height: 640, top: 0, left: 0 }; },
      getContext() {
        return new Proxy({}, { get: (_, p) => (typeof p === "string" ? () => {} : undefined) });
      },
      _listeners: listeners,
    };
  }

  const doc = {
    readyState: "complete",
    body: makeEl("body", "body"),
    documentElement: makeEl("html", "html"),
    activeElement: null,
    title: "NEON TETRIS",
    hidden: false,
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, makeEl(id));
      return byId.get(id);
    },
    createElement(tag) { return makeEl("", tag); },
    querySelector() { return null; },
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

  const lsData = {};
  const ctx = {
    console, Math, Date, Number, String, Array, Object, Boolean, RegExp, JSON, Error, TypeError,
    Int32Array, Uint8Array, Float64Array, Map, Set, Promise,
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    performance: { now: () => 0 },
    devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    localStorage: {
      getItem: (k) => (k in lsData ? lsData[k] : null),
      setItem: (k, v) => { lsData[k] = String(v); },
      removeItem: (k) => { delete lsData[k]; },
      key: (i) => Object.keys(lsData)[i] || null,
      get length() { return Object.keys(lsData).length; },
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: "test", vibrate() {} },
    location: { href: "https://example.com/tetris_mobile_v5.8.html", search: "", hash: "", hostname: "example.com", protocol: "https:" },
    history: { replaceState() {}, pushState() {} },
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

  assert.ok(ctx.NT && ctx.NT.UI && ctx.NT.UI.helpers, "NT.UI.helpers must be defined");
  for (const fn of ["drawCell", "drawGrid", "drawBoardCore", "drawGauge", "drawMini"]) {
    assert.equal(typeof ctx.NT.UI.helpers[fn], "function", `NT.UI.helpers.${fn} must be a function`);
  }

  for (const id of ["mClassic", "mLevel", "mSprint", "mCheese", "mUltra", "mPuyo", "mSwap", "mFusion", "mMulti", "mAiVs", "mStats", "mAch", "mTheme", "mSettings", "mGuide", "mNotes"]) {
    const el = byId.get(id);
    assert.ok(el && (el._listeners.click || []).length > 0, `#${id} must have a click listener bound`);
  }

  // Test switching to tabSolo via menuTabBtn click
  tabBtns[1]._listeners.click[0]();
  assert.equal(byId.get("tabSolo").classList.contains("on"), true);
  assert.equal(byId.get("tabVs").classList.contains("on"), false);
});
