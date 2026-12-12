// Procedural side-view pigeon: hold/thrust head-bob, alternating steps, coo, wing shuffle, pecking
// (port of popcorn/animals/pigeon.py).

import { Animal, EAT, HAPPY } from "./base.js";
import { clamp, easeInOut, easeOutCubic, lerp, rotate, radians, pmod } from "../mathutil.js";
import { hexRgb, shade } from "../render.js";

const BODY = hexRgb("#8e9aaf");
const WING = [122, 134, 156];
const WING_DARK = [78, 88, 106];
const BELLY = [170, 180, 198];
const HEAD = [128, 140, 162];
const NECK_G = hexRgb("#5f9e8a");
const NECK_P = hexRgb("#8a6fa8");
const TAILC = [98, 108, 128];
const LEG = [217, 100, 107];
const EYE_O = [240, 138, 36];
const BEAK = [70, 66, 66];
const CERE = [246, 244, 240];
// shades used every frame, computed once
const LEG_FAR = shade(LEG, 0.8);
const TAIL_TIP = shade(TAILC, 0.65);
const WING_FAR = shade(WING, 0.8);
const NECK_SHINE = shade(NECK_G, 1.25);
const SCALLOP = new Map([[WING, shade(WING, 0.75)], [WING_FAR, shade(WING_FAR, 0.75)]]);

export class Pigeon extends Animal {
  constructor(...a) {
    super(...a);
    this.peck = 0.0;
    this.tilt = 0.0;
    this.neckPuff = 0.0;
    this.wingLift = 0.0;
    this.wingOpen = 0.0;
    this.tailLift = 0.0;
    this._lastPeckCycle = -1;
  }

  onBehaviourStart(name) {
    if (name === "coo") this.audio.play("coo");
    else if (name === "tilt") this.triggerBlink();
  }
  onEatStart(_food) { this._lastPeckCycle = -1; }
  onBite(food, _last) {
    this.audio.play("peck");
    this.particles.crumbs(food.pos.x, food.pos.y - 6, food.pos.y + 4, 5, food.colors, 0.9);
  }
  onHappyStart() {
    this.audio.play("coo");
    this.particles.hearts(this.body.pos.x, this.body.pos.y - 150 * this.depth / this.cfg.art_scale, 3);
  }

  // ------------------------------------------------------------------ animation
  /** 0..1 head-down amount for a peck cycle starting at t=0: quick dip, brief hold, return. */
  _peckCurve(t, hz) {
    const c = pmod(t * hz, 1.0);
    if (c < 0.35) return easeOutCubic(c / 0.35);
    if (c < 0.5) return 1.0;
    return 1.0 - easeInOut((c - 0.5) / 0.5);
  }

