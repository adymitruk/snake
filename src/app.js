import { DomainError, EventStore } from "./event-store.js";
import {
  OPPOSITE_DIRECTION,
  projectGameBoard,
  projectHistoryHeads,
  projectTimelineEvents,
  runFoodSpawner,
  startGame,
} from "./slices/wfl1-start-game.js";
import { changeDirection } from "./slices/wfl2-steer-snake.js";
import { syncFoodOnTick } from "./slices/wfl3-move-and-eat.js";
import { branchGame, pauseGame, resumeGame } from "./slices/wfl4-pause-resume.js";
import { projectLeaderboard } from "./slices/wfl5-end-and-score.js";
import { GamepadController } from "./gamepad.js";
import { DEFAULT_SPECIES_ID, getSpeciesInfo } from "./species.js";
import { drawEnhancedBoard, drawSpeciesPreview } from "./enhanced-renderer.js";
import {
  SwipeRecognizer,
  TouchHoldRepeater,
  TouchJoystick,
  isTouchEnvironment,
  pulseHaptic,
} from "./touch.js";

const gameStore = new EventStore({
  serviceName: "Game",
  storageKey: "snake-emd-game-v4",
  storage: typeof localStorage !== "undefined" ? localStorage : null,
});

const MAX_UI_LOG = 250;
const uiLog = gameStore
  .getEvents()
  .slice(-MAX_UI_LOG)
  .reverse()
  .map((evt) => ({ kind: "evt", ...evt }));
let activeGameId = null;
let lastSetup = {
  playerName: "Ada",
  gridSize: "20x20",
  speed: "Normal",
  advanced: false,
  enhancedGraphics: false,
  species: DEFAULT_SPECIES_ID,
};
let clockRaf = null;
let clockMeta = null;
let errClearTimer = null;
let lastRenderSig = "";
let scrubTick = null;
let scrubMaxTick = 0;
let lastHeadsVersion = -1;
let lastHeadsActiveId = null;
let lastHeadsStatus = "";
let activeHeadMetaEl = null;
let activeHeadOriginText = "";
let gridCacheCanvas = null;
let gridCacheKey = "";
let lastKnownEatenCount = 0;
let gpConnected = false;
let gpStartIdx = 4;
let gpOverIdx = 1;
let gpPauseIdx = 0;
let gpScrubRow = 0;
let gpScrubActionIdx = 0;
let gpScrubHeadIdx = 0;
let prevBoardStatus = "";
let activeGpFocusEl = null;

const el = {
  scrStart: document.getElementById("scr-start"),
  scrPlay: document.getElementById("scr-play"),
  startForm: document.getElementById("start-form"),
  inputPlayer: document.getElementById("input-player"),
  inputGrid: document.getElementById("input-grid"),
  inputSpeed: document.getElementById("input-speed"),
  inputAdvanced: document.getElementById("input-advanced"),
  inputEnhanced: document.getElementById("input-enhanced"),
  inputSpecies: document.getElementById("input-species"),
  fieldGrid: document.getElementById("input-grid")?.closest(".field") || null,
  fieldSpeed: document.getElementById("input-speed")?.closest(".field") || null,
  fieldAdvanced: document.getElementById("field-advanced"),
  fieldEnhanced: document.getElementById("field-enhanced"),
  fieldSpecies: document.getElementById("field-species"),
  speciesPreviewCanvas: document.getElementById("species-preview-canvas"),
  btnStart: document.getElementById("btn-start"),
  startError: document.getElementById("start-error"),
  hudPlayer: document.getElementById("hud-player"),
  hudTick: document.getElementById("hud-tick"),
  hudScore: document.getElementById("hud-score"),
  hudLength: document.getElementById("hud-length"),
  hudDirection: document.getElementById("hud-direction"),
  hudGrid: document.getElementById("hud-grid"),
  hudStatus: document.getElementById("hud-status"),
  modeStrip: document.getElementById("mode-strip"),
  modeSpeciesPill: document.getElementById("mode-species-pill"),
  modeAdvancedPill: document.getElementById("mode-advanced-pill"),
  modeBonusPill: document.getElementById("mode-bonus-pill"),
  canvasWrap: document.querySelector(".canvas-wrap"),
  canvas: document.getElementById("board-canvas"),
  pauseOverlay: document.getElementById("pause-overlay"),
  scrGameOver: document.getElementById("scr-gameover"),
  overPlayer: document.getElementById("over-player"),
  overScore: document.getElementById("over-score"),
  overReason: document.getElementById("over-reason"),
  overStatus: document.getElementById("over-status"),
  btnPause: document.getElementById("btn-pause"),
  btnOverlayResume: document.getElementById("btn-overlay-resume"),
  btnOverlayScrub: document.getElementById("btn-overlay-scrub"),
  btnOverRewind: document.getElementById("btn-over-rewind"),
  btnPlayAgain: document.getElementById("btn-play-again"),
  btnChangeSetup: document.getElementById("btn-change-setup"),
  btnNewGame: document.getElementById("btn-new-game"),
  scrubberBar: document.getElementById("history-scrubber-bar"),
  scrubControls: document.querySelector(".scrub-controls"),
  scrubBadge: document.getElementById("scrub-badge"),
  scrubReadout: document.getElementById("scrub-readout"),
  scrubber: document.getElementById("history-scrubber"),
  btnScrubStart: document.getElementById("btn-scrub-start"),
  btnScrubPrev: document.getElementById("btn-scrub-prev"),
  btnScrubNext: document.getElementById("btn-scrub-next"),
  btnScrubEnd: document.getElementById("btn-scrub-end"),
  btnScrubResume: document.getElementById("btn-scrub-resume"),
  btnScrubLive: document.getElementById("btn-scrub-live"),
  scrubHint: document.getElementById("scrub-hint"),
  scrubHeadsWrap: document.getElementById("scrub-heads-wrap"),
  scrubHeadsCount: document.getElementById("scrub-heads-count"),
  scrubHeads: document.getElementById("scrub-heads"),
  controlErr: document.getElementById("control-err"),
  leaderboardBody: document.getElementById("leaderboard-body"),
  eventLog: document.getElementById("event-log"),
  eventCount: document.getElementById("event-count"),
  toggleInspector: document.getElementById("toggle-inspector"),
  inspectorCard: document.getElementById("inspector-card"),
  gamepadBadge: document.getElementById("gamepad-badge"),
  touchControls: document.getElementById("touch-controls"),
  touchJoystick: document.getElementById("touch-joystick"),
  touchJoystickKnob: document.getElementById("touch-joystick-knob"),
  touchBtnPause: document.getElementById("touch-btn-pause"),
  touchBtnScrubBack: document.getElementById("touch-btn-scrub-back"),
  touchBtnScrubFwd: document.getElementById("touch-btn-scrub-fwd"),
};

function recordUiItem(item) {
  uiLog.unshift(item);
  if (uiLog.length > MAX_UI_LOG) uiLog.length = MAX_UI_LOG;
  renderEventLog();
}

gameStore.subscribe((evt) => {
  recordUiItem({ kind: "evt", ...evt });
});

function showControlError(message) {
  el.controlErr.textContent = message;
  el.controlErr.hidden = false;
  clearTimeout(errClearTimer);
  errClearTimer = setTimeout(() => {
    el.controlErr.hidden = true;
  }, 2400);
}

function stopClock() {
  if (clockRaf != null) {
    if (typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(clockRaf);
    } else {
      clearTimeout(clockRaf);
    }
    clockRaf = null;
  }
  clockMeta = null;
}

