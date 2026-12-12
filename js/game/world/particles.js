// Bounded particle pool: burst dots, crumbs, sparkles, hearts, ripples, and floating letter glyphs
// (port of popcorn/world/particles.py).

import { easeOutCubic, pyRound, TAU } from "../mathutil.js";
import { rgba, draw } from "../render.js";

export const DOT = 0, CRUMB = 1, SPARKLE = 2, HEART = 3, RIPPLE = 4;

class Particle {
  constructor() {
    this.alive = false;
    this.kind = DOT;
    this.x = this.y = this.vx = this.vy = this.g = 0.0;
    this.life = 1.0;
    this.age = 0.0;
    this.size = 4.0;
    this.color = [255, 255, 255];
    this.floor = 0.0;
    this.spin = 0.0;
  }
}

class Letter {
  constructor() {
    this.alive = false;
    this.x = this.y = this.age = 0.0;
    this.life = 1.0;
    this.surf = null;
  }
}

export class Particles {
  constructor(pool, maxLetters, glyphs, sprites, rng, letterRise) {
    this.pool = Array.from({ length: pool }, () => new Particle());
    this.letters = Array.from({ length: maxLetters }, () => new Letter());
    this.i = 0;
    this.li = 0;
    this.glyphs = glyphs;
    this.sprites = sprites;
    this.rng = rng;
    this.letterRise = letterRise;
    this.density = 1.0; // lowered by the quality governor on slow machines
  }

  _next() {
    const p = this.pool[this.i];
    this.i = (this.i + 1) % this.pool.length;
    p.alive = true;
    p.age = 0.0;
    p.spin = 0.0;
    return p;
  }

  emit(kind, x, y, vx, vy, life, size, color, g = 0.0, floor = 1e9) {
    const p = this._next();
    p.kind = kind; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = life; p.size = size;
    p.color = color; p.g = g; p.floor = floor;
    p.spin = this.rng.uniform(-4, 4);
  }

  // ---- presets ----
  n(count) { return Math.max(1, Math.trunc(pyRound(count * this.density))); }

  burst(x, y, n, colors, scale = 1.0) {
    const r = this.rng;
    n = this.n(n);
    for (let k = 0; k < n; k++) {
      const a = k / n * TAU + r.uniform(-0.2, 0.2);
      const sp = r.uniform(220, 360) * scale;
      this.emit(DOT, x, y, Math.cos(a) * sp, Math.sin(a) * sp * 0.8, r.uniform(0.35, 0.55),
        r.uniform(6, 10) * scale, r.choice(colors), 0.0);
    }
  }

  crumbs(x, y, floor, n, colors, scale = 1.0) {
    const r = this.rng;
    n = this.n(n);
    for (let i = 0; i < n; i++) {
      this.emit(CRUMB, x + r.uniform(-6, 6), y + r.uniform(-4, 4), r.uniform(-140, 140) * scale,
        r.uniform(-260, -100) * scale, r.uniform(0.6, 0.9), r.uniform(3, 6) * scale, r.choice(colors), 900.0, floor);
    }
  }

  sparkles(x, y, n, scale = 1.0) {
    const r = this.rng;
    n = this.n(n);
    const cols = [[255, 236, 120], [255, 255, 255], [170, 230, 255], [255, 190, 230]];
    for (let k = 0; k < n; k++) {
      const a = k / n * TAU + r.uniform(-0.3, 0.3);
      const sp = r.uniform(80, 200) * scale;
      this.emit(SPARKLE, x, y, Math.cos(a) * sp, Math.sin(a) * sp - 40, r.uniform(0.5, 0.8),
        r.uniform(14, 24) * scale, r.choice(cols), -30.0);
    }
  }

  hearts(x, y, n, scale = 1.0) {
    const r = this.rng;
    for (let k = 0; k < n; k++) {
      this.emit(HEART, x + (k - (n - 1) / 2) * 26 * scale, y - k * 8, r.uniform(-20, 20),
        r.uniform(-120, -90), r.uniform(1.0, 1.3), r.uniform(26, 34) * scale, [255, 92, 130], -10.0);
    }
  }

  ripple(x, y, size, color) { this.emit(RIPPLE, x, y, 0.0, 0.0, 0.8, size, color); }

  letter(ch, color, x, y, life) {
    const L = this.letters[this.li];
    this.li = (this.li + 1) % this.letters.length;
    L.alive = true; L.x = x; L.y = y; L.age = 0.0; L.life = life;
    L.surf = this.glyphs.get(ch.toUpperCase(), color);
  }

  // ---- update / draw ----
  update(dt) {
    for (const p of this.pool) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) { p.alive = false; continue; }
      p.vy += p.g * dt;
      if (p.kind === DOT) {
        const damp = Math.exp(-5.0 * dt);
        p.vx *= damp; p.vy *= damp;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === CRUMB && p.y > p.floor) {
        p.y = p.floor;
        p.vy = -p.vy * 0.3;
        p.vx *= 0.6;
      }
    }
    for (const L of this.letters) {
      if (L.alive) {
        L.age += dt;
        if (L.age >= L.life) { L.alive = false; L.surf = null; }
      }
    }
  }

  draw(ctx) {
    for (const p of this.pool) {
      if (!p.alive) continue;
      const t = p.age / p.life;
      if (p.kind === DOT || p.kind === CRUMB) {
        const rad = p.kind === DOT ? p.size * (1.0 - 0.5 * t) : p.size;
        const a = Math.trunc(255 * (1.0 - t * t));
        const ix = Math.trunc(p.x), iy = Math.trunc(p.y), ir = Math.max(1, Math.trunc(rad));
        ctx.beginPath();
        ctx.arc(ix + 0.5, iy + 0.5, ir + 0.5, 0, TAU);
        ctx.fillStyle = rgba(p.color, a);
        ctx.fill();
      } else if (p.kind === SPARKLE) {
        const s = this.sprites.star(Math.trunc(p.size * (1.0 - 0.4 * t)), p.color);
        ctx.globalAlpha = Math.trunc(255 * (1.0 - t)) / 255;
        ctx.drawImage(s, Math.trunc(p.x - s.width / 2), Math.trunc(p.y - s.height / 2));
        ctx.globalAlpha = 1;
      } else if (p.kind === HEART) {
        const grow = Math.min(1.0, p.age / 0.15);
        const s = this.sprites.heart(Math.trunc(p.size * (0.5 + 0.5 * grow)));
        ctx.globalAlpha = Math.trunc(255 * Math.min(1.0, (1.0 - t) * 2.5)) / 255;
        const wob = Math.sin(p.age * 6 + p.spin) * 6;
        ctx.drawImage(s, Math.trunc(p.x + wob - s.width / 2), Math.trunc(p.y - s.height / 2));
        ctx.globalAlpha = 1;
      } else if (p.kind === RIPPLE) {
        const r = p.size * (0.3 + 0.9 * easeOutCubic(t));
        draw.circle(ctx, p.color, p.x, p.y, r, Math.max(1, Math.trunc(8 * (1 - t))));
      }
    }
  }

  drawLetters(ctx) {
    for (const L of this.letters) {
      if (!L.alive || L.surf === null) continue;
      const t = L.age / L.life;
      const s = L.surf;
      ctx.globalAlpha = Math.trunc(255 * (1.0 - t) ** 1.2) / 255;
      const y = L.y - this.letterRise * easeOutCubic(t);
      ctx.drawImage(s, Math.trunc(L.x - s.width / 2), Math.trunc(y - s.height / 2));
      ctx.globalAlpha = 1;
    }
  }
}
