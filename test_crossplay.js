/* NEON TETRIS v5.10.1 — test_crossplay.js
 * Real PC <-> mobile online cross-play test.
 *
 *   PC peers     : the REAL tetris_net.py NetworkManager (via test_crossplay.py, paho-mqtt, plain TCP)
 *   Mobile peers : the REAL net_v5.8.js NetworkManager (Node's built-in WebSocket, MQTT over ws)
 *   Broker       : a tiny zero-dependency MQTT 3.1.1 broker started in-process (TCP + WebSocket /mqtt),
 *                  or an external one:  XP_TCP=host:port XP_WS=ws://host:port/mqtt node test_crossplay.js
 *
 * Both directions are run (PC host + mobile clients, mobile host + PC clients), 4 peers each:
 *   H (host side) · C1 (other side) · C2 (host side) · S (other side, spectator) + negative joiners.
 * Covers: version check (MAJOR.MINOR), password, ready/kind/rules/chat, START (seed/players/kinds/rules/limits),
 * attacks both ways, Tetris + Puyo board spectate, BG sharing (opt-in + rate limit), abrupt drop/LWT ->
 * PLAYER_OFFLINE -> reconnect -> queued attack flush, death -> ELIMINATED/RESULT ranking, LEAVE -> auto host
 * migration, manual HOST_TRANSFER, 2nd match under migrated host, host crash -> grace timeout -> election.
 *
 * Requirements: Node >= 22 (global WebSocket), python3 + `pip install paho-mqtt`.
 */
"use strict";
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const net = require("net");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const { spawn } = require("child_process");