function syncClock() {
  stopClock();
  const nowMs = Date.now();
  const board = activeGameId ? projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs }) : null;
  if (!board || board.status !== "Running") return;

  clockMeta = {
    gameId: activeGameId,
    activeBaseTick: board.activeBaseTick,
    activeSinceMs: board.activeSinceMs,
    tickMs: board.tickMs,
    lastTick: board.tick,
    lastVersion: gameStore.version,
  };

  const scheduleNext =
    typeof requestAnimationFrame === "function"
      ? (fn) => requestAnimationFrame(fn)
      : (fn) => setTimeout(fn, 16);

  const stepFrame = () => {
    if (!clockMeta || clockMeta.gameId !== activeGameId) {
      stopClock();
      return;
    }
    const tNow = Date.now();
    const expectedTick =
      clockMeta.activeBaseTick +
      Math.max(0, Math.floor((tNow - clockMeta.activeSinceMs) / clockMeta.tickMs));
    if (expectedTick === clockMeta.lastTick && gameStore.version === clockMeta.lastVersion) {
      clockRaf = scheduleNext(stepFrame);
      return;
    }

    let updated = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: tNow });
    if (!updated) {
      stopClock();
      return;
    }
    if (updated.status === "Running" && updated.foodSpawnCount <= updated.eatenCount) {
      syncFoodOnTick(gameStore, { gameId: activeGameId, nowMs: tNow });
      updated = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: tNow });
    }

    clockMeta.activeBaseTick = updated.activeBaseTick;
    clockMeta.activeSinceMs = updated.activeSinceMs;
    clockMeta.tickMs = updated.tickMs;
    clockMeta.lastTick = updated.tick;
    clockMeta.lastVersion = gameStore.version;

    const sig = `${updated.tick}:${updated.status}:${updated.direction}:${updated.food}:${updated.score}:${updated.poos.length}:${updated.bulges.length}`;
    if (sig !== lastRenderSig) {
      lastRenderSig = sig;
      if (updated.status === "Running" && updated.eatenCount > lastKnownEatenCount) {
        gamepad.pulse({ duration: 45, weakMagnitude: 0.35, strongMagnitude: 0.1 });
      }
      lastKnownEatenCount = updated.eatenCount;
      renderBoard(tNow, updated);
    }
    if (updated.status !== "Running") {
      stopClock();
      if (updated.status === "Game Over") {
        gamepad.pulse({ duration: 220, weakMagnitude: 0.4, strongMagnitude: 0.85 });
        renderLeaderboard(tNow);
      }
      return;
    }
    clockRaf = scheduleNext(stepFrame);
  };

  clockRaf = scheduleNext(stepFrame);
}

function enterScrubMode(targetTick, nowMs = Date.now()) {
  if (!activeGameId) return;
  const wasScrubbing = scrubTick != null;
  let liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
  if (!liveBoard) return;
  if (liveBoard.status === "Running") {
    syncFoodOnTick(gameStore, { gameId: activeGameId, nowMs });
    pauseGame(gameStore, { gameId: activeGameId, nowMs });
    stopClock();
    liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
  } else {
    stopClock();
  }
  if (!wasScrubbing) {
    gpScrubRow = 0;
  }
  scrubMaxTick = liveBoard ? liveBoard.tick : 0;
  scrubTick = Math.max(0, Math.min(Number(targetTick) || 0, scrubMaxTick));
  lastRenderSig = "";
  renderBoard(nowMs);
  syncEventLogScrubFocus(nowMs);
}

function exitScrubMode(nowMs = Date.now()) {
  if (!activeGameId) return;
  scrubTick = null;
  lastRenderSig = "";
  renderBoard(nowMs);
  syncEventLogScrubFocus(nowMs);
}

function switchHead(gid) {
  const nowMs = Date.now();
  const board = projectGameBoard(gameStore.getEvents(), gid, { nowMs });
  if (!board) return;
  stopClock();
  activeGameId = gid;
  lastSetup = {
    playerName: board.playerName,
    gridSize: board.gridSize,
    speed: board.speed,
    advanced: Boolean(board.advanced),
    enhancedGraphics: Boolean(board.enhancedGraphics),
    species: board.species || DEFAULT_SPECIES_ID,
  };
  scrubTick = null;
  scrubMaxTick = board.tick;
  lastKnownEatenCount = board.eatenCount;
  lastRenderSig = "";
  el.controlErr.hidden = true;
  renderBoard(nowMs);
  syncEventLogScrubFocus(nowMs);
  syncClock();
}

function resumeFromScrub({ direction = null } = {}) {
  if (!activeGameId) return;
  const nowMs = Date.now();
  const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
  if (!liveBoard) return;

  const targetTick = scrubTick != null ? scrubTick : liveBoard.tick;
  const targetBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { atTick: targetTick });
  if (!targetBoard || targetBoard.status === "Game Over") {
    const err = new DomainError(
      "Invalid Branch Tick",
      "Scrub to an earlier tick before branching or resuming",
      "4.5",
      { parentGameId: activeGameId, branchTick: targetTick }
    );
    recordUiItem({
      kind: "err",
      service: "Game",
      type: err.title,
      slc: err.slc,
      data: { message: err.message, ...(err.details || {}) },
    });
    showControlError(err.message);
    return;
  }

  if (direction && OPPOSITE_DIRECTION[targetBoard.committedDirection] === direction) {
    const err = new DomainError(
      "Reversal Not Allowed",
      `Cannot reverse 180 degrees from ${targetBoard.committedDirection} to ${direction}`,
      "2.1",
      {
        gameId: activeGameId,
        tick: targetBoard.tick,
        requestedDirection: direction,
        currentDirection: targetBoard.committedDirection,
      }
    );
    recordUiItem({
      kind: "err",
      service: "Game",
      type: err.title,
      slc: err.slc,
      data: { message: err.message, ...(err.details || {}) },
    });
    gamepad.pulse({ duration: 90, weakMagnitude: 0.55, strongMagnitude: 0.2 });
    showControlError(err.message);
    return;
  }

  try {
    const isoNow = new Date(nowMs).toISOString();
    const isAtTipOfPaused =
      scrubTick == null || (scrubTick === liveBoard.tick && liveBoard.status === "Paused");

    if (isAtTipOfPaused) {
      resumeGame(gameStore, { gameId: activeGameId, timestamp: isoNow });
    } else {
      const newGameId = `G-${nowMs.toString(36)}-${Math.floor(Math.random() * 1000)}`;
      branchGame(gameStore, {
        gameId: newGameId,
        parentGameId: activeGameId,
        branchTick: targetTick,
        nowMs,
        timestamp: isoNow,
      });
      activeGameId = newGameId;
      syncFoodOnTick(gameStore, { gameId: activeGameId, nowMs });
      gamepad.pulse({ duration: 75, weakMagnitude: 0.3, strongMagnitude: 0.25 });
    }

    lastKnownEatenCount = targetBoard.eatenCount;
    scrubTick = null;
    lastRenderSig = "";
    el.controlErr.hidden = true;

    if (direction) {
      changeDirection(gameStore, { gameId: activeGameId, nowMs, direction });
    }

    renderBoard(nowMs);
    renderLeaderboard(nowMs);
    renderEventLog();
    syncClock();
  } catch (err) {
    if (err instanceof DomainError) {
      recordUiItem({
        kind: "err",
        service: "Game",
        type: err.title,
        slc: err.slc,
        data: { message: err.message, ...(err.details || {}) },
      });
      if (err.title === "Reversal Not Allowed") {
        gamepad.pulse({ duration: 90, weakMagnitude: 0.55, strongMagnitude: 0.2 });
      }
      showControlError(err.message);
      return;
    }
    throw err;
  }
}

