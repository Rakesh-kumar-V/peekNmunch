// Animal state machine (IDLE, MOVE, EAT, HAPPY), blink, idle behaviours, eating choreography
// (port of popcorn/animals/base.py).

import { Body } from "./steering.js";
import { V2, clamp, lerp, smoothstep } from "../mathutil.js";
import { H, W, Rig, depthScale } from "../render.js";

export const IDLE = "IDLE", MOVE = "MOVE", EAT = "EAT", HAPPY = "HAPPY";

export class Animal {
  constructor(cfg, dcfg, rng, particles, audio, pos) {
    this.cfg = cfg;
    this.dcfg = dcfg;
    this.rng = rng;
    this.particles = particles;
    this.audio = audio;
    const bounds = [cfg.half_width, cfg.top_clearance, W - cfg.half_width, H - 24];
    this.body = new Body(cfg, pos, bounds);
    const k = this.constructor;
    this.rig = new Rig(k.rigSize[0], k.rigSize[1], k.rigOrigin, dcfg.supersample, dcfg.outline_px, dcfg.outline_color);
    this.state = IDLE;
    this.stateT = 0.0;
    this.time = 0.0;
    this.stillT = 0.0;
    this.blink = 0.0;
    this.blinkLeft = 0.0;
    this.nextBlink = rng.uniform(...cfg.blink_interval);
    this.behaviour = null;
    this.behT = 0.0;
    this.behDur = 0.0;
    this.behWait = 0.0;
    this.food = null;
    this.eatFrom = new V2();
    this.eatTo = new V2();
    this.bitesDone = 0;
    this.hop = 0.0;
    this.landT = 9.0;
    this.eatenCount = 0;
  }

  get behaviours() { return this.constructor.behaviours; }
  get biteTimes() { return this.constructor.biteTimes; }
  get eatDuration() { return this.constructor.eatDuration; }

  // ------------------------------------------------------------------ geometry
  get pos() { return this.body.pos; }
  /** Drawing/geometry scale at the body: depth_scale x art_scale. */
  get depth() { return depthScale(this.body.pos.y, this.dcfg) * this.cfg.art_scale; }
  artDepth(y) { return depthScale(y, this.dcfg) * this.cfg.art_scale; }
  get busy() { return this.state === EAT || this.state === HAPPY; }

  mouthGround() {
    return new V2(this.body.pos.x + this.body.facing * this.cfg.mouth_dx * this.depth, this.body.pos.y);
  }

  eatSide(food) {
    let side = food.pos.x >= this.body.pos.x ? 1 : -1;
    const d = this.artDepth(food.pos.y);
    const [x0, , x1] = this.body.bounds;
    const bx = food.pos.x - side * this.cfg.mouth_dx * d;
    if (bx < x0 || bx > x1) side = -side;
    return side;
  }

  /** Where the body must stand so the mouth lands on the food, approaching from the current side. */
  approachPoint(food) {
    const side = this.eatSide(food);
    const d = this.artDepth(food.pos.y);
    return this.body.clampPoint(new V2(food.pos.x - side * this.cfg.mouth_dx * d, food.pos.y));
  }

  // ------------------------------------------------------------------ control
  setTarget(p, speedFactor = 1.0, force = false) { this.body.setTarget(p, speedFactor, force); }
  get arrived() { return this.body.arrived && !this.busy; }

  // ------------------------------------------------------------------ update
  update(dt, foods) {
    this.time += dt;
    this.stateT += dt;
    this._updateBlink(dt);
    const depth = this.depth;
    if (this.state === IDLE || this.state === MOVE) {
      this.body.step(dt, depth);
      const moving = !this.body.arrived || this.body.speed() > 15;
      const newState = moving ? MOVE : IDLE;
      if (newState !== this.state) { this.state = newState; this.stateT = 0.0; }
      if (this.state === IDLE && this.body.speed() < 5) this.stillT += dt;
      else { this.stillT = 0.0; this.behaviour = null; }
      this._updateBehaviour(dt);
      this._checkFood(foods);
    } else if (this.state === EAT) {
      this._updateEat(dt);
    } else if (this.state === HAPPY) {
      this._updateHappy(dt);
    }
    if (this.landT < 9.0) this.landT += dt;
    this.updateAnim(dt);
  }

