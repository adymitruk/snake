# EMD: Snake Game

**USRs:** Player, System
**SVCs:** Game

**COMs:**
- COM Start Game
  - properties: gameId, playerName, gridSize, speed
  - from: SCR Start Screen
  - to: EVT Game Started
- COM Spawn Food
  - properties: gameId, foodX, foodY
  - from: PRO Food Spawner
  - to: EVT Food Spawned
- COM Change Direction
  - properties: gameId, tick, requestedDirection
  - from: SCR Game Controls
  - to: ERR Reversal Not Allowed
  - fails: ERR Reversal Not Allowed → SCR Game Controls
- COM Pause Game
  - properties: gameId, tick
  - from: SCR Game Controls
  - to: EVT Game Paused
- COM Resume Game
  - properties: gameId
  - from: SCR Game Controls
  - to: EVT Game Resumed
- COM Branch Game
  - properties: gameId, parentGameId, branchTick
  - from: SCR Game Controls
  - to: EVT Game Branched
**EVTs:**
- EVT Game Started (Game)
  - properties: gameId, playerName, gridSize, speed
  - from: COM Start Game
  - to: RMO Food Spawn TODO, RMO Game Board, RMO Leaderboard
- EVT Food Spawned (Game)
  - properties: gameId, foodX, foodY
  - from: COM Spawn Food
  - to: RMO Food Spawn TODO, RMO Game Board, RMO Leaderboard
- EVT Direction Changed (Game)
  - properties: gameId, tick, direction
  - from: COM Change Direction
  - to: RMO Game Board, RMO Food Spawn TODO, RMO Leaderboard
- EVT Game Paused (Game)
  - properties: gameId, tick
  - from: COM Pause Game
  - to: RMO Game Board
- EVT Game Resumed (Game)
  - properties: gameId
  - from: COM Resume Game
  - to: RMO Game Board, RMO Leaderboard
- EVT Game Branched (Game)
  - properties: gameId, parentGameId, branchTick
  - from: COM Branch Game
  - to: RMO Game Board, RMO Leaderboard
**RMOs:**
- RMO Food Spawn TODO (Game)
  - properties: gameId, gridSize, occupiedCells, status
  - from: EVT Game Started, EVT Food Spawned, EVT Direction Changed
  - to: PRO Food Spawner
- RMO Game Board (Game)
  - properties: gameId, playerName, gridSize, tick, direction, body, length, food, score, status
  - from: EVT Game Started, EVT Food Spawned, EVT Direction Changed, EVT Game Paused, EVT Game Resumed, EVT Game Branched
  - to: SCR Game Board
- RMO Leaderboard (Game)
  - collections: Leaderboard [playerName, score, gridSize]; lookups [gameId, playerName, gridSize, score]
  - from: EVT Game Started, EVT Food Spawned, EVT Direction Changed, EVT Game Resumed, EVT Game Branched
  - to: SCR Leaderboard

**WFLs:**
- WFL1 Start a new game: SLC1.1–SLC1.5
- WFL2 Steer the snake: SLC2.1–SLC2.4
- WFL3 Spawn next food when apple is reached: SLC3.1–SLC3.4
- WFL4 Pause, resume, and branch game: SLC4.1–SLC4.6
- WFL5 View game over and leaderboard: SLC5.1–SLC5.2

**MAPs:**
- MAP Initial Occupied: gridSize → occupiedCells, status, on → RMO Food Spawn TODO (SLC1.2)
- MAP Initial Board: gridSize, speed, foodX, foodY → tick, direction, body, length, food, score, status, on → RMO Game Board (SLC1.5)
- MAP Derive Ledger: gridSize, foodX, foodY, direction → score, on → RMO Leaderboard (SLC5.2)

**ERRs:**
- ERR Reversal Not Allowed, on COM Change Direction (SLC2.1) → SCR Game Controls (SLC2.2)

**Diagram:**