function startNewGame(config) {
  stopClock();
  el.startError.hidden = true;
  el.controlErr.hidden = true;
  lastRenderSig = "";
  scrubTick = null;
  scrubMaxTick = 0;

  const nowMs = Date.now();
  const gameId = `G-${nowMs.toString(36)}-${Math.floor(Math.random() * 1000)}`;
  try {
    startGame(gameStore, { gameId, ...config, timestamp: new Date(nowMs).toISOString() });
  } catch (err) {
    if (err instanceof DomainError) {
      recordUiItem({
        kind: "err",
        service: "Game",
        type: err.title,
        slc: err.slc,
        data: { message: err.message },
      });
      el.startError.textContent = err.message;
      el.startError.hidden = false;
      return;
    }
    throw err;
  }

  lastSetup = { ...config };
  activeGameId = gameId;
  lastKnownEatenCount = 0;
  prevBoardStatus = "Running";
  gpScrubRow = 0;

  // SLC1.2-1.3: PRO Food Spawner responds to Game Started
  runFoodSpawner(gameStore, { gameId: activeGameId, nowMs, slc: "1.3" });

  el.scrStart.hidden = true;
  el.scrPlay.hidden = false;
  renderBoard(nowMs);
  renderEventLog();
  syncClock();
}

function handleSteer(direction) {
  if (!activeGameId) return;
  if (scrubTick != null) {
    resumeFromScrub({ direction });
    return;
  }
  const nowMs = Date.now();
  try {
    const current = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
    if (current && current.status === "Running" && current.foodSpawnCount <= current.eatenCount) {
      syncFoodOnTick(gameStore, { gameId: activeGameId, nowMs });
    }
    const evt = changeDirection(gameStore, { gameId: activeGameId, nowMs, direction });
    if (evt) {
      el.controlErr.hidden = true;
      renderBoard(nowMs);
    }
  } catch (err) {
    if (err instanceof DomainError) {
      recordUiItem({
        kind: "err",
        service: "Game",
        type: err.title,
        slc: err.slc,
        data: { message: err.message, ...(err.details || {}) },
      });
      if (err.title === "Reversal Not Allowed") {
        gamepad.pulse({ duration: 90, weakMagnitude: 0.55, strongMagnitude: 0.2 });
      }
      showControlError(err.message);
      return;
    }
    throw err;
  }
}

function handlePauseToggle() {
  if (!activeGameId) return;
  if (scrubTick != null) {
    resumeFromScrub();
    return;
  }
  const nowMs = Date.now();
  const board = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
  if (!board) return;
  try {
    if (board.status === "Running") {
      pauseGame(gameStore, { gameId: activeGameId, nowMs });
    } else if (board.status === "Paused") {
      resumeGame(gameStore, { gameId: activeGameId, timestamp: new Date(nowMs).toISOString() });
    } else {
      pauseGame(gameStore, { gameId: activeGameId, nowMs });
    }
    renderBoard(nowMs);
    syncClock();
  } catch (err) {
    if (err instanceof DomainError) {
      recordUiItem({
        kind: "err",
        service: "Game",
        type: err.title,
        slc: err.slc,
        data: { message: err.message },
      });
      showControlError(err.message);
    }
  }
}

function syncScrubberUi(liveBoard, displayBoard) {
  const maxTick = scrubTick != null ? scrubMaxTick : liveBoard.tick;
  const currentTick = scrubTick != null ? scrubTick : liveBoard.tick;
  const isScrubbing = scrubTick != null;

  el.scrubberBar.classList.toggle("is-scrubbing", isScrubbing);
  el.canvasWrap.classList.toggle("is-scrubbing", isScrubbing);

  el.scrubber.max = String(maxTick);
  el.scrubber.value = String(currentTick);
  el.scrubber.disabled = maxTick <= 0 && !isScrubbing;
  el.scrubReadout.textContent = `Tick ${currentTick} / ${maxTick}`;

  el.btnScrubStart.disabled = currentTick <= 0;
  el.btnScrubPrev.disabled = currentTick <= 0;
  el.btnScrubNext.disabled = currentTick >= maxTick;
  el.btnScrubEnd.disabled = currentTick >= maxTick;
  el.btnScrubLive.hidden = !isScrubbing;

  el.scrubBadge.className = "scrub-badge";
  if (isScrubbing) {
    el.scrubBadge.textContent = "Scrubbing";
    el.scrubBadge.classList.add("is-scrubbing");
  } else if (liveBoard.status === "Paused") {
    el.scrubBadge.textContent = "Paused";
    el.scrubBadge.classList.add("is-paused");
  } else if (liveBoard.status === "Game Over") {
    el.scrubBadge.textContent = "Game Over";
    el.scrubBadge.classList.add("is-over");
  } else {
    el.scrubBadge.textContent = "Live";
  }

  const willBranch =
    isScrubbing && (currentTick < maxTick || liveBoard.status === "Game Over");

  if (isScrubbing) {
    el.btnScrubResume.textContent = willBranch
      ? `Branch & Resume from Tick ${currentTick}`
      : `Resume from Tick ${currentTick}`;
    el.btnScrubResume.disabled = displayBoard.status === "Game Over";
  } else if (liveBoard.status === "Paused") {
    el.btnScrubResume.textContent = `Resume from Tick ${liveBoard.tick}`;
    el.btnScrubResume.disabled = false;
  } else if (liveBoard.status === "Game Over") {
    el.btnScrubResume.textContent = "Scrub Earlier to Branch";
    el.btnScrubResume.disabled = true;
  } else {
    el.btnScrubResume.textContent = "Pause to Scrub / Branch";
    el.btnScrubResume.disabled = true;
  }

  if (isScrubbing && displayBoard.status === "Game Over") {
    el.scrubHint.textContent = "This tick is Game Over — scrub to an earlier tick to branch and resume.";
  } else if (willBranch) {
    el.scrubHint.textContent = "Starting/resuming here creates a new branch head (EVT Game Branched) named by date & time while preserving existing history.";
  } else if (isScrubbing) {
    el.scrubHint.textContent = "At tip of paused history — clicking Resume continues this head.";
  } else {
    el.scrubHint.textContent = "Drag slider or press [ / ] to scrub ticks; resuming earlier creates a new branch.";
  }

  if (el.touchBtnPause) {
    if (isScrubbing) {
      el.touchBtnPause.textContent = willBranch
        ? `Branch T${currentTick}`
        : `Resume T${currentTick}`;
      el.touchBtnPause.disabled = displayBoard.status === "Game Over";
    } else if (liveBoard.status === "Paused") {
      el.touchBtnPause.textContent = "Resume";
      el.touchBtnPause.disabled = false;
    } else if (liveBoard.status === "Game Over") {
      el.touchBtnPause.textContent = "Play Again";
      el.touchBtnPause.disabled = false;
    } else {
      el.touchBtnPause.textContent = "Pause";
      el.touchBtnPause.disabled = false;
    }
  }
  if (el.touchBtnScrubBack) el.touchBtnScrubBack.disabled = currentTick <= 0;
  if (el.touchBtnScrubFwd) el.touchBtnScrubFwd.disabled = currentTick >= maxTick;
}