  _updateBlink(dt) {
    if (this.blinkLeft > 0) {
      this.blinkLeft -= dt;
      this.blink = this.blinkLeft > 0 ? 1.0 : 0.0;
    } else {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) this.triggerBlink();
    }
  }

  triggerBlink() {
    this.blinkLeft = this.cfg.blink_duration;
    this.blink = 1.0;
    this.nextBlink = this.rng.uniform(...this.cfg.blink_interval);
  }

  _updateBehaviour(dt) {
    if (this.behaviour !== null) {
      this.behT += dt;
      if (this.behT >= this.behDur) {
        this.behaviour = null;
        this.behWait = this.rng.uniform(0.8, 2.5);
      }
      return;
    }
    const behs = this.behaviours;
    if (this.state !== IDLE || this.stillT < this.cfg.idle_delay || !behs.length) return;
    this.behWait -= dt;
    if (this.behWait > 0) return;
    const idx = behs.map((_, i) => i);
    const i = this.rng.choiceWeighted(idx, behs.map((b) => b[1]));
    this.behaviour = behs[i][0];
    this.behT = 0.0;
    this.behDur = this.rng.uniform(...behs[i][2]);
    this.onBehaviourStart(this.behaviour);
  }

  _checkFood(foods) {
    const mouths = [this.mouthGround()];
    if (this.body.speed() < this.cfg.flip_threshold) {
      mouths.push(new V2(2 * this.body.pos.x - mouths[0].x, this.body.pos.y));
    }
    let best = null, bestD = 1e9;
    for (const f of foods) {
      if (!f.edible || f.claimed || f.age < f.cfg.pop_duration) continue;
      const r = this.cfg.eat_radius * depthScale(f.pos.y, this.dcfg);
      for (const mouth of mouths) {
        const d = mouth.distanceTo(f.pos);
        if (d < r && d < bestD) { best = f; bestD = d; }
      }
    }
    if (best !== null) this.startEat(best);
  }

  // ------------------------------------------------------------------ eating
  startEat(food) {
    food.claimed = true;
    this.food = food;
    const side = this.eatSide(food);
    this.body.face(side);
    this.eatFrom = this.body.pos.copy();
    const d = this.artDepth(food.pos.y);
    this.eatTo = new V2(food.pos.x - side * this.cfg.mouth_dx * d, food.pos.y);
    this.state = EAT;
    this.stateT = 0.0;
    this.bitesDone = 0;
    this.behaviour = null;
    this.onEatStart(food);
  }

  _updateEat(dt) {
    const f = this.food;
    if (f === null || !f.alive) { this._endEat(true); return; }
    const t = this.stateT;
    const old = this.body.pos.copy();
    const u = smoothstep(0.0, this.cfg.eat_settle, t);
    const nw = new V2(lerp(this.eatFrom.x, this.eatTo.x, u), lerp(this.eatFrom.y, this.eatTo.y, u));
    this.body.pos.update(nw);
    if (dt > 0) this.body.vel = nw.sub(old).mul(1 / dt);
    this.body.afterMove(old, dt, this.depth, new V2(), false);
    if (t >= this.cfg.eat_settle) this.body.vel.update(0, 0);
    const bt = this.biteTimes;
    while (this.bitesDone < bt.length && t >= bt[this.bitesDone]) {
      this.bitesDone += 1;
      const last = f.bite();
      this.onBite(f, last);
      if (last) {
        const [x, y] = this.foodFxPoint(f);
        this.particles.sparkles(x, y, 10);
      }
    }
    if (t >= this.eatDuration) this._endEat(false);
  }

  _endEat(abort) {
    if (this.food !== null) this.food.finish();
    this.food = null;
    this.body.vel.update(0, 0);
    if (abort) { this._resume(); return; }
    this.eatenCount += 1;
    this.state = HAPPY;
    this.stateT = 0.0;
    this.onHappyStart();
  }

  _updateHappy(dt) {
    const t = this.stateT - 0.05;
    const hd = this.cfg.hop_duration;
    if (t >= 0 && t <= hd) {
      const u = t / hd;
      this.hop = -this.cfg.hop_height * 4 * u * (1 - u);
    } else if (t > hd && this.hop !== 0.0) {
      this.hop = 0.0;
      this.landT = 0.0;
    }
    const old = this.body.pos.copy();
    this.body.afterMove(old, dt, this.depth, new V2(), false);
    if (this.stateT >= this.cfg.happy_duration) this._resume();
  }

  _resume() {
    this.hop = 0.0;
    this.body.resetSmoothing();
    this.state = this.body.target !== null ? MOVE : IDLE;
    this.stateT = 0.0;
    this.stillT = 0.0;
  }

  /** 0..1 squash amount right after landing a hop. */
  landSquash() {
    if (this.landT >= 0.18) return 0.0;
    return Math.sin(Math.PI * this.landT / 0.18);
  }

  // ------------------------------------------------------------------ hooks
  foodFxPoint(food) { return [food.pos.x, food.pos.y - 30]; }
  onBehaviourStart(_name) {}
  onEatStart(_food) {}
  onBite(_food, _last) {}
  onHappyStart() {}
  updateAnim(_dt) {}
  drawRig(_rig) {}

  // ------------------------------------------------------------------ drawing
  drawShadow(ctx, shadows) {
    const d = this.depth;
    const lift = clamp(-this.hop / 30.0, 0.0, 1.0);
    const w = this.constructor.shadowW * d * (1.0 - 0.25 * lift);
    shadows.draw(ctx, this.body.pos.x + this.shadowDx() * d, this.body.pos.y, w, w * 0.24,
      Math.trunc(255 * (1.0 - 0.4 * lift)));
  }

  shadowDx() { return 0.0; }

  draw(ctx) {
    const rig = this.rig;
    rig.begin(ctx, this.body.pos.x, this.body.pos.y);
    try {
      this.drawRig(rig);
    } finally {
      rig.finish();
    }
  }
}
Animal.rigSize = [460, 300];
Animal.rigOrigin = [230, 230];
Animal.shadowW = 150.0;
Animal.behaviours = [];
Animal.biteTimes = [0.4, 0.8, 1.2];
Animal.eatDuration = 1.4;
