// Popcorn, bread crumbs and banana bunches: procedural sprites, pop-in animation, bites, fading
// (port of popcorn/world/food.py). A banana bunch hangs from a tree (food.tree): its pos is the floor point
// under it (used for walking and eating distances), and lookPoint() is where it is seen on screen.

import { V2, easeOutBack, lerp, TAU } from "../mathutil.js";
import { draw, hexRgb, shade, makeCanvas, drawnBounds, spriteBox, cropCanvas } from "../render.js";

const OUTLINE = [0x4A, 0x34, 0x26];
export const POPPING = 0, IDLE = 1, FADING = 2, DEAD = 3;

function popcornSprite(rng, d, ss) {
  const big = Math.trunc(d * 1.35 * ss);
  const s = makeCanvas(big, big);
  const ctx = s.getContext("2d");
  const c = big / 2;
  const n = rng.randint(5, 7);
  const puffs = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + rng.uniform(-0.4, 0.4);
    const rr = rng.uniform(0.10, 0.24) * d * ss;
    const r = rng.uniform(0.22, 0.30) * d * ss;
    puffs.push([c + Math.cos(a) * rr, c + Math.sin(a) * rr * 0.85, r]);
  }
  puffs.push([c, c - 0.05 * d * ss, 0.27 * d * ss]);
  const o = 3 * ss;
  for (const [x, y, r] of puffs) draw.circle(ctx, OUTLINE, x, y, r + o);
  const white = hexRgb("#fff8e7"), butter = hexRgb("#ffe08a");
  const shadow = shade(white, 0.88);
  for (const [x, y, r] of puffs) {
    draw.circle(ctx, shadow, x, y, r);
    draw.circle(ctx, white, x - r * 0.10, y - r * 0.12, r * 0.88);
  }
  for (const [x, y, r] of puffs) if (rng.random() < 0.6) draw.circle(ctx, butter, x + r * 0.25, y + r * 0.3, r * 0.42);
  for (const [x, y, r] of puffs.slice(0, 3)) draw.circle(ctx, [255, 255, 255], x - r * 0.35, y - r * 0.4, r * 0.22);
  return s;
}

function crumbSprite(rng, d, ss) {
  const big = Math.trunc(d * 1.35 * ss);
  const s = makeCanvas(big, big);
  const ctx = s.getContext("2d");
  const c = big / 2;
  const n = rng.randint(7, 9);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + rng.uniform(-0.25, 0.25);
    const r = rng.uniform(0.38, 0.5) * d * ss;
    pts.push([c + Math.cos(a) * r, c + Math.sin(a) * r * 0.78]);
  }
  const o = 3 * ss;
  draw.polygon(ctx, OUTLINE, pts);
  draw.polygon(ctx, OUTLINE, pts, Math.trunc(o * 2));
  for (const p of pts) draw.circle(ctx, OUTLINE, p[0], p[1], o);
  const crust = hexRgb("#c68642"), inside = hexRgb("#f3d9a4");
  draw.polygon(ctx, crust, pts);
  const inner = pts.map(([x, y]) => [c + (x - c) * 0.68, c - 0.06 * d * ss + (y - c) * 0.62]);
  draw.polygon(ctx, inside, inner);
  for (let i = 0; i < 5; i++) {
    const px = c + rng.uniform(-0.18, 0.18) * d * ss;
    const py = c + rng.uniform(-0.15, 0.08) * d * ss;
    draw.circle(ctx, shade(inside, 0.85), px, py, rng.uniform(0.02, 0.04) * d * ss);
  }
  draw.circle(ctx, shade(crust, 1.25), c - 0.2 * d * ss, c - 0.22 * d * ss, 0.05 * d * ss);
  return s;
}

