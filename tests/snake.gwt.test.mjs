import test from "node:test";
import assert from "node:assert/strict";

import { DomainError, EventStore } from "../src/event-store.js";
import {
  formatHeadDateTime,
  projectFoodSpawnTodo,
  projectGameBoard,
  projectHistoryHeads,
  projectTimelineEvents,
  runFoodSpawner,
  startGame,
} from "../src/slices/wfl1-start-game.js";
import { changeDirection } from "../src/slices/wfl2-steer-snake.js";
import { syncFoodOnTick } from "../src/slices/wfl3-move-and-eat.js";
import { branchGame, pauseGame, resumeGame } from "../src/slices/wfl4-pause-resume.js";
import { projectLeaderboard } from "../src/slices/wfl5-end-and-score.js";
import { GamepadController } from "../src/gamepad.js";
import { SwipeRecognizer, TouchHoldRepeater } from "../src/touch.js";
import { SNAKE_SPECIES, SNAKE_SPECIES_LIST, getSpeciesInfo } from "../src/species.js";

function makeQueueRng(values) {
  let idx = 0;
  return () => {
    const v = values[Math.min(idx, values.length - 1)];
    idx += 1;
    return v;
  };
}

const VALID_GAME_EVENTS = new Set([
  "Game Started",
  "Food Spawned",
  "Direction Changed",
  "Game Paused",
  "Game Resumed",
  "Game Branched",
]);

const FORBIDDEN_DERIVED_KEYS = [
  "headX",
  "headY",
  "body",
  "length",
  "points",
  "finalScore",
  "tickMs",
  "reason",
];

function assertAllGameEventsArePureDecisions(events) {
  for (const evt of events) {
    assert.ok(
      VALID_GAME_EVENTS.has(evt.type),
      `Unexpected event type '${evt.type}' — only the 6 core decision/external EVTs are allowed`
    );
    for (const k of FORBIDDEN_DERIVED_KEYS) {
      assert.equal(
        Object.prototype.hasOwnProperty.call(evt.data, k),
        false,
        `Event '${evt.type}' must not carry derived property '${k}'`
      );
    }
    if (evt.type === "Game Started") {
      assert.deepEqual(Object.keys(evt.data).sort(), ["gameId", "gridSize", "playerName", "speed"]);
    }
    if (evt.type === "Game Resumed") {
      assert.deepEqual(Object.keys(evt.data), ["gameId"]);
    }
    if (evt.type === "Game Branched") {
      assert.deepEqual(Object.keys(evt.data).sort(), ["branchTick", "gameId", "parentGameId"]);
    }
  }
}

test("Pure-Decision 5x5 EMD replay (SLC1.1 -> SLC5.2): only 5 core EVTs, all consumption & Game Over derived", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const rng = makeQueueRng([19.5 / 22, 9.5 / 21]);
  const t0 = 1_700_000_000_000;

  // SLC1.1 Start Game -> EVT Game Started { gameId, playerName, gridSize, speed }
  const started = startGame(gameStore, {
    gameId: "G-1",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  assert.deepEqual(started.data, {
    gameId: "G-1",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
  });

  // SLC1.2-1.4 PRO Food Spawner -> Food Spawned at (2,4)
  assert.equal(projectFoodSpawnTodo(gameStore.getEvents(), "G-1", { atTick: 0 }).status, "Needs Food");
  const spawn1 = runFoodSpawner(gameStore, { gameId: "G-1", atTick: 0, rng });
  assert.deepEqual(spawn1[0].data, { gameId: "G-1", foodX: 2, foodY: 4 });
  assert.equal(projectFoodSpawnTodo(gameStore.getEvents(), "G-1", { atTick: 0 }).status, "Spawned");

  // SLC1.5 RMO Game Board at tick 0
  let board = projectGameBoard(gameStore.getEvents(), "G-1", { atTick: 0 });
  assert.equal(board.body, "(2,2);(1,2);(0,2)");
  assert.equal(board.length, 3);
  assert.equal(board.direction, "RIGHT");
  assert.equal(board.food, "(2,4)");
  assert.equal(board.score, 0);

  // SLC2.1-2.2 ERR Reversal Not Allowed (RIGHT -> LEFT)
  assert.throws(
    () => changeDirection(gameStore, { gameId: "G-1", tick: 0, direction: "LEFT" }),
    (err) => err instanceof DomainError && err.title === "Reversal Not Allowed"
  );

  // SLC2.3-2.4 Valid turn DOWN at tick 0
  const turned = changeDirection(gameStore, { gameId: "G-1", tick: 0, direction: "DOWN" });
  assert.deepEqual(turned.data, { gameId: "G-1", tick: 0, direction: "DOWN" });

  // Tick 1: normal step emits ZERO events; RMO derives (2,3);(2,2);(1,2)
  assert.deepEqual(syncFoodOnTick(gameStore, { gameId: "G-1", atTick: 1, rng }), []);
  board = projectGameBoard(gameStore.getEvents(), "G-1", { atTick: 1 });
  assert.equal(board.body, "(2,3);(2,2);(1,2)");
  assert.equal(board.length, 3);

  // SLC3.1-3.4 Tick 2: inevitable apple reach at (2,4) -> NO Food Eaten EVT! Only PRO Food Spawner emits Food Spawned (4,1)
  const spawn2 = syncFoodOnTick(gameStore, { gameId: "G-1", atTick: 2, rng });
  assert.equal(spawn2.length, 1);
  assert.equal(spawn2[0].type, "Food Spawned");
  assert.deepEqual(spawn2[0].data, { gameId: "G-1", foodX: 4, foodY: 1 });

  board = projectGameBoard(gameStore.getEvents(), "G-1", { atTick: 2 });
  assert.equal(board.body, "(2,4);(2,3);(2,2);(1,2)");
  assert.equal(board.length, 4);
  assert.equal(board.score, 10);
  assert.equal(board.food, "(4,1)");

  // SLC4.1-4.4 Pause at tick 2 -> stays Paused even 60s later -> Resume preserves tick=2
  const paused = pauseGame(gameStore, { gameId: "G-1", tick: 2 });
  assert.deepEqual(paused.data, { gameId: "G-1", tick: 2 });
  board = projectGameBoard(gameStore.getEvents(), "G-1", { nowMs: t0 + 60_000 });
  assert.equal(board.status, "Paused");
  assert.equal(board.tick, 2);

  const resumeTimeMs = t0 + 60_000;
  const resumed = resumeGame(gameStore, {
    gameId: "G-1",
    timestamp: new Date(resumeTimeMs).toISOString(),
  });
  assert.deepEqual(resumed.data, { gameId: "G-1" });
  board = projectGameBoard(gameStore.getEvents(), "G-1", { nowMs: resumeTimeMs });
  assert.equal(board.status, "Running");
  assert.equal(board.tick, 2);

  // SLC5.1 Tick 3 (+140ms after resume): hits bottom wall -> NO Game Over EVT, yet RMO derives Game Over (Hit Wall) at tick 3!
  board = projectGameBoard(gameStore.getEvents(), "G-1", { nowMs: resumeTimeMs + 140 });
  assert.equal(board.status, "Game Over");
  assert.equal(board.reason, "Hit Wall");
  assert.equal(board.tick, 3);
  assert.equal(board.score, 10);
  assert.equal(board.length, 4);

  // Even 10 seconds later, tick stays clamped at 3 and no extra food spawns
  assert.deepEqual(syncFoodOnTick(gameStore, { gameId: "G-1", nowMs: resumeTimeMs + 10_000, rng }), []);
  assert.equal(projectGameBoard(gameStore.getEvents(), "G-1", { nowMs: resumeTimeMs + 10_000 }).tick, 3);

  // Enforce strict 5-EVT set across entire Game store
  assertAllGameEventsArePureDecisions(gameStore.getEvents());

  // SLC5.2 RMO Leaderboard derives Ada's finished game directly from the 5 core EVTs
  assert.deepEqual(projectLeaderboard(gameStore.getEvents(), { nowMs: resumeTimeMs + 140 }), [
    { gameId: "G-1", playerName: "Ada", score: 10, gridSize: "5x5" },
  ]);
});

test("SLC1.1 ERR Invalid Game Config for blank playerName, invalid grid, or invalid speed", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  assert.throws(
    () => startGame(gameStore, { gameId: "G-bad-1", playerName: "  ", gridSize: "5x5", speed: "Normal" }),
    (err) => err instanceof DomainError && err.title === "Invalid Game Config"
  );
  assert.throws(
    () => startGame(gameStore, { gameId: "G-bad-2", playerName: "Ada", gridSize: "4x4", speed: "Normal" }),
    (err) => err instanceof DomainError && err.title === "Invalid Game Config"
  );
  assert.throws(
    () => startGame(gameStore, { gameId: "G-bad-3", playerName: "Ada", gridSize: "5x5", speed: "Turbo" }),
    (err) => err instanceof DomainError && err.title === "Invalid Game Config"
  );
});

