import { DEFAULT_SPECIES_ID, getSpeciesInfo } from "./species.js";

let enhancedGridCacheCanvas = null;
let enhancedGridCacheKey = "";

const ENHANCED_DIR_ANGLES = {
  RIGHT: 0,
  DOWN: Math.PI / 2,
  LEFT: Math.PI,
  UP: -Math.PI / 2,
};

function getEnhancedGridCanvas(size, width, height) {
  const key = `${size}:${width}x${height}`;
  if (enhancedGridCacheCanvas && enhancedGridCacheKey === key) {
    return enhancedGridCacheCanvas;
  }

  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const octx = off.getContext("2d");
  if (octx) {
    const cellW = size / width;
    const cellH = size / height;

    octx.fillStyle = "#162018";
    octx.fillRect(0, 0, size, size);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        octx.fillStyle = (x + y) % 2 === 0 ? "#18241a" : "#1c291f";
        octx.fillRect(x * cellW, y * cellH, cellW + 0.4, cellH + 0.4);
      }
    }

    octx.strokeStyle = "#263629";
    octx.lineWidth = 1;
    for (let x = 1; x < width; x += 1) {
      const px = Math.round(x * cellW) + 0.5;
      octx.beginPath();
      octx.moveTo(px, 0);
      octx.lineTo(px, size);
      octx.stroke();
    }
    for (let y = 1; y < height; y += 1) {
      const py = Math.round(y * cellH) + 0.5;
      octx.beginPath();
      octx.moveTo(0, py);
      octx.lineTo(size, py);
      octx.stroke();
    }
  }

  enhancedGridCacheCanvas = off;
  enhancedGridCacheKey = key;
  return off;
}

