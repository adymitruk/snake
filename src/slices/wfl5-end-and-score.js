import { projectGameBoard } from "./wfl1-start-game.js";

/**
 * SLC5.2 (RMO Leaderboard -> SCR Leaderboard)
 * Single-SVC projection directly over the 5 core Game decision EVTs:
 * - Evaluates every started game deterministically via projectGameBoard
 * - Promotes games whose derived status is "Game Over" into the leaderboard
 * - Sorts descending by derived score, then most recently started
 */
export function projectLeaderboard(gameEvents, { nowMs = Date.now(), atTickMap = null, limit = 10 } = {}) {
  const startedGames = [];
  const seen = new Set();

  gameEvents.forEach((evt, idx) => {
    const gid = evt && evt.data && evt.data.gameId;
    if (!gid || seen.has(gid) || (evt.type !== "Game Started" && evt.type !== "Game Branched")) return;
    seen.add(gid);
    startedGames.push({ gid, order: idx });
  });

  const completed = [];
  for (const { gid, order } of startedGames) {
    const opts =
      atTickMap && atTickMap[gid] != null ? { atTick: atTickMap[gid] } : { nowMs };
    const board = projectGameBoard(gameEvents, gid, opts);
    if (board && board.status === "Game Over") {
      const entry = {
        gameId: board.gameId,
        playerName: board.playerName,
        score: board.score,
        gridSize: board.gridSize,
        order,
      };
      if (board.advanced) {
        entry.advanced = true;
      }
      if (board.enhancedGraphics) {
        entry.enhancedGraphics = true;
        entry.species = board.species;
      }
      completed.push(entry);
    }
  }

  completed.sort((a, b) => b.score - a.score || b.order - a.order);
  return completed.slice(0, limit).map(({ order, ...rest }) => rest);
}
