// Kinematic body shared by all animals: arrive steering, target spring, facing flip, tilt, squash, gait
// (port of popcorn/animals/steering.py).

import { V2, clamp, clampLen, lag, smoothstep, springStep, radians, copysign } from "../mathutil.js";

export class Body {
  constructor(cfg, pos, bounds) {
    this.cfg = cfg;
    this.pos = new V2(pos);
    this.vel = new V2();
    this.bounds = bounds; // x0, y0, x1, y1 for the body origin
    this.facing = 1;
    this.flipFrom = 1;
    this.flipT = 1.0;
    this.pitch = 0.0;
    this.aN = 0.0;
    this.gaitPhase = 0.0;
    this.target = null;
    this.smoothed = new V2(pos);
    this.smoothedVel = new V2();
    this.speedFactor = 1.0;
    this.arrived = true;
    this.lastAccel = new V2();
  }

  // ---- targets ----
  setTarget(p, speedFactor = 1.0, force = false) {
    this.speedFactor = speedFactor;
    if (p === null || p === undefined) { this.target = null; return; }
    p = this.clampPoint(p);
    if (force || this.target === null || p.distanceTo(this.target) > this.cfg.retarget_deadzone) {
      this.target = p;
      if (this.pos.distanceTo(p) > this.cfg.stop_dist * 2) this.arrived = false;
    }
  }

  resetSmoothing() {
    this.smoothed.update(this.pos);
    this.smoothedVel.update(0, 0);
  }

  clampPoint(p) {
    const [x0, y0, x1, y1] = this.bounds;
    return new V2(clamp(p.x, x0, x1), clamp(p.y, y0, y1));
  }

  // ---- facing ----
  face(direction) {
    if (direction !== this.facing) {
      this.flipFrom = this.flipT >= 1.0 ? this.facing : Math.trunc(copysign(1, this.flipScale() || 1));
      this.facing = direction;
      this.flipT = 0.0;
    }
  }

  /** Signed horizontal scale. Passes through 0 during a turn instead of mirroring instantly. */
  flipScale() {
    if (this.flipT >= 1.0) return this.facing;
    return this.flipFrom * Math.cos(Math.PI * this.flipT);
  }

  // ---- per-step ----
  speed() { return this.vel.length(); }

  gaitWeight() {
    const [lo, hi] = this.cfg.gait_blend;
    return smoothstep(lo, hi, this.speed());
  }

  step(dt, depth, steer = true) {
    const cfg = this.cfg;
    let accel = new V2();
    if (steer && this.target !== null) {
      springStep(this.smoothed, this.smoothedVel, this.target, cfg.target_omega, dt);
      const to = this.smoothed.sub(this.pos);
      const dist = to.length();
      const trueDist = this.pos.distanceTo(this.target);
      if (trueDist < cfg.stop_dist && this.vel.length() < cfg.stop_speed) {
        this.vel.update(0, 0);
        this.arrived = true;
      } else {
        const sd = depth / cfg.art_scale;
        const maxSpeed = cfg.max_speed * sd * this.speedFactor;
        const desired = dist > 1e-6 ? to.mul(1 / dist * maxSpeed * Math.min(1.0, dist / cfg.slow_radius)) : new V2();
        accel = clampLen(desired.sub(this.vel).mul(cfg.steer_gain), cfg.max_accel * sd);
      }
    } else if (steer) {
      accel = clampLen(this.vel.mul(-1 / Math.max(dt, 1e-6)), cfg.max_accel * depth / cfg.art_scale);
    }
    this.vel.addIp(accel.mul(dt));
    if (!steer) accel = new V2();
    const old = this.pos.copy();
    if (steer) {
      this.pos.addIp(this.vel.mul(dt));
      this._clamp();
    }
    this.afterMove(old, dt, depth, accel);
  }

  _clamp() {
    const [x0, y0, x1, y1] = this.bounds;
    if (this.pos.x < x0 || this.pos.x > x1) { this.pos.x = clamp(this.pos.x, x0, x1); this.vel.x = 0.0; }
    if (this.pos.y < y0 || this.pos.y > y1) { this.pos.y = clamp(this.pos.y, y0, y1); this.vel.y = 0.0; }
  }

  /** Facing, tilt, squash and gait. Also called when the position is driven externally (eating). */
  afterMove(old, dt, depth, accel, allowFlip = true) {
    const cfg = this.cfg;
    const moved = this.pos.distanceTo(old);
    this.gaitPhase = (this.gaitPhase + moved / Math.max(1e-6, cfg.stride * depth)) % 1024.0;
    if (allowFlip && this.vel.x > cfg.flip_threshold && this.facing < 0) this.face(1);
    else if (allowFlip && this.vel.x < -cfg.flip_threshold && this.facing > 0) this.face(-1);
    if (this.flipT < 1.0) this.flipT = Math.min(1.0, this.flipT + dt / cfg.flip_duration);
    const w = this.gaitWeight();
    const lim = radians(cfg.pitch_max_deg);
    const targetPitch = clamp(Math.atan2(-this.vel.y, Math.abs(this.vel.x)) * cfg.pitch_gain, -lim, lim) * w;
    this.pitch = lag(this.pitch, targetPitch, cfg.pitch_tau, dt);
    const aFwd = accel.x * this.facing;
    const aN = clamp(aFwd / (cfg.max_accel * depth / cfg.art_scale), -1.0, 1.0);
    this.aN = lag(this.aN, aN, cfg.squash_tau, dt);
    this.lastAccel = accel;
  }

  squash() {
    const sx = 1.0 + this.cfg.squash_gain * this.aN;
    return [sx, 1.0 / sx];
  }

  bob() {
    return -Math.abs(Math.sin(Math.PI * this.gaitPhase)) * this.cfg.bob_px * this.gaitWeight();
  }
}
