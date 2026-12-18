/*
 * NEON TETRIS v5.11.0 — mqtt_client_v5.11.js (Adapter: MQTT 3.1.1 Codec, MiniMqtt & Net Utilities)
 * Extracted from net_v5.8.js. Pure protocol/sanitization/WebSocket adapter — zero room state machine or DOM.
 */
(function (global) {
  "use strict";
  var NT = global.NT = global.NT || {};

  // ==========================================================
  // Constants (PC tetris_net.py v5.8.0 parity)
  // ==========================================================
  var MQTT_HOST = "broker.hivemq.com";
  var MQTT_WS_PORT = 8884;
  var MQTT_WS_PATH = "/mqtt";
  var MQTT_KEEPALIVE = 30;
  var MQTT_ROOT = "neontetris_online_v2";
  var VERSION = "6.1.1";
  var MAX_PLAYERS = 40;            // PC tetris_net.py MAX_PLAYERS 와 동일 (관전자 제외)
  var CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var BOARD_KEYS = ["b", "pi", "r", "x", "y", "sc", "ln", "inc", "k"];
  var BOARD_EXT_KEYS = ["h", "nx", "pc", "atk", "cmb", "b2b", "el", "evt", "to"];
  var VALID_KINDS = { t: true, p: true, s: true, f: true };
  var MAX_MEMBERS = 256;           // 스냅샷 멤버 상한 (참가자 40 + 관전자; PC 는 관전자 수 제한 없음)
  var MAX_ATTACK_LINES = 500;
  var MAX_BG_B64 = 24576;
  var B64_RE = /^[A-Za-z0-9+/=]+$/;
  var RECONNECT_GRACE = 12000;
  var MAX_CHAT_LEN = 100;
  var CHAT_COOLDOWN_MS = 350;
  var SPEC_INTERVAL_MS = 500;
  var WATCHDOG_STEP = 1000;
  var JOIN_RETRY_MS = 2000;
  var JOIN_TIMEOUT_MS = 10000;

  var MQTT_MAX_PACKET = 256 * 1024;
  var BACKOFF = [1000, 2000, 4000, 8000, 15000];
  var CONNACK_TIMEOUT = 10000;
  var CHECK_TIMEOUT = 6000;

  // ==========================================================
  // Pure-JS synchronous SHA-256 (works on file://, http://, https://, Node)
  // ==========================================================
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  var te = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  var td = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
  function utf8(s) {
    if (te) return Array.prototype.slice.call(te.encode(s));
    var out = [], str = unescape(encodeURIComponent(s));
    for (var i = 0; i < str.length; i++) out.push(str.charCodeAt(i));
    return out;
  }
  function fromUtf8(bytes) {
    if (td) return td.decode(bytes);
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return ""; }
  }

  function sha256Hex(str) {
    var msg = utf8(String(str));
    var bitLen = msg.length * 8;
    msg.push(0x80);
    while ((msg.length % 64) !== 56) msg.push(0);
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    msg.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Int32Array(64);
    for (var i = 0; i < msg.length; i += 64) {
      for (var t = 0; t < 16; t++) {
        var j = i + t * 4;
        w[t] = (msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3];
      }
      for (t = 16; t < 64; t++) {
        var s0 = ((w[t - 15] >>> 7) | (w[t - 15] << 25)) ^ ((w[t - 15] >>> 18) | (w[t - 15] << 14)) ^ (w[t - 15] >>> 3);
        var s1 = ((w[t - 2] >>> 17) | (w[t - 2] << 15)) ^ ((w[t - 2] >>> 19) | (w[t - 2] << 13)) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ ((~e) & g);
        var t1 = (h + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    var hs = [h0, h1, h2, h3, h4, h5, h6, h7], hex = "";
    for (t = 0; t < 8; t++) hex += ("00000000" + (hs[t] >>> 0).toString(16)).slice(-8);
    return hex;
  }

  /** Matches PC tetris_net.py _hash_pw(pw) byte-for-byte */
  function hashPw(pw) {
    var p = String(pw || "").trim();
    if (!p) return "";
    return sha256Hex("nt_pw:" + p).slice(0, 24);
  }

  /** Matches PC tetris_net.py _ver_ok(other): MAJOR.MINOR equality */
  function verOk(other) {
    function mm(v) {
      var parts = String(v || "").split(".");
      return parts.length >= 2 ? parts[0] + "." + parts[1] : null;
    }
    var a = mm(other), b = mm(VERSION);
    return a !== null && a === b;
  }

  // ==========================================================
  // Sanitizers & Helpers
  // ==========================================================
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function normKind(k) { return (k === "p") ? "p" : "t"; }
  function normKindsMap(raw, ids) {
    var out = {};
    if (isObj(raw)) {
      Object.keys(raw).forEach(function (k) {
        var nk = cleanNick(k);
        if (nk) out[nk] = normKind(raw[k]);
      });
    }
    if (Array.isArray(ids)) {
      for (var i = 0; i < ids.length; i++) {
        var n = cleanNick(ids[i]);
        if (n && !hasOwn(out, n)) out[n] = "t";
      }
    }
    return out;
  }
  function cleanText(v, max) {
    var s = typeof v === "string" ? v.replace(/[\r\n\t\x00-\x1f]/g, " ").trim() : "";
    return Array.from(s).slice(0, max).join("");
  }
  function cleanNick(v) { return cleanText(v, 20); }
  function cleanCid(v) { return typeof v === "string" ? v.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) : ""; }
  function cleanCode(v) { return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10); }
  function cleanLines(v) {
    var n = typeof v === "number" ? Math.trunc(v) : parseInt(v, 10);
    return isNaN(n) ? 0 : clamp(n, 0, MAX_ATTACK_LINES);
  }
  function cleanInt(v, def) {
    var n = typeof v === "number" ? Math.trunc(v) : parseInt(v, 10);
    return isNaN(n) ? (def || 0) : n;
  }
  function cleanBoard(msg) {
    if (!isObj(msg)) return null;
    var k = normKind(msg.k);
    var b = msg.b;
    if (k === "p") {
      if (typeof b !== "string" || b.length !== 78 || !/^[0-5]+$/.test(b)) return null;
    } else {
      if (typeof b !== "string" || b.length !== 200 || !/^[0-8]+$/.test(b)) return null;
    }
    var out = { b: b, k: k };
    for (var i = 1; i < BOARD_KEYS.length; i++) {
      var key = BOARD_KEYS[i];
      if (key === "k") continue;
      if (hasOwn(msg, key)) {
        var v = typeof msg[key] === "number" ? Math.trunc(msg[key]) : parseInt(msg[key], 10);
        out[key] = isNaN(v) ? 0 : v;
      } else {
        out[key] = 0;
      }
    }
    if (k === "p") {
      if (!(out.pi === -1 || (out.pi >= 11 && out.pi <= 44))) out.pi = -1;
      out.r = ((out.r % 4) + 4) % 4;
    }
    var extInt = [["h", -1, 6], ["pc", 0, 99999], ["atk", 0, 99999], ["cmb", 0, 99], ["b2b", 0, 99], ["el", 0, 36000]];
    for (var ei = 0; ei < extInt.length; ei++) {
      var ek = extInt[ei][0];
      if (hasOwn(msg, ek)) {
        var ev = typeof msg[ek] === "number" ? Math.trunc(msg[ek]) : parseInt(msg[ek], 10);
        if (!isNaN(ev)) out[ek] = clamp(ev, extInt[ei][1], extInt[ei][2]);
      }
    }
    if (hasOwn(msg, "nx")) {
      if (Array.isArray(msg.nx)) {
        out.nx = msg.nx.slice(0, 3).filter(function (v) { return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6; });
      } else if (typeof msg.nx === "string") {
        out.nx = msg.nx.replace(/[^0-6]/g, "").slice(0, 3).split("").map(function (c) { return parseInt(c, 10); });
      }
    }
    if (hasOwn(msg, "evt") && typeof msg.evt === "string") out.evt = cleanText(msg.evt, 16);
    if (hasOwn(msg, "to") && typeof msg.to === "string") out.to = cleanText(msg.to, 40);
    return out;
  }
  function randBytes(n) {
    var a = new Uint8Array(n);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (var i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
    return a;
  }
  function randHex(bytes) {
    var a = randBytes(bytes), s = "";
    for (var i = 0; i < a.length; i++) s += ("0" + a[i].toString(16)).slice(-2);
    return s;
  }
  function brokerUrl(override) {
    var u = override || "";
    if (!u && global.NT && global.NT.MQTT_URL) u = global.NT.MQTT_URL;
    return u || ("wss://" + MQTT_HOST + ":" + MQTT_WS_PORT + MQTT_WS_PATH);
  }

  // ==========================================================
  // Minimal MQTT 3.1.1 over WebSocket
  // ==========================================================
  function mqStr(s) {
    var b = utf8(s);
    return [(b.length >> 8) & 255, b.length & 255].concat(b);
  }
  function varLen(n) {
    var out = [];
    do {
      var d = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) d |= 128;
      out.push(d);
    } while (n > 0);
    return out;
  }
  function packet(first, body) {
    return new Uint8Array([first].concat(varLen(body.length), body));
  }
  var Codec = {
    connect: function (clientId, keepalive, will) {
      var flags = 0x02;
      if (will) flags |= 0x04;
      var body = mqStr("MQTT").concat([4, flags, (keepalive >> 8) & 255, keepalive & 255], mqStr(clientId));
      if (will) body = body.concat(mqStr(will.topic), mqStr(will.payload));
      return packet(0x10, body);
    },
    subscribe: function (pid, topic) {
      return packet(0x82, [(pid >> 8) & 255, pid & 255].concat(mqStr(topic), [0]));
    },
    unsubscribe: function (pid, topic) {
      return packet(0xA2, [(pid >> 8) & 255, pid & 255].concat(mqStr(topic)));
    },
    publish: function (topic, payload) {
      return packet(0x30, mqStr(topic).concat(utf8(payload)));
    },
    ack: function (first, pid) { return new Uint8Array([first, 2, (pid >> 8) & 255, pid & 255]); },
    pingreq: function () { return new Uint8Array([0xC0, 0]); },
    disconnect: function () { return new Uint8Array([0xE0, 0]); },
    Parser: function () {
      var buf = new Uint8Array(0);
      this.push = function (chunk) {
        if (!chunk || !chunk.length) return [];
        var merged = new Uint8Array(buf.length + chunk.length);
        merged.set(buf);
        merged.set(chunk, buf.length);
        buf = merged;
        var out = [], off = 0;
        while (off + 2 <= buf.length) {
          var first = buf[off], mul = 1, rem = 0, pos = off + 1, ok = false;
          for (var i = 0; i < 4 && pos < buf.length; i++) {
            var b = buf[pos++];
            rem += (b & 127) * mul;
            if ((b & 128) === 0) { ok = true; break; }
            mul *= 128;
          }
          if (!ok) {
            if (pos - (off + 1) >= 4) throw new Error("malformed remaining length");
            break;
          }
          if (rem > MQTT_MAX_PACKET) throw new Error("packet too large");
          if (pos + rem > buf.length) break;
          out.push({ type: first >> 4, flags: first & 15, body: buf.subarray(pos, pos + rem) });
          off = pos + rem;
        }
        buf = off ? buf.slice(off) : buf;
        return out;
      };
    },
    parsePublish: function (flags, body) {
      if (body.length < 2) throw new Error("short publish");
      var tlen = (body[0] << 8) | body[1], off = 2 + tlen;
      if (off > body.length) throw new Error("short topic");
      var topic = fromUtf8(body.subarray(2, off));
      var qos = (flags >> 1) & 3, pid = 0;
      if (qos) {
        if (off + 2 > body.length) throw new Error("short pid");
        pid = (body[off] << 8) | body[off + 1];
        off += 2;
      }
      return { topic: topic, payload: fromUtf8(body.subarray(off)), qos: qos, pid: pid };
    }
  };

  function defaultTransport(url) {
    var WS = global.WebSocket;
    if (!WS) throw new Error("WebSocket unavailable");
    var ws = new WS(url, ["mqtt"]);
    ws.binaryType = "arraybuffer";
    return ws;
  }

  function MiniMqtt(opts) {
    this.o = opts || {};
    this.transport = this.o.transport || defaultTransport;
    this.state = "idle";
    this.ws = null;
    this.parser = null;
    this.pid = 0;
    this.attempt = 0;
    this.lastSend = 0;
    this.lastRecv = 0;
    this.pingAt = 0;
    this.timers = {};
    this.everUp = false;
  }
  var MP = MiniMqtt.prototype;
  MP._call = function (name) {
    var fn = this.o[name];
    if (typeof fn === "function") {
      try { fn.apply(null, Array.prototype.slice.call(arguments, 1)); }
      catch (e) { /* listener errors must not kill the link */ }
    }
  };
  MP._clear = function (name) {
    if (name) {
      if (name === "ka") clearInterval(this.timers[name]);
      else clearTimeout(this.timers[name]);
      delete this.timers[name];
      return;
    }
    var self = this;
    Object.keys(this.timers).forEach(function (k) {
      if (k === "ka") clearInterval(self.timers[k]);
      else clearTimeout(self.timers[k]);
      delete self.timers[k];
    });
  };
  MP.isUp = function () { return this.state === "up"; };
  MP.start = function () {
    if (this.state === "closed") return;
    this._clear();
    var self = this, ws;
    this.state = "connecting";
    try { ws = this.transport(this.o.url); }
    catch (e) { this._drop("open_error", e); return; }
    this.ws = ws;
    this.parser = new Codec.Parser();
    this.pingAt = 0;
    this.timers.conn = setTimeout(function () { if (self.ws === ws) self._drop("timeout"); }, CONNACK_TIMEOUT);
    ws.onopen = function () {
      if (self.ws !== ws) return;
      self._send(Codec.connect(self.o.clientId, self.o.keepalive || MQTT_KEEPALIVE, self.o.will || null));
    };
    ws.onmessage = function (ev) {
      if (self.ws !== ws) return;
      var d = ev.data;
      if (d instanceof ArrayBuffer) self._feed(new Uint8Array(d));
      else if (typeof Uint8Array !== "undefined" && d instanceof Uint8Array) self._feed(d);
      else if (d && typeof d.arrayBuffer === "function") {
        d.arrayBuffer().then(function (ab) { if (self.ws === ws) self._feed(new Uint8Array(ab)); });
      }
    };
    ws.onerror = function () { if (self.ws === ws) self._drop("error"); };
    ws.onclose = function () { if (self.ws === ws) self._drop("close"); };
  };
  MP._send = function (bytes) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try { this.ws.send(bytes); this.lastSend = Date.now(); return true; }
    catch (e) { return false; }
  };
  MP._feed = function (chunk) {
    this.lastRecv = Date.now();
    var pkts;
    try { pkts = this.parser.push(chunk); } catch (e) { this._drop("protocol"); return; }
    for (var i = 0; i < pkts.length && this.state !== "closed"; i++) this._handle(pkts[i]);
  };
  MP._handle = function (p) {
    var self = this;
    if (p.type === 2) {
      if (this.state !== "connecting" || p.body.length < 2 || p.body[1] !== 0) {
        this._drop("connack"); return;
      }
      this._clear("conn");
      this.state = "up";
      this.attempt = 0;
      this.lastSend = this.lastRecv = Date.now();
      var ka = (this.o.keepalive || MQTT_KEEPALIVE) * 1000;
      this.timers.ka = setInterval(function () { self._keepalive(ka); }, Math.max(1000, Math.floor(ka / 3)));
      var re = this.everUp;
      this.everUp = true;
      this._call("onConnect", re);
    } else if (p.type === 3) {
      var m;
      try { m = Codec.parsePublish(p.flags, p.body); } catch (e) { return; }
      if (m.qos === 1) this._send(Codec.ack(0x40, m.pid));
      else if (m.qos === 2) this._send(Codec.ack(0x50, m.pid));
      this._call("onMessage", m.topic, m.payload);
    } else if (p.type === 6 && p.body.length >= 2) {
      this._send(Codec.ack(0x70, (p.body[0] << 8) | p.body[1]));
    } else if (p.type === 13) {
      this.pingAt = 0;
      this._clear("check");
    }
  };
  MP._keepalive = function (ka) {
    if (this.state !== "up") return;
    var now = Date.now();
    if (this.pingAt && now - this.pingAt > ka) { this._drop("ping_timeout"); return; }
    if (!this.pingAt && now - Math.max(this.lastSend, this.lastRecv) >= ka * 0.8) {
      if (this._send(Codec.pingreq())) this.pingAt = now;
    }
  };
  MP.publish = function (topic, payload) {
    if (this.state !== "up") return false;
    return this._send(Codec.publish(topic, payload));
  };
  MP.subscribe = function (topic) {
    if (this.state !== "up") return false;
    this.pid = (this.pid % 65535) + 1;
    return this._send(Codec.subscribe(this.pid, topic));
  };
  MP.unsubscribe = function (topic) {
    if (this.state !== "up") return false;
    this.pid = (this.pid % 65535) + 1;
    return this._send(Codec.unsubscribe(this.pid, topic));
  };
  MP.kick = function () {
    if (this.state === "closed") return;
    if (this.state === "wait") { this._clear("retry"); this.attempt = 0; this.start(); return; }
    if (this.state !== "up") return;
    if (!this._send(Codec.pingreq())) { this._drop("send"); return; }
    var self = this;
    this.pingAt = Date.now();
    this._clear("check");
    this.timers.check = setTimeout(function () {
      if (self.state === "up" && self.pingAt) self._drop("stale");
    }, CHECK_TIMEOUT);
  };
  MP._drop = function (reason) {
    if (this.state === "closed" || this.state === "wait") return;
    var wasUp = this.state === "up";
    this._clear();
    var ws = this.ws;
    this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch (e) { /* ignore */ } }
    if (this.o.reconnect === false) {
      this.state = "closed";
      this._call("onDrop", reason, wasUp, false);
      return;
    }
    this.state = "wait";
    var delay = BACKOFF[Math.min(this.attempt++, BACKOFF.length - 1)];
    this._call("onDrop", reason, wasUp, true);
    var self = this;
    this.timers.retry = setTimeout(function () { if (self.state === "wait") self.start(); }, delay);
  };
  MP.end = function (immediate) {
    if (this.state === "closed") return;
    this.state = "closed";
    this._clear();
    var ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      if (!immediate && ws.readyState === 1) {
        try { ws.send(Codec.disconnect()); } catch (e) { /* ignore */ }
      }
      try { ws.close(); } catch (e) { /* ignore */ }
    }
  };

  function validateBgB64(img) {
    if (typeof img !== "string" || img.length < 4 || img.length > MAX_BG_B64) return "";
    if (!B64_RE.test(img)) return "";
    var dec = null;
    try {
      if (typeof global.atob === "function") {
        dec = global.atob(img);
        if (dec.length < 4 || dec.charCodeAt(0) !== 0xFF || dec.charCodeAt(1) !== 0xD8) return "";
      } else if (typeof Buffer === "function") {
        var buf = Buffer.from(img, "base64");
        if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return "";
      } else {
        return "";
      }
    } catch (e) {
      return "";
    }
    return img;
  }


  NT.NET_CONST = {
    MQTT_HOST: MQTT_HOST, MQTT_WS_PORT: MQTT_WS_PORT, MQTT_WS_PATH: MQTT_WS_PATH,
    MQTT_KEEPALIVE: MQTT_KEEPALIVE, MQTT_ROOT: MQTT_ROOT, VERSION: VERSION,
    MAX_PLAYERS: MAX_PLAYERS, CODE_CHARS: CODE_CHARS,
    BOARD_KEYS: BOARD_KEYS.slice(), BOARD_EXT_KEYS: BOARD_EXT_KEYS.slice(),
    VALID_KINDS: VALID_KINDS, MAX_MEMBERS: MAX_MEMBERS,
    MAX_ATTACK_LINES: MAX_ATTACK_LINES, RECONNECT_GRACE: RECONNECT_GRACE,
    MAX_CHAT_LEN: MAX_CHAT_LEN, CHAT_COOLDOWN_MS: CHAT_COOLDOWN_MS,
    SPEC_INTERVAL_MS: SPEC_INTERVAL_MS, WATCHDOG_STEP: WATCHDOG_STEP,
    JOIN_RETRY_MS: JOIN_RETRY_MS, JOIN_TIMEOUT_MS: JOIN_TIMEOUT_MS,
    url: brokerUrl
  };
  NT.NetConfig = NT.NET_CONST;
  NT.NET_VERSION = VERSION;
  NT.NET_UTIL = {
    VALID_KINDS: VALID_KINDS,
    sha256Hex: sha256Hex, hashPw: hashPw, verOk: verOk,
    isObj: isObj, hasOwn: hasOwn, clamp: clamp,
    normKind: normKind, normKindsMap: normKindsMap,
    cleanText: cleanText, cleanNick: cleanNick, cleanCid: cleanCid,
    cleanCode: cleanCode, cleanLines: cleanLines, cleanInt: cleanInt,
    cleanBoard: cleanBoard, randBytes: randBytes, randHex: randHex,
    brokerUrl: brokerUrl, validateBgB64: validateBgB64,
    Codec: Codec, MiniMqtt: MiniMqtt
  };
  NT.NetUtil = { cleanNick: cleanNick, cleanCode: cleanCode, cleanText: cleanText, hashPw: hashPw, verOk: verOk };
})(typeof window !== "undefined" ? window : globalThis);
