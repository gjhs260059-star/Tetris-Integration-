/*
 * NEON TETRIS v5.11.0 — runner_v5.11.js (Use Case: GameClock & GameRunner)
 * Extracted from core_v5.8.js: frame-rate-independent timers, DAS/ARR, lock delay, line-clear flow.
 * Zero DOM/browser dependencies. Load after core_v5.8.js.
 */
(function (global) {
  "use strict";
  var NT = global.NT;
  if (!NT) throw new Error("runner_v5.11.js requires core_v5.8.js");

  var ACT = NT.ACT, EV = NT.EV, DEFAULT_SENS = NT.DEFAULT_SENS, DAS = NT.DAS;
  var SPEED = NT.SPEED, MIN_SPEED = NT.MIN_SPEED, SPEED_STEP = NT.SPEED_STEP;
  var LOCK_DELAY = NT.LOCK_DELAY, MAX_LOCK_RESETS = NT.MAX_LOCK_RESETS;
  var CLEAR_FRAMES = NT.CLEAR_FRAMES, CLEAR_FRAME_MS = NT.CLEAR_FRAME_MS;
  var SPRINT_LINES = NT.SPRINT_LINES, SPRINT_SPEED = NT.SPRINT_SPEED, ULTRA_MS = NT.ULTRA_MS;
  var GameCore = NT.GameCore;

  // ==========================================================
  // GameClock (pause-aware). now() returns milliseconds.
  // ==========================================================
  function GameClock(now) {
    this.now = now || function () { return (global.performance ? global.performance.now() : Date.now()); };
    this.reset();
  }
  GameClock.prototype.reset = function () { this.t0 = 0; this.acc = 0; this.running = false; };
  GameClock.prototype.start = function () {
    if (!this.running) { this.t0 = this.now(); this.running = true; }
  };
  GameClock.prototype.stop = function () {
    if (this.running) { this.acc += this.now() - this.t0; this.running = false; }
  };
  GameClock.prototype.ms = function () {
    return Math.floor(this.acc + (this.running ? this.now() - this.t0 : 0));
  };

  // ==========================================================
  // GameRunner: the timer/input logic of the Tkinter Tetris class
  // (start_gravity/tick, after_move/ensure_lock/on_lock_timer,
  //  animate_clear/finish_clear, countdown, pause, DAS repeat).
  // Every timer is an absolute deadline; update(now) fires them in time
  // order, so behaviour does not depend on the frame rate.
  // ==========================================================
  var REPEATABLE = {};
  REPEATABLE[ACT.LEFT] = "lr";
  REPEATABLE[ACT.RIGHT] = "lr";
  REPEATABLE[ACT.SOFT] = "soft";

  function GameRunner(opts) {
    opts = opts || {};
    this.opts = opts;
    this.mode = opts.mode || "classic";             // classic / sprint / multi
    this.sens = Object.assign({}, DEFAULT_SENS, opts.sens || {});
    this.listeners = {};
    this._now = 0;
    var self = this;
    this.clock = new GameClock(function () { return self._now; });
    this.restart(opts.seed, opts.now || 0);
  }
  var RP = GameRunner.prototype;

  RP.on = function (name, fn) { (this.listeners[name] || (this.listeners[name] = [])).push(fn); return this; };
  RP._emit = function (name, a, b) {
    var l = this.listeners[name];
    if (l) for (var i = 0; i < l.length; i++) l[i](a, b);
  };

  RP.restart = function (seed, now) {
    var o = this.opts;
    if (now !== undefined) this._now = now;
    var sprint = this.mode === "sprint";
    var target = sprint ? (o.sprintTarget || SPRINT_LINES) : 0;
    var lm = !!o.levelMode && this.mode === "classic";
    this.core = new GameCore(seed === undefined ? null : seed, lm, target,
                             this.mode === "multi" ? o.rules : null,
                             this.mode === "multi" ? o.limits : null,
                             this.mode);
    this.level_mode = lm;
    var self = this;
    this.core.on_garbage = function (n, awaiting) {      // replay: garbage is an input too
      for (var i = 0; i < n; i++) self._emit("record", self.clock.ms(), awaiting ? EV.GARB_AWAIT : EV.GARB);
    };
    this.clock.reset();
    this.clock_locked = false;
    this.started = false;
    this.paused = false;
    this.counting = false;
    this.count_number = 0;
    this.count_text = "";
    this.game_over = false;
    this.finished = false;
    this.animating = false;
    this.clearing = [];
    this.anim_step = 0;
    this.status = "";
    this.t = { grav: null, lock: null, anim: null, count: null, rep: null };
    this.repeat_key = null;
    this.repeat_action = null;
    this.held = {};          // keyId -> action
    this._emit("change");
  };

  /** set_level_mode(): applies to the running classic game immediately (as tetris.py) */
  RP.setLevelMode = function (on) {
    this.opts.levelMode = !!on;
    if (this.mode === "classic") {
      if (this.core.level_mode !== !!on) {
        var aw = this.core.awaiting !== null;
        this._emit("record", this.clock.ms(), on ? (aw ? EV.LVL_ON_AWAIT : EV.LVL_ON) : (aw ? EV.LVL_OFF_AWAIT : EV.LVL_OFF));
      }
      this.level_mode = !!on;
      this.core.level_mode = !!on;
    }
    this._emit("change");
  };

  RP.setSens = function (s) { this.sens = Object.assign({}, DEFAULT_SENS, s || {}); };

  RP.get_speed = function () {
    if (this.mode === "sprint") return SPRINT_SPEED;
    if (!this.level_mode) return SPEED;
    return Math.max(MIN_SPEED, SPEED - (this.core.current_level() - 1) * SPEED_STEP);
  };

  RP.repeatTiming = function (action) {
    var s = this.sens;
    return REPEATABLE[action] === "soft" ? [s.soft_delay, s.soft_arr] : [s.das, s.arr];
  };

  RP.rec = function (code) {
    if (this.started) this._emit("record", this.clock.ms(), code);
  };

  // ---------- timers ----------
  RP._set = function (name, delay) { this.t[name] = this._now + delay; };
  RP._cancel = function (name) { this.t[name] = null; };
  RP.cancel_timers = function (includeAnim) {
    this._cancel("grav"); this._cancel("count"); this._cancel("lock");
    if (includeAnim !== false) this._cancel("anim");
  };

  /** advance the simulation to wall/game time `now` (ms) */
  RP.update = function (now) {
    var guard = 0;
    for (;;) {
      var best = null, bt = Infinity;
      for (var k in this.t) {
        var v = this.t[k];
        if (v !== null && v <= now && v < bt) { bt = v; best = k; }
      }
      if (best === null || ++guard > 100000) break;
      this._now = bt;
      if (this.mode === "ultra" && this.started && !this.paused && !this.game_over &&
          !this.finished && !this.counting && this.clock.ms() >= ULTRA_MS) {
        this.core.finished = true;
        this.finish_sprint();
        return;
      }
      this.t[best] = null;
      this["_fire_" + best]();
    }
    this._now = Math.max(this._now, now);
    if (this.mode === "ultra" && this.started && !this.paused && !this.game_over &&
        !this.finished && !this.counting && this.clock.ms() >= ULTRA_MS) {
      this.core.finished = true;
      this.finish_sprint();
    }
  };

  RP.nextDeadline = function () {
    var bt = Infinity;
    for (var k in this.t) if (this.t[k] !== null && this.t[k] < bt) bt = this.t[k];
    return bt;
  };

  // ---------- start / countdown / pause ----------
  RP.start_game = function (now) {
    if (now !== undefined) this.update(now);
    if (this.game_over || this.counting || this.finished) return false;
    if (this.started && !this.paused) return false;
    this.paused = false;
    this.begin_countdown();
    return true;
  };

  RP.begin_countdown = function () {
    this.cancel_timers(false);
    this.counting = true;
    this.count_number = 3;
    this.status = "게임 준비 중...";
    this._countdown();
  };

  RP._countdown = function () {
    this.count_text = this.count_number > 0 ? String(this.count_number) : "START!";
    if (this.count_number > 0) {
      this.count_number -= 1;
      this._set("count", 700);
    } else {
      this._set("count", 500);
      this._finishPending = true;
    }
    this._emit("countdown", this.count_text);
    this._emit("change");
  };

  RP._fire_count = function () {
    if (this._finishPending) {
      this._finishPending = false;
      this.finish_countdown();
    } else {
      this._countdown();
    }
  };

  RP.finish_countdown = function () {
    this.counting = false;
    this.count_text = "";
    this.started = true;
    this.paused = false;
    if (!this.clock_locked) this.clock.start();
    this.status = "";
    if (!this.animating) {
      this.ensure_lock();
      this.start_gravity();
    }
    this._emit("started");
    this._emit("change");
  };

  RP.pause = function (now) {
    if (now !== undefined) this.update(now);
    if (this.mode === "multi" || !this.started || this.game_over || this.counting || this.finished) return false;
    if (this.paused) return this.start_game();
    this.paused = true;
    this.clock.stop();
    this._cancel("grav");
    this._cancel("lock");
    this.stop_repeat();
    this.status = "일시정지";
    this._emit("paused");
    this._emit("change");
    return true;
  };

  /** leave_game_screen(): going to the menu / app hidden -> pause (countdown is aborted) */
  RP.leave_screen = function (now) {
    if (now !== undefined) this.update(now);
    if (this.counting) {
      this._cancel("count");
      this._finishPending = false;
      this.counting = false;
      this.count_text = "";
      if (this.started) { this.paused = true; this.status = "일시정지"; }
    } else if (this.started && !this.paused && !this.game_over && !this.finished) {
      this.pause();
    }
    this.releaseAll();
    this._emit("change");
  };

  // ---------- gravity / lock delay ----------
  RP.start_gravity = function () { this._set("grav", this.get_speed()); };

  RP._fire_grav = function () {
    if (!this.started || this.paused || this.game_over || this.counting || this.animating) return;
    var core = this.core;
    if (core.active) {
      if (core.gravity_step()) {
        this.rec(EV.GRAV);
        this.after_move();
        this._emit("change");
      } else {
        this.ensure_lock();
      }
    }
    this.start_gravity();
  };

  RP.grounded = function () {
    var c = this.core;
    return c.collides(c.x, c.y + 1, c.shape);
  };

  RP.after_move = function () {
    var core = this.core;
    if (this.grounded()) {
      if (this.t.lock === null) {
        this._set("lock", LOCK_DELAY);
      } else if (core.lock_resets < MAX_LOCK_RESETS) {
        core.lock_resets += 1;
        this._set("lock", LOCK_DELAY);
      }
    } else {
      this._cancel("lock");
    }
  };

  RP.ensure_lock = function () {
    if (this.core.active && this.t.lock === null && this.grounded()) this._set("lock", LOCK_DELAY);
  };

  RP._fire_lock = function () {
    var core = this.core;
    if (!core.active || this.game_over || this.animating || this.paused || this.counting) return;
    this.rec(EV.LOCK);
    this.handle_lock(core.lock());
  };

  // ---------- actions ----------
  RP.do_move = function (dx) {
    if (this.core.move(dx, 0)) {
      this.rec(dx < 0 ? EV.LEFT : EV.RIGHT);
      this.after_move();
      this._emit("move", dx);
      this._emit("change");
      return true;
    }
    return false;
  };

  RP.do_soft = function () {
    if (this.core.soft_drop()) {
      this.rec(EV.SOFT);
      this.after_move();
      this._emit("change");
      return true;
    }
    return false;
  };

  RP.do_rotate = function (direction) {
    if (this.core.rotate(direction)) {
      this.rec(direction > 0 ? EV.CW : EV.CCW);
      this._emit("sound", "rotate");
      this.after_move();
      this._emit("change");
      return true;
    }
    return false;
  };

  RP.do_hold = function () {
    if (this.core.limits.no_hold) {
      this.status = "🚫 방장이 홀드를 금지했어요";
      this._emit("change");
      return false;
    }
    if (this.core.hold()) {
      this.rec(EV.HOLD);
      this._emit("sound", "hold");
      this._cancel("lock");
      if (this.core.game_over) { this.end_game(); return true; }
      this._emit("change");
      return true;
    }
    return false;
  };

  RP.do_drop = function () {
    if (!this.core.active) return false;
    this.rec(EV.HARD);
    this.handle_lock(this.core.hard_drop());
    return true;
  };

  RP.can_act = function () {
    return this.started && !this.paused && !this.game_over && !this.counting &&
      !this.animating && !this.finished && this.core.active;
  };

  RP.apply_action = function (action) {
    switch (action) {
      case ACT.LEFT: return this.do_move(-1);
      case ACT.RIGHT: return this.do_move(1);
      case ACT.SOFT: return this.do_soft();
      case ACT.CW: return this.do_rotate(1);
      case ACT.CCW: return this.do_rotate(-1);
      case ACT.HARD: return this.do_drop();
      case ACT.HOLD: return this.do_hold();
    }
    return false;
  };

  /** single action (tap / drag step). Counts toward APM like a key press. */
  RP.action = function (action, now) {
    if (now !== undefined) this.update(now);
    if (action === ACT.PAUSE) return this.pause();
    if (!this.can_act()) return false;
    var ok = this.apply_action(action);
    if (ok) this.core.stats.actions += 1;
    return ok;
  };

  /** key/button down (on_press). keyId distinguishes physical sources. */
  RP.press = function (keyId, action, now) {
    if (now !== undefined) this.update(now);
    if (this.held[keyId] !== undefined) return false;   // auto-repeat
    this.held[keyId] = action;
    if (this.counting) return false;
    if (action === ACT.PAUSE) { this.pause(); return true; }
    if (!this.can_act()) return false;
    var ok = this.apply_action(action);
    if (ok) this.core.stats.actions += 1;
    if (REPEATABLE[action]) this.start_repeat(keyId, action, this.repeatTiming(action)[0]);
    return ok;
  };

  RP.release = function (keyId, now) {
    if (now !== undefined) this.update(now);
    if (this.held[keyId] === undefined) return;
    delete this.held[keyId];
    if (this.repeat_key === keyId) {
      this.stop_repeat();
      for (var hk in this.held) {
        var act = this.held[hk];
        if (REPEATABLE[act] && this.can_act()) {
          this.start_repeat(hk, act, this.repeatTiming(act)[1]);
          break;
        }
      }
    }
  };

  RP.releaseAll = function () {
    this.held = {};
    this.stop_repeat();
  };

  RP.start_repeat = function (keyId, action, delay) {
    this.stop_repeat();
    this.repeat_key = keyId;
    this.repeat_action = action;
    this._set("rep", delay);
  };

  RP.stop_repeat = function () {
    this._cancel("rep");
    this.repeat_key = null;
    this.repeat_action = null;
  };

  RP._fire_rep = function () {
    var key = this.repeat_key, action = this.repeat_action;
    if (key === null || this.held[key] === undefined ||
        !(this.started && !this.paused && !this.game_over && !this.counting)) {
      this.repeat_key = null; this.repeat_action = null;
      return;
    }
    if (this.can_act()) this.apply_action(action);
    this._set("rep", this.repeatTiming(action)[1]);
  };

  // ---------- lock / line clear ----------
  RP.handle_lock = function (info) {
    this._cancel("lock");
    if (info === null || info === undefined) return;
    if (info.lockout) { this.end_game(); return; }
    var rows = info.rows;
    if (rows.length) {
      var core = this.core;
      var gcNow = 0;
      if (core.cheese_target) {
        for (var ci = 0; ci < rows.length; ci++) if (core.board[rows[ci]].indexOf(8) >= 0) gcNow += 1;
      }
      if ((core.sprint_target && core.lines + rows.length >= core.sprint_target) ||
          (core.cheese_target && core.cheese_cleared + gcNow >= core.cheese_target)) {
        this.clock.stop();
        this.clock_locked = true;
      }
      this.start_clear_animation(rows);
    } else {
      this.after_lock(info.outcome);
      if (this.core.game_over) { this.end_game(); return; }
      this._emit("change");
      if (this.started && !this.paused && !this.game_over && !this.counting) this.start_gravity();
    }
  };

  RP.start_clear_animation = function (rows) {
    this.animating = true;
    this.clearing = rows.slice();
    this.anim_step = 0;
    this._cancel("grav");
    this._emit("clearstart", rows.slice());
    this._fire_anim();
  };

  RP._fire_anim = function () {
    if (!this.animating) return;
    if (this.anim_step >= CLEAR_FRAMES) { this.finish_clear(); return; }
    this.anim_step += 1;
    this._emit("change");
    this._set("anim", CLEAR_FRAME_MS);
  };

  RP.finish_clear = function () {
    var outcome = this.core.resolve();
    this.clearing = [];
    this.animating = false;
    this.after_lock(outcome);
    if (outcome.finished) { this.finish_sprint(); return; }
    if (this.core.game_over) { this.end_game(); return; }
    this._emit("change");
    if (this.started && !this.paused && !this.game_over && !this.counting) this.start_gravity();
  };

  RP.after_lock = function (o) {
    if (this.mode === "multi") {
      if (o.canceled) o.msgs.push("🛡️ " + o.canceled + "줄 상쇄!");
      if (o.garbage) { o.msgs.push("⚠️ 방해줄 " + o.garbage + "줄 올라옴"); this._emit("sound", "garbage"); }
    }
    if (o.msgs.length) this.status = o.msgs.join(" · ");
    else if (!this.game_over && this.started) this.status = "";
    this._emit("outcome", o);
    this._emit("sound", outcomeSound(o));
  };

  RP.receive_garbage = function (n) {
    this.core.receive_garbage(n);
    this._emit("change");
  };

  RP.end_game = function () {
    if (this.game_over) return;
    this.game_over = true;
    this.core.active = false;
    this.cancel_timers();
    this.stop_repeat();
    this.clock.stop();
    this.clock_locked = true;
    this.animating = false;
    this.clearing = [];
    this.status = "게임 오버!";
    this._emit("sound", "gameover");
    this._emit("gameover");
    this._emit("change");
  };

  RP.finish_sprint = function () {
    this.finished = true;
    this.cancel_timers();
    this.stop_repeat();
    this.clock.stop();
    this.clock_locked = true;
    this._emit("finished");
    this._emit("change");
  };

  RP.ms = function () { return this.clock.ms(); };

  function outcomeSound(o) {
    if (o.pc) return "pc";
    if (o.leveled) return "levelup";
    if (o.cleared === 4) return "tetris";
    if (o.tspin) return "tspin";
    if (o.cleared) return "clear";
    return "lock";
  }

  function fmtTime(ms) {
    if (ms === null || ms === undefined) return "--:--.--";
    var cs = Math.floor(Math.max(0, Math.trunc(ms)) / 10);
    var sec = (cs % 6000) / 100;
    var s = sec.toFixed(2);
    if (sec < 10) s = "0" + s;
    return Math.floor(cs / 6000) + ":" + s;
  }


  Object.assign(NT, {
    GameClock: GameClock,
    GameRunner: GameRunner,
    outcomeSound: outcomeSound,
    fmtTime: fmtTime
  });
})(typeof window !== "undefined" ? window : globalThis);
