import { DomainError } from "../event-store.js";
import { DEFAULT_SPECIES_ID, SNAKE_SPECIES } from "../species.js";

export const SPEED_TICK_MS = {
  Slow: 200,
  Normal: 140,
  Fast: 85,
};

export const VALID_GRID_SIZES = ["5x5", "15x15", "20x20", "25x25"];

export const DIRECTION_DELTAS = {
  UP: { dx: 0, dy: -1 },
  DOWN: { dx: 0, dy: 1 },
  LEFT: { dx: -1, dy: 0 },
  RIGHT: { dx: 1, dy: 0 },
};

export const OPPOSITE_DIRECTION = {
  UP: "DOWN",
  DOWN: "UP",
  LEFT: "RIGHT",
  RIGHT: "LEFT",
};

export function parseGridSize(gridSize) {
  const m = String(gridSize || "").trim().match(/^(\d+)x(\d+)$/i);
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 5 || height < 5) {
    return null;
  }
  return { width, height };
}

export function formatBody(segments) {
  return segments.map((s) => `(${s.x},${s.y})`).join(";");
}

export function formatCoord(x, y) {
  return `(${x},${y})`;
}

/**
 * SLC1.1 (COM Start Game -> EVT Game Started | ERR Invalid Game Config)
 * Pure 3NF: records only { gameId, playerName, gridSize, speed } and optional mode flags.
 */
export function startGame(
  gameStore,
  {
    gameId,
    playerName,
    gridSize = "20x20",
    speed = "Normal",
    advanced = false,
    enhancedGraphics = false,
    species = null,
    timestamp,
  }
) {
  const cleanName = String(playerName || "").trim();
  if (!cleanName) {
    throw new DomainError("Invalid Game Config", "Player name is required", "1.1", {
      gameId,
      playerName,
    });
  }
  const dims = parseGridSize(gridSize);
  if (!dims) {
    throw new DomainError("Invalid Game Config", `Unsupported grid size '${gridSize}'`, "1.1", {
      gameId,
      gridSize,
    });
  }
  if (!SPEED_TICK_MS[speed]) {
    throw new DomainError("Invalid Game Config", `Unsupported speed '${speed}'`, "1.1", {
      gameId,
      speed,
    });
  }

  const isAdvanced = Boolean(advanced);
  const isEnhanced = Boolean(enhancedGraphics);
  let resolvedSpecies = null;
  if (isEnhanced) {
    resolvedSpecies = species == null || species === "" ? DEFAULT_SPECIES_ID : String(species);
    if (!SNAKE_SPECIES[resolvedSpecies]) {
      throw new DomainError("Invalid Game Config", `Unsupported species '${species}'`, "1.1", {
        gameId,
        species,
      });
    }
  }

  const resolvedId =
    gameId || `G-${gameStore.getEvents().filter((e) => e.type === "Game Started").length + 1}`;

  const payload = {
    gameId: resolvedId,
    playerName: cleanName,
    gridSize: `${dims.width}x${dims.height}`,
    speed,
  };
  if (isAdvanced) {
    payload.advanced = true;
  }
  if (isEnhanced) {
    payload.enhancedGraphics = true;
    payload.species = resolvedSpecies;
  }

  return gameStore.append(
    "Game Started",
    payload,
    { slc: "1.1", command: "Start Game", timestamp }
  );
}

const MAX_RUNNER_CACHE_ENTRIES = 64;
const CHECKPOINT_STRIDE = 64;
const BLOCKED_FOREVER = 1_000_000_000;
const BFS_DIRS = [
  { name: "UP", dx: 0, dy: -1 },
  { name: "DOWN", dx: 0, dy: 1 },
  { name: "LEFT", dx: -1, dy: 0 },
  { name: "RIGHT", dx: 1, dy: 0 },
];
const indexCache = new WeakMap();
const runnerCache = new Map();

function runShortestRouteBfs(width, height, startX, startY, targetX, targetY, forbiddenFirstDir, clearTime) {
  const cap = width * height;
  const startCell = startY * width + startX;
  const targetCell = targetY * width + targetX;
  if (startCell === targetCell) return 1;

  const visited = new Uint8Array(cap);
  const queueCell = new Int32Array(cap);
  const queueDist = new Int32Array(cap);
  let head = 0;
  let tail = 0;

  visited[startCell] = 1;
  queueCell[tail] = startCell;
  queueDist[tail] = 0;
  tail += 1;

  while (head < tail) {
    const cell = queueCell[head];
    const d = queueDist[head];
    head += 1;
    const cx = cell % width;
    const cy = (cell - cx) / width;
    const nd = d + 1;

    for (let i = 0; i < BFS_DIRS.length; i += 1) {
      const dir = BFS_DIRS[i];
      if (d === 0 && dir.name === forbiddenFirstDir) continue;
      const nx = cx + dir.dx;
      const ny = cy + dir.dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nCell = ny * width + nx;
      if (visited[nCell] === 1) continue;
      if (clearTime && nd < clearTime[nCell]) continue;
      if (nCell === targetCell) return nd;
      visited[nCell] = 1;
      queueCell[tail] = nCell;
      queueDist[tail] = nd;
      tail += 1;
    }
  }
  return null;
}

