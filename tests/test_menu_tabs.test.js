"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO = path.resolve(__dirname, "..");

test("Start screen uses 3-tab layout with Versus (tabVs) active by default and zero duplicate IDs", () => {
  const html = fs.readFileSync(path.join(REPO, "tetris_mobile_v5.8.html"), "utf8");

  assert.ok(html.includes('id="menuTabs"'), "menuTabs bar should exist");
  assert.ok(/class="menuTabBtn on"[^>]*data-tab="tabVs"|data-tab="tabVs"[^>]*class="menuTabBtn on"/.test(html), "tabVs button should be active by default");
  assert.ok(/class="menuPane on"[^>]*id="tabVs"|id="tabVs"[^>]*class="menuPane on"/.test(html), "tabVs pane should be visible by default");
  assert.ok(html.includes('id="tabSolo"'), "tabSolo pane should exist");
  assert.ok(html.includes('id="tabMore"'), "tabMore pane should exist");

  const expectedIds = [
    "mMulti", "mAiVs",
    "mClassic", "mLevel", "mSprint", "mCheese", "mUltra", "mPuyo", "mSwap", "mFusion",
    "mStats", "mReplay", "mAch", "mTheme", "mSettings", "mGuide", "mNotes", "mInstall"
  ];
  for (const id of expectedIds) {
    const matches = html.match(new RegExp(`id="${id}"`, "g")) || [];
    assert.equal(matches.length, 1, `Button #${id} must appear exactly once (found ${matches.length})`);
  }

  // Ensure Swap & Fusion are NOT inside tabVs
  const vsBlock = html.slice(html.indexOf('id="tabVs"'), html.indexOf('id="tabSolo"'));
  assert.ok(vsBlock.includes('id="mMulti"') && vsBlock.includes('id="mAiVs"'), "tabVs must contain mMulti & mAiVs");
  assert.equal(vsBlock.includes('id="mSwap"'), false, "mSwap must not be in tabVs");
  assert.equal(vsBlock.includes('id="mFusion"'), false, "mFusion must not be in tabVs");

  // Ensure Swap & Fusion ARE inside tabSolo
  const soloBlock = html.slice(html.indexOf('id="tabSolo"'), html.indexOf('id="tabMore"'));
  assert.ok(soloBlock.includes('id="mSwap"') && soloBlock.includes('id="mFusion"'), "tabSolo must contain mSwap & mFusion");
});

test("ui_v5.8.js wires menuTabs switching and preserves .mTitle inside refreshMenu", () => {
  const ui = fs.readFileSync(path.join(REPO, "ui_v5.8.js"), "utf8");
  assert.ok(ui.includes("menuTabs"), "ui_v5.8.js should bind #menuTabs click handlers");
  assert.ok(ui.includes("setBtnTitle") || ui.includes(".mTitle"), "ui_v5.8.js should preserve .mTitle subtitle markup in refreshMenu");
});