function drawPooObstacle(ctx, x, y, cellW, cellH) {
  const cx = (x + 0.5) * cellW;
  const cy = (y + 0.5) * cellH;
  const unit = Math.min(cellW, cellH);

  ctx.save();

  // Muted hazard tile border so droppings read unmistakably as board obstacles
  const pad = unit * 0.1;
  ctx.strokeStyle = "rgba(217, 119, 6, 0.48)";
  ctx.fillStyle = "rgba(120, 53, 15, 0.16)";
  ctx.lineWidth = Math.max(1, unit * 0.055);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x * cellW + pad, y * cellH + pad, cellW - pad * 2, cellH - pad * 2, unit * 0.22);
  } else {
    ctx.rect(x * cellW + pad, y * cellH + pad, cellW - pad * 2, cellH - pad * 2);
  }
  ctx.fill();
  ctx.stroke();

  // Ground shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.beginPath();
  ctx.ellipse(cx + unit * 0.03, cy + unit * 0.1, unit * 0.31, unit * 0.23, 0, 0, Math.PI * 2);
  ctx.fill();

  // Coiled organic dark-brown reptile dropping
  const coils = [
    { dx: -0.05, dy: 0.11, rx: 0.24, ry: 0.125, rot: -0.18, c: "#432b19" },
    { dx: 0.05, dy: 0.02, rx: 0.22, ry: 0.115, rot: 0.22, c: "#543721" },
    { dx: -0.03, dy: -0.08, rx: 0.165, ry: 0.095, rot: -0.15, c: "#664329" },
  ];
  for (const coil of coils) {
    ctx.save();
    ctx.translate(cx + coil.dx * unit, cy + coil.dy * unit);
    ctx.rotate(coil.rot);
    ctx.fillStyle = coil.c;
    ctx.strokeStyle = "#29190d";
    ctx.lineWidth = Math.max(0.8, unit * 0.03);
    ctx.beginPath();
    ctx.ellipse(0, 0, coil.rx * unit, coil.ry * unit, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle sheen highlight on upper coil ridge
    ctx.fillStyle = "rgba(180, 134, 92, 0.26)";
    ctx.beginPath();
    ctx.ellipse(-coil.rx * unit * 0.15, -coil.ry * unit * 0.3, coil.rx * unit * 0.52, coil.ry * unit * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Characteristic pale urate cap on snake droppings
  ctx.save();
  ctx.translate(cx + unit * 0.14, cy - unit * 0.12);
  ctx.rotate(0.4);
  ctx.fillStyle = "#ebe4d6";
  ctx.strokeStyle = "#9c927e";
  ctx.lineWidth = Math.max(0.7, unit * 0.025);
  ctx.beginPath();
  ctx.ellipse(0, 0, unit * 0.11, unit * 0.075, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawWormPrey(ctx, cx, cy, unit) {
  ctx.save();
  ctx.translate(cx, cy);

  // Subtle shadow
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.42)";
  ctx.lineWidth = unit * 0.22;
  ctx.beginPath();
  ctx.moveTo(-unit * 0.28, unit * 0.22);
  ctx.bezierCurveTo(-unit * 0.14, -unit * 0.2, unit * 0.08, unit * 0.28, unit * 0.3, -unit * 0.14);
  ctx.stroke();

  // Main earthworm body
  const drawPath = () => {
    ctx.beginPath();
    ctx.moveTo(-unit * 0.3, unit * 0.18);
    ctx.bezierCurveTo(-unit * 0.16, -unit * 0.24, unit * 0.06, unit * 0.24, unit * 0.28, -unit * 0.18);
  };

  ctx.strokeStyle = "#7a302b";
  ctx.lineWidth = unit * 0.23;
  drawPath();
  ctx.stroke();

  ctx.strokeStyle = "#df7369";
  ctx.lineWidth = unit * 0.18;
  drawPath();
  ctx.stroke();

  // Paler clitellum band near anterior third
  ctx.strokeStyle = "#f4b29f";
  ctx.lineWidth = unit * 0.205;
  ctx.beginPath();
  ctx.moveTo(-unit * 0.08, -unit * 0.02);
  ctx.quadraticCurveTo(unit * 0.01, unit * 0.06, unit * 0.08, 0.04 * unit);
  ctx.stroke();

  // Annular segment rings along worm
  ctx.strokeStyle = "rgba(110, 35, 32, 0.55)";
  ctx.lineWidth = Math.max(0.8, unit * 0.026);
  const segPts = [
    [-0.24, 0.08, -0.5],
    [-0.17, -0.02, -0.2],
    [-0.1, -0.03, 0.2],
    [0.08, 0.04, 0.1],
    [0.16, -0.01, -0.4],
    [0.23, -0.09, -0.6],
  ];
  for (const [px, py, ang] of segPts) {
    ctx.save();
    ctx.translate(px * unit, py * unit);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, -unit * 0.085);
    ctx.lineTo(0, unit * 0.085);
    ctx.stroke();
    ctx.restore();
  }

  // Glossy specular sheen
  ctx.strokeStyle = "rgba(255, 224, 218, 0.45)";
  ctx.lineWidth = unit * 0.045;
  ctx.beginPath();
  ctx.moveTo(-unit * 0.26, unit * 0.13);
  ctx.bezierCurveTo(-unit * 0.14, -unit * 0.27, unit * 0.05, unit * 0.18, unit * 0.25, -unit * 0.21);
  ctx.stroke();

  ctx.restore();
}

function drawCricketPrey(ctx, cx, cy, unit) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.42);

  // Drop shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.beginPath();
  ctx.ellipse(unit * 0.03, unit * 0.06, unit * 0.28, unit * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();

  // Long sweeping curved antennae
  ctx.strokeStyle = "#b47b44";
  ctx.lineWidth = Math.max(0.8, unit * 0.028);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(unit * 0.2, -unit * 0.04);
  ctx.quadraticCurveTo(unit * 0.36, -unit * 0.24, unit * 0.42, -unit * 0.33);
  ctx.moveTo(unit * 0.2, unit * 0.04);
  ctx.quadraticCurveTo(unit * 0.36, unit * 0.24, unit * 0.42, unit * 0.33);
  ctx.stroke();

  // Front & mid legs
  ctx.strokeStyle = "#7c4a1e";
  ctx.lineWidth = Math.max(0.9, unit * 0.036);
  const legPairs = [
    [0.12, 0.2, 0.25, -0.22],
    [0.01, 0.05, 0.23, -0.26],
  ];
  for (const [x1, x2, y1, y2] of legPairs) {
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x1 * unit, s * 0.06 * unit);
      ctx.lineTo((x1 + 0.05) * unit, s * Math.abs(y1) * unit);
      ctx.lineTo(x2 * unit, s * Math.abs(y2) * unit);
      ctx.stroke();
    }
  }

  // Muscular bent jumping hind legs
  for (const s of [-1, 1]) {
    ctx.strokeStyle = "#5c3312";
    ctx.lineWidth = Math.max(1.2, unit * 0.062);
    ctx.beginPath();
    ctx.moveTo(-unit * 0.08, s * unit * 0.07);
    ctx.lineTo(-unit * 0.22, s * unit * 0.27);
    ctx.stroke();

    ctx.strokeStyle = "#945a28";
    ctx.lineWidth = Math.max(0.9, unit * 0.036);
    ctx.beginPath();
    ctx.moveTo(-unit * 0.22, s * unit * 0.27);
    ctx.lineTo(-unit * 0.36, s * unit * 0.12);
    ctx.stroke();
  }

  // Rear cerci (tail filaments)
  ctx.strokeStyle = "#9a602e";
  ctx.lineWidth = Math.max(0.8, unit * 0.025);
  ctx.beginPath();
  ctx.moveTo(-unit * 0.24, -unit * 0.02);
  ctx.lineTo(-unit * 0.35, -unit * 0.1);
  ctx.moveTo(-unit * 0.24, unit * 0.02);
  ctx.lineTo(-unit * 0.35, unit * 0.1);
  ctx.stroke();

  // Abdomen + folded veined wings
  ctx.fillStyle = "#6c3e19";
  ctx.strokeStyle = "#361d09";
  ctx.lineWidth = Math.max(0.8, unit * 0.03);
  ctx.beginPath();
  ctx.ellipse(-unit * 0.07, 0, unit * 0.19, unit * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Pronotum / thorax shield
  ctx.fillStyle = "#945824";
  ctx.beginPath();
  ctx.ellipse(unit * 0.08, 0, unit * 0.09, unit * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Wing texture lines
  ctx.strokeStyle = "rgba(220, 170, 110, 0.35)";
  ctx.lineWidth = Math.max(0.6, unit * 0.02);
  ctx.beginPath();
  ctx.moveTo(-unit * 0.2, -unit * 0.03);
  ctx.lineTo(unit * 0.02, -unit * 0.05);
  ctx.moveTo(-unit * 0.2, unit * 0.03);
  ctx.lineTo(unit * 0.02, unit * 0.05);
  ctx.stroke();

  // Head + compound eyes
  ctx.fillStyle = "#5c3312";
  ctx.beginPath();
  ctx.ellipse(unit * 0.19, 0, unit * 0.075, unit * 0.085, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#18100a";
  ctx.beginPath();
  ctx.arc(unit * 0.21, -unit * 0.055, unit * 0.028, 0, Math.PI * 2);
  ctx.arc(unit * 0.21, unit * 0.055, unit * 0.028, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawEggPrey(ctx, cx, cy, unit) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.32);

  // Drop shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.beginPath();
  ctx.ellipse(unit * 0.03, unit * 0.08, unit * 0.23, unit * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Asymmetric ovoid bird egg path (narrower at top, rounder at bottom)
  const rx = unit * 0.22;
  const ry = unit * 0.31;
  ctx.beginPath();
  ctx.moveTo(0, -ry);
  ctx.bezierCurveTo(rx * 0.9, -ry, rx * 1.05, ry * 0.2, rx * 0.88, ry * 0.58);
  ctx.bezierCurveTo(rx * 0.65, ry * 1.02, -rx * 0.65, ry * 1.02, -rx * 0.88, ry * 0.58);
  ctx.bezierCurveTo(-rx * 1.05, ry * 0.2, -rx * 0.9, -ry, 0, -ry);
  ctx.closePath();

  const grad = ctx.createRadialGradient(-rx * 0.32, -ry * 0.35, unit * 0.03, 0, 0, ry * 1.15);
  grad.addColorStop(0, "#fffdf6");
  grad.addColorStop(0.55, "#efe4cd");
  grad.addColorStop(1, "#bfa985");
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = "#8a7452";
  ctx.lineWidth = Math.max(0.9, unit * 0.032);
  ctx.stroke();

  // Delicate warm brown speckles
  ctx.save();
  ctx.clip();
  const speckles = [
    [-0.08, -0.14, 0.022],
    [0.07, -0.08, 0.018],
    [-0.02, 0.04, 0.025],
    [0.1, 0.12, 0.02],
    [-0.1, 0.14, 0.017],
    [0.02, 0.21, 0.022],
    [-0.05, -0.22, 0.015],
  ];
  ctx.fillStyle = "rgba(130, 96, 62, 0.55)";
  for (const [sx, sy, sr] of speckles) {
    ctx.beginPath();
    ctx.arc(sx * unit, sy * unit, sr * unit, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Specular highlight
  ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
  ctx.beginPath();
  ctx.ellipse(-rx * 0.32, -ry * 0.34, rx * 0.22, ry * 0.14, -0.35, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawFrogPrey(ctx, cx, cy, unit) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.28);

  // Shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.beginPath();
  ctx.ellipse(unit * 0.02, unit * 0.06, unit * 0.28, unit * 0.26, 0, 0, Math.PI * 2);
  ctx.fill();

  // Folded muscular hind legs
  for (const s of [-1, 1]) {
    ctx.fillStyle = "#3f7d29";
    ctx.strokeStyle = "#1f4214";
    ctx.lineWidth = Math.max(0.8, unit * 0.028);

    // Thigh
    ctx.beginPath();
    ctx.ellipse(-unit * 0.14, s * unit * 0.16, unit * 0.15, unit * 0.08, s * 0.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Shin + webbed foot
    ctx.beginPath();
    ctx.ellipse(-unit * 0.05, s * unit * 0.25, unit * 0.13, unit * 0.055, s * -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Front splayed arm + toes
    ctx.strokeStyle = "#4d9132";
    ctx.lineWidth = Math.max(1.1, unit * 0.048);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(unit * 0.08, s * unit * 0.1);
    ctx.lineTo(unit * 0.19, s * unit * 0.19);
    ctx.lineTo(unit * 0.25, s * unit * 0.14);
    ctx.stroke();
  }

  // Plump pear-shaped frog torso & rounded snout
  const bodyGrad = ctx.createRadialGradient(unit * 0.06, -unit * 0.04, unit * 0.03, 0, 0, unit * 0.28);
  bodyGrad.addColorStop(0, "#7bc950");
  bodyGrad.addColorStop(0.65, "#4b8c30");
  bodyGrad.addColorStop(1, "#2f5c1d");

  ctx.fillStyle = bodyGrad;
  ctx.strokeStyle = "#1a3810";
  ctx.lineWidth = Math.max(0.9, unit * 0.032);
  ctx.beginPath();
  ctx.moveTo(unit * 0.27, 0);
  ctx.bezierCurveTo(unit * 0.27, -unit * 0.15, unit * 0.08, -unit * 0.18, -unit * 0.12, -unit * 0.17);
  ctx.bezierCurveTo(-unit * 0.26, -unit * 0.14, -unit * 0.26, unit * 0.14, -unit * 0.12, unit * 0.17);
  ctx.bezierCurveTo(unit * 0.08, unit * 0.18, unit * 0.27, unit * 0.15, unit * 0.27, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Pale dorsolateral ridges + dark mossy dorsal spots
  ctx.strokeStyle = "rgba(187, 247, 150, 0.5)";
  ctx.lineWidth = Math.max(0.8, unit * 0.025);
  ctx.beginPath();
  ctx.moveTo(unit * 0.12, -unit * 0.075);
  ctx.lineTo(-unit * 0.15, -unit * 0.095);
  ctx.moveTo(unit * 0.12, unit * 0.075);
  ctx.lineTo(-unit * 0.15, unit * 0.095);
  ctx.stroke();

  ctx.fillStyle = "#264d17";
  for (const [dx, dy, r] of [
    [-0.02, -0.03, 0.035],
    [-0.1, 0.04, 0.032],
    [0.04, 0.045, 0.026],
  ]) {
    ctx.beginPath();
    ctx.arc(dx * unit, dy * unit, r * unit, 0, Math.PI * 2);
    ctx.fill();
  }

  // Prominent protruding golden-amber frog eyes
  for (const s of [-1, 1]) {
    const ex = unit * 0.17;
    const ey = s * unit * 0.105;
    ctx.fillStyle = "#f59e0b";
    ctx.strokeStyle = "#1a3810";
    ctx.lineWidth = Math.max(0.8, unit * 0.026);
    ctx.beginPath();
    ctx.arc(ex, ey, unit * 0.056, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#0b1108";
    ctx.beginPath();
    ctx.ellipse(ex + unit * 0.008, ey, unit * 0.032, unit * 0.022, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.beginPath();
    ctx.arc(ex + unit * 0.014, ey - unit * 0.014, unit * 0.014, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawSpeciesPrey(ctx, foodType, cx, cy, cellW, cellH) {
  const unit = Math.min(cellW, cellH);
  if (foodType === "worm") {
    drawWormPrey(ctx, cx, cy, unit);
  } else if (foodType === "cricket") {
    drawCricketPrey(ctx, cx, cy, unit);
  } else if (foodType === "egg") {
    drawEggPrey(ctx, cx, cy, unit);
  } else {
    drawFrogPrey(ctx, cx, cy, unit);
  }
}

function buildSnakeSpine(segs, cellW, cellH, unit, bulges, speciesId) {
  const n = segs.length;
  if (n === 0) return [];

  const centers = segs.map((s) => ({
    x: (s.x + 0.5) * cellW,
    y: (s.y + 0.5) * cellH,
  }));

  const rawPoints = [];
  if (n === 1) {
    rawPoints.push({ x: centers[0].x, y: centers[0].y, segFloat: 0 });
  } else {
    const m0 = {
      x: (centers[0].x + centers[1].x) * 0.5,
      y: (centers[0].y + centers[1].y) * 0.5,
    };
    const headSamples = 4;
    for (let k = 0; k < headSamples; k += 1) {
      const u = k / headSamples;
      rawPoints.push({
        x: centers[0].x + (m0.x - centers[0].x) * u,
        y: centers[0].y + (m0.y - centers[0].y) * u,
        segFloat: u * 0.5,
      });
    }

    const subSteps = 7;
    for (let i = 1; i < n - 1; i += 1) {
      const pIn = {
        x: (centers[i - 1].x + centers[i].x) * 0.5,
        y: (centers[i - 1].y + centers[i].y) * 0.5,
      };
      const ctrl = centers[i];
      const pOut = {
        x: (centers[i].x + centers[i + 1].x) * 0.5,
        y: (centers[i].y + centers[i + 1].y) * 0.5,
      };
      for (let k = 0; k < subSteps; k += 1) {
        const u = k / subSteps;
        const inv = 1 - u;
        rawPoints.push({
          x: inv * inv * pIn.x + 2 * inv * u * ctrl.x + u * u * pOut.x,
          y: inv * inv * pIn.y + 2 * inv * u * ctrl.y + u * u * pOut.y,
          segFloat: i - 0.5 + u,
        });
      }
    }

    const mLast = {
      x: (centers[n - 2].x + centers[n - 1].x) * 0.5,
      y: (centers[n - 2].y + centers[n - 1].y) * 0.5,
    };
    const tailTip = {
      x: mLast.x + (centers[n - 1].x - mLast.x) * 1.15,
      y: mLast.y + (centers[n - 1].y - mLast.y) * 1.15,
    };
    const tailSamples = 5;
    for (let k = 0; k <= tailSamples; k += 1) {
      const u = k / tailSamples;
      rawPoints.push({
        x: mLast.x + (tailTip.x - mLast.x) * u,
        y: mLast.y + (tailTip.y - mLast.y) * u,
        segFloat: n - 1 - 0.5 + u * 0.65,
      });
    }
  }

  const baseScale = speciesId === "green" ? 0.255 : speciesId === "african-egg-eater" ? 0.29 : 0.3;
  const bulgeGain = speciesId === "african-egg-eater" ? 0.68 : 0.5;
  const bulgeSpan = 1.05;
  const maxSeg = Math.max(1, n - 0.85);

  let arcLen = 0;
  for (let i = 0; i < rawPoints.length; i += 1) {
    const pt = rawPoints[i];
    if (i > 0) {
      const prev = rawPoints[i - 1];
      arcLen += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    }

    const prevPt = rawPoints[Math.max(0, i - 1)];
    const nextPt = rawPoints[Math.min(rawPoints.length - 1, i + 1)];
    let tx = nextPt.x - prevPt.x;
    let ty = nextPt.y - prevPt.y;
    const tLen = Math.hypot(tx, ty) || 1;
    tx /= tLen;
    ty /= tLen;
    const nx = -ty;
    const ny = tx;

    const progress = pt.segFloat / maxSeg;
    const neckTaper = pt.segFloat < 0.85 ? 0.86 + 0.14 * (pt.segFloat / 0.85) : 1;
    const tailRatio = progress > 0.62 ? Math.min(1, (progress - 0.62) / 0.38) : 0;
    const tailTaper = 1 - 0.82 * Math.pow(tailRatio, 1.35);

    let radius = unit * baseScale * neckTaper * tailTaper;

    let bulgeAmount = 0;
    if (bulges && bulges.length > 0) {
      for (let bIdx = 0; bIdx < bulges.length; bIdx += 1) {
        const b = bulges[bIdx];
        const centerSeg = b.segIdx === 0 ? 0.32 : b.segIdx;
        const delta = Math.abs(pt.segFloat - centerSeg) / bulgeSpan;
        if (delta < 1) {
          const bell = 0.5 * (1 + Math.cos(Math.PI * delta));
          if (bell > bulgeAmount) bulgeAmount = bell;
        }
      }
      if (bulgeAmount > 0) {
        radius *= 1 + bulgeGain * bulgeAmount;
      }
    }

    pt.arcLen = arcLen;
    pt.tx = tx;
    pt.ty = ty;
    pt.nx = nx;
    pt.ny = ny;
    pt.radius = Math.max(1.2, radius);
    pt.bulgeAmount = bulgeAmount;
  }

  return rawPoints;
}

function buildSpineOutlinePath(ctx, spine) {
  if (spine.length < 2) return;
  ctx.beginPath();
  for (let i = 0; i < spine.length; i += 1) {
    const p = spine[i];
    const lx = p.x + p.nx * p.radius;
    const ly = p.y + p.ny * p.radius;
    if (i === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  }
  const tip = spine[spine.length - 1];
  ctx.arc(
    tip.x,
    tip.y,
    tip.radius,
    Math.atan2(tip.ny, tip.nx),
    Math.atan2(-tip.ny, -tip.nx),
    true
  );
  for (let i = spine.length - 1; i >= 0; i -= 1) {
    const p = spine[i];
    const rx = p.x - p.nx * p.radius;
    const ry = p.y - p.ny * p.radius;
    ctx.lineTo(rx, ry);
  }
  ctx.closePath();
}

function strokeSpineStrip(ctx, spine, offsetFrac, widthFrac, color) {
  if (spine.length < 2) return;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < spine.length; i += 1) {
    const p = spine[i];
    const o = (offsetFrac - widthFrac * 0.5) * p.radius;
    const px = p.x + p.nx * o;
    const py = p.y + p.ny * o;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  for (let i = spine.length - 1; i >= 0; i -= 1) {
    const p = spine[i];
    const o = (offsetFrac + widthFrac * 0.5) * p.radius;
    ctx.lineTo(p.x + p.nx * o, p.y + p.ny * o);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawKeeledScaleMesh(ctx, spine, unit, strokeColor, spacingFactor = 0.42) {
  const stepDist = Math.max(4, unit * spacingFactor);
  const totalLen = spine[spine.length - 1].arcLen;
  if (totalLen <= stepDist) return;

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(0.65, unit * 0.022);
  let sIdx = 0;
  let row = 0;
  for (let d = stepDist * 0.6; d < totalLen - unit * 0.25; d += stepDist) {
    while (sIdx < spine.length - 1 && spine[sIdx + 1].arcLen < d) {
      sIdx += 1;
    }
    const p = spine[sIdx];
    const ang = Math.atan2(p.ty, p.tx);
    const phase = row % 2 === 0 ? 0 : 0.34;
    for (const frac of [-0.62 + phase * 0.4, 0.0 + phase * 0.2, 0.62 - phase * 0.4]) {
      const sx = p.x + p.nx * (p.radius * frac);
      const sy = p.y + p.ny * (p.radius * frac);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-p.radius * 0.16, -p.radius * 0.15);
      ctx.lineTo(p.radius * 0.16, 0);
      ctx.lineTo(-p.radius * 0.16, p.radius * 0.15);
      ctx.stroke();
      ctx.restore();
    }
    row += 1;
  }
  ctx.restore();
}

function drawPugetGarterMarkings(ctx, spine, unit) {
  // Jet-black base body
  ctx.fillStyle = "#10151b";
  ctx.fill();

  // Pale slate-blue belly edge along outer flanks
  strokeSpineStrip(ctx, spine, -0.88, 0.24, "#5d9aa8");
  strokeSpineStrip(ctx, spine, 0.88, 0.24, "#5d9aa8");

  // Vivid turquoise-blue lateral stripes
  strokeSpineStrip(ctx, spine, -0.62, 0.24, "#34c9db");
  strokeSpineStrip(ctx, spine, 0.62, 0.24, "#34c9db");

  // Crimson / red-orange vertical lateral flecks between dorsal & lateral stripes
  const stepDist = Math.max(4.5, unit * 0.42);
  const totalLen = spine[spine.length - 1].arcLen;
  let sIdx = 0;
  let parity = 0;
  for (let d = unit * 0.5; d < totalLen - unit * 0.2; d += stepDist) {
    while (sIdx < spine.length - 1 && spine[sIdx + 1].arcLen < d) sIdx += 1;
    const p = spine[sIdx];
    const ang = Math.atan2(p.ty, p.tx);
    const side = parity % 2 === 0 ? -1 : 1;
    for (const s of [side, -side]) {
      const shift = s === side ? 0 : stepDist * 0.45;
      const fx = p.x + p.tx * shift + p.nx * (s * p.radius * 0.36);
      const fy = p.y + p.ty * shift + p.ny * (s * p.radius * 0.36);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(ang);
      ctx.fillStyle = s === side ? "#ef4444" : "#f97316";
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1.2, p.radius * 0.2), Math.max(1.1, p.radius * 0.14), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    parity += 1;
  }

  // Crisp bright turquoise-cyan dorsal stripe
  strokeSpineStrip(ctx, spine, 0, 0.32, "#38e1f0");
  strokeSpineStrip(ctx, spine, 0, 0.13, "#8af3fc");

  drawKeeledScaleMesh(ctx, spine, unit, "rgba(255, 255, 255, 0.08)", 0.44);
}

function drawGreenSnakeMarkings(ctx, spine, unit) {
  // Vibrant leaf-green ground
  ctx.fillStyle = "#2db84d";
  ctx.fill();

  // Pale chartreuse-yellow lower flank & ventral rim
  strokeSpineStrip(ctx, spine, -0.86, 0.28, "#d9f99d");
  strokeSpineStrip(ctx, spine, 0.86, 0.28, "#d9f99d");

  // Mid-flank soft emerald gradient & bright sunlit dorsal ridge
  strokeSpineStrip(ctx, spine, 0, 0.72, "#39cc5b");
  strokeSpineStrip(ctx, spine, 0, 0.34, "#5ee678");

  // Subtle keeled diamond scales
  drawKeeledScaleMesh(ctx, spine, unit, "rgba(18, 86, 34, 0.24)", 0.38);
}

function drawAfricanEggEaterMarkings(ctx, spine, unit) {
  // Warm sandy-taupe / olive-buff ground
  ctx.fillStyle = "#a39172";
  ctx.fill();

  // Pale buff belly edge
  strokeSpineStrip(ctx, spine, -0.9, 0.2, "#d8ccb5");
  strokeSpineStrip(ctx, spine, 0.9, 0.2, "#d8ccb5");

  const stepDist = Math.max(6, unit * 0.62);
  const totalLen = spine[spine.length - 1].arcLen;
  let sIdx = 0;
  let idx = 0;
  for (let d = unit * 0.65; d < totalLen - unit * 0.2; d += stepDist) {
    while (sIdx < spine.length - 1 && spine[sIdx + 1].arcLen < d) sIdx += 1;
    const p = spine[sIdx];
    const ang = Math.atan2(p.ty, p.tx);
    const r = p.radius;

    // Alternating dark lateral flank bars between dorsal saddles
    if (idx > 0) {
      const midD = d - stepDist * 0.5;
      let bIdx = sIdx;
      while (bIdx > 0 && spine[bIdx].arcLen > midD) bIdx -= 1;
      const bp = spine[bIdx];
      const bAng = Math.atan2(bp.ty, bp.tx);
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(bp.x + bp.nx * (s * bp.radius * 0.68), bp.y + bp.ny * (s * bp.radius * 0.68));
        ctx.rotate(bAng);
        ctx.fillStyle = "#412b19";
        ctx.beginPath();
        ctx.ellipse(0, 0, Math.max(1.2, bp.radius * 0.2), Math.max(1.5, bp.radius * 0.34), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Pale-edged dark chocolate rhombic dorsal saddle blotch
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ang);

    const hw = r * 0.44;
    const hh = r * 0.56;
    ctx.fillStyle = "#e2d6be";
    ctx.beginPath();
    ctx.moveTo(hw * 1.18, 0);
    ctx.lineTo(0, hh * 1.16);
    ctx.lineTo(-hw * 1.18, 0);
    ctx.lineTo(0, -hh * 1.16);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#3f2816";
    ctx.beginPath();
    ctx.moveTo(hw, 0);
    ctx.lineTo(0, hh);
    ctx.lineTo(-hw, 0);
    ctx.lineTo(0, -hh);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    idx += 1;
  }

  // Rough desert keeled scale texture
  drawKeeledScaleMesh(ctx, spine, unit, "rgba(48, 32, 18, 0.24)", 0.38);
}

function drawEuropeanGrassMarkings(ctx, spine, unit) {
  // Olive-green / grey-olive base
  ctx.fillStyle = "#5f7044";
  ctx.fill();

  // Pale cream-grey lower edge & soft olive dorsal highlight
  strokeSpineStrip(ctx, spine, -0.88, 0.24, "#b8c2a0");
  strokeSpineStrip(ctx, spine, 0.88, 0.24, "#b8c2a0");
  strokeSpineStrip(ctx, spine, 0, 0.46, "#6f8250");

  // Crisp black vertical flank bars & staggered small dorsal spots
  const stepDist = Math.max(5.5, unit * 0.52);
  const totalLen = spine[spine.length - 1].arcLen;
  let sIdx = 0;
  let idx = 0;
  for (let d = unit * 0.95; d < totalLen - unit * 0.2; d += stepDist) {
    while (sIdx < spine.length - 1 && spine[sIdx + 1].arcLen < d) sIdx += 1;
    const p = spine[sIdx];
    const ang = Math.atan2(p.ty, p.tx);
    const r = p.radius;

    for (const s of [-1, 1]) {
      ctx.save();
      ctx.translate(p.x + p.nx * (s * r * 0.64), p.y + p.ny * (s * r * 0.64));
      ctx.rotate(ang);
      ctx.fillStyle = "#161b18";
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1.2, r * 0.17), Math.max(1.5, r * 0.34), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Small staggered dorsal dark fleck
    const dorsalSide = idx % 2 === 0 ? -0.18 : 0.18;
    ctx.save();
    ctx.translate(p.x + p.nx * (r * dorsalSide), p.y + p.ny * (r * dorsalSide));
    ctx.rotate(ang);
    ctx.fillStyle = "#22291c";
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(1, r * 0.18), Math.max(1, r * 0.13), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    idx += 1;
  }

  // Signature golden-yellow + jet-black crescent collar right behind head (Natrix natrix)
  const collarPoint = spine[Math.min(spine.length - 1, 3)];
  if (collarPoint) {
    const cAng = Math.atan2(collarPoint.ty, collarPoint.tx);
    const cr = collarPoint.radius;
    ctx.save();
    ctx.translate(collarPoint.x, collarPoint.y);
    ctx.rotate(cAng);

    // Jet-black posterior crescent collar
    ctx.fillStyle = "#111615";
    ctx.beginPath();
    ctx.ellipse(-cr * 0.16, 0, cr * 0.38, cr * 0.96, 0, 0, Math.PI * 2);
    ctx.fill();

    // Paired bright golden-yellow crescents immediately behind the head
    for (const s of [-1, 1]) {
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.ellipse(cr * 0.16, s * cr * 0.44, cr * 0.32, cr * 0.42, s * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawKeeledScaleMesh(ctx, spine, unit, "rgba(22, 30, 18, 0.22)", 0.42);
}

function drawSnakeBody(ctx, spine, unit, speciesId) {
  if (spine.length < 2) return;

  // Ground shadow under body
  ctx.save();
  ctx.translate(unit * 0.04, unit * 0.06);
  buildSpineOutlinePath(ctx, spine);
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.fill();
  ctx.restore();

  // Clipped body + markings + 3D cylindrical cross-shading
  ctx.save();
  buildSpineOutlinePath(ctx, spine);
  ctx.clip();

  if (speciesId === "puget-sound-garter") {
    drawPugetGarterMarkings(ctx, spine, unit);
  } else if (speciesId === "green") {
    drawGreenSnakeMarkings(ctx, spine, unit);
  } else if (speciesId === "african-egg-eater") {
    drawAfricanEggEaterMarkings(ctx, spine, unit);
  } else {
    drawEuropeanGrassMarkings(ctx, spine, unit);
  }

  // Subtle stretched-scale highlight over active digestive bulges
  for (let i = 0; i < spine.length; i += 1) {
    const p = spine[i];
    if (p.bulgeAmount > 0.25) {
      ctx.fillStyle = `rgba(255, 250, 235, ${0.14 * p.bulgeAmount})`;
      ctx.beginPath();
      ctx.arc(p.x - p.nx * p.radius * 0.15, p.y - p.ny * p.radius * 0.15, p.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3D cylindrical lateral darkening along outer perimeter
  strokeSpineStrip(ctx, spine, -0.92, 0.18, "rgba(0, 0, 0, 0.34)");
  strokeSpineStrip(ctx, spine, 0.92, 0.18, "rgba(0, 0, 0, 0.34)");
  strokeSpineStrip(ctx, spine, -0.18, 0.26, "rgba(255, 255, 255, 0.08)");

  ctx.restore();

  // Crisp outer body outline
  ctx.save();
  buildSpineOutlinePath(ctx, spine);
  ctx.strokeStyle =
    speciesId === "green"
      ? "#144820"
      : speciesId === "african-egg-eater"
        ? "#3d2d1d"
        : speciesId === "european-grass"
          ? "#1d2616"
          : "#05070a";
  ctx.lineWidth = Math.max(0.9, unit * 0.03);
  ctx.stroke();
  ctx.restore();
}

function drawSnakeHead(ctx, headSeg, dir, cellW, cellH, unit, speciesId, isSwallowing, tonguePhase) {
  const cx = (headSeg.x + 0.5) * cellW;
  const cy = (headSeg.y + 0.5) * cellH;
  const angle = ENHANCED_DIR_ANGLES[dir] ?? 0;

  const isBluntSnout = speciesId === "african-egg-eater";
  const jawExpand = isSwallowing ? 1.14 : 1.0;
  const hl = unit * (isBluntSnout ? 0.38 : 0.44);
  const hw = unit * (speciesId === "green" ? 0.28 : 0.32) * jawExpand;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  // Forked tongue extending from snout tip
  const tLen = unit * (0.16 + (tonguePhase % 2) * 0.06);
  ctx.strokeStyle = speciesId === "african-egg-eater" ? "#3b1d1d" : "#ef4444";
  ctx.lineWidth = Math.max(0.85, unit * 0.026);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(hl * 0.9, 0);
  ctx.lineTo(hl * 0.9 + tLen * 0.65, 0);
  ctx.lineTo(hl * 0.9 + tLen, -unit * 0.055);
  ctx.moveTo(hl * 0.9 + tLen * 0.65, 0);
  ctx.lineTo(hl * 0.9 + tLen, unit * 0.055);
  ctx.stroke();

  // Head ground shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.beginPath();
  ctx.ellipse(unit * 0.04, unit * 0.06, hl * 0.95, hw * 0.98, 0, 0, Math.PI * 2);
  ctx.fill();

  const traceHeadShape = () => {
    ctx.beginPath();
    if (isBluntSnout) {
      // Short, rounded blunt snout characteristic of Dasypeltis scabra
      ctx.moveTo(hl * 0.88, 0);
      ctx.bezierCurveTo(hl * 0.88, -hw * 0.62, hl * 0.25, -hw * 0.98, -hl * 0.52, -hw * 0.92);
      ctx.bezierCurveTo(-hl * 0.88, -hw * 0.72, -hl * 0.88, hw * 0.72, -hl * 0.52, hw * 0.92);
      ctx.bezierCurveTo(hl * 0.25, hw * 0.98, hl * 0.88, hw * 0.62, hl * 0.88, 0);
    } else {
      // Sleek tapered colubrid head shape
      ctx.moveTo(hl, 0);
      ctx.bezierCurveTo(hl * 0.92, -hw * 0.44, hl * 0.22, -hw * 0.98, -hl * 0.45, -hw * 0.96);
      ctx.bezierCurveTo(-hl * 0.88, -hw * 0.78, -hl * 0.88, hw * 0.78, -hl * 0.45, hw * 0.96);
      ctx.bezierCurveTo(hl * 0.22, hw * 0.98, hl * 0.92, hw * 0.44, hl, 0);
    }
    ctx.closePath();
  };

  // Base head fill + species-authentic labial & crown markings
  traceHeadShape();
  if (speciesId === "puget-sound-garter") {
    ctx.fillStyle = "#11161d";
    ctx.fill();
    ctx.save();
    ctx.clip();
    // Pale bluish-white upper labials with dark vertical sutures
    for (const s of [-1, 1]) {
      ctx.fillStyle = "#cbe8f0";
      ctx.beginPath();
      ctx.ellipse(hl * 0.05, s * hw * 0.86, hl * 0.62, hw * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#0b0e12";
      ctx.lineWidth = Math.max(0.7, unit * 0.024);
      for (const lx of [-0.32, -0.08, 0.16, 0.38]) {
        ctx.beginPath();
        ctx.moveTo(hl * lx, s * hw * 0.64);
        ctx.lineTo(hl * lx, s * hw * 1.05);
        ctx.stroke();
      }
    }
    // Small turquoise-white parietal crown spots
    ctx.fillStyle = "#4ce5f2";
    ctx.beginPath();
    ctx.arc(-hl * 0.24, -hw * 0.16, unit * 0.024, 0, Math.PI * 2);
    ctx.arc(-hl * 0.24, hw * 0.16, unit * 0.024, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (speciesId === "green") {
    ctx.fillStyle = "#31bf52";
    ctx.fill();
    ctx.save();
    ctx.clip();
    // Pale creamy-yellow upper lip edges
    for (const s of [-1, 1]) {
      ctx.fillStyle = "#dcfce7";
      ctx.beginPath();
      ctx.ellipse(hl * 0.08, s * hw * 0.88, hl * 0.66, hw * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Crown shield highlight
    ctx.fillStyle = "rgba(134, 239, 172, 0.28)";
    ctx.beginPath();
    ctx.ellipse(-hl * 0.1, 0, hl * 0.45, hw * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (speciesId === "african-egg-eater") {
    ctx.fillStyle = "#aa9879";
    ctx.fill();
    ctx.save();
    ctx.clip();
    // Pale cream upper labials with faint dark vertical bars
    for (const s of [-1, 1]) {
      ctx.fillStyle = "#dfd4bd";
      ctx.beginPath();
      ctx.ellipse(hl * 0.04, s * hw * 0.86, hl * 0.56, hw * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Nested forward-pointing dark chocolate V-chevrons on crown & nape
    ctx.strokeStyle = "#3a2313";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.3, unit * 0.062);
    for (const vx of [0.15, -0.22]) {
      ctx.beginPath();
      ctx.moveTo(hl * (vx - 0.34), -hw * 0.55);
      ctx.lineTo(hl * vx, 0);
      ctx.lineTo(hl * (vx - 0.34), hw * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    // European grass snake: olive-grey crown with cream black-barred labials
    ctx.fillStyle = "#56663e";
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (const s of [-1, 1]) {
      ctx.fillStyle = "#f1ede0";
      ctx.beginPath();
      ctx.ellipse(hl * 0.04, s * hw * 0.86, hl * 0.6, hw * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#141816";
      ctx.lineWidth = Math.max(0.85, unit * 0.028);
      for (const lx of [-0.32, -0.06, 0.18, 0.4]) {
        ctx.beginPath();
        ctx.moveTo(hl * lx, s * hw * 0.62);
        ctx.lineTo(hl * lx, s * hw * 1.05);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Head contour outline
  traceHeadShape();
  ctx.strokeStyle =
    speciesId === "green"
      ? "#144820"
      : speciesId === "african-egg-eater"
        ? "#3d2d1d"
        : speciesId === "european-grass"
          ? "#1d2616"
          : "#05070a";
  ctx.lineWidth = Math.max(0.9, unit * 0.032);
  ctx.stroke();

  // Symmetrical subtle crown plate linework
  ctx.strokeStyle = "rgba(0, 0, 0, 0.24)";
  ctx.lineWidth = Math.max(0.6, unit * 0.018);
  ctx.beginPath();
  ctx.moveTo(hl * 0.36, 0);
  ctx.lineTo(-hl * 0.45, 0);
  ctx.stroke();

  // Nostrils near snout tip
  ctx.fillStyle = "rgba(10, 12, 10, 0.72)";
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(hl * 0.64, s * hw * 0.26, Math.max(0.8, unit * 0.018), 0, Math.PI * 2);
    ctx.fill();
  }

  // Species-authentic eyes (round vs vertical slit pupil)
  const eyeX = hl * 0.24;
  const eyeY = hw * 0.56;
  const eyeR = Math.max(1.8, unit * (speciesId === "green" ? 0.088 : 0.078));
  const irisColor =
    speciesId === "african-egg-eater"
      ? "#d6c59c"
      : speciesId === "green"
        ? "#f59e0b"
        : "#eab308";

  for (const s of [-1, 1]) {
    const ey = s * eyeY;
    ctx.fillStyle = irisColor;
    ctx.strokeStyle = "#090b0d";
    ctx.lineWidth = Math.max(0.7, unit * 0.024);
    ctx.beginPath();
    ctx.arc(eyeX, ey, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#050708";
    if (speciesId === "african-egg-eater") {
      // Vertical elliptical slit pupil oriented perpendicular to head axis (or vertical in local head space)
      ctx.beginPath();
      ctx.ellipse(eyeX, ey, eyeR * 0.28, eyeR * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(eyeX + eyeR * 0.06, ey, eyeR * 0.58, 0, Math.PI * 2);
      ctx.fill();
    }

    // Specular catchlight
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.beginPath();
    ctx.arc(eyeX + eyeR * 0.26, ey - eyeR * 0.26, Math.max(0.6, eyeR * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawEnhancedBoard(ctx, size, board) {
  const speciesId = board.species || DEFAULT_SPECIES_ID;
  const info = getSpeciesInfo(speciesId);
  const cellW = size / board.width;
  const cellH = size / board.height;
  const unit = Math.min(cellW, cellH);

  ctx.drawImage(getEnhancedGridCanvas(size, board.width, board.height), 0, 0);

  if (board.poos && board.poos.length > 0) {
    for (let i = 0; i < board.poos.length; i += 1) {
      const p = board.poos[i];
      drawPooObstacle(ctx, p.x, p.y, cellW, cellH);
    }
  }

  if (board.foodX != null && board.foodY != null) {
    drawSpeciesPrey(
      ctx,
      info.foodType,
      (board.foodX + 0.5) * cellW,
      (board.foodY + 0.5) * cellH,
      cellW,
      cellH
    );
  }

  const segs = board.bodySegments;
  if (!segs || !segs.length) return;

  const spine = buildSnakeSpine(segs, cellW, cellH, unit, board.bulges, speciesId);
  drawSnakeBody(ctx, spine, unit, speciesId);

  const isSwallowing = Boolean(board.bulges && board.bulges.some((b) => b.segIdx === 0));
  drawSnakeHead(
    ctx,
    segs[0],
    board.direction,
    cellW,
    cellH,
    unit,
    speciesId,
    isSwallowing,
    board.tick || 0
  );
}

export function drawSpeciesPreview(canvas, speciesId) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const resolved = speciesId || DEFAULT_SPECIES_ID;
  const info = getSpeciesInfo(resolved);

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#162018";
  ctx.fillRect(0, 0, w, h);

  const cols = Math.max(5, Math.round(w / (h / 1.15)));
  const cellW = w / cols;
  const cellH = h;
  const unit = Math.min(cellW, cellH) * 0.88;

  for (let x = 0; x < cols; x += 1) {
    ctx.fillStyle = x % 2 === 0 ? "#18241a" : "#1c291f";
    ctx.fillRect(x * cellW, 0, cellW + 0.5, h);
  }

  // Smooth miniature S-curve spine vertically centered across left 70% of preview banner, head facing prey on right
  const previewSegs = [
    { x: 3.45, y: 0.0 },
    { x: 2.55, y: 0.08 },
    { x: 1.65, y: -0.08 },
    { x: 0.75, y: 0.08 },
    { x: -0.1, y: -0.02 },
  ];
  const bulges = [{ segIdx: 2 }];
  const spine = buildSnakeSpine(previewSegs, cellW, cellH, unit, bulges, resolved);
  drawSnakeBody(ctx, spine, unit, resolved);
  drawSnakeHead(ctx, previewSegs[0], "RIGHT", cellW, cellH, unit, resolved, false, 1);

  drawSpeciesPrey(ctx, info.foodType, w - cellW * 0.72, h * 0.5, cellW, cellH * 0.92);
}