function computeOptimalSteps(state, food) {
  if (!food) return 0;
  const width = state.width;
  const height = state.height;
  const cap = state.capacity;
  const hx = state.xs[state.headIdx];
  const hy = state.ys[state.headIdx];
  const fx = food.x;
  const fy = food.y;
  if (hx === fx && hy === fy) return 1;

  const forbiddenFirstDir = OPPOSITE_DIRECTION[state.committedDirection];
  const clearTime = new Int32Array(cap);
  if (state.pooGrid) {
    for (let c = 0; c < cap; c += 1) {
      if (state.pooGrid[c] === 1) clearTime[c] = BLOCKED_FOREVER;
    }
  }

  const pooTailThreshold = state.enhancedGraphics
    ? Math.max(0, state.length - state.pendingPoos)
    : state.length;
  for (let i = 0; i < state.length; i += 1) {
    const slot = (state.headIdx + i) % cap;
    const cell = state.ys[slot] * width + state.xs[slot];
    clearTime[cell] = i >= pooTailThreshold ? BLOCKED_FOREVER : state.length - i;
  }

  const dynamicDist = runShortestRouteBfs(
    width,
    height,
    hx,
    hy,
    fx,
    fy,
    forbiddenFirstDir,
    clearTime
  );
  if (dynamicDist != null) return dynamicDist;

  // Fallback when snake's current coil requires looping before opening a path
  let staticClear = null;
  if (state.pooGrid) {
    staticClear = new Int32Array(cap);
    for (let c = 0; c < cap; c += 1) {
      if (state.pooGrid[c] === 1) staticClear[c] = BLOCKED_FOREVER;
    }
  }
  const staticDist = runShortestRouteBfs(
    width,
    height,
    hx,
    hy,
    fx,
    fy,
    forbiddenFirstDir,
    staticClear
  );
  if (staticDist != null) return staticDist;

  return Math.max(1, Math.abs(fx - hx) + Math.abs(fy - hy));
}

function createInitialSimState(dims, mode = {}) {
  const width = dims.width;
  const height = dims.height;
  const capacity = width * height;
  const xs = new Int16Array(capacity);
  const ys = new Int16Array(capacity);
  const occupied = new Uint8Array(capacity);
  const startX = Math.floor(width / 2);
  const startY = Math.floor(height / 2);
  const isAdvanced = Boolean(mode && mode.advanced);
  const isEnhanced = Boolean(mode && mode.enhancedGraphics);

  xs[0] = startX;
  ys[0] = startY;
  occupied[startY * width + startX] = 1;
  xs[1] = startX - 1;
  ys[1] = startY;
  occupied[startY * width + (startX - 1)] = 1;
  xs[2] = startX - 2;
  ys[2] = startY;
  occupied[startY * width + (startX - 2)] = 1;

  return {
    width,
    height,
    capacity,
    xs,
    ys,
    occupied,
    headIdx: 0,
    length: 3,
    activeDir: "RIGHT",
    committedDirection: "RIGHT",
    eatenCount: 0,
    eatTicks: [],
    tick: 0,
    status: null,
    derivedReason: "",
    firstMissingFoodTick: null,
    advanced: isAdvanced,
    enhancedGraphics: isEnhanced,
    score: 0,
    legStartTick: 0,
    legOptimalSteps: null,
    lastAwardedPoints: 0,
    lastOptimalSteps: null,
    lastActualSteps: null,
    bulges: [],
    pendingPoos: 0,
    pooGrid: isEnhanced ? new Uint8Array(capacity) : null,
    poos: [],
  };
}

function cloneSimState(s) {
  return {
    width: s.width,
    height: s.height,
    capacity: s.capacity,
    xs: new Int16Array(s.xs),
    ys: new Int16Array(s.ys),
    occupied: new Uint8Array(s.occupied),
    headIdx: s.headIdx,
    length: s.length,
    activeDir: s.activeDir,
    committedDirection: s.committedDirection,
    eatenCount: s.eatenCount,
    eatTicks: s.eatTicks.slice(),
    tick: s.tick,
    status: s.status,
    derivedReason: s.derivedReason,
    firstMissingFoodTick: s.firstMissingFoodTick,
    advanced: s.advanced,
    enhancedGraphics: s.enhancedGraphics,
    score: s.score,
    legStartTick: s.legStartTick,
    legOptimalSteps: s.legOptimalSteps,
    lastAwardedPoints: s.lastAwardedPoints,
    lastOptimalSteps: s.lastOptimalSteps,
    lastActualSteps: s.lastActualSteps,
    bulges: s.bulges.map((b) => ({ x: b.x, y: b.y, eatTick: b.eatTick })),
    pendingPoos: s.pendingPoos,
    pooGrid: s.pooGrid ? new Uint8Array(s.pooGrid) : null,
    poos: s.poos.map((p) => ({ x: p.x, y: p.y, tick: p.tick })),
  };
}

