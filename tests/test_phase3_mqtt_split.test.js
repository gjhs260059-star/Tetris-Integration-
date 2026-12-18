const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function loadFiles(files) {
  const ctx = {
    console,
    Uint8Array,
    ArrayBuffer,
    DataView,
    Buffer,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  }
  return ctx;
}

test("Phase 3: mqtt_client_v5.11.js loads standalone without NetworkManager or DOM", () => {
  const p = path.join(ROOT, "mqtt_client_v5.11.js");
  assert.ok(fs.existsSync(p), "mqtt_client_v5.11.js must exist");

  const code = fs.readFileSync(p, "utf8");
  assert.equal(/\b(document\.|localStorage|sessionStorage)\b/.test(code), false);

  const { NT } = loadFiles(["mqtt_client_v5.11.js"]);
  assert.ok(NT.NET_CONST, "NT.NET_CONST must be exported by mqtt_client_v5.11.js");
  assert.ok(NT.NET_UTIL && typeof NT.NET_UTIL.MiniMqtt === "function", "MiniMqtt must be exported");
  assert.ok(NT.NET_UTIL.Codec, "Codec must be exported");
  assert.equal(typeof NT.NET_UTIL.hashPw, "function");
  assert.equal(typeof NT.NET_UTIL.cleanBoard, "function");
  assert.equal(NT.NetworkManager, undefined, "NetworkManager must live in net_v5.8.js");

  // Basic pure checks
  assert.equal(NT.NET_UTIL.hashPw("1234").length, 24);
  assert.equal(NT.NetUtil.cleanCode("ab-12!cd"), "AB12CD");
  assert.equal(NT.NET_UTIL.verOk("6.1.9"), true);
  assert.equal(NT.NET_UTIL.verOk("6.2.0"), false);
});

test("Phase 3: net_v5.8.js exports NetworkManager and depends on mqtt_client_v5.11.js", () => {
  const netCode = fs.readFileSync(path.join(ROOT, "net_v5.8.js"), "utf8");
  assert.equal(/function MiniMqtt\(/.test(netCode), false, "MiniMqtt must be extracted out of net_v5.8.js");
  assert.equal(/function sha256Hex\(/.test(netCode), false, "sha256Hex must be extracted out of net_v5.8.js");

  const { NT } = loadFiles(["core_v5.8.js", "mqtt_client_v5.11.js", "net_v5.8.js"]);
  assert.equal(typeof NT.NetworkManager, "function");
  assert.ok(NT.Net instanceof NT.NetworkManager);
});

test("Phase 3: HTML script order and sw.js PRECACHE_URLS include mqtt_client_v5.11.js", () => {
  const html = fs.readFileSync(path.join(ROOT, "tetris_mobile_v5.8.html"), "utf8");
  const iMqtt = html.search(/<script src="mqtt_client_v5\.11\.js(\?[^"]*)?"><\/script>/);
  const iNet = html.search(/<script src="net_v5\.8\.js(\?[^"]*)?"><\/script>/);
  assert.ok(iMqtt > -1, "mqtt_client_v5.11.js script tag missing");
  assert.ok(iNet > iMqtt, "net_v5.8.js must load after mqtt_client_v5.11.js");

  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  assert.ok(sw.includes('"./mqtt_client_v5.11.js"'), "sw.js must precache ./mqtt_client_v5.11.js");
});
