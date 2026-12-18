/*
 * NEON TETRIS v5.4-mobile — multi_v5.4.js
 * ---------------------------------------------------------------
 * Stage 4: multiplayer UI, a port of the Tetris class multiplayer parts of tetris.py (v5.3):
 *   lobby (build_lobby: nickname, 방 만들기, 방 코드로 참가) · waiting room (build_waiting:
 *   up to 40 players, ready toggle, host rules presets / entries / 내 프리셋, per-player limits,
 *   live RULES sharing, start) · versus (begin_multiplayer, after_lock_multi attack + target,
 *   ATTACK -> incoming garbage (offset / rise are in GameCore), ELIMINATED, RESULT ranking,
 *   finish_multi_win, on_net_lost, leave_match, play_again -> waiting room) · spectate panel
 *   (spec_ensure / set_spec / cycle_spec, BOARD snapshots, board_loop 0.2 s + only-if-changed).
 * Network: window.NT.Net (net_v5.4.js), events polled every 50 ms like net_tick().
 * Mobile differences (no behaviour change in the match itself):
 *   - no LAN mode (browsers cannot open UDP/TCP sockets) - one-line note in the lobby
 *   - Tab / V also work, plus a 🎯 button (target) and the spectate panel's ◀ ▶ / tap (next)
 *   - the opponent's score is never shown in the spectate panel
 *   - Ⅱ in a match shows a "VERSUS" card (☰ 나가기 = eliminated) instead of a yes/no box
 *   - ?broker=ws(s)://host:port/path overrides the MQTT broker (tests / self-hosting);
 *     ?join=CODE opens the lobby with the room code filled in (share link)
 * Exposed as window.NT.Multi.
 */
