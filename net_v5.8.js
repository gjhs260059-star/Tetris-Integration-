/* NEON TETRIS v5.11.0-mobile — net_v5.8.js (Use Case: NetworkManager Room State Machine)
 *
 * Online P2P multiplayer state machine over MQTT 3.1.1 over WebSocket, 100% wire-compatible
 * with PC tetris_net.py (OnlineNet v5.11.0, topic root "neontetris_online_v2").
 * Protocol codec, MiniMqtt transport, SHA-256, and sanitizers live in mqtt_client_v5.11.js.
 */
(function (global) {
  "use strict";
  var NT = global.NT = global.NT || {};
  var C = NT.NET_CONST;
  var U = NT.NET_UTIL;
  if (!C || !U) throw new Error("net_v5.8.js requires mqtt_client_v5.11.js");

  var MQTT_KEEPALIVE = C.MQTT_KEEPALIVE, MQTT_ROOT = C.MQTT_ROOT, VERSION = C.VERSION;
  var MAX_PLAYERS = C.MAX_PLAYERS, CODE_CHARS = C.CODE_CHARS;
  var BOARD_KEYS = C.BOARD_KEYS, BOARD_EXT_KEYS = C.BOARD_EXT_KEYS;
  var VALID_KINDS = C.VALID_KINDS, MAX_MEMBERS = C.MAX_MEMBERS;
  var RECONNECT_GRACE = C.RECONNECT_GRACE, MAX_CHAT_LEN = C.MAX_CHAT_LEN;
  var CHAT_COOLDOWN_MS = C.CHAT_COOLDOWN_MS, SPEC_INTERVAL_MS = C.SPEC_INTERVAL_MS;
  var WATCHDOG_STEP = C.WATCHDOG_STEP, JOIN_RETRY_MS = C.JOIN_RETRY_MS, JOIN_TIMEOUT_MS = C.JOIN_TIMEOUT_MS;

  var hashPw = U.hashPw, verOk = U.verOk, isObj = U.isObj, hasOwn = U.hasOwn;
  var normKind = U.normKind, normKindsMap = U.normKindsMap;
  var cleanText = U.cleanText, cleanNick = U.cleanNick, cleanCid = U.cleanCid;
  var cleanCode = U.cleanCode, cleanLines = U.cleanLines, cleanInt = U.cleanInt;
  var cleanBoard = U.cleanBoard, randBytes = U.randBytes, randHex = U.randHex;
  var brokerUrl = U.brokerUrl, validateBgB64 = U.validateBgB64, MiniMqtt = U.MiniMqtt;

  // ==========================================================
  // NetworkManager (PC OnlineNet v5.8.0 P2P parity)
  // ==========================================================
  function NetworkManager(opts) {
    opts = opts || {};
    this._transport = opts.transport || null;
    this._url = opts.url || "";
    this._watchdogStep = opts.watchdogStepMs || WATCHDOG_STEP;
    this._graceMs = opts.graceMs || RECONNECT_GRACE;
    this._joinRetryMs = opts.joinRetryMs || JOIN_RETRY_MS;
    this._joinTimeoutMs = opts.joinTimeoutMs || JOIN_TIMEOUT_MS;
    this.events = [];
    this._listeners = [];
    this.nickname = "Player_" + (100 + Math.floor(Math.random() * 900));
    this.myBgB64 = "";              // 공유용 보드 배경 JPEG Base64 (reset()에서 보존)
    this._bgRlTs = [];              // BG 응답 레이트 리밋 (1초 최대 2회)
    this.session = 0;
    this.reset();
  }
  var NP = NetworkManager.prototype;

  NP.reset = function () {
    this.isHost = false;
    this.connected = false;
    this.isReady = false;
    this.inGame = false;
    this.roomName = "";
    this.matchId = 0;
    this.lastResult = NoneToNull(null);

    this.online = false;
    this.code = "";
    this.cid = "";
    this.hostCid = "";
    this.topicRoot = "";
    this.mq = null;
    this._onlineJoined = false;
    this._reconnecting = false;

    this.members = {};              // {cid: {cid, id, order, ready, spec, offline, kind}}
    this.nextOrder = 0;
    this.offlineDeadlines = {};     // {cid: timestampMs}
    this._pendingAttacks = {};      // {targetCid: [{from, from_cid, lines, match_id}]}

    this.players = [];              // [{id, ready, is_host, spec, offline, kind}]
    this.matchIds = [];
    this.matchCids = {};            // {nick: cid}
    this.matchKinds = {};           // {nick: "t" | "p"}
    this.alive = new Set();
    this.deadOrder = [];

    this.hostSpec = false;
    this.wantSpec = false;
    this.rulesInfo = null;
    this.roomPwHash = "";
    this.joinPwHash = "";
    this._lastChatTs = 0;

    this.watchedCids = new Set();   // active /b/{cid} subscriptions
    this._watchNicks = [];
    this.lastBoard = {};
    this._rxSentAt = {};

    this._stopTimers();
  };

  function NoneToNull(v) { return v === undefined ? null : v; }

  NP._stopTimers = function () {
    if (this._wdTimer) { clearInterval(this._wdTimer); this._wdTimer = null; }
    if (this._joinTimer) { clearInterval(this._joinTimer); this._joinTimer = null; }
    if (this._joinFailTimer) { clearTimeout(this._joinFailTimer); this._joinFailTimer = null; }
  };

  NP.emit = function (kind, kw) {
    var ev = Object.assign({ type: kind }, kw || {});
    this.events.push(ev);
    if (this.events.length > 500) this.events.splice(0, this.events.length - 500);
    var ls = this._listeners.slice();
    for (var i = 0; i < ls.length; i++) {
      try { ls[i](ev); } catch (e) { /* listener errors must not break net */ }
    }
  };
  NP.poll = function () { return this.events.length ? this.events.shift() : null; };
  NP.flush = function () { this.events.length = 0; };
  NP.on = function (fn) { if (typeof fn === "function") this._listeners.push(fn); return fn; };
  NP.off = function (fn) { this._listeners = this._listeners.filter(function (f) { return f !== fn; }); };
  NP.aliveList = function () { return Array.from(this.alive); };

  NP._mqPublish = function (topic, data) {
    if (!this.mq || !this.mq.isUp()) return false;
    var payload = typeof data === "string" ? data : JSON.stringify(data);
    return this.mq.publish(topic, payload);
  };

  NP._orderedMembers = function () {
    var self = this;
    return Object.keys(this.members)
      .map(function (c) { return self.members[c]; })
      .sort(function (a, b) { return (a.order - b.order) || (a.cid < b.cid ? -1 : 1); });
  };

  NP.buildPlayers = function () {
    var hcid = this.hostCid;
    return this._orderedMembers().map(function (m) {
      return {
        id: m.id,
        ready: m.cid === hcid ? true : !!m.ready,
        is_host: m.cid === hcid,
        spec: !!m.spec,
        offline: !!m.offline,
        kind: normKind(m.kind)
      };
    });
  };

  NP._emitPlayers = function () {
    this.players = this.buildPlayers();
    this.emit("PLAYERS", { players: this.players.slice() });
  };

  NP._playerCount = function () {
    var n = 0;
    var keys = Object.keys(this.members);
    for (var i = 0; i < keys.length; i++) {
      if (!this.members[keys[i]].spec) n++;
    }
    return n;
  };

  NP._cidByNick = function (nick) {
    var keys = Object.keys(this.members);
    for (var i = 0; i < keys.length; i++) {
      if (this.members[keys[i]].id === nick) return keys[i];
    }
    if (hasOwn(this.matchCids, nick)) return this.matchCids[nick];
    return "";
  };

  NP._isSyncResponder = function () {
    var hostM = this.members[this.hostCid];
    if (hostM && !hostM.offline) return this.cid === this.hostCid;
    var ord = this._orderedMembers();
    for (var i = 0; i < ord.length; i++) {
      if (!ord[i].offline) return ord[i].cid === this.cid;
    }
    return false;
  };

  NP.stateSnapshot = function () {
    var ordered = this._orderedMembers();
    return {
      room_name: this.roomName,
      host_cid: this.hostCid,
      next_order: this.nextOrder,
      members: ordered.map(function (m) {
        return {
          cid: m.cid, id: m.id, order: m.order,
          ready: !!m.ready, spec: !!m.spec,
          offline: !!m.offline, kind: normKind(m.kind)
        };
      }),
      in_game: this.inGame,
      match_id: this.matchId,
      match_ids: this.matchIds.slice(),
      match_cids: Object.assign({}, this.matchCids),
      match_kinds: Object.assign({}, this.matchKinds),
      dead: this.deadOrder.slice(),
      rules_info: this.rulesInfo,
      pw_hash: this.roomPwHash,
      last_result: this.inGame ? null : this.lastResult
    };
  };

  NP.applyState = function (st) {
    if (!isObj(st)) return { hostChg: null, rulesChg: null };
    var oldHost = this.hostCid;
    if (typeof st.room_name === "string" && st.room_name) this.roomName = cleanText(st.room_name, 30);
    if (typeof st.next_order === "number" && Number.isInteger(st.next_order)) {
      this.nextOrder = Math.max(this.nextOrder, st.next_order);
    }
    if (Array.isArray(st.members)) {
      var nm = {};
      for (var i = 0; i < st.members.length && i < MAX_MEMBERS; i++) {
        var m = st.members[i];
        if (!isObj(m)) continue;
        var c = cleanCid(m.cid), id = cleanNick(m.id);
        if (!c || !id) continue;
        var ord = cleanInt(m.order, -1);
        if (ord < 0) continue;
        nm[c] = {
          cid: c, id: id, order: ord,
          ready: !!m.ready, spec: !!m.spec,
          offline: !!m.offline, kind: normKind(m.kind)
        };
      }
      if (Object.keys(nm).length) {
        // 내 준비 상태는 내가 권위: READY 발행 직후 도착한 (그 이전 시점의) STATE 스냅샷이
        // 내 ready 를 되돌리지 않도록 대기실·역할 불변일 때는 로컬 값을 유지 (PC apply_state 와 동일)
        var mine = this.members[this.cid];
        if (mine && hasOwn(nm, this.cid) && !this.inGame && !st.in_game &&
            cleanCid(st.host_cid) !== this.cid && nm[this.cid].spec === !!mine.spec &&
            nm[this.cid].ready !== !!mine.ready) {
          nm[this.cid].ready = !!mine.ready;
          // 다른 피어도 같은 낡은 스냅샷을 받았을 수 있으니 내 ready 를 다시 알림 (수렴 보장)
          if (this._onlineJoined) {
            this._mqPublish(this.topicRoot + "/ctrl", { type: "READY", cid: this.cid, ready: !!mine.ready });
          }
        }
        this.members = nm;
        var self = this;
        Object.keys(this.offlineDeadlines).forEach(function (c) {
          if (!hasOwn(self.members, c) || !self.members[c].offline) delete self.offlineDeadlines[c];
        });
        var now = Date.now();
        Object.keys(this.members).forEach(function (c) {
          if (self.members[c].offline && !hasOwn(self.offlineDeadlines, c) && c !== self.cid) {
            self.offlineDeadlines[c] = now + self._graceMs;
          }
        });
      }
    }
    var newHost = cleanCid(st.host_cid);
    var hostChg = null;
    if (newHost) {
      this.hostCid = newHost;
      this.isHost = (this.cid === newHost);
      if (hasOwn(this.members, this.cid)) {
        this.hostSpec = !!this.members[this.cid].spec;
        this.isReady = this.isHost || !!this.members[this.cid].ready;
      }
      if (oldHost && oldHost !== newHost) {
        var hnick = hasOwn(this.members, newHost) ? this.members[newHost].id : "";
        hostChg = { host: hnick, isMe: this.isHost };
      }
    }
    if (isObj(st.match_cids)) {
      var mc = {};
      Object.keys(st.match_cids).forEach(function (k) {
        var nk = cleanNick(k), cv = cleanCid(st.match_cids[k]);
        if (nk && cv) mc[nk] = cv;
      });
      this.matchCids = mc;
    }
    if (isObj(st.match_kinds)) {
      this.matchKinds = normKindsMap(st.match_kinds);
    }
    if (typeof st.pw_hash === "string") {
      this.roomPwHash = st.pw_hash.slice(0, 32);
    }
    var rulesChg = null;
    if (isObj(st.rules_info)) {
      var prev = JSON.stringify(this.rulesInfo);
      var next = JSON.stringify(st.rules_info);
      if (prev !== next) {
        this.rulesInfo = st.rules_info;
        rulesChg = st.rules_info;
      }
    }
    return { hostChg: hostChg, rulesChg: rulesChg };
  };

  NP._checkJoin = function (nick, ver, spec, pwHash) {
    if (!verOk(ver)) {
      return ["버전이 달라요 (방장 v" + VERSION + "). 같은 버전(MAJOR.MINOR)으로 맞춰 주세요", "VERSION"];
    }
    if (this.roomPwHash && String(pwHash || "") !== this.roomPwHash) {
      return ["방 비밀번호가 틀렸어요", "PASSWORD"];
    }
    if (!nick) return ["닉네임이 비어 있어요", "NICK"];
    var keys = Object.keys(this.members);
    for (var i = 0; i < keys.length; i++) {
      if (this.members[keys[i]].id === nick) return ["이미 같은 닉네임이 있어요", "NICK"];
    }
    if (!spec) {
      if (this.inGame) return ["이미 게임이 진행 중이에요", "IN_GAME"];
      if (this._playerCount() >= MAX_PLAYERS) return ["방이 가득 찼어요", "FULL"];
    }
    return ["", ""];
  };

  NP._electHost = function (reason) {
    if (this.inGame) return;
    if (hasOwn(this.members, this.hostCid) && !this.members[this.hostCid].offline) return;
    var ord = this._orderedMembers();
    var pick = null;
    for (var i = 0; i < ord.length; i++) {
      if (!ord[i].offline) { pick = ord[i]; break; }
    }
    if (!pick || pick.cid === this.hostCid) return;
    this.hostCid = pick.cid;
    this.isHost = (this.cid === pick.cid);
    pick.ready = true;
    this.isReady = this.isHost || !!(this.members[this.cid] && this.members[this.cid].ready);
    this.emit("HOST_CHANGED", { host: pick.id, is_me: this.isHost, reason: reason || "auto" });
    if (this.isHost) {
      this._mqPublish(this.topicRoot + "/ctrl", {
        type: "STATE", cid: this.cid, state: this.stateSnapshot()
      });
    }
    this._emitPlayers();
  };

  NP._startWatchdog = function (sid) {
    var self = this;
    if (this._wdTimer) clearInterval(this._wdTimer);
    this._wdTimer = setInterval(function () {
      if (self.session !== sid || !self.connected) return;
      var now = Date.now(), expired = [];
      Object.keys(self.offlineDeadlines).forEach(function (c) {
        if (now >= self.offlineDeadlines[c]) expired.push(c);
      });
      for (var i = 0; i < expired.length; i++) {
        var c = expired[i];
        delete self.offlineDeadlines[c];
        var m = self.members[c];
        if (!m || !m.offline) continue;
        var nick = m.id;
        delete self.members[c];
        delete self._pendingAttacks[c];
        if (self.inGame && self.alive.has(nick)) self.markDead(nick);
        if (!self.inGame) self._electHost("offline");
        self._emitPlayers();
      }
    }, this._watchdogStep);
  };

  NP.newCode = function () {
    var a = randBytes(6), s = "";
    for (var i = 0; i < 6; i++) s += CODE_CHARS[a[i] % CODE_CHARS.length];
    return s;
  };

  NP._makeMq = function (sid, root, cid, onConnect) {
    var self = this;
    var will = { topic: root + "/ctrl", payload: JSON.stringify({ type: "OFFLINE", cid: cid, id: self.nickname }) };
    return new MiniMqtt({
      url: brokerUrl(this._url),
      clientId: "nt_" + cid,
      keepalive: MQTT_KEEPALIVE,
      will: will,
      transport: this._transport,
      onConnect: function (re) {
        if (self.session !== sid) return;
        onConnect(re);
      },
      onMessage: function (topic, payload) {
        if (self.session !== sid) return;
        self._onMqttMsg(sid, root, topic, payload);
      },
      onDrop: function (reason, wasUp, willRetry) {
        if (self.session !== sid) return;
        if (willRetry) {
          if (self._onlineJoined) {
            self._reconnecting = true;
            self.emit("RECONNECTING", { reason: reason });
          }
          self.emit("STATUS", { text: "연결이 끊겨 재접속 시도 중..." });
        } else {
          self.connected = false;
          self.emit("DISCONNECTED", { reason: reason });
        }
      }
    });
  };

  // ---------------- Host: create room ----------------
  NP.startOnlineHost = function (roomName, password) {
    this.leave(true);
    var sid = ++this.session;
    this.reset();
    this.online = true;
    this.isHost = true;
    this.isReady = true;
    this.connected = true;
    this._onlineJoined = true;
    this.code = this.newCode();
    this.cid = randHex(4);
    this.hostCid = this.cid;
    this.roomName = cleanText(roomName, 30) || (this.nickname + "의 방");
    this.roomPwHash = hashPw(password);
    this.topicRoot = MQTT_ROOT + "/" + this.code;
    this.members[this.cid] = {
      cid: this.cid, id: this.nickname, order: 0,
      ready: true, spec: false, offline: false, kind: "t"
    };
    this.nextOrder = 1;

    var self = this, root = this.topicRoot, cid = this.cid;
    this.mq = this._makeMq(sid, root, cid, function (re) {
      self.mq.subscribe(root + "/ctrl");
      self.mq.subscribe(root + "/atk/" + cid);
      self.mq.subscribe(root + "/bg/" + cid);
      self.watchedCids.forEach(function (wc) { self.mq.subscribe(root + "/b/" + wc); });
      if (re) {
        self._reconnecting = false;
        self._mqPublish(root + "/ctrl", { type: "RECONNECTED", cid: cid, id: self.nickname });
        self.emit("RECONNECTED", {});
      } else {
        self.emit("STATUS", { text: "온라인 방 생성 완료! 방 코드: " + self.code });
        self._emitPlayers();
      }
    });
    this.mq.start();
    this._startWatchdog(sid);
    return { ok: true, msg: this.code };
  };
  NP.startHost = NP.startOnlineHost;

  // ---------------- Client: join room ----------------
  NP.connectOnline = function (code, spectator, password) {
    this.leave(true);
    var c = cleanCode(code);
    if (!c) {
      this.emit("JOIN_FAIL", { reason: "방 코드를 입력해 주세요", code: "CODE" });
      return;
    }
    var sid = ++this.session;
    this.reset();
    this.online = true;
    this.isHost = false;
    this.connected = true;
    this.code = c;
    this.cid = randHex(4);
    this.wantSpec = !!spectator;
    this.joinPwHash = hashPw(password);
    this.topicRoot = MQTT_ROOT + "/" + c;

    var self = this, root = this.topicRoot, cid = this.cid;
    function sendJoin() {
      if (self.session !== sid || self._onlineJoined) return;
      self._mqPublish(root + "/ctrl", {
        type: "JOIN", cid: cid, id: self.nickname, ver: VERSION,
        spec: self.wantSpec, pw: self.joinPwHash
      });
    }

    this.mq = this._makeMq(sid, root, cid, function (re) {
      self.mq.subscribe(root + "/ctrl");
      self.mq.subscribe(root + "/atk/" + cid);
      self.mq.subscribe(root + "/bg/" + cid);
      self.watchedCids.forEach(function (wc) { self.mq.subscribe(root + "/b/" + wc); });
      if (re && self._onlineJoined) {
        self._reconnecting = false;
        self._mqPublish(root + "/ctrl", { type: "RECONNECTED", cid: cid, id: self.nickname });
        self.emit("RECONNECTED", {});
      } else if (!self._onlineJoined) {
        if (self._joinTimer) clearInterval(self._joinTimer);
        self._joinTimer = setInterval(sendJoin, self._joinRetryMs);
        if (self._joinFailTimer) clearTimeout(self._joinFailTimer);
        self._joinFailTimer = setTimeout(function () {
          if (self.session === sid && !self._onlineJoined) {
            self.leave(true);
            self.emit("JOIN_FAIL", { reason: "방을 찾을 수 없거나 응답이 없어요", code: "TIMEOUT" });
          }
        }, self._joinTimeoutMs);
        sendJoin();
      }
    });
    this.mq.start();
    this._startWatchdog(sid);
  };
  NP.connect = NP.connectOnline;

  // ---------------- Incoming MQTT router (O12 try/catch guarded) ----------------
  NP._onMqttMsg = function (sid, root, topic, payload) {
    if (this.session !== sid) return;
    var msg;
    try { msg = JSON.parse(payload); } catch (e) { return; }
    if (!isObj(msg)) return;
    try {
      var bPrefix = root + "/b/";
      if (topic.indexOf(bPrefix) === 0) {
        this._onBoardMsg(topic.slice(bPrefix.length), msg);
      } else if (topic === root + "/atk/" + this.cid) {
        this._onAtkMsg(msg);
      } else if (topic === root + "/bg/" + this.cid) {
        this._onBgMsg(msg);
      } else if (topic === root + "/ctrl") {
        this._onCtrlMsg(root, msg);
      }
    } catch (e) { /* O12: malformed msg never crashes network loop */ }
  };

  NP._onBoardMsg = function (fromCid, msg) {
    if (!this.inGame || fromCid === this.cid) return;
    var d = cleanBoard(msg);
    if (!d) return;
    var m = this.members[fromCid];
    var nick = (m && m.id) || cleanNick(msg.id);
    if (!nick) return;
    this.lastBoard[nick] = d;
    if (!this.alive.has(this.nickname)) {
      var now = Date.now();
      if (now - (this._rxSentAt[nick] || 0) < SPEC_INTERVAL_MS) return;
      this._rxSentAt[nick] = now;
    }
    this.emit("BOARD", Object.assign({ id: nick }, d));
  };

  NP._onAtkMsg = function (msg) {
    if (!this.inGame) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId) return;
    var lines = cleanLines(msg.lines);
    if (lines <= 0) return;
    var fromNick = cleanNick(msg.from);
    this.emit("ATTACK", { from: fromNick, lines: lines });
  };

  NP._onBgMsg = function (msg) {
    if (!this.inGame || msg.type !== "BG") return;
    var scid = cleanCid(msg.cid);
    if (!scid || scid === this.cid) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId) return;
    var b64 = validateBgB64(msg.img);
    if (!b64) return;
    var m = this.members[scid];
    var nick = (m && m.id) || cleanNick(msg.id);
    if (nick) this.emit("BG", { id: nick, match_id: mid, img: b64 });
  };

  NP._allowBgReply = function () {
    var now = Date.now();
    this._bgRlTs = this._bgRlTs.filter(function (t) { return now - t < 1000; });
    if (this._bgRlTs.length >= 2) return false;
    this._bgRlTs.push(now);
    return true;
  };

  NP._ctrlBgReq = function (root, scid, msg) {
    if (!this.inGame || !scid || scid === this.cid) return;
    if (cleanCid(msg.target_cid) !== this.cid) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId || !this.myBgB64) return;
    if (!this._allowBgReply()) return;
    this._mqPublish(root + "/bg/" + scid, {
      type: "BG", cid: this.cid, id: this.nickname, match_id: mid, img: this.myBgB64
    });
  };

  NP._onCtrlMsg = function (root, msg) {
    var kind = msg.type;
    var scid = cleanCid(msg.cid);
    if (kind === "JOIN") { this._ctrlJoin(root, scid, msg); return; }
    if (kind === "JOIN_FAIL") { this._ctrlJoinFail(msg); return; }
    if (kind === "JOIN_OK") { this._ctrlJoinOk(scid, msg); return; }
    if (!this._onlineJoined) return;

    if (kind === "STATE") this._ctrlState(scid, msg);
    else if (kind === "SYNC") this._ctrlSync(scid, msg);
    else if (kind === "READY") this._ctrlReady(scid, msg);
    else if (kind === "KIND") this._ctrlKind(scid, msg);
    else if (kind === "CHAT") this._ctrlChat(scid, msg);
    else if (kind === "BG_REQ") this._ctrlBgReq(root, scid, msg);
    else if (kind === "ROLE_REQ") this._ctrlRoleReq(root, scid, msg);
    else if (kind === "ROLE_FAIL") this._ctrlRoleFail(msg);
    else if (kind === "RULES") this._ctrlRules(scid, msg);
    else if (kind === "START") this._ctrlStart(scid, msg);
    else if (kind === "DEAD") this._ctrlDead(scid, msg);
    else if (kind === "HOST_TRANSFER") this._ctrlHostTransfer(scid, msg);
    else if (kind === "OFFLINE") this._ctrlOffline(root, scid);
    else if (kind === "RECONNECTED") this._ctrlReconnected(root, scid);
    else if (kind === "LEAVE") this._ctrlLeave(scid);
  };

  NP._ctrlJoin = function (root, scid, msg) {
    // O11: sync responder answers JOIN even if host is temporarily offline during a match
    if (!this._onlineJoined || !scid || scid === this.cid || !this._isSyncResponder()) return;
    var nick = cleanNick(msg.id);
    var spec = !!msg.spec;
    var ver = String(msg.ver || "");
    var pw = typeof msg.pw === "string" ? msg.pw : "";
    var bad = "", code = "";
    if (!hasOwn(this.members, scid)) {
      var res = this._checkJoin(nick, ver, spec, pw);
      bad = res[0]; code = res[1];
      if (!bad) {
        this.members[scid] = {
          cid: scid, id: nick, order: this.nextOrder++,
          ready: false, spec: spec, offline: false, kind: "t"
        };
      }
    }
    if (bad) {
      this._mqPublish(root + "/ctrl", {
        type: "JOIN_FAIL", cid: this.cid, target_cid: scid, reason: bad, code: code
      });
      return;
    }
    this._mqPublish(root + "/ctrl", {
      type: "JOIN_OK", cid: this.cid, target_cid: scid, state: this.stateSnapshot()
    });
    this._emitPlayers();
  };

  NP._ctrlJoinFail = function (msg) {
    if (cleanCid(msg.target_cid) === this.cid && !this._onlineJoined) {
      this.leave(true);
      this.emit("JOIN_FAIL", { reason: cleanText(msg.reason, 120), code: cleanText(msg.code, 20) });
    }
  };

  NP._ctrlJoinOk = function (scid, msg) {
    if (!scid || scid === this.cid) return;
    var tcid = cleanCid(msg.target_cid);
    var st = msg.state;
    if (!isObj(st)) return;
    var isMeJoining = (tcid === this.cid && !this._onlineJoined);
    if (!isMeJoining && !this._onlineJoined) return;

    var applied = this.applyState(st);
    var specStart = null;
    if (isMeJoining) {
      this._onlineJoined = true;
      if (this._joinTimer) { clearInterval(this._joinTimer); this._joinTimer = null; }
      if (this._joinFailTimer) { clearTimeout(this._joinFailTimer); this._joinFailTimer = null; }
      if (st.in_game) {
        this.inGame = true;
        this.matchId = cleanInt(st.match_id, 0);
        this.matchIds = Array.isArray(st.match_ids) ? st.match_ids.map(cleanNick).filter(Boolean) : [];
        this.deadOrder = Array.isArray(st.dead) ? st.dead.map(cleanNick).filter(Boolean) : [];
        this.alive = new Set(this.matchIds.filter(function (n) { return this.deadOrder.indexOf(n) < 0; }, this));
        this.matchKinds = normKindsMap(st.match_kinds, this.matchIds);
        specStart = { players: this.matchIds.slice(), dead: this.deadOrder.slice(), kinds: Object.assign({}, this.matchKinds) };
      }
      this.emit("CONNECTED", { ip: this.code });
    }
    if (applied.rulesChg) {
      this.emit("RULES", { rules: applied.rulesChg.rules, limits: applied.rulesChg.limits });
    }
    if (applied.hostChg) {
      this.emit("HOST_CHANGED", { host: applied.hostChg.host, is_me: applied.hostChg.isMe, reason: "sync" });
    }
    this._emitPlayers();
    if (specStart) this.emit("SPEC_START", specStart);
  };

  NP._ctrlState = function (scid, msg) {
    if (!scid || scid === this.cid) return;
    var st = msg.state;
    if (!isObj(st)) return;
    // Sender authority check (allow post-election STATE from next online successor)
    if (this.hostCid && hasOwn(this.members, this.hostCid) && scid !== this.hostCid) {
      var allowed = false;
      if (cleanCid(st.host_cid) === scid && hasOwn(this.members, scid) && Array.isArray(st.members)) {
        var stCids = {};
        for (var i = 0; i < st.members.length; i++) {
          if (isObj(st.members[i]) && st.members[i].cid) stCids[cleanCid(st.members[i].cid)] = true;
        }
        if (!stCids[this.hostCid]) {
          var ord = this._orderedMembers();
          for (var j = 0; j < ord.length; j++) {
            if (ord[j].cid !== this.hostCid && !ord[j].offline) {
              allowed = (ord[j].cid === scid);
              break;
            }
          }
        }
      }
      if (!allowed) return;
    }
    var applied = this.applyState(st);
    if (applied.rulesChg) this.emit("RULES", { rules: applied.rulesChg.rules, limits: applied.rulesChg.limits });
    if (applied.hostChg) this.emit("HOST_CHANGED", { host: applied.hostChg.host, is_me: applied.hostChg.isMe, reason: "sync" });
    this._emitPlayers();
  };

  NP._ctrlSync = function (scid, msg) {
    if (cleanCid(msg.target_cid) !== this.cid || scid === this.cid) return;
    var st = msg.state;
    if (!isObj(st)) return;
    var applied = this.applyState(st);
    var deadDiff = [], syncResult = null;
    if (this.inGame && st.in_game && cleanInt(st.match_id, -1) === this.matchId) {
      var dids = Array.isArray(st.dead) ? st.dead : [];
      for (var i = 0; i < dids.length; i++) {
        var dn = cleanNick(dids[i]);
        if (dn && this.alive.has(dn)) deadDiff.push(dn);
      }
    } else if (this.inGame && !st.in_game) {
      this.inGame = false;
      this.isReady = this.isHost;
      if (isObj(st.last_result)) syncResult = st.last_result;
    }
    for (var j = 0; j < deadDiff.length; j++) this.markDead(deadDiff[j]);
    if (syncResult) this.emit("RESULT", syncResult);
    if (applied.rulesChg) this.emit("RULES", { rules: applied.rulesChg.rules, limits: applied.rulesChg.limits });
    if (applied.hostChg) this.emit("HOST_CHANGED", { host: applied.hostChg.host, is_me: applied.hostChg.isMe, reason: "sync" });
    this._emitPlayers();
  };

  NP._ctrlReady = function (scid, msg) {
    if (scid === this.cid || this.inGame || !hasOwn(this.members, scid)) return;
    this.members[scid].ready = !!msg.ready;
    this._emitPlayers();
  };

  NP._ctrlKind = function (scid, msg) {
    if (scid === this.cid || this.inGame || !hasOwn(this.members, scid)) return;
    var gk = msg.kind;
    if (!VALID_KINDS[gk]) return;
    this.members[scid].kind = gk;
    if (scid !== this.hostCid) this.members[scid].ready = false;
    this._emitPlayers();
  };

  NP._ctrlChat = function (scid, msg) {
    if (!scid || scid === this.cid) return;
    var txt = cleanText(msg.text, MAX_CHAT_LEN);
    if (!txt) return;
    var m = this.members[scid];
    if (!m) return;
    this.emit("CHAT", { id: m.id, text: txt, emote: !!msg.emote });
  };

  NP._ctrlRoleReq = function (root, scid, msg) {
    if (!this.isHost || !hasOwn(this.members, scid)) return;
    var wantSpec = !!msg.spec, bad = "";
    if (this.inGame) bad = "대전 중에는 역할을 바꿀 수 없어요";
    else if (!wantSpec && this.members[scid].spec && this._playerCount() >= MAX_PLAYERS) bad = "참가자 자리가 가득 찼어요";
    if (bad) {
      this._mqPublish(root + "/ctrl", { type: "ROLE_FAIL", cid: this.cid, target_cid: scid, reason: bad });
      return;
    }
    this.members[scid].spec = wantSpec;
    this.members[scid].ready = (scid === this.hostCid);
    this._mqPublish(root + "/ctrl", { type: "STATE", cid: this.cid, state: this.stateSnapshot() });
    this._emitPlayers();
  };

  NP._ctrlRoleFail = function (msg) {
    if (cleanCid(msg.target_cid) === this.cid) {
      this.emit("ROLE_FAIL", { reason: cleanText(msg.reason, 120) });
    }
  };

  NP._ctrlRules = function (scid, msg) {
    if (scid === this.cid) return;
    if (this.hostCid && hasOwn(this.members, this.hostCid) && scid !== this.hostCid) return;
    var rinfo = { rules: msg.rules || null, limits: msg.limits || null };
    this.rulesInfo = rinfo;
    this.emit("RULES", rinfo);
  };

  NP._ctrlStart = function (scid, msg) {
    if (scid === this.cid) return;
    if (this.hostCid && hasOwn(this.members, this.hostCid) && scid !== this.hostCid) return;
    var ids = Array.isArray(msg.players) ? msg.players.map(cleanNick).filter(Boolean) : [];
    if (!ids.length) return;
    var kinds = normKindsMap(msg.kinds, ids);
    var mcids = {}, rawCids = isObj(msg.cids) ? msg.cids : (isObj(msg.match_cids) ? msg.match_cids : null);
    if (rawCids) {
      Object.keys(rawCids).forEach(function (k) {
        var nk = cleanNick(k), cv = cleanCid(rawCids[k]);
        if (nk && cv) mcids[nk] = cv;
      });
    }
    this.inGame = true;
    this.matchId = cleanInt(msg.match_id, this.matchId + 1);
    this.matchIds = ids.slice();
    this.matchCids = mcids;
    this.matchKinds = Object.assign({}, kinds);
    this.alive = new Set(ids);
    this.deadOrder = [];
    this.lastResult = null;
    this.lastBoard = {};
    this._rxSentAt = {};
    this._pendingAttacks = {};
    this.emit("START", {
      seed: cleanInt(msg.seed, 0) >>> 0,
      players: ids,
      kinds: kinds,
      rules: msg.rules || null,
      limits: msg.limits || null
    });
  };

  NP._ctrlDead = function (scid, msg) {
    if (!this.inGame) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId) return;
    var m = this.members[scid];
    var nick = (m && m.id) || cleanNick(msg.id);
    if (nick) this.markDead(nick);
  };

  NP._ctrlHostTransfer = function (scid, msg) {
    if (scid === this.cid) return;
    var toCid = cleanCid(msg.to_cid || msg.target_cid);
    if (scid !== this.hostCid || this.inGame || !hasOwn(this.members, toCid)) return;
    if (hasOwn(this.members, scid)) this.members[scid].ready = false;
    this.hostCid = toCid;
    this.isHost = (this.cid === toCid);
    this.members[toCid].ready = true;
    this.isReady = this.isHost || !!(this.members[this.cid] && this.members[this.cid].ready);
    this.emit("HOST_CHANGED", { host: this.members[toCid].id, is_me: this.isHost, reason: "manual" });
    this._emitPlayers();
  };

  NP._ctrlOffline = function (root, scid) {
    if (!scid) return;
    // O8: delayed LWT for ourselves after reconnect -> re-announce RECONNECTED
    if (scid === this.cid) {
      if (this.connected && this._onlineJoined && !this._reconnecting) {
        this._mqPublish(root + "/ctrl", { type: "RECONNECTED", cid: this.cid, id: this.nickname });
      }
      return;
    }
    var m = this.members[scid];
    if (!m || m.offline) return;
    m.offline = true;
    this.offlineDeadlines[scid] = Date.now() + this._graceMs;
    this.emit("PLAYER_OFFLINE", { id: m.id, grace: Math.round(this._graceMs / 1000) });
    this._emitPlayers();
  };

  NP._ctrlReconnected = function (root, scid) {
    if (!scid || scid === this.cid) return;
    var m = this.members[scid];
    if (!m) return;
    // SYNC 담당은 복귀자를 아직 오프라인으로 본 상태에서 결정 (방장 본인 복귀 시에도 최선임이 SYNC → 놓친 RESULT 복구)
    var responder = this._isSyncResponder();
    m.offline = false;
    delete this.offlineDeadlines[scid];
    // Flush queued attacks for this peer
    var q = this._pendingAttacks[scid];
    if (q && q.length && this.inGame) {
      delete this._pendingAttacks[scid];
      for (var i = 0; i < q.length; i++) {
        if (q[i].match_id === this.matchId) this._mqPublish(root + "/atk/" + scid, q[i]);
      }
    }
    this.emit("PLAYER_RECONNECTED", { id: m.id });
    this._emitPlayers();
    if (responder) {
      this._mqPublish(root + "/ctrl", {
        type: "SYNC", cid: this.cid, target_cid: scid, state: this.stateSnapshot()
      });
    }
  };

  NP._ctrlLeave = function (scid) {
    if (!scid || scid === this.cid || !hasOwn(this.members, scid)) return;
    var nick = this.members[scid].id;
    delete this.members[scid];
    delete this.offlineDeadlines[scid];
    delete this._pendingAttacks[scid];
    if (this.inGame && this.alive.has(nick)) this.markDead(nick);
    if (!this.inGame) this._electHost("leave");
    this._emitPlayers();
  };

  // ---------------- Public actions ----------------
  NP.markDead = function (nick) {
    if (!this.inGame || !this.alive.has(nick)) return;
    this.alive.delete(nick);
    this.deadOrder.push(nick);
    var aliveNow = this.alive.size;
    this.emit("ELIMINATED", { id: nick, alive: aliveNow });
    if (aliveNow <= 1) {
      var winner = aliveNow === 1 ? Array.from(this.alive)[0] : nick;
      var ranking = (aliveNow === 1 ? [winner] : []).concat(this.deadOrder.slice().reverse());
      this.inGame = false;
      this.isReady = this.isHost;
      var self = this;
      Object.keys(this.members).forEach(function (c) {
        self.members[c].ready = (c === self.hostCid);
      });
      this.lastResult = { winner: winner, ranking: ranking };
      this.emit("RESULT", this.lastResult);
      // PC mark_dead 와 동일: 방장이 '퇴장'한 경우에만 즉시 승계. 방장이 오프라인(재접속 유예 중)이면
      // 유예 만료(워치독) 때 승계 → PC/모바일 피어가 같은 시점에 같은 방장을 고름 (split-brain 방지)
      if (!hasOwn(this.members, this.hostCid)) this._electHost("match_end");
      this._emitPlayers();
    }
  };

  NP.checkAllReady = function () {
    var keys = Object.keys(this.members), players = 0;
    for (var i = 0; i < keys.length; i++) {
      var m = this.members[keys[i]];
      if (m.spec || m.offline) continue;
      players++;
      if (m.cid !== this.hostCid && !m.ready) return false;
    }
    return players >= 2;
  };

  NP.setRulesInfo = function (rules, limits) {
    this.rulesInfo = { rules: rules || null, limits: limits || null };
    if (this.connected && this.isHost) {
      this._mqPublish(this.topicRoot + "/ctrl", {
        type: "RULES", cid: this.cid, rules: this.rulesInfo.rules, limits: this.rulesInfo.limits
      });
    }
  };

  NP.toggleReady = function () {
    if (!this.connected || this.inGame || this.isHost) return;
    var me = this.members[this.cid];
    if (!me || me.spec) return;
    me.ready = !me.ready;
    this.isReady = me.ready;
    this._mqPublish(this.topicRoot + "/ctrl", { type: "READY", cid: this.cid, ready: me.ready });
    this._emitPlayers();
  };

  NP.toggleRole = function () {
    if (!this.connected || this.inGame) return;
    var me = this.members[this.cid];
    if (!me) return;
    var wantSpec = !me.spec;
    if (this.isHost) {
      if (!wantSpec && this._playerCount() >= MAX_PLAYERS) {
        this.emit("ROLE_FAIL", { reason: "참가자 자리가 가득 찼어요" });
        return;
      }
      me.spec = wantSpec;
      this.hostSpec = wantSpec;
      this._mqPublish(this.topicRoot + "/ctrl", { type: "STATE", cid: this.cid, state: this.stateSnapshot() });
      this._emitPlayers();
    } else {
      this._mqPublish(this.topicRoot + "/ctrl", { type: "ROLE_REQ", cid: this.cid, spec: wantSpec });
    }
  };

  NP.setMyKind = function (kind) {
    if (!VALID_KINDS[kind]) return { ok: false, msg: "지원하지 않는 게임 종류예요" };
    if (!this.connected || this.inGame) return { ok: false, msg: "대기실에서만 바꿀 수 있어요" };
    var me = this.members[this.cid];
    if (!me) return { ok: false, msg: "" };
    me.kind = kind;
    if (!this.isHost) { me.ready = false; this.isReady = false; }
    this._mqPublish(this.topicRoot + "/ctrl", { type: "KIND", cid: this.cid, kind: kind });
    this._emitPlayers();
    return { ok: true, msg: "" };
  };

  NP.transferHost = function (targetNick) {
    if (!this.connected || !this.isHost || this.inGame) return false;
    var toCid = this._cidByNick(targetNick);
    if (!toCid || toCid === this.cid || !hasOwn(this.members, toCid) || this.members[toCid].offline) return false;
    this._mqPublish(this.topicRoot + "/ctrl", { type: "HOST_TRANSFER", cid: this.cid, to_cid: toCid });
    if (hasOwn(this.members, this.cid)) this.members[this.cid].ready = false;
    this.hostCid = toCid;
    this.isHost = false;
    this.members[toCid].ready = true;
    this.isReady = false;
    this.emit("HOST_CHANGED", { host: this.members[toCid].id, is_me: false, reason: "manual" });
    this._emitPlayers();
    return true;
  };

  NP.sendChat = function (text, emote) {
    var txt = cleanText(text, MAX_CHAT_LEN);
    if (!txt || !this.connected || !this._onlineJoined) return false;
    var now = Date.now();
    if (now - this._lastChatTs < CHAT_COOLDOWN_MS) return false;
    this._lastChatTs = now;
    var em = !!emote;
    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "CHAT", cid: this.cid, id: this.nickname, text: txt, emote: em
    });
    this.emit("CHAT", { id: this.nickname, text: txt, emote: em });
    return true;
  };

  NP.startGame = function (rules, limits, forceReady) {
    if (!this.connected || !this.isHost || this.inGame) {
      return { ok: false, err: "방장만 대기실에서 시작할 수 있어요" };
    }
    var ord = this._orderedMembers();
    var ids = [], mcids = {}, kinds = {};
    for (var i = 0; i < ord.length; i++) {
      if (ord[i].spec || ord[i].offline) continue;
      ids.push(ord[i].id);
      mcids[ord[i].id] = ord[i].cid;
      kinds[ord[i].id] = normKind(ord[i].kind);
    }
    if (ids.length < 2) return { ok: false, err: "참가자가 2명 이상 필요해요" };
    if (!forceReady && !this.checkAllReady()) return { ok: false, err: "모든 참가자가 준비 완료를 눌러야 해요" };
    var seed = NT.randomSeed ? NT.randomSeed() : (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    this.matchId += 1;
    this.inGame = true;
    this.matchIds = ids.slice();
    this.matchCids = mcids;
    this.matchKinds = Object.assign({}, kinds);
    this.alive = new Set(ids);
    this.deadOrder = [];
    this.lastResult = null;
    this.lastBoard = {};
    this._rxSentAt = {};
    this._pendingAttacks = {};
    var r = rules || (this.rulesInfo && this.rulesInfo.rules) || null;
    var lim = limits || (this.rulesInfo && this.rulesInfo.limits) || null;
    this.rulesInfo = { rules: r, limits: lim };

    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "START", cid: this.cid, match_id: this.matchId, seed: seed,
      players: ids, cids: mcids, kinds: kinds, rules: r, limits: lim
    });
    this.emit("START", { seed: seed, players: ids, kinds: kinds, rules: r, limits: lim });
    return { ok: true, err: "" };
  };

  /** Accepts null, single nick string, or array of nicks */
  NP.setWatch = function (targets) {
    var list = [];
    if (typeof targets === "string" && targets) list = [targets];
    else if (Array.isArray(targets)) list = targets.filter(function (s) { return typeof s === "string" && s; });
    this._watchNicks = list;
    var want = new Set();
    for (var i = 0; i < list.length; i++) {
      var c = this._cidByNick(list[i]);
      if (c && c !== this.cid) want.add(c);
    }
    var self = this;
    this.watchedCids.forEach(function (oldC) {
      if (!want.has(oldC)) {
        if (self.mq && self.mq.isUp()) self.mq.unsubscribe(self.topicRoot + "/b/" + oldC);
        self.watchedCids.delete(oldC);
      }
    });
    want.forEach(function (newC) {
      if (!self.watchedCids.has(newC)) {
        self.watchedCids.add(newC);
        if (self.mq && self.mq.isUp()) self.mq.subscribe(self.topicRoot + "/b/" + newC);
      }
    });
  };

  NP.setShareBg = function (b64) {
    this.myBgB64 = b64 ? validateBgB64(b64) : "";
  };

  // 반환값: BG_REQ를 실제로 발행했으면 true (호출측이 실패 시 재시도 판단에 사용)
  NP.requestBg = function (targetNick) {
    if (!this.connected || !this.inGame || !targetNick || targetNick === this.nickname) return false;
    var tcid = this._cidByNick(targetNick);
    if (!tcid || tcid === this.cid) return false;
    return this._mqPublish(this.topicRoot + "/ctrl", {
      type: "BG_REQ", cid: this.cid, target_cid: tcid, match_id: this.matchId
    }) !== false;
  };

  NP.sendBoard = function (snap) {
    if (!this.connected || !this.inGame || !snap) return;
    var data = { cid: this.cid, id: this.nickname };
    if (Array.isArray(snap)) {
      for (var i = 0; i < BOARD_KEYS.length && i < snap.length; i++) data[BOARD_KEYS[i]] = snap[i];
    } else if (isObj(snap)) {
      BOARD_KEYS.forEach(function (k) { if (hasOwn(snap, k)) data[k] = snap[k]; });
      BOARD_EXT_KEYS.forEach(function (k) { if (hasOwn(snap, k)) data[k] = snap[k]; });
    }
    if (!hasOwn(data, "k")) data.k = "t";
    this._mqPublish(this.topicRoot + "/b/" + this.cid, data);
  };

  NP.sendAttack = function (target, lines) {
    var n = cleanLines(lines);
    if (!this.connected || !this.inGame || n <= 0) return;
    var tcid = "";
    if (!target || target === "RANDOM") {
      var cands = [];
      this.alive.forEach(function (nick) {
        if (nick !== this.nickname) {
          var c = this._cidByNick(nick);
          if (c && c !== this.cid) cands.push(c);
        }
      }, this);
      if (!cands.length) return;
      tcid = cands[Math.floor(Math.random() * cands.length)];
    } else {
      tcid = this._cidByNick(target);
    }
    if (!tcid || tcid === this.cid) return;
    var payload = { type: "ATTACK", from: this.nickname, from_cid: this.cid, lines: n, match_id: this.matchId };
    var m = this.members[tcid];
    if (m && m.offline) {
      if (!this._pendingAttacks[tcid]) this._pendingAttacks[tcid] = [];
      this._pendingAttacks[tcid].push(payload);
      return;
    }
    this._mqPublish(this.topicRoot + "/atk/" + tcid, payload);
  };

  NP.reportDead = function () {
    if (!this.connected || !this.inGame) return;
    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "DEAD", cid: this.cid, id: this.nickname, match_id: this.matchId
    });
    this.markDead(this.nickname);
  };

  NP.leave = function (immediate) {
    var wasConnected = this.connected && this._onlineJoined;
    var mq = this.mq, root = this.topicRoot, cid = this.cid, nick = this.nickname;
    this.session += 1;
    this._stopTimers();
    if (wasConnected && mq && mq.isUp() && !immediate) {
      mq.publish(root + "/ctrl", JSON.stringify({ type: "LEAVE", cid: cid, id: nick }));
    }
    if (mq) mq.end(!!immediate);
    this.reset();
  };

  NP.searchRooms = function () { this.emit("ROOMS", { rooms: [] }); };
  NP.localIp = function () { return ""; };

  NP.wake = function () {
    if (this.mq) this.mq.kick();
  };

  NP.installLifecycle = function (win, doc) {
    var self = this;
    if (doc && doc.addEventListener) {
      doc.addEventListener("visibilitychange", function () {
        if (!doc.hidden) self.wake();
      });
    }
    if (win && win.addEventListener) {
      win.addEventListener("online", function () { self.wake(); });
      win.addEventListener("pagehide", function () { self.leave(true); });
    }
  };


  NT.NetworkManager = NetworkManager;
  NT.Net = new NetworkManager();
})(typeof window !== "undefined" ? window : globalThis);
