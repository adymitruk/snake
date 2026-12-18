import { DomainError } from "../event-store.js";
import { projectGameBoard } from "./wfl1-start-game.js";

/**
 * SLC4.1 (COM Pause Game -> EVT Game Paused | ERR Game Not Running)
 * Pure 3NF: records only { gameId, tick }.
 */
export function pauseGame(gameStore, { gameId, tick = null, nowMs = null }) {
  const board = projectGameBoard(gameStore.getEvents(), gameId, { atTick: tick, nowMs });
  if (!board || board.status !== "Running") {
    throw new DomainError(
      "Game Not Running",
      board && board.status === "Game Over"
        ? "Cannot pause after Game Over"
        : "Cannot pause when game is not running",
      "4.1",
      { gameId }
    );
  }
  return gameStore.append(
    "Game Paused",
    { gameId: board.gameId, tick: board.tick },
    { slc: "4.1", command: "Pause Game" }
  );
}

/**
 * SLC4.3 (COM Resume Game -> EVT Game Resumed | ERR Game Not Running)
 * Pure 3NF: records only { gameId } — resuming implies tick matches the preceding Game Paused tick.
 */
export function resumeGame(gameStore, { gameId, timestamp } = {}) {
  const board = projectGameBoard(gameStore.getEvents(), gameId);
  if (!board || board.status !== "Paused") {
    throw new DomainError(
      "Game Not Running",
      "Cannot resume when game is not paused",
      "4.3",
      { gameId }
    );
  }
  return gameStore.append(
    "Game Resumed",
    { gameId: board.gameId },
    { slc: "4.3", command: "Resume Game", timestamp }
  );
}

/**
 * SLC4.5 (COM Branch Game -> EVT Game Branched | ERR Invalid Branch Tick)
 * Pure 3NF: records only { gameId, parentGameId, branchTick } — creates a new timeline branch
 * when starting/resuming from an earlier tick while keeping the parent history intact.
 */
export function branchGame(
  gameStore,
  { gameId = null, parentGameId, branchTick, nowMs = null, timestamp } = {}
) {
  if (!Number.isInteger(branchTick) || branchTick < 0) {
    throw new DomainError(
      "Invalid Branch Tick",
      "Branch tick must be a non-negative integer",
      "4.5",
      { parentGameId, branchTick }
    );
  }
  const events = gameStore.getEvents();
  const parentBoard = projectGameBoard(events, parentGameId, { nowMs });
  if (!parentBoard || branchTick > parentBoard.tick) {
    throw new DomainError(
      "Invalid Branch Tick",
      parentBoard
        ? `Cannot branch at tick ${branchTick} beyond current tick ${parentBoard.tick}`
        : `Unknown game '${parentGameId}'`,
      "4.5",
      { parentGameId, branchTick }
    );
  }
  const targetBoard = projectGameBoard(events, parentGameId, { atTick: branchTick });
  if (!targetBoard || targetBoard.status === "Game Over") {
    throw new DomainError(
      "Invalid Branch Tick",
      "Cannot branch at a Game Over tick — scrub earlier first",
      "4.5",
      { parentGameId, branchTick }
    );
  }
  const resolvedId =
    gameId || `G-B-${events.filter((e) => e.type === "Game Branched").length + 1}`;
  return gameStore.append(
    "Game Branched",
    {
      gameId: resolvedId,
      parentGameId: parentBoard.gameId,
      branchTick,
    },
    { slc: "4.5", command: "Branch Game", timestamp }
  );
}
