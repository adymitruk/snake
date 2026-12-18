export class SwipeRecognizer {
  constructor({ threshold = 24, onSwipe = () => {} } = {}) {
    this._threshold = threshold;
    this._onSwipe = onSwipe;
    this._origin = null;
    this._lastDir = null;
  }

  start(x, y) {
    this._origin = { x: Number(x) || 0, y: Number(y) || 0 };
    this._lastDir = null;
  }

  move(x, y) {
    if (!this._origin) return null;
    const nx = Number(x) || 0;
    const ny = Number(y) || 0;
    const dx = nx - this._origin.x;
    const dy = ny - this._origin.y;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < this._threshold) return null;

    const dir = ax >= ay ? (dx < 0 ? "LEFT" : "RIGHT") : (dy < 0 ? "UP" : "DOWN");
    this._origin = { x: nx, y: ny };
    if (dir !== this._lastDir) {
      this._lastDir = dir;
      this._onSwipe(dir);
      return dir;
    }
    return null;
  }

  end() {
    this._origin = null;
    this._lastDir = null;
  }
}

export class TouchHoldRepeater {
  constructor({
    delayMs = 280,
    repeatMs = 55,
    onStep = () => {},
    setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
    setIntervalFn = (fn, ms) => setInterval(fn, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
    clearIntervalFn = (id) => clearInterval(id),
  } = {}) {
    this._delayMs = delayMs;
    this._repeatMs = repeatMs;
    this._onStep = onStep;
    this._setTimeout = setTimeoutFn;
    this._setInterval = setIntervalFn;
    this._clearTimeout = clearTimeoutFn;
    this._clearInterval = clearIntervalFn;
    this._delayTimer = null;
    this._repeatTimer = null;
  }

  start(delta) {
    this.stop();
    this._onStep(delta);
    this._delayTimer = this._setTimeout(() => {
      this._delayTimer = null;
      this._repeatTimer = this._setInterval(() => {
        this._onStep(delta);
      }, this._repeatMs);
    }, this._delayMs);
  }

  stop() {
    if (this._delayTimer != null) {
      this._clearTimeout(this._delayTimer);
      this._delayTimer = null;
    }
    if (this._repeatTimer != null) {
      this._clearInterval(this._repeatTimer);
      this._repeatTimer = null;
    }
  }
}

export function isTouchEnvironment() {
  if (typeof navigator !== "undefined" && Number(navigator.maxTouchPoints) > 0) {
    return true;
  }
  if (typeof window !== "undefined") {
    if ("ontouchstart" in window) return true;
    if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) {
      return true;
    }
  }
  return false;
}

export function pulseHaptic(ms = 10) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch (_) {}
}
