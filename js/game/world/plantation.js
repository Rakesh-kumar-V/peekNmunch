// Banana plantation scene for the elephant (port of popcorn/world/plantation.py): painted background (sky,
// hills, far rows of banana plants, soil furrows) plus banana trees that stand in the play field. The trees
// are depth-sorted with the elephant, their leaves sway, shake when a bunch appears or is plucked, and fade
// when the elephant is behind them.

import { lerp, radians, TAU } from "../mathutil.js";
import { H, W, draw, vignetteAndDepth, depthScale, mix, shade, makeCanvas, drawnBounds, spriteBox } from "../render.js";

const LEAF = [92, 170, 66];
const LEAF_L = [124, 196, 82];
const LEAF_D = [64, 130, 52];
const LEAF_OL = [38, 84, 40];
const STEM = [122, 146, 70];
const STEM_D = [92, 112, 52];
const DRY = [176, 138, 78];

const ROWS = [[330, [330, 790, 1250, 1710]],
  [600, [140, 560, 1020, 1480, 1880]],
  [870, [330, 790, 1250, 1710]]];

function leaf(ctx, ox, oy, ang, length, width, droop, col, ss, rng, tears) {
  const n = 18;
  const rib = [], left = [], right = [];
  const ca = Math.cos(ang), sa = Math.sin(ang);
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    rib.push([ox + ca * length * s, oy + sa * length * s + droop * length * s * s]);
  }
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const a = rib[Math.max(0, i - 1)], b = rib[Math.min(n, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.hypot(dx, dy) || 1.0;
    const w = s < 0.12 ? 0.0 : width * 0.5 * Math.sin(Math.PI * (s - 0.12) / 0.88) ** 0.6;
    const nx = -dy / d * w, ny = dx / d * w;
    left.push([rib[i][0] + nx, rib[i][1] + ny]);
    right.push([rib[i][0] - nx, rib[i][1] - ny]);
  }
  const poly = left.concat(right.slice().reverse());
  const o = 2 * ss;
  draw.polygon(ctx, LEAF_OL, poly);
  draw.polygon(ctx, LEAF_OL, poly, o * 2);
  draw.polygon(ctx, col, poly);
  draw.polygon(ctx, shade(col, 1.12), left.concat(rib.slice().reverse()));
  draw.lines(ctx, [214, 222, 140], false, rib.slice(2), Math.max(1, Math.trunc(1.6 * ss)));
  for (let t = 0; t < tears; t++) {
    const i = rng.randint(4, n - 3);
    const side = rng.random() < 0.5 ? left : right;
    draw.line(ctx, LEAF_OL, rib[i], side[Math.min(n, i + 2)], Math.max(1, ss));
  }
}

/** Pseudostem sprite, scaled to depth d. Returns [canvas, [anchor_x, anchor_y] of the base centre]. */
function makeStem(h, d, ss, rng) {
  const k = d * ss;
  const w0 = 40 * k, w1 = 26 * k;
  const hh = h * k;
  const sw = Math.trunc(w0 + 60 * k), sh = Math.trunc(hh + 30 * k);
  const s = makeCanvas(sw, sh);
  const ctx = s.getContext("2d");
  const cx = sw / 2, by = sh - 12 * k;
  const pts = [[cx - w0 / 2, by], [cx - w1 / 2 + 3 * k, by - hh], [cx + w1 / 2 + 3 * k, by - hh], [cx + w0 / 2, by]];
  const o = 2 * ss;
  draw.polygon(ctx, [70, 74, 40], pts);
  draw.polygon(ctx, [70, 74, 40], pts, o * 2);
  draw.polygon(ctx, STEM, pts);
  draw.polygon(ctx, STEM_D, [pts[0], [cx - w0 * 0.15, by], [cx - w1 * 0.1 + 3 * k, by - hh], pts[1]]);
  for (let i = 0; i < 5; i++) {
    const u = (i + 0.5) / 5;
    const x0 = lerp(pts[0][0], pts[3][0], u);
    const x1 = lerp(pts[1][0], pts[2][0], u);
    draw.line(ctx, shade(STEM, i % 2 ? 1.15 : 0.9), [x0, by - 4 * k], [x1, by - hh + 6 * k], Math.max(1, Math.trunc(1.5 * ss)));
  }
  const yy = by - rng.uniform(0.15, 0.35) * hh;
  const side = rng.choice([-1, 1]);
  draw.polygon(ctx, DRY, [[cx + side * w0 * 0.45, yy], [cx + side * w0 * 0.75, yy + 26 * k],
    [cx + side * w0 * 0.5, yy + 46 * k], [cx + side * w0 * 0.3, yy + 30 * k]]);
  draw.ellipse(ctx, [150, 104, 62], cx - w0 * 0.9, by - 8 * k, w0 * 1.8, 18 * k);
  draw.ellipse(ctx, [172, 124, 78], cx - w0 * 0.7, by - 7 * k, w0 * 1.4, 10 * k);
  return [s, [cx / ss, by / ss]];
}

