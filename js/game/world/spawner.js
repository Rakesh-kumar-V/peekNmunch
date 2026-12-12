// Food placement (spacing, retries, or a free banana tree), the item cap, and bookkeeping
// (port of popcorn/world/spawner.py).

import { V2 } from "../mathutil.js";
import { H, W } from "../render.js";
import { DEAD, FADING, Food } from "./food.js";

export class Spawner {
  constructor(cfg, kind, rng, ss, trees = []) {
    this.cfg = cfg;
    this.trees = trees || [];
    this.kind = kind;
    this.rng = rng;
    this.ss = ss;
    this.foods = [];
  }

  playRect() {
    const m = this.cfg.play_margin;
    return [m, Math.max(m, this.cfg.min_y), W - m, H - m];
  }

  place(avoid) {
    const [x0, y0, x1, y1] = this.playRect();
    let best = null, bestScore = -1e18;
    const live = this.foods.filter((f) => f.state !== FADING && f.state !== DEAD).map((f) => f.pos);
    for (let i = 0; i < this.cfg.placement_tries; i++) {
      const p = new V2(this.rng.uniform(x0, x1), this.rng.uniform(y0, y1));
      const dFood = live.length ? Math.min(...live.map((q) => p.distanceTo(q))) : 1e9;
      const dAnimal = avoid ? p.distanceTo(avoid) : 1e9;
      if (dFood >= this.cfg.min_spacing && dAnimal >= this.cfg.min_animal_distance) return p;
      const score = Math.min(dFood - this.cfg.min_spacing, 0) + Math.min(dAnimal - this.cfg.min_animal_distance, 0);
      if (score > bestScore) { best = p; bestScore = score; }
    }
    return best !== null ? best : new V2((x0 + x1) / 2, (y0 + y1) / 2);
  }

  /** A tree without a bunch, preferably away from the animal. If every tree has one, the oldest unclaimed
   * bunch fades and its tree is reused. */
  _pickTree(avoid) {
    const busy = new Set(this.foods.filter((f) => f.tree !== null && f.state !== FADING && f.state !== DEAD).map((f) => f.tree));
    let free = this.trees.filter((t) => !busy.has(t));
    if (!free.length) {
      for (const f of this.foods) {
        if (f.tree !== null && f.state !== FADING && f.state !== DEAD && !f.claimed) {
          f.startFade();
          return f.tree;
        }
      }
      return this.rng.choice(this.trees);
    }
    if (avoid) {
      const far = free.filter((t) => Math.abs(t.x - avoid.x) + Math.abs(t.y - avoid.y) >= this.cfg.min_animal_distance * 1.5);
      if (far.length) free = far;
    }
    return this.rng.choice(free);
  }

  spawn(avoid) {
    let f;
    if (this.trees.length) {
      const t = this._pickTree(avoid);
      const [ax] = t.bunchAnchor();
      const pos = new V2(ax + t.side * 24.0 * t.depth, t.y + 14.0);
      f = new Food(this.kind, pos, this.cfg, this.rng, this.ss);
      f.tree = t;
      t.shake = Math.max(t.shake, 0.7);
    } else {
      f = new Food(this.kind, this.place(avoid), this.cfg, this.rng, this.ss);
    }
    this.foods.push(f);
    this._enforceCap();
    return f;
  }

  _enforceCap() {
    const active = this.foods.filter((f) => f.state !== FADING && f.state !== DEAD);
    let excess = active.length - this.cfg.max_items;
    for (const f of active) {
      if (excess <= 0) break;
      if (!f.claimed) { f.startFade(); excess -= 1; }
    }
  }

  update(dt) {
    for (const f of this.foods) f.update(dt);
    if (this.foods.some((f) => f.state === DEAD)) this.foods = this.foods.filter((f) => f.state !== DEAD);
    if (this.foods.length > this.cfg.max_items * 2) {
      for (const f of this.foods.slice(0, this.foods.length - this.cfg.max_items * 2)) if (!f.claimed) f.finish();
    }
  }

  edible() { return this.foods.filter((f) => f.edible && !f.claimed); }
  newestEdible() { const e = this.edible(); return e.length ? e[e.length - 1] : null; }
  clear() { this.foods.length = 0; }
}
