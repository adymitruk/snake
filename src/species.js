export const DEFAULT_SPECIES_ID = "puget-sound-garter";

export const SNAKE_SPECIES = {
  "puget-sound-garter": {
    id: "puget-sound-garter",
    name: "Puget Sound Garter",
    foodType: "worm",
    foodLabel: "Worm",
    foodPlural: "Worms",
    label: "Puget Sound Garter (eats worms)",
  },
  green: {
    id: "green",
    name: "Green Snake",
    foodType: "cricket",
    foodLabel: "Cricket",
    foodPlural: "Crickets",
    label: "Green Snake (eats crickets)",
  },
  "african-egg-eater": {
    id: "african-egg-eater",
    name: "African Egg Eater",
    foodType: "egg",
    foodLabel: "Egg",
    foodPlural: "Eggs",
    label: "African Egg Eater (eats eggs)",
  },
  "european-grass": {
    id: "european-grass",
    name: "European Grass Snake",
    foodType: "frog",
    foodLabel: "Frog",
    foodPlural: "Frogs",
    label: "European Grass Snake (eats frogs)",
  },
};

export const SNAKE_SPECIES_LIST = Object.values(SNAKE_SPECIES);

export function getSpeciesInfo(speciesId) {
  return SNAKE_SPECIES[speciesId] || SNAKE_SPECIES[DEFAULT_SPECIES_ID];
}