/** One banana finger: a curved crescent, thick in the middle, with a green stem end and a brown tip. */
function crescent(ctx, cx, cy, length, thick, ang, col, ol, o) {
  const n = 14;
  const top = [], bot = [];
  const ca = Math.cos(ang), sa = Math.sin(ang);
  for (let i = 0; i <= n; i++) {
    const u = i / n * 2 - 1;
    const x = u * length / 2;
    const y = -(1 - u * u) * length * 0.22;
    const t = thick / 2 * (1 - u * u) ** 0.55 + thick * 0.06;
    for (const [lst, sgn] of [[top, -1], [bot, 1]]) {
      const px = x, py = y + sgn * t;
      lst.push([cx + px * ca - py * sa, cy + px * sa + py * ca]);
    }
  }
  const poly = top.concat(bot.slice().reverse());
  draw.polygon(ctx, ol, poly);
  draw.polygon(ctx, ol, poly, Math.trunc(o * 2));
  draw.polygon(ctx, col, poly);
  draw.lines(ctx, shade(col, 1.25), false, top.slice(3, -3), Math.max(1, Math.trunc(o * 0.8)));
  for (const [idx, c] of [[1, [128, 160, 52]], [n - 1, [96, 70, 40]]]) {
    draw.circle(ctx, c, (top[idx][0] + bot[idx][0]) / 2, (top[idx][1] + bot[idx][1]) / 2, thick * 0.2);
  }
}

/** A bunch of bananas: three hands of curved fingers around a stalk, with a purple flower bell below. */
function bananaSprite(rng, d, ss) {
  const big = Math.trunc(d * 2.5 * ss);
  const s = makeCanvas(big, big);
  const ctx = s.getContext("2d");
  const c = big / 2;
  const k = d * ss / 70.0;
  const o = 2.5 * ss;
  const yel = hexRgb("#ffd23f"), yel2 = hexRgb("#ffc61a");
  draw.line(ctx, OUTLINE, [c, c - 46 * k], [c, c + 30 * k], Math.trunc(12 * k + 2 * o));
  draw.line(ctx, [120, 132, 64], [c, c - 46 * k], [c, c + 30 * k], Math.trunc(12 * k));
  const bell = [[c - 10 * k, c + 30 * k], [c + 10 * k, c + 30 * k], [c + 7 * k, c + 50 * k], [c, c + 58 * k],
    [c - 7 * k, c + 50 * k]];
  draw.polygon(ctx, OUTLINE, bell);
  draw.polygon(ctx, OUTLINE, bell, Math.trunc(o * 2));
  draw.polygon(ctx, [150, 64, 120], bell);
  draw.line(ctx, [186, 96, 156], [c - 3 * k, c + 34 * k], [c - 2 * k, c + 50 * k], Math.max(1, Math.trunc(2 * k)));
  [[-28, 4, 34], [-6, 5, 40], [16, 4, 32]].forEach(([hy, n, spread], row) => {
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2 - 1;
      const fx = c + u * spread * k + rng.uniform(-2, 2) * k;
      const fy = c + hy * k + Math.abs(u) * 4 * k;
      const ang = -Math.PI / 2 + u * 0.75 + rng.uniform(-0.08, 0.08);
      const col = (i + row) % 2 ? yel : yel2;
      crescent(ctx, fx + Math.cos(ang) * 12 * k, fy + Math.sin(ang) * 12 * k, 40 * k, 15 * k, ang, col, OUTLINE, o);
    }
  });
  return s;
}

let nextId = 0;

// The sprites are built 2x supersampled and drawn shrunk to px x px. Resampling that big image with high-quality
// smoothing on every frame is the most expensive thing a frame draws, so a food keeps a few copies already shrunk
// to the sizes it is drawn at (its idle wobble cycles through a handful of sizes) and blits them 1:1. A size is
// cached once it is seen on two frames in a row: while popping, fading or rotated, the size or angle changes every
// frame, and those frames draw from the big image as before.
const SCALED_MAX = 8;
const TRIM_ALIGN = 64;