const GRACE_S = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// =====================================================================
// Minimal MQTT 3.1.1 broker (QoS0 delivery, will messages, + / # wildcards)
// =====================================================================
function startBroker() {
  const conns = new Set();
  function topicMatch(filter, topic) {
    const f = filter.split("/"), t = topic.split("/");
    for (let i = 0; i < f.length; i++) {
      if (f[i] === "#") return true;
      if (i >= t.length) return false;
      if (f[i] !== "+" && f[i] !== t[i]) return false;
    }
    return f.length === t.length;
  }
  function varLen(n) {
    const out = [];
    do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; out.push(d); } while (n > 0);
    return out;
  }
  function pkt(first, body) { return Buffer.concat([Buffer.from([first, ...varLen(body.length)]), body]); }
  function str(s) { const b = Buffer.from(s, "utf8"); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); }
  function deliver(topic, payload) {
    const p = pkt(0x30, Buffer.concat([str(topic), payload]));
    for (const c of conns) if (c.up && [...c.subs].some((f) => topicMatch(f, topic))) c.write(p);
  }
  function attach(write, close) {
    const c = { buf: Buffer.alloc(0), subs: new Set(), will: null, up: false, clean: false, write, close };
    conns.add(c);
    c.gone = () => {
      if (!conns.has(c)) return;
      conns.delete(c);
      if (c.will && !c.clean) deliver(c.will.topic, c.will.payload);
    };
    c.feed = (chunk) => {
      c.buf = Buffer.concat([c.buf, chunk]);
      for (;;) {
        if (c.buf.length < 2) return;
        let mul = 1, rem = 0, pos = 1, ok = false;
        for (let i = 0; i < 4 && pos < c.buf.length; i++) {
          const b = c.buf[pos++]; rem += (b & 127) * mul; mul *= 128;
          if (!(b & 128)) { ok = true; break; }
        }
        if (!ok || pos + rem > c.buf.length) return;
        const first = c.buf[0], body = c.buf.subarray(pos, pos + rem);
        c.buf = c.buf.subarray(pos + rem);
        onPkt(c, first >> 4, first & 15, body);
      }
    };
    return c;
  }
  function rd(body, off) { const n = body.readUInt16BE(off); return [body.subarray(off + 2, off + 2 + n), off + 2 + n]; }
  function onPkt(c, type, flags, body) {
    if (type === 1) {
      let off; [, off] = rd(body, 0);
      const cf = body[off + 1]; off += 4;
      let id; [id, off] = rd(body, off);
      if (cf & 0x04) {
        let wt, wp; [wt, off] = rd(body, off); [wp, off] = rd(body, off);
        c.will = { topic: wt.toString("utf8"), payload: Buffer.from(wp) };
      }
      c.id = id.toString("utf8") || "auto_" + crypto.randomBytes(4).toString("hex");
      c.up = true;
      c.write(Buffer.from([0x20, 2, 0, 0]));
    } else if (type === 3) {
      const tl = body.readUInt16BE(0), topic = body.subarray(2, 2 + tl).toString("utf8");
      const qos = (flags >> 1) & 3; let off = 2 + tl, pid = 0;
      if (qos) { pid = body.readUInt16BE(off); off += 2; }
      if (qos === 1) c.write(Buffer.from([0x40, 2, pid >> 8, pid & 255]));
      if (qos === 2) c.write(Buffer.from([0x50, 2, pid >> 8, pid & 255]));
      deliver(topic, Buffer.from(body.subarray(off)));
    } else if (type === 6) {
      c.write(Buffer.from([0x70, 2, body[0], body[1]]));
    } else if (type === 8) {
      const pid = body.readUInt16BE(0); let off = 2; const granted = [];
      while (off < body.length) { let t; [t, off] = rd(body, off); off++; c.subs.add(t.toString("utf8")); granted.push(0); }
      c.write(pkt(0x90, Buffer.from([pid >> 8, pid & 255, ...granted])));
    } else if (type === 10) {
      const pid = body.readUInt16BE(0); let off = 2;
      while (off < body.length) { let t; [t, off] = rd(body, off); c.subs.delete(t.toString("utf8")); }
      c.write(Buffer.from([0xB0, 2, pid >> 8, pid & 255]));
    } else if (type === 12) {
      c.write(Buffer.from([0xD0, 0]));
    } else if (type === 14) {
      c.clean = true; c.close();
    }
  }

  const tcp = net.createServer((sock) => {
    const c = attach((b) => { try { sock.write(b); } catch (e) { /* ignore */ } }, () => sock.destroy());
    sock.on("data", (d) => c.feed(d));
    sock.on("close", () => c.gone());
    sock.on("error", () => sock.destroy());
  });
  const web = http.createServer((q, r) => { r.writeHead(404); r.end(); });
  web.on("upgrade", (req, sock) => {
    const accept = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    const protos = String(req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim());
    sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept +
      "\r\n" + (protos.includes("mqtt") ? "Sec-WebSocket-Protocol: mqtt\r\n" : "") + "\r\n");
    const frame = (op, payload) => {
      const n = payload.length;
      const hdr = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
        : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
      return Buffer.concat([hdr, payload]);
    };
    const c = attach((b) => { try { sock.write(frame(2, b)); } catch (e) { /* ignore */ } },
      () => { try { sock.end(frame(8, Buffer.alloc(0))); } catch (e) { /* ignore */ } sock.destroy(); });
    let buf = Buffer.alloc(0), frag = [];
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80;
        let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const mk = masked ? buf.subarray(off, off + 4) : null;
        if (masked) off += 4;
        if (buf.length < off + len) return;
        const pl = Buffer.from(buf.subarray(off, off + len));
        if (mk) for (let i = 0; i < pl.length; i++) pl[i] ^= mk[i & 3];
        buf = buf.subarray(off + len);
        if (op === 8) { try { sock.end(frame(8, Buffer.alloc(0))); } catch (e) { /* ignore */ } continue; }
        if (op === 9) { sock.write(frame(10, pl)); continue; }
        if (op === 10) continue;
        frag.push(pl);
        if (fin) { const all = Buffer.concat(frag); frag = []; c.feed(all); }
      }
    });
    sock.on("close", () => c.gone());
    sock.on("error", () => sock.destroy());
  });
  return new Promise((resolve) => {
    tcp.listen(0, "127.0.0.1", () => web.listen(0, "127.0.0.1", () => resolve({
      tcpHost: "127.0.0.1", tcpPort: tcp.address().port,
      wsUrl: "ws://127.0.0.1:" + web.address().port + "/mqtt",
      close() { tcp.close(); web.close(); for (const c of conns) c.close(); }
    })));
  });
}

