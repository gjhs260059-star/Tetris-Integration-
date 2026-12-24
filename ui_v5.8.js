/*
 * NEON TETRIS v5.4-mobile — ui_v5.4.js
 * ---------------------------------------------------------------
 * Canvas rendering, touch / keyboard input, game loop, menus and pages.
 * All game rules live in core_v5.4.js (window.NT.GameCore / GameRunner).
 * Stage 2: sprint mode, TOP 5, statistics, achievements (stores_v5.4.js),
 *          themes + custom theme (themes_v5.4.js), effects (effects_v5.4.js),
 *          sound (audio_v5.4.js, NT.Audio - optional), background image.
 * Public hooks on window.NT.UI:
 *   NT.UI.on(event, fn)   events: newgame, started, outcome, sound, record, gameover, finished,
 *                         abort, finalize(summary, runner) [before saving - stage 3 may set
 *                         summary.replay], summary(summary)
 *   NT.UI.startGame({mode, seed, rules, limits})   classic / sprint / (stage 4) multi
 *   NT.UI.finalizeGame(outcome)   "gameover" / "cleared" / "win" / "aborted" (stats for any mode)
 *   NT.UI.stores, NT.UI.fx, NT.UI.spec.*, NT.UI.openReplay (set by replay_v5.4.js)
 * Stage 3: replays (replay_v5.4.js) - every game is recorded; drawBoardCore is shared with
 *          the replay player like tetris.py draw_board.
 * Stage 4: multiplayer (multi_v5.4.js) plugs in through NT.UI.onGameMenu / onGameKey /
 *          onMultiAgain / openMulti, runner.alive_text / idle_text / match_result and
 *          scheduleResults; settings also keep nickname / multi_rules / custom_rules (tetris.py keys).
 */