| | SLC1.1 | SLC1.2 | SLC1.3 | SLC1.4 | SLC1.5 | SLC2.1 | SLC2.2 | SLC2.3 | SLC2.4 | SLC3.1 | SLC3.2 | SLC3.3 | SLC3.4 | SLC4.1 | SLC4.2 | SLC4.3 | SLC4.4 | SLC4.5 | SLC4.6 | SLC5.1 | SLC5.2 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **WFL** | WFL1 Start a new game | WFL1 | WFL1 | WFL1 | WFL1 | WFL2 Steer the snake | WFL2 | WFL2 | WFL2 | WFL3 Spawn next food when apple is reached | WFL3 | WFL3 | WFL3 | WFL4 Pause, resume, and branch game | WFL4 | WFL4 | WFL4 | WFL4 | WFL4 | WFL5 View game over and leaderboard | WFL5 |
| **UBA: Player** | SCR Start Screen | | | | SCR Game Board | SCR Game Controls | SCR Game Controls | SCR Game Controls | SCR Game Board | | | | SCR Game Board | SCR Game Controls | SCR Game Board | SCR Game Controls | SCR Game Board | SCR Game Controls | SCR Game Board | SCR Game Over | SCR Leaderboard |
| **UBA: System** | | PRO Food Spawner | PRO Food Spawner | | | | | | | PRO Food Spawner | PRO Food Spawner | | | | | | | | | | |
| **MBA** | COM Start Game | RMO Food Spawn TODO ← MAP Initial Occupied | COM Spawn Food | RMO Food Spawn TODO ← MAP Spawn Completed | RMO Game Board ← MAP Initial Board | COM Change Direction | | COM Change Direction | RMO Game Board | RMO Food Spawn TODO ← MAP Detect Consumption | COM Spawn Food | RMO Food Spawn TODO ← MAP Spawn Completed | RMO Game Board ← MAP Derive Growth & Food | COM Pause Game | RMO Game Board ← MAP Pause State | COM Resume Game | RMO Game Board ← MAP Resume State | COM Branch Game | RMO Game Board ← MAP Branch Timeline | RMO Game Board ← MAP Derive Collision | RMO Leaderboard ← MAP Derive Ledger |
| **LBA: Game** | EVT Game Started | | EVT Food Spawned | | | ERR Reversal Not Allowed | | EVT Direction Changed | | | EVT Food Spawned | | | EVT Game Paused | | EVT Game Resumed | | EVT Game Branched | | | |
| **GWT** | yes | | yes | | | yes | | yes | | yes | | | yes | yes | | yes | | yes | yes | yes | yes |

**Slice types:**
- COM slices: SLC1.1, SLC1.3, SLC2.1 (ERR), SLC2.3, SLC3.2, SLC4.1, SLC4.3, SLC4.5
- RMO slices: SLC1.2, SLC1.4, SLC1.5, SLC2.4, SLC3.1, SLC3.3, SLC3.4, SLC4.2, SLC4.4, SLC4.6, SLC5.1, SLC5.2
- NAV slices: SLC2.2

