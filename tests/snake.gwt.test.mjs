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
