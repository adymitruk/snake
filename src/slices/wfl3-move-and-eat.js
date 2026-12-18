import { runFoodSpawner } from "./wfl1-start-game.js";

/**
 * SLC3.1-3.2 (PRO Food Spawner -> COM Spawn Food -> EVT Food Spawned)
 * No Food Eaten or Snake Moved events exist: RMO Food Spawn TODO derives inevitable
 * apple consumption from the current tick and triggers Food Spawner only when needed.
 */
export function syncFoodOnTick(gameStore, { gameId = null, atTick = null, nowMs = null, rng = Math.random } = {}) {
  return runFoodSpawner(gameStore, { gameId, atTick, nowMs, rng, slc: "3.2" });
}