**Arrows between SLCs:**
- EVT Game Started (SLC1.1) → RMO Food Spawn TODO (SLC1.2)
- EVT Food Spawned (SLC1.3) → RMO Food Spawn TODO (SLC1.4)
- EVT Game Started (SLC1.1) → RMO Game Board (SLC1.5)
- EVT Food Spawned (SLC1.3) → RMO Game Board (SLC1.5)
- ERR Reversal Not Allowed (SLC2.1) → SCR Game Controls (SLC2.2)
- EVT Direction Changed (SLC2.3) → RMO Game Board (SLC2.4)
- EVT Game Started (SLC1.1) → RMO Food Spawn TODO (SLC3.1)
- EVT Food Spawned (SLC1.3) → RMO Food Spawn TODO (SLC3.1)
- EVT Direction Changed (SLC2.3) → RMO Food Spawn TODO (SLC3.1)
- EVT Food Spawned (SLC3.2) → RMO Food Spawn TODO (SLC3.3)
- EVT Food Spawned (SLC3.2) → RMO Game Board (SLC3.4)
- EVT Game Paused (SLC4.1) → RMO Game Board (SLC4.2)
- EVT Game Resumed (SLC4.3) → RMO Game Board (SLC4.4)
- EVT Game Resumed (SLC4.3) → RMO Game Board (SLC5.1)
- EVT Game Started (SLC1.1) → RMO Leaderboard (SLC5.2)
- EVT Food Spawned (SLC1.3) → RMO Leaderboard (SLC5.2)
- EVT Direction Changed (SLC2.3) → RMO Leaderboard (SLC5.2)
- EVT Food Spawned (SLC3.2) → RMO Leaderboard (SLC5.2)
- EVT Game Resumed (SLC4.3) → RMO Leaderboard (SLC5.2)
- EVT Game Started (SLC1.1) → RMO Game Board (SLC4.6)
- EVT Food Spawned (SLC1.3) → RMO Game Board (SLC4.6)
- EVT Direction Changed (SLC2.3) → RMO Game Board (SLC4.6)
- EVT Game Branched (SLC4.5) → RMO Game Board (SLC4.6)
- EVT Game Branched (SLC4.5) → RMO Game Board (SLC5.1)
- EVT Game Branched (SLC4.5) → RMO Leaderboard (SLC5.2)

**Properties:**

**WFL1 Start a new game (SLC1.1–SLC1.5)**

**SLC1.1 (COM slice)**
- SCR Start Screen (Player):
  - area New Snake Game: Player name (playerName) = Ada; Grid size 5x515x1520x2025x25 (gridSize) = 5x5; SlowNormalFast (speed) = Normal; button Start Game
