const AXIS_DEADZONE = 0.45;
const TRIGGER_DEADZONE = 0.35;
const BUMPER_HOLD_DELAY_MS = 280;
const BUMPER_REPEAT_MS = 55;
const EDGE_BUTTONS = [0, 1, 2, 3, 8, 9, 10, 11];

export function shortenGamepadId(id) {
  const clean = String(id || "")
    .replace(/\s*\([^)]*Vendor:[^)]*\)/gi, "")
    .replace(/\s*\(STANDARD GAMEPAD[^)]*\)/gi, "")
    .trim();
  if (!clean) return "Gamepad";
  return clean.length > 26 ? `${clean.slice(0, 24).trimEnd()}…` : clean;
}

export function pulseRumble(
  pad,
  { duration = 60, weakMagnitude = 0.25, strongMagnitude = 0.15 } = {}
) {
  try {
    const actuator = pad && pad.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== "function") return;
    const res = actuator.playEffect("dual-rumble", {
      startDelay: 0,
      duration,
      weakMagnitude,
      strongMagnitude,
    });
    if (res && typeof res.catch === "function") {
      res.catch(() => {});
    }
  } catch (_) {}
}

function isButtonPressed(btn) {
  return Boolean(btn && (btn.pressed || Number(btn.value) > 0.5));
}

function readDirection(pad) {
  const buttons = pad.buttons || [];
  if (isButtonPressed(buttons[12])) return "UP";
  if (isButtonPressed(buttons[13])) return "DOWN";
  if (isButtonPressed(buttons[14])) return "LEFT";
  if (isButtonPressed(buttons[15])) return "RIGHT";

  const axes = pad.axes || [];
  const x = Number(axes[0] || 0);
  const y = Number(axes[1] || 0);
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax < AXIS_DEADZONE && ay < AXIS_DEADZONE) return null;
  if (ax >= ay) {
    return x < 0 ? "LEFT" : "RIGHT";
  }
  return y < 0 ? "UP" : "DOWN";
}

export class GamepadController {
  constructor(opts = {}) {
    this._getGamepads =
      opts.getGamepads ||
      (() =>
        typeof navigator !== "undefined" && typeof navigator.getGamepads === "function"
          ? navigator.getGamepads()
          : []);
    this._now = opts.now || (() => Date.now());
    this._onConnectionChange = opts.onConnectionChange || (() => {});
    this._onSteer = opts.onSteer || (() => {});
    this._onSteerRepeat = opts.onSteerRepeat || (() => {});
    this._onScrubStep = opts.onScrubStep || (() => {});
    this._onPrimary = opts.onPrimary || (() => {});
    this._onSecondary = opts.onSecondary || (() => {});
    this._onScrubOrCycleHead = opts.onScrubOrCycleHead || (() => {});
    this._onSetup = opts.onSetup || (() => {});
    this._onToggleLog = opts.onToggleLog || (() => {});
    this._onCycleHead = opts.onCycleHead || (() => {});

    this._connectedId = null;
    this._activePad = null;
    this._prevDir = null;
    this._steerHoldState = null;
    this._prevButtons = new Map();
    this._bumperState = null;
    this._analogScrubState = null;

    this._running = false;
    this._rafId = null;
    this._discoveryTimer = null;
    this._boundConnect = null;
    this._boundDisconnect = null;
  }

  _resetInputState() {
    this._prevDir = null;
    this._steerHoldState = null;
    this._prevButtons.clear();
    this._bumperState = null;
    this._analogScrubState = null;
  }

  _findConnectedPad() {
    let pads;
    try {
      pads = this._getGamepads();
    } catch (_) {
      return null;
    }
    if (!pads) return null;
    for (let i = 0; i < pads.length; i += 1) {
      const p = pads[i];
      if (p && p.connected) return p;
    }
    return null;
  }

  _pollEdgeButtons(pad) {
    const buttons = pad.buttons || [];
    for (const idx of EDGE_BUTTONS) {
      const pressed = isButtonPressed(buttons[idx]);
      const wasPressed = Boolean(this._prevButtons.get(idx));
      this._prevButtons.set(idx, pressed);
      if (!pressed || wasPressed) continue;

      if (idx === 0 || idx === 9) {
        this._onPrimary(idx);
      } else if (idx === 1) {
        this._onSecondary();
      } else if (idx === 2) {
        this._onScrubOrCycleHead();
      } else if (idx === 3) {
        this._onSetup();
      } else if (idx === 8) {
        this._onToggleLog();
      } else if (idx === 10) {
        this._onCycleHead(-1);
      } else if (idx === 11) {
        this._onCycleHead(1);
      }
    }
  }

