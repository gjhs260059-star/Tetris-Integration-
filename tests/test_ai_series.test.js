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

test("AI series (FT1~FT3): NT.MultiRules.applyAiSeriesOutcome tracks scores and next set", () => {
  const { NT } = loadPure(["core_v5.8.js", "multi_rules_v5.11.js"]);
  const R = NT.MultiRules;
  assert.equal(typeof R.applyAiSeriesOutcome, "function");

  // FT1
  const s1 = R.applyAiSeriesOutcome({}, "Me", 1);
  assert.equal(s1.finishedSeries, true);
  assert.equal(s1.shouldScheduleNext, false);
  assert.equal(s1.seriesMsg, "");

  // FT3 set 1
  const s2 = R.applyAiSeriesOutcome({}, "Me", 3);
  assert.equal(s2.seriesScores.Me, 1);
  assert.equal(s2.finishedSeries, false);
  assert.equal(s2.shouldScheduleNext, true);
  assert.match(s2.seriesMsg, /세트 1\/3/);

  // FT3 set 2 (AI wins 1)
  const s3 = R.applyAiSeriesOutcome(s2.seriesScores, "AI(중급)", 3);
  assert.equal(s3.seriesScores.Me, 1);
  assert.equal(s3.seriesScores["AI(중급)"], 1);
  assert.equal(s3.shouldScheduleNext, true);

  // FT3 clinch
  const s4 = R.applyAiSeriesOutcome({ Me: 2, "AI(중급)": 1 }, "Me", 3);
  assert.equal(s4.finishedSeries, true);
  assert.equal(s4.shouldScheduleNext, false);
  assert.deepEqual(Object.keys(s4.seriesScores), []);
  assert.match(s4.seriesMsg, /FT3 최종/);
});

test("AI series UI & controller wired in multi_v5.8.js", () => {
  const multi = fs.readFileSync(path.join(ROOT, "multi_v5.8.js"), "utf8");
  assert.ok(multi.includes("seriesTarget:"), "aiVs must track seriesTarget");
  assert.ok(multi.includes("매치 포맷 (선승제)"), "AI setup UI must expose FT1~FT3 selector");
  assert.ok(multi.includes("applyAiSeriesOutcome"), "handleMatchResult must delegate AI series scoring to NT.MultiRules.applyAiSeriesOutcome");
});