// =====================================================================
// Peers: common facade over PC (python) and mobile (js) NetworkManager
// =====================================================================
const NAMES_PC = { PLAYER_LIST: "PLAYERS" };
function normEv(ev) {
  const e = JSON.parse(JSON.stringify(ev));   // also strips vm-realm prototypes
  if (NAMES_PC[e.type]) e.type = NAMES_PC[e.type];
  if (e.list && !e.players) e.players = e.list;
  return e;
}

class Peer {
  constructor(side, nick) { this.side = side; this.nick = nick; this.log = []; this.cursor = 0; this.waiters = []; }
  _ev(ev) {
    const e = normEv(ev);
    this.log.push(e);
    this.waiters = this.waiters.filter((w) => { if (w.pred(e)) { w.res(e); return false; } return true; });
  }
  /** wait for an event (searching from the current cursor) */
  waitFor(pred, ms = 6000, what = "") {
    const hit = this.log.slice(this.cursor).find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((res, rej) => {
      const w = { pred, res: (e) => { clearTimeout(t); res(e); } };
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((x) => x !== w);
        rej(new Error(`${this.side}:${this.nick} timed out waiting for ${what || pred}\n  last events: ` +
          JSON.stringify(this.log.slice(-8).map((x) => x.type))));
      }, ms);
      this.waiters.push(w);
    });
  }
  type(t, extra = () => true, ms) { return this.waitFor((e) => e.type === t && extra(e), ms, t); }
  mark() { this.cursor = this.log.length; }
  since(t) { return this.log.slice(this.cursor).filter((e) => e.type === t); }
}

// ---- PC (python) peers ----
class PyHost {
  constructor(broker) {
    this.rid = 0; this.pending = new Map(); this.peers = new Map();
    this.proc = spawn(process.env.PYTHON || "python3", [path.join(__dirname, "test_crossplay.py")], {
      env: Object.assign({}, process.env, { XP_HOST: broker.tcpHost, XP_PORT: String(broker.tcpPort), XP_GRACE: String(GRACE_S), PYTHONUNBUFFERED: "1", PYTHONDONTWRITEBYTECODE: "1" }),
      stdio: ["pipe", "pipe", "inherit"]
    });
    let acc = "";
    this.ready = new Promise((res, rej) => { this._hello = res; this.proc.on("exit", (c) => rej(new Error("python exited " + c))); });
    this.proc.stdout.on("data", (d) => {
      acc += d.toString("utf8");
      let i;
      while ((i = acc.indexOf("\n")) >= 0) {
        const line = acc.slice(0, i); acc = acc.slice(i + 1);
        if (!line.trim()) continue;
        let m; try { m = JSON.parse(line); } catch (e) { console.log("[py]", line); continue; }
        if (m.hello) { this._hello(m); continue; }
        if (m.ev) { const p = this.peers.get(m.peer); if (p) p._ev(m.ev); continue; }
        const cb = this.pending.get(m.id);
        if (cb) { this.pending.delete(m.id); m.ok ? cb.res(m.res) : cb.rej(new Error("python: " + m.err)); }
      }
    });
  }
  rpc(obj) {
    const id = ++this.rid;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.proc.stdin.write(JSON.stringify(Object.assign({ id }, obj)) + "\n"); });
  }
  stop() { try { this.proc.kill(); } catch (e) { /* ignore */ } }
}