function renderHistoryHeads(nowMs = Date.now(), precomputedLiveBoard = null) {
  if (!el.scrubHeads || !el.scrubHeadsCount) return;
  if (
    precomputedLiveBoard &&
    activeGameId === lastHeadsActiveId &&
    gameStore.version === lastHeadsVersion &&
    precomputedLiveBoard.status === lastHeadsStatus &&
    activeHeadMetaEl
  ) {
    activeHeadMetaEl.textContent = `${activeHeadOriginText}T${precomputedLiveBoard.tick} · ${precomputedLiveBoard.status}`;
    return;
  }

  const { heads } = activeGameId
    ? projectHistoryHeads(gameStore.getEvents(), activeGameId, { nowMs })
    : { heads: [] };

  el.scrubHeadsCount.textContent = String(heads.length);
  el.scrubHeads.replaceChildren();
  activeHeadMetaEl = null;
  activeHeadOriginText = "";

  for (const head of heads) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "listitem");
    btn.className = "head-chip" + (head.isActive ? " is-active" : "");
    btn.title = `${head.name} (${head.gameId}) — click to view this branch head`;
    btn.addEventListener("click", () => {
      switchHead(head.gameId);
    });

    const nameEl = document.createElement("span");
    nameEl.className = "head-chip-name";
    nameEl.textContent = head.name;

    const metaEl = document.createElement("span");
    metaEl.className = "head-chip-meta";
    const originText = head.branchTick != null ? `from T${head.branchTick} · ` : "root · ";
    metaEl.textContent = `${originText}T${head.tick} · ${head.status}`;

    if (head.isActive) {
      activeHeadMetaEl = metaEl;
      activeHeadOriginText = originText;
    }

    btn.append(nameEl, metaEl);
    el.scrubHeads.appendChild(btn);
  }

  lastHeadsVersion = gameStore.version;
  lastHeadsActiveId = activeGameId;
  lastHeadsStatus = precomputedLiveBoard ? precomputedLiveBoard.status : "";
}

function renderBoard(nowMs = Date.now(), precomputedLiveBoard = null) {
  const events = gameStore.getEvents();
  const liveBoard =
    precomputedLiveBoard ||
    (activeGameId ? projectGameBoard(events, activeGameId, { nowMs }) : null);
  if (!liveBoard) return;

  const isScrubbing = scrubTick != null;
  const displayBoard = isScrubbing
    ? projectGameBoard(events, activeGameId, { atTick: scrubTick })
    : liveBoard;
  if (!displayBoard) return;

  el.hudPlayer.textContent = displayBoard.playerName;
  el.hudTick.textContent = String(displayBoard.tick);
  el.hudScore.textContent = String(displayBoard.score);
  el.hudLength.textContent = String(displayBoard.length);
  el.hudDirection.textContent = displayBoard.direction;
  el.hudGrid.textContent = displayBoard.gridSize;
  el.hudStatus.textContent = displayBoard.status;
  el.hudStatus.classList.toggle("is-paused", displayBoard.status === "Paused");
  el.hudStatus.classList.toggle("is-over", displayBoard.status === "Game Over");

  const hasModeStrip = Boolean(displayBoard.advanced || displayBoard.enhancedGraphics);
  if (el.modeStrip) {
    el.modeStrip.hidden = !hasModeStrip;
    if (hasModeStrip) {
      if (el.modeSpeciesPill) {
        if (displayBoard.enhancedGraphics) {
          const spInfo = getSpeciesInfo(displayBoard.species);
          el.modeSpeciesPill.textContent = `${spInfo.name} · Eats ${spInfo.foodPlural.toLowerCase()}`;
          el.modeSpeciesPill.hidden = false;
        } else {
          el.modeSpeciesPill.hidden = true;
        }
      }
      if (el.modeAdvancedPill) {
        el.modeAdvancedPill.hidden = !displayBoard.advanced;
      }
      if (el.modeBonusPill) {
        if (displayBoard.advanced && displayBoard.eatenCount > 0 && displayBoard.lastAwardedPoints > 0) {
          el.modeBonusPill.textContent = `Last meal +${displayBoard.lastAwardedPoints} pts`;
          el.modeBonusPill.hidden = false;
        } else {
          el.modeBonusPill.hidden = true;
        }
      }
    }
  }

  el.btnPause.textContent =
    isScrubbing || displayBoard.status === "Paused" ? "Resume" : "Pause";
  el.btnPause.disabled = displayBoard.status === "Game Over";
  el.pauseOverlay.hidden = isScrubbing || displayBoard.status !== "Paused";
  el.scrGameOver.hidden = displayBoard.status !== "Game Over";

  if (displayBoard.status === "Game Over") {
    el.overPlayer.textContent = displayBoard.playerName;
    el.overScore.textContent = String(displayBoard.score);
    el.overReason.textContent = displayBoard.reason;
    el.overStatus.textContent = displayBoard.status;
  }

  if (liveBoard.status !== prevBoardStatus) {
    if (liveBoard.status === "Game Over") {
      gpOverIdx = 1;
    } else if (liveBoard.status === "Paused") {
      gpPauseIdx = 0;
    }
    prevBoardStatus = liveBoard.status;
  }

  syncScrubberUi(liveBoard, displayBoard);
  renderHistoryHeads(nowMs, liveBoard);
  syncGamepadFocusUi(liveBoard);
  drawCanvas(displayBoard);
}

function getCachedGridCanvas(size, width, height) {
  const key = `${size}:${width}x${height}`;
  if (gridCacheCanvas && gridCacheKey === key) return gridCacheCanvas;

  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const octx = off.getContext("2d");
  if (octx) {
    const cellW = size / width;
    const cellH = size / height;
    octx.fillStyle = "#070b14";
    octx.fillRect(0, 0, size, size);

    octx.strokeStyle = "#131c2e";
    octx.lineWidth = 1;
    for (let x = 1; x < width; x += 1) {
      const px = Math.round(x * cellW) + 0.5;
      octx.beginPath();
      octx.moveTo(px, 0);
      octx.lineTo(px, size);
      octx.stroke();
    }
    for (let y = 1; y < height; y += 1) {
      const py = Math.round(y * cellH) + 0.5;
      octx.beginPath();
      octx.moveTo(0, py);
      octx.lineTo(size, py);
      octx.stroke();
    }
  }
  gridCacheCanvas = off;
  gridCacheKey = key;
  return off;
}

function drawCanvas(board) {
  const ctx = el.canvas.getContext("2d");
  if (!ctx) return;
  const size = el.canvas.width;
  if (board.enhancedGraphics) {
    drawEnhancedBoard(ctx, size, board);
    return;
  }
  const cellW = size / board.width;
  const cellH = size / board.height;

  ctx.drawImage(getCachedGridCanvas(size, board.width, board.height), 0, 0);

  if (board.foodX != null && board.foodY != null) {
    const fx = (board.foodX + 0.5) * cellW;
    const fy = (board.foodY + 0.5) * cellH;
    const r = Math.min(cellW, cellH) * 0.34;
    ctx.save();
    ctx.fillStyle = "#f43f5e";
    ctx.shadowColor = "#fb7185";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(fx, fy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const segs = board.bodySegments;
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    const seg = segs[i];
    const isHead = i === 0;
    const pad = Math.max(1.5, Math.min(cellW, cellH) * (isHead ? 0.08 : 0.14));
    const rx = seg.x * cellW + pad;
    const ry = seg.y * cellH + pad;
    const rw = cellW - pad * 2;
    const rh = cellH - pad * 2;

    ctx.fillStyle = isHead ? "#4ade80" : i % 2 === 0 ? "#22c55e" : "#16a34a";
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(rx, ry, rw, rh, Math.min(8, rw * 0.28));
    } else {
      ctx.rect(rx, ry, rw, rh);
    }
    ctx.fill();

    if (isHead) {
      drawEyes(ctx, rx, ry, rw, rh, board.direction);
    }
  }
}

