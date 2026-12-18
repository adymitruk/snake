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

export class TouchJoystick {
  constructor({
    maxRadius = 42,
    deadzone = 14,
    hysteresis = 1.15,
    onDirection = () => {},
    onUpdate = () => {},
  } = {}) {
    this._maxRadius = Math.max(8, Number(maxRadius) || 42);
    this._deadzone = Math.max(2, Number(deadzone) || 14);
    this._hysteresis = Math.max(1, Number(hysteresis) || 1.15);
    this._onDirection = onDirection;
    this._onUpdate = onUpdate;
    this._active = false;
    this._center = null;
    this._activeDir = null;
  }

  setMaxRadius(maxRadius) {
    if (Number.isFinite(maxRadius) && maxRadius >= 8) {
      this._maxRadius = maxRadius;
    }
  }

  start(centerX, centerY, clientX, clientY) {
    this._active = true;
    this._center = { x: Number(centerX) || 0, y: Number(centerY) || 0 };
    this._activeDir = null;
    return this.move(clientX, clientY);
  }

  move(clientX, clientY) {
    if (!this._active || !this._center) return null;
    const rawDx = (Number(clientX) || 0) - this._center.x;
    const rawDy = (Number(clientY) || 0) - this._center.y;
    const dist = Math.hypot(rawDx, rawDy);

    const scale = dist > this._maxRadius && dist > 0 ? this._maxRadius / dist : 1;
    const x = rawDx * scale;
    const y = rawDy * scale;

    const releaseRadius = this._deadzone * 0.65;
    let nextDir = this._activeDir;

    if (dist < releaseRadius) {
      nextDir = null;
    } else if (dist >= this._deadzone) {
      const ax = Math.abs(rawDx);
      const ay = Math.abs(rawDy);
      if (this._activeDir === "LEFT" || this._activeDir === "RIGHT") {
        if (ay > ax * this._hysteresis) {
          nextDir = rawDy < 0 ? "UP" : "DOWN";
        } else {
          nextDir = rawDx < 0 ? "LEFT" : "RIGHT";
        }
      } else if (this._activeDir === "UP" || this._activeDir === "DOWN") {
        if (ax > ay * this._hysteresis) {
          nextDir = rawDx < 0 ? "LEFT" : "RIGHT";
        } else {
          nextDir = rawDy < 0 ? "UP" : "DOWN";
        }
      } else {
        nextDir = ax >= ay ? (rawDx < 0 ? "LEFT" : "RIGHT") : (rawDy < 0 ? "UP" : "DOWN");
      }
    }

    const prevDir = this._activeDir;
    this._activeDir = nextDir;
    this._onUpdate({ active: true, x, y, direction: nextDir });
    if (nextDir != null && nextDir !== prevDir) {
      this._onDirection(nextDir);
      return nextDir;
    }
    return null;
  }

  end() {
    if (!this._active && this._center === null && this._activeDir === null) return;
    this._active = false;
    this._center = null;
    this._activeDir = null;
    this._onUpdate({ active: false, x: 0, y: 0, direction: null });
  }
}