- COM Start Game: gameId = G-1, playerName = Ada, gridSize = 5x5, speed = Normal
- EVT Game Started (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, speed = Normal
- GWT timeline A:
  - COM Start Game: gameId = G-1, playerName = Ada, gridSize = 5x5, speed = Normal
  - EVT Game Started: gameId = G-1, playerName = Ada, gridSize = 5x5, speed = Normal
- GWT timeline B:
  - COM Start Game: gameId = G-2, playerName = , gridSize = 5x5, speed = Normal
  - ERR Invalid Game Config: message = Player name is required

**SLC1.2 (RMO slice)**
- PRO Food Spawner (System): foodX = 2, foodY = 4
- RMO Food Spawn TODO (Game): gameId = G-1, gridSize = 5x5, occupiedCells = (2,2);(1,2);(0,2), status = Needs Food
  - MAP Initial Occupied: gridSize → occupiedCells, status

**SLC1.3 (COM slice)**
- PRO Food Spawner (System)
- COM Spawn Food: gameId = G-1, foodX = 2, foodY = 4
- EVT Food Spawned (Game): gameId = G-1, foodX = 2, foodY = 4
- GWT timeline:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - COM Spawn Food: gameId = G-1, foodX = 2, foodY = 4
  - EVT Food Spawned: gameId = G-1, foodX = 2, foodY = 4

**SLC1.4 (RMO slice)**
- RMO Food Spawn TODO (Game): gameId = G-1, foodX = 2, foodY = 4, status = Spawned
  - MAP Spawn Completed: foodX, foodY → status

**SLC1.5 (RMO slice)**
- SCR Game Board (Player):
  - area Snake Board: Player (playerName) = Ada; Grid (gridSize) = 5x5; tick = 0; score = 0; length = 3; direction = RIGHT; Snake (body) = (2,2);(1,2);(0,2); Apple (food) = (2,4); status = Running
- RMO Game Board (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, tick = 0, direction = RIGHT, body = (2,2);(1,2);(0,2), length = 3, food = (2,4), score = 0, status = Running
  - MAP Initial Board: gridSize, speed, foodX, foodY → tick, direction, body, length, food, score, status

**WFL2 Steer the snake (SLC2.1–SLC2.4)**

**SLC2.1 (COM slice, ERR)**
- SCR Game Controls (Player):
  - area Controls: Key pressed (requestedDirection) = LEFT; button Turn Left
- COM Change Direction: gameId = G-1, tick = 0, requestedDirection = LEFT
- ERR Reversal Not Allowed (Game): gameId = G-1, tick = 0, requestedDirection = LEFT, message = Cannot reverse 180 degrees from RIGHT to LEFT
- GWT timeline:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - COM Change Direction: gameId = G-1, tick = 0, requestedDirection = LEFT
  - ERR Reversal Not Allowed: message = Cannot reverse 180 degrees from RIGHT to LEFT

**SLC2.2 (NAV slice)**
- SCR Game Controls (Player):
  - area Controls: Error (message) = Cannot reverse 180 degrees from RIGHT to LEFT; Key pressed = LEFT

**SLC2.3 (COM slice)**
- SCR Game Controls (Player):
  - area Controls: Key pressed (direction) = DOWN; button Turn Down
- COM Change Direction: gameId = G-1, tick = 0, direction = DOWN
- EVT Direction Changed (Game): gameId = G-1, tick = 0, direction = DOWN
- GWT timeline:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - COM Change Direction: gameId = G-1, tick = 0, direction = DOWN
  - EVT Direction Changed: gameId = G-1, tick = 0, direction = DOWN

**SLC2.4 (RMO slice)**
- SCR Game Board (Player):
  - area Snake Board: Player (playerName) = Ada; Grid (gridSize) = 5x5; tick = 0; score = 0; length = 3; direction = DOWN; Snake (body) = (2,2);(1,2);(0,2); Apple (food) = (2,4); status = Running
- RMO Game Board (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, tick = 0, direction = DOWN, body = (2,2);(1,2);(0,2), length = 3, food = (2,4), score = 0, status = Running

**WFL3 Spawn next food when apple is reached (SLC3.1–SLC3.4)**

**SLC3.1 (RMO slice)**
- PRO Food Spawner (System): foodX = 4, foodY = 1
- RMO Food Spawn TODO (Game): gameId = G-1, gridSize = 5x5, occupiedCells = (2,4);(2,3);(2,2);(1,2), status = Needs Food
  - MAP Detect Consumption: tick, direction → occupiedCells, status
- GWT timeline:
  - RMO Food Spawn TODO: gameId = G-1, gridSize = 5x5, occupiedCells = (2,2);(1,2);(0,2), status = Spawned
  - EVT Food Spawned: gameId = G-1, foodX = 2, foodY = 4
  - RMO Food Spawn TODO: gameId = G-1, gridSize = 5x5, occupiedCells = (2,2);(1,2);(0,2), status = Spawned
  - EVT Direction Changed: gameId = G-1, tick = 0, direction = DOWN
  - RMO Food Spawn TODO: gameId = G-1, gridSize = 5x5, occupiedCells = (2,4);(2,3);(2,2);(1,2), status = Needs Food

**SLC3.2 (COM slice)**
- PRO Food Spawner (System)
- COM Spawn Food: gameId = G-1, foodX = 4, foodY = 1
- EVT Food Spawned (Game): gameId = G-1, foodX = 4, foodY = 1

**SLC3.3 (RMO slice)**
- RMO Food Spawn TODO (Game): gameId = G-1, foodX = 4, foodY = 1, status = Spawned
  - MAP Spawn Completed: foodX, foodY → status

**SLC3.4 (RMO slice)**
- SCR Game Board (Player):
  - area Snake Board: Player (playerName) = Ada; Grid (gridSize) = 5x5; tick = 2; score = 10; length = 4; direction = DOWN; Snake (body) = (2,4);(2,3);(2,2);(1,2); Apple (food) = (4,1); status = Running
- RMO Game Board (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, tick = 2, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), length = 4, food = (4,1), score = 10, status = Running
  - MAP Derive Growth & Food: foodX, foodY → tick, body, length, score, food
- GWT timeline:
  - RMO Game Board: gameId = G-1, tick = 0, direction = DOWN, body = (2,2);(1,2);(0,2), length = 3, food = (2,4), score = 0
  - EVT Food Spawned: gameId = G-1, foodX = 4, foodY = 1
  - RMO Game Board: gameId = G-1, tick = 2, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), length = 4, food = (4,1), score = 10

**WFL4 Pause, resume, and branch game (SLC4.1–SLC4.6)**

**SLC4.1 (COM slice)**
- SCR Game Controls (Player):
  - area Controls: button Pause
- COM Pause Game: gameId = G-1, tick = 2
- EVT Game Paused (Game): gameId = G-1, tick = 2
- GWT timeline A:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - COM Pause Game: gameId = G-1, tick = 2
  - EVT Game Paused: gameId = G-1, tick = 2
- GWT timeline B:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - EVT Direction Changed: gameId = G-1, tick = 0, direction = DOWN
  - COM Pause Game: gameId = G-1, tick = 3
  - ERR Game Not Running: message = Cannot pause after Game Over

**SLC4.2 (RMO slice)**
- SCR Game Board (Player):
  - area Snake Board: Player (playerName) = Ada; Grid (gridSize) = 5x5; tick = 2; score = 10; length = 4; direction = DOWN; Snake (body) = (2,4);(2,3);(2,2);(1,2); Apple (food) = (4,1); status = Paused
- RMO Game Board (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, tick = 2, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), length = 4, food = (4,1), score = 10, status = Paused
  - MAP Pause State: tick → status

**SLC4.3 (COM slice)**
- SCR Game Controls (Player):
  - area Controls: button Resume
- COM Resume Game: gameId = G-1
- EVT Game Resumed (Game): gameId = G-1
- GWT timeline:
  - EVT Game Paused: gameId = G-1, tick = 2
  - COM Resume Game: gameId = G-1
  - EVT Game Resumed: gameId = G-1

**SLC4.4 (RMO slice)**
- SCR Game Board (Player):
  - area Snake Board: Player (playerName) = Ada; Grid (gridSize) = 5x5; tick = 2; score = 10; length = 4; direction = DOWN; Snake (body) = (2,4);(2,3);(2,2);(1,2); Apple (food) = (4,1); status = Running
- RMO Game Board (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, tick = 2, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), length = 4, food = (4,1), score = 10, status = Running
  - MAP Resume State: gameId → status

**SLC4.5 (COM slice)**
- SCR Game Controls (Player):
  - parentGameId = G-1; branchTick = 1; button Branch Game
- COM Branch Game: gameId = G-2, parentGameId = G-1, branchTick = 1
- EVT Game Branched (Game): gameId = G-2, parentGameId = G-1, branchTick = 1
- GWT timeline A:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - COM Branch Game: gameId = G-2, parentGameId = G-1, branchTick = 1
  - EVT Game Branched: gameId = G-2, parentGameId = G-1, branchTick = 1
- GWT timeline B:
  - EVT Game Started: gameId = G-1, gridSize = 5x5, speed = Normal
  - COM Branch Game: gameId = G-2, parentGameId = G-1, branchTick = -1
  - ERR Invalid Branch Tick: message = Branch tick must be a non-negative integer

**SLC4.6 (RMO slice)**
- SCR Game Board (Player):
  - playerName = Ada; gridSize = 5x5; tick = 1; score = 0; length = 3; direction = DOWN; body = (2,3);(2,2);(1,2); food = (2,4); status = Running
- RMO Game Board (Game): gameId = G-2, playerName = Ada, gridSize = 5x5, tick = 1, direction = DOWN, body = (2,3);(2,2);(1,2), length = 3, food = (2,4), score = 0, status = Running
  - MAP Branch Timeline: parentGameId, branchTick, foodX, foodY, direction → tick, body, length, food, score, status
- GWT timeline:
  - RMO Game Board: gameId = G-1, tick = 3, status = Game Over
  - EVT Game Branched: gameId = G-2, parentGameId = G-1, branchTick = 1
  - RMO Game Board: gameId = G-2, tick = 1, body = (2,3);(2,2);(1,2), score = 0, status = Running

**WFL5 View game over and leaderboard (SLC5.1–SLC5.2)**

**SLC5.1 (RMO slice)**
- SCR Game Over (Player):
  - area Game Over: Player (playerName) = Ada; Final score (score) = 10; Cause (reason) = Hit Wall; status = Game Over; button Play Again
- RMO Game Board (Game): gameId = G-1, playerName = Ada, gridSize = 5x5, tick = 3, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), length = 4, food = (4,1), score = 10, status = Game Over, reason = Hit Wall
  - MAP Derive Collision: gameId → tick, status, reason
- GWT timeline A:
  - RMO Game Board: gameId = G-1, tick = 2, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), score = 10, status = Running, reason = 
  - EVT Game Resumed: gameId = G-1
  - RMO Game Board: gameId = G-1, tick = 3, direction = DOWN, body = (2,4);(2,3);(2,2);(1,2), score = 10, status = Game Over, reason = Hit Wall