function drawEyes(ctx, x, y, w, h, dir) {
  const r = Math.max(1.8, Math.min(w, h) * 0.1);
  let e1;
  let e2;
  if (dir === "RIGHT") {
    e1 = { x: x + w * 0.72, y: y + h * 0.28 };
    e2 = { x: x + w * 0.72, y: y + h * 0.72 };
  } else if (dir === "LEFT") {
    e1 = { x: x + w * 0.28, y: y + h * 0.28 };
    e2 = { x: x + w * 0.28, y: y + h * 0.72 };
  } else if (dir === "UP") {
    e1 = { x: x + w * 0.28, y: y + h * 0.28 };
    e2 = { x: x + w * 0.72, y: y + h * 0.28 };
  } else {
    e1 = { x: x + w * 0.28, y: y + h * 0.72 };
    e2 = { x: x + w * 0.72, y: y + h * 0.72 };
  }
  ctx.fillStyle = "#052e16";
  for (const e of [e1, e2]) {
    ctx.beginPath();
    ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function openGameForScrub(gid, jumpTick = null) {
  const nowMs = Date.now();
  const board = projectGameBoard(gameStore.getEvents(), gid, { nowMs });
  if (!board) return;
  stopClock();
  activeGameId = gid;
  lastSetup = {
    playerName: board.playerName,
    gridSize: board.gridSize,
    speed: board.speed,
    advanced: Boolean(board.advanced),
    enhancedGraphics: Boolean(board.enhancedGraphics),
    species: board.species || DEFAULT_SPECIES_ID,
  };
  lastRenderSig = "";
  el.startError.hidden = true;
  el.controlErr.hidden = true;
  el.scrStart.hidden = true;
  el.scrPlay.hidden = false;
  const defaultTick = board.status === "Game Over" ? Math.max(0, board.tick - 1) : board.tick;
  enterScrubMode(jumpTick != null ? jumpTick : defaultTick, nowMs);
}

function getEventScrubTick(item) {
  if (!item || item.kind !== "evt") return null;
  if (item.type === "Game Started") return 0;
  if (item.type === "Game Branched" && item.data && item.data.branchTick != null) {
    return Number(item.data.branchTick) || 0;
  }
  if ((item.type === "Direction Changed" || item.type === "Game Paused") && item.data && item.data.tick != null) {
    return Number(item.data.tick) || 0;
  }
  return null;
}

function renderLeaderboard(nowMs = Date.now()) {
  const rows = projectLeaderboard(gameStore.getEvents(), { nowMs });
  el.leaderboardBody.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.className = "empty-cell";
    td.textContent = "No completed games yet";
    tr.appendChild(td);
    el.leaderboardBody.appendChild(tr);
    return;
  }
  rows.forEach((row, index) => {
    const tr = document.createElement("tr");
    tr.className = "is-clickable";
    tr.title = "Click to scrub and resume this game";
    tr.addEventListener("click", () => {
      openGameForScrub(row.gameId);
    });
    const c1 = document.createElement("td");
    c1.textContent = String(index + 1);
    const c2 = document.createElement("td");
    c2.textContent = row.playerName;
    const c3 = document.createElement("td");
    c3.textContent = String(row.score);
    const c4 = document.createElement("td");
    c4.textContent = row.gridSize;
    tr.append(c1, c2, c3, c4);
    el.leaderboardBody.appendChild(tr);
  });
}

function syncEventLogScrubFocus(nowMs = Date.now()) {
  const isScrubbing = scrubTick != null && activeGameId != null;
  const timeline = activeGameId
    ? projectTimelineEvents(gameStore.getEvents(), activeGameId, { nowMs })
    : { events: [], byId: new Map() };

  let focusedEventId = null;
  if (isScrubbing && timeline.events.length > 0) {
    focusedEventId = timeline.events[0].evt.id;
    for (const entry of timeline.events) {
      if (entry.tick <= scrubTick) {
        focusedEventId = entry.evt.id;
      }
    }
  }

  let currentRow = null;
  for (const li of el.eventLog.children) {
    const evtId = li.dataset.evtId || "";
    const gid = li.dataset.gameId || "";
    const pill = li.querySelector(".evt-current-pill");

    if (activeGameId && evtId && timeline.byId.has(evtId)) {
      const info = timeline.byId.get(evtId);
      const isCurrent = isScrubbing && evtId === focusedEventId;
      const isFuture = isScrubbing && info.tick > scrubTick;
      li.classList.remove("is-other-branch");
      li.classList.toggle("is-inherited", info.isInherited);
      li.classList.toggle("is-future", isFuture);
      li.classList.toggle("is-current", isCurrent);
      li.dataset.jumpTick = String(info.tick);
      li.title = `Jump scrubber to Tick ${info.tick}`;
      if (isCurrent) {
        li.setAttribute("aria-current", "true");
        currentRow = li;
      } else {
        li.removeAttribute("aria-current");
      }
      if (pill) pill.hidden = !isCurrent;
    } else {
      const isOther = Boolean(activeGameId && gid && gid !== activeGameId);
      li.classList.toggle("is-other-branch", isOther);
      li.classList.remove("is-inherited", "is-future", "is-current");
      li.removeAttribute("aria-current");
      if (pill) pill.hidden = true;
    }
  }

  if (currentRow && el.eventLog.clientHeight > 0) {
    const targetTop =
      currentRow.offsetTop - (el.eventLog.clientHeight - currentRow.offsetHeight) / 2;
    el.eventLog.scrollTop = Math.max(0, targetTop);
  }
}

function renderEventLog() {
  el.eventCount.textContent = String(uiLog.length);
  el.eventLog.replaceChildren();
  for (const item of uiLog) {
    const li = document.createElement("li");
    const gid = item.kind === "evt" && item.data && item.data.gameId ? item.data.gameId : null;
    const evtTick = getEventScrubTick(item);
    li.className =
      "evt-row" +
      (item.kind === "err" ? " is-err" : "") +
      (gid ? " is-clickable" : "");
    if (item.id) li.dataset.evtId = item.id;
    if (gid) {
      li.dataset.gameId = gid;
      if (evtTick != null) li.dataset.jumpTick = String(evtTick);
      li.title = evtTick != null ? `Jump scrubber to Tick ${evtTick}` : "Open game in scrubber";
      li.addEventListener("click", () => {
        const jumpTick =
          li.dataset.jumpTick != null
            ? Number(li.dataset.jumpTick)
            : evtTick != null
              ? evtTick
              : 0;
        openGameForScrub(gid, jumpTick);
      });
    }
    const top = document.createElement("div");
    top.className = "evt-top";
    const title = document.createElement("span");
    title.textContent = `${item.kind === "err" ? "ERR" : "EVT"} ${item.type}`;
    const topRight = document.createElement("span");
    topRight.className = "evt-top-right";
    const currentPill = document.createElement("span");
    currentPill.className = "evt-current-pill";
    currentPill.textContent = "Current";
    currentPill.hidden = true;
    const meta = document.createElement("span");
    meta.className = "evt-meta";
    meta.textContent = `${item.slc ? "SLC" + item.slc + " · " : ""}${item.service}`;
    topRight.append(currentPill, meta);
    top.append(title, topRight);

    const props = document.createElement("div");
    props.className = "evt-props";
    props.textContent = Object.entries(item.data || {})
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");

    li.append(top, props);
    el.eventLog.appendChild(li);
  }
  syncEventLogScrubFocus();
}

function readSetupFormValues() {
  const enhancedGraphics = Boolean(el.inputEnhanced && el.inputEnhanced.checked);
  return {
    playerName: el.inputPlayer.value,
    gridSize: el.inputGrid.value,
    speed: el.inputSpeed.value,
    advanced: Boolean(el.inputAdvanced && el.inputAdvanced.checked),
    enhancedGraphics,
    species: enhancedGraphics
      ? (el.inputSpecies && el.inputSpecies.value) || DEFAULT_SPECIES_ID
      : null,
  };
}

function syncSpeciesFieldUi() {
  const enhanced = Boolean(el.inputEnhanced && el.inputEnhanced.checked);
  if (el.fieldSpecies) {
    el.fieldSpecies.hidden = !enhanced;
  }
  if (enhanced && el.speciesPreviewCanvas) {
    drawSpeciesPreview(
      el.speciesPreviewCanvas,
      (el.inputSpecies && el.inputSpecies.value) || DEFAULT_SPECIES_ID
    );
  }
}

if (el.inputEnhanced) {
  el.inputEnhanced.addEventListener("change", () => {
    syncSpeciesFieldUi();
    syncGamepadFocusUi();
  });
}
if (el.inputSpecies) {
  el.inputSpecies.addEventListener("change", () => {
    syncSpeciesFieldUi();
  });
}

el.startForm.addEventListener("submit", (e) => {
  e.preventDefault();
  startNewGame(readSetupFormValues());
});

document.querySelectorAll(".dpad-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    handleSteer(btn.dataset.dir);
  });
});

