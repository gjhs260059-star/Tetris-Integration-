/*
 * NEON TETRIS v5.11.0 — ui_layout_v5.11.js (Adapter: Pure Layout, Background Geometry & Key Mapping)
 * Extracted from ui_v5.8.js. Zero DOM/Storage/WebSocket dependencies.
 */
(function (global) {
  "use strict";
  var NT = global.NT = global.NT || {};

  var DEFAULT_BG_OPTS = {
    fit: "cover", scope: "board",
    pos_x: 0.5, pos_y: 0.5,
    zoom: 1.0, dim: 40,
    share_bg: false, show_opp_bg: false
  };

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function sanitizeBgOpts(data) {
    var out = Object.assign({}, DEFAULT_BG_OPTS);
    if (!data || typeof data !== "object" || Array.isArray(data)) return out;
    if (data.fit === "cover" || data.fit === "contain") out.fit = data.fit;
    if (data.scope === "board" || data.scope === "screen") out.scope = data.scope;
    if (isNum(data.pos_x)) out.pos_x = clamp(data.pos_x, 0, 1);
    if (isNum(data.pos_y)) out.pos_y = clamp(data.pos_y, 0, 1);
    if (isNum(data.zoom)) out.zoom = clamp(data.zoom, 1, 3);
    if (isNum(data.dim)) out.dim = clamp(Math.round(data.dim), 0, 80);
    if (typeof data.share_bg === "boolean") out.share_bg = data.share_bg;
    if (typeof data.show_opp_bg === "boolean") out.show_opp_bg = data.show_opp_bg;
    return out;
  }

  function computeBgRect(iw, ih, tw, th, opts) {
    iw = Math.max(1, Number(iw) || 1);
    ih = Math.max(1, Number(ih) || 1);
    tw = Math.max(1, Number(tw) || 1);
    th = Math.max(1, Number(th) || 1);
    var o = opts || DEFAULT_BG_OPTS;
    var fit = o.fit === "contain" ? "contain" : "cover";
    var zoom = clamp(isNum(o.zoom) ? o.zoom : 1.0, 1, 3);
    var px = clamp(isNum(o.pos_x) ? o.pos_x : 0.5, 0, 1);
    var py = clamp(isNum(o.pos_y) ? o.pos_y : 0.5, 0, 1);
    var base = fit === "cover" ? Math.max(tw / iw, th / ih) : Math.min(tw / iw, th / ih);
    var dw = iw * base * zoom;
    var dh = ih * base * zoom;
    var dx = (tw - dw) * px;
    var dy = (th - dh) * py;
    return { dx: dx, dy: dy, dw: dw, dh: dh };
  }

  function applyBgDrag(opts, iw, ih, tw, th, deltaX, deltaY) {
    var r = computeBgRect(iw, ih, tw, th, opts);
    var rx = tw - r.dw, ry = th - r.dh;
    if (Math.abs(rx) >= 1) opts.pos_x = clamp((isNum(opts.pos_x) ? opts.pos_x : 0.5) + deltaX / rx, 0, 1);
    if (Math.abs(ry) >= 1) opts.pos_y = clamp((isNum(opts.pos_y) ? opts.pos_y : 0.5) + deltaY / ry, 0, 1);
    return opts;
  }

  function renderBgCanvas(g, img, tw, th, opts, bgHex) {
    var o = sanitizeBgOpts(opts);
    g.fillStyle = bgHex || "#0F1016";
    g.fillRect(0, 0, tw, th);
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var r = computeBgRect(iw, ih, tw, th, o);
    g.drawImage(img, r.dx, r.dy, r.dw, r.dh);
    if (o.dim > 0) {
      g.fillStyle = "rgba(15,16,22," + (o.dim / 100) + ")";
      g.fillRect(0, 0, tw, th);
    }
  }

  function sanitizeTouchControls(mode) {
    return (mode === "on" || mode === "off" || mode === "auto") ? mode : "auto";
  }

  function shouldShowControls(mode, isFinePointer) {
    var m = sanitizeTouchControls(mode);
    if (m === "on") return true;
    if (m === "off") return false;
    return !isFinePointer;
  }

  function computeControlHeight(vh, btnScale, showControls) {
    if (showControls === false) return 0;
    var bs = btnScale || 1.0;
    return Math.round(clamp(vh * 0.11 * bs, 54, 132));
  }

  function computeBoardLayout(opts) {
    var tw = opts.tw, thh = opts.thh;
    var W = opts.W || NT.WIDTH || 10;
    var H = opts.H || NT.HEIGHT || 20;
    var specVisible = !!opts.specVisible;
    var gap = 8, border = 4;
    var sideMin = clamp(tw * 0.3, 112, 240);
    var cell = Math.max(8, Math.floor(Math.min((tw - gap - border - sideMin) / W, (thh - border) / H)));
    var bw = cell * W, bh = cell * H;
    var avail = tw - gap - border - bw;
    var wide = tw > thh * 1.15 && avail > 260;
    var cols = specVisible ? 3 : 2;
    var sideW, colW, sideH;
    if (wide) {
      colW = Math.floor(clamp((avail - 6 * (cols - 1)) / cols, 100, 220));
      sideW = colW * cols + 6 * (cols - 1);
      sideH = thh;
    } else {
      sideW = Math.floor(clamp(avail, 80, Math.max(sideMin, cell * 6.5)));
      colW = sideW;
      sideH = specVisible ? thh : bh + border;
    }
    return {
      cell: cell, bw: bw, bh: bh, avail: avail,
      wide: wide, cols: cols, colW: colW, sideW: sideW, sideH: sideH,
      inner: colW - 12
    };
  }

  function keysym(e) {
    var code = (e && e.code) || "";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (code === "Space" || (e && e.key === " ")) return "space";
    if (code === "ShiftLeft") return "shift_l";
    if (code === "ShiftRight") return "shift_r";
    var k = (e && e.key) || "";
    var map = {
      ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
      Escape: "escape", Enter: "return", Tab: "tab", Shift: "shift_l"
    };
    if (map[k]) return map[k];
    return k.toLowerCase();
  }

  function actionOf(key, keys, act) {
    var A = act || NT.ACT || {};
    if (key === "shift_l" || key === "shift_r") return A.HOLD;
    for (var a in keys) if (keys[a] === key) return a;
    return null;
  }

  NT.BG = {
    DEFAULT_BG_OPTS: DEFAULT_BG_OPTS,
    sanitizeBgOpts: sanitizeBgOpts,
    computeBgRect: computeBgRect,
    applyBgDrag: applyBgDrag,
    renderBgCanvas: renderBgCanvas
  };

  NT.Layout = {
    clamp: clamp,
    isNum: isNum,
    sanitizeTouchControls: sanitizeTouchControls,
    shouldShowControls: shouldShowControls,
    computeControlHeight: computeControlHeight,
    computeBoardLayout: computeBoardLayout,
    keysym: keysym,
    actionOf: actionOf
  };

  function createTitleFlasher(docRef, timers) {
    var t = timers || global;
    var baseTitle = (docRef && docRef.title) || "NEON TETRIS";
    var timer = null;
    var showingAlert = false;
    function stop() {
      if (timer !== null) {
        try { t.clearInterval(timer); } catch (e) {}
        timer = null;
      }
      showingAlert = false;
      if (docRef) docRef.title = baseTitle;
    }
    function start(msg) {
      if (!docRef || !docRef.hidden) return false;
      stop();
      baseTitle = docRef.title || baseTitle;
      var alertTitle = msg || "⚔ 매치 시작!";
      docRef.title = alertTitle;
      showingAlert = true;
      timer = t.setInterval(function () {
        if (!docRef.hidden) { stop(); return; }
        showingAlert = !showingAlert;
        docRef.title = showingAlert ? alertTitle : baseTitle;
      }, 900);
      return true;
    }
    return { start: start, stop: stop };
  }

  NT.TitleFlash = { create: createTitleFlasher };

  function createMatchNotifier(docRef, winRef, timers, getEnabled) {
    var flasher = createTitleFlasher(docRef, timers);
    function stop() { flasher.stop(); }
    function notify(msg) {
      var text = msg || "⚔ 매치 시작!";
      flasher.start(text);
      var enabled = typeof getEnabled === "function" ? !!getEnabled() : false;
      if (!enabled || !docRef || !docRef.hidden) return false;
      var Notif = winRef && winRef.Notification;
      if (!Notif || Notif.permission !== "granted") return false;
      try {
        var n = new Notif("NEON TETRIS", { body: text, tag: "neontetris-match" });
        n.onclick = function () {
          try { if (winRef && typeof winRef.focus === "function") winRef.focus(); } catch (e) {}
          try { if (typeof n.close === "function") n.close(); } catch (e) {}
        };
        return true;
      } catch (e) {
        return false;
      }
    }
    return { notify: notify, stop: stop };
  }

  function attachSwUpdate(reg, navRef, locRef, onUpdate) {
    if (!reg || !navRef || !navRef.serviceWorker || typeof onUpdate !== "function") return false;
    function applyUpdate() {
      try { locRef.reload(); } catch (e) {}
    }
    function watchWorker(w) {
      if (!w || typeof w.addEventListener !== "function") return;
      w.addEventListener("statechange", function () {
        if (w.state === "installed" && navRef.serviceWorker.controller) {
          onUpdate(applyUpdate);
        }
      });
    }
    if (reg.waiting && navRef.serviceWorker.controller) {
      onUpdate(applyUpdate);
    }
    if (typeof reg.addEventListener === "function") {
      reg.addEventListener("updatefound", function () {
        watchWorker(reg.installing);
      });
    }
    return true;
  }

  NT.MatchNotify = { create: createMatchNotifier };
  NT.SwUpdate = { attach: attachSwUpdate };

  var MixRecords = {
    parse: function (raw) {
      var base = {
        swap: { score: 0, maxSwapCombo: 0, swaps: 0 },
        fusion: { score: 0, maxChain: 0, lines: 0 },
      };
      if (!raw) return base;
      try {
        var obj = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (obj && obj.swap) {
          base.swap.score = Math.max(0, Number(obj.swap.score) || 0);
          base.swap.maxSwapCombo = Math.max(0, Number(obj.swap.maxSwapCombo) || 0);
          base.swap.swaps = Math.max(0, Number(obj.swap.swaps) || 0);
        }
        if (obj && obj.fusion) {
          base.fusion.score = Math.max(0, Number(obj.fusion.score) || 0);
          base.fusion.maxChain = Math.max(0, Number(obj.fusion.maxChain) || 0);
          base.fusion.lines = Math.max(0, Number(obj.fusion.lines) || 0);
        }
      } catch (_) {}
      return base;
    },
    update: function (current, mode, stats) {
      var rec = MixRecords.parse(current);
      stats = stats || {};
      var isNewRecord = false;
      if (mode === "swap") {
        var sc = Math.max(0, Number(stats.score) || 0);
        if (sc > rec.swap.score) { rec.swap.score = sc; isNewRecord = true; }
        rec.swap.maxSwapCombo = Math.max(rec.swap.maxSwapCombo, Number(stats.maxSwapCombo) || 0);
        rec.swap.swaps = Math.max(rec.swap.swaps, Number(stats.swapCount) || 0);
      } else if (mode === "fusion") {
        var fsc = Math.max(0, Number(stats.score) || 0);
        if (fsc > rec.fusion.score) { rec.fusion.score = fsc; isNewRecord = true; }
        rec.fusion.maxChain = Math.max(rec.fusion.maxChain, Number(stats.maxChain) || 0);
        rec.fusion.lines = Math.max(rec.fusion.lines, Number(stats.lines) || 0);
      }
      return { records: rec, isNewRecord: isNewRecord };
    },
  };
  NT.MixRecords = MixRecords;

})(typeof window !== "undefined" ? window : globalThis);