/** Leaf crown sprite with its origin at the top of the stem. */
function makeCrown(d, ss, rng) {
  const k = d * ss;
  const sw = Math.trunc(560 * k), sh = Math.trunc(360 * k);
  const s = makeCanvas(sw, sh);
  const ctx = s.getContext("2d");
  const ox = sw / 2, oy = 200 * k;
  const back = [-150, -118, -62, -30];
  const front = [-172, -132, -98, -78, -46, -8];
  for (const [group, cols] of [[back, [LEAF_D, shade(LEAF_D, 1.08)]], [front, [LEAF, LEAF_L]]]) {
    for (let a of group) {
      a = radians(a + rng.uniform(-8, 8));
      const side = Math.abs(Math.cos(a));
      const length = rng.uniform(150, 190) * (0.85 + 0.35 * side) * k;
      const droop = (0.15 + 0.75 * side) * rng.uniform(0.8, 1.2);
      const width = rng.uniform(48, 62) * k;
      const col = rng.choice(cols);
      const tears = rng.randint(1, 4);
      leaf(ctx, ox, oy, a, length, width, droop, col, ss, rng, tears);
    }
  }
  const a = radians(rng.choice([96, 84]));
  leaf(ctx, ox, oy + 4 * k, a, 110 * k, 34 * k, 0.05, DRY, ss, rng, 2);
  return [s, [ox / ss, oy / ss]];
}

/** The 1/ss downscale of `src`, cropped to the integer box [x, y, w, h] of the downscaled sprite: drawn
 *  straight into the trimmed canvas (an integer shift of the same resample, so the pixels are unchanged). */
function downscaleTrim(src, ss, box) {
  const out = makeCanvas(box[2], box[3]);
  const ctx = out.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, -box[0], -box[1], Math.floor(src.width / ss), Math.floor(src.height / ss));
  return out;
}

export class Tree {
  constructor(x, y, dcfg, rng, ss = 2) {
    this.x = x; this.y = y;
    this.depth = depthScale(y, dcfg);
    this.stemH = rng.uniform(235, 262);
    this.side = rng.choice([-1, 1]);
    this.phase = rng.uniform(0, TAU);
    this.swayHz = rng.uniform(0.25, 0.4);
    this.shake = 0.0;
    this.t = 0.0;
    this.alpha = 255;
    const [[stem, anchor], stemPainted] = drawnBounds(() => makeStem(this.stemH, this.depth, ss, rng));
    const [[crown, origin], crownPainted] = drawnBounds(() => makeCrown(this.depth, ss, rng));
    this.stemAnchor = anchor;
    this.crownOrigin = origin;
    // Drawn from trimmed sprites (drawing costs per pixel, transparent or not; a third of the crown's box is
    // empty). The margin covers the reach of the smoothing filter of the 1/ss downscale.
    this.crownW = Math.floor(crown.width / ss); this.crownH = Math.floor(crown.height / ss);
    this.stemBox = spriteBox(stemPainted, 1 / ss, Math.floor(stem.width / ss), Math.floor(stem.height / ss), 3);
    this.stemTrim = downscaleTrim(stem, ss, this.stemBox);
    this.crownBox = spriteBox(crownPainted, 1 / ss, this.crownW, this.crownH, 3);
    this.crownTrim = downscaleTrim(crown, ss, this.crownBox);
  }

