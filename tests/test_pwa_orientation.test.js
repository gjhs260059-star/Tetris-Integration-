const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "manifest.json");
const SW_PATH = path.join(ROOT, "sw.js");
const OLD_CACHE_NAME = "neontetris-mobile-v5.11.0";

function loadSwSandbox(initialCaches = {}) {
  const listeners = {};
  const cacheStore = new Map();
  for (const [k, entries] of Object.entries(initialCaches)) {
    cacheStore.set(k, new Map(Object.entries(entries)));
  }

  let skipWaitingCalled = false;
  let clientsClaimCalled = false;

  const caches = {
    async open(name) {
      if (!cacheStore.has(name)) cacheStore.set(name, new Map());
      const bucket = cacheStore.get(name);
      return {
        async addAll(urls) {
          for (const u of urls) bucket.set(u, { url: u, cached: true });
        },
        async put(req, res) {
          const key = typeof req === "string" ? req : req.url;
          bucket.set(key, res);
        },
      };
    },
    async keys() {
      return Array.from(cacheStore.keys());
    },
    async delete(name) {
      return cacheStore.delete(name);
    },
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      for (const bucket of cacheStore.values()) {
        if (bucket.has(key)) return bucket.get(key);
      }
      return undefined;
    },
  };

  const selfObj = {
    location: { origin: "https://example.com" },
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    skipWaiting() {
      skipWaitingCalled = true;
      return Promise.resolve();
    },
    clients: {
      claim() {
        clientsClaimCalled = true;
        return Promise.resolve();
      },
    },
  };

  const ctx = {
    self: selfObj,
    caches,
    URL,
    Promise,
    fetch: async () => ({ ok: true, clone() { return { ok: true, cloned: true }; } }),
  };

  vm.createContext(ctx);
  const code = fs.readFileSync(SW_PATH, "utf8");
  // Expose top-level const bindings for inspection
  const instrumented = `${code}\n;globalThis.__swExports = { CACHE_NAME, PRECACHE_URLS };`;
  vm.runInContext(instrumented, ctx, { filename: SW_PATH });

  return {
    exports: ctx.__swExports,
    listeners,
    cacheStore,
    get skipWaitingCalled() { return skipWaitingCalled; },
    get clientsClaimCalled() { return clientsClaimCalled; },
    setFetch(fn) { ctx.fetch = fn; },
  };
}

test("manifest.json allows both portrait and landscape orientations (orientation: any)", () => {
  const raw = fs.readFileSync(MANIFEST_PATH, "utf8");
  const manifest = JSON.parse(raw);

  assert.equal(manifest.orientation, "any");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./tetris_mobile_v5.8.html");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
});

test("sw.js bumps CACHE_NAME past v5.11.0 and precaches existing assets including manifest.json", () => {
  const sw = loadSwSandbox();
  const { CACHE_NAME, PRECACHE_URLS } = sw.exports;

  assert.notEqual(CACHE_NAME, OLD_CACHE_NAME, "CACHE_NAME must be bumped to invalidate old manifest cache");
  assert.match(CACHE_NAME, /^neontetris-mobile-v\d+\.\d+\.\d+/);
  assert.ok(PRECACHE_URLS.includes("./manifest.json"), "PRECACHE_URLS must include ./manifest.json");

  for (const url of PRECACHE_URLS) {
    if (url === "./") continue;
    const rel = url.replace(/^\.\//, "");
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Precached file missing on disk: ${rel}`);
  }
});

test("sw.js install and activate lifecycle refreshes cache and purges old v5.11.0 cache", async () => {
  const sw = loadSwSandbox({
    [OLD_CACHE_NAME]: { "./manifest.json": { orientation: "portrait" } },
  });

  // Trigger install
  let installPromise;
  sw.listeners.install({ waitUntil(p) { installPromise = p; } });
  await installPromise;

  assert.equal(sw.skipWaitingCalled, true);
  assert.ok(sw.cacheStore.has(sw.exports.CACHE_NAME));
  assert.ok(sw.cacheStore.get(sw.exports.CACHE_NAME).has("./manifest.json"));

  // Trigger activate
  let activatePromise;
  sw.listeners.activate({ waitUntil(p) { activatePromise = p; } });
  await activatePromise;

  assert.equal(sw.clientsClaimCalled, true);
  assert.equal(sw.cacheStore.has(OLD_CACHE_NAME), false, "Old v5.11.0 cache must be purged on activate");
  assert.equal(sw.cacheStore.has(sw.exports.CACHE_NAME), true, "New cache must be preserved on activate");
});