test("SLC2.1 Rapid double-turn reversal guard (RIGHT -> UP -> LEFT at same tick)", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  startGame(gameStore, { gameId: "G-2", playerName: "Bob", gridSize: "15x15", speed: "Normal" });
  runFoodSpawner(gameStore, { gameId: "G-2", atTick: 0, rng: () => 0 });

  changeDirection(gameStore, { gameId: "G-2", tick: 0, direction: "UP" });
  assert.throws(
    () => changeDirection(gameStore, { gameId: "G-2", tick: 0, direction: "LEFT" }),
    (err) => err instanceof DomainError && err.title === "Reversal Not Allowed"
  );
  const corrected = changeDirection(gameStore, { gameId: "G-2", tick: 0, direction: "DOWN" });
  assert.equal(corrected.data.direction, "DOWN");
  assertAllGameEventsArePureDecisions(gameStore.getEvents());
});

test("Organic Hit Self & vacating-tail step derived purely from 5 core EVTs", () => {
  const s2 = new EventStore({ serviceName: "Game" });
  startGame(s2, { gameId: "G-3", playerName: "Cy", gridSize: "5x5", speed: "Normal" });
  s2.append("Food Spawned", { gameId: "G-3", foodX: 3, foodY: 2 });
  s2.append("Food Spawned", { gameId: "G-3", foodX: 4, foodY: 2 });
  s2.append("Food Spawned", { gameId: "G-3", foodX: 0, foodY: 0 });
  // Ticks 1 & 2 eat (3,2) and (4,2) -> length 5: (4,2);(3,2);(2,2);(1,2);(0,2)
  changeDirection(s2, { gameId: "G-3", tick: 2, direction: "DOWN" });
  changeDirection(s2, { gameId: "G-3", tick: 3, direction: "LEFT" });
  changeDirection(s2, { gameId: "G-3", tick: 4, direction: "UP" });

  const overBoard = projectGameBoard(s2.getEvents(), "G-3", { atTick: 5 });
  assert.equal(overBoard.status, "Game Over");
  assert.equal(overBoard.reason, "Hit Self");
  assert.equal(overBoard.score, 20);
  assertAllGameEventsArePureDecisions(s2.getEvents());

  // Vacating tail step: eat (3,2) at tick 1 -> length 4, turn DOWN->LEFT->UP into vacating (2,2) at tick 4
  const vac = new EventStore({ serviceName: "Game" });
  startGame(vac, { gameId: "G-4", playerName: "Di", gridSize: "5x5", speed: "Normal" });
  vac.append("Food Spawned", { gameId: "G-4", foodX: 3, foodY: 2 });
  vac.append("Food Spawned", { gameId: "G-4", foodX: 0, foodY: 0 });
  changeDirection(vac, { gameId: "G-4", tick: 1, direction: "DOWN" });
  changeDirection(vac, { gameId: "G-4", tick: 2, direction: "LEFT" });
  changeDirection(vac, { gameId: "G-4", tick: 3, direction: "UP" });
  const vacBoard = projectGameBoard(vac.getEvents(), "G-4", { atTick: 4 });
  assert.equal(vacBoard.status, "Running");
  assert.equal(vacBoard.body, "(2,2);(2,3);(3,3);(3,2)");
  assertAllGameEventsArePureDecisions(vac.getEvents());
});

test("Full-board 25-cell victory derives Board Cleared with zero Food Eaten or Game Over EVTs", () => {
  const path = [
    [3, 2], [3, 3], [2, 3], [1, 3], [0, 3], [0, 4], [1, 4], [2, 4], [3, 4], [4, 4],
    [4, 3], [4, 2], [4, 1], [4, 0], [3, 0], [3, 1], [2, 1], [2, 0], [1, 0], [1, 1],
    [0, 1], [0, 0],
  ];
  const gameStore = new EventStore({ serviceName: "Game" });
  startGame(gameStore, { gameId: "G-9", playerName: "Win", gridSize: "5x5", speed: "Normal" });
  for (const [fx, fy] of path) {
    gameStore.append("Food Spawned", { gameId: "G-9", foodX: fx, foodY: fy });
  }
  let cur = [2, 2];
  let dir = "RIGHT";
  for (let i = 0; i < path.length; i += 1) {
    const [nx, ny] = path[i];
    const neededDir =
      nx > cur[0] ? "RIGHT" : nx < cur[0] ? "LEFT" : ny > cur[1] ? "DOWN" : "UP";
    if (neededDir !== dir) {
      changeDirection(gameStore, { gameId: "G-9", tick: i, direction: neededDir });
      dir = neededDir;
    }
    cur = [nx, ny];
  }
  const board = projectGameBoard(gameStore.getEvents(), "G-9", { atTick: path.length });
  assert.equal(board.status, "Game Over");
  assert.equal(board.reason, "Board Cleared");
  assert.equal(board.length, 25);
  assert.equal(board.score, 220);
  assertAllGameEventsArePureDecisions(gameStore.getEvents());
});