  updateAnim(dt) {
    const st = this.state, beh = this.behaviour, bt = this.behT;
    let peck = 0.0;
    if (st === EAT) {
      const t = this.stateT - 0.15;
      if (t >= 0.0 && t < 3.0 / Pigeon.PECK_HZ) peck = this._peckCurve(t, Pigeon.PECK_HZ);
    } else if (beh === "peck") {
      peck = this._peckCurve(bt, 1.0 / Math.max(0.3, this.behDur));
    }
    this.peck = peck;
    this.tailLift = 0.35 * peck;
    let tiltT = 0.0;
    if (beh === "tilt") tiltT = 0.38 * Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1)) ** 0.5;
    this.tilt += (tiltT - this.tilt) * (1.0 - Math.exp(-dt / 0.07));
    let puffT = 0.0;
    if (beh === "coo") puffT = Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1));
    this.neckPuff += (puffT - this.neckPuff) * (1.0 - Math.exp(-dt / 0.1));
    let wl = 0.0;
    if (beh === "shuffle") {
      const u = clamp(bt / this.behDur, 0, 1);
      wl = Math.sin(Math.PI * u) * (1.0 + 0.3 * Math.sin(u * 30));
    }
    this.wingLift = wl;
    let wo = 0.0;
    if (st === HAPPY && this.stateT < 0.4) {
      const u = clamp(this.stateT / 0.35, 0, 1);
      wo = Math.sin(Math.PI * u) * (0.75 + 0.25 * Math.sin(this.stateT * 50));
    }
    this.wingOpen += (wo - this.wingOpen) * (1.0 - Math.exp(-dt / 0.03));
  }

  // ------------------------------------------------------------------ drawing
  _poseRig() {
    const b = this.body;
    let [sx, sy] = b.squash();
    const ls = this.landSquash();
    sx *= 1.0 + 0.12 * ls;
    sy *= (1.0 - 0.12 * ls) * (1.0 + 0.03 * this.neckPuff);
    const w = b.gaitWeight();
    const sway = radians(2.0) * Math.sin(Math.PI * b.gaitPhase) * w;
    this.rig.setPose(this.depth, sx, sy, b.flipScale(), -(b.pitch * 0.6) + sway, [0.0, -36.0], b.bob() * 0.6, this.hop);
  }

  /** The real pigeon head-bob: the head holds still in world space for ~70% of a step, then thrusts. */
  _headOffset() {
    const b = this.body;
    const stride = this.cfg.stride;
    const s = pmod(b.gaitPhase, 1.0);
    const h0 = 0.35 * stride;
    let off;
    if (s < 0.7) off = h0 - s * stride;
    else off = h0 - 0.7 * stride + 0.7 * stride * easeInOut((s - 0.7) / 0.3);
    return off * b.gaitWeight();
  }

  drawRig(rig) {
    this._poseRig();
    const b = this.body;
    const o = rig.o, OL = rig.OL, k = rig.k;
    const w = b.gaitWeight();
    const L = this.cfg.stride / 2.0;

    // --- head position: bob + peck down to the floor at the mouth point
    const hx0 = Pigeon.HEAD_X + this._headOffset();
    const hy0 = Pigeon.HEAD_Y - 3.0 * this.neckPuff;
    const mdx = this.cfg.mouth_dx;
    const px_ = mdx - 20.0, py_ = -12.0;
    const hx = lerp(hx0, px_, this.peck);
    const hy = lerp(hy0, py_, this.peck);
    const headRot = this.tilt + 0.95 * this.peck;
    const HP = (x, y) => { const [dx, dy] = rotate(x, y, headRot); return [hx + dx, hy + dy]; };

    // --- feet: alternating biped steps, no sliding
    const foot = (off) => {
      const u = pmod(b.gaitPhase + off, 2.0);
      if (u < 1.0) return [(-L + 2 * L * easeInOut(u)) * w, -8.0 * Math.sin(Math.PI * u) * w];
      return [(L - 2 * L * (u - 1.0)) * w, 0.0];
    };

    const leg = (off, far) => {
      const [fx, fy] = foot(off);
      const dx = far ? 6.0 : 0.0;
      const col = far ? LEG_FAR : LEG;
      const hip = rig.pt(4.0 + dx, -16.0);
      const ft = rig.pt(4.0 + dx + fx, fy, false);
      rig.strokeS(hip, ft, (3.2 + o) * k * 0.5, OL);
      rig.strokeS(hip, ft, 3.2 * k * 0.5, col);
      for (const a of [-0.15, 0.0, 0.15]) {
        const tx = 4.0 + dx + fx + Math.cos(a) * 10, ty = fy - Math.sin(a) * 2;
        const t2 = rig.pt(tx, ty, false);
        rig.strokeS(ft, t2, (2.2 + o * 0.6) * k * 0.5, OL);
        rig.strokeS(ft, t2, 2.2 * k * 0.5, col);
      }
      const back = rig.pt(4.0 + dx + fx - 6, fy, false);
      rig.strokeS(ft, back, 2.0 * k * 0.5, col);
    };

    // --- tail fan (behind), lifts in counter-motion to pecks
    const ta = 0.22 + this.tailLift;
    const ax = -34.0, ay = -38.0;
    const TP = (x, y) => { const [dx, dy] = rotate(x, y, ta); return [ax + dx, ay + dy]; };
    rig.poly([TP(4, -9 - o), TP(-46 - o, -13 - o), TP(-52 - o, -6), TP(-52 - o, 4),
      TP(-46 - o, 10 + o), TP(4, 8 + o)], OL);
    rig.poly([TP(4, -9), TP(-46, -13), TP(-52, -6), TP(-52, 4), TP(-46, 10), TP(4, 8)], TAILC);
    rig.poly([TP(-40, -12), TP(-46, -13), TP(-52, -6), TP(-52, 4), TP(-46, 10), TP(-40, 9)], TAIL_TIP);

    // --- far leg, far wing when flapping
    leg(1.0, true);
    if (this.wingOpen > 0.02) this._wing(rig, -0.9 * this.wingOpen - 0.2 * this.wingOpen, WING_FAR, true);

    // --- body silhouette
    const parts = [[-4.0, -42.0, 44.0, 30.0, -0.12], [20.0, -48.0, 28.0, 27.0, 0.0]];
    for (const [cx, cy, rx, ry, a] of parts) rig.ell(cx, cy, rx, ry, OL, a, o);
    const n0 = rig.pt(22.0, -58.0);
    const n1 = rig.pt(...HP(-2.0, 6.0));
    rig.strokeS(n0, n1, (12.0 + o) * k * 0.5 * 1.0, OL);
    rig.ell(...HP(0, 0), 14.5, 13.5, OL, headRot, o);
    for (const [cx, cy, rx, ry, a] of parts) rig.ell(cx, cy, rx, ry, BODY, a);
    rig.ell(8.0, -26.0, 34.0, 11.0, BELLY, -0.05);
    rig.strokeS(n0, n1, 12.0 * k * 0.5, BODY);

    // --- iridescent neck patch (scales up when cooing)
    const np = 1.0 + 0.10 * this.neckPuff;
    const [nhx, nhy] = HP(-2.0, 6.0);
    const mx = lerp(22.0, nhx, 0.35) + 2.0;
    const my = lerp(-58.0, nhy, 0.35);
    rig.ell(mx, my, 13 * np, 15 * np, NECK_P, -0.4);
    rig.ell(mx + 2, my - 2, 10 * np, 11 * np, NECK_G, -0.4);
    rig.ell(mx + 3, my - 4, 5 * np, 6 * np, NECK_SHINE, -0.4);

    // --- folded wing (lifts on a shuffle / opens on a happy flap)
    if (this.wingOpen > 0.02) this._wing(rig, -1.1 * this.wingOpen, WING, false);
    else this._wing(rig, 0.0, WING, false, 3.0 * this.wingLift);

    // --- head
    rig.ell(...HP(0, 0), 14.5, 13.5, HEAD, headRot);
    const [ex, ey] = HP(5.0, -3.0);
    if (this.state === HAPPY) {
      const a0 = rig.pt(...HP(1, -2)), a1 = rig.pt(...HP(5, -6)), a2 = rig.pt(...HP(9, -2));
      rig.strokeS(a0, a1, 1.8 * k * 0.5, [40, 30, 30]);
      rig.strokeS(a1, a2, 1.8 * k * 0.5, [40, 30, 30]);
    } else if (this.blink > 0.3) {
      rig.strokeS(rig.pt(...HP(0, -3)), rig.pt(...HP(10, -3)), 1.8 * k * 0.5, [40, 30, 30]);
    } else {
      rig.ell(ex, ey, 5.2, 5.2, OL);
      rig.ell(ex, ey, 4.4, 4.4, EYE_O);
      rig.ell(ex + 0.5, ey, 2.2, 2.2, [20, 16, 16]);
      rig.ell(ex + 1.6, ey - 1.8, 1.1, 1.1, [255, 255, 255]);
    }
    // beak + cere
    rig.poly([HP(11.0, -3.0), HP(23.0, 1.5), HP(11.0, 3.5)], BEAK);
    rig.ell(...HP(12.5, -3.0), 4.0, 2.6, CERE, headRot);

    // --- near leg
    leg(0.0, false);
  }

  /** Wing as a rotated teardrop with feather scallops, hinged at the shoulder. */
  _wing(rig, ang, color, far, lift = 0.0) {
    const o = rig.o, OL = rig.OL, k = rig.k;
    let sx = 14.0;
    const sy = -56.0;
    if (far) sx += 6;
    const WP = (x, y) => { const [dx, dy] = rotate(x - sx, y - sy - lift, ang - 0.14); return [sx + dx, sy + dy]; };
    const [cx, cy] = WP(-12.0, -44.0);
    rig.ell(cx, cy, 36.0, 19.0, OL, ang - 0.14, o);
    rig.ell(cx, cy, 36.0, 19.0, color, ang - 0.14);
    for (const bx of [-6.0, 6.0]) {
      const a = rig.pt(...WP(bx - 4, -46.0)), b2 = rig.pt(...WP(bx + 4, -40.0));
      rig.strokeS(a, b2, 2.2 * k * 0.5, WING_DARK);
    }
    for (let i = 0; i < 3; i++) {
      const fx = -38.0 + i * 12.0;
      const pts = [];
      for (let j = 0; j < 7; j++) {
        const t = Math.PI * j / 6;
        pts.push(rig.pt(...WP(fx + 6 * Math.cos(t), -36.0 + 2 + 5 * Math.sin(t))));
      }
      rig.linesS(SCALLOP.get(color) || shade(color, 0.75), pts, Math.max(1, Math.trunc(1.6 * k)));
    }
  }
}
Pigeon.kind = "pigeon";
Pigeon.rigSize = [560, 420];
Pigeon.rigOrigin = [280, 330];
Pigeon.shadowW = 120.0;
Pigeon.behaviours = [
  ["tilt", 3.0, [1.2, 2.0]],
  ["coo", 2.0, [1.4, 1.8]],
  ["shuffle", 2.0, [0.7, 0.9]],
  ["peck", 1.5, [0.45, 0.55]],
];
Pigeon.PECK_HZ = 3.0;
Pigeon.biteTimes = [0.15 + 0.5 / 3.0, 0.15 + 1.5 / 3.0, 0.15 + 2.5 / 3.0];
Pigeon.eatDuration = 0.15 + 3.0 / 3.0 + 0.1;
Pigeon.HEAD_X = 40.0;
Pigeon.HEAD_Y = -84.0;