(function (global) {
  "use strict";

  var NT = global.NT;
  var ACT = NT.ACT, W = NT.WIDTH, H = NT.HEIGHT;
  var T = NT.Themes, S = NT.Stores;
  var doc = global.document;
  var SPRINT_LINES = NT.SPRINT_LINES;

  var THEMES = T.THEMES, DEFAULT_THEME = T.DEFAULT_THEME, CUSTOM_NAME = T.CUSTOM_NAME;
  var mix = T.mix, lighten = T.lighten, darken = T.darken;
  var th = T.buildTheme(DEFAULT_THEME);

  function num(n) { return Number(n || 0).toLocaleString("en-US"); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function cellColor(v) { return T.cellColor(th, v); }

  // ==========================================================
  // Storage (versioned prefix, every access guarded)
  // ==========================================================
  var PREFIX = "nt54_";
  var storage = new S.Storage(PREFIX);
  var store = {
    get: function (key, def) { return storage.read(key, def); },
    set: function (key, val) { return storage.write(key, val); },
    remove: function (key) { storage.remove(key); }
  };

  // ==========================================================
  // Settings (tetris.py load_settings / save_settings)
  // ==========================================================
  var TOUCH_DEFAULT = { drag: 100, swipe: 250 };          // % of a cell
  var TOUCH_RANGE = { drag: [40, 200], swipe: [120, 500] };
  var settings = {
    keys: Object.assign({}, NT.DEFAULT_KEYS),
    level_mode: true,
    sensitivity: Object.assign({}, NT.DEFAULT_SENS),
    touch: Object.assign({}, TOUCH_DEFAULT),
    theme: DEFAULT_THEME,
    custom_theme: T.defaultCustomTheme(),
    sound: true,
    bgm_on: true,
    bgm_volume: 50,
    sfx_volume: 70,
    fx_particles: true,
    fx_combo: true,
    fx_perfect: true,
    nickname: "",                              // multiplayer (tetris.py nickname / multi_rules / custom_rules)
    multi_rules: NT.sanitizeRules(null),
    custom_rules: null,
    haptic: true,
    wakeLock: true,
    leftHanded: false,
    btnScale: 1.0,
    touchControls: "auto",
    osNotify: false,
    hardDropGuard: true,
    swipeHardDrop: true,
    bg_opts: {
      fit: "cover", scope: "board",
      pos_x: 0.5, pos_y: 0.5,
      zoom: 1.0, dim: 40,
      share_bg: false, show_opp_bg: false
    }
  };
  var rawSettings = {};

  var DEFAULT_BG_OPTS = NT.BG.DEFAULT_BG_OPTS;
  var isNum = NT.Layout.isNum;
  var clamp = NT.Layout.clamp;
  var sanitizeBgOpts = NT.BG.sanitizeBgOpts;
  var computeBgRect = NT.BG.computeBgRect;
  var applyBgDrag = NT.BG.applyBgDrag;
  var renderBgCanvas = NT.BG.renderBgCanvas;

  function loadSettings() {
    var data = store.get("settings", null);
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    rawSettings = data;                         // unknown keys are preserved on save
    var merged = Object.assign({}, NT.DEFAULT_KEYS);
    var saved = data.keys;
    if (saved && typeof saved === "object") {
      Object.keys(merged).forEach(function (a) { if (typeof saved[a] === "string") merged[a] = saved[a]; });
    }
    var vals = Object.keys(merged).map(function (k) { return merged[k]; });
    if (new Set(vals).size === vals.length) settings.keys = merged;
    if ("level_mode" in data) settings.level_mode = !!data.level_mode;
    if ("sound" in data) settings.sound = !!data.sound;
    var sens = data.sensitivity;
    if (sens && typeof sens === "object") {
      Object.keys(NT.SENS_RANGE).forEach(function (k) {
        var r = NT.SENS_RANGE[k];
        if (isNum(sens[k])) settings.sensitivity[k] = clamp(Math.trunc(sens[k]), r[0], r[1]);
      });
    }
    var t = data.touch;
    if (t && typeof t === "object") {
      Object.keys(TOUCH_RANGE).forEach(function (k) {
        var r = TOUCH_RANGE[k];
        if (isNum(t[k])) settings.touch[k] = clamp(Math.trunc(t[k]), r[0], r[1]);
      });
    }
    if (T.isThemeName(data.theme)) settings.theme = data.theme;
    settings.custom_theme = T.sanitizeCustom(data.custom_theme);
    ["fx_particles", "fx_combo", "fx_perfect", "bgm_on", "haptic", "wakeLock", "leftHanded", "hardDropGuard", "swipeHardDrop"].forEach(function (k) {
      if (k in data) settings[k] = !!data[k];
    });
    if (isNum(data.btnScale)) settings.btnScale = (data.btnScale <= 0.92 ? 0.85 : (data.btnScale >= 1.08 ? 1.15 : 1.0));
    settings.touchControls = NT.Layout.sanitizeTouchControls(data.touchControls);
    if (typeof data.osNotify === "boolean") settings.osNotify = data.osNotify;
    [["bgm_volume", "bgm_volume"], ["sfx_volume", "sfx_volume"]].forEach(function (p) {
      var v = data[p[0]];
      if (isNum(v)) settings[p[1]] = clamp(Math.trunc(v), 0, 100);
    });
    settings.multi_rules = NT.sanitizeRules(data.multi_rules);
    var cr = data.custom_rules;
    if (cr && typeof cr === "object" && !Array.isArray(cr)) settings.custom_rules = NT.sanitizeRules(cr);
    if (typeof data.nickname === "string" && data.nickname.trim()) {
      settings.nickname = Array.from(data.nickname.trim()).slice(0, 20).join("");
    }
    settings.bg_opts = sanitizeBgOpts(data.bg_opts);
  }

  function saveSettings() {
    var data = Object.assign({}, rawSettings, {
      keys: settings.keys,
      level_mode: settings.level_mode,
      sound: settings.sound,
      theme: settings.theme,
      custom_theme: settings.custom_theme,
      fx_particles: settings.fx_particles,
      fx_combo: settings.fx_combo,
      fx_perfect: settings.fx_perfect,
      bgm_on: settings.bgm_on,
      bgm_volume: settings.bgm_volume,
      sfx_volume: settings.sfx_volume,
      sensitivity: settings.sensitivity,
      touch: settings.touch,
      nickname: settings.nickname,
      multi_rules: settings.multi_rules,
      custom_rules: settings.custom_rules,
      haptic: settings.haptic,
      wakeLock: settings.wakeLock,
      leftHanded: settings.leftHanded,
      btnScale: settings.btnScale,
      touchControls: settings.touchControls,
      osNotify: !!settings.osNotify,
      hardDropGuard: settings.hardDropGuard,
      swipeHardDrop: settings.swipeHardDrop,
      bg_opts: sanitizeBgOpts(settings.bg_opts)
    });
    if (store.set("settings", data)) rawSettings = data;
  }

  // ==========================================================
  // Mobile UX helpers: Haptic, Wake Lock, Left-Handed Layout
  // ==========================================================
  var HAPTIC_MAP = {
    hard_drop: 12,
    clear: 20,
    special: [18, 25, 28],
    attack_in: [35, 30, 35],
    gameover: 60
  };
  function haptic(kind) {
    if (!settings.haptic) return;
    try {
      if (global.navigator && typeof global.navigator.vibrate === "function") {
        var pat = HAPTIC_MAP[kind];
        if (pat) global.navigator.vibrate(pat);
      }
    } catch (e) { /* unsupported on iOS etc. */ }
  }
  NT.haptic = haptic;

  var wakeSentinel = null, wakeWanted = false;
  var WakeLock = {
    acquire: function () {
      wakeWanted = true;
      if (!settings.wakeLock) return;
      try {
        if (global.navigator && global.navigator.wakeLock && typeof global.navigator.wakeLock.request === "function") {
          if (wakeSentinel) return;
          global.navigator.wakeLock.request("screen").then(function (s) {
            wakeSentinel = s;
            s.addEventListener("release", function () { if (wakeSentinel === s) wakeSentinel = null; });
          }).catch(function () { /* ignore permission/battery denials */ });
        }
      } catch (e) { /* ignore */ }
    },
    release: function () {
      wakeWanted = false;
      try {
        if (wakeSentinel) { var s = wakeSentinel; wakeSentinel = null; s.release().catch(function () {}); }
      } catch (e) { /* ignore */ }
    }
  };
  if (doc && doc.addEventListener) {
    doc.addEventListener("visibilitychange", function () {
      if (!doc.hidden && wakeWanted && settings.wakeLock) WakeLock.acquire();
    });
  }
  NT.WakeLock = WakeLock;

  function applyLayoutPrefs() {
    var topEl = doc.getElementById("top");
    if (topEl) topEl.classList.toggle("left-handed", !!settings.leftHanded);
    var vh = global.innerHeight || 640;
    var bs = (settings && settings.btnScale) || 1.0;
    var isFine = false;
    try { isFine = !!(global.matchMedia && global.matchMedia("(pointer: fine)").matches && (navigator.maxTouchPoints || 0) === 0); } catch (e) {}
    var showCtl = NT.Layout.shouldShowControls((settings && settings.touchControls) || "auto", isFine);
    if (el.app && el.app.classList) el.app.classList.toggle("no-controls", !showCtl);
    var ctlH = NT.Layout.computeControlHeight(vh, bs, showCtl);
    doc.documentElement.style.setProperty("--ctl-h", ctlH + "px");
    if (el && el.top && el.board) layout();
  }

  // ==========================================================
  // Records / stats / achievements + effects + audio
  // ==========================================================
  var scores = new S.ScoreStore(storage);
  var stats = new S.StatsStore(storage);
  var sprint = new S.SprintStore(storage);
  var ach = new S.AchievementStore(storage);
  var ACHS = S.ACHIEVEMENTS;
  var fx = new NT.EffectsManager();

  function syncFxFlags() {
    fx.particles_on = settings.fx_particles;
    fx.combo_on = settings.fx_combo;
    fx.perfect_on = settings.fx_perfect;
  }

  function A() { return NT.Audio || null; }
  function play(name, combo) {
    var a = A();
    if (a && a.play) a.play(name, combo >= 1 ? combo : 0);
  }
  var curTrack = null;
  /** AudioManager.set_track: "menu" / "game" / null (off) */
  function setTrack(track) {
    curTrack = track;
    var a = A();
    if (!a) return;
    if (track) { if (a.startBgm) a.startBgm(track); }
    else if (a.stopBgm) a.stopBgm();
  }
  function syncAudio() {
    var a = A();
    if (!a) return;
    if (a.setSfxVolume) a.setSfxVolume(settings.sfx_volume);
    if (a.setBgmVolume) a.setBgmVolume(settings.bgm_volume);
    if (a.setSfxOn) a.setSfxOn(settings.sound);
    if (a.setBgmOn) a.setBgmOn(settings.bgm_on);
  }

  // ==========================================================
  // Theme / background image
  // ==========================================================
  var bgImg = null;         // decoded background image (settings > 배경화면)
  var bgCanvas = null;      // fitted board canvas or "screen" sentinel
  var bgThumbB64 = "";      // 120x240 JPEG Base64 thumbnail for sharing
  var bgViewW = 0, bgViewH = 0;

  function applyTheme() {
    th = T.buildTheme(settings.theme, settings.custom_theme);
    T.clearCache();
    var s = doc.documentElement.style;
    s.setProperty("--bg", th.C_BG);
    s.setProperty("--panel", th.C_PANEL);
    s.setProperty("--btn", th.C_BTN);
    s.setProperty("--grid", th.C_GRID);
    s.setProperty("--text", th.C_TEXT);
    s.setProperty("--cyan", th.C_CYAN);
    s.setProperty("--pink", th.C_PINK);
    s.setProperty("--dim", mix(th.C_TEXT, th.C_PANEL, 0.45));
    s.setProperty("--dim2", mix(th.C_TEXT, th.C_PANEL, 0.55));
    var meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", th.C_PANEL);
    if (bgImg) rebuildBackground();
    dirty = true;
    if (el && el.board) { draw(); drawSpec(); }
  }

  function encodeBgThumb() {
    if (!bgImg || !settings.bg_opts || !settings.bg_opts.share_bg) return "";
    try {
      var cv = doc.createElement("canvas");
      cv.width = 120; cv.height = 240;
      renderBgCanvas(cv.getContext("2d"), bgImg, 120, 240, settings.bg_opts, th.C_BG);
      var quals = [0.55, 0.42, 0.30];
      for (var i = 0; i < quals.length; i++) {
        var url = cv.toDataURL("image/jpeg", quals[i]);
        var idx = url.indexOf("base64,");
        if (idx >= 0) {
          var b64 = url.slice(idx + 7);
          if (b64.length <= 24576) return b64;
        }
      }
    } catch (e) { /* ignore */ }
    return "";
  }

  function syncShareBg() {
    bgThumbB64 = encodeBgThumb();
    if (NT.UI) NT.UI.bgThumbB64 = bgThumbB64;
    emit("bgchange", bgThumbB64);
  }

  function rebuildBackground() {
    bgCanvas = null;
    settings.bg_opts = sanitizeBgOpts(settings.bg_opts);
    var bgLayer = doc.getElementById("bgLayer");
    if (!bgImg) {
      doc.body.classList.remove("bg-screen");
      if (bgLayer) bgLayer.style.display = "none";
      syncShareBg();
      return;
    }
    var opts = settings.bg_opts;
    if (opts.scope === "screen") {
      doc.body.classList.add("bg-screen");
      if (bgLayer) {
        bgLayer.style.display = "block";
        bgViewW = global.innerWidth || 360;
        bgViewH = global.innerHeight || 640;
        var pw = Math.max(1, Math.round(bgViewW * dpr));
        var ph = Math.max(1, Math.round(bgViewH * dpr));
        if (bgLayer.width !== pw) bgLayer.width = pw;
        if (bgLayer.height !== ph) bgLayer.height = ph;
        renderBgCanvas(bgLayer.getContext("2d"), bgImg, pw, ph, opts, th.C_BG);
      }
      bgCanvas = "screen";
    } else {
      doc.body.classList.remove("bg-screen");
      if (bgLayer) bgLayer.style.display = "none";
      var w = W * cell, h = H * cell;
      var cv = doc.createElement("canvas");
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      renderBgCanvas(cv.getContext("2d"), bgImg, cv.width, cv.height, opts, th.C_BG);
      bgCanvas = cv;
    }
    syncShareBg();
  }

  function loadBackground(dataUrl, done) {
    var img = new Image();
    img.onload = function () {
      bgImg = img;
      rebuildBackground();
      dirty = true;
      if (screen === "settings" && pages && pages.buildSettings) pages.buildSettings();
      if (done) done(true);
    };
    img.onerror = function () { if (done) done(false); };
    img.src = dataUrl;
  }

  /** file -> downscaled JPEG data URL (960x1280 q0.82 -> fallback 640x960 q0.65) */
  function importBackground(file, done) {
    if (!file) return;
    var url;
    try { url = URL.createObjectURL(file); } catch (e) { done(false); return; }
    var img = new Image();
    img.onload = function () {
      try {
        function renderFit(maxW, maxH, qual) {
          var sc = Math.min(1, maxW / img.width, maxH / img.height);
          var cv = doc.createElement("canvas");
          cv.width = Math.max(1, Math.round(img.width * sc));
          cv.height = Math.max(1, Math.round(img.height * sc));
          var cg = cv.getContext("2d");
          cg.fillStyle = "#0F1016";
          cg.fillRect(0, 0, cv.width, cv.height);
          cg.drawImage(img, 0, 0, cv.width, cv.height);
          return cv.toDataURL("image/jpeg", qual);
        }
        var data = renderFit(960, 1280, 0.82);
        var ok = store.set("bg", data);
        if (!ok) {
          var smallData = renderFit(640, 960, 0.65);
          ok = store.set("bg", smallData);
          if (ok) data = smallData;
        }
        URL.revokeObjectURL(url);
        loadBackground(data, function (loaded) { done(loaded, ok); });
      } catch (e) { done(false); }
    };
    img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } done(false); };
    img.src = url;
  }

  // ==========================================================
  // DOM
  // ==========================================================
  function $(id) { return doc.getElementById(id); }
  var el = {};
  ["app", "top", "boardWrap", "board", "fxCv", "side", "spec", "specCv", "specName", "specPrev", "specNext",
   "pv", "nextBox", "holdBox", "nextCv", "holdCv", "statsBox", "vMode", "vScore", "vBest", "vLines", "vLevel",
   "vTime", "vApm", "mini", "kBest", "kLevel", "bTarget", "bSurrender", "mMulti", "mAiVs", "mInstall", "specEmotes", "pauseTitle", "oWatch",
   "bHold", "bSoft", "bCcw", "bPause", "status", "controls", "bLeft", "bRot", "bRight",
   "pgMenu", "pgPause", "pgOver", "pgSettings", "pgView", "settingsBody", "viewBody", "vTitle", "vBack",
   "menuSub", "menuBest", "mClassic", "mLevel", "mSprint", "mCheese", "mUltra", "mPuyo", "mSwap", "mFusion", "mStats", "mAch", "mTheme",
   "mSettings", "mNotes", "pResume", "pRestart", "pMenu", "pauseInfo", "oResult", "oReplay", "oAgain", "oMenu", "overInfo", "overTitle",
   "sBack", "bgFile"].forEach(function (id) { el[id] = $(id); });

  var ctx = el.board.getContext("2d");
  var fctx = el.fxCv.getContext("2d");
  var nctx = el.nextCv.getContext("2d");
  var hctx = el.holdCv.getContext("2d");
  var sctx = el.specCv.getContext("2d");

  // ==========================================================
  // State
  // ==========================================================
  var runner = null;
  var screen = "menu";             // menu / game / settings / stats / results / achievements / themes
  var dirty = true;
  var cell = 24, mcell = 14, scell = 10, dpr = 1;
  var listeners = {};
  var overTimer = null;
  var lastStatus = null, lastScore = null, lastLines = null, lastLevel = null, lastBest = null;
  var lastTime = null, lastApm = null, lastMode = null;
  var fxShown = false;

  // per-game bookkeeping (tetris.py restart / finalize_game)
  var finalized = true, hadPlay = false, scoreRecorded = false, lastRank = null, lastSummary = null;
  var baseMetrics = S.metricsFromStats(stats);
  var achTimer = 0;

  function now() { return global.performance.now(); }
  function emit(name, a, b) {
    (listeners[name] || []).forEach(function (fn) { try { fn(a, b); } catch (e) { console.error(e); } });
  }
  function ended() { return !!(runner && (runner.game_over || runner.finished)); }

  // ==========================================================
  // Drawing (draw_cell / draw_board / draw_mini_piece / draw_gameover)
  // ==========================================================
  var spec = {
    visible: false,
    data: null,          // parsed snapshot (NT.parseBoard) - score is never displayed
    name: "",
    bgImg: null,
    onPrev: null,
    onNext: null,
    show: function (on) {
      spec.visible = !!on;
      el.app.classList.toggle("spec-on", spec.visible);
      layout();
    },
    setBg: function (img) {
      spec.bgImg = img || null;
    },
    set: function (data, name, idx, total) {
      spec.data = data ? NT.parseBoard(data) : null;
      if (name !== undefined) {
        spec.name = name || "";
        var label = spec.name || "👁 상대 화면";
        if (total) label += " (" + idx + "/" + total + ")";
        el.specName.textContent = label;
      }
      drawSpec();
    },
    draw: function () { drawSpec(); }
  };

  var R = NT.createUIRenderer({
    T: T, el: el, doc: doc,
    ctx: ctx, nctx: nctx, hctx: hctx, fctx: fctx, sctx: sctx,
    num: num, ended: ended, cellColor: cellColor,
    scores: scores, sprint: sprint, stats: stats, fx: fx,
    settings: settings, spec: spec, layout: layout,
    getCell: function () { return cell; },
    getMcell: function () { return mcell; },
    getScell: function () { return scell; },
    getDpr: function () { return dpr; },
    getTh: function () { return th; },
    getRunner: function () { return runner; },
    getLastSummary: function () { return lastSummary; },
    getLastRank: function () { return lastRank; },
    getBgCanvas: function () { return bgCanvas; },
    getFxShown: function () { return fxShown; },
    setFxShown: function (v) { fxShown = v; },
    getFxLastT: function () { return fxLastT; },
    setFxLastT: function (v) { fxLastT = v; },
    getFxRaf: function () { return fxRaf; },
    setFxRaf: function (v) { fxRaf = v; },
    getLastKey: function () { return lastKey; },
    setLastKey: function (v) { lastKey = v; },
    getScreen: function () { return screen; },
    setDirty: function (v) { dirty = v; }
  });
  function drawCell(g, x1, y1, x2, y2, color) { return R.drawCell(g, x1, y1, x2, y2, color); }
  function drawBoard() { return R.drawBoard(); }
  function drawPreviews() { return R.drawPreviews(); }
  function fxFrame(t) { return R.fxFrame(t); }
  function drawSpec() { return R.drawSpec(); }
  function spectating() { return !!(runner && runner.spectating); }

  function updateTimeLabel() {
    if (!runner) return;
    var ms = runner.ms(), mins = ms / 60000;
    var apm = mins > 0.05 ? runner.core.stats.actions / mins : 0;
    var t = runner.mode === "ultra" ? NT.fmtTime(Math.max(0, (NT.ULTRA_MS || 120000) - ms)) : NT.fmtTime(ms);
    if (t !== lastTime) { el.vTime.textContent = t; lastTime = t; }
    var a = String(Math.round(apm));
    if (a !== lastApm) { el.vApm.textContent = a; lastApm = a; }
  }

  function updateLabels() {
    if (!runner) return;
    var core = runner.core, mode = runner.mode;
    var specMode = spectating();
    var score = specMode ? "-" : num(core.score);
    if (score !== lastScore) { el.vScore.textContent = score; lastScore = score; }
    var title = mode === "sprint" ? "SPRINT" : mode === "cheese" ? "CHEESE" : mode === "ultra" ? "ULTRA" : mode === "multi" ? "VERSUS" : "TETRIS";
    if (title !== lastMode) { el.vMode.textContent = title; lastMode = title; }
    var best, lines;
    if (mode === "sprint") {
      var b = sprint.best_ms();
      best = b ? NT.fmtTime(b) : "--";
      lines = Math.min(core.lines, SPRINT_LINES) + " / " + SPRINT_LINES;
    } else if (mode === "cheese") {
      var cb = stats.totals("cheese").best_time_ms;
      best = cb ? NT.fmtTime(cb) : "--";
      lines = "🧀 " + core.cheese_cleared + "/" + (NT.CHEESE_LINES || 18);
    } else if (mode === "ultra") {
      best = num(Math.max(stats.totals("ultra").best_score || 0, core.score));
      lines = String(core.lines);
    } else if (mode === "multi") {
      best = runner.alive_text || "-";          // tetris.py: ALIVE n/m  |  LINES n  |  ATK n
      lines = specMode ? "-" : String(core.lines);
    } else {
      best = num(Math.max(scores.best(), core.score));
      lines = String(core.lines);
    }
    if (best !== lastBest) { el.vBest.textContent = best; lastBest = best; }
    if (lines !== lastLines) { el.vLines.textContent = lines; lastLines = lines; }
    var lv = specMode ? "-" : mode === "multi" ? String(core.stats.attack) : runner.level_mode ? String(core.current_level()) : "-";
    if (lv !== lastLevel) { el.vLevel.textContent = lv; lastLevel = lv; }
    var kb = mode === "multi" ? "ALIVE" : "BEST", kl = mode === "multi" ? "ATK" : "LEVEL";
    if (el.kBest.textContent !== kb) el.kBest.textContent = kb;
    if (el.kLevel.textContent !== kl) el.kLevel.textContent = kl;
    var st = runner.status || (runner.started && !ended() ? (runner.idle_text || "게임 진행 중") : "");
    if (st !== lastStatus) { el.status.textContent = st; lastStatus = st; }
    el.bHold.style.opacity = core.hold_used ? "0.45" : "1";
    updateTimeLabel();
  }

  function draw() {
    drawBoard();
    drawPreviews();
    updateLabels();
  }

  // ==========================================================
  // Layout (cell size from the viewport)
  // ==========================================================
  function sizeCanvas(cv, w, h) {
    cv.style.width = w + "px";
    cv.style.height = h + "px";
    var pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (cv.width !== pw) cv.width = pw;
    if (cv.height !== ph) cv.height = ph;
  }

  function layout() {
    var oldCell = cell, oldDpr = dpr;
    dpr = Math.min(3, global.devicePixelRatio || 1);
    var vh = global.innerHeight;
    var bs = (settings && settings.btnScale) || 1.0;
    var ctlH = Math.round(clamp(vh * 0.11 * bs, 54, 132));
    doc.documentElement.style.setProperty("--ctl-h", ctlH + "px");

    var tw = el.top.clientWidth, thh = el.top.clientHeight;
    var lay = NT.Layout.computeBoardLayout({ tw: tw, thh: thh, W: W, H: H, specVisible: spec.visible });
    cell = lay.cell;
    var bw = lay.bw, bh = lay.bh;
    sizeCanvas(el.board, bw, bh);
    sizeCanvas(el.fxCv, bw, bh);
    fxShown = true;

    var wide = lay.wide, sideW = lay.sideW, colW = lay.colW, sideH = lay.sideH;
    el.side.classList.toggle("wide", wide);
    if (wide) doc.documentElement.style.setProperty("--colw", colW + "px");
    el.side.style.width = sideW + "px";
    el.side.style.maxHeight = thh + "px";
    var inner = lay.inner;                                // panel border + padding

    var m = Math.floor(Math.min(cell * 0.8, inner / 4.6));
    var s = Math.floor(Math.min((colW - 16) / W, (sideH - 50) / H));
    for (var guard = 0; guard < 60; guard++) {
      if (spec.visible) sizeCanvas(el.specCv, s * W, s * H);
      sizeCanvas(el.nextCv, inner, Math.round(m * 2.6) * NT.NEXT_COUNT);
      sizeCanvas(el.holdCv, inner, Math.round(m * 2.6));
      if (el.side.scrollHeight <= sideH + 1 || m <= 6) break;
      if (spec.visible && s > 6 && (s >= m || guard % 2)) s--;
      else m--;
    }
    mcell = m;
    scell = s;
    var screenResize = !!(bgImg && settings.bg_opts && settings.bg_opts.scope === "screen" &&
                          (bgViewW !== global.innerWidth || bgViewH !== global.innerHeight));
    if (oldCell !== cell || oldDpr !== dpr || !bgCanvas || screenResize) rebuildBackground();
    dirty = true;
    draw();
    drawSpec();
  }

  var layoutQueued = false;
  function queueLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    global.requestAnimationFrame(function () { layoutQueued = false; layout(); });
  }

  // ==========================================================
  // Results bookkeeping (record_score / check_achievements / finalize_game)
  // ==========================================================
  /** classic score -> TOP 5 (once per game; sprint scores never mix in) */
  function recordScore() {
    if (!runner || runner.mode !== "classic") return;
    if (scoreRecorded || runner.core.score <= 0) return;
    scoreRecorded = true;
    lastRank = scores.add(runner.core.score, S.today());
  }

  function checkAchievements() {
    if (!runner || finalized) return;
    var m = S.combineMetrics(baseMetrics, S.sessionMetrics(runner.core, runner.mode, runner.ms()));
    var nw = ach.evaluate(m);
    nw.forEach(function (a) { fx.toast(a[1], a[2]); play("achieve"); });
  }

  /** save the game's result to stats / sprint records / achievements (once per game) */
  function finalizeGame(outcome) {
    if (!runner || finalized || !hadPlay) return null;
    var c = runner.core;
    finalized = true;
    var pieces = c.stats.pieces.reduce(function (a, b) { return a + b; }, 0);
    if (outcome === "aborted" && pieces === 0) return null;
    runner.clock.stop();
    var timeMs = runner.ms();
    var mins = Math.max(timeMs / 60000, 1e-6);
    var st = Object.assign({}, c.stats);
    st.pieces = c.stats.pieces.slice();
    var summary = {
      mode: runner.mode, outcome: outcome, date: S.nowStamp(),
      time_ms: timeMs, score: c.score, lines: c.lines, level: c.current_level(),
      apm: st.actions / mins, ppm: c.lines / mins,
      stats: st, pieces_total: pieces, cheese_cleared: c.cheese_cleared || 0, record: null, replay: null, new_ach: []
    };
    try {
      emit("finalize", summary, runner);          // stage 3: replay saving sets summary.replay
      if (outcome === "cleared" && runner.mode === "sprint") {
        summary.record = sprint.add({ time_ms: timeMs, date: summary.date, apm: S.round1(summary.apm),
                                      lines: c.lines, pieces: pieces, replay: summary.replay });
      }
      stats.add_game(summary);
      var nw = ach.evaluate(S.metricsFromStats(stats));
      summary.new_ach = nw.map(function (a) { return a[1]; });
      nw.forEach(function (a) { fx.toast(a[1], a[2]); });
      if (nw.length) play("achieve");
      baseMetrics = S.metricsFromStats(stats);
    } catch (e) {
      console.warn("[경고] 결과 저장 중 오류 (게임은 계속됩니다): " + e);
    }
    lastSummary = summary;
    emit("summary", summary, runner);
    return summary;
  }

  // ==========================================================
  // Game control
  // ==========================================================
  var pendingCombo = 0;
  function hookRunner(r) {
    r.on("change", function () { dirty = true; });
    r.on("paused", function () { if (screen === "game") showPage("pgPause"); fillPause(); });
    r.on("started", function () { hadPlay = true; emit("started", r); });
    r.on("outcome", function (o) {
      // after_lock: sound -> effects -> achievements
      play(NT.outcomeSound(o), o.combo >= 1 ? o.combo : 0);
      fx.on_outcome(o, cell, th);
      if (o.pc || o.tspin || o.cleared >= 4) haptic("special");
      else if (o.cleared > 0) haptic("clear");
      if (o.game_over) haptic("gameover");
      checkAchievements();
      emit("outcome", o, r);
    });
    r.on("sound", function (name) {
      if (name === "rotate" || name === "hold" || name === "garbage" || name === "attack") play(name);
      emit("sound", name, r);
    });
    r.on("gameover", function () { if (r === runner) onGameOver(); emit("gameover", r); });
    r.on("finished", function () { if (r === runner) onSprintFinished(); emit("finished", r); });
    r.on("record", function (ms, code) { emit("record", ms, code); });
  }

  function scheduleResults(delay) {
    clearTimeout(overTimer);
    overTimer = setTimeout(showLastResults, delay);
  }

  /** end_game (classic game over / sprint failed) */
  function onGameOver() {
    recordScore();
    finalizeGame("gameover");
    if (runner.mode === "multi") {
      play("gameover");
      setTrack(null);
      dirty = true;
      return;                                   // stage 4 shows its own result
    }
    if (runner.mode === "sprint") {
      runner.status = "실패! " + Math.min(runner.core.lines, SPRINT_LINES) + "/" + SPRINT_LINES + "줄";
    } else {
      runner.status = lastRank === 0 ? "게임 오버! 🎉 신기록!" : "게임 오버!";
    }
    play("gameover");
    setTrack(null);
    dirty = true;
    scheduleResults(1500);
  }

  /** finish_sprint (40 lines) */
  function onSprintFinished() {
    var summary = finalizeGame("cleared");
    var t = summary ? summary.time_ms : runner.ms();
    var kind = summary ? summary.record : null;
    if (runner.mode === "ultra") {
      runner.status = "⏱ 2분 울트라 종료!  " + num(runner.core.score) + " 점";
      play("levelup");
    } else if (kind) {
      runner.status = "🎉 NEW RECORD!  " + NT.fmtTime(t);
      fx.record(cell, th);
      play("record");
    } else {
      runner.status = (runner.mode === "cheese" ? "🧀 치즈 클리어!  " : "완주!  ") + NT.fmtTime(t);
      play("levelup");
    }
    setTrack(null);
    dirty = true;
    scheduleResults(kind ? 3200 : 1600);
  }

  function startGame(opts) {
    opts = opts || {};
    clearTimeout(overTimer);
    if (runner) {
      recordScore();                 // the unfinished game's score still counts (classic only)
      finalizeGame("aborted");
      emit("abort", runner);
    }
    runner = new NT.GameRunner({
      mode: opts.mode || "classic",
      seed: opts.seed,
      levelMode: settings.level_mode,
      sens: settings.sensitivity,
      rules: opts.rules,
      limits: opts.limits,
      now: now()
    });
    hookRunner(runner);
    finalized = false; hadPlay = false; scoreRecorded = false; lastRank = null; lastSummary = null;
    baseMetrics = S.metricsFromStats(stats);
    fx.clear();
    lastStatus = lastScore = lastLines = lastLevel = lastBest = lastTime = lastApm = lastMode = null;
    emit("newgame", runner);
    gotoGame();
    runner.start_game(now());
    dirty = true;
    return runner;
  }

  function gameInProgress(mode) {
    return runner && (!mode || runner.mode === mode) && runner.started && !ended();
  }

  /** start_mode: resume the same mode if a game is in progress, else a new game */
  function startMode(mode) {
    if (gameInProgress(mode)) {
      gotoGame();
      if (runner.paused) { showPage("pgPause"); fillPause(); }
      return;
    }
    startGame({ mode: mode });
  }

  function gotoGame() {
    WakeLock.acquire();
    clearTimeout(overTimer);
    screen = "game";
    hidePages();
    setTrack(ended() ? null : "game");
    fxShown = true;
    queueLayout();
  }

  function resumeGame() {
    if (!runner) return;
    hidePages();
    screen = "game";
    if (runner.paused || !runner.started) runner.start_game(now());
    dirty = true;
  }

  function leaveGame() {
    clearTimeout(overTimer);
    if (!runner) return;
    if (runner.mode === "multi") runner.releaseAll();     // a versus game never pauses (tetris.py pause())
    else runner.leave_screen(now());
  }

  /** the game screen's ☰ menu (tetris.py go_menu): multiplayer leaves the match / room first */
  function gameMenu() {
    if (NT.UI.onGameMenu) NT.UI.onGameMenu();
    goMenu();
  }

  function goMenu() {
    if (NT.UI && typeof NT.UI.onLeaveSpecStage === "function") NT.UI.onLeaveSpecStage();
    WakeLock.release();
    if (screen === "game") leaveGame();
    clearTimeout(overTimer);
    screen = "menu";
    refreshMenu();
    showPage("pgMenu");
    setTrack("menu");
  }

  function fillPause() {
    if (!runner) return;
    var core = runner.core;
    el.pauseTitle.textContent = "PAUSED";
    el.pRestart.style.display = "";
    el.pMenu.textContent = "☰ 메뉴";
    el.pauseInfo.innerHTML = resRows([
      ["SCORE", num(core.score)],
      ["LINES", runner.mode === "sprint" ? Math.min(core.lines, SPRINT_LINES) + " / " + SPRINT_LINES : core.lines],
      ["LEVEL", runner.level_mode ? core.current_level() : "-"],
      ["TIME", NT.fmtTime(runner.ms())]
    ]);
  }

  /** versus: Ⅱ / Esc show this instead of pausing (the match goes on; ☰ = leave = eliminated) */
  function showMatchCard() {
    if (!runner) return;
    var core = runner.core;
    el.pauseTitle.textContent = "VERSUS";
    el.pauseInfo.innerHTML = resRows([
      ["ALIVE", esc(runner.alive_text || "-")],
      ["LINES", core.lines],
      ["ATK", core.stats.attack],
      ["TIME", NT.fmtTime(runner.ms())]
    ]) + '<span class="warn">대전은 멈추지 않아요. 지금 나가면 탈락(패배) 처리돼요.</span>';
    el.pRestart.style.display = "none";
    el.pMenu.textContent = "☰ 나가기 (탈락 처리)";
    showPage("pgPause");
  }

  function resRows(rows) {
    return rows.map(function (r) {
      return '<span class="k">' + r[0] + '</span><span class="v">' + r[1] + "</span>";
    }).join("");
  }

  /** small post-game card (Ⅱ / board tap after the game ended) */
  function showOverCard() {
    if (!runner || !ended()) return;
    clearTimeout(overTimer);
    if (spectating()) {                         // a spectator was never a player: no ELIMINATED / result
      el.overTitle.textContent = runner.spec_title || "👁 관전 중";
      el.overTitle.style.color = runner.spec_dead ? "var(--pink)" : "var(--cyan)";
      el.overInfo.innerHTML = resRows([["보는 중", esc(spec.name || "-")], ["ALIVE", esc(runner.alive_text || "-")]]);
      el.oAgain.style.display = "none";
      el.oResult.style.display = "none";
      el.oReplay.style.display = "none";
      el.oWatch.style.display = "";
      showPage("pgOver");
      return;
    }
    el.oAgain.style.display = "";
    var core = runner.core, ms = lastSummary ? lastSummary.time_ms : runner.ms(), mins = ms / 60000;
    var sprintMode = runner.mode === "sprint", cheeseMode = runner.mode === "cheese",
        ultraMode = runner.mode === "ultra", multi = runner.mode === "multi";
    var mr = multi ? runner.match_result : null;
    el.overTitle.textContent = multi ? (mr && mr.won ? "VICTORY!" : "ELIMINATED")
      : sprintMode ? (core.finished ? "SPRINT CLEAR!" : "SPRINT FAILED")
      : cheeseMode ? (core.finished ? "CHEESE CLEAR!" : "CHEESE FAILED")
      : ultraMode ? (core.finished ? "ULTRA FINISH!" : "ULTRA OVER")
      : "GAME OVER";
    el.overTitle.style.color = ((sprintMode || cheeseMode || ultraMode) && core.finished) || (mr && mr.won) ? "var(--cyan)" : "var(--pink)";
    el.overInfo.innerHTML = resRows([
      multi ? ["순위", esc(mr && mr.text ? mr.text : "결과 대기 중...")] : ["SCORE", num(core.score)],
      ["LINES", core.lines],
      multi ? ["ATK", core.stats.attack] : ["LEVEL", runner.level_mode ? core.current_level() : "-"],
      ["TIME", NT.fmtTime(ms)],
      ["APM", mins > 0.05 ? Math.round(core.stats.actions / mins) : 0]
    ]);
    el.oAgain.textContent = multi ? "대기실로 (다음 판)" : "다시 하기";
    el.oWatch.style.display = multi && spec.visible ? "" : "none";
    el.oResult.style.display = lastSummary ? "" : "none";
    el.oReplay.style.display = lastSummary && lastSummary.replay && NT.UI.openReplay ? "" : "none";
    showPage("pgOver");
  }

  // ==========================================================
  // Pages
  // ==========================================================
  var PAGES = ["pgMenu", "pgPause", "pgOver", "pgSettings", "pgView"];
  function hidePages() {
    PAGES.forEach(function (p) { el[p].classList.remove("show"); });
    doc.body.classList.remove("on-page");
  }
  function showPage(id) {
    hidePages();
    el[id].classList.add("show");
    if (id !== "pgPause") doc.body.classList.add("on-page");
    if (id === "pgView" || id === "pgSettings" || id === "pgMenu") el[id].scrollTop = 0;
  }

  function setBtnTitle(btnEl, text) {
    if (!btnEl) return;
    var t = btnEl.querySelector && btnEl.querySelector(".mTitle");
    if (t) t.textContent = text;
    else btnEl.textContent = text;
  }

  function refreshMenu() {
    setBtnTitle(el.mClassic, "일반 모드" + (gameInProgress("classic") ? " (이어하기)" : ""));
    setBtnTitle(el.mSprint, "스프린트 (40줄)" + (gameInProgress("sprint") ? " (이어하기)" : ""));
    setBtnTitle(el.mCheese, "🧀 치즈 (18줄)" + (gameInProgress("cheese") ? " (이어하기)" : ""));
    setBtnTitle(el.mUltra, "⏱ 2분 울트라" + (gameInProgress("ultra") ? " (이어하기)" : ""));
    setBtnTitle(el.mLevel, "레벨업 모드: " + (settings.level_mode ? "ON" : "OFF"));
    el.menuSub.textContent = "v" + NT.VERSION + " · " + (settings.level_mode
      ? "레벨업 모드: 줄을 지울수록 빨라져요." : "클래식 모드: 속도 고정.");
    var best = sprint.best_ms();
    el.menuBest.textContent = "BEST " + num(scores.best()) + "   |   SPRINT " + (best ? NT.fmtTime(best) : "--") +
      "   |   🏆 " + ach.count() + "/" + ACHS.length;
  }

  function setLevelMode(on) {
    settings.level_mode = !!on;
    if (runner) runner.setLevelMode(settings.level_mode);
    saveSettings();
    refreshMenu();
  }

  // ---------------- generic page builder helpers ----------------
  function mk(tag, cls, txt, parent) {
    var d = doc.createElement(tag);
    if (cls) d.className = cls;
    if (txt !== undefined && txt !== null) d.textContent = txt;
    if (parent) parent.appendChild(d);
    return d;
  }
  function section(parent, t) { return mk("div", "sec", t, parent); }
  function kvRows(parent, rows, small) {
    var g = mk("div", "kv" + (small ? " small" : ""), null, parent);
    rows.forEach(function (r) {
      mk("span", "k", r[0], g);
      mk("span", "v", String(r[1]), g);
    });
    return g;
  }
  function plain(parent, t) { return mk("div", "plain", t, parent); }
  function pieceBars(parent, counts) {
    var top = Math.max.apply(null, counts.concat([0])) || 1;
    counts.forEach(function (n, i) {
      var row = mk("div", "pbar", null, parent);
      var nm = mk("span", "pn", NT.PIECE_NAMES[i], row);
      nm.style.color = th.COLORS[i];
      var bar = mk("span", "pt", null, row);
      var f = mk("span", "pf", null, bar);
      f.style.width = (n / top * 100) + "%";
      f.style.background = th.COLORS[i];
      mk("span", "pc", num(n), row);
    });
  }
  function btn(parent, label, fn, cls) {
    var b = mk("button", "btn" + (cls ? " " + cls : ""), label, parent);
    b.addEventListener("click", fn);
    return b;
  }

  var viewBack = null;
  /** open_page for the generic view page */
  function openView(name, title, backText, backFn) {
    if (NT.UI && typeof NT.UI.onLeaveSpecStage === "function") NT.UI.onLeaveSpecStage();
    if (screen === "game") leaveGame();
    clearTimeout(overTimer);
    screen = name;
    el.vTitle.textContent = title;
    el.vBack.textContent = backText || "← 메뉴";
    viewBack = backFn || goMenu;
    el.viewBody.innerHTML = "";
    showPage("pgView");
    setTrack("menu");
    return el.viewBody;
  }

  // ---------------- subpages module (ui_pages_v5.8.js) ----------------
  var pages = NT.createUIPages({
    doc: doc, el: el, T: T, S: S,
    W: W, SPRINT_LINES: SPRINT_LINES, ACT: ACT,
    THEMES: THEMES, CUSTOM_NAME: CUSTOM_NAME, DEFAULT_THEME: DEFAULT_THEME,
    ACHS: ACHS, TOUCH_DEFAULT: TOUCH_DEFAULT, TOUCH_RANGE: TOUCH_RANGE,
    mk: mk, section: section, kvRows: kvRows, plain: plain,
    pieceBars: pieceBars, btn: btn, openView: openView,
    num: num, clamp: clamp, now: now, layout: layout,
    settings: settings, saveSettings: saveSettings,
    scores: scores, stats: stats, sprint: sprint, ach: ach,
    A: A, play: play, setTrack: setTrack, syncFxFlags: syncFxFlags,
    haptic: haptic, WakeLock: WakeLock, applyLayoutPrefs: applyLayoutPrefs,
    applyTheme: applyTheme, setLevelMode: setLevelMode, importBackground: importBackground,
    getScreen: function () { return screen; },
    setScreen: function (s) { screen = s; },
    getRunner: function () { return runner; },
    getLastSummary: function () { return lastSummary; },
    getLastRank: function () { return lastRank; },
    getDpr: function () { return dpr; },
    clearOverTimer: function () { overTimer = null; },
    leaveGame: leaveGame, gotoGame: gotoGame, goMenu: goMenu,
    showPage: showPage, fillPause: fillPause, showOverCard: showOverCard,
    gameInProgress: gameInProgress, ended: ended, startGame: startGame,
    clearBg: function () { bgImg = null; store.remove("bg"); rebuildBackground(); dirty = true; },
    getBgImg: function () { return bgImg; },
    rebuildBackground: rebuildBackground,
    syncShareBg: syncShareBg,
    renderBgCanvas: renderBgCanvas,
    applyBgDrag: applyBgDrag,
    sanitizeBgOpts: sanitizeBgOpts,
    getTheme: function () { return th; }
  });
  var openStats = pages.openStats;
  var showLastResults = pages.showLastResults;
  var openResults = pages.openResults;
  var playAgain = pages.playAgain;
  var openAchievements = pages.openAchievements;
  var openThemes = pages.openThemes;
  var setTheme = pages.setTheme;
  var openSettings = pages.openSettings;
  var closeSettings = pages.closeSettings;
  var onBgFile = pages.onBgFile;

  // ==========================================================
  // Keyboard (same default keys as tetris.py)
  // ==========================================================
  function keysym(e) { return NT.Layout.keysym(e); }
  function actionOf(key) { return NT.Layout.actionOf(key, settings.keys, ACT); }

  function onKeyDown(e) {
    if ((NT.SwapUI && NT.SwapUI.active()) || (NT.FusionUI && NT.FusionUI.active())) return;
    var ae = doc.activeElement;
    if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return;
    var key = keysym(e);
    if (pages.handleKeyBind(e, key)) return;
    if (key === "escape") {
      e.preventDefault();
      if (screen === "settings") closeSettings();
      else if (screen === "game") {
        if (!el.pgPause.classList.contains("show") && !el.pgOver.classList.contains("show") &&
            NT.UI.onGameKey && NT.UI.onGameKey("escape")) return;
        if (el.pgPause.classList.contains("show")) resumeGame();
        else if (el.pgOver.classList.contains("show")) gameMenu();
        else if (ended()) showOverCard();
        else if (runner && runner.mode === "multi") showMatchCard();
        else if (runner) runner.pause(now());
      } else if (screen === "lobby" || screen === "waiting") (viewBack || goMenu)();
      else if (screen !== "menu") goMenu();
      return;
    }
    if (screen !== "game" || !runner) return;
    if (!el.pgPause.classList.contains("show") && !el.pgOver.classList.contains("show") &&
        NT.UI.onGameKey && NT.UI.onGameKey(key)) { e.preventDefault(); return; }   // versus: Tab / V
    var action = actionOf(key);
    if (action === null) return;
    e.preventDefault();
    if (e.repeat) return;
    if (el.pgPause.classList.contains("show") || el.pgOver.classList.contains("show")) {
      if (action === ACT.PAUSE && el.pgPause.classList.contains("show")) resumeGame();
      return;
    }
    runner.press("k:" + key, action, now());
    dirty = true;
  }

  function onKeyUp(e) {
    if (!runner) return;
    runner.release("k:" + keysym(e), now());
  }

  // ==========================================================
  // Touch: buttons + board gestures
  // ==========================================================
  function bindHold(b, keyId, action) {
    var pid = null;
    b.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      try { b.setPointerCapture(pid); } catch (err) { /* ignore */ }
      b.classList.add("on");
      if (runner && screen === "game") { runner.press(keyId, action, now()); dirty = true; }
    });
    function up(e) {
      if (pid === null || (e && e.pointerId !== pid)) return;
      pid = null;
      b.classList.remove("on");
      if (runner) runner.release(keyId, now());
    }
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("lostpointercapture", up);
  }

  function bindTap(b, fn) {
    b.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      b.classList.add("on");
      fn();
    });
    function off() { b.classList.remove("on"); }
    b.addEventListener("pointerup", off);
    b.addEventListener("pointercancel", off);
    b.addEventListener("pointerleave", off);
  }

  var lastHardDropAt = 0;
  function act(action) {
    if (action === ACT.HARD) {
      var ts = now();
      if (settings.hardDropGuard && ts - lastHardDropAt < 140) return;
      lastHardDropAt = ts;
      haptic("hard_drop");
    }
    if (runner && screen === "game") { runner.action(action, now()); dirty = true; }
  }

  // board gestures
  var gest = null;
  function onBoardDown(e) {
    e.preventDefault();
    if (gest || screen !== "game") return;
    if (spectating()) { if (spec.onNext) spec.onNext(); return; }   // tap = next player
    if (ended()) { showOverCard(); return; }
    try { el.boardWrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    gest = { id: e.pointerId, x0: e.clientX, y0: e.clientY, ax: e.clientX, t0: now(),
             steps: 0, dropped: false, maxd: 0 };
  }
  function onBoardMove(e) {
    if (!gest || e.pointerId !== gest.id) return;
    e.preventDefault();
    var dxT = e.clientX - gest.x0, dyT = e.clientY - gest.y0;
    gest.maxd = Math.max(gest.maxd, Math.hypot(dxT, dyT));
    if (gest.dropped) return;
    var swipe = cell * settings.touch.swipe / 100;
    if (settings.swipeHardDrop && gest.steps === 0 && dyT > swipe && dyT > Math.abs(dxT) * 2) {
      gest.dropped = true;
      act(ACT.HARD);
      return;
    }
    if (Math.abs(dyT) > Math.abs(dxT) * 1.5 && gest.steps === 0) return;  // mostly vertical so far
    var step = Math.max(6, cell * settings.touch.drag / 100);
    var dx = e.clientX - gest.ax;
    while (Math.abs(dx) >= step) {
      var dir = dx > 0 ? 1 : -1;
      act(dir > 0 ? ACT.RIGHT : ACT.LEFT);
      gest.ax += dir * step;
      gest.steps++;
      dx = e.clientX - gest.ax;
    }
  }
  function onBoardUp(e) {
    if (!gest || e.pointerId !== gest.id) return;
    var g = gest;
    gest = null;
    if (e.type !== "pointerup") return;
    var slop = Math.max(10, cell * 0.4);
    if (!g.dropped && g.steps === 0 && g.maxd < slop && now() - g.t0 < 350) act(ACT.CW);
  }

  // ==========================================================
  // Loop (requestAnimationFrame)
  // ==========================================================
  var lastFrame = 0;
  function frame(t) {
    var n = now();
    if (runner && screen === "game") runner.update(n);
    // hud_tick: 1s achievement check (survival time etc.) while playing
    if (runner && screen === "game" && runner.started && !runner.paused && !ended()) {
      achTimer += lastFrame ? n - lastFrame : 0;
      if (achTimer >= 1000) { achTimer = 0; checkAchievements(); }
      updateTimeLabel();
    }
    lastFrame = n;
    if (dirty && screen === "game") { dirty = false; draw(); }
    fxFrame(n);
    global.requestAnimationFrame(frame);
  }

  // ==========================================================
  // Init
  // ==========================================================
  var matchNotifier = NT.MatchNotify ? NT.MatchNotify.create(doc, global, global, function () { return !!(settings && settings.osNotify); }) : { notify: function () { return false; }, stop: function () {} };
  var titleFlasher = { start: function (m) { return matchNotifier.notify(m); }, stop: function () { return matchNotifier.stop(); } };
  if (global.addEventListener) {
    global.addEventListener("focus", function () { titleFlasher.stop(); });
  }
  if (doc.addEventListener) {
    doc.addEventListener("visibilitychange", function () { if (!doc.hidden) titleFlasher.stop(); });
  }

  function init() {
    loadSettings();
    applyTheme();
    syncFxFlags();
    syncAudio();
    var bg = store.get("bg", null);
    if (typeof bg === "string" && /^data:image\//.test(bg)) loadBackground(bg);

    // game buttons
    bindHold(el.bLeft, "t:left", ACT.LEFT);
    bindHold(el.bRight, "t:right", ACT.RIGHT);
    bindHold(el.bSoft, "t:soft", ACT.SOFT);
    bindTap(el.bRot, function () { act(ACT.CW); });
    bindTap(el.bCcw, function () { act(ACT.CCW); });
    bindTap(el.bHold, function () { act(ACT.HOLD); });
    bindTap(el.bPause, function () {
      if (!runner || screen !== "game") return;
      if (ended()) showOverCard();
      else if (runner.mode === "multi") showMatchCard();
      else runner.pause(now());
    });
    bindTap(el.bTarget, function () { if (NT.UI.onTarget) NT.UI.onTarget(); });
    if (el.bSurrender) bindTap(el.bSurrender, function () { if (NT.UI.onSurrender) NT.UI.onSurrender(); });
    bindTap(el.specPrev, function () { if (spec.onPrev) spec.onPrev(); });
    bindTap(el.specNext, function () { if (spec.onNext) spec.onNext(); });

    el.boardWrap.addEventListener("pointerdown", onBoardDown);
    el.boardWrap.addEventListener("pointermove", onBoardMove);
    el.boardWrap.addEventListener("pointerup", onBoardUp);
    el.boardWrap.addEventListener("pointercancel", onBoardUp);

    // pages
    el.mClassic.addEventListener("click", function () { startMode("classic"); });
    el.mSprint.addEventListener("click", function () { startMode("sprint"); });
    if (el.mCheese) el.mCheese.addEventListener("click", function () { startMode("cheese"); });
    if (el.mUltra) el.mUltra.addEventListener("click", function () { startMode("ultra"); });
    if (el.mPuyo) el.mPuyo.addEventListener("click", function () { if (NT.PuyoUI) NT.PuyoUI.startSingle(); });
    if (el.mSwap) el.mSwap.addEventListener("click", function () { if (NT.SwapUI) NT.SwapUI.startSingle(); });
    if (el.mFusion) el.mFusion.addEventListener("click", function () { if (NT.FusionUI) NT.FusionUI.startSingle(); });
    var menuTabsEl = doc.getElementById("menuTabs");
    if (menuTabsEl) {
      var tabBtns = menuTabsEl.querySelectorAll(".menuTabBtn");
      tabBtns.forEach(function (tb) {
        tb.addEventListener("click", function () {
          var target = tb.getAttribute("data-tab");
          tabBtns.forEach(function (x) {
            var active = x === tb;
            x.classList.toggle("on", active);
            x.setAttribute("aria-selected", active ? "true" : "false");
          });
          ["tabVs", "tabSolo", "tabMore"].forEach(function (pid) {
            var p = doc.getElementById(pid);
            if (p) p.classList.toggle("on", pid === target);
          });
        });
      });
    }
    el.mLevel.addEventListener("click", function () { setLevelMode(!settings.level_mode); });
    el.mStats.addEventListener("click", function () { openStats("classic"); });
    el.mAch.addEventListener("click", openAchievements);
    el.mTheme.addEventListener("click", function () { openThemes(null); });
    el.mSettings.addEventListener("click", openSettings);
    var mGuideBtn = doc.getElementById("mGuide");
    if (mGuideBtn) mGuideBtn.addEventListener("click", function () { pages.openGuideModal(); });
    if (el.mNotes) el.mNotes.addEventListener("click", function () { pages.openPatchNotes(); });
    el.mMulti.addEventListener("click", function () { if (NT.UI.openMulti) NT.UI.openMulti(); });
    if (el.mAiVs) el.mAiVs.addEventListener("click", function () { if (NT.UI.openAiVs) NT.UI.openAiVs(); });
    applyLayoutPrefs();
    el.pResume.addEventListener("click", resumeGame);
    el.pRestart.addEventListener("click", function () { startGame({ mode: runner ? runner.mode : "classic" }); });
    var pGuideBtn = doc.getElementById("pGuide");
    if (pGuideBtn) pGuideBtn.addEventListener("click", function () { pages.openGuideModal(); });
    var pNotesBtn = doc.getElementById("pNotes");
    if (pNotesBtn) pNotesBtn.addEventListener("click", function () { pages.openPatchModal(); });
    var verEl = doc.getElementById("ver");
    if (verEl) {
      verEl.title = "패치 노트 보기";
      verEl.addEventListener("click", function () {
        if (screen === "game" && runner && runner.mode !== "multi" && !runner.game_over && !runner.paused && !runner.counting) {
          runner.pause(now());
        }
        pages.openPatchModal();
      });
    }
    el.pMenu.addEventListener("click", gameMenu);
    el.oResult.addEventListener("click", function () { if (lastSummary) openResults(lastSummary); });
    el.oReplay.addEventListener("click", function () {      // replay_last
      if (lastSummary && lastSummary.replay && NT.UI.openReplay) NT.UI.openReplay(lastSummary.replay);
    });
    el.oAgain.addEventListener("click", playAgain);
    el.oMenu.addEventListener("click", gameMenu);
    el.oWatch.addEventListener("click", function () { hidePages(); screen = "game"; dirty = true; });
    el.sBack.addEventListener("click", closeSettings);
    el.vBack.addEventListener("click", function () { (viewBack || goMenu)(); });
    el.bgFile.addEventListener("change", onBgFile);

    // keyboard
    global.addEventListener("keydown", onKeyDown);
    global.addEventListener("keyup", onKeyUp);

    // first user gesture -> unlock audio (audio_v5.4.js also listens itself)
    var unlock = function () {
      var a = A();
      if (a && a.init) { a.init(); syncAudio(); setTrack(curTrack); }
      global.removeEventListener("pointerdown", unlock, true);
      global.removeEventListener("keydown", unlock, true);
    };
    global.addEventListener("pointerdown", unlock, true);
    global.addEventListener("keydown", unlock, true);

    // no context menu / selection / pinch
    ["contextmenu", "selectstart", "dragstart", "gesturestart"].forEach(function (t) {
      doc.addEventListener(t, function (e) {
        if (e.target && e.target.closest && e.target.closest("input, textarea")) return;   // text fields (nickname / code)
        e.preventDefault();
      });
    });
    doc.addEventListener("touchmove", function (e) {
      if (!e.target.closest || !e.target.closest(".page, .ssChatLog, .ssEmotes")) e.preventDefault();
    }, { passive: false });

    // app hidden / focus lost -> release keys, pause (leave_game_screen)
    doc.addEventListener("visibilitychange", function () {
      if (doc.hidden && runner && screen === "game") {
        if (runner.mode === "multi") { runner.releaseAll(); return; }     // versus never pauses
        runner.leave_screen(now());
        if (runner.paused) { showPage("pgPause"); fillPause(); }
      }
    });
    global.addEventListener("blur", function () { if (runner) runner.releaseAll(); });
    // on_close: the unfinished game still counts (TOP 5 + stats)
    global.addEventListener("pagehide", function () {
      try { recordScore(); finalizeGame("aborted"); saveSettings(); } catch (e) { /* ignore */ }
    });

    // v5.11.0: 업데이트 후 처음이면 '새 버전 패치 노트' 팝업 1회
    setTimeout(function () { try { pages.checkPatchNotes(); } catch (e) { /* ignore */ } }, 500);

    global.addEventListener("resize", queueLayout);
    global.addEventListener("orientationchange", queueLayout);
    if (global.visualViewport) global.visualViewport.addEventListener("resize", queueLayout);

    // debug / preview: ?spec=demo shows the spectate panel with a sample board
    if (/[?&]spec=demo\b/.test(global.location.search)) {
      var demo = new NT.GameCore(77, false);
      demo.receive_garbage(0);
      demo.push_garbage(6);
      spec.show(true);
      spec.set(demo.board_snapshot(), "Player_A", 1, 3);
    }

    refreshMenu();
    setTrack("menu");
    layout();
    global.requestAnimationFrame(frame);
  }

  NT.UI = {
    version: "6.1.3",
    notifyMatchStart: function (msg) { return matchNotifier.notify(msg); },
    requestOsNotify: function (cb) {
      if (!global.Notification) { if (cb) cb("unsupported"); return; }
      if (global.Notification.permission === "granted" || global.Notification.permission === "denied") {
        if (cb) cb(global.Notification.permission);
        return;
      }
      try {
        var p = global.Notification.requestPermission();
        if (p && typeof p.then === "function") p.then(function (r) { if (cb) cb(r); }).catch(function () { if (cb) cb("denied"); });
        else if (cb) cb(global.Notification.permission);
      } catch (e) { if (cb) cb("denied"); }
    },
    stopTitleFlash: function () { return titleFlasher.stop(); },
    themes: THEMES,
    applyTheme: function (name) { if (name !== undefined) setTheme(name); else applyTheme(); },
    get theme() { return th; },
    store: store,
    settings: settings,
    saveSettings: saveSettings,
    stores: { scores: scores, stats: stats, sprint: sprint, ach: ach },
    fx: fx,
    spec: spec,
    on: function (name, fn) { (listeners[name] || (listeners[name] = [])).push(fn); },
    startGame: startGame,
    startMode: startMode,
    finalizeGame: finalizeGame,
    recordScore: recordScore,
    goMenu: goMenu,
    gotoGame: gotoGame,
    openStats: openStats,
    openAchievements: openAchievements,
    openThemes: openThemes,
    openSettings: openSettings,
    openPatchNotes: function () { pages.openPatchNotes(); },
    openGuideModal: function () { pages.openGuideModal(); },
    openPatchModal: function () { pages.openPatchModal(); },
    openResults: openResults,
    openView: openView,
    setSens: function (k, v) {         // set_sens (used by calib_v5.4.js)
      var r = NT.SENS_RANGE[k];
      settings.sensitivity[k] = clamp(Math.trunc(v), r[0], r[1]);
      if (runner) runner.setSens(settings.sensitivity);
      saveSettings();
    },
    showOverCard: showOverCard,
    showMatchCard: showMatchCard,
    scheduleResults: scheduleResults,
    markDirty: function () { dirty = true; },
    hidePages: hidePages,
    gameMenu: gameMenu,
    openReplay: null,
    onMultiAgain: null,
    onGameMenu: null,          // stage 4: called by the game screen's ☰ (go_menu) before the menu opens
    onGameKey: null,           // stage 4: (key) -> true if handled (Tab = target, V = spectate)
    onTarget: null,            // stage 4: 🎯 button
    openMulti: null,           // stage 4: menu "멀티플레이"
    openAiVs: null,            // v5.8: menu "AI 대전"
    onSurrender: null,         // v5.8: surrender button
    haptic: haptic,
    wakeLock: WakeLock,
    applyLayoutPrefs: applyLayoutPrefs,
    bgThumbB64: "",
    rebuildBackground: rebuildBackground,
    syncShareBg: syncShareBg,
    el: el,
    get cell() { return cell; },
    layout: layout,
    play: play,
    setTrack: setTrack,
    get runner() { return runner; },
    get screen() { return screen; },
    get lastSummary() { return lastSummary; },
    get lastRank() { return lastRank; },
    helpers: { mix: mix, lighten: lighten, darken: darken, drawCell: R.drawCell, drawGrid: R.drawGrid,
               drawBoardCore: R.drawBoardCore, drawGauge: R.drawGauge, drawMini: R.drawMini, FONT: R.FONT },
    get dpr() { return dpr; }
  };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})(window);