export class Food {
  constructor(kind, pos, cfg, rng, ss) {
    nextId += 1;
    this.id = nextId;
    this.kind = kind;
    this.cfg = cfg;
    this.pos = new V2(pos);
    this.age = 0.0;
    this.state = POPPING;
    this.claimed = false;
    this.held = false;
    this.bitesTaken = 0;
    this.biteScale = 1.0;
    this.biteScaleTarget = 1.0;
    this.fadeT = 0.0;
    this.phase = rng.uniform(0, TAU);
    this.wobbleHz = rng.uniform(0.6, 0.9);
    this.d = kind === "popcorn" ? cfg.popcorn_size : kind === "banana" ? cfg.banana_size : cfg.crumb_size;
    const make = kind === "popcorn" ? popcornSprite : kind === "banana" ? bananaSprite : crumbSprite;
    let painted;
    [this.big, painted] = drawnBounds(() => make(rng, this.d, ss)); // supersampled
    this.tree = null;
    this.swing = 0.0;
    this.swingV = 0.0;
    this.basePx = Math.floor(this.big.width / ss);
    this._scaled = []; // [px, canvas, px, canvas, ...], most recent last
    this._lastPx = -1;
    // The painted part of the sprite (see _drawBig), with a margin wider than the smoothing filter reaches.
    this._box = spriteBox(painted, 1, this.big.width, this.big.height, 16, TRIM_ALIGN);
    this._trim = null;
    this.colors = kind === "popcorn" ? [hexRgb("#fff8e7"), hexRgb("#ffe08a"), [255, 255, 255]]
      : kind === "banana" ? [hexRgb("#ffd23f"), hexRgb("#fff1b8"), [150, 180, 70]]
        : [hexRgb("#c68642"), hexRgb("#f3d9a4"), [220, 170, 110]];
  }

  // ---- state ----
  get edible() { return (this.state === POPPING || this.state === IDLE) && this.bitesTaken < this.cfg.bites; }
  get alive() { return this.state !== DEAD; }

  startFade() {
    if (this.state !== FADING && this.state !== DEAD) { this.state = FADING; this.fadeT = 0.0; this._scaled.length = 0; }
  }

  /** Take one bite. Returns true if this was the last bite. */
  bite() {
    this.bitesTaken = Math.min(this.cfg.bites, this.bitesTaken + 1);
    const bs = this.cfg.bite_scales;
    this.biteScaleTarget = bs[Math.min(this.bitesTaken, bs.length - 1)];
    return this.bitesTaken >= this.cfg.bites;
  }

  finish() { this.state = DEAD; this.held = false; this._scaled.length = 0; }

  update(dt) {
    this.age += dt;
    if (this.state === POPPING && this.age >= this.cfg.pop_duration) this.state = IDLE;
    else if (this.state === FADING) {
      this.fadeT += dt;
      if (this.fadeT >= this.cfg.fade_duration) this.state = DEAD;
    }
    this.biteScale += (this.biteScaleTarget - this.biteScale) * (1.0 - Math.exp(-dt / 0.06));
    if (this.tree !== null) {
      const acc = -30.0 * this.swing - 1.6 * this.swingV + 40.0 * this.tree.shake * Math.sin(this.age * 30.0);
      this.swingV += acc * dt;
      this.swing += this.swingV * dt;
    }
  }

  // ---- drawing ----
  /** ctx.drawImage(big, x, y, px, px), sampling only the sprite's non-transparent area. The sprites have wide
   * transparent margins (half of a banana bunch's square), and every pixel of a drawn image is filtered and blended
   * even when it is fully transparent, so skipping them halves the work and leaves the picture the same. */
  _drawBig(ctx, x, y, px) {
    const k = px / this.big.width;
    // The box is aligned to TRIM_ALIGN px, so the copy's mipmap levels line up with the sprite's down to a
    // 1/TRIM_ALIGN shrink; smaller than that (a bunch just starting to pop) the full sprite is drawn.
    if (k * TRIM_ALIGN < 1) { ctx.drawImage(this.big, x, y, px, px); return; }
    if (this._trim === null) this._trim = cropCanvas(this.big, this._box);
    const b = this._box;
    ctx.drawImage(this._trim, x + b[0] * k, y + b[1] * k, b[2] * k, b[3] * k);
  }

  /** Draw the sprite shrunk to px x px at the integer position (x, y), like ctx.drawImage(big, x, y, px, px). */
  _blit(ctx, x, y, px) {
    const c = this._scaled;
    for (let i = c.length - 2; i >= 0; i -= 2) {
      if (c[i] === px) { ctx.drawImage(c[i + 1], x, y); return; }
    }
    if (px !== this._lastPx || this.state !== IDLE) { // a new size: draw it the slow way for now
      this._lastPx = px;
      this._drawBig(ctx, x, y, px);
      return;
    }
    let cv;
    if (c.length >= SCALED_MAX * 2) { // reuse the least recently built one
      cv = c[1];
      c.splice(0, 2);
      cv.width = px;
      cv.height = px;
    } else {
      cv = makeCanvas(px, px);
    }
    const g = cv.getContext("2d");
    g.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
    g.imageSmoothingQuality = ctx.imageSmoothingQuality;
    g.drawImage(this.big, 0, 0, px, px);
    c.push(px, cv);
    ctx.drawImage(cv, x, y);
  }