if (typeof document !== "undefined" && isTouchEnvironment()) {
  document.body.classList.add("is-touch-device");
}
if (typeof window !== "undefined") {
  window.addEventListener(
    "touchstart",
    () => {
      document.body.classList.add("is-touch-device");
    },
    { once: true, passive: true }
  );
}

const canvasSwipe = new SwipeRecognizer({
  threshold: 24,
  onSwipe(dir) {
    if (el.scrPlay.hidden || !activeGameId) return;
    pulseHaptic(10);
    handleSteer(dir);
  },
});

if (el.canvas) {
  el.canvas.addEventListener(
    "touchstart",
    (e) => {
      if (el.scrPlay.hidden || !e.touches || !e.touches.length) return;
      e.preventDefault();
      const t = e.touches[0];
      canvasSwipe.start(t.clientX, t.clientY);
    },
    { passive: false }
  );
  el.canvas.addEventListener(
    "touchmove",
    (e) => {
      if (el.scrPlay.hidden || !e.touches || !e.touches.length) return;
      e.preventDefault();
      const t = e.touches[0];
      canvasSwipe.move(t.clientX, t.clientY);
    },
    { passive: false }
  );
  const finishCanvasSwipe = () => canvasSwipe.end();
  el.canvas.addEventListener("touchend", finishCanvasSwipe);
  el.canvas.addEventListener("touchcancel", finishCanvasSwipe);
}

const touchJoystick = new TouchJoystick({
  maxRadius: 42,
  deadzone: 14,
  hysteresis: 1.15,
  onDirection(dir) {
    if (el.scrPlay.hidden || !activeGameId) return;
    pulseHaptic(10);
    handleSteer(dir);
  },
  onUpdate({ active, x, y, direction }) {
    if (el.touchJoystick) {
      el.touchJoystick.classList.toggle("is-active", active);
      el.touchJoystick.dataset.dir = direction || "";
    }
    if (el.touchJoystickKnob) {
      el.touchJoystickKnob.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  },
});

if (el.touchJoystick) {
  let activeJoyPointerId = null;

  el.touchJoystick.addEventListener("pointerdown", (e) => {
    if (el.scrPlay.hidden || !activeGameId) return;
    if (activeJoyPointerId !== null) return;
    e.preventDefault();
    activeJoyPointerId = e.pointerId;
    if (typeof el.touchJoystick.setPointerCapture === "function") {
      try {
        el.touchJoystick.setPointerCapture(e.pointerId);
      } catch (_) {}
    }
    const rect = el.touchJoystick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    touchJoystick.setMaxRadius(Math.max(28, rect.width * 0.3));
    touchJoystick.start(cx, cy, e.clientX, e.clientY);
  });

  el.touchJoystick.addEventListener("pointermove", (e) => {
    if (e.pointerId !== activeJoyPointerId) return;
    e.preventDefault();
    touchJoystick.move(e.clientX, e.clientY);
  });

  const endJoystickDrag = (e) => {
    if (e && e.pointerId !== undefined && e.pointerId !== activeJoyPointerId) return;
    if (
      activeJoyPointerId !== null &&
      typeof el.touchJoystick.releasePointerCapture === "function"
    ) {
      try {
        el.touchJoystick.releasePointerCapture(activeJoyPointerId);
      } catch (_) {}
    }
    activeJoyPointerId = null;
    touchJoystick.end();
  };

  el.touchJoystick.addEventListener("pointerup", endJoystickDrag);
  el.touchJoystick.addEventListener("pointercancel", endJoystickDrag);
  el.touchJoystick.addEventListener("lostpointercapture", endJoystickDrag);
  if (typeof window !== "undefined") {
    window.addEventListener("blur", () => {
      activeJoyPointerId = null;
      touchJoystick.end();
    });
  }
}

if (el.touchBtnPause) {
  el.touchBtnPause.addEventListener("click", () => {
    if (!activeGameId) return;
    pulseHaptic(10);
    const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: Date.now() });
    if (!liveBoard) return;
    if (scrubTick != null) {
      resumeFromScrub();
    } else if (liveBoard.status === "Game Over") {
      startNewGame(lastSetup);
    } else {
      handlePauseToggle();
    }
  });
}

const touchScrubRepeater = new TouchHoldRepeater({
  onStep(delta) {
    if (!activeGameId || el.scrPlay.hidden) {
      touchScrubRepeater.stop();
      return;
    }
    const nowMs = Date.now();
    const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
    if (!liveBoard) {
      touchScrubRepeater.stop();
      return;
    }
    const maxAllowed = scrubTick != null ? scrubMaxTick : liveBoard.tick;
    const cur = scrubTick != null ? scrubTick : liveBoard.tick;
    const next = Math.max(0, Math.min(maxAllowed, cur + delta));
    if (next === scrubTick) {
      touchScrubRepeater.stop();
      return;
    }
    enterScrubMode(next, nowMs);
  },
});

function bindTouchScrubButton(btn, delta) {
  if (!btn) return;
  let skipNextClick = false;
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    skipNextClick = true;
    pulseHaptic(8);
    touchScrubRepeater.start(delta);
  });
  const stopHold = () => touchScrubRepeater.stop();
  btn.addEventListener("pointerup", stopHold);
  btn.addEventListener("pointercancel", stopHold);
  btn.addEventListener("pointerleave", stopHold);
  btn.addEventListener("click", () => {
    if (skipNextClick) {
      skipNextClick = false;
      return;
    }
    pulseHaptic(8);
    if (!activeGameId) return;
    const nowMs = Date.now();
    const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
    if (!liveBoard) return;
    const cur = scrubTick != null ? scrubTick : liveBoard.tick;
    enterScrubMode(cur + delta, nowMs);
  });
}