function extractSegments(state) {
  const out = new Array(state.length);
  const cap = state.capacity;
  for (let i = 0; i < state.length; i += 1) {
    const slot = (state.headIdx + i) % cap;
    out[i] = { x: state.xs[slot], y: state.ys[slot] };
  }
  return out;
}

function advanceSimState(state, turnsByTick, foodSpawns, targetTick, checkpoints = null) {
  const cap = state.capacity;
  const width = state.width;
  const height = state.height;

  while (state.tick < targetTick && state.status !== "Game Over") {
    const t = state.tick;
    if (turnsByTick.has(t)) {
      state.activeDir = turnsByTick.get(t);
    }
    state.committedDirection = state.activeDir;

    const activeFood = foodSpawns[state.eatenCount] || null;
    if (!activeFood && state.firstMissingFoodTick === null) {
      state.firstMissingFoodTick = t;
    }
    if (state.advanced && activeFood && state.legOptimalSteps === null) {
      state.legOptimalSteps = computeOptimalSteps(state, activeFood);
    }

    const delta = DIRECTION_DELTAS[state.activeDir];
    const nextX = state.xs[state.headIdx] + delta.dx;
    const nextY = state.ys[state.headIdx] + delta.dy;

    if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) {
      state.status = "Game Over";
      state.derivedReason = "Hit Wall";
      state.tick = t + 1;
      break;
    }

    const didEat = Boolean(activeFood && nextX === activeFood.x && nextY === activeFood.y);
    const tailSlot = (state.headIdx + state.length - 1) % cap;
    const tailX = state.xs[tailSlot];
    const tailY = state.ys[tailSlot];
    const nextCellIdx = nextY * width + nextX;

    if (state.enhancedGraphics && state.pooGrid && state.pooGrid[nextCellIdx] === 1) {
      state.status = "Game Over";
      state.derivedReason = "Hit Poo";
      state.tick = t + 1;
      break;
    }

    if (state.occupied[nextCellIdx] === 1) {
      const isVacatingTail = !didEat && nextX === tailX && nextY === tailY;
      if (!isVacatingTail) {
        state.status = "Game Over";
        state.derivedReason = "Hit Self";
        state.tick = t + 1;
        break;
      }
      if (state.enhancedGraphics && state.pendingPoos > 0) {
        state.status = "Game Over";
        state.derivedReason = "Hit Poo";
        state.tick = t + 1;
        break;
      }
    }

    if (!didEat) {
      const tailCellIdx = tailY * width + tailX;
      state.occupied[tailCellIdx] = 0;
      if (state.enhancedGraphics && state.pendingPoos > 0) {
        state.pendingPoos -= 1;
        state.pooGrid[tailCellIdx] = 1;
        state.poos.push({ x: tailX, y: tailY, tick: t + 1 });
      }
    }

    const newHead = state.headIdx === 0 ? cap - 1 : state.headIdx - 1;
    state.xs[newHead] = nextX;
    state.ys[newHead] = nextY;
    state.occupied[nextCellIdx] = 1;
    state.headIdx = newHead;

    if (didEat) {
      const eatTick = t + 1;
      state.length += 1;
      state.eatenCount += 1;
      state.eatTicks.push(eatTick);

      if (state.advanced) {
        const actualSteps = Math.max(1, eatTick - state.legStartTick);
        const optimalSteps =
          state.legOptimalSteps != null ? state.legOptimalSteps : actualSteps;
        const efficiency = Math.min(1, optimalSteps / actualSteps);
        const pts = 10 + Math.floor(20 * efficiency);
        state.score += pts;
        state.lastAwardedPoints = pts;
        state.lastOptimalSteps = optimalSteps;
        state.lastActualSteps = actualSteps;
      } else {
        state.score += 10;
        state.lastAwardedPoints = 10;
      }
      state.legStartTick = eatTick;
      state.legOptimalSteps = null;

      if (!foodSpawns[state.eatenCount] && state.firstMissingFoodTick === null) {
        state.firstMissingFoodTick = eatTick;
      }

      if (state.enhancedGraphics) {
        if (state.pooGrid && state.poos.length > 0) {
          state.pooGrid.fill(0);
          state.poos.length = 0;
        }
        state.bulges.push({ x: nextX, y: nextY, eatTick });
        state.pendingPoos = 1;
      }
    }

    state.tick = t + 1;
    if (state.enhancedGraphics && state.bulges.length > 0) {
      const halfLen = state.length / 2;
      let writeIdx = 0;
      for (let i = 0; i < state.bulges.length; i += 1) {
        const b = state.bulges[i];
        if (state.tick - b.eatTick < halfLen) {
          state.bulges[writeIdx] = b;
          writeIdx += 1;
        }
      }
      state.bulges.length = writeIdx;
    }

    if (didEat && state.length + state.poos.length >= cap) {
      state.status = "Game Over";
      state.derivedReason = "Board Cleared";
      break;
    }

    if (
      checkpoints &&
      state.tick % CHECKPOINT_STRIDE === 0 &&
      (!checkpoints.length || checkpoints[checkpoints.length - 1].tick < state.tick)
    ) {
      checkpoints.push({ tick: state.tick, state: cloneSimState(state) });
    }
  }
  return state;
}