class PcPeer extends Peer {
  constructor(py, nick) { super("PC", nick); this.py = py; py.peers.set(nick, this); }
  async init() { await this.py.rpc({ op: "new", name: this.nick, nick: this.nick }); return this; }
  call(method, ...args) { return this.py.rpc({ op: "call", name: this.nick, method, args }); }
  get(...attrs) { return this.py.rpc({ op: "get", name: this.nick, attrs }); }
  isUp() { return this.py.rpc({ op: "up", name: this.nick }); }
  async host(room, pw) { const r = await this.call("start_online_host", room, pw || ""); assert.strictEqual(r[0], true, r[1]); return (await this.get("code")).code; }
  join(code, spec, pw) { return this.call("connect_online", code, !!spec, pw || ""); }
  ready() { return this.call("toggle_ready"); }
  kind(k) { return this.call("set_my_kind", k); }
  rules(r, l) { return this.call("set_rules_info", r, l); }
  async start(r, l) { const x = await this.call("start_game", r, l); return { ok: x[0], err: x[1] }; }
  chat(t) { return this.call("send_chat", t, false); }
  attack(target, n) { return this.call("send_attack", target, n); }
  board(snap) { return this.call("send_board", snap); }
  watch(list) { return this.call("set_watch", list); }
  shareBg(b64) { return this.call("set_share_bg", b64); }
  requestBg(nick) { return this.call("request_bg", nick); }
  dead() { return this.call("report_dead"); }
  async transfer(nick) { const x = await this.call("transfer_host", nick); return x[0]; }
  leave() { return this.call("leave"); }
  drop(reconnect, delayMs) { return this.py.rpc({ op: "drop", name: this.nick, reconnect, delay_ms: delayMs || 0 }); }
  async state() {
    const s = await this.get("is_host", "in_game", "match_id", "host_cid", "cid", "connected");
    return { isHost: s.is_host, inGame: s.in_game, matchId: s.match_id, hostCid: s.host_cid, cid: s.cid, connected: s.connected };
  }
}

// ---- mobile (net_v5.8.js) peers ----
function mobileContext(versionOverride) {
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Array, Object, Set, Map,
    Uint8Array, Int32Array, ArrayBuffer, String, Number, Boolean, RegExp, Error, Promise, TextEncoder, TextDecoder,
    Buffer, WebSocket: globalThis.WebSocket || require("ws"), crypto: globalThis.crypto, atob: (s) => Buffer.from(s, "base64").toString("binary")
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "core_v5.8.js"), "utf8"), ctx, { filename: "core_v5.8.js" });
  let mSrc = fs.readFileSync(path.join(__dirname, "mqtt_client_v5.11.js"), "utf8");
  if (versionOverride) mSrc = mSrc.replace(/var VERSION = "[^"]+";/, `var VERSION = "${versionOverride}";`);
  vm.runInNewContext(mSrc, ctx, { filename: "mqtt_client_v5.11.js" });
  let src = fs.readFileSync(path.join(__dirname, "net_v5.8.js"), "utf8");
  vm.runInNewContext(src, ctx, { filename: "net_v5.8.js" });
  return ctx.NT;
}

class MobilePeer extends Peer {
  constructor(NT, broker, nick) {
    super("MOB", nick);
    this.nm = new NT.NetworkManager({ url: broker.wsUrl, graceMs: GRACE_S * 1000, watchdogStepMs: 150 });
    this.nm.nickname = nick;
    this.nm.on((ev) => this._ev(ev));
  }
  async init() { return this; }
  async isUp() { return !!(this.nm.mq && this.nm.mq.isUp()); }
  async host(room, pw) { const r = this.nm.startOnlineHost(room, pw || ""); assert.ok(r.ok); return r.msg; }
  async join(code, spec, pw) { this.nm.connectOnline(code, !!spec, pw || ""); }
  async ready() { this.nm.toggleReady(); }
  async kind(k) { return this.nm.setMyKind(k); }
  async rules(r, l) { this.nm.setRulesInfo(r, l); }
  async start(r, l) { return this.nm.startGame(r, l); }
  async chat(t) { return this.nm.sendChat(t, false); }
  async attack(target, n) { this.nm.sendAttack(target, n); }
  async board(snap) { this.nm.sendBoard(snap); }
  async watch(list) { this.nm.setWatch(list); }
  async shareBg(b64) { this.nm.setShareBg(b64); }
  async requestBg(nick) { return this.nm.requestBg(nick); }
  async dead() { this.nm.reportDead(); }
  async transfer(nick) { return this.nm.transferHost(nick); }
  async leave() { this.nm.leave(); }
  async drop(reconnect, delayMs) {
    const mq = this.nm.mq;
    if (reconnect && delayMs) {          // hold the reconnect back ~delayMs (MiniMqtt backoff slot)
      const ws = mq.ws;
      mq._drop("test");
      mq._clear("retry");
      mq.timers.retry = setTimeout(() => { if (mq.state === "wait") mq.start(); }, delayMs);
      void ws;
      return true;
    }
    if (reconnect) { mq.ws.close(); return true; }       // abrupt transport loss (no MQTT DISCONNECT -> LWT), auto-reconnect
    this.nm.session++; this.nm._stopTimers(); mq.end(true); // "app killed": no DISCONNECT, no retry
    return true;
  }
  async state() {
    const n = this.nm;
    return { isHost: n.isHost, inGame: n.inGame, matchId: n.matchId, hostCid: n.hostCid, cid: n.cid, connected: n.connected };
  }
}