bindTouchScrubButton(el.touchBtnScrubBack, -1);
bindTouchScrubButton(el.touchBtnScrubFwd, 1);
if (typeof window !== "undefined") {
  window.addEventListener("blur", () => touchScrubRepeater.stop());
}

el.btnPause.addEventListener("click", handlePauseToggle);
el.btnOverlayResume.addEventListener("click", handlePauseToggle);
if (el.btnOverlayScrub) {
  el.btnOverlayScrub.addEventListener("click", () => {
    if (!activeGameId) return;
    const board = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: Date.now() });
    enterScrubMode(board ? board.tick : 0);
  });
}
el.btnOverRewind.addEventListener("click", () => {
  if (!activeGameId) return;
  const board = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: Date.now() });
  const target = board ? Math.max(0, board.tick - 1) : 0;
  enterScrubMode(target);
});

el.scrubber.addEventListener("input", () => {
  enterScrubMode(Number(el.scrubber.value));
});
el.btnScrubStart.addEventListener("click", () => {
  enterScrubMode(0);
});
el.btnScrubPrev.addEventListener("click", () => {
  const cur = scrubTick != null ? scrubTick : Number(el.scrubber.value) || 0;
  enterScrubMode(Math.max(0, cur - 1));
});
el.btnScrubNext.addEventListener("click", () => {
  const cur = scrubTick != null ? scrubTick : Number(el.scrubber.value) || 0;
  enterScrubMode(Math.min(scrubMaxTick, cur + 1));
});
el.btnScrubEnd.addEventListener("click", () => {
  enterScrubMode(scrubMaxTick);
});
el.btnScrubResume.addEventListener("click", () => {
  resumeFromScrub();
});
el.btnScrubLive.addEventListener("click", () => {
  exitScrubMode();
});

el.btnPlayAgain.addEventListener("click", () => {
  startNewGame(lastSetup);
});

function returnToSetup() {
  stopClock();
  activeGameId = null;
  lastRenderSig = "";
  scrubTick = null;
  scrubMaxTick = 0;
  prevBoardStatus = "";
  el.scrPlay.hidden = true;
  el.scrStart.hidden = false;
  syncSpeciesFieldUi();
  gpStartIdx = Math.max(0, getStartFocusItems().length - 1);
  renderEventLog();
  syncGamepadFocusUi();
}

el.btnChangeSetup.addEventListener("click", returnToSetup);
el.btnNewGame.addEventListener("click", returnToSetup);

el.toggleInspector.addEventListener("click", () => {
  const hidden = !el.inspectorCard.hidden;
  el.inspectorCard.hidden = hidden;
  el.toggleInspector.textContent = hidden ? "Show Event Log" : "Hide Event Log";
  el.toggleInspector.setAttribute("aria-expanded", String(!hidden));
});

const KEY_TO_DIR = {
  ArrowUp: "UP",
  KeyW: "UP",
  ArrowDown: "DOWN",
  KeyS: "DOWN",
  ArrowLeft: "LEFT",
  KeyA: "LEFT",
  ArrowRight: "RIGHT",
  KeyD: "RIGHT",
};

window.addEventListener("keydown", (e) => {
  if (el.scrPlay.hidden) return;
  if (e.code === "BracketLeft") {
    e.preventDefault();
    const board = activeGameId
      ? projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: Date.now() })
      : null;
    const base = scrubTick != null ? scrubTick : board ? board.tick : 0;
    enterScrubMode(Math.max(0, base - 1));
    return;
  }
  if (e.code === "BracketRight") {
    e.preventDefault();
    if (scrubTick != null) {
      enterScrubMode(Math.min(scrubMaxTick, scrubTick + 1));
    }
    return;
  }
  if (
    document.activeElement === el.scrubber &&
    (e.code === "ArrowLeft" || e.code === "ArrowRight")
  ) {
    return;
  }
  const dir = KEY_TO_DIR[e.code];
  if (dir) {
    e.preventDefault();
    handleSteer(dir);
    return;
  }
  if (e.code === "Space" || e.code === "KeyP") {
    e.preventDefault();
    handlePauseToggle();
  }
});

function cycleSelect(selectEl, delta) {
  if (!selectEl || !selectEl.options.length) return;
  const count = selectEl.options.length;
  selectEl.selectedIndex = (selectEl.selectedIndex + delta + count) % count;
}

function cycleHistoryHead(delta) {
  if (!activeGameId) return;
  const { heads } = projectHistoryHeads(gameStore.getEvents(), activeGameId, {
    nowMs: Date.now(),
  });
  if (heads.length < 2) return;
  const idx = heads.findIndex((h) => h.isActive);
  const baseIdx = idx >= 0 ? idx : 0;
  const nextIdx = (baseIdx + delta + heads.length) % heads.length;
  switchHead(heads[nextIdx].gameId);
}

function getControllerMode(liveBoard = null) {
  if (!el.scrStart.hidden) return "start";
  if (scrubTick != null) return "scrub";
  const board =
    liveBoard ||
    (activeGameId ? projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs: Date.now() }) : null);
  if (board && board.status === "Game Over") return "gameover";
  if (board && board.status === "Paused") return "paused";
  return "running";
}

function getStartFocusItems() {
  return [
    el.fieldGrid,
    el.fieldSpeed,
    el.fieldAdvanced,
    el.fieldEnhanced,
    el.fieldSpecies && !el.fieldSpecies.hidden ? el.fieldSpecies : null,
    el.btnStart,
  ].filter(Boolean);
}

function getScrubActionButtons() {
  return [el.btnScrubResume, el.btnScrubLive, el.btnNewGame].filter(
    (btn) => btn && !btn.hidden
  );
}

function syncGamepadFocusUi(liveBoard = null) {
  if (activeGpFocusEl) {
    activeGpFocusEl.classList.remove("is-gp-focus");
    activeGpFocusEl = null;
  }
  if (!gpConnected) return;

  const mode = getControllerMode(liveBoard);
  let target = null;

  if (mode === "start") {
    const items = getStartFocusItems();
    gpStartIdx = Math.max(0, Math.min(gpStartIdx, items.length - 1));
    target = items[gpStartIdx];
  } else if (mode === "gameover") {
    const items = [el.btnOverRewind, el.btnPlayAgain, el.btnChangeSetup];
    gpOverIdx = Math.max(0, Math.min(gpOverIdx, items.length - 1));
    target = items[gpOverIdx];
  } else if (mode === "paused") {
    const items = [el.btnOverlayResume, el.btnOverlayScrub].filter(Boolean);
    gpPauseIdx = Math.max(0, Math.min(gpPauseIdx, Math.max(0, items.length - 1)));
    target = items[gpPauseIdx] || null;
  } else if (mode === "scrub") {
    const headChips = el.scrubHeads ? [...el.scrubHeads.children] : [];
    const actions = getScrubActionButtons();
    if (gpScrubRow === 2 && headChips.length === 0) {
      gpScrubRow = 1;
    }
    if (gpScrubRow === 0) {
      target = el.scrubControls;
    } else if (gpScrubRow === 1) {
      gpScrubActionIdx = Math.max(0, Math.min(gpScrubActionIdx, Math.max(0, actions.length - 1)));
      target = actions[gpScrubActionIdx] || null;
    } else if (gpScrubRow === 2) {
      gpScrubHeadIdx = Math.max(0, Math.min(gpScrubHeadIdx, Math.max(0, headChips.length - 1)));
      target = headChips[gpScrubHeadIdx] || null;
    }
  }

  if (target) {
    target.classList.add("is-gp-focus");
    activeGpFocusEl = target;
  }
}