function simulateSteps(dims, turnsByTick, foodSpawns, targetTick, mode = {}) {
  return advanceSimState(createInitialSimState(dims, mode), turnsByTick, foodSpawns, targetTick);
}

export function formatHeadDateTime(isoTimestamp, includeMs = false) {
  const d = new Date(isoTimestamp || 0);
  if (!Number.isFinite(d.getTime())) {
    return String(isoTimestamp || "Unknown");
  }
  const pad2 = (n) => String(n).padStart(2, "0");
  const datePart = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const timePart = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  if (!includeMs) return `${datePart} ${timePart}`;
  return `${datePart} ${timePart}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}

function buildGameIndex(gameEvents) {
  const byGameId = new Map();
  const genesisByGameId = new Map();
  const genesisOrder = [];

  for (const evt of gameEvents) {
    const gid = evt && evt.data && evt.data.gameId;
    if (!gid) continue;
    if (!byGameId.has(gid)) byGameId.set(gid, []);
    byGameId.get(gid).push(evt);
    if ((evt.type === "Game Started" || evt.type === "Game Branched") && !genesisByGameId.has(gid)) {
      genesisByGameId.set(gid, evt);
      genesisOrder.push(gid);
    }
  }

  return { byGameId, genesisByGameId, genesisOrder };
}

function resolveAncestryChain(targetGid, genesisByGameId) {
  const chain = [];
  const visited = new Set();
  let curId = targetGid;

  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const genesisEvt = genesisByGameId.get(curId);
    if (!genesisEvt) break;
    chain.push({ gameId: curId, genesisEvt });
    if (genesisEvt.type === "Game Started") {
      curId = null;
      break;
    }
    curId = genesisEvt.data ? genesisEvt.data.parentGameId : null;
  }

  chain.reverse();
  if (!chain.length || chain[0].genesisEvt.type !== "Game Started") {
    return null;
  }
  return chain;
}

function getIndexedEvents(gameEvents, bypassCache = false) {
  if (!bypassCache) {
    const len = gameEvents.length;
    const lastEvt = len > 0 ? gameEvents[len - 1] : null;
    const cached = indexCache.get(gameEvents);
    if (cached && cached.len === len && cached.lastEvt === lastEvt) {
      return cached;
    }
    const index = buildGameIndex(gameEvents);
    const entry = {
      len,
      lastEvt,
      index,
      resolvedTimelines: new Map(),
    };
    indexCache.set(gameEvents, entry);
    return entry;
  }
  return {
    len: gameEvents.length,
    lastEvt: null,
    index: buildGameIndex(gameEvents),
    resolvedTimelines: new Map(),
  };
}

function resolveTimeline(indexed, gid, bypassCache = false) {
  if (!bypassCache && indexed.resolvedTimelines.has(gid)) {
    return indexed.resolvedTimelines.get(gid);
  }
  const { byGameId, genesisByGameId } = indexed.index;
  const chain = resolveAncestryChain(gid, genesisByGameId);
  if (!chain) return null;

  const rootEvt = chain[0].genesisEvt;
  const leafEvt = chain[chain.length - 1].genesisEvt;
  const dims = parseGridSize(rootEvt.data.gridSize) || { width: 20, height: 20 };
  const tickMs = SPEED_TICK_MS[rootEvt.data.speed] || 140;
  const startedAtMs = Date.parse(rootEvt.timestamp) || 0;
  const advanced = Boolean(rootEvt.data.advanced);
  const enhancedGraphics = Boolean(rootEvt.data.enhancedGraphics);
  const rawSpecies = rootEvt.data.species;
  const species = enhancedGraphics
    ? SNAKE_SPECIES[rawSpecies]
      ? rawSpecies
      : DEFAULT_SPECIES_ID
    : null;
  const mode = { advanced, enhancedGraphics };

  const turnsByTick = new Map();
  let foodSpawns = [];
  let maxEventTick = 0;
  let pausedTick = null;
  let activeBaseTick = 0;
  let activeSinceMs = startedAtMs;

  for (let i = 0; i < chain.length; i += 1) {
    const seg = chain[i];
    if (i > 0) {
      const forkTick = Math.max(0, Number(seg.genesisEvt.data.branchTick) || 0);
      const snap = simulateSteps(dims, turnsByTick, foodSpawns, forkTick, mode);
      for (const k of [...turnsByTick.keys()]) {
        if (k >= forkTick) turnsByTick.delete(k);
      }
      foodSpawns = foodSpawns.slice(0, snap.eatenCount + 1);
      pausedTick = null;
      activeBaseTick = forkTick;
      maxEventTick = forkTick;
      const branchedMs = Date.parse(seg.genesisEvt.timestamp);
      if (Number.isFinite(branchedMs)) {
        activeSinceMs = branchedMs;
      }
    }

    const segEvents = byGameId.get(seg.gameId) || [];
    for (const evt of segEvents) {
      const t = evt.data && evt.data.tick != null ? Number(evt.data.tick) : null;
      if (evt.type === "Food Spawned") {
        foodSpawns.push({ x: Number(evt.data.foodX), y: Number(evt.data.foodY) });
      } else if (evt.type === "Direction Changed" && t != null) {
        if (t > maxEventTick) maxEventTick = t;
        turnsByTick.set(t, evt.data.direction);
      } else if (evt.type === "Game Paused" && t != null) {
        if (t > maxEventTick) maxEventTick = t;
        pausedTick = t;
        activeBaseTick = t;
      } else if (evt.type === "Game Resumed") {
        pausedTick = null;
        const resumedMs = Date.parse(evt.timestamp);
        if (Number.isFinite(resumedMs)) {
          activeSinceMs = resumedMs;
        }
      }
    }
  }

  const sig = `${chain[0].gameId}|${gid}|${dims.width}x${dims.height}|${rootEvt.data.speed}|${advanced ? 1 : 0}|${enhancedGraphics ? 1 : 0}|${startedAtMs}|${activeBaseTick}|${activeSinceMs}|${pausedTick ?? ""}|${chain.length}`;
  const timeline = {
    gid,
    sig,
    chain,
    rootEvt,
    leafEvt,
    dims,
    tickMs,
    mode,
    species,
    turnsByTick,
    foodSpawns,
    maxEventTick,
    pausedTick,
    activeBaseTick,
    activeSinceMs,
  };
  if (!bypassCache) {
    indexed.resolvedTimelines.set(gid, timeline);
  }
  return timeline;
}

function getRunnerStateAtTick(timeline, targetTick, bypassCache = false) {
  if (bypassCache) {
    return simulateSteps(
      timeline.dims,
      timeline.turnsByTick,
      timeline.foodSpawns,
      targetTick,
      timeline.mode
    );
  }

  let runner = runnerCache.get(timeline.gid);
  if (!runner || runner.sig !== timeline.sig) {
    runner = {
      sig: timeline.sig,
      turnsByTick: new Map(timeline.turnsByTick),
      foodSpawns: timeline.foodSpawns.slice(),
      checkpoints: [],
      headState: createInitialSimState(timeline.dims, timeline.mode),
      scrubState: null,
    };
  } else {
    let validUpToTick = Infinity;
    for (const [k, v] of runner.turnsByTick) {
      if (timeline.turnsByTick.get(k) !== v && k < validUpToTick) {
        validUpToTick = k;
      }
    }
    for (const [k, v] of timeline.turnsByTick) {
      if (runner.turnsByTick.get(k) !== v && k < validUpToTick) {
        validUpToTick = k;
      }
    }

    const prevFood = runner.foodSpawns;
    const nextFood = timeline.foodSpawns;
    if (nextFood.length < prevFood.length) {
      validUpToTick = 0;
    } else {
      for (let i = 0; i < prevFood.length; i += 1) {
        if (prevFood[i].x !== nextFood[i].x || prevFood[i].y !== nextFood[i].y) {
          validUpToTick = 0;
          break;
        }
      }
      if (nextFood.length > prevFood.length && runner.headState.firstMissingFoodTick != null) {
        validUpToTick = Math.min(validUpToTick, runner.headState.firstMissingFoodTick);
      }
    }

    runner.turnsByTick = new Map(timeline.turnsByTick);
    runner.foodSpawns = timeline.foodSpawns.slice();

    if (validUpToTick < runner.headState.tick) {
      let restoreIdx = -1;
      for (let i = runner.checkpoints.length - 1; i >= 0; i -= 1) {
        if (runner.checkpoints[i].tick <= validUpToTick) {
          restoreIdx = i;
          break;
        }
      }
      if (restoreIdx >= 0) {
        runner.headState = cloneSimState(runner.checkpoints[restoreIdx].state);
        runner.checkpoints.length = restoreIdx + 1;
      } else {
        runner.headState = createInitialSimState(timeline.dims, timeline.mode);
        runner.checkpoints.length = 0;
      }
      runner.scrubState = null;
    } else if (
      runner.headState.firstMissingFoodTick != null &&
      runner.foodSpawns[runner.headState.eatenCount]
    ) {
      runner.headState.firstMissingFoodTick = null;
    }
  }

  runnerCache.delete(timeline.gid);
  runnerCache.set(timeline.gid, runner);
  if (runnerCache.size > MAX_RUNNER_CACHE_ENTRIES) {
    runnerCache.delete(runnerCache.keys().next().value);
  }

  if (targetTick >= runner.headState.tick || runner.headState.status === "Game Over") {
    if (targetTick >= runner.headState.tick) {
      advanceSimState(
        runner.headState,
        runner.turnsByTick,
        runner.foodSpawns,
        targetTick,
        runner.checkpoints
      );
    }
    if (targetTick >= runner.headState.tick || runner.headState.tick <= targetTick) {
      return cloneSimState(runner.headState);
    }
  }

  // Scrubbing backward (< headState.tick)
  if (
    runner.scrubState &&
    runner.scrubState.tick <= targetTick &&
    targetTick - runner.scrubState.tick < CHECKPOINT_STRIDE
  ) {
    advanceSimState(runner.scrubState, runner.turnsByTick, runner.foodSpawns, targetTick, null);
    return cloneSimState(runner.scrubState);
  }

  let baseCp = null;
  for (let i = runner.checkpoints.length - 1; i >= 0; i -= 1) {
    if (runner.checkpoints[i].tick <= targetTick) {
      baseCp = runner.checkpoints[i];
      break;
    }
  }
  const scrub = baseCp
    ? cloneSimState(baseCp.state)
    : createInitialSimState(timeline.dims, timeline.mode);
  advanceSimState(scrub, runner.turnsByTick, runner.foodSpawns, targetTick, null);
  runner.scrubState = cloneSimState(scrub);
  return scrub;
}

/**
 * SLC1.5 / SLC2.4 / SLC3.4 / SLC4.2 / SLC4.4 / SLC4.6 / SLC5.1 (RMO Game Board)
 * Pure deterministic projection over the 6 core decision EVTs:
 * Game Started, Food Spawned, Direction Changed, Game Paused, Game Resumed, Game Branched.
 * Inevitable outcomes (eating food, growth, score, wall/self/board-cleared Game Over)
 * are derived purely here without storing redundant events.
 */
export function projectGameBoard(gameEvents, targetGameId = null, opts = {}) {
  const normalizedOpts = typeof opts === "number" ? { atTick: opts } : opts || {};
  const atTick = normalizedOpts.atTick != null ? Number(normalizedOpts.atTick) : null;
  const nowMs = normalizedOpts.nowMs != null ? Number(normalizedOpts.nowMs) : null;
  const bypassCache = Boolean(normalizedOpts.bypassCache);

  const indexed = getIndexedEvents(gameEvents, bypassCache);
  const { genesisOrder } = indexed.index;
  const gid = targetGameId || (genesisOrder.length ? genesisOrder[genesisOrder.length - 1] : null);
  if (!gid) return null;

  const timeline = resolveTimeline(indexed, gid, bypassCache);
  if (!timeline) return null;

  const {
    chain,
    rootEvt,
    leafEvt,
    dims,
    tickMs,
    turnsByTick,
    foodSpawns,
    maxEventTick,
    pausedTick,
    activeBaseTick,
    activeSinceMs,
  } = timeline;

  let status;
  let targetTick;
  if (atTick != null) {
    const clampedAt = Math.max(0, atTick);
    const isPausedAtTarget = pausedTick != null && pausedTick <= clampedAt;
    targetTick = pausedTick != null ? Math.min(clampedAt, pausedTick) : clampedAt;
    status = isPausedAtTarget ? "Paused" : "Running";
  } else if (pausedTick != null) {
    targetTick = pausedTick;
    status = "Paused";
  } else if (nowMs != null) {
    targetTick = activeBaseTick + Math.max(0, Math.floor((nowMs - activeSinceMs) / tickMs));
    status = "Running";
  } else {
    targetTick = maxEventTick;
    status = "Running";
  }

  const sim = getRunnerStateAtTick(timeline, targetTick, bypassCache);
  if (sim.status === "Game Over") {
    status = "Game Over";
  }

  const finalTick = sim.tick;
  const direction =
    status === "Game Over"
      ? sim.committedDirection
      : turnsByTick.has(finalTick)
        ? turnsByTick.get(finalTick)
        : sim.committedDirection;

  const activeFood = status === "Game Over" ? null : foodSpawns[sim.eatenCount] || null;
  const length = 3 + sim.eatenCount;
  const score = sim.score;

  const board = {
    gameId: gid,
    rootGameId: chain[0].gameId,
    parentGameId: leafEvt.type === "Game Branched" ? leafEvt.data.parentGameId : null,
    branchTick: leafEvt.type === "Game Branched" ? Number(leafEvt.data.branchTick) : null,
    playerName: rootEvt.data.playerName,
    gridSize: rootEvt.data.gridSize,
    width: dims.width,
    height: dims.height,
    speed: rootEvt.data.speed,
    advanced: timeline.mode.advanced,
    enhancedGraphics: timeline.mode.enhancedGraphics,
    species: timeline.species,
    tickMs,
    tick: finalTick,
    activeBaseTick,
    activeSinceMs,
    direction,
    committedDirection: sim.committedDirection,
    headX: sim.xs[sim.headIdx],
    headY: sim.ys[sim.headIdx],
    length,
    foodX: activeFood ? activeFood.x : null,
    foodY: activeFood ? activeFood.y : null,
    food: activeFood ? formatCoord(activeFood.x, activeFood.y) : "",
    foodSpawnCount: foodSpawns.length,
    eatenCount: sim.eatenCount,
    score,
    lastAwardedPoints: sim.lastAwardedPoints,
    lastOptimalSteps: sim.lastOptimalSteps,
    lastActualSteps: sim.lastActualSteps,
    bulges: sim.bulges.map((b) => ({
      x: b.x,
      y: b.y,
      eatTick: b.eatTick,
      segIdx: finalTick - b.eatTick,
    })),
    poos: sim.poos.map((p) => ({ x: p.x, y: p.y, tick: p.tick })),
    status,
    reason: status === "Game Over" ? sim.derivedReason : "",
  };

  let cachedSegments = null;
  let cachedBody = null;
  Object.defineProperty(board, "bodySegments", {
    enumerable: true,
    get() {
      if (!cachedSegments) cachedSegments = extractSegments(sim);
      return cachedSegments;
    },
  });
  Object.defineProperty(board, "body", {
    enumerable: true,
    get() {
      if (cachedBody === null) cachedBody = formatBody(board.bodySegments);
      return cachedBody;
    },
  });

  return board;
}

/**
 * SLC4.6 (RMO History Heads)
 * Returns all branch heads sharing the root history of targetGameId,
 * each named strictly by local date & time (with milliseconds only on second-level ties).
 */
export function projectHistoryHeads(gameEvents, targetGameId = null, { nowMs = null } = {}) {
  const indexed = getIndexedEvents(gameEvents, false);
  const { byGameId, genesisByGameId, genesisOrder } = indexed.index;
  const resolvedTarget =
    targetGameId || (genesisOrder.length ? genesisOrder[genesisOrder.length - 1] : null);
  if (!resolvedTarget) return { rootGameId: null, heads: [] };

  const targetChain = resolveAncestryChain(resolvedTarget, genesisByGameId);
  if (!targetChain) return { rootGameId: null, heads: [] };
  const rootGameId = targetChain[0].gameId;

  const rawHeads = [];
  const secCounts = new Map();

  for (const gid of genesisOrder) {
    const chain = resolveAncestryChain(gid, genesisByGameId);
    if (!chain || chain[0].gameId !== rootGameId) continue;
    const board = projectGameBoard(gameEvents, gid, { nowMs });
    if (!board) continue;
    const genesis = chain[chain.length - 1].genesisEvt;
    const evts = byGameId.get(gid) || [];
    const lastEvt = evts.length ? evts[evts.length - 1] : genesis;
    const headAt = lastEvt.timestamp || genesis.timestamp;
    const baseName = formatHeadDateTime(headAt, false);
    secCounts.set(baseName, (secCounts.get(baseName) || 0) + 1);
    rawHeads.push({
      gameId: gid,
      createdAt: genesis.timestamp,
      headAt,
      baseName,
      parentGameId: board.parentGameId,
      branchTick: board.branchTick,
      tick: board.tick,
      score: board.score,
      status: board.status,
      isActive: gid === resolvedTarget,
    });
  }

  const heads = rawHeads.map(({ baseName, ...rest }) => ({
    ...rest,
    name: secCounts.get(baseName) > 1 ? formatHeadDateTime(rest.headAt, true) : baseName,
  }));

  return { rootGameId, heads };
}

/**
 * Projects the surviving events along targetGameId's active timeline (from root Game Started
 * through any parent Game Branched cuts down to targetGameId), resolving the exact tick for
 * every core EVT including derived ticks on 3NF Food Spawned and Game Resumed events.
 */
export function projectTimelineEvents(gameEvents, targetGameId = null, opts = {}) {
  const bypassCache = Boolean(opts && opts.bypassCache);
  const indexed = getIndexedEvents(gameEvents, bypassCache);
  const { byGameId, genesisOrder } = indexed.index;
  const gid = targetGameId || (genesisOrder.length ? genesisOrder[genesisOrder.length - 1] : null);
  if (!gid) return { events: [], byId: new Map() };

  const timeline = resolveTimeline(indexed, gid, bypassCache);
  const board = projectGameBoard(gameEvents, gid, opts);
  if (!timeline || !board) return { events: [], byId: new Map() };

  const sim = getRunnerStateAtTick(timeline, board.tick, bypassCache);
  const { chain, dims } = timeline;

  const activeTurns = new Map();
  let activeFoods = [];
  let surviving = [];

  for (let i = 0; i < chain.length; i += 1) {
    const seg = chain[i];
    const isInherited = i < chain.length - 1;
    const childBranchTick = isInherited
      ? Math.max(0, Number(chain[i + 1].genesisEvt.data.branchTick) || 0)
      : Infinity;
    const segMinTick =
      i === 0 ? 0 : Math.max(0, Number(seg.genesisEvt.data.branchTick) || 0);
    let lastPauseTick = null;

    const segEvents = byGameId.get(seg.gameId) || [];
    for (const evt of segEvents) {
      const t = evt.data && evt.data.tick != null ? Number(evt.data.tick) : null;
      if (evt.type === "Game Started") {
        surviving.push({ evt, kind: "start", tick: 0, isInherited });
      } else if (evt.type === "Game Branched") {
        surviving.push({
          evt,
          kind: "branch",
          tick: Math.max(0, Number(evt.data.branchTick) || 0),
          isInherited,
        });
      } else if (evt.type === "Food Spawned") {
        const spawnIdx = activeFoods.length;
        activeFoods.push({ x: Number(evt.data.foodX), y: Number(evt.data.foodY) });
        const eatTick = spawnIdx === 0 ? 0 : sim.eatTicks[spawnIdx - 1];
        const derivedTick = eatTick != null ? eatTick : board.tick;
        surviving.push({
          evt,
          kind: "food",
          spawnIdx,
          tick: derivedTick,
          isInherited,
        });
      } else if (evt.type === "Direction Changed" && t != null) {
        if (!isInherited || t < childBranchTick) {
          activeTurns.set(t, evt.data.direction);
          surviving.push({ evt, kind: "turn", tick: t, isInherited });
        }
      } else if (!isInherited && evt.type === "Game Paused" && t != null) {
        lastPauseTick = t;
        surviving.push({ evt, kind: "pause", tick: t, isInherited: false });
      } else if (!isInherited && evt.type === "Game Resumed") {
        surviving.push({
          evt,
          kind: "resume",
          tick: lastPauseTick != null ? lastPauseTick : segMinTick,
          isInherited: false,
        });
      }
    }

    if (isInherited) {
      const snap = simulateSteps(dims, activeTurns, activeFoods, childBranchTick, timeline.mode);
      const keepFoodCount = snap.eatenCount + 1;
      for (const k of [...activeTurns.keys()]) {
        if (k >= childBranchTick) activeTurns.delete(k);
      }
      activeFoods = activeFoods.slice(0, keepFoodCount);
      let seenFoods = 0;
      surviving = surviving.filter((entry) => {
        if (entry.kind === "food") {
          const keep = seenFoods < keepFoodCount;
          seenFoods += 1;
          return keep;
        }
        return true;
      });
    }
  }

  const events = surviving.map(({ evt, tick, isInherited }) => ({
    evt,
    tick,
    isInherited,
  }));
  const byId = new Map();
  events.forEach((entry, order) => {
    if (entry.evt && entry.evt.id) {
      byId.set(entry.evt.id, {
        tick: entry.tick,
        order,
        isInherited: entry.isInherited,
      });
    }
  });

  return { events, byId };
}

/**
 * SLC1.2 & SLC1.4 & SLC3.1 & SLC3.3 (RMO Food Spawn TODO)
 * Single-SVC projection deriving whether the current apple was inevitably reached.
 */
export function projectFoodSpawnTodo(gameEvents, targetGameId = null, opts = {}) {
  const indexed = getIndexedEvents(gameEvents, Boolean(opts && opts.bypassCache));
  const { genesisOrder } = indexed.index;
  const gameIds = targetGameId
    ? genesisOrder.includes(targetGameId)
      ? [targetGameId]
      : []
    : genesisOrder;

  const items = [];
  for (const gid of gameIds) {
    const board = projectGameBoard(gameEvents, gid, opts);
    if (!board) continue;
    let status = "Spawned";
    if (board.status === "Game Over") {
      status = "Ended";
    } else if (board.foodSpawnCount <= board.eatenCount) {
      status = "Needs Food";
    }
    const occupiedCells =
      board.poos && board.poos.length > 0
        ? [...board.bodySegments, ...board.poos]
        : board.bodySegments;
    items.push({
      gameId: gid,
      gridSize: board.gridSize,
      width: board.width,
      height: board.height,
      occupiedCells,
      tick: board.tick,
      status,
    });
  }

  if (targetGameId) return items[0] || null;
  return items.filter((item) => item.status === "Needs Food");
}

/**
 * SLC1.2-1.3 & SLC3.1-3.2 (PRO Food Spawner -> COM Spawn Food -> EVT Food Spawned)
 * Pure 3NF external RNG fact: emits only { gameId, foodX, foodY }.
 */
export function runFoodSpawner(
  gameStore,
  { gameId = null, atTick = null, nowMs = null, rng = Math.random, slc = "1.3" } = {}
) {
  const events = gameStore.getEvents();
  const opts = { atTick, nowMs };
  const todos = gameId
    ? [projectFoodSpawnTodo(events, gameId, opts)].filter((t) => t && t.status === "Needs Food")
    : projectFoodSpawnTodo(events, null, opts);

  const emitted = [];
  for (const todo of todos) {
    const occupied = new Set(todo.occupiedCells.map((s) => `${s.x},${s.y}`));
    const freeCells = [];
    for (let y = 0; y < todo.height; y += 1) {
      for (let x = 0; x < todo.width; x += 1) {
        if (!occupied.has(`${x},${y}`)) {
          freeCells.push({ x, y });
        }
      }
    }
    if (freeCells.length === 0) continue;
    const idx = Math.min(freeCells.length - 1, Math.floor(rng() * freeCells.length));
    const chosen = freeCells[idx];
    emitted.push(
      gameStore.append(
        "Food Spawned",
        {
          gameId: todo.gameId,
          foodX: chosen.x,
          foodY: chosen.y,
        },
        { slc, command: "Spawn Food" }
      )
    );
  }
  return emitted;
}
