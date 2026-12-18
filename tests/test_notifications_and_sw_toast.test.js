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

test("Web Notification: NT.MatchNotify fires OS Notification only when hidden + enabled + granted", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.ok(NT.MatchNotify, "NT.MatchNotify must be exported");

  const sent = [];
  class FakeNotification {
    constructor(title, opts) {
      this.title = title;
      this.opts = opts;
      this.onclick = null;
      this.closed = false;
      sent.push(this);
    }
    close() { this.closed = true; }
  }
  FakeNotification.permission = "granted";

  let enabled = false;
  let focused = 0;
  const fakeDoc = { title: "NEON TETRIS", hidden: true };
  const fakeWin = { Notification: FakeNotification, focus() { focused++; } };
  const fakeTimers = { setInterval: () => 1, clearInterval() {} };

  const notifier = NT.MatchNotify.create(fakeDoc, fakeWin, fakeTimers, () => enabled);

  // Disabled -> title flash only, no OS notification
  notifier.notify("⚔ 매치 시작!");
  assert.equal(sent.length, 0);
  assert.equal(fakeDoc.title, "⚔ 매치 시작!");

  // Enabled + hidden + granted -> sends OS notification
  enabled = true;
  notifier.notify("⚔ 매치 시작!");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, "NEON TETRIS");
  assert.equal(sent[0].opts.body, "⚔ 매치 시작!");

  // Clicking OS notification focuses window and closes itself
  sent[0].onclick();
  assert.equal(focused, 1);
  assert.equal(sent[0].closed, true);

  // Visible tab -> never sends OS notification
  fakeDoc.hidden = false;
  notifier.notify("⚔ 매치 시작!");
  assert.equal(sent.length, 1);

  // Denied permission -> never sends OS notification
  fakeDoc.hidden = true;
  FakeNotification.permission = "denied";
  notifier.notify("⚔ 매치 시작!");
  assert.equal(sent.length, 1);
});

test("SW Update Toast: NT.SwUpdate invokes onUpdate when new SW finishes installing while controlled", () => {
  const { NT } = loadPure(["core_v5.8.js", "ui_layout_v5.11.js"]);
  assert.ok(NT.SwUpdate, "NT.SwUpdate must be exported");

  let onUpdateCalled = 0;
  let reloaded = 0;
  const fakeWorker = {
    state: "installing",
    _cb: null,
    addEventListener(ev, fn) { if (ev === "statechange") this._cb = fn; },
  };
  const fakeReg = {
    installing: fakeWorker,
    _cb: null,
    addEventListener(ev, fn) { if (ev === "updatefound") this._cb = fn; },
  };
  const fakeNav = { serviceWorker: { controller: {} } };
  const fakeLoc = { reload() { reloaded++; } };

  NT.SwUpdate.attach(fakeReg, fakeNav, fakeLoc, (applyFn) => {
    onUpdateCalled++;
    applyFn();
  });

  // Trigger updatefound -> worker becomes installed
  fakeReg._cb();
  fakeWorker.state = "installed";
  fakeWorker._cb();

  assert.equal(onUpdateCalled, 1);
  assert.equal(reloaded, 1);

  // First install (no controller yet) must NOT trigger update toast
  let firstInstallCalls = 0;
  NT.SwUpdate.attach(fakeReg, { serviceWorker: { controller: null } }, fakeLoc, () => { firstInstallCalls++; });
  fakeReg._cb();
  fakeWorker._cb();
  assert.equal(firstInstallCalls, 0);
});

test("SW Update Toast & OS Notify wired into HTML, CSS, ui_v5.8.js, and ui_pages_v5.8.js", () => {
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  assert.ok(html.includes('id="swUpdateBar"'), "HTML must include #swUpdateBar");
  assert.ok(html.includes("NT.SwUpdate"), "HTML SW register must hook NT.SwUpdate");

  const css = fs.readFileSync(path.join(ROOT, "style_v5.8.css"), "utf8");
  assert.ok(css.includes("#swUpdateBar"), "CSS must style #swUpdateBar");

  const ui = fs.readFileSync(path.join(ROOT, "ui_v5.8.js"), "utf8");
  assert.ok(ui.includes("osNotify:"), "settings must include osNotify");
  assert.ok(ui.includes("requestOsNotify"), "UI must expose requestOsNotify");

  const pages = fs.readFileSync(path.join(ROOT, "ui_pages_v5.8.js"), "utf8");
  assert.ok(pages.includes("settings.osNotify"), "Settings page must expose osNotify toggle");
});