(function (global) {
  "use strict";

  var NT = global.NT, doc = global.document;
  if (!NT || !NT.UI || !NT.NetworkManager || !doc) return;
  var UI = NT.UI, H = NT.HEIGHT;
  var CFG = NT.NetConfig, MAX_PLAYERS = CFG.MAX_PLAYERS;
  var LIMIT_KEYS = NT.LIMIT_KEYS;
  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  // ---------------- broker override (?broker=ws://localhost:PORT/mqtt) ----------------
  var brokerOverride = null;
  (function () {
    var m = /[?&]broker=([^&#]*)/.exec(global.location.search || "");
    if (!m) return;
    var url;
    try { url = decodeURIComponent(m[1]); } catch (e) { return; }
    if (!/^wss?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?(\/[A-Za-z0-9._~\/-]*)?$/.test(url)) return;
    brokerOverride = url;
    var old = NT.Net;
    // opts.url 로 브로커 지정 (opts.transport 는 WebSocket 팩토리 자리 — MiniMqtt 를 넘기면 연결 불가)
    NT.Net = new NT.NetworkManager({ url: url });
    NT.Net.nickname = old.nickname;
  })();
  var net = NT.Net;
  // 앱 복귀(visibilitychange)/온라인 복구 시 즉시 링크 점검(wake), pagehide 시 정리 — 기본 브로커에도 적용
  if (typeof net.installLifecycle === "function") net.installLifecycle(global, doc);

  // ---------------- state (tetris.py Tetris.__init__ multiplayer fields) ----------------
  var settings = UI.settings;
  if (settings.nickname) net.nickname = settings.nickname;
  settings.nickname = net.nickname;

  var st = {
    limits: new Map(),            // 방장이 설정한 개별 제약 nick -> {제약: true}
    roomRules: NT.sanitizeRules(null),
    roomLimits: {},
    roomRulesSet: false,
    matchLimits: {},
    matchRules: NT.sanitizeRules(null),
    netInMatch: false,            // 대전 진행 중 (결과 신호를 받기 전까지)
    targetMode: "RANDOM",
    lastAttacker: null,
    matchIds: [],
    deadIds: new Set(),
    aliveNow: 0,
    matchResult: null,
    players: [],
    specTarget: null,             // 지금 보고 있는 상대
    specData: null,
    lastSnap: null,
    boardTimer: null,
    matchKinds: {},               // {nick: "t" | "p"}
    myKind: "t",                  // 내 게임 종류 ("t" | "p")
    puyoDead: false,
    puyoLastStats: { score: 0, max_chain: 0, cleared_puyos: 0 },
    attackCarry: 0,               // 뿌요->테트리스 공격 이월
    atkMultCarry: 0,              // 개인 공격 배율 소수점 캐리
    seriesScores: {},             // FT2/FT3 현재 시리즈 세트 스코어 {nick: wins}
    sessionWins: {},              // 방 누적 승수 {nick: wins}
    seriesNextTimer: null,        // 시리즈 자동 다음 세트 타이머
    spectator: false,             // 관전자 모드
    specReturnTimer: null,
    chatLog: [],                  // [{id, text, emote}] 최근 40줄
    specBgImgs: {},               // {nick: Image} RAM 전용 상대 배경 캐시
    specBgRequested: new Set(),   // 이번 판 BG_REQ 발송 완료한 닉네임
    backGuard: false,             // 대전 중 뒤로가기 가드 활성 여부
    // TETR.IO-style spectate stage state
    specBoards: {},               // {nick: parsedBoard}
    elimRank: {},                 // {nick: rank}
    specView: "auto",             // "auto" | "grid" | "focus"
    specPage: 0,
    specAutoCam: false,
    specAutoCamTs: 0,
    specMatchStart: 0,
    specKillFeed: [],             // [{ts, text}]
    specBeams: [],                // [{src, dst, n, t0}]
    specFloatEmotes: [],          // [{ts, nick, text, emote}]
    specLastAtkSeq: {},           // {nick: lastSeq}
    specLastAttacker: {},         // {victim: {by, ts}}
    specHitFlash: {},             // {nick: ts}
    specBoardBoxes: {},           // {nick: [x1,y1,x2,y2]}
    specCardRects: [],            // [{x1,y1,x2,y2,nick}]
    specRaf: 0,
    specDirty: false,
    stageOpen: false,
    puyoSentTotal: 0,
    lastEvtText: "",
    lastEvtTs: 0,
    atkSeq: 0,
    lastAtkTo: "",
    lastAtkTs: 0
  };

  function clearSpecBg() {
    st.specBgImgs = {};
    st.specBgRequested = new Set();
    if (UI.spec && UI.spec.setBg) UI.spec.setBg(null);
  }
  var QUICK_EMOTES = ["👍", "🔥", "😱", "😂", "👏"];
  var refs = {};

  function runner() { return UI.runner; }
  function isPuyoMatch() { return st.myKind === "p" && !st.spectator && !!(NT.PuyoUI && NT.PuyoUI.isVersus()); }
  function isSwapMatch() { return st.myKind === "s" && !st.spectator && !!(NT.SwapUI && NT.SwapUI.isVersus()); }
  function isFusionMatch() { return st.myKind === "f" && !st.spectator && !!(NT.FusionUI && NT.FusionUI.isVersus()); }
  function activeAltUI() {
    if (isPuyoMatch()) return NT.PuyoUI;
    if (isSwapMatch()) return NT.SwapUI;
    if (isFusionMatch()) return NT.FusionUI;
    return null;
  }
  function kindLabel(k) {
    return k === "p" ? "🟢 뿌요뿌요" : k === "s" ? "🔄 스왑" : k === "f" ? "🧬 퓨전" : "🧱 테트리스";
  }
  function isMulti() { var r = runner(); return !!activeAltUI() || !!(r && r.mode === "multi"); }
  function me() { return net.nickname; }
  function dirty() { UI.markDirty(); }
  function setStatus(text) {
    var alt = activeAltUI();
    if (alt) { alt.setStatus(text); return; }
    var r = runner(); if (r) { r.status = text; dirty(); }
  }
  function cleanNick(v) { return NT.NetUtil.cleanNick(v); }
  function limitsObj() {             // Map -> plain object (own keys only, any nickname)
    var o = {};
    st.limits.forEach(function (d, n) {
      Object.defineProperty(o, n, { value: d, enumerable: true, writable: true, configurable: true });
    });
    return o;
  }
  function getLim(obj, nick) { return obj && nick !== null && nick !== undefined && hasOwn(obj, nick) ? obj[nick] : null; }
  function limitLabels(lim) {
    return NT.formatLimitTags ? NT.formatLimitTags(lim) : LIMIT_KEYS.filter(function (k) { return lim && lim[k[0]]; }).map(function (k) { return k[1]; }).join(", ");
  }
  function saveSettings() { settings.nickname = net.nickname; UI.saveSettings(); }

  // ---------------- small DOM helpers ----------------
  function mk(tag, cls, txt, parent) {
    var d = doc.createElement(tag);
    if (cls) d.className = cls;
    if (txt !== undefined && txt !== null) d.textContent = txt;
    if (parent) parent.appendChild(d);
    return d;
  }
  function btn(parent, label, fn, cls) {
    var b = mk("button", "btn" + (cls ? " " + cls : ""), label, parent);
    b.addEventListener("click", fn);
    return b;
  }
  function entry(parent, value, cls, attrs) {
    var e = mk("input", "inp" + (cls ? " " + cls : ""), null, parent);
    e.type = "text";
    e.value = value;
    e.autocomplete = "off";
    e.spellcheck = false;
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    e.addEventListener("keydown", function (ev) { ev.stopPropagation(); if (ev.key === "Escape") e.blur(); });
    return e;
  }
  function section(parent, t) { return mk("div", "sec", t, parent); }
  function note(parent, t, cls) { return mk("div", "note" + (cls ? " " + cls : ""), t, parent); }

  // ==========================================================
  // net_tick: poll the network events every 50 ms (handled on the UI side, never re-entrant)
  // ==========================================================
  setInterval(function () {
    for (var i = 0; i < 400; i++) {
      var ev = net.poll();
      if (!ev) break;
      try { onNetEvent(ev); } catch (e) { console.error("[multi] event error", ev && ev.type, e); }
    }
  }, 50);

  function onNetEvent(ev) {
    var k = ev.type;
    if (k === "STATUS") {
      setNetStatus(ev.text || "");
    } else if (k === "CONNECTED") {
      if (UI.screen === "lobby") openWaiting();
    } else if (k === "JOIN_FAIL") {
      var msgFail = ev.code === "PASSWORD" ? "방 비밀번호가 틀렸어요. 다시 확인해 주세요." : (ev.reason || "");
      setNetStatus("입장 실패: " + msgFail);
      if (ev.code === "PASSWORD" && refs.pw) { refs.pw.focus(); refs.pw.select(); }
      if (ev.code === "IN_GAME" && refs.code && refs.code.value.trim()) {
        if (global.confirm("이미 대전이 진행 중인 방이에요. 관전자로 입장할까요?")) {
          joinOnline(true);
          return;
        }
      }
      net.leave();
    } else if (k === "PLAYERS" || k === "PLAYER_LIST") {
      st.players = ev.players || ev.list || [];
      if (UI.screen === "waiting") refreshWaiting();
    } else if (k === "RULES") {
      st.roomRules = NT.sanitizeRules(ev.rules);
      st.roomLimits = NT.sanitizeLimits(ev.limits);
      st.roomRulesSet = true;
      if (UI.screen === "waiting") refreshWaiting();
    } else if (k === "ROLE_FAIL") {
      setNetStatus(ev.reason || "역할을 변경할 수 없어요.");
    } else if (k === "HOST_CHANGED") {
      var htxt = ev.is_me ? "👑 내가 새 방장이 되었어요!" : ("👑 방장이 " + (ev.host || "?") + " 님으로 바뀌었어요.");
      if (UI.screen === "waiting") { openWaiting(); setNetStatus(htxt); }
      else setStatus(htxt);
    } else if (k === "CHAT") {
      onChatEvent(ev);
    } else if (k === "BG") {
      onBgEvent(ev);
    } else if (k === "RECONNECTING") {
      setStatus("⚠ 연결이 끊겨 12초 내 재접속 시도 중...");
      setNetStatus("⚠ 연결 끊김 — 재접속 시도 중...");
    } else if (k === "RECONNECTED") {
      setStatus("✅ 재접속 완료! 동기화 중...");
      setNetStatus("✅ 재접속 완료!");
    } else if (k === "PLAYER_OFFLINE") {
      var otxt = "⚠ " + (ev.id || "?") + " 연결 끊김 (" + (ev.grace || 12) + "초 유예)";
      if (UI.screen === "waiting") setNetStatus(otxt); else setStatus(otxt);
    } else if (k === "PLAYER_RECONNECTED") {
      var rtxt = "✅ " + (ev.id || "?") + " 재접속 완료!";
      if (UI.screen === "waiting") setNetStatus(rtxt); else setStatus(rtxt);
    } else if (k === "SPEC_START") {
      beginSpectating(ev.players || [], ev.dead || [], ev.kinds || {});
    } else if (k === "START") {
      var myP = (st.players || net.players || []).filter(function (p) { return p.id === me(); })[0];
      if (myP && myP.spec) {
        beginSpectating(ev.players || [], [], ev.kinds || {});
      } else {
        beginMultiplayer(ev.seed, ev.players || [], ev.rules, ev.limits, ev.kinds || {});
      }
    } else if (k === "ATTACK") {
      if (inMatch() && !st.spectator) {
        var r = runner(), raw = Math.max(0, Math.trunc(ev.lines) || 0);
        var rawSrc = (st.matchKinds && st.matchKinds[ev.from]) || "t";
        var srcKind = rawSrc === "p" ? "p" : "t";
        var dstKind = isPuyoMatch() ? "p" : "t";
        var conv = NT.convertAttack(raw, srcKind, dstKind, st.matchRules, st.attackCarry);
        st.attackCarry = conv.carry;
        var n = conv.amount;
        if (n > 0) {
          st.lastAttacker = ev.from;
          var alt = activeAltUI();
          if (alt) {
            alt.receiveAttack(ev.from, n);
          } else if (r && r.core) {
            var add = Math.min(H, r.core.incoming + n) - r.core.incoming;
            if (add > 0) r.receive_garbage(add);
            if (UI.haptic) UI.haptic("attack_in");
            setStatus("⚠️ " + st.lastAttacker + " 에게 " + n + "줄 공격 받음!");
          }
        }
      }
    } else if (k === "ELIMINATED") {
      var pid = ev.id;
      st.deadIds.add(pid);
      st.aliveNow = Math.trunc(ev.alive !== undefined ? ev.alive : ev.left);
      if (isNaN(st.aliveNow)) st.aliveNow = 0;
      var rankNum = st.aliveNow + 1;
      st.elimRank[pid] = rankNum;
      var nowMs = Date.now();
      var kInfo = st.specLastAttacker[pid];
      var killer = (kInfo && (nowMs - kInfo.ts) <= 10000) ? kInfo.by : null;
      st.specKillFeed.push({ ts: nowMs, text: killer ? ("⚔️ " + killer + " → 💀 " + pid + " #" + rankNum) : ("💀 " + pid + " #" + rankNum) });
      if (st.specKillFeed.length > 6) st.specKillFeed = st.specKillFeed.slice(-6);
      if (st.targetMode === pid) {
        st.targetMode = "RANDOM";
        updateTargetButton();
      }
      updateAlive();
      if (specStageActive()) {
        if (effectiveSpecView() === "focus" && st.specTarget === pid) specPickBest();
        else updateSpecWatch();
        markSpecStageDirty();
      } else {
        specEnsure();
      }
      if (UI.screen === "game" && isMulti() && pid !== me()) {
        setStatus("💀 " + pid + " 탈락! (남은 " + st.aliveNow + "명)");
      }
    } else if (k === "BOARD") {
      if (isMulti()) {
        var d = NT.parseBoard(ev);
        if (d) {
          var bNick = ev.id;
          st.specBoards[bNick] = d;
          onBoardTelemetry(bNick, d);
          if (specStageActive()) {
            markSpecStageDirty();
          } else if (bNick === st.specTarget) {
            st.specData = d;
            drawSpec();
          }
        }
      }
    } else if (k === "RESULT") {
      handleMatchResult(ev);
    } else if (k === "ROOM_CLOSED" || k === "DISCONNECTED") {
      onNetLost(k);
    }
  }

  /** 방이 닫혔거나 연결이 끊김 */
  function onNetLost(kind) {
    // v5.4: a closed room is left right away (tetris.py kept the dead link "connected",
    // so "다시 시작" opened an empty waiting room)
    if (kind === "ROOM_CLOSED" && !net.isHost) net.leave();
    var r = runner();
    if (isMulti() && st.netInMatch) {
      st.netInMatch = false;
      hideSpecStage();
      var altDisc = activeAltUI();
      if (altDisc) {
        altDisc.stopForResult("연결이 끊어졌어요. 대전이 종료됐어요.");
        altDisc.close();
        openLobby("방이 닫혔거나 연결이 끊어졌어요.");
        return;
      }
      if (r && !r.game_over) r.end_game();
      setStatus("연결이 끊어졌어요. 대전이 종료됐어요.");
      if (UI.screen === "game") UI.scheduleResults(1500);
      return;
    }
    if (UI.screen === "waiting") openLobby("방이 닫혔거나 연결이 끊어졌어요.");
  }

  function setNetStatus(text) {
    var lab = refs.status;
    if (lab && (UI.screen === "lobby" || UI.screen === "waiting")) lab.textContent = text;
  }

  // ==========================================================
  // 로비 (build_lobby)
  // ==========================================================
  function openLobby(notice, code) {
    st.chatLog = [];
    net.flush();
    var body = UI.openView("lobby", "멀티플레이 로비");
    refs = {};
    body.classList.add("mp");
    note(body, "🌐 온라인 대전: 방장이 방을 만들고 6자리 방 코드를 알려 주면, 와이파이가 달라도 코드로 참가할 수 있어요. (최대 " +
         MAX_PLAYERS + "명)");
    note(body, "브라우저는 보안상 UDP/TCP 소켓을 열 수 없어, 같은 와이파이에서도 방 코드(온라인) 방식으로 대전해요.", "cyant");
    note(body, "v" + CFG.VERSION + " 끼리만 같은 방에서 대전할 수 있어요. (PC v5.3 과는 접속 안 됨)");
    if (brokerOverride) note(body, "서버: " + brokerOverride, "pinkt");

    section(body, "내 닉네임");
    var row = mk("div", "mrow", null, body);
    refs.nick = entry(row, net.nickname, "", { maxlength: "20", enterkeyhint: "done" });
    btn(row, "저장", saveNickname, "small");

    if (code) {
      var inv = mk("div", "inviteBanner", null, body);
      mk("span", null, "📨 초대 링크: " + code + " 방", inv);
      btn(inv, "⚡ 바로 참가", function () { joinOnline(false); }, "small");
    }

    section(body, "🔒 방 비밀번호 (선택)");
    row = mk("div", "mrow", null, body);
    refs.pw = entry(row, "", "", { type: "password", maxlength: "24", placeholder: "비워두면 공개 방" });
    refs.pw.addEventListener("keydown", function (e) { if (e.key === "Enter" && refs.code && refs.code.value.trim()) joinOnline(false); });

    section(body, "방 만들기 (방장)");
    row = mk("div", "mrow", null, body);
    refs.rname = entry(row, net.nickname + "의 방", "", { maxlength: "30" });
    refs.nick.addEventListener("input", function () {        // the default room name follows the nickname
      if (refs.rname.dataset.edited) return;
      refs.rname.value = (cleanNick(refs.nick.value) || net.nickname) + "의 방";
    });
    refs.rname.addEventListener("input", function () { refs.rname.dataset.edited = "1"; });
    btn(row, "방 만들기", makeOnlineRoom, "small");

    section(body, "방 코드로 참가");
    row = mk("div", "mrow", null, body);
    refs.code = entry(row, code || "", "code", { maxlength: "6", placeholder: "ABC234", autocapitalize: "characters",
                                                 enterkeyhint: "go" });
    refs.code.addEventListener("input", function () {
      var v = refs.code.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      if (v !== refs.code.value) refs.code.value = v;
    });
    refs.code.addEventListener("keydown", function (e) { if (e.key === "Enter") joinOnline(false); });
    btn(row, "참가", function () { joinOnline(false); }, "small");
    btn(row, "👁 관전", function () { joinOnline(true); }, "small");

    refs.status = mk("div", "mstatus", "", body);
    if (notice) setNetStatus(notice);
  }

  /** 닉네임 칸의 값을 저장하고 돌려줌 (비어 있으면 null) */
  function readNickname() {
    var e = refs.nick;
    var nick = e ? cleanNick(e.value) : net.nickname;
    if (!nick) {
      setNetStatus("닉네임을 입력해 주세요.");
      return null;
    }
    if (e) e.value = nick;
    if (nick !== net.nickname) {
      net.nickname = nick;
      saveSettings();
    }
    return nick;
  }

  function saveNickname() {
    if (readNickname()) setNetStatus("닉네임: " + net.nickname);
  }

  function makeOnlineRoom() {
    var nick = readNickname();
    if (!nick) return;
    var name = Array.from((refs.rname.value || "").trim()).slice(0, 30).join("") || nick + "의 방";
    var pw = refs.pw ? (refs.pw.value || "").trim().slice(0, 24) : "";
    var res = net.startOnlineHost(name, pw);
    if (!res.ok) {
      setNetStatus(res.err || res.msg || "방 생성 실패");
      return;
    }
    openWaiting();
  }

  function joinOnline(asSpec) {
    var code = (refs.code.value || "").trim();
    if (!code) {
      setNetStatus("방장이 알려준 방 코드를 입력해 주세요.");
      return;
    }
    if (!readNickname()) return;
    var pw = refs.pw ? (refs.pw.value || "").trim().slice(0, 24) : "";
    st.roomRulesSet = false;
    setNetStatus("방 " + code.toUpperCase() + (asSpec ? " 관전 접속 중..." : " 접속 중..."));
    net.connectOnline(code, !!asSpec, pw);
  }

  // ==========================================================
  // 대기실 (build_waiting / refresh_waiting)
  // ==========================================================
  var RULE_FIELDS = [["싱글", "a1"], ["더블", "a2"], ["트리플", "a3"], ["테트리스", "a4"],
                     ["T-스핀 ×줄", "tspin_mult"], ["B2B +", "b2b"], ["콤보 %", "combo_pct"],
                     ["퍼펙트 +", "pc"], ["방해줄 상한", "max_garbage"],
                     ["뿌요÷", "puyo_div"], ["T→P ×", "t2p"], ["P→T ÷", "p2t"], ["뿌요낙하상한", "puyo_max_drop"]];

  function openWaiting() {
    hideSpecStage();
    if (UI.wakeLock) UI.wakeLock.acquire();
    var host = net.isHost;
    var lk = net.roomPwHash ? "🔒 " : "";
    var body = UI.openView("waiting", lk + (host ? "대기실 - " + net.roomName : "대기실"), "← 나가기", leaveWaiting);
    refs = {};
    body.classList.add("mp");
    var box = mk("div", "codeBox", null, body);
    mk("div", "codeLbl", lk + "방 코드", box);
    refs.codeText = mk("div", "codeTxt", net.code, box);
    var cb = mk("div", "codeBtns", null, box);
    btn(cb, "📋 코드 복사", copyCode, "small");
    if (global.navigator && global.navigator.share) btn(cb, "📤 공유", shareCode, "small");
    note(body, host ? "친구에게 방 코드를 알려 주세요 · PC v5.10.x와 크로스플레이 가능"
                    : "방장이 시작할 때까지 '준비 완료'를 눌러 주세요.", "cyant");
    refs.count = mk("div", "mcount", "", body);
    if (host) {
      buildRulesPanel(body);
      buildLimitsPanel(body);
      pushRulesInfo();
    } else {
      refs.rulesSum = mk("div", "rulesSum", "", body);
    }
    refs.players = mk("div", "plist", null, body);
    buildChatPanel(body);
    refs.status = mk("div", "mstatus", "", body);
    var bar = mk("div", "bbar", null, body);
    refs.btn = host ? btn(bar, "▶ 게임 시작", hostStart) : btn(bar, "준비 완료", toggleReady);
    if (NT.Puyo && NT.PuyoUI) {
      refs.kindBtn = btn(bar, "🎮 🧱 테트리스", function () {
        var avail = ["t", "p"];
        if (NT.SwapCore && NT.SwapUI) avail.push("s");
        if (NT.FusionCore && NT.FusionUI) avail.push("f");
        var idx = avail.indexOf(st.myKind);
        var nxt = avail[(idx + 1) % avail.length];
        var res = net.setMyKind(nxt);
        if (res && !res.ok) { if (res.msg) setNetStatus(res.msg); return; }
        st.myKind = nxt;
        refreshWaiting();
        setNetStatus("내 게임: " + kindLabel(nxt));
      }, "small");
    }
    refs.roleBtn = btn(bar, "👁 관전 전환", function () { net.toggleRole(); }, "small");
    if (host) {
      btn(bar, "👑 방장 넘기기", function () {
        if (!refs.selNick || refs.selNick === me()) {
          setNetStatus("방장을 넘길 상대를 목록에서 먼저 선택해 주세요.");
          return;
        }
        if (!net.transferHost(refs.selNick)) setNetStatus("방장을 넘길 수 없어요.");
      }, "small");
    }
    refreshWaiting();
  }

  function buildChatPanel(parent) {
    var box = mk("div", "chatBox", null, parent);
    refs.chatLog = mk("div", "chatLog", null, box);
    renderChatLog();
    var crow = mk("div", "chatRow", null, box);
    refs.chatIn = entry(crow, "", "", { maxlength: "120", placeholder: "채팅 입력..." });
    refs.chatIn.addEventListener("keydown", function (e) { if (e.key === "Enter") sendChatInput(); });
    btn(crow, "전송", sendChatInput, "small");
    var ebar = mk("div", "emoteBar", null, box);
    QUICK_EMOTES.forEach(function (em) {
      var b = mk("button", "emoteBtn", em, ebar);
      b.addEventListener("click", function () { net.sendChat(em, true); });
    });
  }

  function renderChatLog() {
    var box = refs.chatLog;
    if (!box) return;
    box.textContent = "";
    st.chatLog.slice(-20).forEach(function (c) {
      mk("div", "chatLine", c.id + ": " + c.text, box);
    });
    box.scrollTop = box.scrollHeight;
  }

  function sendChatInput() {
    var ent = refs.chatIn;
    if (!ent) return;
    var txt = (ent.value || "").trim().slice(0, 120);
    if (!txt) return;
    ent.value = "";
    net.sendChat(txt, false);
  }

  function onBgEvent(ev) {
    if (!st.netInMatch || !(settings.bg_opts && settings.bg_opts.show_opp_bg)) return;
    var nick = cleanNick(ev.id);
    if (!nick || nick === me() || st.specBgImgs[nick]) return;
    var b64 = NT.NET_UTIL && NT.NET_UTIL.validateBgB64 ? NT.NET_UTIL.validateBgB64(ev.img) : "";
    if (!b64) return;
    var img = new Image();
    img.onload = function () {
      if (!st.netInMatch) return;
      if (img.naturalWidth > 0 && img.naturalWidth <= 256 && img.naturalHeight > 0 && img.naturalHeight <= 512) {
        st.specBgImgs[nick] = img;
        if (specStageActive()) markSpecStageDirty();
        else if (nick === st.specTarget) drawSpec();
      }
    };
    img.src = "data:image/jpeg;base64," + b64;
  }

  // appendSpecChat delegated to spectate_stage_v5.11.js
  function onChatEvent(ev) {
    var nick = String(ev.id || "?").slice(0, 20);
    var txt = Array.from(String(ev.text || "")).slice(0, 100).join("");
    if (!txt) return;
    st.chatLog.push({ id: nick, text: txt, emote: !!ev.emote });
    if (st.chatLog.length > 60) st.chatLog = st.chatLog.slice(-60);
    appendSpecChat(nick, txt);
    if (UI.screen === "waiting") renderChatLog();
    else if (UI.screen === "game" && (st.spectator || (runner() && runner().game_over))) {
      setStatus("💬 " + nick + ": " + txt);
      if (specStageActive()) {
        st.specFloatEmotes.push({ ts: Date.now(), nick: nick, text: txt, emote: !!ev.emote });
        if (st.specFloatEmotes.length > 8) st.specFloatEmotes = st.specFloatEmotes.slice(-8);
        markSpecStageDirty();
      }
    }
  }

  function refreshWaiting() {
    var lb = refs.players;
    if (!lb || UI.screen !== "waiting") return;
    var plist = st.players.length ? st.players : net.players;
    var host = net.isHost;
    var limits = host ? limitsObj() : st.roomLimits;
    refs.plistIds = plist.map(function (p) { return p.id; });
    lb.textContent = "";
    plist.forEach(function (p) {
      var mine = p.id === me() ? " (나)" : "";
      var ktag = p.spec ? " [관전]" : (p.kind === "p" ? " [🟢뿌요]" : p.kind === "s" ? " [🔄스왑]" : p.kind === "f" ? " [🧬퓨전]" : " [🧱테트리스]");
      var off = p.offline ? " ⚠재접속중" : "";
      var lim = getLim(limits, p.id);
      var ltxt = lim ? limitLabels(lim) : "";
      var tags = ltxt ? "  🚫 " + ltxt : "";
      var sw = st.sessionWins && st.sessionWins[p.id] ? ("  🏆" + st.sessionWins[p.id] + "승") : "";
      var state = p.spec ? "관전" : (p.is_host ? "방장" : (p.ready ? "준비 완료" : "대기 중"));
      var icon = p.is_host ? "👑 " : (p.spec ? "👁 " : (p.ready ? "✅ " : "⏳ "));
      var txt = icon + p.id + ktag + " - " + state + mine + sw + off + tags;
      var row = mk(host ? "button" : "div", "pitem" + (p.ready || p.is_host ? " ready" : ""), txt, lb);
      if (host) {
        if (p.id === refs.selNick) row.classList.add("sel");
        row.addEventListener("click", function () { refs.selNick = p.id; refreshWaiting(); });
      }
    });
    if (refs.limitBtns && refs.plistIds.indexOf(refs.selNick) < 0) refs.selNick = null;
    syncLimitVars();
    if (refs.rulesSum) {
      var txt;
      if (st.roomRulesSet) {
        var mineLim = getLim(st.roomLimits, me());
        var ftTag = (st.roomRules && st.roomRules.series_target > 1) ? (" · 🏆 " + st.roomRules.series_target + "선승 (FT" + st.roomRules.series_target + ")") : "";
        txt = "⚔ 방장 규칙: " + NT.rulesText(st.roomRules) + ftTag;
        if (mineLim) txt += "\n🚫 내 제약: " + limitLabels(mineLim);
      } else {
        txt = "⚔ 공격 규칙은 방장이 정해요 (설정하면 여기에 바로 표시돼요)";
      }
      refs.rulesSum.textContent = txt;
    }
    refs.count.textContent = "참가자 " + plist.length + " / " + MAX_PLAYERS + "명";
    var mineP = null;
    plist.forEach(function (p) { if (p.id === me()) mineP = p; });
    var amSpec = !!(mineP && mineP.spec);
    if (mineP && (mineP.kind === "t" || mineP.kind === "p" || mineP.kind === "s" || mineP.kind === "f")) st.myKind = mineP.kind;
    if (refs.kindBtn) {
      refs.kindBtn.textContent = "🎮 " + kindLabel(st.myKind);
      refs.kindBtn.disabled = amSpec;
    }
    if (refs.roleBtn) refs.roleBtn.textContent = amSpec ? "🎮 참가 전환" : "👁 관전 전환";
    if (!host && refs.btn) {
      var ready = !!(mineP && mineP.ready);
      net.isReady = ready;
      refs.btn.disabled = amSpec;
      refs.btn.textContent = amSpec ? "👁 관전 대기 중" : (ready ? "준비 취소" : "준비 완료");
      refs.btn.classList.toggle("pink", !amSpec && ready);
    }
  }

  function toggleReady() {
    net.toggleReady();
    refreshWaiting();
  }

  // ---------------- 공격 규칙 (방장 전용) ----------------
  function buildRulesPanel(parent) {
    var box = mk("div", "mbox", null, parent);
    mk("div", "mboxT", "⚔ 공격 규칙 (방장 설정 · 모두에게 똑같이 적용)", box);
    var pr = mk("div", "presets", null, box);
    Object.keys(NT.RULE_PRESETS).forEach(function (name) {
      btn(pr, name, function () { applyRulePreset(name); }, "small");
    });
    btn(pr, "🎲 랜덤 룰렛", rollRandomRule, "small");
    btn(pr, "⭐ 내 프리셋", applyCustomPreset, "small");
    var ftRow = mk("div", "presets", null, box);
    mk("span", "note", "🏆 매치 포맷:", ftRow);
    refs.ftBtns = {};
    [[1, "단판 (FT1)"], [2, "2선승 (FT2)"], [3, "3선승 (FT3)"]].forEach(function (pair) {
      var fb = btn(ftRow, pair[1], function () { setSeriesTarget(pair[0]); }, "small");
      refs.ftBtns[pair[0]] = fb;
    });
    var grid = mk("div", "rgrid", null, box);
    var ents = {};
    RULE_FIELDS.forEach(function (f) {
      var c = mk("label", "rcell", null, grid);
      mk("span", null, f[0], c);
      ents[f[1]] = entry(c, "", "num", { inputmode: "numeric", maxlength: "4" });
    });
    refs.ruleEntries = ents;
    var brow = mk("div", "mrow end", null, box);
    btn(brow, "💾 내 프리셋으로 저장", saveCustomPreset, "small");
    btn(brow, "적용", applyRulesEntries, "small");
    fillRuleEntries();
  }

  function fillRuleEntries() {
    var ents = refs.ruleEntries;
    if (!ents) return;
    var r = settings.multi_rules;
    var vals = { a1: r.attack[0], a2: r.attack[1], a3: r.attack[2], a4: r.attack[3] };
    ["tspin_mult", "b2b", "combo_pct", "pc", "max_garbage", "puyo_div", "t2p", "p2t", "puyo_max_drop"].forEach(function (k) { vals[k] = r[k]; });
    Object.keys(ents).forEach(function (k) { ents[k].value = String(vals[k]); });
    if (refs.ftBtns) {
      var curFt = (r && r.series_target) || 1;
      [1, 2, 3].forEach(function (n) {
        if (refs.ftBtns[n]) refs.ftBtns[n].classList.toggle("pink", curFt === n);
      });
    }
  }

  function applyRulePreset(name) {
    var prevFt = (settings.multi_rules && settings.multi_rules.series_target) || 1;
    var merged = Object.assign({}, NT.RULE_PRESETS[name], { series_target: prevFt });
    settings.multi_rules = NT.sanitizeRules(merged);
    saveSettings();
    pushRulesInfo();
    fillRuleEntries();
    setNetStatus("공격 규칙: " + name);
  }

  function rollRandomRule() {
    var pick = NT.MultiRules.pickRandomRulePreset(NT.RULE_PRESETS);
    if (!pick) return;
    applyRulePreset(pick);
    setNetStatus("🎲 랜덤 룰렛 당첨: " + pick + "!");
  }

  function setSeriesTarget(n) {
    var cur = Object.assign({}, settings.multi_rules || NT.DEFAULT_RULES, { series_target: n });
    settings.multi_rules = NT.sanitizeRules(cur);
    st.seriesScores = {};
    saveSettings();
    pushRulesInfo();
    fillRuleEntries();
    setNetStatus("🏆 매치 포맷: " + (n > 1 ? (n + "선승 (FT" + n + ")") : "단판 (FT1)"));
  }

  function pushRulesInfo() {
    if (net.isHost && net.connected) net.setRulesInfo(settings.multi_rules, limitsObj());
  }

  function applyCustomPreset() {
    if (!settings.custom_rules) {
      setNetStatus("저장된 내 프리셋이 없어요. 값을 입력하고 '내 프리셋으로 저장'을 눌러 주세요.");
      return;
    }
    settings.multi_rules = NT.sanitizeRules(settings.custom_rules);
    saveSettings();
    pushRulesInfo();
    fillRuleEntries();
    setNetStatus("공격 규칙: 내 프리셋");
  }

  function saveCustomPreset() {
    if (!applyRulesEntries()) return;
    settings.custom_rules = NT.sanitizeRules(settings.multi_rules);
    saveSettings();
    setNetStatus("현재 값을 내 프리셋으로 저장했어요.");
  }

  /** 입력칸 값을 읽어 공격 규칙으로 적용. 숫자가 아니면 false */
  function applyRulesEntries() {
    var ents = refs.ruleEntries;
    if (!ents || UI.screen !== "waiting") return true;
    var v = {}, bad = false;
    Object.keys(ents).forEach(function (k) {
      var s = ents[k].value.trim();
      if (!/^[+-]?\d{1,9}$/.test(s)) bad = true;
      else v[k] = parseInt(s, 10);
    });
    if (bad) {
      setNetStatus("공격 규칙에는 숫자만 입력해 주세요.");
      return false;
    }
    settings.multi_rules = NT.sanitizeRules({
      attack: [v.a1, v.a2, v.a3, v.a4], tspin_mult: v.tspin_mult, b2b: v.b2b,
      combo_pct: v.combo_pct, pc: v.pc, max_garbage: v.max_garbage,
      puyo_div: v.puyo_div, t2p: v.t2p, p2t: v.p2t, puyo_max_drop: v.puyo_max_drop,
      series_target: (settings.multi_rules && settings.multi_rules.series_target) || 1 });
    saveSettings();
    pushRulesInfo();
    fillRuleEntries();                 // 범위를 벗어난 값은 보정돼서 표시됨
    setNetStatus("공격 규칙을 적용했어요.");
    return true;
  }

  // ---------------- 개별 제약 (방장 전용) ----------------
  function buildLimitsPanel(parent) {
    var box = mk("div", "mbox", null, parent);
    mk("div", "mboxT", "🚫 개별 제약 — 아래 목록에서 플레이어를 선택하고 체크", box);
    refs.selLbl = mk("div", "note", "", box);
    var row = mk("div", "limRow", null, box);
    refs.limitBtns = {};
    LIMIT_KEYS.forEach(function (k) {
      var b = mk("button", "limTog", "☐ " + k[1], row);
      b.addEventListener("click", function () { toggleLimit(k[0]); });
      refs.limitBtns[k[0]] = b;
    });
    var hRow = mk("div", "limRow", null, box);
    refs.atkMultBtn = mk("button", "limTog", "⚔ 공격배율: 1×", hRow);
    refs.atkMultBtn.addEventListener("click", function () { cycleHandicap("atk_mult"); });
    refs.startGarbBtn = mk("button", "limTog", "🧱 시작방해: 0줄", hRow);
    refs.startGarbBtn.addEventListener("click", function () { cycleHandicap("start_garbage"); });
  }

  function cycleHandicap(field) {
    var nick = refs.selNick;
    if (!nick) {
      syncLimitVars();
      setNetStatus("아래 목록에서 핸디캡을 걸 플레이어를 먼저 선택해 주세요.");
      return;
    }
    var nextLim = NT.MultiRules.cycleHandicapLimit(st.limits.get(nick), field);
    if (nextLim) st.limits.set(nick, nextLim);
    else st.limits.delete(nick);
    pushRulesInfo();
    refreshWaiting();
  }

  function toggleLimit(key) {
    var nick = refs.selNick;
    if (!nick) {
      syncLimitVars();
      setNetStatus("아래 목록에서 제약을 걸 플레이어를 먼저 선택해 주세요.");
      return;
    }
    var d = st.limits.get(nick) || {};
    if (!d[key]) d[key] = true;
    else delete d[key];
    if (Object.keys(d).length) st.limits.set(nick, d);
    else st.limits.delete(nick);
    pushRulesInfo();
    refreshWaiting();
  }

  function syncLimitVars() {
    var bs = refs.limitBtns;
    if (!bs) return;
    var cur = refs.selNick ? st.limits.get(refs.selNick) || {} : {};
    LIMIT_KEYS.forEach(function (k) {
      var on = !!cur[k[0]];
      bs[k[0]].textContent = (on ? "☑ " : "☐ ") + k[1];
      bs[k[0]].classList.toggle("on", on);
    });
    if (refs.atkMultBtn) {
      var am = (typeof cur.atk_mult === "number") ? cur.atk_mult : 1.0;
      refs.atkMultBtn.textContent = "⚔ 공격배율: " + am + "×";
      refs.atkMultBtn.classList.toggle("on", Math.abs(am - 1.0) >= 0.01);
    }
    if (refs.startGarbBtn) {
      var sg = Math.trunc(Number(cur.start_garbage) || 0);
      refs.startGarbBtn.textContent = "🧱 시작방해: " + sg + "줄";
      refs.startGarbBtn.classList.toggle("on", sg > 0);
    }
    if (refs.selLbl) refs.selLbl.textContent = refs.selNick ? "선택: " + refs.selNick : "선택한 플레이어 없음";
  }

  function hostStart(silent, forceReady) {
    if (!forceReady && !applyRulesEntries()) return;
    var ids = new Set((st.players.length ? st.players : net.players).map(function (p) { return p.id; }));
    var lim = {};
    st.limits.forEach(function (d, n) {
      if (ids.has(n)) Object.defineProperty(lim, n, { value: d, enumerable: true, writable: true, configurable: true });
    });
    var res = net.startGame(settings.multi_rules, lim, !!forceReady);
    if (!res.ok) {
      if (silent) st.seriesScores = {};
      setNetStatus("⚠ 시작할 수 없어요: " + res.err);
      if (refs.status) { refs.status.classList.remove("flash"); void refs.status.offsetWidth; refs.status.classList.add("flash"); }
    }
  }

  function leaveWaiting() {
    clearTimeout(st.seriesNextTimer);
    st.seriesNextTimer = null;
    st.seriesScores = {};
    st.sessionWins = {};
    st.roomRulesSet = false;
    st.chatLog = [];
    specChatUnread = 0;
    var sLog = doc.getElementById("ssChatLog");
    if (sLog) sLog.textContent = "";
    var sUb = doc.getElementById("ssChatUnread");
    if (sUb) sUb.style.display = "none";
    if (UI.wakeLock) UI.wakeLock.release();
    net.leave();
    openLobby();
  }

  // ---------------- room code copy / share ----------------
  function shareLink() {
    var loc = global.location;
    return loc.origin + loc.pathname + "?join=" + net.code +
      (brokerOverride ? "&broker=" + encodeURIComponent(brokerOverride) : "");
  }
  function copyText(text, done) {
    var fallback = function () {
      var ta = mk("textarea", null, null, doc.body);
      ta.value = text;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      ta.select();
      var ok = false;
      try { ok = doc.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
      done(ok);
    };
    var nav = global.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(text).then(function () { done(true); }, fallback);
    else fallback();
  }
  function copyCode() {
    var code = net.code;
    copyText("NEON TETRIS 방 코드: " + code + "\n" + shareLink(), function (ok) {
      setNetStatus(ok ? "방 코드를 복사했어요: " + code : "복사하지 못했어요. 방 코드 " + code + " 를 직접 알려 주세요.");
    });
  }
  function shareCode() {
    var nav = global.navigator;
    try {
      nav.share({ title: "NEON TETRIS 대전", text: "NEON TETRIS 방 코드: " + net.code, url: shareLink() })
        .catch(function () { /* cancelled */ });
    } catch (e) { copyCode(); }
  }

  // ==========================================================
  // 대전 진행 (begin_multiplayer ...)
  // ==========================================================
  /** 내가 아직 살아서 대전 중인가 */
  function inMatch() {
    if (activeAltUI()) return !!(st.netInMatch && !st.puyoDead);
    var r = runner();
    return !!(r && r.mode === "multi" && st.netInMatch && !r.game_over);
  }

  function idleText() {
    var t = "게임 진행 중", l = limitLabels(st.matchLimits);
    return l ? t + " · 🚫 " + l : t;
  }

  /** 모두가 같은 시드 + 같은 공격 규칙으로 동시에 시작 (공정함) */
  function armBackGuard() {
    if (st.backGuard) return;
    st.backGuard = true;
    try {
      if (global.history && global.history.pushState) global.history.pushState({ ntMatch: true }, "");
    } catch (e) { /* ignore */ }
  }
  function disarmBackGuard() { st.backGuard = false; }

  function updateSurrenderBtn() {
    var g = doc.getElementById("game");
    if (!g) return;
    var aliveMatch = inMatch() && !st.spectator;
    g.classList.toggle("surrender-on", aliveMatch);
    g.classList.toggle("spec-emotes-on", isMulti() && st.netInMatch && (st.spectator || (runner() && runner().game_over)) && !aiVs.active);
  }

  function beginMultiplayer(seed, ids, rules, limits, kinds) {
    if (UI.notifyMatchStart) UI.notifyMatchStart("⚔ 매치 시작! — NEON TETRIS");
    clearTimeout(st.specReturnTimer);
    st.specReturnTimer = null;
    clearTimeout(st.seriesNextTimer);
    st.seriesNextTimer = null;
    st.atkMultCarry = 0;
    st.matchRules = NT.sanitizeRules(rules);
    st.matchLimits = getLim(NT.sanitizeLimits(limits), me()) || {};
    var startGarb = Math.trunc(Number(st.matchLimits.start_garbage) || 0);
    st.matchIds = ids.slice();
    st.matchKinds = {};
    ids.forEach(function (n) { var k = kinds && kinds[n]; st.matchKinds[n] = (k === "p" || k === "s" || k === "f") ? k : "t"; });
    st.myKind = st.matchKinds[me()] || "t";
    st.puyoDead = false;
    st.puyoLastStats = { score: 0, max_chain: 0, cleared_puyos: 0 };
    st.attackCarry = 0;
    st.spectator = false;
    if (!aiVs.active) aiVs.lastMatch = false;
    st.deadIds = new Set();
    st.aliveNow = ids.length;
    st.targetMode = "RANDOM";
    st.lastAttacker = null;
    st.matchResult = null;
    st.netInMatch = true;
    st.specTarget = null;
    st.specData = null;
    st.lastSnap = null;
    clearSpecBg();
    resetSpecFx();
    st.specView = "auto";
    st.specPage = 0;
    hideSpecStage();
    var altStarter = (st.myKind === "p" && NT.Puyo && NT.PuyoUI) ? NT.PuyoUI
      : (st.myKind === "s" && NT.SwapCore && NT.SwapUI) ? NT.SwapUI
      : (st.myKind === "f" && NT.FusionCore && NT.FusionUI) ? NT.FusionUI
      : null;
    if (altStarter) {
      altStarter.startVersus({
        seed: seed,
        rules: st.matchRules,
        startGarbage: startGarb,
        targetLabel: hasOwn(TARGET_NAMES, st.targetMode) ? TARGET_NAMES[st.targetMode] : st.targetMode,
        onAttack: sendPuyoAttack,
        onDead: onPuyoDead,
        onTarget: cycleTarget,
        onSpecStep: cycleSpec,
        onSurrender: function () { surrender(true); },
        onLeave: leavePuyoMatch
      });
      armBackGuard();
      specEnsure();
      sendBoardNow();
      clearTimeout(st.boardTimer);
      st.boardTimer = setTimeout(boardLoop, 200);
      return;
    }
    var r = UI.startGame({ mode: "multi", seed: seed, rules: st.matchRules, limits: st.matchLimits });
    if (startGarb > 0 && r && r.core && r.core.apply_start_garbage) r.core.apply_start_garbage(startGarb);
    r.idle_text = idleText();
    r.match_result = null;
    armBackGuard();
    updateAlive();
    updateModeWidgets();
    updateSurrenderBtn();
    specEnsure();
    clearTimeout(st.boardTimer);
    st.boardTimer = setTimeout(boardLoop, 200);
  }

  function beginSpectating(ids, dead, kinds, keepParticipant) {
    clearTimeout(st.specReturnTimer);
    st.specReturnTimer = null;
    st.matchRules = NT.sanitizeRules(null);
    st.matchLimits = {};
    st.matchIds = ids.slice();
    st.matchKinds = {};
    ids.forEach(function (n) { var k = kinds && kinds[n]; st.matchKinds[n] = (k === "p" || k === "s" || k === "f") ? k : "t"; });
    st.attackCarry = 0;
    st.spectator = !keepParticipant;
    aiVs.lastMatch = false;
    st.deadIds = new Set(dead || []);
    st.aliveNow = Math.max(0, ids.length - st.deadIds.size);
    st.targetMode = "RANDOM";
    st.lastAttacker = null;
    st.matchResult = null;
    st.netInMatch = true;
    st.specTarget = null;
    st.specData = null;
    st.lastSnap = null;
    clearSpecBg();
    resetSpecFx();
    (dead || []).forEach(function (dn, idx) { st.elimRank[dn] = Math.max(1, ids.length - idx); });
    st.specView = "auto";
    st.specPage = 0;
    var r = UI.startGame({ mode: "multi", seed: 1, rules: st.matchRules, limits: {} });
    r.game_over = true;
    r.core.active = false;
    r.cancel_timers();
    r.stop_repeat();
    r.clock.stop();
    r.clock_locked = true;
    // tetris.py draw_spectate: the board shows the watched player (no ELIMINATED card for a spectator)
    r.spectating = true;
    r.spec_dead = (dead || []).indexOf(me()) >= 0;
    r.spec_title = r.spec_dead ? "💀 탈락" : "👁 관전 중";
    r.status = "👁 관전 중 — ◀/▶ 또는 상대 보드 탭으로 전환";
    updateAlive();
    updateModeWidgets();
    updateSurrenderBtn();
    showSpecStage();
    updateSpecWatch();
    dirty();
  }

  function sendPuyoAttack(count) {
    if (!inMatch() || st.spectator || count <= 0) return;
    var cnt = Math.trunc(count);
    var am = st.matchLimits && st.matchLimits.atk_mult;
    if (am && NT.applyHandicapAttack) {
      var hr = NT.applyHandicapAttack(cnt, am, st.atkMultCarry);
      cnt = hr.amount;
      st.atkMultCarry = hr.carry;
      if (cnt <= 0) return;
    }
    if (aiVs.active) { aiVs.receivePlayerAttack(cnt); return; }
    var target = resolveTarget();
    st.puyoSentTotal += cnt;
    st.atkSeq += 1;
    st.lastAtkTo = st.atkSeq + ":" + target + ":" + cnt;
    st.lastAtkTs = Date.now();
    net.sendAttack(target, cnt);
  }

  function onPuyoDead() {
    if (st.puyoDead) return;
    st.puyoDead = true;
    var alt = activeAltUI() || NT.PuyoUI;
    if (alt && alt.lastStats) st.puyoLastStats = alt.lastStats();
    clearTimeout(st.boardTimer);
    st.boardTimer = null;
    if (aiVs.active) {
      if (alt && alt.close) alt.close();
      aiVs.onPlayerDead();
      return;
    }
    sendBoardNow();
    net.reportDead();
    if (alt && alt.close) alt.close();
    if (st.netInMatch) {
      beginSpectating(st.matchIds, Array.from(st.deadIds).concat([me()]), st.matchKinds, true);
      setStatus("💀 탈락! 남은 플레이어를 관전 중이에요.");
    }
  }

  function leavePuyoMatch() {
    if (inMatch() && !global.confirm("지금 나가면 탈락(패배) 처리돼요. 나갈까요?")) return;
    leaveMatch();
    UI.goMenu();
  }

  function openPuyoResults(ev) {
    var ranking = ev.ranking || [];
    var win = ev.winner === me();
    var mName = st.myKind === "s" ? "SWAP" : st.myKind === "f" ? "FUSION" : "PUYO";
    var mRecordTitle = st.myKind === "s" ? "내 스왑 기록" : st.myKind === "f" ? "내 퓨전 기록" : "내 뿌요 기록";
    var body = UI.openView("results", win ? (mName + " VICTORY!") : (mName + " RESULT"), "← 메뉴", function () { UI.goMenu(); });
    body.classList.add("mp");
    mk("div", "huge " + (win ? "cyan" : "pink"), win ? "🏆 승리!" : ("우승: " + (ev.winner || "-")), body);
    if (ev.seriesMsg) mk("div", "note", ev.seriesMsg.trim().replace(/^\(|\)$/g, ""), body);
    var pos = ranking.indexOf(me());
    var ps = st.puyoLastStats || { score: 0, max_chain: 0, cleared_puyos: 0 };
    var inner = mk("div", "vinner", null, body);
    section(inner, mRecordTitle);
    var kv = mk("div", "kv", null, inner);
    [
      ["내 순위", pos >= 0 ? ((pos + 1) + "위 / " + ranking.length + "명") : "-"],
      ["점수", Number(ps.score || 0).toLocaleString("en-US")],
      ["최대 연쇄", (ps.max_chain || 0) + " 연쇄"],
      ["지운 뿌요", (ps.cleared_puyos || 0) + "개"]
    ].forEach(function (r) { mk("span", "k", r[0], kv); mk("span", "v", String(r[1]), kv); });
    if (ranking.length) {
      section(inner, "최종 순위");
      var rk = mk("div", "kv", null, inner);
      ranking.slice(0, 10).forEach(function (n, i) {
        var mkd = st.matchKinds[n];
        var tag = mkd === "p" ? " [🟢뿌요]" : mkd === "s" ? " [🔄스왑]" : mkd === "f" ? " [🧬퓨전]" : " [🧱테트리스]";
        mk("span", "k", (i + 1) + "위", rk);
        mk("span", "v", n + tag + (n === me() ? " (나)" : ""), rk);
      });
    }
    var bar = mk("div", "bbar", null, body);
    var againTxt = (aiVs.lastMatch && !net.connected) ? "▶ 다시 AI 대전" : "▶ 대기실로";
    btn(bar, againTxt, function () { UI.onMultiAgain(); });
    btn(bar, "☰ 메뉴", function () { UI.goMenu(); }, "pink");
  }

  function surrender(confirmPrompt) {
    if (!inMatch() || st.spectator) return false;
    if (confirmPrompt !== false) {
      var ok = global.confirm("현재 대전에서 항복(서렌)하시겠습니까?\n(방 연결은 유지되며, 남은 인원이 있으면 관전으로 전환됩니다.)");
      if (!ok) return false;
      if (!inMatch() || st.spectator) return false;
    }
    var altSur = activeAltUI();
    if (altSur) {
      st.puyoLastStats = altSur.lastStats ? altSur.lastStats() : {};
      altSur.stopForResult("🏳 서렌!");
      onPuyoDead();
      return true;
    }
    var r = runner();
    if (!r) return false;
    r.end_game();
    if (st.netInMatch && !aiVs.active) {
      setStatus("🏳 서렌! (남은 " + Math.max(0, st.aliveNow - 1) + "명 / 관전 중)");
    }
    updateSurrenderBtn();
    return true;
  }

  // ---------------- Mobile AI Versus Controller (Tetris/Puyo 4 combos × 4 tiers) ----------------
  var aiVs = {
    active: false,
    lastMatch: false,
    myKind: "t",
    aiKind: "t",
    level: "중급",
    seriesTarget: 1,
    seriesScores: {},
    nextSetTimer: null,
    aiCore: null,
    aiBot: null,
    timer: null,
    attackCarryAi: 0,
    cleanup: function () {
      this.active = false;
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
      if (this.nextSetTimer) { clearTimeout(this.nextSetTimer); this.nextSetTimer = null; }
      this.aiCore = null;
      this.aiBot = null;
    },
    openSetup: function () {
      var body = UI.openView("ai_setup", "🤖 AI 대전 설정");
      refs = {};
      body.classList.add("mp");
      var hasPuyo = !!(NT.Puyo && NT.PuyoUI);
      note(body, hasPuyo
        ? "오프라인에서도 즐길 수 있는 테트리스·뿌요 1:1 AI 대전 (4조합 × 5난이도)이에요."
        : "오프라인에서도 즐길 수 있는 1:1 테트리스 AI 대전이에요.", "cyant");

      var paintFns = [];
      function addRow(title, opts, getVal, setVal) {
        section(body, title);
        var row = mk("div", "mrow", null, body);
        var btns = {};
        opts.forEach(function (p) {
          btns[p[0]] = btn(row, p[1], function () { setVal(p[0]); paintAll(); }, "small");
        });
        paintFns.push(function () {
          var cur = getVal();
          opts.forEach(function (p) { btns[p[0]].classList.toggle("pink", cur === p[0]); });
        });
      }
      function paintAll() { paintFns.forEach(function (fn) { fn(); }); }

      if (hasPuyo) {
        var gOpts = [["t", "🧱 테트리스"], ["p", "🟢 뿌요뿌요"]];
        addRow("내 게임", gOpts, function () { return aiVs.myKind; }, function (v) { aiVs.myKind = v; });
        addRow("AI 게임", gOpts, function () { return aiVs.aiKind; }, function (v) { aiVs.aiKind = v; });
      }
      addRow("AI 난이도 선택",
        [["초급", "초급"], ["중급", "중급"], ["상급", "상급"], ["마스터", "마스터"], ["챔피언", "챔피언"]],
        function () { return aiVs.level; }, function (v) { aiVs.level = v; });
      addRow("매치 포맷 (선승제)",
        [[1, "단판 (FT1)"], [2, "2선승 (FT2)"], [3, "3선승 (FT3)"]],
        function () { return aiVs.seriesTarget; }, function (v) { aiVs.seriesTarget = v; aiVs.seriesScores = {}; });
      paintAll();

      var bar = mk("div", "bbar", null, body);
      btn(bar, "▶ AI 대전 시작", function () { aiVs.seriesScores = {}; aiVs.startMatch(); });
    },
    startMatch: function () {
      this.cleanup();
      var seed = NT.randomSeed ? NT.randomSeed() : (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
      this.active = true;
      this.lastMatch = true;
      this.attackCarryAi = 0;
      if (this.aiKind === "p" && NT.Puyo) {
        this.aiCore = new NT.Puyo.PuyoCore({
          seed: seed,
          puyo_div: NT.DEFAULT_RULES.puyo_div,
          puyo_max_drop: NT.DEFAULT_RULES.puyo_max_drop
        });
        this.aiBot = new NT.Puyo.PuyoAI(this.level, seed ^ 0x5A5A);
      } else {
        this.aiKind = "t";
        this.aiCore = new NT.GameCore({ seed: seed, level_mode: false, rules: NT.DEFAULT_RULES });
        this.aiBot = new NT.TetrisAI(this.level, seed ^ 0x5A5A);
      }
      var aiName = "AI(" + this.level + ")";
      var kinds = {};
      kinds[me()] = (this.myKind === "p" && NT.Puyo && NT.PuyoUI) ? "p" : "t";
      kinds[aiName] = this.aiKind;
      beginMultiplayer(seed, [me(), aiName], NT.DEFAULT_RULES, {}, kinds);
      setSpec(aiName);
      this.pushBoard();
      var self = this;
      this.timer = setTimeout(function () { self.step(); }, this.aiBot.cfg.step_ms + 800);
    },
    pushBoard: function () {
      if (!this.active || !this.aiCore) return;
      var snap = this.aiKind === "p" ? this.aiCore.boardSnapshot() : this.aiCore.board_snapshot();
      onNetEvent(Object.assign({ type: "BOARD", id: "AI(" + this.level + ")" }, snap));
    },
    receivePlayerAttack: function (amount) {
      if (!this.active || !this.aiCore || amount <= 0) return;
      var conv = NT.convertAttack(amount, this.myKind, this.aiKind, NT.DEFAULT_RULES, this.attackCarryAi);
      this.attackCarryAi = conv.carry;
      if (conv.amount > 0) {
        if (this.aiKind === "p") this.aiCore.addIncoming(conv.amount);
        else this.aiCore.incoming = Math.min(H, this.aiCore.incoming + Math.trunc(conv.amount));
        this.pushBoard();
      }
    },
    onPlayerDead: function () {
      if (!this.active) return;
      var aiName = "AI(" + this.level + ")";
      st.deadIds.add(me());
      st.aliveNow = Math.max(0, st.matchIds.length - st.deadIds.size);
      updateAlive();
      this.cleanup();
      handleMatchResult({ type: "RESULT", winner: aiName, ranking: [aiName, me()] });
    },
    step: function () {
      this.timer = null;
      if (!this.active || !this.aiCore || !st.netInMatch) return;
      var r = runner();
      var puyoCounting = !!(NT.PuyoUI && NT.PuyoUI.isCounting());
      if ((r && r.counting) || puyoCounting) {
        var self = this;
        this.timer = setTimeout(function () { self.step(); }, 200);
        return;
      }
      var aiName = "AI(" + this.level + ")";
      var out = this.aiBot.stepCore(this.aiCore);
      this.pushBoard();
      if (out && out.attack > 0) {
        onNetEvent({ type: "ATTACK", from: aiName, lines: out.attack });
      }
      if (this.aiCore.game_over) {
        st.deadIds.add(aiName);
        st.aliveNow = Math.max(0, st.matchIds.length - st.deadIds.size);
        updateAlive();
        this.cleanup();
        handleMatchResult({ type: "RESULT", winner: me(), ranking: [me(), aiName] });
        return;
      }
      if (this.active && st.netInMatch) {
        var self = this;
        this.timer = setTimeout(function () { self.step(); }, this.aiBot.cfg.step_ms);
      }
    }
  };

  function updateAlive() {
    var r = runner();
    if (r && r.mode === "multi") { r.alive_text = st.aliveNow + "/" + st.matchIds.length; dirty(); }
  }

  function aliveOthers() {
    return NT.MultiRules.aliveOthers(st.matchIds, st.deadIds, me());
  }

  function resolveTarget() {
    return NT.MultiRules.resolveTarget(st.matchIds, st.deadIds, me(), st.targetMode, st.lastAttacker);
  }

  function cycleTarget() {
    if (!isMulti()) return;
    st.targetMode = NT.MultiRules.nextTargetMode(st.matchIds, st.deadIds, me(), st.targetMode);
    updateTargetButton();
    setStatus("🎯 공격 대상: " + st.targetMode);
  }

  var TARGET_NAMES = { RANDOM: "무작위", COUNTER: "반격" };
  function updateTargetButton() {
    var label = hasOwn(TARGET_NAMES, st.targetMode) ? TARGET_NAMES[st.targetMode] : st.targetMode;
    var altTgt = activeAltUI(); if (altTgt && altTgt.setTargetLabel) altTgt.setTargetLabel(label);
    var b = doc.getElementById("bTarget");
    if (!b) return;
    b.textContent = "🎯 " + label;
    mk("small", null, st.targetMode === "COUNTER" ? "나를 공격한 사람" : "공격 대상 (Tab)", b);
  }

  /** update_mode_widgets: the spectate panel + 🎯 button only in versus */
  function updateModeWidgets() {
    var m = isMulti();
    doc.getElementById("app").classList.toggle("multi-on", m);
    var p = doc.getElementById("bPause");
    if (p) p.innerHTML = m ? "☰<small>메뉴 · 나가기</small>" : "Ⅱ<small>일시정지</small>";
    if (UI.spec.visible !== m) UI.spec.show(m);
    if (m) { updateTargetButton(); drawSpec(); }
  }

  /** 공격 전송 / 알림 (after_lock_multi; 상쇄 / 방해줄 메시지와 garbage 소리는 GameRunner.after_lock) */
  function afterLockMulti(o, r) {
    var nowMs = Date.now();
    var evt = "";
    if (o.pc) evt = "ALL CLEAR!";
    else if (o.tspin) evt = o.cleared ? ("T-SPIN " + o.cleared) : "T-SPIN";
    else if (o.cleared >= 4) evt = "TETRIS!";
    else if (o.b2b && o.cleared > 0) evt = "B2B!";
    if (evt) {
      st.lastEvtText = evt.slice(0, 16);
      st.lastEvtTs = nowMs;
    }
    if (o.attack > 0 && st.netInMatch) {
      var sendAmt = Math.trunc(o.attack);
      var am = st.matchLimits && st.matchLimits.atk_mult;
      if (am && NT.applyHandicapAttack) {
        var hr = NT.applyHandicapAttack(sendAmt, am, st.atkMultCarry);
        sendAmt = hr.amount;
        st.atkMultCarry = hr.carry;
      }
      if (sendAmt > 0) {
        var target = aiVs.active ? ("AI(" + aiVs.level + ")") : resolveTarget();
        if (aiVs.active) aiVs.receivePlayerAttack(sendAmt);
        else {
          st.atkSeq += 1;
          st.lastAtkTo = st.atkSeq + ":" + target + ":" + sendAmt;
          st.lastAtkTs = nowMs;
          net.sendAttack(target, sendAmt);
        }
        o.msgs.push("💥 " + sendAmt + "줄 공격 → " + (target !== "RANDOM" ? target : "무작위"));
        UI.play("attack");
      }
      r.status = o.msgs.join(" · ");
      dirty();
    }
  }

  // ---------------- 상대 화면 보기 (spectate panel) ----------------
  /** 보고 있는 상대가 없거나 탈락했으면 살아 있는 다른 사람으로 자동 변경 */
  function specEnsure() {
    if (!isMulti()) return;
    var others = aliveOthers();
    if (others.length && others.indexOf(st.specTarget) < 0) setSpec(others[0]);
    else drawSpec();
  }

  function setSpec(nick) {
    st.specTarget = nick;
    st.specData = null;
    net.setWatch(nick);
    if (!aiVs.active && net.connected && st.netInMatch &&
        settings.bg_opts && settings.bg_opts.show_opp_bg &&
        nick && !st.specBgRequested.has(nick)) {
      if (net.requestBg(nick)) st.specBgRequested.add(nick);
    }
    drawSpec();
  }

  function cycleSpec(step) {
    if (!isMulti()) return;
    var others = aliveOthers();
    if (!others.length) return;
    var i = others.indexOf(st.specTarget);
    if (i < 0) i = -step;
    var n = others.length;
    setSpec(others[(((i + step) % n) + n) % n]);
  }

  /** draw_spec: board + falling piece + incoming gauge (the opponent's score is not shown) */
  function drawSpec() {
    if (!isMulti()) return;
    var oppBg = (settings.bg_opts && settings.bg_opts.show_opp_bg && st.specTarget && st.specBgImgs[st.specTarget]) || null;
    var altOpp = activeAltUI();
    if (altOpp && altOpp.refreshOpponent) {
      altOpp.refreshOpponent(st.specData, st.specTarget || "", st.deadIds.has(st.specTarget), oppBg);
      return;
    }
    if (UI.spec.setBg) UI.spec.setBg(oppBg);
    var others = aliveOthers(), i = others.indexOf(st.specTarget);
    UI.spec.set(st.specData, st.specTarget || "", i + 1, i >= 0 ? others.length : 0);
  }

  // ---------------- 내 화면 전송 (board_loop / send_board_now) ----------------
  function snapshot() {
    var nowMs = Date.now();
    var el = st.specMatchStart > 0 ? Math.max(0, Math.min(36000, Math.floor((nowMs - st.specMatchStart) / 1000))) : 0;
    var evt = (st.lastEvtText && (nowMs - st.lastEvtTs) <= 1200) ? st.lastEvtText : "";
    var to = (st.lastAtkTo && (nowMs - st.lastAtkTs) <= 1000) ? st.lastAtkTo : "";
    var altSnap = activeAltUI();
    if (altSnap) {
      var ps = altSnap.boardSnapshot();
      if (!ps) return null;
      var pStats = altSnap.lastStats ? altSnap.lastStats() : {};
      var pd = Object.assign({}, ps, {
        h: -1, nx: [],
        pc: Math.max(0, Math.trunc(pStats.pairs_placed || 0)),
        atk: Math.max(0, Math.trunc(st.puyoSentTotal || 0)),
        cmb: Math.max(0, Math.trunc(pStats.chain || 0)),
        b2b: 0, el: el
      });
      if (evt) pd.evt = evt;
      if (to) pd.to = to;
      return pd;
    }
    var r = runner();
    if (!r || !r.core) return null;
    var base = r.core.board_snapshot();
    var c = r.core;
    var pcSum = 0;
    if (c.stats && Array.isArray(c.stats.pieces)) {
      for (var i = 0; i < c.stats.pieces.length; i++) pcSum += (c.stats.pieces[i] || 0);
    }
    var d = Object.assign({}, base, {
      h: (c.hold_index === null || c.hold_index === undefined) ? -1 : c.hold_index,
      nx: Array.isArray(c.queue) ? c.queue.slice(0, 3) : [],
      pc: Math.max(0, Math.trunc(pcSum)),
      atk: Math.max(0, Math.trunc((c.stats && c.stats.attack) || 0)),
      cmb: Math.max(0, Math.trunc(c.combo || 0)),
      b2b: Math.max(0, Math.trunc(c.b2b_streak || 0)),
      el: el
    });
    if (evt) d.evt = evt;
    if (to) d.to = to;
    return d;
  }
  function sendBoardNow() {
    var snap = snapshot();
    if (snap && net.connected) {
      st.lastSnap = JSON.stringify(snap);
      net.sendBoard(snap);
    }
  }
  /** 내 화면을 0.2초마다 (바뀐 경우에만) 방장에게 전송 → 방장이 나를 보는 사람에게 전달 */
  function boardLoop() {
    st.boardTimer = null;
    if (!isMulti() || !net.connected) return;
    var snap = snapshot(), key = JSON.stringify(snap);
    if (key !== st.lastSnap) {
      st.lastSnap = key;
      net.sendBoard(snap);
    }
    if (st.netInMatch) st.boardTimer = setTimeout(boardLoop, 200);
  }

  // ---------------- 탈락 / 승리 / 결과 ----------------
  /** end_game (multi part): 마지막 화면 전송 + 탈락 보고 */
  function onEliminatedSelf(r) {
    if (st.spectator) return;
    if (aiVs.active) {
      aiVs.onPlayerDead();
      updateSurrenderBtn();
      return;
    }
    sendBoardNow();
    net.reportDead();
    r.status = "💀 탈락! (남은 " + Math.max(0, st.aliveNow - 1) + "명 / 관전 중)";
    updateSurrenderBtn();
    if (st.netInMatch && !aiVs.active) {
      st.specView = "auto";
      st.specPage = 0;
      showSpecStage();
      updateSpecWatch();
    }
    dirty();
  }

  function resultFor(ev) {
    var rank = ev.ranking || [], pos = rank.indexOf(me());
    return { won: ev.winner === me(), text: (pos >= 0 ? pos + 1 : "-") + "위 / " + rank.length + "명" };
  }

  /** 마지막 생존자: 승리 처리 */
  function finishMultiWin(ranking) {
    var r = runner();
    r.game_over = true;
    r.core.active = false;
    r.cancel_timers();
    r.stop_repeat();
    r.animating = false;
    r.clearing = [];
    r.clock.stop();
    r.clock_locked = true;
    r.match_result = resultFor(st.matchResult);
    var summary = UI.finalizeGame("win");
    if (summary) {
      summary.ranking = ranking;
      summary.rank = 1;
    }
    r.status = "🏆 승리! 마지막 생존자예요!";
    UI.play("record");
    UI.fx.record(UI.cell, UI.theme);
    // the record banner (y 0.36) would sit on the VICTORY! card (0.22-0.78): move it below the card
    var fxTexts = UI.fx.texts;
    if (fxTexts && fxTexts.length) fxTexts[fxTexts.length - 1].y = 0.88;
    UI.setTrack(null);
    dirty();
    UI.scheduleResults(3000);
  }

  function handleMatchResult(ev) {
    st.netInMatch = false;
    clearSpecBg();
    disarmBackGuard();
    st.matchResult = ev;
    updateSurrenderBtn();
    var ranking = ev.ranking || [];
    var winner = ev.winner;
    var ft = (st.matchRules && st.matchRules.series_target) || 1;
    var seriesMsg = "";
    clearTimeout(st.seriesNextTimer);
    st.seriesNextTimer = null;
    if (winner && aiVs.lastMatch && !net.connected) {
      var aiRes = NT.MultiRules.applyAiSeriesOutcome(aiVs.seriesScores, winner, aiVs.seriesTarget);
      aiVs.seriesScores = aiRes.seriesScores;
      seriesMsg = aiRes.seriesMsg;
      if (aiRes.shouldScheduleNext) {
        aiVs.nextSetTimer = setTimeout(function () {
          aiVs.nextSetTimer = null;
          if (aiVs.lastMatch && !net.connected) aiVs.startMatch();
        }, 3000);
      }
    } else if (winner && !aiVs.active) {
      var res = NT.MultiRules.applySeriesOutcome(st.seriesScores, st.sessionWins, winner, ft);
      st.seriesScores = res.seriesScores;
      st.sessionWins = res.sessionWins;
      seriesMsg = res.seriesMsg;
      if (res.shouldScheduleNext && net.isHost && net.connected) {
        st.seriesNextTimer = setTimeout(function () {
          st.seriesNextTimer = null;
          if (net.isHost && net.connected && !st.netInMatch) hostStart(true, true);
        }, 4000);
      }
    }
    if (st.spectator) {
      var sr = runner();
      if (sr && sr.spectating) { sr.spec_title = "대전 종료 · 우승 " + (winner || "없음") + seriesMsg; sr.spec_over = true; }
      setStatus("대전 종료! 우승: " + (winner || "없음") + seriesMsg + " (4초 후 대기실로 이동)");
      markSpecStageDirty();
      clearTimeout(st.specReturnTimer);
      st.specReturnTimer = setTimeout(function () {
        st.spectator = false;
        hideSpecStage();
        if (net.connected) openWaiting();
      }, 4000);
      return;
    }
    hideSpecStage();
    if ((st.myKind === "p" || st.myKind === "s" || st.myKind === "f") && !st.spectator) {
      var altEnd = activeAltUI() || (NT.PuyoUI && NT.PuyoUI.active() ? NT.PuyoUI : null);
      if (altEnd) {
        if (altEnd.lastStats) st.puyoLastStats = altEnd.lastStats();
        if (altEnd.stopForResult) altEnd.stopForResult((winner === me() ? "🏆 승리!" : "대전 종료") + seriesMsg);
        if (altEnd.close) altEnd.close();
      }
      if (winner === me()) UI.play("record");
      UI.setTrack(null);
      openPuyoResults(Object.assign({}, ev, { seriesMsg: seriesMsg }));
      return;
    }
    var r = runner();
    if (winner === me() && r && !r.game_over) {
      finishMultiWin(ranking);
      if (seriesMsg) setStatus("🏆 승리!" + seriesMsg);
      return;
    }
    var s = UI.lastSummary;
    if (s && s.mode === "multi") {
      s.ranking = ranking;
      var pos = ranking.indexOf(me());
      s.rank = pos >= 0 ? pos + 1 : null;
    }
    if (r && r.mode === "multi") r.match_result = resultFor(ev);
    setStatus("대전 종료! 우승: " + (winner === null || winner === undefined ? "없음" : winner) + seriesMsg);
    if (UI.screen === "game") UI.scheduleResults(1200);
  }

  /** 대전/방 나가기. 아직 살아 있으면 탈락 처리 후 연결 종료 */
  function leaveMatch() {
    var r = runner();
    var altLeave = activeAltUI();
    if (altLeave) {
      if (st.netInMatch && !st.puyoDead) {
        st.puyoDead = true;
        sendBoardNow();
        net.reportDead();
      }
      altLeave.close();
    } else if (isMulti() && st.netInMatch && !st.spectator && r && !r.game_over) {
      r.end_game();
    }
    st.netInMatch = false;
    st.spectator = false;
    st.chatLog = [];
    clearTimeout(st.seriesNextTimer);
    st.seriesNextTimer = null;
    st.seriesScores = {};
    st.sessionWins = {};
    specChatUnread = 0;
    var sLog = doc.getElementById("ssChatLog");
    if (sLog) sLog.textContent = "";
    var sUb = doc.getElementById("ssChatUnread");
    if (sUb) sUb.style.display = "none";
    clearSpecBg();
    resetSpecFx();
    hideSpecStage();
    disarmBackGuard();
    clearTimeout(st.boardTimer);
    st.boardTimer = null;
    clearTimeout(st.specReturnTimer);
    st.specReturnTimer = null;
    aiVs.cleanup();
    aiVs.lastMatch = false;
    updateSurrenderBtn();
    net.leave();
  }

  // ==========================================================
  // hooks into ui_v5.4.js / core runner events
  // ==========================================================
  UI.on("newgame", function () { updateModeWidgets(); });
  UI.on("outcome", function (o, r) { if (r === runner() && r.mode === "multi") afterLockMulti(o, r); });
  UI.on("gameover", function (r) { if (r === runner() && r.mode === "multi") onEliminatedSelf(r); });
  UI.on("bgchange", function (b64) { net.setShareBg(b64 || ""); });
  if (UI.bgThumbB64) net.setShareBg(UI.bgThumbB64);

  UI.openMulti = function () { openLobby(); };
  /** go_menu: leaving the game screen with ☰ leaves the match / room */
  UI.onGameMenu = function () {
    if (isMulti() && (net.connected || st.netInMatch)) leaveMatch();
  };
  /** play_again: 대전은 대기실로 돌아가 다시 준비 */
  UI.onMultiAgain = function () {
    if (net.connected) openWaiting();
    else if (aiVs.lastMatch) aiVs.startMatch();
    else openLobby();
  };
  UI.openAiVs = function () { aiVs.openSetup(); };
  UI.onSurrender = function () { surrender(true); };
  UI.onTarget = cycleTarget;

  // ==========================================================
  // TETR.IO-style Full-Stage Spectate (delegated to spectate_stage_v5.11.js)
  // ==========================================================
  var stage = NT.createSpectateStage({
    st: st, net: net, UI: UI, doc: doc, aiVs: aiVs, settings: settings,
    QUICK_EMOTES: QUICK_EMOTES, isMulti: isMulti, runner: runner, me: me,
    leaveMatch: leaveMatch, specEnsure: specEnsure, mk: mk
  });
  function resetSpecFx() { return stage.resetSpecFx(); }
  function specStageActive() { return stage.specStageActive(); }
  function effectiveSpecView() { return stage.effectiveSpecView(); }
  function specPickBest() { return stage.specPickBest(); }
  function updateSpecWatch() { return stage.updateSpecWatch(); }
  function toggleSpecView() { return stage.toggleSpecView(); }
  function stepSpecStage(step) { return stage.stepSpecStage(step); }
  function onBoardTelemetry(nick, d) { return stage.onBoardTelemetry(nick, d); }
  function showSpecStage() { return stage.showSpecStage(); }
  function hideSpecStage() { return stage.hideSpecStage(); }
  function markSpecStageDirty() { return stage.markSpecStageDirty(); }
  function appendSpecChat(nick, txt) { return stage.appendSpecChat(nick, txt); }


  UI.onLeaveSpecStage = hideSpecStage;

  UI.onGameKey = function (key) {
    if (!isMulti()) return false;
    if (specStageActive()) {
      if (key === "g") { toggleSpecView(); return true; }
      if (key === "a") { st.specAutoCam = !st.specAutoCam; markSpecStageDirty(); return true; }
      if (key === "arrowleft" || key === "left") { stepSpecStage(-1); return true; }
      if (key === "arrowright" || key === "right" || key === "v") { stepSpecStage(1); return true; }
      if (key >= "1" && key <= "5") { net.sendChat(QUICK_EMOTES[parseInt(key, 10) - 1], true); return true; }
      if (key === "escape") { leaveMatch(); UI.goMenu(); return true; }
    }
    var r = runner();
    if (key === "tab") { if (!r.counting) cycleTarget(); return true; }
    if (key === "v" && Object.keys(settings.keys).every(function (a) { return settings.keys[a] !== "v"; })) {
      if (!r.counting) cycleSpec(1);
      return true;
    }
    return false;
  };
  UI.spec.onPrev = function () { cycleSpec(-1); };
  UI.spec.onNext = function () { cycleSpec(1); };
  doc.getElementById("specCv").addEventListener("pointerdown", function (e) {
    e.preventDefault();
    if (UI.screen === "game") cycleSpec(1);          // 상대 보드 탭 = 다음 상대
  });

  // Spectator emote bar buttons
  var se = doc.getElementById("specEmotes");
  if (se) {
    QUICK_EMOTES.forEach(function (em) {
      var b = mk("button", "emoteBtn", em, se);
      b.addEventListener("click", function () { net.sendChat(em, true); });
    });
  }

  // Mobile back-button & tab-close guard during active match
  global.addEventListener("popstate", function () {
    if (st.backGuard && isMulti() && st.netInMatch && UI.screen === "game") {
      try { global.history.pushState({ ntMatch: true }, ""); } catch (e) {}
      if (global.confirm("대전 중이에요. 나가시겠어요?\n(취소 후 🏳 서렌으로 방을 유지하며 항복할 수 있어요.)")) {
        disarmBackGuard();
        leaveMatch();
        UI.goMenu();
      }
    }
  });
  global.addEventListener("beforeunload", function (e) {
    if (isMulti() && st.netInMatch && !st.spectator) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  function start() {
    var q = global.location.search || "";
    var m = /[?&](?:join|room)=([A-Za-z0-9]{1,12})/.exec(q);
    if (m) openLobby("", m[1].toUpperCase().slice(0, 6));
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start);
  else start();

  NT.Multi = {
    get net() { return net; },
    state: st,
    brokerOverride: brokerOverride,
    openLobby: openLobby,
    openWaiting: openWaiting,
    refreshWaiting: refreshWaiting,
    applyRulePreset: applyRulePreset,
    toggleLimit: toggleLimit,
    selectPlayer: function (nick) { refs.selNick = nick; refreshWaiting(); },
    hostStart: hostStart,
    toggleReady: toggleReady,
    cycleTarget: cycleTarget,
    cycleSpec: cycleSpec,
    resolveTarget: resolveTarget,
    aliveOthers: aliveOthers,
    inMatch: inMatch,
    leaveMatch: leaveMatch,
    surrender: surrender,
    beginSpectating: beginSpectating,
    aiVs: aiVs,
    get refs() { return refs; }
  };
})(window);