// =====================================================================
// Scenario
// =====================================================================
const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9]).toString("base64");
const T_BOARD = (seed) => { let s = ""; for (let i = 0; i < 200; i++) s += i >= 180 ? String((i + seed) % 8 + 1) : "0"; return s; };
const P_BOARD = () => { let s = ""; for (let i = 0; i < 78; i++) s += i >= 72 ? String(i % 5 + 1) : "0"; return s; };
const RULES = { garbage: "modern", combo: true, b2b: true };
const LIMITS = { time: 0, lines: 40, speed: 3 };

async function waitUp(p, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await p.isUp()) return; await sleep(30); }
  throw new Error(p.nick + " never connected to broker");
}
const playersOf = (ev) => (ev.players || []).map((p) => `${p.id}${p.is_host ? "*" : ""}${p.spec ? "(s)" : ""}:${p.kind}${p.ready ? "+" : "-"}`).join(",");
async function settle(peers, ms = 6000) {
  // all peers must converge on the same player list
  const t0 = Date.now();
  let views;
  while (Date.now() - t0 < ms) {
    views = peers.map((p) => { const l = [...p.log].reverse().find((e) => e.type === "PLAYERS"); return l ? playersOf(l) : ""; });
    if (views.every((v) => v && v === views[0])) return views[0];
    await sleep(40);
  }
  throw new Error("player lists did not converge:\n  " + peers.map((p, i) => p.side + ":" + p.nick + " = " + views[i]).join("\n  "));
}