  // ---- geometry ----
  get top() { return [this.x + 3 * this.depth, this.y - this.stemH * this.depth]; }

  /** Horizontal crown offset in px: a slow breeze plus a quick shake. */
  sway() {
    const breeze = 2.5 * Math.sin(this.t * TAU * this.swayHz + this.phase);
    const jiggle = 9.0 * this.shake * Math.sin(this.t * 34.0);
    return (breeze + jiggle) * this.depth;
  }

  /** Where the bunch's stalk leaves the top of the stem (moves with the crown). */
  bunchAnchor() {
    const [tx, ty] = this.top;
    return [tx + this.side * 10 * this.depth + this.sway() * 0.6, ty + 10 * this.depth];
  }

  /** {x, y, w, h}: the crown's box, shrunk like pygame's Rect.inflate(-20%, -25%). */
  crownRect() {
    const [tx, ty] = this.top;
    const [cx, cy] = this.crownOrigin;
    const w = this.crownW, h = this.crownH;
    const x = Math.trunc(tx - cx), y = Math.trunc(ty - cy);
    const dw = Math.trunc(w * 0.2), dh = Math.trunc(h * 0.25);
    return { x: x + Math.floor(dw / 2), y: y + Math.floor(dh / 2), w: w - dw, h: h - dh };
  }

  // ---- per frame ----
  update(dt) {
    this.t += dt;
    if (this.shake > 0) this.shake = Math.max(0.0, this.shake - dt * 1.4);
  }

