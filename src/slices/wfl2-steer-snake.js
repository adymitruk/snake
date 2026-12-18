import { DomainError } from "../event-store.js";
import { DIRECTION_DELTAS, OPPOSITE_DIRECTION, projectGameBoard } from "./wfl1-start-game.js";

/**
 * SLC2.1-2.3 (COM Change Direction -> EVT Direction Changed | ERR Reversal Not Allowed)
 * Pure 3NF: records only { gameId, tick, direction }.
 */
export function changeDirection(gameStore, { gameId, tick = null, nowMs = null, direction }) {
  const dir = String(direction || "").toUpperCase();
  if (!DIRECTION_DELTAS[dir]) {
    throw new DomainError("Invalid Direction", `Unknown direction '${direction}'`, "2.1", {
      gameId,
      requestedDirection: direction,
    });
  }

  const board = projectGameBoard(gameStore.getEvents(), gameId, { atTick: tick, nowMs });
  if (!board || board.status !== "Running") {
    throw new DomainError(
      "Game Not Running",
      "Direction can only be changed while the game is running",
      "2.1",
      { gameId, requestedDirection: dir }
    );
  }

  const activeAxisDir = board.committedDirection;
  if (OPPOSITE_DIRECTION[activeAxisDir] === dir) {
    throw new DomainError(
      "Reversal Not Allowed",
      `Cannot reverse 180 degrees from ${activeAxisDir} to ${dir}`,
      "2.1",
      { gameId, tick: board.tick, requestedDirection: dir, currentDirection: activeAxisDir }
    );
  }

  if (board.direction === dir) {
    return null;
  }

  return gameStore.append(
    "Direction Changed",
    {
      gameId: board.gameId,
      tick: board.tick,
      direction: dir,
    },
    { slc: "2.3", command: "Change Direction" }
  );
}