test("SLC5.2 RMO Leaderboard: in-progress games stay off ledger; completed games rank descending", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;

  // G-1: Ada eats (3,2) at tick 1, hits right wall at tick 3 (score 10)
  startGame(gameStore, {
    gameId: "G-1",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  gameStore.append("Food Spawned", { gameId: "G-1", foodX: 3, foodY: 2 });
  gameStore.append("Food Spawned", { gameId: "G-1", foodX: 0, foodY: 0 });

  // At t0 + 200ms (tick 1), Ada is still Running -> Leaderboard is empty
  assert.deepEqual(projectLeaderboard(gameStore.getEvents(), { nowMs: t0 + 200 }), []);

  // At t0 + 500ms (tick 3), Ada has hit wall -> enters Leaderboard with score 10
  assert.deepEqual(projectLeaderboard(gameStore.getEvents(), { nowMs: t0 + 500 }), [
    { gameId: "G-1", playerName: "Ada", score: 10, gridSize: "5x5" },
  ]);

  // G-2: Bob starts at t0 + 600ms on 20x20, eats twice at ticks 2 and 4 -> still running at t0 + 1200ms (tick 4)
  startGame(gameStore, {
    gameId: "G-2",
    playerName: "Bob",
    gridSize: "20x20",
    speed: "Normal",
    timestamp: new Date(t0 + 600).toISOString(),
  });
  gameStore.append("Food Spawned", { gameId: "G-2", foodX: 12, foodY: 10 });
  gameStore.append("Food Spawned", { gameId: "G-2", foodX: 14, foodY: 10 });
  gameStore.append("Food Spawned", { gameId: "G-2", foodX: 0, foodY: 0 });

  assert.deepEqual(projectLeaderboard(gameStore.getEvents(), { nowMs: t0 + 1200 }), [
    { gameId: "G-1", playerName: "Ada", score: 10, gridSize: "5x5" },
  ]);

  // By t0 + 3000ms (tick 17), Bob has hit the right wall -> Bob (20) ranks above Ada (10)
  assert.deepEqual(projectLeaderboard(gameStore.getEvents(), { nowMs: t0 + 3000 }), [
    { gameId: "G-2", playerName: "Bob", score: 20, gridSize: "20x20" },
    { gameId: "G-1", playerName: "Ada", score: 10, gridSize: "5x5" },
  ]);
  assertAllGameEventsArePureDecisions(gameStore.getEvents());
});

test("History scrubber replays ticks read-only and branching creates a new timeline while preserving original", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;
  startGame(gameStore, {
    gameId: "G-parent",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  gameStore.append("Food Spawned", { gameId: "G-parent", foodX: 3, foodY: 2 }, { timestamp: new Date(t0).toISOString() });
  gameStore.append("Food Spawned", { gameId: "G-parent", foodX: 4, foodY: 4 }, { timestamp: new Date(t0 + 140).toISOString() });
  changeDirection(gameStore, { gameId: "G-parent", tick: 1, direction: "DOWN" });

  // Original timeline hits wall at tick 4 (score 10)
  const overTime = t0 + 560;
  const overBoard = projectGameBoard(gameStore.getEvents(), "G-parent", { nowMs: overTime });
  assert.equal(overBoard.status, "Game Over");
  assert.equal(overBoard.reason, "Hit Wall");
  assert.equal(overBoard.tick, 4);
  assert.equal(overBoard.score, 10);

  // 1. Scrubbing across ticks 0..4 emits ZERO events
  const beforeCount = gameStore.getEvents().length;
  const scrub2 = projectGameBoard(gameStore.getEvents(), "G-parent", { atTick: 2 });
  assert.equal(gameStore.getEvents().length, beforeCount);
  assert.equal(scrub2.body, "(3,3);(3,2);(2,2);(1,2)");
  assert.equal(scrub2.status, "Running");

  // 2. Branch from tick 2 -> creates new timeline G-branch while G-parent stays intact at Game Over!
  const branchTime = overTime + 2000;
  const branched = branchGame(gameStore, {
    gameId: "G-branch",
    parentGameId: "G-parent",
    branchTick: 2,
    nowMs: overTime,
    timestamp: new Date(branchTime).toISOString(),
  });
  assert.deepEqual(branched.data, {
    gameId: "G-branch",
    parentGameId: "G-parent",
    branchTick: 2,
  });

  // Parent remains Game Over (score 10) on leaderboard
  const parentAfterBranch = projectGameBoard(gameStore.getEvents(), "G-parent", { nowMs: branchTime });
  assert.equal(parentAfterBranch.status, "Game Over");
  assert.equal(parentAfterBranch.score, 10);

  // Branch continues at tick 2, turns RIGHT -> DOWN -> eats (4,4) -> hits wall at tick 5 (score 20)
  changeDirection(gameStore, { gameId: "G-branch", tick: 2, direction: "RIGHT" });
  changeDirection(gameStore, { gameId: "G-branch", tick: 3, direction: "DOWN" });
  const branchAt4 = projectGameBoard(gameStore.getEvents(), "G-branch", { nowMs: branchTime + 280 });
  assert.equal(branchAt4.status, "Running");
  assert.equal(branchAt4.body, "(4,4);(4,3);(3,3);(3,2);(2,2)");
  assert.equal(branchAt4.length, 5);
  assert.equal(branchAt4.score, 20);

  // Once branch also reaches Game Over (tick 5), BOTH heads appear on Leaderboard!
  assert.deepEqual(projectLeaderboard(gameStore.getEvents(), { nowMs: branchTime + 420 }), [
    { gameId: "G-branch", playerName: "Ada", score: 20, gridSize: "5x5" },
    { gameId: "G-parent", playerName: "Ada", score: 10, gridSize: "5x5" },
  ]);
  assertAllGameEventsArePureDecisions(gameStore.getEvents());
});

test("Multi-level branching discards abandoned parent turns and future food spawns", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;
  startGame(gameStore, {
    gameId: "G-root",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  // Spawn (2,4), turn DOWN at tick 0 -> eats (2,4) at tick 2 and spawns (4,1)
  gameStore.append("Food Spawned", { gameId: "G-root", foodX: 2, foodY: 4 }, { timestamp: new Date(t0).toISOString() });
  changeDirection(gameStore, { gameId: "G-root", tick: 0, direction: "DOWN" });
  syncFoodOnTick(gameStore, { gameId: "G-root", atTick: 2, rng: () => 0 });

  // First child branch at tick 2 -> turns LEFT
  const tB1 = t0 + 5000;
  branchGame(gameStore, {
    gameId: "G-b1",
    parentGameId: "G-root",
    branchTick: 2,
    nowMs: t0 + 280,
    timestamp: new Date(tB1).toISOString(),
  });
  changeDirection(gameStore, { gameId: "G-b1", tick: 2, direction: "LEFT" });

  // Grandchild branch from G-b1 at tick 0 -> discards BOTH G-root turn DOWN@0 AND second apple (4,1)
  const tB2 = tB1 + 5000;
  branchGame(gameStore, {
    gameId: "G-b2",
    parentGameId: "G-b1",
    branchTick: 0,
    nowMs: tB1,
    timestamp: new Date(tB2).toISOString(),
  });

  const childBoard = projectGameBoard(gameStore.getEvents(), "G-b2", { nowMs: tB2 });
  assert.equal(childBoard.tick, 0);
  assert.equal(childBoard.direction, "RIGHT");
  assert.equal(childBoard.food, "(2,4)");
  assert.equal(childBoard.score, 0);

  // Turn DOWN again -> eats (2,4) at tick 2 and PRO Food Spawner spawns a fresh replacement apple for G-b2
  changeDirection(gameStore, { gameId: "G-b2", tick: 0, direction: "DOWN" });
  const freshSpawn = syncFoodOnTick(gameStore, {
    gameId: "G-b2",
    nowMs: tB2 + 280,
    rng: () => 0.9,
  });
  assert.equal(freshSpawn.length, 1);
  assert.equal(freshSpawn[0].data.gameId, "G-b2");
  assertAllGameEventsArePureDecisions(gameStore.getEvents());
});

test("SLC4.6 RMO History Heads names heads strictly by date and time (with ms tie-breaker)", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_125;
  const tSameSec = 1_700_000_000_650;
  const tLaterSec = 1_700_000_005_000;

  startGame(gameStore, {
    gameId: "G-h1",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  gameStore.append("Food Spawned", { gameId: "G-h1", foodX: 0, foodY: 0 }, { timestamp: new Date(t0).toISOString() });

  // Branch within the same second -> collides on YYYY-MM-DD HH:MM:SS, so .SSS is shown for both colliding heads
  branchGame(gameStore, {
    gameId: "G-h2",
    parentGameId: "G-h1",
    branchTick: 0,
    nowMs: tSameSec,
    timestamp: new Date(tSameSec).toISOString(),
  });

  // Branch 5 seconds later -> unique second, clean YYYY-MM-DD HH:MM:SS format
  branchGame(gameStore, {
    gameId: "G-h3",
    parentGameId: "G-h1",
    branchTick: 1,
    nowMs: tLaterSec,
    timestamp: new Date(tLaterSec).toISOString(),
  });

  const { rootGameId, heads } = projectHistoryHeads(gameStore.getEvents(), "G-h2", { nowMs: tLaterSec });
  assert.equal(rootGameId, "G-h1");
  assert.equal(heads.length, 3);
  assert.equal(heads[0].name, formatHeadDateTime(new Date(t0).toISOString(), true));
  assert.equal(heads[1].name, formatHeadDateTime(new Date(tSameSec).toISOString(), true));
  assert.equal(heads[2].name, formatHeadDateTime(new Date(tLaterSec).toISOString(), false));
  assert.equal(heads[1].isActive, true);
  assert.equal(heads[2].parentGameId, "G-h1");
  assert.equal(heads[2].branchTick, 1);
  assert.equal(heads[0].status, "Game Over");
});

test("SLC4.5 ERR Invalid Branch Tick for negative, future, or Game Over ticks", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;
  startGame(gameStore, {
    gameId: "G-err",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  gameStore.append("Food Spawned", { gameId: "G-err", foodX: 0, foodY: 0 }, { timestamp: new Date(t0).toISOString() });

  assert.throws(
    () => branchGame(gameStore, { parentGameId: "G-err", branchTick: -1, nowMs: t0 + 280 }),
    (err) => err instanceof DomainError && err.title === "Invalid Branch Tick"
  );
  assert.throws(
    () => branchGame(gameStore, { parentGameId: "G-err", branchTick: 5, nowMs: t0 + 140 }),
    (err) => err instanceof DomainError && err.title === "Invalid Branch Tick"
  );
  // At t0 + 420ms, tick 3 is Hit Wall (Game Over) -> cannot branch TO tick 3 itself
  assert.throws(
    () => branchGame(gameStore, { parentGameId: "G-err", branchTick: 3, nowMs: t0 + 420 }),
    (err) => err instanceof DomainError && err.title === "Invalid Branch Tick"
  );
});

test("Long snake (length 203, 3500+ ticks): cached O(1) projection matches cold replay & stays <150ms", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;
  startGame(gameStore, {
    gameId: "G-long",
    playerName: "Ada",
    gridSize: "25x25",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });

  // Build collision-free lead-in from (12,12) to (0,0), then 600-cell closed cycle across y=0..23
  const cycle = [];
  for (let y = 0; y < 23; y += 1) {
    if (y % 2 === 0) {
      for (let x = 1; x <= 24; x += 1) cycle.push([x, y]);
    } else {
      for (let x = 24; x >= 1; x -= 1) cycle.push([x, y]);
    }
  }
  for (let x = 24; x >= 0; x -= 1) cycle.push([x, 23]);
  for (let y = 22; y >= 0; y -= 1) cycle.push([0, y]);
  assert.equal(cycle.length, 600);

  const steps = [];
  for (let x = 13; x <= 24; x += 1) steps.push([x, 12]);
  for (let y = 13; y <= 24; y += 1) steps.push([24, y]);
  for (let x = 23; x >= 0; x -= 1) steps.push([x, 24]);
  for (let y = 23; y >= 0; y -= 1) steps.push([0, y]);
  for (let lap = 0; lap < 6; lap += 1) {
    for (const pt of cycle) steps.push(pt);
  }

  let cur = [12, 12];
  let dir = "RIGHT";
  for (let t = 0; t < steps.length; t += 1) {
    const [nx, ny] = steps[t];
    const neededDir =
      nx > cur[0] ? "RIGHT" : nx < cur[0] ? "LEFT" : ny > cur[1] ? "DOWN" : "UP";
    if (neededDir !== dir) {
      gameStore.append("Direction Changed", { gameId: "G-long", tick: t, direction: neededDir });
      dir = neededDir;
    }
    cur = [nx, ny];
  }

  // Spawn 200 apples spaced every 15 ticks starting at tick 75 (75 -> step index 74, consumed on step 74 -> tick 75)
  for (let a = 0; a < 200; a += 1) {
    const stepIdx = 74 + a * 15;
    const [fx, fy] = steps[stepIdx];
    gameStore.append("Food Spawned", { gameId: "G-long", foodX: fx, foodY: fy });
  }
  gameStore.append("Food Spawned", { gameId: "G-long", foodX: 12, foodY: 24 });

  const assertBoardsEqual = (cached, cold, label) => {
    for (const field of ["tick", "headX", "headY", "length", "score", "direction", "status", "food", "body"]) {
      assert.equal(cached[field], cold[field], `${label} mismatch on '${field}'`);
    }
  };

  // Warm cache up to tick 3075 (all 200 apples eaten -> length 203, score 2000)
  const at3075 = projectGameBoard(gameStore.getEvents(), "G-long", { nowMs: t0 + 3075 * 140 });
  assert.equal(at3075.length, 203);
  assert.equal(at3075.score, 2000);
  assert.equal(at3075.status, "Running");

  for (const checkTick of [0, 500, 1500, 2900, 3075]) {
    const cached = projectGameBoard(gameStore.getEvents(), "G-long", { atTick: checkTick });
    const cold = projectGameBoard(gameStore.getEvents(), "G-long", { atTick: checkTick, bypassCache: true });
    assertBoardsEqual(cached, cold, `atTick=${checkTick}`);
  }

  // Branch at tick 1500 and verify cached vs cold equivalence on branch
  const bMs = t0 + 3100 * 140;
  branchGame(gameStore, {
    gameId: "G-long-branch",
    parentGameId: "G-long",
    branchTick: 1500,
    nowMs: t0 + 3075 * 140,
    timestamp: new Date(bMs).toISOString(),
  });
  const branchAt1500 = projectGameBoard(gameStore.getEvents(), "G-long-branch", { atTick: 1500 });
  const altDir = branchAt1500.committedDirection === "LEFT" || branchAt1500.committedDirection === "RIGHT" ? "DOWN" : "LEFT";
  changeDirection(gameStore, { gameId: "G-long-branch", tick: 1500, direction: altDir });
  const branchCached = projectGameBoard(gameStore.getEvents(), "G-long-branch", { atTick: 1503 });
  const branchCold = projectGameBoard(gameStore.getEvents(), "G-long-branch", { atTick: 1503, bypassCache: true });
  assertBoardsEqual(branchCached, branchCold, "branchTick=1503");

  // Benchmark 500 consecutive live ticks (3076..3575) + 100 backward/sequential scrub queries at length 203
  const tStart = performance.now();
  for (let i = 1; i <= 500; i += 1) {
    const tick = 3075 + i;
    const b = projectGameBoard(gameStore.getEvents(), "G-long", { nowMs: t0 + tick * 140 });
    assert.equal(b.tick, tick);
  }
  for (let s = 0; s < 100; s += 1) {
    const target = 2900 + ((s * 37) % 600);
    const b = projectGameBoard(gameStore.getEvents(), "G-long", { atTick: target });
    assert.equal(b.tick, target);
  }
  const elapsedMs = performance.now() - tStart;
  assert.ok(elapsedMs < 150, `Expected 600 long-snake projections in <150ms, took ${elapsedMs.toFixed(2)}ms`);
  assertAllGameEventsArePureDecisions(gameStore.getEvents());
});

test("projectTimelineEvents resolves derived ticks for Food Spawned, Game Resumed, and branched ancestry", () => {
  const gameStore = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;
  startGame(gameStore, {
    gameId: "G-tl-parent",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    timestamp: new Date(t0).toISOString(),
  });
  // Food 0 at (2,4) -> tick 0
  const f0 = gameStore.append("Food Spawned", { gameId: "G-tl-parent", foodX: 2, foodY: 4 });
  // Turn DOWN at tick 0 -> eats (2,4) at tick 2 -> triggers Food 1 at (4,1) with derived tick 2
  const turn0 = changeDirection(gameStore, { gameId: "G-tl-parent", tick: 0, direction: "DOWN" });
  const [f1] = syncFoodOnTick(gameStore, { gameId: "G-tl-parent", atTick: 2, rng: () => 0 });
  // Parent turn RIGHT at tick 2 (abandoned on child branch at tick 2) + Pause at tick 2 + Resume at tick 2
  changeDirection(gameStore, { gameId: "G-tl-parent", tick: 2, direction: "RIGHT" });
  const paused = pauseGame(gameStore, { gameId: "G-tl-parent", tick: 2 });
  const resumed = resumeGame(gameStore, {
    gameId: "G-tl-parent",
    timestamp: new Date(t0 + 2000).toISOString(),
  });

  const parentTl = projectTimelineEvents(gameStore.getEvents(), "G-tl-parent", { atTick: 2 });
  assert.deepEqual(
    parentTl.events.map((e) => [e.evt.type, e.tick, e.isInherited]),
    [
      ["Game Started", 0, false],
      ["Food Spawned", 0, false],
      ["Direction Changed", 0, false],
      ["Food Spawned", 2, false],
      ["Direction Changed", 2, false],
      ["Game Paused", 2, false],
      ["Game Resumed", 2, false],
    ]
  );
  assert.equal(parentTl.byId.get(f0.id).tick, 0);
  assert.equal(parentTl.byId.get(turn0.id).tick, 0);
  assert.equal(parentTl.byId.get(f1.id).tick, 2);
  assert.equal(parentTl.byId.get(paused.id).tick, 2);
  assert.equal(parentTl.byId.get(resumed.id).tick, 2);

  // Branch at tick 2 and steer LEFT at tick 2: inherits G-tl-parent's events < 2 + Food 1 at tick 2, excludes parent turn@2/pause/resume
  const bMs = t0 + 5000;
  branchGame(gameStore, {
    gameId: "G-tl-child",
    parentGameId: "G-tl-parent",
    branchTick: 2,
    nowMs: t0 + 280,
    timestamp: new Date(bMs).toISOString(),
  });
  changeDirection(gameStore, { gameId: "G-tl-child", tick: 2, direction: "LEFT" });

  const childTl = projectTimelineEvents(gameStore.getEvents(), "G-tl-child", { nowMs: bMs });
  assert.deepEqual(
    childTl.events.map((e) => [e.evt.type, e.tick, e.isInherited]),
    [
      ["Game Started", 0, true],
      ["Food Spawned", 0, true],
      ["Direction Changed", 0, true],
      ["Food Spawned", 2, true],
      ["Game Branched", 2, false],
      ["Direction Changed", 2, false],
    ]
  );
});

function makeMockPad({ id = "Xbox Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)", connected = true } = {}) {
  return {
    id,
    index: 0,
    connected,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  };
}

test("GamepadController: D-Pad, Left Stick deadzone/edge-triggering, LB/RB & Right Stick scrubbing, face buttons, and connection state", () => {
  let activePad = null;
  let clock = 1000;
  const events = [];

  const controller = new GamepadController({
    getGamepads: () => (activePad ? [activePad] : []),
    now: () => clock,
    onConnectionChange: (info) => events.push(["conn", info.connected, info.shortName]),
    onSteer: (dir) => events.push(["steer", dir]),
    onSteerRepeat: (dir) => events.push(["steerRepeat", dir]),
    onScrubStep: (delta) => events.push(["scrub", delta]),
    onPrimary: (idx) => events.push(["primary", idx]),
    onSecondary: () => events.push(["secondary"]),
    onScrubOrCycleHead: () => events.push(["scrubOrCycle"]),
    onSetup: () => events.push(["setup"]),
    onToggleLog: () => events.push(["toggleLog"]),
    onCycleHead: (delta) => events.push(["cycleHead", delta]),
  });

  // No controller yet
  assert.equal(controller.poll(clock), false);
  assert.deepEqual(events, []);

  // Connect controller
  activePad = makeMockPad();
  assert.equal(controller.poll(clock), true);
  assert.deepEqual(events.splice(0), [["conn", true, "Xbox Controller"]]);

  // D-Pad edge triggering: hold DOWN across two polls -> fires once
  activePad.buttons[13].pressed = true;
  controller.poll((clock += 16));
  controller.poll((clock += 16));
  assert.deepEqual(events.splice(0), [["steer", "DOWN"]]);

  // Release D-Pad, test Left Stick deadzone (< 0.45 ignored) then deflection (>= 0.45 triggers dominant axis)
  activePad.buttons[13].pressed = false;
  activePad.axes[0] = 0.3;
  activePad.axes[1] = -0.3;
  controller.poll((clock += 16));
  assert.deepEqual(events, []);

  activePad.axes[0] = -0.85;
  activePad.axes[1] = 0.5;
  controller.poll((clock += 16));
  controller.poll((clock += 16));
  controller.poll((clock += 290)); // held >= 280ms triggers onSteerRepeat without duplicating onSteer
  controller.poll((clock += 60)); // >= 55ms triggers next repeat
  assert.deepEqual(events.splice(0), [
    ["steer", "LEFT"],
    ["steerRepeat", "LEFT"],
    ["steerRepeat", "LEFT"],
  ]);
  activePad.axes[0] = 0;
  activePad.axes[1] = 0;
  controller.poll((clock += 16));

  // LB (4) immediate step -1 + hold-to-repeat after 280ms delay at 55ms cadence
  activePad.buttons[4].pressed = true;
  controller.poll((clock += 10)); // initial press
  controller.poll((clock += 200)); // still < 280ms
  controller.poll((clock += 90)); // 290ms elapsed (>= 280ms) -> 1st repeat
  controller.poll((clock += 40)); // only 40ms since last repeat (< 55ms)
  controller.poll((clock += 20)); // 60ms since last repeat (>= 55ms) -> 2nd repeat
  assert.deepEqual(events.splice(0), [
    ["scrub", -1],
    ["scrub", -1],
    ["scrub", -1],
  ]);
  activePad.buttons[4].pressed = false;
  controller.poll((clock += 16));

  // Right stick X positive continuous scrub forward
  activePad.axes[2] = 0.9;
  controller.poll((clock += 16));
  controller.poll((clock += 40)); // cadence 35ms for |rx| > 0.8
  assert.deepEqual(events.splice(0), [
    ["scrub", 1],
    ["scrub", 1],
  ]);
  activePad.axes[2] = 0;
  controller.poll((clock += 16));

  // Edge-triggered face & system buttons
  for (const idx of [0, 1, 2, 3, 8, 9, 10, 11]) {
    activePad.buttons[idx].pressed = true;
  }
  controller.poll((clock += 16));
  controller.poll((clock += 16)); // held should not repeat
  assert.deepEqual(events.splice(0), [
    ["primary", 0],
    ["secondary"],
    ["scrubOrCycle"],
    ["setup"],
    ["toggleLog"],
    ["primary", 9],
    ["cycleHead", -1],
    ["cycleHead", 1],
  ]);

  // Disconnect
  activePad = null;
  assert.equal(controller.poll((clock += 16)), false);
  assert.deepEqual(events.splice(0), [["conn", false, ""]]);
});

test("Touch SwipeRecognizer handles threshold, deduplication, and continuous L-turns", () => {
  const swipes = [];
  const rec = new SwipeRecognizer({ threshold: 24, onSwipe: (d) => swipes.push(d) });

  rec.start(100, 100);
  // Small jitter below 24px threshold -> ignored
  rec.move(115, 110);
  assert.deepEqual(swipes, []);

  // Drag RIGHT >= 24px -> fires RIGHT once; further drag RIGHT does not duplicate
  rec.move(130, 112);
  rec.move(170, 112);
  assert.deepEqual(swipes, ["RIGHT"]);

  // Continuous turn DOWN without lifting finger -> fires DOWN
  rec.move(170, 145);
  assert.deepEqual(swipes, ["RIGHT", "DOWN"]);

  // End and start fresh LEFT -> UP swipe
  rec.end();
  rec.start(200, 200);
  rec.move(165, 200);
  rec.move(165, 160);
  assert.deepEqual(swipes, ["RIGHT", "DOWN", "LEFT", "UP"]);
});

test("TouchHoldRepeater fires immediately, repeats after hold delay, and cancels on stop", () => {
  const steps = [];
  let delayCb = null;
  let repeatCb = null;
  let clearedTimeout = 0;
  let clearedInterval = 0;

  const rep = new TouchHoldRepeater({
    delayMs: 280,
    repeatMs: 55,
    onStep: (d) => steps.push(d),
    setTimeoutFn: (fn) => {
      delayCb = fn;
      return 1;
    },
    setIntervalFn: (fn) => {
      repeatCb = fn;
      return 2;
    },
    clearTimeoutFn: () => {
      clearedTimeout += 1;
    },
    clearIntervalFn: () => {
      clearedInterval += 1;
    },
  });

  rep.start(-1);
  assert.deepEqual(steps, [-1]);
  delayCb();
  repeatCb();
  repeatCb();
  assert.deepEqual(steps, [-1, -1, -1]);

  rep.stop();
  assert.equal(clearedInterval, 1);
  assert.equal(clearedTimeout, 0);
});

test("Species catalog maps all 4 species and prey; invalid species fails startGame and legacy events stay compatible", () => {
  assert.deepEqual(
    SNAKE_SPECIES_LIST.map((s) => [s.id, s.foodType]),
    [
      ["puget-sound-garter", "worm"],
      ["green", "cricket"],
      ["african-egg-eater", "egg"],
      ["european-grass", "frog"],
    ]
  );
  assert.equal(getSpeciesInfo("unknown-species").id, "puget-sound-garter");
  assert.equal(SNAKE_SPECIES["african-egg-eater"].foodType, "egg");

  const store = new EventStore({ serviceName: "Game" });
  assert.throws(
    () =>
      startGame(store, {
        gameId: "G-bad-sp",
        playerName: "Ada",
        gridSize: "5x5",
        speed: "Normal",
        enhancedGraphics: true,
        species: "cobra",
      }),
    (err) => err instanceof DomainError && err.title === "Invalid Game Config"
  );

  // Basic start keeps exact 4-key 3NF payload
  const basicEvt = startGame(store, {
    gameId: "G-basic",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
  });
  assert.deepEqual(Object.keys(basicEvt.data).sort(), ["gameId", "gridSize", "playerName", "speed"]);

  // Legacy Game Started with enhancedGraphics=true and missing/unknown species defaults safely
  store.append("Game Started", {
    gameId: "G-legacy-enh",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    enhancedGraphics: true,
  });
  const legacyBoard = projectGameBoard(store.getEvents(), "G-legacy-enh", { atTick: 0 });
  assert.equal(legacyBoard.advanced, false);
  assert.equal(legacyBoard.enhancedGraphics, true);
  assert.equal(legacyBoard.species, "puget-sound-garter");
});

test("Advanced mode awards 30 pts for optimal route, scales down on detours, and respects reversal, body, and poo obstacles", () => {
  // 1. Optimal vs detour comparison on 7x7 board (head at (3,3) facing RIGHT)
  const runRoute = (turnList) => {
    const store = new EventStore({ serviceName: "Game" });
    startGame(store, {
      gameId: "G-adv",
      playerName: "Ada",
      gridSize: "7x7",
      speed: "Normal",
      advanced: true,
    });
    // Food at (6,3): straight RIGHT takes 3 steps (optimal=3 -> 30 pts)
    store.append("Food Spawned", { gameId: "G-adv", foodX: 6, foodY: 3 });
    store.append("Food Spawned", { gameId: "G-adv", foodX: 0, foodY: 0 });
    for (const [tick, direction] of turnList) {
      changeDirection(store, { gameId: "G-adv", tick, direction });
    }
    const maxTick = turnList.length ? turnList[turnList.length - 1][0] + 5 : 3;
    return projectGameBoard(store.getEvents(), "G-adv", { atTick: maxTick });
  };

  const optimal = runRoute([]);
  assert.equal(optimal.eatenCount, 1);
  assert.equal(optimal.score, 30);
  assert.equal(optimal.lastAwardedPoints, 30);
  assert.equal(optimal.lastOptimalSteps, 3);
  assert.equal(optimal.lastActualSteps, 3);

  // Detour UP at 0 -> RIGHT at 1 -> DOWN at 4 -> eats (6,3) at tick 5 (actual=5, optimal=3 -> 10 + floor(20*3/5) = 22)
  const shortDetour = runRoute([
    [0, "UP"],
    [1, "RIGHT"],
    [4, "DOWN"],
  ]);
  assert.equal(shortDetour.eatenCount, 1);
  assert.equal(shortDetour.score, 22);

  // Longer detour DOWN 2 steps -> RIGHT 3 -> UP 2 -> eats (6,3) at tick 7 (actual=7 -> 10 + floor(20*3/7) = 18)
  const longDetour = runRoute([
    [0, "DOWN"],
    [2, "RIGHT"],
    [5, "UP"],
  ]);
  assert.equal(longDetour.eatenCount, 1);
  assert.equal(longDetour.score, 18);
  assert.ok(optimal.score > shortDetour.score && shortDetour.score > longDetour.score);

  // 2. Food directly behind head at (1,2) on 5x5 when head is at (2,2) facing RIGHT:
  // Cannot reverse through neck (1,2); shortest legal route is UP->LEFT->DOWN (3 steps) -> full 30 pts!
  const behindStore = new EventStore({ serviceName: "Game" });
  startGame(behindStore, {
    gameId: "G-behind",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    advanced: true,
  });
  behindStore.append("Food Spawned", { gameId: "G-behind", foodX: 1, foodY: 2 });
  behindStore.append("Food Spawned", { gameId: "G-behind", foodX: 0, foodY: 0 });
  changeDirection(behindStore, { gameId: "G-behind", tick: 0, direction: "UP" });
  changeDirection(behindStore, { gameId: "G-behind", tick: 1, direction: "LEFT" });
  changeDirection(behindStore, { gameId: "G-behind", tick: 2, direction: "DOWN" });
  const behindBoard = projectGameBoard(behindStore.getEvents(), "G-behind", { atTick: 3 });
  assert.equal(behindBoard.eatenCount, 1);
  assert.equal(behindBoard.score, 30);
  assert.equal(behindBoard.lastOptimalSteps, 3);
  assert.equal(behindBoard.lastActualSteps, 3);

  // 3. Combined advanced + enhancedGraphics: optimal route accounts for deposited poo obstacles!
  // 7x7 start: head (3,3), body (2,3),(1,3) facing RIGHT.
  // Food 0 at (4,3): eaten at tick 1 -> length=4, pendingPoos=1.
  // Tick 2 (move RIGHT to (5,3)): tail vacates (1,3) -> poo deposited at (1,3).
  // Now make snake go DOWN -> LEFT -> LEFT -> LEFT -> LEFT -> food 1 at (1,2) right above poo at (1,3)!
  // Let's do simpler: eat (4,3) at tick 1 -> (5,3) at tick 2 deposits poo at (1,3), turn UP at 2 to (5,2),
  // LEFT at 3..7 to (1,2)... wait: even cleaner, deposit poo directly on the straight path to food 1!
  const pooOptStore = new EventStore({ serviceName: "Game" });
  startGame(pooOptStore, {
    gameId: "G-poo-opt",
    playerName: "Ada",
    gridSize: "7x7",
    speed: "Normal",
    advanced: true,
    enhancedGraphics: true,
    species: "european-grass",
  });
  // Eat (4,3) at tick 1 -> body (4,3),(3,3),(2,3),(1,3).
  // Turn UP at tick 1 -> tick 2 head at (4,2), tail (1,3) turns into POO at (1,3)!
  // Turn LEFT at tick 2 -> tick 3 (3,2), tick 4 (2,2), tick 5 (1,2), tick 6 (0,2)
  // Turn DOWN at tick 6 -> tick 7 (0,3), tick 8 (0,4)
  // Turn RIGHT at tick 8 -> tick 9 (1,4), tick 10 (2,4)
  // Wait: at tick 5 head is at (1,2) facing LEFT. Let's place Food 1 at (2,3) and test routing when (1,3) has poo!
  // At tick 3 head is at (3,2) facing LEFT, body=(3,2),(4,2),(4,3),(3,3). Poo is at (1,3).
  // Actually let's test direct block: at tick 2 (4,2) UP? No, eat (4,3) at tick 1, step to (5,3) at tick 2 (poo at (1,3)).
  // Wait: turn UP at tick 2 -> (5,2) at tick 3 -> RIGHT at tick 3 -> (6,2) at tick 4 -> DOWN at 4 -> (6,3) at 5 -> LEFT at 5 -> (5,3)...
  // Even simpler: eat (4,3) at tick 1, step to (5,3) at tick 2 (poo at (1,3)), turn DOWN at 2 -> (5,4) at 3, LEFT at 3 -> (4,4)..(0,4) at 8,
  // UP at 8 -> (0,3) at 9, RIGHT at 9 -> wait: (1,3) has poo!
  // Put food 1 at (2,3) when head is at (0,3) facing RIGHT? Wait: food 1 is spawned at tick 1 (right after food 0 is eaten), so food 1's legStartTick is tick 1!
  // Let's make food 0 at (4,3) (eaten tick 1, 30 pts) and food 1 at (1,3) NO (poo is at (1,3) at tick 2!).
  // How about: at tick 1 (when leg 2 starts!), head=(4,3), tail=(1,3) with pendingPoos=1.
  // Because pendingPoos=1, (1,3) is destined to become poo on tick 2!
  // So at tick 1, put Food 1 at (0,3)!
  // Shortest path from (4,3) to (0,3) if (1,3) wasn't blocked would be going around body (6 steps: UP, LEFT*4, DOWN).
  // Because (1,3) IS blocked forever by pending poo (turns into poo at tick 2), straight line through (1,3) is impossible!
  // Going UP at tick 1 -> (4,2) [poo drops at (1,3)], LEFT at tick 2 -> (3,2),(2,2),(1,2),(0,2) at tick 6, DOWN at tick 6 -> (0,3) at tick 7!
  // Actual steps from tick 1 to tick 7 = 6 steps! Let's verify optimalSteps also equals 6 (30 pts)!
  pooOptStore.append("Food Spawned", { gameId: "G-poo-opt", foodX: 4, foodY: 3 });
  pooOptStore.append("Food Spawned", { gameId: "G-poo-opt", foodX: 0, foodY: 3 });
  pooOptStore.append("Food Spawned", { gameId: "G-poo-opt", foodX: 6, foodY: 6 });
  changeDirection(pooOptStore, { gameId: "G-poo-opt", tick: 1, direction: "UP" });
  changeDirection(pooOptStore, { gameId: "G-poo-opt", tick: 2, direction: "LEFT" });
  changeDirection(pooOptStore, { gameId: "G-poo-opt", tick: 6, direction: "DOWN" });

  const bAt2 = projectGameBoard(pooOptStore.getEvents(), "G-poo-opt", { atTick: 2 });
  assert.deepEqual(bAt2.poos, [{ x: 1, y: 3, tick: 2 }]);
  const bAt7 = projectGameBoard(pooOptStore.getEvents(), "G-poo-opt", { atTick: 7 });
  assert.equal(bAt7.eatenCount, 2);
  assert.equal(bAt7.lastActualSteps, 6);
  assert.equal(bAt7.lastOptimalSteps, 6);
  assert.equal(bAt7.lastAwardedPoints, 30);
  assert.equal(bAt7.score, 60);
});

test("Enhanced graphics bulge stays at eaten coordinate until reaching half length, including multiple concurrent bulges", () => {
  const store = new EventStore({ serviceName: "Game" });
  startGame(store, {
    gameId: "G-bulge",
    playerName: "Ada",
    gridSize: "15x15",
    speed: "Normal",
    enhancedGraphics: true,
    species: "african-egg-eater",
  });
  // Initial head=(7,7) facing RIGHT; body (7,7),(6,7),(5,7), length=3.
  // Eat #1 at (8,7) on tick 1 -> length=4 (halfLen=2).
  // Eat #2 at (10,7) on tick 3 -> length=5 (halfLen=2.5).
  store.append("Food Spawned", { gameId: "G-bulge", foodX: 8, foodY: 7 });
  store.append("Food Spawned", { gameId: "G-bulge", foodX: 10, foodY: 7 });
  store.append("Food Spawned", { gameId: "G-bulge", foodX: 0, foodY: 0 });

  // Tick 1: just ate (8,7), segIdx = 0 < 2
  let b = projectGameBoard(store.getEvents(), "G-bulge", { atTick: 1 });
  assert.equal(b.length, 4);
  assert.deepEqual(b.bulges, [{ x: 8, y: 7, eatTick: 1, segIdx: 0 }]);
  assert.deepEqual(b.bodySegments[0], { x: 8, y: 7 });

  // Tick 2: moved to (9,7), bulge remains at (8,7) at segIdx = 1 < 2
  b = projectGameBoard(store.getEvents(), "G-bulge", { atTick: 2 });
  assert.deepEqual(b.bulges, [{ x: 8, y: 7, eatTick: 1, segIdx: 1 }]);
  assert.deepEqual(b.bodySegments[1], { x: 8, y: 7 });

  // Tick 3: ate #2 at (10,7), length=5 (halfLen=2.5). Bulge #1 at segIdx=2 (< 2.5!) and Bulge #2 at segIdx=0!
  b = projectGameBoard(store.getEvents(), "G-bulge", { atTick: 3 });
  assert.equal(b.length, 5);
  assert.deepEqual(b.bulges, [
    { x: 8, y: 7, eatTick: 1, segIdx: 2 },
    { x: 10, y: 7, eatTick: 3, segIdx: 0 },
  ]);

  // Tick 4: length=5 (halfLen=2.5). Bulge #1 has segIdx=3 >= 2.5 (gone!); Bulge #2 at (10,7) has segIdx=1 (< 2.5)
  b = projectGameBoard(store.getEvents(), "G-bulge", { atTick: 4 });
  assert.deepEqual(b.bulges, [{ x: 10, y: 7, eatTick: 3, segIdx: 1 }]);

  // Tick 5: Bulge #2 has segIdx=2 (< 2.5)
  b = projectGameBoard(store.getEvents(), "G-bulge", { atTick: 5 });
  assert.deepEqual(b.bulges, [{ x: 10, y: 7, eatTick: 3, segIdx: 2 }]);

  // Tick 6: Bulge #2 has segIdx=3 >= 2.5 (gone!)
  b = projectGameBoard(store.getEvents(), "G-bulge", { atTick: 6 });
  assert.deepEqual(b.bulges, []);
});

test("Enhanced graphics poo obstacles: queued deposits, Hit Poo collision, vacating tail poo collision, food spawner exclusion, and Board Cleared", () => {
  // 1. Consecutive eats queue pendingPoos and deposit distinct poos, and Hit Poo ends game
  const store = new EventStore({ serviceName: "Game" });
  startGame(store, {
    gameId: "G-poo",
    playerName: "Ada",
    gridSize: "7x7",
    speed: "Normal",
    enhancedGraphics: true,
    species: "puget-sound-garter",
  });
  // Start: (3,3),(2,3),(1,3). Eat (4,3) at tick 1, eat (5,3) at tick 2 -> pendingPoos=2, body (5,3),(4,3),(3,3),(2,3),(1,3)
  store.append("Food Spawned", { gameId: "G-poo", foodX: 4, foodY: 3 });
  store.append("Food Spawned", { gameId: "G-poo", foodX: 5, foodY: 3 });
  store.append("Food Spawned", { gameId: "G-poo", foodX: 0, foodY: 0 });
  changeDirection(store, { gameId: "G-poo", tick: 2, direction: "DOWN" });
  changeDirection(store, { gameId: "G-poo", tick: 3, direction: "LEFT" });
  changeDirection(store, { gameId: "G-poo", tick: 7, direction: "UP" });

  // At tick 3 (moved DOWN to (5,4)): tail (1,3) vacated -> Poo #1 at (1,3)
  let b = projectGameBoard(store.getEvents(), "G-poo", { atTick: 3 });
  assert.deepEqual(b.poos, [{ x: 1, y: 3, tick: 3 }]);

  // At tick 4 (moved LEFT to (4,4)): tail (2,3) vacated -> Poo #2 at (2,3)
  b = projectGameBoard(store.getEvents(), "G-poo", { atTick: 4 });
  assert.deepEqual(b.poos, [
    { x: 1, y: 3, tick: 3 },
    { x: 2, y: 3, tick: 4 },
  ]);

  // Move LEFT to (3,4),(2,4),(1,4) by tick 7, then turn UP at tick 7 -> tick 8 hits Poo #1 at (1,3)!
  b = projectGameBoard(store.getEvents(), "G-poo", { atTick: 8 });
  assert.equal(b.status, "Game Over");
  assert.equal(b.reason, "Hit Poo");
  assert.equal(b.tick, 8);

  // 2. Chasing vacating tail while pendingPoos > 0 triggers Hit Poo
  const tailPooStore = new EventStore({ serviceName: "Game" });
  startGame(tailPooStore, {
    gameId: "G-tail-poo",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    enhancedGraphics: true,
    species: "green",
  });
  // Body at tick 0: (2,2),(1,2),(0,2). Eat (3,2) at tick 1 -> body (3,2),(2,2),(1,2),(0,2), pendingPoos=1.
  // Turn DOWN at 1 -> (3,3) at 2 (poo at (0,2)); LEFT at 2 -> (2,3) at 3; LEFT at 3? Already LEFT!
  // Let's make a 2x2 square with pending poo on vacating tail:
  // Eat (3,2) at tick 1 -> length=4, pendingPoos=1 -> wait, on tick 2 tail vacates (0,2) and consumes pendingPoos!
  // To have pendingPoos > 0 while stepping into vacating tail: eat (3,2) at 1 AND (3,3) at 2 -> pendingPoos=2, body (3,3),(3,2),(2,2),(1,2),(0,2) (length 5).
  // Wait: simpler! Eat (3,2) at 1, eat (3,3) at 2 (turn DOWN at 1), turn LEFT at 2 -> (2,3) at 3 (poo #1 at (0,2), pendingPoos=1, body (2,3),(3,3),(3,2),(2,2),(1,2)).
  // Wait: to close a 4-cell loop, we need food at the tail-adjacent cell!
  // At tick 0: (2,2),(1,2),(0,2). Eat (3,2) at 1, DOWN to (3,3) at 2, LEFT to (2,3) at 3, UP to (2,2)?
  // Wait: at tick 3 with food at (2,3), eat (2,3) at tick 3 -> length=5, pendingPoos=1 (because (0,2) already dropped on tick 2! Oh wait: eat at 1 (+1), tick 2 DOWN (drops 1 -> 0), eat at 3 (+1 -> pendingPoos=1, body=(2,3),(3,3),(3,2),(2,2),(1,2))).
  // Now at tick 3, turn UP -> tick 4 wants to step into (2,2)? No, (2,2) is segment 3, (1,2) is tail (segment 4)!
  // Turn LEFT at 3 -> (1,3) at 4 (drops poo at (1,2)), UP at 4 -> (1,2) already poo!
  // Right: how CAN head step into vacating tail on a grid when pendingPoos > 0?
  // On a 4-cell 2x2 cycle (length 4): head at (3,3), body (3,2),(2,2),(2,3). Eat at (3,3) when length was 3?
  // Look: start length 3: (2,2),(1,2),(0,2). Eat (3,2) at tick 1 -> body (3,2),(2,2),(1,2),(0,2) (pendingPoos=1).
  // Turn DOWN at 1 -> (3,3) at 2 (drops poo at (0,2), body (3,3),(3,2),(2,2),(1,2), pendingPoos=0).
  // Eat (2,3) at 3 -> body (2,3),(3,3),(3,2),(2,2),(1,2) (length 5, pendingPoos=1).
  // Still 5 cells. With length 4: eat at tick 3 while length=3 -> impossible, it ate at 1.
  // Oh! If snake turns UP at 0 -> (2,1), RIGHT at 1 -> (3,1), DOWN at 2 -> (3,2), and Food is at (3,2) eaten at tick 3:
  // Then at tick 3 body is (3,2),(3,1),(2,1),(2,2), length 4, pendingPoos=1!
  // Wait: from (3,2) facing DOWN, adjacent to (2,2) is LEFT!
  // At tick 3, turn LEFT -> nextX=2, nextY=2 which IS the tail (2,2) with pendingPoos=1!
  tailPooStore.append("Food Spawned", { gameId: "G-tail-poo", foodX: 3, foodY: 2 });
  tailPooStore.append("Food Spawned", { gameId: "G-tail-poo", foodX: 0, foodY: 0 });
  changeDirection(tailPooStore, { gameId: "G-tail-poo", tick: 0, direction: "UP" });
  changeDirection(tailPooStore, { gameId: "G-tail-poo", tick: 1, direction: "RIGHT" });
  changeDirection(tailPooStore, { gameId: "G-tail-poo", tick: 2, direction: "DOWN" });
  changeDirection(tailPooStore, { gameId: "G-tail-poo", tick: 3, direction: "LEFT" });
  const tailAt3 = projectGameBoard(tailPooStore.getEvents(), "G-tail-poo", { atTick: 3 });
  assert.equal(tailAt3.eatenCount, 1);
  assert.equal(tailAt3.body, "(3,2);(3,1);(2,1);(2,2)");
  const tailAt4 = projectGameBoard(tailPooStore.getEvents(), "G-tail-poo", { atTick: 4 });
  assert.equal(tailAt4.status, "Game Over");
  assert.equal(tailAt4.reason, "Hit Poo");

  // 3. runFoodSpawner never spawns on poo cells
  const spawnerStore = new EventStore({ serviceName: "Game" });
  startGame(spawnerStore, {
    gameId: "G-spawn-poo",
    playerName: "Ada",
    gridSize: "5x5",
    speed: "Normal",
    enhancedGraphics: true,
    species: "green",
  });
  spawnerStore.append("Food Spawned", { gameId: "G-spawn-poo", foodX: 3, foodY: 2 });
  // Eat (3,2) at tick 1, step RIGHT to (4,2) at tick 2 -> poo deposited at (0,2)!
  // At tick 2, body is (4,2),(3,2),(2,2),(1,2) and poo is at (0,2).
  // Verify projectFoodSpawnTodo includes (0,2) in occupiedCells and runFoodSpawner picks valid cell for all rng outputs
  const todo = projectFoodSpawnTodo(spawnerStore.getEvents(), "G-spawn-poo", { atTick: 2 });
  assert.equal(todo.status, "Needs Food");
  assert.ok(todo.occupiedCells.some((c) => c.x === 0 && c.y === 2));
  const spawned = syncFoodOnTick(spawnerStore, { gameId: "G-spawn-poo", atTick: 2, rng: () => 0.5 });
  assert.equal(spawned.length, 1);
  const bSpawn = projectGameBoard(spawnerStore.getEvents(), "G-spawn-poo", { atTick: 2 });
  assert.notEqual(bSpawn.food, "(0,2)");

  // 4. Board Cleared triggers when length + poos.length >= capacity (5x5=25)
  // Path with 11 eats (length=14) and 11 non-eats (11 poos deposited -> 14 + 11 = 25) is tricky on 5x5;
  // simpler: 12 eats (length 15) + 10 non-eats (10 poos) = 25! Let's build a clean Hamiltonian-style 25-step snake route where 12 cells are food and 10+ moves vacate tails!
  const clearPath = [
    [3, 2], [4, 2], [4, 1], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0],
    [0, 1], [1, 1], [2, 1], [3, 1],
    // After 12 steps (if 2 were non-eat and 10 were eat... wait: let's track exact cells!)
    // Actually: at tick 0, 3 cells occupied (2,2),(1,2),(0,2).
    // Step 1..22 visit the remaining 22 cells in order!
    // If we make the LAST 11 steps eats and the FIRST 11 steps non-eats... wait:
    // During the first 11 non-eats, pendingPoos=0 so NO poos drop! Poos only drop AFTER eats!
    // So if we eat 11 times on steps 1..11 (length=14, pendingPoos=11), then take 11 non-eat steps on steps 12..22:
    // Every single one of those 11 non-eat steps vacates a tail cell AND drops a poo behind it (11 poos!),
    // AND wait: on step 22, length is 14, poos is 11 (total 25), AND we need step 22 to be `didEat` or check!
    // Let's make steps 1..10 eats (length=13, pendingPoos=10), steps 11..20 non-eats (10 poos dropped, pendingPoos=0),
    // wait: after step 20 (10 poos + 13 body = 23 cells), eat on step 21 (length=14, poos=10 -> 24, pendingPoos=1),
    // step 22 non-eat (drops poo #11 -> length=14, poos=11 -> 25) -> wait: if we eat on step 22 instead:
    // Eat 11 times in steps 1..11 (length=14, pendingPoos=11), then 10 non-eats in steps 12..21 (drops 10 poos, pendingPoos=1, total 24),
    // then EAT on step 22 -> length becomes 15, poos=10 -> 15 + 10 = 25 -> Board Cleared!!
    [3, 3], [2, 3], [1, 3], [0, 3], [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [4, 3],
  ];
  // Total 22 steps visiting all 22 non-starting cells in a simple non-self-intersecting path!
  // Let's verify all 22 cells in clearPath are unique and disjoint from (2,2),(1,2),(0,2):
  // Row 2: (3,2),(4,2). Row 1: (4,1),(3,1),(2,1),(1,1),(0,1). Row 0: (4,0),(3,0),(2,0),(1,0),(0,0).
  // Wait: order in clearPath above: (3,2)->(4,2)->(4,1)->(4,0)->(3,0)->(2,0)->(1,0)->(0,0)->(0,1)->(1,1)->(2,1)->(3,1) then (3,3)? (3,1) to (3,3) skips (3,2)!
  // Let's make a continuous 22-step path:
  // (3,2)->(3,1)->(4,1)->(4,0)->(3,0)->(2,0)->(1,0)->(0,0)->(0,1)->(1,1)->(2,1) [11 cells]
  // Wait from (2,1) can't jump over (2,2) without hitting (2,2)? (2,2) vacates on step 21! Wait: length is 14 so (2,2) is still occupied until step 12+!
  // Let's route outside! Start (2,2),(1,2),(0,2).
  // Steps 1..11 (EATS): (3,2)->(4,2)->(4,1)->(4,0)->(3,0)->(2,0)->(1,0)->(0,0)->(0,1)->(1,1)->(2,1) (11 eats -> length=14, tail is STILL at (0,2)!).
  // Step 12 (non-eat): (3,1)? No, (3,1) isn't adjacent to (2,1) without... wait (3,1) IS adjacent to (2,1)! Wait: (3,2) was visited!
  // From (2,1) only unvisited neighbor is (2,2)? No, (2,2) is still snake body!
  // Easy fix: do the 11 eats AFTER entering the top/bottom loop so we exit at (4,3) into row 3 & 4!
  // Path from (2,2):
  // (3,2)->(3,1)->(2,1)->(1,1)->(0,1)->(0,0)->(1,0)->(2,0)->(3,0)->(4,0)->(4,1)->(4,2)->(4,3)->(4,4)->(3,4)->(2,4)->(1,4)->(0,4)->(0,3)->(1,3)->(2,3)->(3,3)
  // Check adjacency of those 22 steps!
  // (2,2)->(3,2)->(3,1)->(2,1)->(1,1)->(0,1)->(0,0)->(1,0)->(2,0)->(3,0)->(4,0)->(4,1)->(4,2)->(4,3)->(4,4)->(3,4)->(2,4)->(1,4)->(0,4)->(0,3)->(1,3)->(2,3)->(3,3)!
  // Every consecutive pair is distance 1, all 22 cells are distinct, and none are (2,2),(1,2),(0,2)!
  // Put Food on steps [0..9] (10 eats -> length 13, pendingPoos=10), leave steps [10..20] empty (11 non-eats -> drops all 10 poos at (0,2),(1,2),(2,2),(3,2)...! Wait: step 10 drops poo #1 at (0,2), step 19 drops poo #10 at (4,0), step 20 vacates (4,1) with 0 poo!),
  // and put Food #11 on step 21 ((3,3))? Wait: 13 + 10 = 23 + 1 = 24 (< 25).
  // So put Food on steps [0..10] (11 eats -> length 14, pendingPoos=11), leave steps [11..20] empty (10 non-eats -> drops 10 poos, pendingPoos=1, total 14+10=24!), and put Food #12 on step 21 ((3,3)) -> length becomes 15, poos=10 -> 15 + 10 = 25 -> Board Cleared!!
  const clear22 = [
    [3, 2], [3, 1], [2, 1], [1, 1], [0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [4, 1],
    [4, 2], [4, 3], [4, 4], [3, 4], [2, 4], [1, 4], [0, 4], [0, 3], [1, 3], [2, 3], [3, 3],
  ];
  const clearStore = new EventStore({ serviceName: "Game" });
  startGame(clearStore, {
    gameId: "G-clear-poo",
    playerName: "Win",
    gridSize: "5x5",
    speed: "Normal",
    enhancedGraphics: true,
    species: "european-grass",
  });
  for (let i = 0; i <= 10; i += 1) {
    clearStore.append("Food Spawned", { gameId: "G-clear-poo", foodX: clear22[i][0], foodY: clear22[i][1] });
  }
  clearStore.append("Food Spawned", { gameId: "G-clear-poo", foodX: clear22[21][0], foodY: clear22[21][1] });

  let cur = [2, 2];
  let dir = "RIGHT";
  for (let t = 0; t < clear22.length; t += 1) {
    const [nx, ny] = clear22[t];
    const neededDir = nx > cur[0] ? "RIGHT" : nx < cur[0] ? "LEFT" : ny > cur[1] ? "DOWN" : "UP";
    if (neededDir !== dir) {
      changeDirection(clearStore, { gameId: "G-clear-poo", tick: t, direction: neededDir });
      dir = neededDir;
    }
    cur = [nx, ny];
  }
  const clearedBoard = projectGameBoard(clearStore.getEvents(), "G-clear-poo", { atTick: 22 });
  assert.equal(clearedBoard.status, "Game Over");
  assert.equal(clearedBoard.reason, "Board Cleared");
  assert.equal(clearedBoard.length, 15);
  assert.equal(clearedBoard.poos.length, 10);
  assert.equal(clearedBoard.length + clearedBoard.poos.length, 25);
});

test("Combined Advanced + Enhanced Graphics scrubbing, branching, and cached vs cold replay equivalence", () => {
  const store = new EventStore({ serviceName: "Game" });
  const t0 = 1_700_000_000_000;
  startGame(store, {
    gameId: "G-comb",
    playerName: "Ada",
    gridSize: "7x7",
    speed: "Normal",
    advanced: true,
    enhancedGraphics: true,
    species: "african-egg-eater",
    timestamp: new Date(t0).toISOString(),
  });
  store.append("Food Spawned", { gameId: "G-comb", foodX: 4, foodY: 3 });
  store.append("Food Spawned", { gameId: "G-comb", foodX: 4, foodY: 5 });
  store.append("Food Spawned", { gameId: "G-comb", foodX: 0, foodY: 0 });

  // Eat (4,3) at tick 1 (+30), turn DOWN at 1 -> (4,4) at 2 (poo at (1,3)), eat (4,5) at tick 3 (+30), turn LEFT at 3
  changeDirection(store, { gameId: "G-comb", tick: 1, direction: "DOWN" });
  changeDirection(store, { gameId: "G-comb", tick: 3, direction: "LEFT" });
  // Turn UP at 6 from (1,5) -> (1,4) at 7 -> hits poo at (1,3) at tick 8!
  changeDirection(store, { gameId: "G-comb", tick: 6, direction: "UP" });

  // Warm cache up to tick 8 (Game Over: Hit Poo)
  const overBoard = projectGameBoard(store.getEvents(), "G-comb", { nowMs: t0 + 8 * 140 });
  assert.equal(overBoard.status, "Game Over");
  assert.equal(overBoard.reason, "Hit Poo");
  assert.equal(overBoard.score, 60);

  // Verify every tick 0..8 cached matches cold replay exactly on all fields including bulges, poos, score
  for (let tk = 0; tk <= 8; tk += 1) {
    const cached = projectGameBoard(store.getEvents(), "G-comb", { atTick: tk });
    const cold = projectGameBoard(store.getEvents(), "G-comb", { atTick: tk, bypassCache: true });
    for (const f of ["tick", "score", "length", "status", "reason", "body", "advanced", "enhancedGraphics", "species"]) {
      assert.equal(cached[f], cold[f], `tick=${tk} mismatch on ${f}`);
    }
    assert.deepEqual(cached.bulges, cold.bulges, `tick=${tk} bulges mismatch`);
    assert.deepEqual(cached.poos, cold.poos, `tick=${tk} poos mismatch`);
  }

  // Branch at tick 6 and turn DOWN instead of UP to avoid poo!
  const bMs = t0 + 5000;
  branchGame(store, {
    gameId: "G-comb-b",
    parentGameId: "G-comb",
    branchTick: 6,
    nowMs: t0 + 8 * 140,
    timestamp: new Date(bMs).toISOString(),
  });
  changeDirection(store, { gameId: "G-comb-b", tick: 6, direction: "DOWN" });
  const branchCached = projectGameBoard(store.getEvents(), "G-comb-b", { atTick: 7 });
  const branchCold = projectGameBoard(store.getEvents(), "G-comb-b", { atTick: 7, bypassCache: true });
  assert.equal(branchCached.status, "Running");
  assert.equal(branchCached.score, 60);
  assert.deepEqual(branchCached.poos, branchCold.poos);
  assert.deepEqual(branchCached.bulges, branchCold.bulges);
  assert.equal(branchCached.body, branchCold.body);

  // Leaderboard includes parent Game Over entry with mode flags
  const lb = projectLeaderboard(store.getEvents(), { nowMs: bMs });
  assert.equal(lb.length, 1);
  assert.equal(lb[0].gameId, "G-comb");
  assert.equal(lb[0].score, 60);
  assert.equal(lb[0].advanced, true);
  assert.equal(lb[0].enhancedGraphics, true);
  assert.equal(lb[0].species, "african-egg-eater");
});
