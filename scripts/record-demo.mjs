import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(__dirname, "..");
const assetsDir = path.join(projectDir, "assets");
const FONT_PATH = "/usr/share/fonts/noto/NotoSans-Bold.ttf";
const CHROME_BIN = "/usr/bin/google-chrome-stable";

const VIEWPORT_W = 1280;
const VIEWPORT_H = 980;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const DIR_TO_KEY = {
  UP: "ArrowUp",
  DOWN: "ArrowDown",
  LEFT: "ArrowLeft",
  RIGHT: "ArrowRight",
};

const DIR_DELTA = {
  UP: { dx: 0, dy: -1 },
  DOWN: { dx: 0, dy: 1 },
  LEFT: { dx: -1, dy: 0 },
  RIGHT: { dx: 1, dy: 0 },
};

const OPPOSITE = {
  UP: "DOWN",
  DOWN: "UP",
  LEFT: "RIGHT",
  RIGHT: "LEFT",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startStaticServer(rootDir) {
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || "/").split("?")[0];
    let relPath = decodeURIComponent(reqUrl === "/" ? "/index.html" : reqUrl);
    relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, "");
    const filePath = path.join(rootDir, relPath);
    if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function launchChrome(userDataDir) {
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--window-size=${VIEWPORT_W},${VIEWPORT_H}`,
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ];
  const proc = spawn(CHROME_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });

  const wsBrowserUrl = await new Promise((resolve, reject) => {
    let stderrBuf = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools endpoint. stderr:\n${stderrBuf}`));
    }, 15000);

    const onData = (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        proc.stderr.off("data", onData);
        resolve(m[1]);
      }
    };
    proc.stderr.on("data", onData);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}). stderr:\n${stderrBuf}`));
    });
  });

  const parsed = new URL(wsBrowserUrl);
  const httpBase = `http://127.0.0.1:${parsed.port}`;

  let pageTarget = null;
  for (let i = 0; i < 30; i += 1) {
    const res = await fetch(`${httpBase}/json/list`);
    const targets = await res.json();
    pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (pageTarget) break;
    await sleep(100);
  }
  if (!pageTarget) {
    throw new Error("Could not find CDP page target");
  }
  return { proc, wsUrl: pageTarget.webSocketDebuggerUrl };
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (err) => reject(err));
    });
    this.ws.addEventListener("message", (msg) => {
      const payload = JSON.parse(typeof msg.data === "string" ? msg.data : msg.data.toString("utf8"));
      if (payload.id != null) {
        const entry = this.pending.get(payload.id);
        if (entry) {
          this.pending.delete(payload.id);
          if (payload.error) {
            entry.reject(new Error(`CDP ${entry.method}: ${payload.error.message}`));
          } else {
            entry.resolve(payload.result);
          }
        }
      } else if (payload.method) {
        const list = this.events.get(payload.method);
        if (list) {
          for (const fn of list) fn(payload.params);
        }
      }
    });
  }

  async connect() {
    await this.ready;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  once(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      const handler = (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      };
      const off = () => {
        const list = this.events.get(method);
        if (!list) return;
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
      };
      const list = this.events.get(method) || [];
      list.push(handler);
      this.events.set(method, list);
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async clickSelector(selector) {
    const box = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, disabled: !!el.disabled };
    })()`);
    if (!box || box.w === 0 || box.h === 0 || box.disabled) {
      throw new Error(`Element not clickable: ${selector} (${JSON.stringify(box)})`);
    }
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: box.x,
      y: box.y,
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: box.x,
      y: box.y,
      button: "left",
      clickCount: 1,
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: box.x,
      y: box.y,
      button: "left",
      clickCount: 1,
    });
    await this.eval(`window.scrollTo(0, 0)`);
  }

  async pressKey(code, key = code) {
    await this.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      code,
      key,
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      code,
      key,
    });
  }

  close() {
    try {
      this.ws.close();
    } catch (_) {}
  }
}

/**
 * Inspect canvas pixels + HUD from the live DOM inside the page.
 * Does not touch internal game state; derives next safe steering move using canvas pixels.
 */
async function readBoardFromPage(cdp, gridN = 15) {
  return cdp.eval(`(() => {
    const status = document.getElementById("hud-status")?.textContent?.trim() || "";
    const tick = Number(document.getElementById("hud-tick")?.textContent?.trim() || "0");
    const score = Number(document.getElementById("hud-score")?.textContent?.trim() || "0");
    const direction = document.getElementById("hud-direction")?.textContent?.trim() || "RIGHT";
    const headsCount = Number(document.getElementById("scrub-heads-count")?.textContent?.trim() || "0");
    const scrubVal = Number(document.getElementById("history-scrubber")?.value || "0");
    const hasBranchedEvt = [...document.querySelectorAll("#event-log .evt-row")]
      .some((li) => li.textContent.includes("Game Branched"));

    const canvas = document.getElementById("board-canvas");
    if (!canvas) return { status, tick, score, direction, headsCount, scrubVal, hasBranchedEvt, head: null, food: null, body: [] };
    const ctx = canvas.getContext("2d");
    const size = canvas.width;
    const cell = size / ${gridN};
    const img = ctx.getImageData(0, 0, size, size).data;

    let head = null;
    let food = null;
    const body = [];

    for (let y = 0; y < ${gridN}; y += 1) {
      for (let x = 0; x < ${gridN}; x += 1) {
        const px = Math.floor((x + 0.5) * cell);
        const py = Math.floor((y + 0.5) * cell);
        const idx = (py * size + px) * 4;
        const r = img[idx];
        const g = img[idx + 1];
        const b = img[idx + 2];

        // Food: #f43f5e -> (244, 63, 94)
        if (r > 200 && g < 110 && b < 130) {
          food = { x, y };
        } else if (g > 205 && r >= 55 && r <= 110 && b > 105) {
          // Head: #4ade80 -> (74, 222, 128)
          head = { x, y };
        } else if (g > 135 && r < 55) {
          // Body: #22c55e / #16a34a
          body.push({ x, y });
        }
      }
    }
    return { status, tick, score, direction, headsCount, scrubVal, hasBranchedEvt, head, food, body };
  })()`);
}

function chooseSafeDirToFood(board, gridN = 15) {
  const { head, food, body, direction } = board;
  if (!head) return null;

  const blocked = new Set(body.map((c) => `${c.x},${c.y}`));
  const dirs = ["UP", "RIGHT", "DOWN", "LEFT"];

  // BFS from head to food, respecting non-180-reversal on the first step
  if (food) {
    const queue = [];
    const visited = new Set([`${head.x},${head.y}`]);

    for (const d of dirs) {
      if (OPPOSITE[direction] === d) continue;
      const nx = head.x + DIR_DELTA[d].dx;
      const ny = head.y + DIR_DELTA[d].dy;
      if (nx < 0 || nx >= gridN || ny < 0 || ny >= gridN) continue;
      if (blocked.has(`${nx},${ny}`)) continue;
      if (nx === food.x && ny === food.y) return d;
      const k = `${nx},${ny}`;
      visited.add(k);
      queue.push({ x: nx, y: ny, firstDir: d });
    }

    while (queue.length > 0) {
      const cur = queue.shift();
      for (const d of dirs) {
        const nx = cur.x + DIR_DELTA[d].dx;
        const ny = cur.y + DIR_DELTA[d].dy;
        if (nx < 0 || nx >= gridN || ny < 0 || ny >= gridN) continue;
        const k = `${nx},${ny}`;
        if (visited.has(k) || blocked.has(k)) continue;
        if (nx === food.x && ny === food.y) return cur.firstDir;
        visited.add(k);
        queue.push({ x: nx, y: ny, firstDir: cur.firstDir });
      }
    }
  }

  // Fallback: pick non-reversing safe move maximizing reachable open cells (flood fill)
  let bestDir = null;
  let bestArea = -1;
  for (const d of dirs) {
    if (OPPOSITE[direction] === d) continue;
    const nx = head.x + DIR_DELTA[d].dx;
    const ny = head.y + DIR_DELTA[d].dy;
    if (nx < 0 || nx >= gridN || ny < 0 || ny >= gridN) continue;
    if (blocked.has(`${nx},${ny}`)) continue;
    const seen = new Set([`${nx},${ny}`]);
    const q = [{ x: nx, y: ny }];
    while (q.length > 0) {
      const p = q.shift();
      for (const d2 of dirs) {
        const ax = p.x + DIR_DELTA[d2].dx;
        const ay = p.y + DIR_DELTA[d2].dy;
        if (ax < 0 || ax >= gridN || ay < 0 || ay >= gridN) continue;
        const key = `${ax},${ay}`;
        if (seen.has(key) || blocked.has(key)) continue;
        seen.add(key);
        q.push({ x: ax, y: ay });
      }
    }
    if (seen.size > bestArea) {
      bestArea = seen.size;
      bestDir = d;
    }
  }
  return bestDir;
}

function chooseCrashDirection(board, gridN = 15) {
  const { head, direction } = board;
  if (!head) return null;
  const candidates = [
    { dir: "UP", dist: head.y },
    { dir: "DOWN", dist: gridN - 1 - head.y },
    { dir: "LEFT", dist: head.x },
    { dir: "RIGHT", dist: gridN - 1 - head.x },
  ]
    .filter((c) => OPPOSITE[direction] !== c.dir)
    .sort((a, b) => a.dist - b.dist);
  return candidates[0]?.dir || direction;
}

async function runAutopilot(cdp, { targetScore, mode = "eat", gridN = 15, timeoutMs = 45000 }) {
  const startMs = Date.now();
  let lastSteeredTick = -1;
  let lastBoard = null;

  while (Date.now() - startMs < timeoutMs) {
    const board = await readBoardFromPage(cdp, gridN);
    lastBoard = board;
    if (mode === "eat") {
      if (board.status === "Game Over") {
        throw new Error(`Snake died unexpectedly at tick ${board.tick}, score ${board.score}`);
      }
      if (board.score >= targetScore) {
        return board;
      }
      const nextDir = chooseSafeDirToFood(board, gridN);
      if (
        nextDir &&
        nextDir !== board.direction &&
        OPPOSITE[board.direction] !== nextDir &&
        board.tick !== lastSteeredTick
      ) {
        await cdp.pressKey(DIR_TO_KEY[nextDir], DIR_TO_KEY[nextDir]);
        lastSteeredTick = board.tick;
      }
    } else if (mode === "crash") {
      if (board.status === "Game Over") {
        return board;
      }
      const crashDir = chooseCrashDirection(board, gridN);
      if (
        crashDir &&
        crashDir !== board.direction &&
        OPPOSITE[board.direction] !== crashDir &&
        board.tick !== lastSteeredTick
      ) {
        await cdp.pressKey(DIR_TO_KEY[crashDir], DIR_TO_KEY[crashDir]);
        lastSteeredTick = board.tick;
      }
    }
    await sleep(45);
  }
  throw new Error(`Autopilot timed out (${mode}, targetScore=${targetScore}): ${JSON.stringify(lastBoard)}`);
}

function runFfmpeg(args, label) {
  const res = spawnSync("ffmpeg", args, { stdio: "pipe", encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed (${label}):\n${res.stderr}`);
  }
}