const gamepad = new GamepadController({
  onConnectionChange({ connected, shortName }) {
    gpConnected = connected;
    if (el.gamepadBadge) {
      el.gamepadBadge.textContent = connected ? `Controller: ${shortName}` : "No Controller";
      el.gamepadBadge.classList.toggle("is-connected", connected);
    }
    syncGamepadFocusUi();
  },
  onSteer(dir) {
    const mode = getControllerMode();
    if (mode === "start") {
      const items = getStartFocusItems();
      const count = items.length;
      if (dir === "UP") {
        gpStartIdx = (gpStartIdx + count - 1) % count;
      } else if (dir === "DOWN") {
        gpStartIdx = (gpStartIdx + 1) % count;
      } else if (dir === "LEFT" || dir === "RIGHT") {
        const delta = dir === "LEFT" ? -1 : 1;
        const focused = items[gpStartIdx];
        if (focused === el.fieldGrid) cycleSelect(el.inputGrid, delta);
        else if (focused === el.fieldSpeed) cycleSelect(el.inputSpeed, delta);
        else if (focused === el.fieldAdvanced && el.inputAdvanced) {
          el.inputAdvanced.checked = !el.inputAdvanced.checked;
        } else if (focused === el.fieldEnhanced && el.inputEnhanced) {
          el.inputEnhanced.checked = !el.inputEnhanced.checked;
          syncSpeciesFieldUi();
        } else if (focused === el.fieldSpecies && el.inputSpecies) {
          cycleSelect(el.inputSpecies, delta);
          syncSpeciesFieldUi();
        }
      }
      syncGamepadFocusUi();
      return;
    }

    if (mode === "gameover") {
      if (dir === "LEFT" || dir === "UP") {
        gpOverIdx = (gpOverIdx + 2) % 3;
      } else if (dir === "RIGHT" || dir === "DOWN") {
        gpOverIdx = (gpOverIdx + 1) % 3;
      }
      syncGamepadFocusUi();
      return;
    }

    if (mode === "paused") {
      gpPauseIdx = (gpPauseIdx + 1) % 2;
      syncGamepadFocusUi();
      return;
    }

    if (mode === "scrub") {
      const headCount = el.scrubHeads ? el.scrubHeads.children.length : 0;
      const maxRow = headCount > 0 ? 2 : 1;
      if (dir === "UP") {
        gpScrubRow = Math.max(0, gpScrubRow - 1);
        syncGamepadFocusUi();
      } else if (dir === "DOWN") {
        gpScrubRow = Math.min(maxRow, gpScrubRow + 1);
        syncGamepadFocusUi();
      } else if (dir === "LEFT" || dir === "RIGHT") {
        const delta = dir === "LEFT" ? -1 : 1;
        if (gpScrubRow === 0) {
          enterScrubMode(scrubTick + delta);
        } else if (gpScrubRow === 1) {
          const actions = getScrubActionButtons();
          if (actions.length) {
            gpScrubActionIdx = (gpScrubActionIdx + delta + actions.length) % actions.length;
          }
          syncGamepadFocusUi();
        } else if (gpScrubRow === 2 && headCount > 0) {
          gpScrubHeadIdx = (gpScrubHeadIdx + delta + headCount) % headCount;
          syncGamepadFocusUi();
        }
      }
      return;
    }

    if (mode === "running") {
      handleSteer(dir);
    }
  },
  onSteerRepeat(dir) {
    if (getControllerMode() === "scrub" && gpScrubRow === 0 && (dir === "LEFT" || dir === "RIGHT")) {
      enterScrubMode(scrubTick + (dir === "LEFT" ? -1 : 1));
    }
  },
  onPrimary() {
    const mode = getControllerMode();
    if (mode === "start") {
      const items = getStartFocusItems();
      const focused = items[gpStartIdx];
      if (focused === el.fieldAdvanced && el.inputAdvanced) {
        el.inputAdvanced.checked = !el.inputAdvanced.checked;
        syncGamepadFocusUi();
        return;
      }
      if (focused === el.fieldEnhanced && el.inputEnhanced) {
        el.inputEnhanced.checked = !el.inputEnhanced.checked;
        syncSpeciesFieldUi();
        syncGamepadFocusUi();
        return;
      }
      startNewGame(readSetupFormValues());
      return;
    }
    if (el.scrPlay.hidden || !activeGameId) return;

    if (mode === "gameover") {
      const items = [el.btnOverRewind, el.btnPlayAgain, el.btnChangeSetup];
      const target = items[gpOverIdx] || el.btnPlayAgain;
      if (target) target.click();
      return;
    }
    if (mode === "paused") {
      const items = [el.btnOverlayResume, el.btnOverlayScrub];
      const target = items[gpPauseIdx] || el.btnOverlayResume;
      if (target) target.click();
      return;
    }
    if (mode === "scrub") {
      if (gpScrubRow === 0) {
        resumeFromScrub();
      } else if (gpScrubRow === 1) {
        const actions = getScrubActionButtons();
        const target = actions[gpScrubActionIdx];
        if (target && !target.disabled) target.click();
      } else if (gpScrubRow === 2) {
        const headChips = el.scrubHeads ? [...el.scrubHeads.children] : [];
        const chip = headChips[gpScrubHeadIdx];
        if (chip) chip.click();
      }
      return;
    }

    handlePauseToggle();
  },
  onSecondary() {
    if (el.scrPlay.hidden || !activeGameId) return;
    const nowMs = Date.now();
    if (scrubTick != null) {
      exitScrubMode(nowMs);
      return;
    }
    const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
    if (liveBoard && liveBoard.status === "Game Over") {
      gpScrubRow = 0;
      enterScrubMode(Math.max(0, liveBoard.tick - 1), nowMs);
    }
  },
  onScrubStep(delta) {
    if (el.scrPlay.hidden || !activeGameId) return;
    const nowMs = Date.now();
    const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
    if (!liveBoard) return;
    gpScrubRow = 0;
    const base = scrubTick != null ? scrubTick : liveBoard.tick;
    enterScrubMode(base + delta, nowMs);
  },
  onScrubOrCycleHead() {
    if (el.scrPlay.hidden || !activeGameId) return;
    const nowMs = Date.now();
    if (scrubTick == null) {
      const liveBoard = projectGameBoard(gameStore.getEvents(), activeGameId, { nowMs });
      if (!liveBoard) return;
      gpScrubRow = 0;
      enterScrubMode(Math.max(0, liveBoard.tick - 1), nowMs);
    } else {
      cycleHistoryHead(1);
    }
  },
  onSetup() {
    if (!el.scrPlay.hidden) {
      returnToSetup();
    }
  },
  onToggleLog() {
    if (el.toggleInspector) {
      el.toggleInspector.click();
    }
  },
  onCycleHead(delta) {
    if (!el.scrPlay.hidden) {
      cycleHistoryHead(delta);
    }
  },
});

syncSpeciesFieldUi();
renderLeaderboard();
renderEventLog();
gamepad.start();