let restoreVer = async () => {};
async function scenario(label, mk) {
  // mk(sideA|sideB, nick) -> peer ; host side = A
  const t0 = Date.now();
  const steps = [];
  const step = (s) => { steps.push(s); };
  const H = await mk("A", "H_" + label), C1 = await mk("B", "C1_" + label), C2 = await mk("A", "C2_" + label), S = await mk("B", "S_" + label);
  const all = [H, C1, C2, S];

  // ---- room + negative joins ----
  const code = await H.host("Cross " + label, "pw1");
  await waitUp(H);
  await sleep(100);
  const badPw = await mk("B", "BadPw_" + label);
  await badPw.join(code, false, "nope");
  const jf = await badPw.type("JOIN_FAIL");
  assert.strictEqual(jf.code, "PASSWORD", "wrong password must be rejected cross-impl");
  await badPw.leave();                    // UI (tetris.py / multi) leaves on JOIN_FAIL
  const badVer = await mk("B", "BadVer_" + label, "5.9.4");
  await badVer.join(code, false, "pw1");
  const jv = await badVer.type("JOIN_FAIL");
  assert.strictEqual(jv.code, "VERSION", "MAJOR.MINOR mismatch must be rejected");
  await badVer.leave();
  const patch = await mk("B", "Patch_" + label, "6.1.9");
  await patch.join(code, false, "pw1");
  await patch.type("CONNECTED");
  await patch.leave();
  await restoreVer();
  step("join: PASSWORD/VERSION reject, PATCH-diff accept");

  await C1.join(code, false, "pw1"); await C1.type("CONNECTED");
  await C2.join(code, false, "pw1"); await C2.type("CONNECTED");
  const view = await settle([H, C1, C2]);
  assert.ok(view.startsWith(`H_${label}*:t+,C1_${label}:t-,C2_${label}:t-`), view);

  // ---- rules / chat / kind / ready ----
  await H.rules(RULES, LIMITS);
  await C1.type("RULES", (e) => e.limits && e.limits.lines === 40);
  await C2.type("RULES", (e) => e.limits && e.limits.lines === 40);
  await C1.chat("hello from " + C1.side);
  await H.type("CHAT", (e) => e.id === C1.nick && e.text === "hello from " + C1.side);
  await C2.type("CHAT", (e) => e.id === C1.nick);
  await C2.kind("p");
  await C1.ready(); await C2.ready();
  const v2 = await settle([H, C1, C2]);
  assert.ok(v2.includes(`C2_${label}:p+`) && v2.includes(`C1_${label}:t+`), v2);
  step("rules/chat/kind/ready synced");

  // ---- start ----
  all.forEach((p) => p.mark());
  const st = await H.start(RULES, LIMITS);
  assert.ok(st.ok, "start failed: " + st.err);
  const starts = await Promise.all([H, C1, C2].map((p) => p.type("START")));
  for (const s of starts) {
    assert.strictEqual(s.seed >>> 0, starts[0].seed >>> 0, "same seed");
    assert.deepStrictEqual(s.players, [H.nick, C1.nick, C2.nick]);
    assert.deepStrictEqual(s.kinds, { [H.nick]: "t", [C1.nick]: "t", [C2.nick]: "p" });
    assert.deepStrictEqual(s.rules, RULES); assert.deepStrictEqual(s.limits, LIMITS);
  }
  step("START same seed/players/kinds/rules/limits");

  // ---- spectator joins mid-game ----
  await S.join(code, true, "pw1");
  const ss = await S.type("SPEC_START");
  assert.deepStrictEqual(ss.players, [H.nick, C1.nick, C2.nick]);
  step("spectator mid-game SPEC_START");

  // ---- attacks both ways ----
  [H, C1, C2].forEach((p) => p.mark());
  await H.attack(C1.nick, 4); await C1.attack(H.nick, 3); await C1.attack(C2.nick, 7); await C2.attack(C1.nick, 120);
  await C1.type("ATTACK", (e) => e.from === H.nick && e.lines === 4);
  await H.type("ATTACK", (e) => e.from === C1.nick && e.lines === 3);
  await C2.type("ATTACK", (e) => e.from === C1.nick && e.lines === 7);
  await C1.type("ATTACK", (e) => e.from === C2.nick && e.lines === 120);
  await sleep(150);
  assert.strictEqual(H.since("ATTACK").length, 1); assert.strictEqual(C2.since("ATTACK").length, 1);
  step("attacks H<->C1, C1<->C2 (puyo 120)");

  // ---- boards / spectate ----
  await S.watch([H.nick, C1.nick]); await C1.watch([C2.nick]); await H.watch([C1.nick]);
  await sleep(250);
  await H.board([T_BOARD(1), 3, 1, 4, 0, 1200, 8, 2, "t"]);
  await C1.board([T_BOARD(2), 5, 0, 3, 2, 900, 6, 0, "t"]);
  await C2.board([P_BOARD(), 23, 2, 2, 1, 500, 12, 4, "p"]);
  const bH = await S.type("BOARD", (e) => e.id === H.nick);
  const bC1 = await S.type("BOARD", (e) => e.id === C1.nick);
  const bC2 = await C1.type("BOARD", (e) => e.id === C2.nick);
  await H.type("BOARD", (e) => e.id === C1.nick);
  assert.strictEqual(bH.b, T_BOARD(1)); assert.strictEqual(bH.sc, 1200); assert.strictEqual(bH.k, "t");
  assert.strictEqual(bC1.b, T_BOARD(2)); assert.strictEqual(bC1.pi, 5);
  assert.strictEqual(bC2.k, "p"); assert.strictEqual(bC2.b, P_BOARD()); assert.strictEqual(bC2.pi, 23); assert.strictEqual(bC2.inc, 4);
  step("board snapshots t/p + spectate");

  // ---- BG sharing ----
  await H.shareBg(JPEG); await C1.shareBg(JPEG);
  S.mark(); C2.mark();
  await S.requestBg(H.nick); await S.requestBg(C1.nick); await S.requestBg(C2.nick);
  await S.type("BG", (e) => e.id === H.nick && e.img === JPEG);
  await S.type("BG", (e) => e.id === C1.nick && e.img === JPEG);
  await sleep(300);
  assert.strictEqual(S.since("BG").length, 2, "C2 has share off -> no BG");
  assert.strictEqual(C2.since("BG").length, 0, "BG is unicast to the requester only");
  S.mark();
  await S.requestBg(H.nick); await S.requestBg(H.nick); // 2nd + 3rd within 1s: only one more allowed
  await sleep(400);
  assert.strictEqual(S.since("BG").length, 1, "BG reply rate limit 2/s");
  step("BG share opt-in/unicast/rate-limit");

  // ---- abrupt drop + reconnect (client C1) with queued attack ----
  all.forEach((p) => p.mark());
  await C1.drop(true);
  await H.type("PLAYER_OFFLINE", (e) => e.id === C1.nick);
  await C2.type("PLAYER_OFFLINE", (e) => e.id === C1.nick);
  await H.attack(C1.nick, 5);           // queued while offline
  await C1.type("RECONNECTED", () => true, 8000);
  await H.type("PLAYER_RECONNECTED", (e) => e.id === C1.nick, 8000);
  await C1.type("ATTACK", (e) => e.from === H.nick && e.lines === 5);
  step("C1 drop -> LWT OFFLINE -> reconnect -> queued attack flushed");

  // ---- abrupt drop + reconnect (host H) mid-game ----
  all.forEach((p) => p.mark());
  await H.drop(true);
  await C1.type("PLAYER_OFFLINE", (e) => e.id === H.nick);
  await H.type("RECONNECTED", () => true, 8000);
  await C1.type("PLAYER_RECONNECTED", (e) => e.id === H.nick, 8000);
  assert.ok((await H.state()).isHost && (await H.state()).inGame, "host keeps role & match after reconnect");
  step("host drop -> reconnect keeps match");

  // ---- deaths -> result ----
  all.forEach((p) => p.mark());
  await C2.dead();
  for (const p of all) await p.type("ELIMINATED", (e) => e.id === C2.nick);
  // host goes offline (reconnects in 2s, inside the grace window) right before the last death:
  // nobody may elect a new host at match end (PC rule) -> no split-brain when the host returns
  await H.drop(true, 2000);
  for (const p of [C1, C2, S]) await p.type("PLAYER_OFFLINE", (e) => e.id === H.nick);
  await C1.dead();
  const results = await Promise.all(all.map((p) => p.type("RESULT", () => true, 8000)));
  for (const r of results) {
    assert.strictEqual(r.winner, H.nick);
    assert.deepStrictEqual(r.ranking, [H.nick, C1.nick, C2.nick]);
  }
  await H.type("RECONNECTED", () => true, 8000);
  for (const p of [C1, C2, S]) await p.type("PLAYER_RECONNECTED", (e) => e.id === H.nick, 8000);
  const vEnd = await settle(all);
  assert.ok(vEnd.startsWith(`H_${label}*`), "host unchanged after offline-at-match-end: " + vEnd);
  assert.ok(all.every((p) => p.since("HOST_CHANGED").length === 0), "no election while host is in grace");
  step("DEAD -> ELIMINATED/RESULT ranking on all 4 (host offline at match end -> RESULT via SYNC, no re-election)");

  // ---- host LEAVE -> auto migration to C1 (other implementation) ----
  all.forEach((p) => p.mark());
  await H.leave();
  for (const p of [C1, C2, S]) await p.type("HOST_CHANGED", (e) => e.host === C1.nick);
  assert.ok((await C1.state()).isHost);
  const v3 = await settle([C1, C2, S]);
  assert.ok(v3.startsWith(`C1_${label}*`), v3);
  step("host LEAVE -> auto host migration across impls");

  // ---- manual transfer C1 -> C2 ----
  [C1, C2, S].forEach((p) => p.mark());
  assert.strictEqual(await C1.transfer(C2.nick), true);
  for (const p of [C1, C2, S]) await p.type("HOST_CHANGED", (e) => e.host === C2.nick && e.reason === "manual");
  assert.ok((await C2.state()).isHost && !(await C1.state()).isHost);
  step("manual HOST_TRANSFER across impls");

  // ---- 2nd match under migrated host ----
  await C2.kind("t");
  await C1.ready();
  await settle([C1, C2, S]);
  [C1, C2, S].forEach((p) => p.mark());
  const st2 = await C2.start(RULES, LIMITS);
  assert.ok(st2.ok, "2nd start failed: " + st2.err);
  const s2 = await Promise.all([C1, C2].map((p) => p.type("START")));
  assert.strictEqual(s2[0].seed >>> 0, s2[1].seed >>> 0);
  assert.strictEqual((await C1.state()).matchId, (await C2.state()).matchId);
  await C1.attack(C2.nick, 2);
  await C2.type("ATTACK", (e) => e.from === C1.nick && e.lines === 2);
  await C1.dead();
  for (const p of [C1, C2]) {
    const r = await p.type("RESULT");
    assert.strictEqual(r.winner, C2.nick);
  }
  step("2nd match under new host (seed/match_id/attack/result)");

  // ---- host crash (LWT) -> grace timeout -> election ----
  [C1, S].forEach((p) => p.mark());
  await C2.drop(false);
  await C1.type("PLAYER_OFFLINE", (e) => e.id === C2.nick);
  await C1.type("HOST_CHANGED", (e) => e.host === C1.nick && e.is_me, (GRACE_S + 4) * 1000);
  await S.type("HOST_CHANGED", (e) => e.host === C1.nick, (GRACE_S + 4) * 1000);
  step("host crash -> LWT -> grace expiry -> election");

  for (const p of [C1, S]) { try { await p.leave(); } catch (e) { /* ignore */ } }
  return { steps, ms: Date.now() - t0 };
}