async function main() {
  fs.mkdirSync(assetsDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "snake-demo-"));
  const framesDir = path.join(tmpDir, "frames");
  const profileDir = path.join(tmpDir, "chrome-profile");
  fs.mkdirSync(framesDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const { server, port } = await startStaticServer(projectDir);
  let chromeProc = null;
  let cdp = null;
  let capturing = false;
  let captureLoopPromise = null;

  try {
    const launched = await launchChrome(profileDir);
    chromeProc = launched.proc;
    cdp = new CdpClient(launched.wsUrl);
    await cdp.connect();

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT_W,
      height: VIEWPORT_H,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Clear saved storage & seed Math.random for clean, reproducible food spawns
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        try { localStorage.removeItem("snake-emd-game-v4"); } catch (_) {}
        let seed = 421337;
        Math.random = () => {
          seed |= 0;
          seed = (seed + 0x6D2B79F5) | 0;
          let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      })();`,
    });

    const loaded = cdp.once("Page.loadEventFired", 15000);
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` });
    await loaded;
    // Headless Chrome defaults to (hover: none); match desktop browser layout so board + scrubber + heads all fit in frame
    await cdp.eval(`(() => {
      const style = document.createElement("style");
      style.textContent = "#touch-controls { display: none !important; } .controls-bar .dpad { display: grid !important; }";
      document.head.appendChild(style);
    })()`);
    await sleep(300);

    const frames = [];
    let frameIdx = 0;
    capturing = true;

    captureLoopPromise = (async () => {
      while (capturing) {
        const t0 = Date.now();
        try {
          const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
          const file = path.join(framesDir, `frame-${String(frameIdx).padStart(5, "0")}.png`);
          fs.writeFileSync(file, Buffer.from(data, "base64"));
          frames.push({ file, tsMs: t0 });
          frameIdx += 1;
        } catch (err) {
          if (capturing) throw err;
          break;
        }
        const elapsed = Date.now() - t0;
        if (elapsed < 66) {
          await sleep(66 - elapsed);
        }
      }
    })();

    const recordStartMs = Date.now();
    const phase1StartMs = recordStartMs;

    // --- ACT 1: Playing the Game ---
    await sleep(500);
    await cdp.eval(`(() => {
      const grid = document.getElementById("input-grid");
      grid.value = "15x15";
      grid.dispatchEvent(new Event("change", { bubbles: true }));
      const spd = document.getElementById("input-speed");
      spd.value = "Normal";
      spd.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(350);
    await cdp.clickSelector("#btn-start");
    await sleep(150);

    // Eat 3 apples (score >= 30)
    await runAutopilot(cdp, { targetScore: 30, mode: "eat", gridN: 15 });
    // Keep playing a brief moment before crashing so score/turns settle clearly
    await sleep(250);
    const overBoard = await runAutopilot(cdp, { targetScore: 0, mode: "crash", gridN: 15 });
    const crashTick = overBoard.tick;
    await sleep(1350);

    // --- ACT 2: Scrubbing History ---
    const phase2StartMs = Date.now();
    await cdp.clickSelector("#btn-over-rewind");
    await sleep(450);

    const earliestTick = Math.max(4, crashTick - 22);
    for (let t = crashTick - 1; t >= earliestTick; t -= 1) {
      await cdp.eval(`(() => {
        const s = document.getElementById("history-scrubber");
        s.value = ${JSON.stringify(String(t))};
        s.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      await sleep(95);
    }
    await sleep(550);

    const minBranchTarget = Math.max(4, crashTick - 12);
    const maxBranchTarget = Math.max(minBranchTarget, crashTick - 8);
    let branchTick = minBranchTarget;

    for (let t = earliestTick + 1; t <= maxBranchTarget; t += 1) {
      await cdp.eval(`(() => {
        const s = document.getElementById("history-scrubber");
        s.value = ${JSON.stringify(String(t))};
        s.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      await sleep(105);
      const b = await readBoardFromPage(cdp, 15);
      const d = chooseSafeDirToFood(b, 15);
      if (t >= minBranchTarget && d) {
        branchTick = t;
        // Stop once we hit a good tick cleanly mid-turn
        if (t >= Math.max(4, crashTick - 10)) break;
      }
    }
    await sleep(750);

    // --- ACT 3: Forking History ---
    const phase3StartMs = Date.now();
    await cdp.clickSelector("#btn-scrub-resume");
    await sleep(100);

    const preForkBoard = await readBoardFromPage(cdp, 15);
    if (preForkBoard.headsCount < 2 || !preForkBoard.hasBranchedEvt) {
      throw new Error(`Fork did not activate after clicking #btn-scrub-resume: ${JSON.stringify(preForkBoard)}`);
    }
    const targetForkScore = Math.max(preForkBoard.score + 20, 40);
    const finalBoard = await runAutopilot(cdp, {
      targetScore: targetForkScore,
      mode: "eat",
      gridN: 15,
    });

    // Keep steering safely for ~1s more so the viewer clearly sees live post-fork play, higher score, and History Heads (2)
    await runAutopilot(cdp, {
      targetScore: finalBoard.score + 10,
      mode: "eat",
      gridN: 15,
    }).catch(() => {});
    await sleep(400);

    const verifyState = await readBoardFromPage(cdp, 15);
    if (verifyState.headsCount < 2 || !verifyState.hasBranchedEvt) {
      throw new Error(`Expected forked state, got headsCount=${verifyState.headsCount}, hasBranchedEvt=${verifyState.hasBranchedEvt}`);
    }

    // Stop screenshot loop cleanly
    capturing = false;
    await captureLoopPromise;

    if (frames.length < 20) {
      throw new Error(`Too few frames captured (${frames.length})`);
    }

    // Build concat manifest with real timestamps
    const firstTs = frames[0].tsMs;
    const phase2Sec = Number(((phase2StartMs - firstTs) / 1000).toFixed(3));
    const phase3Sec = Number(((phase3StartMs - firstTs) / 1000).toFixed(3));
    const totalSec = Number(((Date.now() - firstTs) / 1000).toFixed(3));

    const manifestLines = [];
    for (let i = 0; i < frames.length; i += 1) {
      const nextTs = i + 1 < frames.length ? frames[i + 1].tsMs : frames[i].tsMs + 150;
      const dur = Math.max(0.03, Math.min(1.5, (nextTs - frames[i].tsMs) / 1000));
      manifestLines.push(`file '${frames[i].file.replace(/'/g, "'\\''")}'`);
      manifestLines.push(`duration ${dur.toFixed(4)}`);
    }
    manifestLines.push(`file '${frames[frames.length - 1].file.replace(/'/g, "'\\''")}'`);
    const manifestPath = path.join(tmpDir, "frames.txt");
    fs.writeFileSync(manifestPath, manifestLines.join("\n") + "\n", "utf8");

    const mp4Path = path.join(assetsDir, "demo.mp4");
    const gifPath = path.join(assetsDir, "demo.gif");
    const posterPath = path.join(assetsDir, "demo-poster.png");
    const palettePath = path.join(tmpDir, "palette.png");

    // Note: No raw colons inside FFmpeg drawtext text='...'
    const filterComplex = [
      `pad=1280:1024:0:44:color=#0b101b`,
      `drawbox=x=0:y=43:w=1280:h=1:color=#253352:t=fill`,
      `drawtext=fontfile=${FONT_PATH}:text='STEP 1 / 3  ·  PLAYING GAME  (3NF Event Stream)':fontcolor=#4ade80:fontsize=18:x=24:y=13:enable='lt(t,${phase2Sec})'`,
      `drawtext=fontfile=${FONT_PATH}:text='STEP 2 / 3  ·  SCRUBBING HISTORY  (Deterministic Replay + Event Log Focus)':fontcolor=#38bdf8:fontsize=18:x=24:y=13:enable='between(t,${phase2Sec},${phase3Sec})'`,
      `drawtext=fontfile=${FONT_PATH}:text='STEP 3 / 3  ·  HISTORY FORKED  (Game Branched into New Timeline Head)':fontcolor=#fbbf24:fontsize=18:x=24:y=13:enable='gte(t,${phase3Sec})'`,
    ].join(",");

    runFfmpeg(
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        manifestPath,
        "-vf",
        filterComplex,
        "-fps_mode",
        "cfr",
        "-r",
        "20",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        mp4Path,
      ],
      "encode demo.mp4"
    );

    const encodeGif = (fps, width) => {
      runFfmpeg(
        [
          "-y",
          "-i",
          mp4Path,
          "-vf",
          `fps=${fps},scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
          palettePath,
        ],
        "palettegen"
      );
      runFfmpeg(
        [
          "-y",
          "-i",
          mp4Path,
          "-i",
          palettePath,
          "-lavfi",
          `fps=${fps},scale=${width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5`,
          gifPath,
        ],
        "paletteuse"
      );
    };

    encodeGif(10, 960);
    if (fs.statSync(gifPath).size > 6 * 1024 * 1024) {
      encodeGif(8, 840);
    }

    const posterSeek = Math.min(totalSec - 0.5, phase3Sec + 1.5).toFixed(2);
    runFfmpeg(
      ["-y", "-ss", posterSeek, "-i", mp4Path, "-frames:v", "1", posterPath],
      "extract poster"
    );

    console.log(
      JSON.stringify(
        {
          framesCaptured: frames.length,
          crashTick,
          branchTick,
          finalScore: verifyState.score,
          headsCount: verifyState.headsCount,
          hasBranchedEvt: verifyState.hasBranchedEvt,
          phase1Sec: 0,
          phase2Sec,
          phase3Sec,
          totalSec,
          files: {
            mp4Bytes: fs.statSync(mp4Path).size,
            gifBytes: fs.statSync(gifPath).size,
            posterBytes: fs.statSync(posterPath).size,
          },
        },
        null,
        2
      )
    );
  } finally {
    capturing = false;
    if (captureLoopPromise) {
      await captureLoopPromise.catch(() => {});
    }
    if (cdp) cdp.close();
    if (chromeProc && chromeProc.exitCode == null) {
      chromeProc.kill("SIGTERM");
      await sleep(300);
      if (chromeProc.exitCode == null) {
        chromeProc.kill("SIGKILL");
      }
    }
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
