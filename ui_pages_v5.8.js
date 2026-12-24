/*
 * NEON TETRIS v5.9.0-mobile — ui_pages_v5.8.js
 * ---------------------------------------------------------------
 * Menu subpage builders extracted from ui_v5.8.js:
 *   - 기록 및 통계 (openStats / fillModeStats / fillRecords / fillRecent)
 *   - 결과 상세 통계 (showLastResults / openResults / playAgain)
 *   - 업적 (openAchievements)
 *   - 스킨 및 테마 + 커스텀 편집기 (openThemes / buildCustomEditor / setTheme)
 *   - 설정 페이지 + 키보드 바인딩 + 배경 선택 (openSettings / closeSettings / buildSettings / onBgFile)
 *   - 패치 노트 화면 + 업데이트 후 1회 팝업 (openPatchNotes / checkPatchNotes, v5.10.3)
 * Loaded before ui_v5.8.js; instantiated via NT.createUIPages(ctx).
 */
(function (global) {
  "use strict";

  var NT = global.NT || (global.NT = {});

  NT.createUIPages = function (c) {
    var doc = c.doc, el = c.el, T = c.T, S = c.S;
    var W = c.W, SPRINT_LINES = c.SPRINT_LINES, ACT = c.ACT;
    var THEMES = c.THEMES, CUSTOM_NAME = c.CUSTOM_NAME, DEFAULT_THEME = c.DEFAULT_THEME;
    var ACHS = c.ACHS, TOUCH_DEFAULT = c.TOUCH_DEFAULT, TOUCH_RANGE = c.TOUCH_RANGE;
    var mk = c.mk, section = c.section, kvRows = c.kvRows, plain = c.plain;
    var pieceBars = c.pieceBars, btn = c.btn, openView = c.openView;
    var num = c.num, clamp = c.clamp;
    var settings = c.settings, saveSettings = c.saveSettings;
    var scores = c.scores, stats = c.stats, sprint = c.sprint, ach = c.ach;
    var A = c.A, play = c.play, setTrack = c.setTrack, syncFxFlags = c.syncFxFlags;
    var haptic = c.haptic, WakeLock = c.WakeLock, applyLayoutPrefs = c.applyLayoutPrefs;
    var applyTheme = c.applyTheme, setLevelMode = c.setLevelMode;

    var settingsFrom = "menu";
    var waitingKey = null;
    var bgNote = "";
    var KEY_ACTIONS = [ACT.LEFT, ACT.RIGHT, ACT.SOFT, ACT.CW, ACT.CCW, ACT.HARD, ACT.HOLD, ACT.PAUSE];

    // ---------------- 기록 및 통계 ----------------
    function openStats(tab) {
      tab = tab || "classic";
      var body = openView("stats", "기록 및 통계");
      var tabs = mk("div", "tabs", null, body);
      [["classic", "일반"], ["sprint", "스프린트"], ["cheese", "치즈18L"],
       ["ultra", "울트라"], ["multi", "멀티"], ["records", "기록"], ["recent", "최근"]].forEach(function (p) {
        var b = btn(tabs, p[1], function () { openStats(p[0]); }, "tab");
        if (p[0] === tab) b.classList.add("on");
      });
      var inner = mk("div", "vinner", null, body);
      if (tab === "classic" || tab === "sprint" || tab === "cheese" || tab === "ultra" || tab === "multi") fillModeStats(inner, tab);
      else if (tab === "records") fillRecords(inner);
      else fillRecent(inner);
    }

    function statSections(inner, t) {
      section(inner, "줄 삭제");
      kvRows(inner, [["싱글", t.singles], ["더블", t.doubles], ["트리플", t.triples], ["테트리스", t.tetrises],
                     ["퍼펙트 클리어", t.pcs], ["최고 콤보", t.max_combo], ["최고 Back-to-Back 연속", t.max_b2b]]);
      section(inner, "T-스핀");
      kvRows(inner, [["T-스핀 (정식)", t.tspin],
                     ["  └ 싱글 / 더블 / 트리플", t.tspin_single + " / " + t.tspin_double + " / " + t.tspin_triple],
                     ["  └ 0줄", t.tspin_zero], ["T-스핀 미니", t.tspin_mini]]);
      section(inner, "드롭");
      kvRows(inner, [["총 드롭 거리 (칸)", num(t.drop_dist)], ["소프트 드롭 (칸)", num(t.soft_drops)],
                     ["하드 드롭 (회)", num(t.hard_drops)]]);
      section(inner, "블록별 사용 횟수");
      pieceBars(inner, t.pieces);
    }

    function fillModeStats(inner, mode) {
      var t = stats.totals(mode);
      var mins = t.play_time_ms / 60000;
      var apm = mins > 0 ? t.actions / mins : 0, ppm = mins > 0 ? t.lines / mins : 0;
      section(inner, "요약");
      var rows = [["플레이한 판 수", num(t.games)]];
      if (mode === "sprint") {
        rows.push(["완주 / 실패 / 중단", t.finished + " / " + t.fails + " / " + t.aborted],
                  ["최고 기록", t.best_time_ms ? NT.fmtTime(t.best_time_ms) : "--"],
                  ["기록 갱신 횟수", t.records_broken]);
      } else if (mode === "cheese") {
        rows.push(["완주 / 실패 / 중단", t.finished + " / " + t.fails + " / " + t.aborted],
                  ["최고 완주 시간", t.best_time_ms ? NT.fmtTime(t.best_time_ms) : "--"]);
      } else if (mode === "ultra") {
        rows.push(["완주 / 실패 / 중단", t.finished + " / " + t.fails + " / " + t.aborted],
                  ["최고 점수", num(t.best_score)]);
      } else if (mode === "multi") {
        rows.push(["승리 / 탈락 / 중단", t.wins + " / " + t.fails + " / " + t.aborted],
                  ["누적 공격 (줄)", num(t.attack)]);
      } else {
        rows.push(["게임 오버 / 중단", t.fails + " / " + t.aborted], ["최고 점수", num(t.best_score)]);
      }
      rows.push(["총 플레이 시간", S.fmtDur(t.play_time_ms)], ["누적 점수", num(t.score_total)],
                ["삭제한 줄 수", num(t.lines)], ["평균 APM (분당 행동)", apm.toFixed(1)],
                ["평균 PPM (분당 삭제 줄)", ppm.toFixed(1)]);
      kvRows(inner, rows);
      statSections(inner, t);
    }

    function fillRecords(inner) {
      section(inner, "일반 모드 TOP 5");
      if (scores.scores.length) {
        kvRows(inner, scores.scores.map(function (e, i) { return [(i + 1) + "위   " + e.date, num(e.score) + "점"]; }));
      } else plain(inner, "아직 기록이 없어요.");
      section(inner, "스프린트 최고 기록 (빠른 순)");
      if (sprint.best.length) {
        kvRows(inner, sprint.best.map(function (e, i) {
          return [(i + 1) + "위   " + String(e.date || "").slice(0, 16) + "   APM " + (e.apm === undefined ? 0 : e.apm),
                  NT.fmtTime(e.time_ms)];
        }));
      } else plain(inner, "아직 완주 기록이 없어요.");
      section(inner, "스프린트 최근 기록 (시간순)");
      if (sprint.recent.length) {
        kvRows(inner, sprint.recent.map(function (e) { return [String(e.date || "").slice(0, 16), NT.fmtTime(e.time_ms)]; }));
      } else plain(inner, "-");
    }

    function fillRecent(inner) {
      section(inner, "최근 플레이 (최대 " + S.MAX_HISTORY + "판 보관)");
      var hist = stats.data.history.slice().reverse().slice(0, 40);
      if (!hist.length) { plain(inner, "아직 플레이 기록이 없어요."); return; }
      var names = { cleared: "완주", gameover: "게임오버", aborted: "중단", win: "승리" };
      kvRows(inner, hist.map(function (h) {
        var mode = h.mode === "sprint" ? "스프린트" : h.mode === "cheese" ? "치즈 18L" : h.mode === "ultra" ? "2분 울트라" : h.mode === "multi" ? "멀티" : "일반";
        var val = (h.mode === "sprint" && h.outcome === "cleared") ? NT.fmtTime(h.time_ms)
          : num(h.score) + "점 · " + (h.lines || 0) + "줄";
        return [String(h.date === undefined ? "" : h.date).slice(0, 16) + "  " + mode + "  " + (names[h.outcome] || ""), val];
      }), true);
    }

    // ---------------- 결과 (상세 통계) ----------------
    function showLastResults() {
      c.clearOverTimer();
      var lastSummary = c.getLastSummary();
      if (lastSummary) openResults(lastSummary);
      else if (c.ended() && c.getScreen() === "game") c.showOverCard();
    }

    function openResults(s) {
      var sprintMode = s.mode === "sprint", title;
      if (s.mode === "multi") title = s.outcome === "win" ? "VICTORY!" : "ELIMINATED";
      else if (s.outcome === "cleared") title = s.mode === "cheese" ? "CHEESE CLEAR!" : s.mode === "ultra" ? "ULTRA FINISH!" : "SPRINT CLEAR!";
      else if (s.outcome === "gameover") title = sprintMode ? "SPRINT FAILED" : s.mode === "cheese" ? "CHEESE FAILED" : s.mode === "ultra" ? "ULTRA OVER" : "GAME OVER";
      else title = "PLAY RESULT";
      var body = openView("results", title, "← 게임", function () { if (c.getRunner()) c.gotoGame(); else c.goMenu(); });

      if (s.record) mk("div", "big gold", s.record === "broken" ? "🎉 NEW RECORD!" : "🎉 첫 완주 기록!", body);
      if ((sprintMode || s.mode === "cheese") && s.outcome === "cleared") mk("div", "huge cyan", NT.fmtTime(s.time_ms), body);
      else if (sprintMode) mk("div", "huge pink", Math.min(s.lines, SPRINT_LINES) + " / " + SPRINT_LINES + " 줄", body);
      else if (s.mode === "cheese") mk("div", "huge pink", "🧀 " + (s.cheese_cleared || 0) + " / " + (NT.CHEESE_LINES || 18) + " 줄", body);
      else if (s.mode === "ultra") mk("div", "huge cyan", "⏱ " + num(s.score) + " 점", body);
      else if (s.mode === "multi") {
        var total = (s.ranking || []).length;
        mk("div", "huge " + (s.outcome === "win" ? "cyan" : "pink"), s.rank ? s.rank + "위 / " + total + "명" : "결과 집계 중", body);
      } else {
        mk("div", "huge cyan", num(s.score), body);
        if (c.getLastRank() === 0 && s.outcome === "gameover") mk("div", "big pink small", "🎉 TOP 5 신기록!", body);
      }

      var inner = mk("div", "vinner", null, body);
      var st = s.stats;
      section(inner, "요약");
      kvRows(inner, [["총 플레이 시간", NT.fmtTime(s.time_ms)], ["총 점수", num(s.score)],
                     ["삭제한 줄 수", String(s.lines)], ["평균 APM (분당 행동)", s.apm.toFixed(1)],
                     ["PPM (분당 삭제 줄)", s.ppm.toFixed(1)]]);
      statSections(inner, st);
      if (s.new_ach && s.new_ach.length) {
        section(inner, "🏆 새로 달성한 업적");
        s.new_ach.forEach(function (n) { mk("div", "plain cyan b", "• " + n, inner); });
      }
      if (s.mode === "multi") {
        section(inner, "대전");
        kvRows(inner, [["누적 공격 (줄)", st.attack]]);
        if (s.ranking && s.ranking.length) {
          section(inner, "순위");
          kvRows(inner, s.ranking.map(function (n, i) { return [(i + 1) + "위", n]; }));
        }
      }
      if (sprintMode && sprint.best.length) {
        section(inner, "스프린트 순위");
        kvRows(inner, sprint.best.slice(0, 5).map(function (e, i) {
          return [(i + 1) + "위   " + String(e.date || "").slice(0, 16), NT.fmtTime(e.time_ms)];
        }));
      } else if (s.mode === "classic" && scores.scores.length) {
        section(inner, "TOP 5");
        kvRows(inner, scores.scores.map(function (e, i) { return [(i + 1) + "위   " + e.date, num(e.score) + "점"]; }));
      }

      var bar = mk("div", "bbar", null, body);
      if (s.replay && NT.UI.openReplay) btn(bar, "🎬 리플레이", function () { NT.UI.openReplay(s.replay); });
      btn(bar, "▶ 다시 시작", playAgain);
      btn(bar, "☰ 메뉴", c.goMenu, "pink");
    }

    function playAgain() {
      var runner = c.getRunner();
      if (runner && runner.mode === "multi" && NT.UI.onMultiAgain) { NT.UI.onMultiAgain(); return; }
      c.startGame({ mode: runner ? runner.mode : "classic" });
    }

    // ---------------- 업적 ----------------
    function openAchievements() {
      var body = openView("achievements", "업적");
      var metrics = S.metricsFromStats(stats);
      var done = ACHS.filter(function (a) { return ach.unlocked[a[0]]; }).length;
      mk("div", "plain pink b", "달성 " + done + " / " + ACHS.length, body);
      var list = mk("div", "achList", null, body);
      var order = ACHS.filter(function (a) { return ach.unlocked[a[0]]; })
        .concat(ACHS.filter(function (a) { return !ach.unlocked[a[0]]; }));
      order.forEach(function (a) {
        var got = !!ach.unlocked[a[0]];
        var pr = S.AchievementStore.progress(a, metrics), ratio = pr[0];
        var row = mk("div", "ach" + (got ? " got" : ""), null, list);
        mk("span", "ico", got ? "🏆" : "🔒", row);
        var mid = mk("div", "mid", null, row);
        mk("div", "nm", a[1], mid);
        mk("div", "ds", a[2], mid);
        var tr = mk("div", "tr", null, mid);
        var f = mk("div", "fl", null, tr);
        f.style.width = (ratio * 100) + "%";
        var right = mk("div", "rt", null, row);
        if (got) { mk("div", null, ach.unlocked[a[0]], right); mk("div", null, "달성", right); }
        else { mk("div", null, Math.trunc(ratio * 100) + "%", right); mk("div", null, pr[1], right); }
      });
    }

    // ---------------- 스킨 및 테마 ----------------
    function openThemes(sel) {
      sel = sel || settings.theme;
      var names = T.THEME_ORDER.concat([CUSTOM_NAME]);
      var pth = T.buildTheme(sel, settings.custom_theme);
      var body = openView("themes", "스킨 및 테마");
      var list = mk("div", "themeList", null, body);
      names.forEach(function (n) {
        var b = btn(list, (n === settings.theme ? "✔ " : "") + n, function () { openThemes(n); }, "tab");
        if (n === sel) b.classList.add("on");
      });
      mk("div", "plain pink b", "미리보기 - " + sel, body);
      var wrap = mk("div", "pvWrap", null, body);
      var cv = mk("canvas", "pvCv", null, wrap);
      var dpr = c.getDpr();
      var avail = Math.min(el.viewBody.clientWidth || 300, 480);
      var pc = clamp(Math.floor((avail - 8) / W), 14, 26);
      cv.style.width = pc * W + "px";
      cv.style.height = pc * 10 + "px";
      cv.width = Math.round(pc * W * dpr);
      cv.height = Math.round(pc * 10 * dpr);
      cv.style.borderColor = pth.C_CYAN;
      T.drawPreview(cv.getContext("2d"), pth, pc, dpr);

      var ui = mk("div", "uiStrip", null, body);
      ui.style.background = pth.C_PANEL;
      ui.style.borderColor = pth.C_GRID;
      [["SCORE 12,340", pth.C_TEXT], ["BEST", pth.C_PINK], ["NEXT", pth.C_CYAN]].forEach(function (p) {
        var s = mk("span", "b", p[0], ui); s.style.color = p[1];
      });
      var stl = mk("span", "sty", "스타일: " + pth.style, ui);
      stl.style.color = pth.C_TEXT;

      if (sel === CUSTOM_NAME) buildCustomEditor(body, pth);
      var applied = sel === settings.theme;
      var ab = btn(body, applied ? "✔ 사용 중" : "이 테마 적용", function () { setTheme(sel); }, "apply");
      if (applied) ab.disabled = true;
    }

    function buildCustomEditor(parent, pth) {
      mk("div", "plain pink b", "블록 색 직접 지정 (눌러서 색 선택)", parent);
      var row = mk("div", "colorRow", null, parent);
      for (var i = 0; i < 7; i++) (function (i) {
        var col = pth.COLORS[i];
        var lab = mk("label", "colorBtn", null, row);
        lab.style.background = col;
        var sum = parseInt(col.substr(1, 2), 16) + parseInt(col.substr(3, 2), 16) + parseInt(col.substr(5, 2), 16);
        lab.style.color = sum > 380 ? "#000000" : "#FFFFFF";
        mk("span", null, NT.PIECE_NAMES[i], lab);
        var inp = mk("input", null, null, lab);
        inp.type = "color";
        inp.value = col.toLowerCase();
        inp.setAttribute("aria-label", NT.PIECE_NAMES[i] + " 블록 색");
        inp.addEventListener("change", function () {
          settings.custom_theme.colors[i] = T.normColor(inp.value, col);
          saveSettings();
          if (settings.theme === CUSTOM_NAME) applyTheme();
          openThemes(CUSTOM_NAME);
        });
      })(i);
      var br = mk("div", "row", null, parent);
      mk("span", "lb", "배경/UI/블록 스타일 기준:", br);
      var selEl = mk("select", "sel", null, br);
      T.THEME_ORDER.forEach(function (n) {
        var o = mk("option", null, n, selEl); o.value = n;
        if (n === settings.custom_theme.base) o.selected = true;
      });
      selEl.addEventListener("change", function () {
        settings.custom_theme.base = selEl.value;
        settings.custom_theme = T.sanitizeCustom(settings.custom_theme);
        saveSettings();
        if (settings.theme === CUSTOM_NAME) applyTheme();
        openThemes(CUSTOM_NAME);
      });
      btn(parent, "색 기본값으로", function () {
        settings.custom_theme.colors = THEMES[settings.custom_theme.base].COLORS.slice();
        saveSettings();
        if (settings.theme === CUSTOM_NAME) applyTheme();
        openThemes(CUSTOM_NAME);
      }, "small");
    }

    function setTheme(name) {
      settings.theme = T.isThemeName(name) ? name : DEFAULT_THEME;
      applyTheme();
      saveSettings();
      if (c.getScreen() === "themes") openThemes(name);
    }

    // ---------------- settings page ----------------
    function keyLabel(k) { return k === "space" ? "Space" : k.length === 1 ? k.toUpperCase() : k; }

    function openSettings() {
      settingsFrom = c.getScreen() === "game" ? "game" : "menu";
      if (c.getScreen() === "game") c.leaveGame();
      c.setScreen("settings");
      buildSettings();
      c.showPage("pgSettings");
      setTrack("menu");
    }

    function closeSettings() {
      waitingKey = null;
      var runner = c.getRunner();
      if (settingsFrom === "game" && runner) {
        c.gotoGame();
        if (c.gameInProgress() || (runner.started && runner.paused)) { c.showPage("pgPause"); c.fillPause(); }
        else if (c.ended()) c.showOverCard();
      } else {
        c.goMenu();
      }
    }

    function handleKeyBind(e, key) {
      if (!waitingKey) return false;
      e.preventDefault();
      if (key === "escape") { waitingKey = null; buildSettings(); return true; }
      var used = Object.keys(settings.keys).some(function (a) { return a !== waitingKey && settings.keys[a] === key; });
      if (!used && key !== "shift_l" && key !== "shift_r") {
        settings.keys[waitingKey] = key;
        saveSettings();
      }
      waitingKey = null;
      buildSettings();
      return true;
    }

    function buildSettings() {
      var body = el.settingsBody;
      var keepScroll = el.pgSettings.scrollTop;
      body.innerHTML = "";
      function sec(t) { section(body, t); }
      function note(t, cls) { return mk("div", "note" + (cls ? " " + cls : ""), t, body); }
      function row(label) {
        var r = mk("div", "row", null, body);
        mk("span", "lb", label, r);
        return r;
      }
      function slider(label, value, lo, hi, unit, onChange, enabled) {
        var r = row(label);
        var inp = doc.createElement("input");
        inp.type = "range"; inp.min = lo; inp.max = hi; inp.step = 1; inp.value = value;
        if (enabled === false) inp.disabled = true;
        var v = mk("span", "val", value + unit);
        inp.addEventListener("input", function () { v.textContent = inp.value + unit; onChange(parseInt(inp.value, 10), false); });
        inp.addEventListener("change", function () { onChange(parseInt(inp.value, 10), true); });
        r.appendChild(inp); r.appendChild(v);
      }
      function toggle(label, get, set, enabled) {
        var r = row(label);
        var b = mk("button", "btn tog", null, r);
        if (enabled === false) b.disabled = true;
        function paint() { var on = get(); b.textContent = on ? "ON" : "OFF"; b.classList.toggle("on", on); }
        b.addEventListener("click", function () { set(!get()); paint(); });
        paint();
      }
      function button(label, t, fn) {
        var r = row(label);
        var b = mk("button", "btn", t, r);
        b.addEventListener("click", fn);
        return b;
      }

      // 🔊 소리
      var a = A(), audioOk = !!a;
      sec("🔊 소리");
      if (!audioOk) note("이 환경에서는 소리를 지원하지 않아요. 게임은 소리 없이 정상 동작합니다.", "pinkt");
      toggle("배경 음악", function () { return settings.bgm_on; }, function (on) {
        settings.bgm_on = !!on;
        if (A() && A().setBgmOn) A().setBgmOn(settings.bgm_on);
        saveSettings();
      }, audioOk);
      slider("배경 음악 볼륨", settings.bgm_volume, 0, 100, "", function (v, commit) {
        if (!commit) return;
        settings.bgm_volume = clamp(v, 0, 100);
        if (A() && A().setBgmVolume) A().setBgmVolume(settings.bgm_volume);
        saveSettings();
      }, audioOk);
      toggle("효과음", function () { return settings.sound; }, function (on) {
        settings.sound = !!on;
        if (A() && A().setSfxOn) A().setSfxOn(settings.sound);
        saveSettings();
      }, audioOk);
      slider("효과음 볼륨", settings.sfx_volume, 0, 100, "", function (v, commit) {
        if (!commit) return;
        settings.sfx_volume = clamp(v, 0, 100);
        if (A() && A().setSfxVolume) A().setSfxVolume(settings.sfx_volume);
        saveSettings();
        play("clear");
      }, audioOk);
      note("볼륨은 슬라이더에서 손을 뗄 때 적용돼요. 소리는 화면을 처음 터치한 뒤부터 나와요.");

      // ✨ 연출 효과
      sec("✨ 연출 효과");
      [["fx_particles", "줄 삭제 파티클"], ["fx_combo", "콤보 / 테트리스 / T-스핀 연출"],
       ["fx_perfect", "퍼펙트 클리어 연출"]].forEach(function (p) {
        toggle(p[1], function () { return settings[p[0]]; }, function (v) {
          settings[p[0]] = !!v; syncFxFlags(); saveSettings();
        });
      });

      sec("🎚 감도 조절 (단위 ms, 작을수록 빠름)");
      [["das", "좌우 반복 시작 (DAS)"], ["arr", "좌우 반복 간격 (ARR)"],
       ["soft_delay", "아래키 반복 시작"], ["soft_arr", "아래키 반복 간격"]].forEach(function (p) {
        var rg = NT.SENS_RANGE[p[0]];
        slider(p[1], settings.sensitivity[p[0]], rg[0], rg[1], "", function (v, commit) {
          settings.sensitivity[p[0]] = clamp(v, rg[0], rg[1]);
          var runner = c.getRunner();
          if (runner) runner.setSens(settings.sensitivity);
          if (commit) saveSettings();
        });
      });
      var dasRow = mk("div", "presets", null, body);
      [
        ["🐢 부드럽게 (170/45)", { das: 170, arr: 45, soft_delay: 85, soft_arr: 45 }],
        ["⚖️ 표준 (140/35)", { das: 140, arr: 35, soft_delay: 75, soft_arr: 38 }],
        ["⚡ 프로 (100/18)", { das: 100, arr: 18, soft_delay: 60, soft_arr: 25 }]
      ].forEach(function (item) {
        var curS = settings.sensitivity || NT.DEFAULT_SENS;
        var active = curS.das === item[1].das && curS.arr === item[1].arr;
        btn(dasRow, item[0], function () {
          settings.sensitivity = Object.assign({}, settings.sensitivity, item[1]);
          var runner = c.getRunner();
          if (runner) runner.setSens(settings.sensitivity);
          saveSettings();
          buildSettings();
        }, "small" + (active ? " pink" : ""));
      });
      if (NT.Calib) button("내게 맞는 감도 찾기 (테스트)", "🎯 감도 찾기", function () { NT.Calib.open(); });
      button("감도 기본값으로", "초기화", function () {
        settings.sensitivity = Object.assign({}, NT.DEFAULT_SENS);
        var runner = c.getRunner();
        if (runner) runner.setSens(settings.sensitivity);
        saveSettings();
        buildSettings();
      });
      note("◀ ▶ 버튼이나 키를 꾹 누르면 DAS 후 ARR 간격으로 반복 이동합니다. ▼ 버튼은 아래키 값을 사용해요.");

      sec("👆 터치 조작");
      slider("드래그 1칸 거리 (칸 너비 %)", settings.touch.drag, TOUCH_RANGE.drag[0], TOUCH_RANGE.drag[1], "%",
        function (v, commit) { settings.touch.drag = v; if (commit) saveSettings(); });
      slider("즉시 낙하 스와이프 거리 (칸 너비 %)", settings.touch.swipe, TOUCH_RANGE.swipe[0], TOUCH_RANGE.swipe[1], "%",
        function (v, commit) { settings.touch.swipe = v; if (commit) saveSettings(); });
      button("터치 기본값으로", "초기화", function () {
        settings.touch = Object.assign({}, TOUCH_DEFAULT); saveSettings(); buildSettings();
      });
      toggle("👇 스와이프 즉시 낙하", function () { return settings.swipeHardDrop; }, function (v) { settings.swipeHardDrop = v; saveSettings(); });
      toggle("🛡 하드드롭 중복 터치 방지 (140ms)", function () { return settings.hardDropGuard; }, function (v) { settings.hardDropGuard = v; saveSettings(); });
      toggle("✋ 왼손잡이 화면 배치 (좌우 반전)", function () { return settings.leftHanded; }, function (v) { settings.leftHanded = v; applyLayoutPrefs(); saveSettings(); });
      var scWrap = row("🎛 조작 버튼 크기");
      var scBtns = mk("div", "presets", null, scWrap);
      [[0.85, "작게 85%"], [1.0, "보통 100%"], [1.15, "크게 115%"]].forEach(function (pair) {
        var active = Math.abs((settings.btnScale || 1.0) - pair[0]) < 0.02;
        btn(scBtns, pair[1], function () {
          settings.btnScale = pair[0];
          applyLayoutPrefs();
          if (c.layout) c.layout();
          saveSettings();
          buildSettings();
        }, "small" + (active ? " pink" : ""));
      });
      var tcWrap = row("🖥 하단 터치 버튼 표시");
      var tcBtns = mk("div", "presets", null, tcWrap);
      [["auto", "자동(PC 숨김)"], ["on", "항상 켜기"], ["off", "항상 끄기"]].forEach(function (pair) {
        var active = (settings.touchControls || "auto") === pair[0];
        btn(tcBtns, pair[1], function () {
          settings.touchControls = pair[0];
          applyLayoutPrefs();
          if (c.layout) c.layout();
          saveSettings();
          buildSettings();
        }, "small" + (active ? " pink" : ""));
      });
      toggle("🔔 매치 시작 OS 알림 (최소화 시)", function () { return !!settings.osNotify; }, function (v) {
        if (v && c.requestOsNotify) {
          c.requestOsNotify(function (perm) {
            settings.osNotify = (perm === "granted");
            saveSettings();
            buildSettings();
          });
          return;
        }
        settings.osNotify = false;
        saveSettings();
      });
      toggle("📳 진동 피드백 (햅틱)", function () { return settings.haptic; }, function (v) { settings.haptic = v; if (v) haptic("clear"); saveSettings(); });
      toggle("☀ 화면 꺼짐 방지 (Wake Lock)", function () { return settings.wakeLock; }, function (v) { settings.wakeLock = v; if (!v) WakeLock.release(); saveSettings(); });
      note("보드: 좌우 드래그 = 이동 · 아래로 스와이프 = 즉시 낙하 · 탭 = 시계 회전");

      sec("🎮 게임");
      toggle("레벨업 모드 (일반 모드)", function () { return settings.level_mode; }, setLevelMode);
      button("스킨 및 테마", "🎨 " + settings.theme, function () { settingsFrom = "menu"; openThemes(null); });

      sec("🖼 배경화면");
      settings.bg_opts = c.sanitizeBgOpts(settings.bg_opts);
      var bgImg = c.getBgImg ? c.getBgImg() : null;
      button("배경 이미지 (보드 뒤)", "🖼 배경 변경", function () { el.bgFile.value = ""; el.bgFile.click(); });
      if (bgImg) {
        var pvWrap = mk("div", "bgPrevWrap", null, body);
        var pvCv = mk("canvas", null, null, pvWrap);
        pvCv.id = "bgPrevCv";
        mk("div", "note", "미리보기를 손가락으로 드래그해 초점을 이동하세요.", pvWrap);

        function pvDims() {
          return settings.bg_opts.scope === "screen" ? [240, 150] : [130, 260];
        }
        function drawBgPreview() {
          var dim = pvDims(), tw = dim[0], thh = dim[1];
          var dpr = c.getDpr();
          pvCv.style.width = tw + "px";
          pvCv.style.height = thh + "px";
          pvCv.width = Math.round(tw * dpr);
          pvCv.height = Math.round(thh * dpr);
          var g = pvCv.getContext("2d");
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          var curTh = c.getTheme ? c.getTheme() : { C_BG: "#0F1016", C_CYAN: "#00F5FF" };
          c.renderBgCanvas(g, bgImg, tw, thh, settings.bg_opts, curTh.C_BG);
          if (settings.bg_opts.scope === "screen") {
            var bh = Math.round(thh * 0.80), bw = Math.max(32, Math.round(bh / 2));
            var bx = Math.round((tw - bw) / 2 - tw * 0.12), by = Math.round((thh - bh) / 2);
            g.save();
            g.strokeStyle = curTh.C_CYAN;
            g.lineWidth = 1.5;
            g.setLineDash([4, 3]);
            g.strokeRect(bx, by, bw, bh);
            g.restore();
          }
        }
        var drag = null;
        pvCv.addEventListener("pointerdown", function (e) {
          e.preventDefault();
          drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
          if (pvCv.setPointerCapture) { try { pvCv.setPointerCapture(e.pointerId); } catch (er) {} }
        });
        pvCv.addEventListener("pointermove", function (e) {
          if (!drag || e.pointerId !== drag.id) return;
          e.preventDefault();
          var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
          drag.x = e.clientX; drag.y = e.clientY;
          var dim = pvDims();
          var iw = bgImg.naturalWidth || bgImg.width, ih = bgImg.naturalHeight || bgImg.height;
          c.applyBgDrag(settings.bg_opts, iw, ih, dim[0], dim[1], dx, dy);
          drawBgPreview();
        });
        function endDrag(e) {
          if (!drag || e.pointerId !== drag.id) return;
          drag = null;
          c.rebuildBackground();
          saveSettings();
        }
        pvCv.addEventListener("pointerup", endDrag);
        pvCv.addEventListener("pointercancel", endDrag);

        function segRow(label, key, choices) {
          var r = row(label);
          var box = mk("div", "segRow", null, r);
          var btns = {};
          function paint() {
            choices.forEach(function (ch) { btns[ch[0]].classList.toggle("on", settings.bg_opts[key] === ch[0]); });
          }
          choices.forEach(function (ch) {
            var b = mk("button", "btn", ch[1], box);
            b.addEventListener("click", function () {
              settings.bg_opts[key] = ch[0];
              paint();
              drawBgPreview();
              c.rebuildBackground();
              saveSettings();
            });
            btns[ch[0]] = b;
          });
          paint();
        }
        segRow("맞춤 방식", "fit", [["cover", "채우기"], ["contain", "전체 맞춤"]]);
        segRow("적용 범위", "scope", [["board", "보드만"], ["screen", "화면 전체"]]);
        slider("확대 (%)", Math.round(settings.bg_opts.zoom * 100), 100, 300, "%", function (v, commit) {
          settings.bg_opts.zoom = clamp(v / 100, 1, 3);
          drawBgPreview();
          if (commit) { c.rebuildBackground(); saveSettings(); }
        });
        slider("어두움 (%)", Math.round(settings.bg_opts.dim), 0, 80, "%", function (v, commit) {
          settings.bg_opts.dim = clamp(v, 0, 80);
          drawBgPreview();
          if (commit) { c.rebuildBackground(); saveSettings(); }
        });
        button("초점·확대 되돌리기", "↺ 중앙 초기화", function () {
          settings.bg_opts.pos_x = 0.5;
          settings.bg_opts.pos_y = 0.5;
          settings.bg_opts.zoom = 1.0;
          c.rebuildBackground();
          saveSettings();
          buildSettings();
        });
        toggle("🌐 내 배경 상대에게 공유", function () { return !!settings.bg_opts.share_bg; }, function (v) {
          settings.bg_opts.share_bg = !!v;
          c.syncShareBg();
          saveSettings();
        });
        drawBgPreview();
      }
      toggle("👁 관전 시 상대 배경 보기", function () { return !!settings.bg_opts.show_opp_bg; }, function (v) {
        settings.bg_opts.show_opp_bg = !!v;
        saveSettings();
      });
      button("기본 배경으로", "배경 초기화", function () {
        c.clearBg();
        bgNote = "기본 배경으로 되돌렸어요.";
        buildSettings();
      });
      if (bgNote) note(bgNote, "cyant");

      sec("⌨ 조작키 (키보드)");
      KEY_ACTIONS.forEach(function (act) {
        var b = button(act, keyLabel(settings.keys[act]), function () {
          waitingKey = act;
          buildSettings();
        });
        b.classList.add("keyBtn");
        if (waitingKey === act) { b.classList.add("wait"); b.textContent = "키 입력..."; }
      });
      button("기본 키로 복구", "초기화", function () {
        settings.keys = Object.assign({}, NT.DEFAULT_KEYS); waitingKey = null; saveSettings(); buildSettings();
      });
      note("Shift 키는 항상 홀드로 동작합니다. Esc = 일시정지 / 뒤로.");
      var v = note("NEON TETRIS v" + NT.VERSION + "-mobile (PC 크로스플레이 지원)");
      v.style.marginTop = "18px";
      el.pgSettings.scrollTop = keepScroll;
    }

    function onBgFile() {
      var f = el.bgFile.files && el.bgFile.files[0];
      if (!f) return;
      c.importBackground(f, function (ok, saved) {
        if (!ok) bgNote = "이미지를 불러올 수 없어요.";
        else if (saved === false) bgNote = "배경화면을 적용했어요. (저장 공간이 부족해 다음 실행 때는 기본 배경이에요)";
        else bgNote = "배경화면을 적용했어요.";
        if (c.getScreen() === "settings") buildSettings();
      });
    }

    // ---------------- 패치 노트 (데이터: patchnotes_v5.10.js ← patchnotes.py 자동 생성) ----------------
    var PATCH_SEEN_KEY = "nt_patch_seen";
    var PATCH_TAGS = { "신규": "new", "변경": "chg", "수정": "fix", "밸런스": "bal" };

    var WEB_PATCH_NOTES = [
      {
        version: "6.1.3",
        date: "2026-12-24",
        title: "스왑 모드 하드드롭(Space) 즉시 탈락 버그 수정",
        sections: [
          {
            name: "수정",
            items: [
              "swap_ui_v5.12.js doHardDrop()에서 hard_drop()이 이미 내부 lock()을 호출한 뒤 lockTetrisPiece()가 lock()을 한 번 더 호출해 새로 스폰된 블록이 상단 lockout(즉시 탈락)되던 버그 수정",
              "스왑 모드 하드드롭 회귀 테스트 추가 및 전체 JS·CSS 캐시 버스팅 쿼리(?v=6.1.3) · sw.js 캐시명 neontetris-mobile-v6.1.3 갱신"
            ]
          }
        ]
      },
      {
        version: "6.1.2",
        date: "2026-12-18",
        title: "게임 보드 블록 미표시(ReferenceError) 수정",
        sections: [
          {
            name: "수정",
            items: [
              "ui_renderer_v5.11.js 내부 미정의 전역 참조(runner · lastSummary · lastRank)를 _runner() / _lastSummary() / _lastRank() 접근자로 수정하고 bg === \"_screen()\" 오타를 \"screen\"으로 복구",
              "ui_v5.8.js에서 누락된 spectating() 헬퍼를 추가해 게임 시작 시 updateLabels() ReferenceError 해결",
              "전체 JS·CSS 캐시 버스팅 쿼리(?v=6.1.2) 및 sw.js 캐시명 neontetris-mobile-v6.1.2 갱신"
            ]
          }
        ]
      },
      {
        version: "6.1.1",
        date: "2026-12-18",
        title: "부팅 ReferenceError 수정 · 전체 스크립트 캐시 버스팅",
        sections: [
          {
            name: "수정",
            items: [
              "ui_v5.8.js / ui_renderer_v5.11.js 초기화 시 발생하던 ReferenceError(drawGrid · FONT · th) 수정으로 버튼/탭 클릭 무반응 문제 해결",
              "tetris_mobile_v5.8.html의 로컬 JS 25개 및 CSS 전체에 ?v=6.1.1 캐시 버스팅 쿼리 적용, sw.js 캐시명 neontetris-mobile-v6.1.1 갱신",
              "전체 부팅 및 버튼/탭 클릭 바인딩 회귀 테스트(tests/test_full_boot.test.js) 추가"
            ]
          }
        ]
      },
      {
        version: "6.1.0",
        date: "2026-12-18",
        title: "3탭 시작 화면 · 스왑/퓨전 멀티플레이 · 멀티 AI 가드레일",
        sections: [
          {
            name: "신규",
            items: [
              "시작 화면 상단 3탭 분리형 개편 (⚔️ 대전 기본 탭 · 🎮 싱글·뿌테 · ⚙️ 기록·설정)",
              "스왑(s)·퓨전(f) 온라인 멀티플레이 지원: 대기실 게임 종류 순환 선택, 공격 송수신/방해줄 변환, 관전 호환 스냅샷, 서렌·탈락·승패 연동",
              "멀티 AI 협업 가드레일(GEMINI.md · AGENTS.md · CLAUDE.md) 및 GitHub Actions 자동 검증 워크플로 추가"
            ]
          },
          {
            name: "수정",
            items: [
              "style_v5.8.css 캐시 버스팅 쿼리(?v=6.1.0) 및 sw.js 캐시 갱신으로 시작 화면 구버전 CSS 잔존 문제 해결",
              "브라우저 탭 제목을 NEON TETRIS v6.1.0으로 동기화"
            ]
          }
        ]
      },
      {
        version: "6.0.0",
        date: "2026-12-17",
        title: "Web/PWA 단일 통합 · 스왑/퓨전 모드 · AI 시리즈전 · PC 편의 기능",
        sections: [
          {
            name: "신규",
            items: [
              "스왑 모드 (테트리스↔뿌요): 25초마다 3·2·1 카운트다운 후 보드 자동 교체, 교체 전후 연속 클리어 시 스왑 콤보 보너스(+500×콤보) 및 최고 점수 저장",
              "퓨전 모드 (테트리스+뿌요): 단일 10×20 보드에서 테트리미노와 뿌요 혼합 낙하, 테트리미노가 뿌요를 밟고 위로 튕겨 올리는 물리 및 동시 액티브 체인·최고 점수 저장",
              "AI 대전 시리즈전 (FT1 / FT2 / FT3) 및 세트 종료 후 3초 자동 다음 세트 전환 추가",
              "PC 편의 기능: 마우스/키보드 환경(pointer: fine) 하단 터치바 자동 숨김(설정에서 자동/켜기/끄기 전환), 탭 비활성 시 제목 깜빡임 및 OS 웹 알림 토글, 새 버전 SW 업데이트 토스트 추가"
            ]
          },
          {
            name: "변경",
            items: [
              "PC·태블릿·모바일을 Web/PWA 단일 코드베이스로 통합 (기존 Python 버전은 레거시 동결, ?pc=1로 안내 페이지 유지)",
              "태블릿/iPad PWA 가로·세로 회전 잠금 해제 (manifest orientation: any)",
              "코어·AI·멀티 규칙·관전·MQTT·레이아웃·렌더러 모듈 클린 아키텍처 분리"
            ]
          }
        ]
      }
    ];

    function patchNotes() {
      var n = Array.isArray(NT.PATCH_NOTES) ? NT.PATCH_NOTES : [];
      var merged = WEB_PATCH_NOTES.concat(n);
      var seen = {};
      return merged.filter(function (x) {
        if (!x || typeof x.version !== "string" || seen[x.version]) return false;
        seen[x.version] = true;
        return true;
      });
    }
    function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
    function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
    function hasSavedData() {           // nt54_* 가 하나도 없으면 첫 실행 (업데이트가 아님)
      try {
        var ls = global.localStorage;
        for (var i = 0; i < ls.length; i++) if (String(ls.key(i)).indexOf("nt54_") === 0) return true;
      } catch (e) { /* ignore */ }
      return false;
    }

    /** 한 버전의 섹션(태그 + • 항목). limit 개를 넘으면 '… 외 N개' */
    function fillPatchSections(parent, note, limit) {
      var shown = 0, total = 0;
      (Array.isArray(note.sections) ? note.sections : []).forEach(function (sec) {
        var items = (sec && Array.isArray(sec.items)) ? sec.items : [];
        if (!items.length) return;
        total += items.length;
        if (limit && shown >= limit) return;
        var name = String(sec.name || "");
        mk("div", "pnTag " + (PATCH_TAGS[name] || "etc"), name, parent);
        var ul = mk("ul", "pnList", null, parent);
        items.forEach(function (it) {
          if (limit && shown >= limit) return;
          shown++;
          mk("li", null, String(it), ul);
        });
      });
      if (total > shown) mk("div", "note", "… 외 " + (total - shown) + "개 (전체 보기에서 확인)", parent);
    }

    function openPatchNotes() {
      var body = openView("patchnotes", "📜 패치 노트");
      var notes = patchNotes();
      mk("div", "note", "현재 게임 v" + NT.VERSION + " · 위아래로 밀어서 스크롤", body);
      if (!notes.length) { plain(body, "패치 노트 데이터를 불러오지 못했어요."); return; }
      notes.forEach(function (n, i) {
        var card = mk("div", "pnCard" + (i === 0 ? " latest" : ""), null, body);
        var head = mk("div", "pnHead", null, card);
        mk("span", "pnVer", "v" + n.version, head);
        if (i === 0) mk("span", "pnBadge", "최신", head);
        if (n.date) mk("span", "pnDate", String(n.date), head);
        if (n.title) mk("div", "pnTitle", String(n.title), card);
        fillPatchSections(card, n, 0);
      });
      lsSet(PATCH_SEEN_KEY, notes[0].version);
      closePatchPopup();
    }

    var patchPopup = null;
    function closePatchPopup() {
      if (!patchPopup) return;
      try { patchPopup.remove(); } catch (e) { /* ignore */ }
      patchPopup = null;
      doc.removeEventListener("keydown", patchPopupKey, true);
    }
    function patchPopupKey(e) {
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); closePatchPopup(); }
    }
    function showPatchPopup(note) {
      closePatchPopup();
      var ov = mk("div", "page dim show pnPop", null, doc.body);
      ov.id = "pgPatch";
      var card = mk("div", "card pnPopCard", null, ov);
      mk("div", "pnKicker", "✨ 업데이트 완료", card);
      mk("h2", "pnPopTitle", "새 버전 v" + note.version + " 패치 노트", card);
      if (note.title) mk("div", "pnTitle", String(note.title), card);
      var box = mk("div", "pnPopBody", null, card);
      fillPatchSections(box, note, 8);
      btn(card, "📜 전체 패치 노트", function () { closePatchPopup(); openPatchNotes(); });
      btn(card, "닫기", closePatchPopup, "pink");
      ov.addEventListener("click", function (e) { if (e.target === ov) closePatchPopup(); });
      doc.addEventListener("keydown", patchPopupKey, true);
      patchPopup = ov;
      return ov;
    }

    /** 업데이트 후 처음이면 '새 버전 패치 노트' 팝업을 한 번만 (localStorage nt_patch_seen) */
    function checkPatchNotes() {
      var notes = patchNotes();
      if (!notes.length) return false;
      var latest = notes[0].version;
      if (lsGet(PATCH_SEEN_KEY) === latest) return false;
      if (c.getScreen() !== "menu") return false;            // 초대 링크 등으로 다른 화면이면 다음 실행 때
      var update = hasSavedData();
      lsSet(PATCH_SEEN_KEY, latest);
      if (!update) return false;                               // 첫 실행은 기록만
      showPatchPopup(notes[0]);
      return true;
    }

    var patchModal = null;
    function closePatchModal() {
      if (!patchModal) return;
      try { patchModal.remove(); } catch (e) { /* ignore */ }
      patchModal = null;
      doc.removeEventListener("keydown", patchModalKey, true);
    }
    function patchModalKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePatchModal(); }
    }
    var guideModal = null;
    function closeGuideModal() {
      if (!guideModal) return;
      try { guideModal.remove(); } catch (e) { /* ignore */ }
      guideModal = null;
      doc.removeEventListener("keydown", guideModalKey, true);
    }
    function guideModalKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeGuideModal(); }
    }
    function openGuideModal() {
      if (guideModal) { closeGuideModal(); return; }
      closePatchModal();
      var r = c.getRunner && c.getRunner();
      if (c.getScreen() === "game" && r && r.mode !== "multi" && !r.paused && !r.game_over && !r.counting) {
        try { r.pause(c.now ? c.now() : (global.performance ? global.performance.now() : Date.now())); } catch (e) { /* ignore */ }
      }
      var ov = mk("div", "page dim show gdModal", null, doc.body);
      ov.id = "pgGuideModal";
      var card = mk("div", "card gdCard", null, ov);
      var hdr = mk("div", "gdHdr", null, card);
      mk("h2", "", "📖 게임 가이드", hdr);
      btn(hdr, "✕ 닫기", closeGuideModal, "pink");

      var tabs = [
        { id: "controls", label: "🎮 조작법", secs: [
          { t: "모바일 터치 조작", items: [
            "보드 좌우 드래그 = 이동 · 아래로 스와이프 = 즉시 낙하 · 보드 탭 = 시계 회전",
            "하단 ◀ / 회전 / ▶ 버튼과 우측 HOLD · ▼ · ↺ · Ⅱ 버튼 지원",
            "설정에서 원터치 DAS/ARR 프리셋, 버튼 크기, 왼손잡이 배치, 진동 조절 가능"
          ]},
          { t: "PC 기본 조작키", items: [
            "A/D 이동 · S 소프트드롭 · Space 즉시낙하 · W/Q 회전 · C/Shift 홀드",
            "P 일시정지 · F1 패치노트 · F2 게임 가이드 · F11 전체화면"
          ]}
        ]},
        { id: "rules", label: "🧱 규칙·점수", secs: [
          { t: "테트리스 핵심 규칙", items: [
            "7-Bag: 7종 블록이 한 세트씩 무작위 등장",
            "SRS 회전 & T-스핀: T 블록을 틈새에 끼워 회전하면 높은 점수와 강력한 공격",
            "Back-to-Back (B2B): 4줄 테트리스 또는 T-스핀 연속 성공 시 보너스",
            "퍼펙트 클리어(PC): 보드를 완전히 비우면 큰 보너스 공격"
          ]},
          { t: "뿌요뿌요 규칙", items: [
            "같은 색 뿌요 4개 이상 연결 시 제거 · 연쇄가 길수록 방해뿌요 급증",
            "3열(X) 상단이 막히면 패배 · 내 연쇄로 상대 방해뿌요 상쇄 가능"
          ]}
        ]},
        { id: "attack", label: "⚔️ 공격·환산", secs: [
          { t: "테트리스 기본 공격표", items: [
            "싱글 0줄 · 더블 1줄 · 트리플 2줄 · 테트리스(4줄) 4줄",
            "T-스핀: 줄 수 × 2배 (싱글 2 / 더블 4 / 트리플 6줄) · B2B +1줄 · PC +10줄"
          ]},
          { t: "테트리스 ↔ 뿌요 환산", items: [
            "테트리스 1줄 = 뿌요 방해뿌요 6개 (1줄), 소수점 공격은 다음 공격으로 캐리"
          ]}
        ]},
        { id: "spectate", label: "👀 관전·이모지", secs: [
          { t: "TETR.IO 스타일 관전", items: [
            "다인전 그리드 ↔ 포커스 + 미니 스트립 전환, AUTO-CAM 자동 추적 지원",
            "플레이어 카드 탭으로 집중 관전, 하단 이모지 버튼(🔥 👏 😱 😂 💀) 전송",
            "하단 💬 채팅 바에서 띄어쓰기 포함 최대 100자 실시간 채팅 가능"
          ]}
        ]},
        { id: "mix", label: "🔄 스왑·퓨전", secs: [
          { t: "스왑 모드 (테트리스↔뿌요)", items: [
            "테트리스 보드와 뿌요 보드를 동시에 운용하며 25초마다 3·2·1 카운트다운 후 자동 교체",
            "교체 전후 3.5초 이내에 두 보드에서 연속 클리어하면 스왑 콤보 보너스(+500 × 콤보)",
            "한쪽 보드라도 상단이 막히면 게임오버 · 최고 점수는 자동 저장"
          ]},
          { t: "퓨전 모드 (테트리스+뿌요)", items: [
            "단일 10×20 보드에서 뿌요 2쌍 → 테트리미노 1개 리듬으로 혼합 낙하 (홀드·고스트 지원)",
            "테트리미노는 뿌요를 밟고 통과해 착지하며, 깔린 뿌요는 테트리미노 위로 튕겨 올라감",
            "10칸 가로줄 삭제와 같은 색 뿌요 4개 이상 제거가 연쇄로 이어지는 액티브 체인으로 고득점"
          ]}
        ]}
      ];
      var cur = "controls";
      var tbar = mk("div", "gdTabs", null, card);
      var body = mk("div", "gdBody", null, card);
      var btnMap = {};
      function render() {
        body.textContent = "";
        tabs.forEach(function (tb) {
          if (btnMap[tb.id]) btnMap[tb.id].classList.toggle("on", tb.id === cur);
          if (tb.id !== cur) return;
          tb.secs.forEach(function (s) {
            var secEl = mk("div", "gdSec", null, body);
            mk("h3", "", s.t, secEl);
            var ul = mk("ul", "", null, secEl);
            s.items.forEach(function (it) { mk("li", "", it, ul); });
          });
        });
      }
      tabs.forEach(function (tb) {
        var b = mk("button", "gdTab", tb.label, tbar);
        b.type = "button";
        b.addEventListener("click", function () { cur = tb.id; render(); });
        btnMap[tb.id] = b;
      });
      render();
      ov.addEventListener("click", function (e) { if (e.target === ov) closeGuideModal(); });
      doc.addEventListener("keydown", guideModalKey, true);
      guideModal = ov;
    }

    function openPatchModal() {
      closeGuideModal();
      closePatchModal();
      var notes = patchNotes();
      var ov = mk("div", "page dim show pnPop pnModal", null, doc.body);
      ov.id = "pgPatchModal";
      var card = mk("div", "card pnModalCard", null, ov);
      var hdr = mk("div", "pnModalHdr", null, card);
      mk("h2", "pnPopTitle", "📜 패치 노트 v" + NT.VERSION, hdr);
      var hdrBtns = mk("div", "pnModalHdr", null, hdr);
      var copyBtn = btn(hdrBtns, "📋 복사", function () {
        if (!notes.length) return;
        var n0 = notes[0];
        var txt = "NEON TETRIS v" + n0.version + (n0.date ? " (" + n0.date + ")" : "") + "\n" + (n0.title || "") + "\n" +
          (n0.sections || []).map(function (s) {
            return "[" + s.name + "]\n" + (s.items || []).map(function (it) { return "- " + it; }).join("\n");
          }).join("\n");
        var nav = global.navigator;
        if (nav && nav.clipboard && nav.clipboard.writeText) {
          nav.clipboard.writeText(txt).then(function () { copyBtn.textContent = "✅ 복사됨"; }, function () {});
        }
      }, "small");
      btn(hdrBtns, "✕", closePatchModal, "small pink");

      var curCat = "전체";
      var fbar = mk("div", "pnFilters", null, card);
      var list = mk("div", "pnModalList", null, card);
      var fbtns = {};

      function renderModalList() {
        list.innerHTML = "";
        if (!notes.length) { plain(list, "패치 노트 데이터를 불러오지 못했어요."); return; }
        var shown = 0;
        notes.forEach(function (n, i) {
          var secs = (n.sections || []).filter(function (s) { return curCat === "전체" || s.name === curCat; });
          if (!secs.length) return;
          shown++;
          var cardN = mk("div", "pnCard" + (i === 0 ? " latest" : ""), null, list);
          var det = mk("details", "pnDet", null, cardN);
          if (i === 0 || curCat !== "전체") det.setAttribute("open", "");
          var sum = mk("summary", "pnHead", null, det);
          mk("span", "pnVer", "v" + n.version, sum);
          if (i === 0) mk("span", "pnBadge", "최신", sum);
          if (n.date) mk("span", "pnDate", String(n.date), sum);
          if (n.title) mk("div", "pnTitle", String(n.title), det);
          fillPatchSections(det, { sections: secs }, 0);
        });
        if (!shown) plain(list, "해당 분류의 패치 노트가 없어요.");
        lsSet(PATCH_SEEN_KEY, notes[0].version);
      }

      ["전체", "신규", "밸런스", "변경", "수정"].forEach(function (cat) {
        var b = btn(fbar, cat, function () {
          curCat = cat;
          Object.keys(fbtns).forEach(function (k) { fbtns[k].classList.toggle("on", k === cat); });
          renderModalList();
        }, "small");
        fbtns[cat] = b;
      });
      fbtns["전체"].classList.add("on");
      renderModalList();

      ov.addEventListener("click", function (e) { if (e.target === ov) closePatchModal(); });
      doc.addEventListener("keydown", patchModalKey, true);
      patchModal = ov;
      return ov;
    }

    return {
      openStats: openStats,
      openPatchNotes: openPatchNotes,
      openGuideModal: openGuideModal,
      closeGuideModal: closeGuideModal,
      openPatchModal: openPatchModal,
      closePatchModal: closePatchModal,
      checkPatchNotes: checkPatchNotes,
      closePatchPopup: closePatchPopup,
      showLastResults: showLastResults,
      openResults: openResults,
      playAgain: playAgain,
      openAchievements: openAchievements,
      openThemes: openThemes,
      setTheme: setTheme,
      openSettings: openSettings,
      closeSettings: closeSettings,
      buildSettings: buildSettings,
      onBgFile: onBgFile,
      handleKeyBind: handleKeyBind
    };
  };
})(window);
