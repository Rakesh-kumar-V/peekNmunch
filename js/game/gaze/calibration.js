// Infant-style calibration: a looming-then-shrinking attention grabber at 5 (or 9) points, median features
// (port of popcorn/gaze/calibration.py).

import { clamp, easeOutCubic, lerp, TAU } from "../mathutil.js";
import { H, W, css } from "../render.js";
import { log } from "../log.js";

const OUTLINE = [0x4A, 0x34, 0x26];

/** pygame.Color.hsva -> RGB */
export function hsv(h, s = 0.65, v = 1.0) {
  h = ((h % 360) + 360) % 360;
  const c = v * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [Math.trunc((r + m) * 255), Math.trunc((g + m) * 255), Math.trunc((b + m) * 255)];
}

function median(cols) {
  const n = cols.length;
  const out = [];
  for (let j = 0; j < cols[0].length; j++) {
    const v = cols.map((r) => r[j]).sort((a, b) => a - b);
    out.push(n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2);
  }
  return out;
}

export class Calibration {
  constructor(cfg, audio, particles, rng) {
    this.cfg = cfg;
    this.audio = audio;
    this.particles = particles;
    this.rng = rng;
    const i = cfg.inset;
    this.points = [[0.5, 0.5], [i, i], [1 - i, i], [1 - i, 1 - i], [i, 1 - i]];
    if (cfg.use_edge_midpoints) this.points.push([0.5, i], [1 - i, 0.5], [0.5, 1 - i], [i, 0.5]);
    this.reset();
  }

  reset() {
    this.queue = this.points.map((_, i) => i);
    this.retried = new Set();
    this.results = new Map();
    this.current = null;
    this.t = 0.0;
    this.samples = [];
    this.done = false;
    this.prevPos = [0.5, 0.5];
    this.lastFrameId = -1;
    this.time = 0.0;
  }

  start() {
    this.reset();
    log.info(`calibration started (${this.points.length} points)`);
    this._next();
  }

  _next() {
    if (this.current !== null) this.prevPos = this.points[this.current];
    if (!this.queue.length) {
      this.done = true;
      this.current = null;
      log.info(`calibration finished: ${this.results.size}/${this.points.length} points valid`);
      return;
    }
    this.current = this.queue.shift();
    this.t = 0.0;
    this.samples = [];
    const [x, y] = this.points[this.current];
    this.audio.play("sparkle");
    this.particles.ripple(x * W, y * H, 220, [255, 255, 255]);
  }

  update(dt, sample) {
    if (this.done || this.current === null) return;
    this.t += dt;
    this.time += dt;
    const c = this.cfg;
    if (sample && sample.frameId !== this.lastFrameId && this.t >= c.target_duration - c.collect_last) {
      this.lastFrameId = sample.frameId;
      if (sample.valid && sample.features) this.samples.push(sample.features.slice());
    }
    if (this.t >= c.target_duration) {
      const idx = this.current;
      if (this.samples.length >= c.min_samples) {
        this.results.set(idx, median(this.samples));
        log.info(`calibration point ${idx} ok (${this.samples.length} samples)`);
      } else if (!this.retried.has(idx)) {
        this.retried.add(idx);
        this.queue.push(idx);
        log.info(`calibration point ${idx} failed (${this.samples.length} samples); will retry`);
      } else {
        log.info(`calibration point ${idx} failed again (${this.samples.length} samples)`);
      }
      this._next();
    }
  }

  resultPairs() {
    return [...this.results.entries()].sort((a, b) => a[0] - b[0]).map(([i, f]) => [f, this.points[i]]);
  }

  // ------------------------------------------------------------------ drawing
  grabberPos() {
    if (this.current === null) return [W / 2, H / 2];
    const [x, y] = this.points[this.current];
    const u = easeOutCubic(clamp(this.t / 0.35, 0.0, 1.0));
    return [lerp(this.prevPos[0], x, u) * W, lerp(this.prevPos[1], y, u) * H];
  }

  grabberScale() {
    const c = this.cfg;
    if (this.t < c.loom_time) return lerp(c.loom_from, c.loom_to, easeOutCubic(this.t / c.loom_time));
    const u = clamp((this.t - c.loom_time) / (c.target_duration - c.loom_time), 0.0, 1.0);
    return lerp(c.loom_to, c.shrink_to, u * u * (3 - 2 * u));
  }

  draw(ctx) {
    if (this.done || this.current === null) return;
    const [cx, cy] = this.grabberPos();
    const r = this.cfg.grabber_px * 0.5 * this.grabberScale();
    drawStarFace(ctx, cx, cy, r, this.time * 1.6, hsv(this.time * 140.0));
  }
}

/** Spinning, colour-cycling star with a friendly upright face. */
export function drawStarFace(ctx, cx, cy, r, spin, color) {
  const star = (rad) => {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 === 0 ? rad : rad * 0.55;
      const a = spin + i * Math.PI / 5 - Math.PI / 2;
      pts.push([Math.trunc(cx + rr * Math.cos(a)), Math.trunc(cy + rr * Math.sin(a))]);
    }
    return pts;
  };
  const fillPoly = (pts, col) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = css(col);
    ctx.fill();
  };
  const disc = (x, y, rad, col) => {
    ctx.beginPath();
    ctx.arc(x + 0.5, y + 0.5, rad + 0.5, 0, TAU);
    ctx.fillStyle = css(col);
    ctx.fill();
  };
  fillPoly(star(r * 1.18), [...color, 60]);
  fillPoly(star(r + 6), OUTLINE);
  fillPoly(star(r), color);
  const er = Math.max(2, Math.trunc(r * 0.11));
  for (const sx of [-1, 1]) {
    const ex = Math.trunc(cx + sx * r * 0.2), ey = Math.trunc(cy - r * 0.08);
    disc(ex, ey, er, OUTLINE);
    const k = Math.floor(er / 3);
    disc(ex + k, ey - k, Math.max(1, k), [255, 255, 255]);
  }
  const mr = r * 0.2;
  const rw = Math.trunc(mr * 2), rh = Math.trunc(mr * 1.6);
  const lw = Math.max(2, Math.trunc(r * 0.05));
  const mcx = Math.trunc(cx), mcy = Math.trunc(cy + r * 0.08);
  ctx.beginPath();
  ctx.ellipse(mcx, mcy, Math.max(0.5, rw / 2 - lw / 2), Math.max(0.5, rh / 2 - lw / 2), 0, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.lineWidth = lw;
  ctx.lineCap = "butt";
  ctx.strokeStyle = css(OUTLINE);
  ctx.stroke();
  for (const sx of [-1, 1]) {
    disc(Math.trunc(cx + sx * r * 0.34), Math.trunc(cy + r * 0.1), Math.max(2, Math.trunc(r * 0.07)), [255, 150, 170, 160]);
  }
}