(async () => {
  const ext = process.env.XP_TCP && process.env.XP_WS;
  const broker = ext ? { tcpHost: process.env.XP_TCP.split(":")[0], tcpPort: +process.env.XP_TCP.split(":")[1], wsUrl: process.env.XP_WS, close() {} }
    : await startBroker();
  console.log(`broker: ${ext ? "external" : "built-in"} tcp=${broker.tcpHost}:${broker.tcpPort} ws=${broker.wsUrl}`);
  const py = new PyHost(broker);
  const hello = await py.ready;
  if (!hello.mqtt_ok) { console.log("SKIP: paho-mqtt not installed (pip install paho-mqtt)"); py.stop(); broker.close(); process.exit(0); }
  const mobCtx = { "": mobileContext() };
  const mob = (ver) => (mobCtx[ver || ""] = mobCtx[ver || ""] || mobileContext(ver));
  let pyVer = hello.hello;
  async function pc(nick, ver) {
    // python side has one module-wide VERSION; set it before the JOIN is sent
    const want = ver || "6.1.1";
    if (want !== pyVer) { await py.rpc({ op: "set_version", value: want }); pyVer = want; }
    return new PcPeer(py, nick).init();
  }
  const mobile = async (nick, ver) => new MobilePeer(mob(ver), broker, nick);

  let fails = 0;
  const runs = [
    ["pc_host", (side, nick, ver) => (side === "A" ? pc(nick, ver) : mobile(nick, ver))],
    ["mob_host", (side, nick, ver) => (side === "A" ? mobile(nick, ver) : pc(nick, ver))]
  ];
  for (const [label, mk] of runs) {
    try {
      // python VERSION is global: negative joiners on the PC side are created right before their JOIN
      restoreVer = async () => { if (pyVer !== "6.1.1") { await py.rpc({ op: "set_version", value: "6.1.1" }); pyVer = "6.1.1"; } };
      const r = await scenario(label, mk);
      console.log(`ok   - ${label} (${r.ms} ms)`);
      r.steps.forEach((s) => console.log("       · " + s));
    } catch (e) {
      fails++;
      console.error(`FAIL - ${label}\n       ${e && e.stack ? e.stack : e}`);
    }
    await sleep(300);
  }
  py.stop(); broker.close();
  console.log(`\n${runs.length - fails}/${runs.length} cross-play scenarios passed`);
  process.exit(fails ? 1 : 0);
})();