  draw(ctx) {
    const [ax, ay] = this.stemAnchor;
    ctx.drawImage(this.stemTrim, Math.trunc(this.x - ax) + this.stemBox[0], Math.trunc(this.y - ay) + this.stemBox[1]);
    const [tx, ty] = this.top;
    const [cx, cy] = this.crownOrigin;
    ctx.globalAlpha = this.alpha / 255;
    ctx.drawImage(this.crownTrim, Math.trunc(tx - cx + this.sway()) + this.crownBox[0], Math.trunc(ty - cy) + this.crownBox[1]);
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------------------------
// Background
// ---------------------------------------------------------------------------------------------

function miniPlant(ctx, x, y, sc, col, rng) {
  const h = 120 * sc;
  draw.line(ctx, shade(col, 0.8), [x, y], [x, y - h], Math.max(2, Math.trunc(10 * sc)));
  for (let a of [-160, -125, -95, -60, -20]) {
    a = radians(a + rng.uniform(-10, 10));
    const L = rng.uniform(80, 110) * sc;
    const pts = [];
    for (let i = 0; i < 7; i++) {
      const s = i / 6;
      pts.push([x + Math.cos(a) * L * s, y - h + Math.sin(a) * L * s + 0.6 * Math.abs(Math.cos(a)) * L * s * s]);
    }
    draw.lines(ctx, col, false, pts, Math.max(2, Math.trunc(26 * sc)));
  }
}

function buildBackground(rng) {
  const surf = makeCanvas(W, H);
  const ctx = surf.getContext("2d");
  const horizon = 150;
  for (let y = 0; y < horizon; y++) draw.rect(ctx, mix([150, 206, 240], [214, 236, 236], y / horizon), 0, y, W, 1);
  for (let c = 0; c < 5; c++) {
    const cx = rng.uniform(0, W), cy = rng.uniform(20, 70);
    for (let i = 0; i < 4; i++) draw.ellipse(ctx, [246, 250, 252], cx + i * 40 - 60, cy - rng.uniform(0, 14), 110, 40);
  }
  for (const [base, col, amp] of [[horizon - 10, [150, 190, 150], 40], [horizon + 5, [126, 176, 120], 28]]) {
    const pts = [[0, H]];
    const ph = rng.uniform(0, 6);
    for (let x = 0; x < W + 40; x += 40) {
      pts.push([x, base - amp * (0.5 + 0.5 * Math.sin(x / 260 + ph)) - 10 * Math.sin(x / 90 + ph)]);
    }
    pts.push([W, H]);
    draw.polygon(ctx, col, pts);
  }
  for (let y = horizon + 20; y < H; y++) {
    const t = (y - horizon) / (H - horizon);
    draw.rect(ctx, mix([198, 156, 104], [176, 128, 80], t), 0, y, W, 1);
  }
  const vx = W / 2, vy = horizon - 60;
  for (let i = -14; i < 15; i++) {
    const bx = W / 2 + i * 210;
    draw.line(ctx, [166, 118, 72], [vx + (bx - vx) * 0.12, vy + (H - vy) * 0.12], [bx, H + 40], 5);
    draw.line(ctx, [210, 170, 118], [vx + (bx - vx) * 0.12 + 6, vy + (H - vy) * 0.12], [bx + 22, H + 40], 2);
  }
  [178, 200, 226, 256].forEach((y, r) => {
    const sc = 0.32 + r * 0.09;
    const haze = 0.55 - r * 0.12;
    const col = mix([88, 160, 70], [190, 220, 200], haze);
    let x = rng.uniform(-60, 0);
    while (x < W + 60) {
      miniPlant(ctx, x, y, sc, shade(col, rng.uniform(0.92, 1.06)), rng);
      x += rng.uniform(70, 110) * sc / 0.4;
    }
  });
  for (let i = 0; i < 70; i++) {
    const y = rng.uniform(300, H);
    const x = rng.uniform(0, W);
    const ds = lerp(0.8, 1.1, y / H);
    const col = rng.choice([[150, 176, 92], [136, 168, 86]]);
    const w = rng.uniform(80, 200) * ds, h = rng.uniform(16, 34) * ds;
    draw.ellipse(ctx, col, x, y, w, h);
  }
  for (let i = 0; i < 700; i++) {
    const y = 280 + (H - 280) * Math.sqrt(rng.random());
    const x = rng.uniform(0, W);
    const ds = lerp(0.8, 1.1, y / H);
    const col = rng.choice([[106, 150, 70], [122, 166, 80], [96, 138, 64]]);
    for (const kk of [-1, 0, 1]) draw.line(ctx, col, [x + kk * 4 * ds, y], [x + kk * 7 * ds, y - rng.uniform(8, 15) * ds], 2);
  }
  for (let i = 0; i < 160; i++) {
    const y = rng.uniform(300, H);
    const ds = lerp(0.8, 1.1, y / H);
    const col = rng.choice([[214, 180, 134], [160, 120, 80], [226, 198, 156]]);
    draw.ellipse(ctx, col, rng.uniform(0, W), y, 9 * ds, 6 * ds);
  }
  for (let i = 0; i < 40; i++) {
    const y = rng.uniform(320, H);
    const ds = lerp(0.8, 1.1, y / H);
    const x = rng.uniform(0, W);
    const a = rng.uniform(-0.5, 0.5);
    const L = rng.uniform(40, 80) * ds;
    draw.line(ctx, [170, 136, 80], [x, y], [x + Math.cos(a) * L, y + Math.sin(a) * L], Math.trunc(9 * ds));
  }
  return surf;
}

/** pygame.draw writes the same RGBA for every ring (no blending), so the baked shadow is one flat ellipse
 * at alpha // 6, alpha-blended onto the background. */
function bakeShadow(ctx, x, y, w, h, alpha) {
  ctx.globalAlpha = Math.floor(alpha / 6) / 255;
  draw.ellipse(ctx, [60, 40, 20], Math.trunc(x - w / 2), Math.trunc(y - h / 2), Math.trunc(w), Math.trunc(h));
  ctx.globalAlpha = 1;
}

export function buildPlantation(rng, dcfg, ss = 2) {
  const bg = buildBackground(rng);
  const trees = [];
  for (const [y, xs] of ROWS) {
    for (const x of xs) {
      const tx = x + rng.uniform(-30, 30);
      const ty = y + rng.uniform(-14, 14);
      trees.push(new Tree(tx, ty, dcfg, rng, ss));
    }
  }
  const ctx = bg.getContext("2d");
  for (const t of trees) {
    bakeShadow(ctx, t.x + 10 * t.depth, t.y + 6 * t.depth, 300 * t.depth, 60 * t.depth, 150);
    bakeShadow(ctx, t.x, t.y + 2, 90 * t.depth, 22 * t.depth, 200);
  }
  vignetteAndDepth(bg, 0.12, 0.4);
  return [bg, trees];
}