- GWT timeline B:
  - RMO Game Board: gameId = G-3, tick = 4, direction = LEFT, body = (3,3);(4,3);(4,2);(3,2);(2,2), score = 20, status = Running, reason = 
  - EVT Direction Changed: gameId = G-3, tick = 4, direction = UP
  - RMO Game Board: gameId = G-3, tick = 5, direction = UP, body = (3,3);(4,3);(4,2);(3,2);(2,2), score = 20, status = Game Over, reason = Hit Self

**SLC5.2 (RMO slice)**
- SCR Leaderboard (Player):
  - area High Scores: playerName = Ada; score = 10; gridSize = 5x5; button Play Again
- RMO Leaderboard (Game): Leaderboard playerName = Ada, score = 10, gridSize = 5x5; lookups gameId = G-1, playerName = Ada, gridSize = 5x5, score = 10
  - MAP Derive Ledger: gridSize, foodX, foodY, direction → score
- EMD GWT timeline (emd-gwt-rmo-leaderboard):
  - RMO Leaderboard: Leaderboard (empty) [playerName, score, gridSize]; lookups (empty) [gameId, playerName, gridSize, score]
  - EVT Game Started: gameId = G-1, playerName = Ada, gridSize = 5x5, speed = Normal
  - RMO Leaderboard: Leaderboard (empty) [playerName, score, gridSize]; lookups gameId = G-1, playerName = Ada, gridSize = 5x5, score = 0
  - EVT Food Spawned: gameId = G-1, foodX = 2, foodY = 4
  - EVT Direction Changed: gameId = G-1, tick = 0, direction = DOWN
  - EVT Food Spawned: gameId = G-1, foodX = 4, foodY = 1
  - RMO Leaderboard: Leaderboard (empty) [playerName, score, gridSize]; lookups gameId = G-1, playerName = Ada, gridSize = 5x5, score = 10
  - EVT Game Resumed: gameId = G-1
  - RMO Leaderboard: Leaderboard playerName = Ada, score = 10, gridSize = 5x5; lookups gameId = G-1, playerName = Ada, gridSize = 5x5, score = 10
- GWT timeline B:
  - RMO Leaderboard: Leaderboard playerName = Ada, score = 10, gridSize = 5x5; lookups gameId = G-1, playerName = Ada, gridSize = 5x5, score = 10
  - EVT Game Started: gameId = G-2, playerName = Bob, gridSize = 20x20, speed = Normal
  - EVT Food Spawned: gameId = G-2, foodX = 12, foodY = 10
  - EVT Food Spawned: gameId = G-2, foodX = 14, foodY = 10
  - EVT Food Spawned: gameId = G-2, foodX = 16, foodY = 10
  - RMO Leaderboard: Leaderboard playerName = Bob, score = 20, gridSize = 20x20; playerName = Ada, score = 10, gridSize = 5x5; lookups gameId = G-1, playerName = Ada, gridSize = 5x5, score = 10; gameId = G-2, playerName = Bob, gridSize = 20x20, score = 20