  scaleNow() {
    let s;
    if (this.state === POPPING) s = easeOutBack(this.age / this.cfg.pop_duration);
    else s = 1.0 + this.cfg.wobble_amp * Math.sin(this.age * this.wobbleHz * TAU + this.phase);
    if (this.state === FADING) s *= 1.0 - this.fadeT / this.cfg.fade_duration;
    return Math.max(0.0, s * this.biteScale);
  }

  hopY() {
    if (this.state !== POPPING) return 0.0;
    const t = Math.min(1.0, this.age / this.cfg.pop_duration);
    return -this.cfg.pop_hop_px * 4.0 * t * (1.0 - t);
  }

  // ---- hanging bunch geometry ----
  _hang(depth) {
    const [ax, ay] = this.tree.bunchAnchor();
    const L = 62.0 * depth;
    const side = this.tree.side;
    const cx = ax + side * 24.0 * depth + Math.sin(this.swing) * L;
    const cy = ay + Math.cos(this.swing) * L;
    return [[ax, ay], [cx, cy]];
  }

  /** Where the child sees this food (the gaze target): the bunch on the tree, or the floor item. */
  lookPoint(depth) {
    if (this.tree !== null) return new V2(...this._hang(depth)[1]);
    return new V2(this.pos.x, this.pos.y - this.d * depth * 0.2);
  }

  drawShadow(ctx, shadows, depth) {
    if (this.held || this.tree !== null) return;
    const sc = this.scaleNow();
    const w = this.d * depth * sc * 1.05;
    const lift = -this.hopY();
    const a = Math.trunc(255 * Math.max(0.3, 1.0 - lift / 60));
    shadows.draw(ctx, this.pos.x, this.pos.y, w, w * 0.32, a);
  }

  draw(ctx, depth) {
    if (this.held) return;
    const sc = this.scaleNow();
    const px = Math.trunc(this.basePx * depth * sc);
    if (px < 2) return;
    if (this.tree !== null) { this._drawHanging(ctx, px, sc, depth); return; }
    const y = this.pos.y + this.hopY() - px * 0.62;
    ctx.globalAlpha = this.state === FADING ? Math.trunc(255 * Math.max(0.0, 1.0 - this.fadeT / this.cfg.fade_duration)) / 255 : 1;
    this._blit(ctx, Math.trunc(this.pos.x - px / 2), Math.trunc(y), px);
    ctx.globalAlpha = 1;
  }

  _drawHanging(ctx, px, sc, depth) {
    const [[ax, ay], [cx, cy]] = this._hang(depth);
    const alpha = this.state === FADING ? Math.trunc(255 * Math.max(0.0, 1.0 - this.fadeT / this.cfg.fade_duration)) : 255;
    const g = Math.min(1.0, sc);
    const top = [lerp(ax, cx, g), lerp(ay, cy - this.d * depth * sc * 0.62, g)];
    const mid = [lerp(ax, cx, 0.35 * g) + this.tree.side * 10 * depth, lerp(ay, top[1], 0.3) - 6 * depth];
    const w = Math.max(2, Math.trunc(7 * depth));
    if (alpha > 40) {
      draw.lines(ctx, OUTLINE, false, [[ax, ay], mid, top], w + 4);
      draw.lines(ctx, [120, 132, 64], false, [[ax, ay], mid, top], w);
    }
    ctx.globalAlpha = alpha / 255;
    if (Math.abs(this.swing) > 0.01) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swing);
      this._drawBig(ctx, -px / 2, -px / 2, px);
      ctx.restore();
    } else {
      this._blit(ctx, Math.trunc(cx - px / 2), Math.trunc(cy - px / 2), px);
    }
    ctx.globalAlpha = 1;
  }

  topY(depth) { return this.pos.y - this.d * depth * 0.9; }
}