  _pollScrub(pad, nowMs) {
    const buttons = pad.buttons || [];
    const lb = isButtonPressed(buttons[4]);
    const rb = isButtonPressed(buttons[5]);

    if (lb !== rb) {
      const dir = lb ? -1 : 1;
      if (!this._bumperState || this._bumperState.dir !== dir) {
        this._bumperState = { dir, pressedAt: nowMs, lastRepeatAt: nowMs };
        this._onScrubStep(dir);
      } else if (
        nowMs - this._bumperState.pressedAt >= BUMPER_HOLD_DELAY_MS &&
        nowMs - this._bumperState.lastRepeatAt >= BUMPER_REPEAT_MS
      ) {
        this._bumperState.lastRepeatAt = nowMs;
        this._onScrubStep(dir);
      }
    } else {
      this._bumperState = null;
    }

    const lt = Number((buttons[6] && buttons[6].value) || 0);
    const rt = Number((buttons[7] && buttons[7].value) || 0);
    const rx = Number((pad.axes && pad.axes[2]) || 0);

    let dir = 0;
    let cadence = 90;
    if (lt > TRIGGER_DEADZONE && rt <= TRIGGER_DEADZONE) {
      dir = -1;
      cadence = lt > 0.75 ? 35 : 90;
    } else if (rt > TRIGGER_DEADZONE && lt <= TRIGGER_DEADZONE) {
      dir = 1;
      cadence = rt > 0.75 ? 35 : 90;
    } else if (Math.abs(rx) > AXIS_DEADZONE) {
      dir = rx < 0 ? -1 : 1;
      cadence = Math.abs(rx) > 0.8 ? 35 : 110;
    }

    if (dir !== 0) {
      if (!this._analogScrubState || this._analogScrubState.dir !== dir) {
        this._analogScrubState = { dir, lastAt: nowMs };
        this._onScrubStep(dir);
      } else if (nowMs - this._analogScrubState.lastAt >= cadence) {
        this._analogScrubState.lastAt = nowMs;
        this._onScrubStep(dir);
      }
    } else {
      this._analogScrubState = null;
    }
  }

  poll(nowMs = this._now()) {
    const pad = this._findConnectedPad();
    if (!pad) {
      this._activePad = null;
      if (this._connectedId !== null) {
        this._connectedId = null;
        this._resetInputState();
        this._onConnectionChange({ connected: false, id: "", shortName: "" });
      }
      return false;
    }

    this._activePad = pad;
    const padId = String(pad.id || `Gamepad-${pad.index || 0}`);
    if (this._connectedId !== padId) {
      this._connectedId = padId;
      this._resetInputState();
      this._onConnectionChange({
        connected: true,
        id: padId,
        shortName: shortenGamepadId(padId),
      });
    }

    const dir = readDirection(pad);
    if (dir !== this._prevDir) {
      this._prevDir = dir;
      this._steerHoldState = dir
        ? { dir, pressedAt: nowMs, lastRepeatAt: nowMs }
        : null;
      if (dir != null) {
        this._onSteer(dir);
      }
    } else if (
      dir != null &&
      this._steerHoldState &&
      nowMs - this._steerHoldState.pressedAt >= BUMPER_HOLD_DELAY_MS &&
      nowMs - this._steerHoldState.lastRepeatAt >= BUMPER_REPEAT_MS
    ) {
      this._steerHoldState.lastRepeatAt = nowMs;
      this._onSteerRepeat(dir);
    }

    this._pollEdgeButtons(pad);
    this._pollScrub(pad, nowMs);
    return true;
  }

  pulse(opts) {
    pulseRumble(this._activePad, opts);
  }

  _stopDiscovery() {
    if (this._discoveryTimer != null) {
      clearInterval(this._discoveryTimer);
      this._discoveryTimer = null;
    }
  }

  _stopRaf() {
    if (this._rafId != null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this._rafId);
      } else {
        clearTimeout(this._rafId);
      }
      this._rafId = null;
    }
  }

  _ensureActiveLoop() {
    if (!this._running || this._rafId != null) return;
    this._stopDiscovery();
    const schedule =
      typeof requestAnimationFrame === "function"
        ? (fn) => requestAnimationFrame(fn)
        : (fn) => setTimeout(fn, 16);

    const tick = () => {
      if (!this._running) return;
      this._rafId = null;
      const connected = this.poll();
      if (connected) {
        this._rafId = schedule(tick);
      } else {
        this._startDiscovery();
      }
    };
    this._rafId = schedule(tick);
  }

  _startDiscovery() {
    if (!this._running || this._discoveryTimer != null || this._rafId != null) return;
    this._discoveryTimer = setInterval(() => {
      if (!this._running) return;
      if (this.poll()) {
        this._ensureActiveLoop();
      }
    }, 1000);
  }

  start() {
    if (this._running) return;
    this._running = true;
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this._boundConnect = () => {
        if (this.poll()) {
          this._ensureActiveLoop();
        }
      };
      this._boundDisconnect = () => {
        if (!this.poll()) {
          this._stopRaf();
          this._startDiscovery();
        }
      };
      window.addEventListener("gamepadconnected", this._boundConnect);
      window.addEventListener("gamepaddisconnected", this._boundDisconnect);
    }
    if (this.poll()) {
      this._ensureActiveLoop();
    } else {
      this._startDiscovery();
    }
  }

  stop() {
    this._running = false;
    this._stopRaf();
    this._stopDiscovery();
    if (
      typeof window !== "undefined" &&
      typeof window.removeEventListener === "function" &&
      this._boundConnect &&
      this._boundDisconnect
    ) {
      window.removeEventListener("gamepadconnected", this._boundConnect);
      window.removeEventListener("gamepaddisconnected", this._boundDisconnect);
    }
    this._boundConnect = null;
    this._boundDisconnect = null;
  }
}
