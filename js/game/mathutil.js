// Small math helpers shared by every module (port of popcorn/mathutil.py).
import { V2 } from "./vec.js";

export const TAU = Math.PI * 2;

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function invLerp(a, b, x) { return b === a ? 0.0 : (x - a) / (b - a); }
export function smoothstep(e0, e1, x) {
  const t = clamp(invLerp(e0, e1, x), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
export function easeOutBack(t, s = 1.70158) {
  t = clamp(t, 0.0, 1.0) - 1.0;
  return t * t * ((s + 1.0) * t + s) + 1.0;
}
export function easeOutCubic(t) {
  t = clamp(t, 0.0, 1.0) - 1.0;
  return t * t * t + 1.0;
}
export function easeInOut(t) {
  t = clamp(t, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
export function clampLen(v, maxLen) {
  const ls = v.lengthSquared();
  if (ls > maxLen * maxLen && ls > 0.0) return v.mul(maxLen / Math.sqrt(ls));
  return v;
}
/** First-order low-pass step. */
export function lag(current, target, tau, dt) {
  if (tau <= 0.0) return target;
  return current + (target - current) * (1.0 - Math.exp(-dt / tau));
}
/** Critically damped spring, in place. */
export function springStep(x, v, target, omega, dt) {
  const ax = (target.x - x.x) * (omega * omega) - v.x * (2.0 * omega);
  const ay = (target.y - x.y) * (omega * omega) - v.y * (2.0 * omega);
  v.x += ax * dt; v.y += ay * dt;
  x.x += v.x * dt; x.y += v.y * dt;
}
export function scalarSpring(x, v, target, omega, zeta, dt) {
  const acc = (target - x) * omega * omega - 2.0 * zeta * omega * v;
  v += acc * dt;
  x += v * dt;
  return [x, v];
}
export function rotate(x, y, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [x * c - y * s, x * s + y * c];
}
/** Python's % (floor modulo). */
export function pmod(a, n) { return ((a % n) + n) % n; }
/** Python's round() (half to even). */
export function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
export const trunc = Math.trunc;
export const radians = (d) => d * Math.PI / 180;
export const degrees = (r) => r * 180 / Math.PI;
export const copysign = (a, b) => (b < 0 || Object.is(b, -0) ? -Math.abs(a) : Math.abs(a));

/** Smooth 1-D value noise (cosine-interpolated random lattice). */
export class Noise1D {
  constructor(rng, size = 64) {
    this.vals = [];
    for (let i = 0; i < size; i++) this.vals.push(rng.uniform(-1.0, 1.0));
  }
  at(x) {
    const n = this.vals.length;
    const i = Math.floor(x);
    const f = x - i;
    const a = this.vals[pmod(i, n)];
    const b = this.vals[pmod(i + 1, n)];
    const t = (1.0 - Math.cos(f * Math.PI)) * 0.5;
    return a + (b - a) * t;
  }
}

export { V2 };
