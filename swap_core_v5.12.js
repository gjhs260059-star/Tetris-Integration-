/**
 * swap_core_v5.12.js — Pure Domain engine for Puyo Puyo Tetris Swap Mode.
 * Zero DOM / zero network dependencies. Coordinates existing GameCore (Tetris)
 * and NT.Puyo.PuyoCore (Puyo) with periodic board swaps and Swap Combo bonuses.
 */
(function (global) {
  "use strict";
  var NT = global.NT || (global.NT = {});

  var SWAP_INTERVAL_MS = 25000;
  var SWAP_WARN_MS = 3000;
  var SWAP_COMBO_WINDOW_MS = 3500;
  var SWAP_COMBO_UNIT = 500;

  function SwapCore(opts) {
    opts = opts || {};
    var seed = (opts.seed !== undefined && opts.seed !== null)
      ? (opts.seed >>> 0)
      : ((Math.floor(Math.random() * 0xFFFFFFFF) >>> 0) || 1);

    this.seed = seed;
    this.swapIntervalMs = Math.max(3000, Math.trunc(opts.swapIntervalMs || SWAP_INTERVAL_MS));
    this.swapWarnMs = Math.min(this.swapIntervalMs - 500, Math.trunc(opts.swapWarnMs || SWAP_WARN_MS));
    this.swapComboWindowMs = Math.max(500, Math.trunc(opts.swapComboWindowMs || SWAP_COMBO_WINDOW_MS));
    this.startKind = opts.startKind === "puyo" ? "puyo" : "tetris";

    this.reset();
  }

  var SP = SwapCore.prototype;

  SP.reset = function () {
    this.active = this.startKind;
    this.tetris = new NT.GameCore({
      seed: this.seed,
      levelMode: true,
      mode: "swap",
    });
    this.puyo = new NT.Puyo.PuyoCore({
      seed: ((this.seed ^ 0x5A5A5A5A) >>> 0) || 1,
    });
    this.swapTimerMs = this.swapIntervalMs;
    this.swapCount = 0;
    this.swapCombo = 0;
    this.maxSwapCombo = 0;
    this.bonusScore = 0;
    this.elapsedMs = 0;
    this.lastClearMs = -999999;
    this.lastClearKind = null;
    this.lastSwapMs = -999999;
    this.gameOver = false;
    this.loserKind = null;
  };

  SP.totalScore = function () {
    return (this.tetris ? this.tetris.score : 0) +
      (this.puyo ? this.puyo.score : 0) +
      this.bonusScore;
  };

  SP.countdownSec = function () {
    if (this.gameOver || this.swapTimerMs <= 0 || this.swapTimerMs > this.swapWarnMs) {
      return 0;
    }
    return Math.ceil(this.swapTimerMs / 1000);
  };

  SP.checkGameOver = function () {
    if (this.gameOver) return true;
    if (this.tetris && this.tetris.game_over) {
      this.gameOver = true;
      this.loserKind = "tetris";
      return true;
    }
    if (this.puyo && this.puyo.game_over) {
      this.gameOver = true;
      this.loserKind = "puyo";
      return true;
    }
    return false;
  };

  SP.performSwap = function () {
    this.active = this.active === "tetris" ? "puyo" : "tetris";
    this.swapCount += 1;
    this.swapTimerMs = this.swapIntervalMs;
    this.lastSwapMs = this.elapsedMs;
    return this.active;
  };

  SP.tick = function (dtMs) {
    if (this.checkGameOver()) {
      return {
        swapped: false,
        active: this.active,
        swapCount: this.swapCount,
        countdown: 0,
        gameOver: true,
      };
    }
    var dt = Math.max(0, Number(dtMs) || 0);
    this.elapsedMs += dt;
    this.swapTimerMs -= dt;

    var swapped = false;
    if (this.swapTimerMs <= 0) {
      this.performSwap();
      swapped = true;
    }

    return {
      swapped: swapped,
      active: this.active,
      swapCount: this.swapCount,
      countdown: this.countdownSec(),
      gameOver: this.checkGameOver(),
    };
  };

  SP.recordClear = function (kind, amount) {
    var bonus = 0;
    if (!amount || amount <= 0) {
      return { swapCombo: this.swapCombo, bonus: 0 };
    }
    var crossedSwap = (
      this.lastClearKind !== null &&
      this.lastClearKind !== kind &&
      this.lastSwapMs >= 0 &&
      (this.elapsedMs - this.lastSwapMs) <= this.swapComboWindowMs &&
      (this.lastSwapMs - this.lastClearMs) <= this.swapComboWindowMs
    );
    if (crossedSwap) {
      this.swapCombo += 1;
      if (this.swapCombo > this.maxSwapCombo) this.maxSwapCombo = this.swapCombo;
      bonus = SWAP_COMBO_UNIT * this.swapCombo;
      this.bonusScore += bonus;
    } else if (
      this.lastClearKind === kind &&
      (this.elapsedMs - this.lastSwapMs) > this.swapComboWindowMs
    ) {
      this.swapCombo = 0;
    }
    this.lastClearKind = kind;
    this.lastClearMs = this.elapsedMs;
    return { swapCombo: this.swapCombo, bonus: bonus };
  };

  SP.receiveGarbage = function (lines) {
    var n = Math.max(0, Math.trunc(lines) || 0);
    if (n <= 0 || this.gameOver) return 0;
    if (this.active === "puyo" && this.puyo && this.puyo.addIncoming) {
      this.puyo.addIncoming(n * 6);
      return n * 6;
    }
    if (this.tetris && this.tetris.receive_garbage) {
      this.tetris.receive_garbage(n);
      return n;
    }
    return 0;
  };

  SP.calcAttack = function (kind, amount, swapCombo) {
    var a = Math.max(0, Math.trunc(amount) || 0);
    if (a <= 0) return 0;
    var base = kind === "tetris"
      ? (a >= 4 ? 4 : a === 3 ? 2 : a === 2 ? 1 : 0)
      : Math.max(1, Math.floor(a / 4));
    var comboBonus = (swapCombo && swapCombo > 0) ? 1 : 0;
    return base + comboBonus;
  };

  SP.boardSnapshot = function () {
    if (this.active === "puyo" && this.puyo && this.puyo.boardSnapshot) {
      return this.puyo.boardSnapshot();
    }
    if (this.tetris && this.tetris.board_snapshot) {
      return this.tetris.board_snapshot();
    }
    return null;
  };

  SP.stats = function () {
    return {
      score: this.totalScore(),
      tetrisScore: this.tetris ? this.tetris.score : 0,
      puyoScore: this.puyo ? this.puyo.score : 0,
      bonusScore: this.bonusScore,
      lines: this.tetris ? this.tetris.lines : 0,
      clearedPuyos: this.puyo ? this.puyo.cleared_puyos : 0,
      maxChain: this.puyo ? this.puyo.max_chain : 0,
      swapCount: this.swapCount,
      maxSwapCombo: this.maxSwapCombo,
      elapsedMs: this.elapsedMs,
      loserKind: this.loserKind,
    };
  };

  NT.SWAP_INTERVAL_MS = SWAP_INTERVAL_MS;
  NT.SWAP_WARN_MS = SWAP_WARN_MS;
  NT.SwapCore = SwapCore;
})(typeof self !== "undefined" ? self : globalThis);
