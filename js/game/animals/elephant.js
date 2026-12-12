// Procedural side-view baby elephant (port of popcorn/animals/elephant.py).
//
// Movement: a heavy four-beat walk, feet planted 65% of the time, a soft thud and a puff of dust on each
// front footfall, a slow body roll, a tail swish, and a trunk that swings like a pendulum.
// Eating: the trunk reaches up to the bunch on the tree (FABRIK inverse kinematics on a 9-segment chain),
// the tree shakes as the bunch is plucked, the trunk curls it to the mouth, three big bites.
// Idle: ear fanning, trunk swinging, dust-bathing, a contented rumble, an occasional trumpet, swaying.

import { Animal, EAT, HAPPY, IDLE, MOVE } from "./base.js";
import { clamp, easeInOut, lerp, rotate, scalarSpring, smoothstep, radians, TAU } from "../mathutil.js";
import { depthScale, hexRgb, shade } from "../render.js";

const SKIN = hexRgb("#9eabbd");
const SKIN_D = shade(SKIN, 0.80);
const SKIN_W = shade(SKIN, 0.72);
const EAR_IN = hexRgb("#f2b6c6");
const TOE = [248, 238, 216];
const IVORY = [252, 246, 228];
const IVORY_D = [226, 214, 186];
const EYE = [34, 24, 22];
const BLUSH = [246, 168, 190];
const MOUTH = [120, 52, 66];
const TONGUE = [236, 120, 140];
const TUFT = [88, 82, 92];
const DUST = [[214, 180, 134], [196, 160, 112], [230, 204, 164]];
// shades used every frame, computed once
const WRINKLE_FAR = shade(SKIN_W, 0.85);
const BELLY_SH = shade(SKIN, 0.92);
const EAR_IN_L = shade(EAR_IN, 1.08);
const TIP = shade(SKIN, 0.9);
const IVORY_DD = shade(IVORY_D, 0.9);

const SEG = [17.0, 16.0, 15.0, 14.0, 13.0, 12.0, 11.0, 10.0, 9.0];
const R0 = 25.0, R1 = 11.0;
const TRUNK_BASE = [136.0, -144.0];
const MOUTH_PT = [118.0, -116.0];
const NECK = [64.0, -150.0];
const HIP_Y = -92.0;
const HIND_X = -60.0, FORE_X = 50.0;
const DUTY = 0.65;

/** FABRIK inverse kinematics: move the chain's tip to target, base fixed, segment lengths kept. */
function fabrik(pts, target, iters = 10) {
  const p = pts.map(([x, y]) => [x, y]);
  const n = p.length;
  const base = p[0].slice();
  for (let it = 0; it < iters; it++) {
    p[n - 1] = [target[0], target[1]];
    for (let i = n - 2; i >= 0; i--) {
      const dx = p[i][0] - p[i + 1][0], dy = p[i][1] - p[i + 1][1];
      const d = Math.hypot(dx, dy) || 1e-6;
      p[i] = [p[i + 1][0] + dx / d * SEG[i], p[i + 1][1] + dy / d * SEG[i]];
    }
    p[0] = base.slice();
    for (let i = 0; i < n - 1; i++) {
      const dx = p[i + 1][0] - p[i][0], dy = p[i + 1][1] - p[i][1];
      const d = Math.hypot(dx, dy) || 1e-6;
      p[i + 1] = [p[i][0] + dx / d * SEG[i], p[i][1] + dy / d * SEG[i]];
    }
  }
  return p;
}

export class Elephant extends Animal {
  constructor(...a) {
    super(...a);
    this.flap = 0.0;
    this.earW = 0.0;
    this.earWv = 0.0;
    this.swing = 0.0;
    this.swingV = 0.0;
    this.lift = 0.0;
    this.curl = 0.0;
    this.headAng = 0.0;
    this.chew = 0.0;
    this.mouthOpen = 0.0;
    this.bliss = 0.0;
    this.rear = 0.0;
    this.swayRot = 0.0;
    this.rumbleAmt = 0.0;
    this.tailA = 0.0;
    this.trunk = [];
    this.pluckLocal = [170.0, -220.0];
    this.holdU = 0.0;
    this.plucked = false;
    this.stomped = false;
    this.dustBlown = false;
    this.prevQ = [0.0, 0.0, 0.0, 0.0];
    this._trunkPose(0.0, 0.0, 0.0, null, 0.0);
  }

  // ------------------------------------------------------------------ coordinates
  /** Head-local point -> body-local point (nod about the neck, chewing bob). */
  _head(x, y) {
    const [dx, dy] = rotate(x - NECK[0], y - NECK[1], this.headAng);
    return [NECK[0] + dx, NECK[1] + dy + 1.5 * this.chew];
  }
  _toLocal(wx, wy) {
    const d = this.depth;
    return [(wx - this.body.pos.x) / (d * this.body.facing), (wy - this.body.pos.y) / d];
  }
  _toWorld(x, y) {
    this._poseRig();
    const [sx, sy] = this.rig.pt(x, y);
    const [wx, wy] = this.rig.scratchToWorld(sx, sy);
    return [this.body.pos.x + wx, this.body.pos.y + wy];
  }
  foodFxPoint(_food) { return this._toWorld(...this._head(...MOUTH_PT)); }

  // ------------------------------------------------------------------ trunk
  _trunkPose(lift, curl, swing, target, ikW) {
    const base = this._head(...TRUNK_BASE);
    let a = lerp(1.28, -0.95, lift) + 0.5 * swing + this.headAng;
    let pts = [base];
    let [x, y] = base;
    const n = SEG.length;
    SEG.forEach((L, i) => {
      const u = (i + 1) / n;
      a += -0.05 * u + 0.43 * curl * u - 0.24 * lift * u ** 1.5 + 0.09 * swing;
      x += Math.cos(a) * L;
      y += Math.sin(a) * L;
      pts.push([x, y]);
    });
    if (target !== null && ikW > 0.001) {
      const ik = fabrik(pts, target);
      pts = pts.map((p, i) => [lerp(p[0], ik[i][0], ikW), lerp(p[1], ik[i][1], ikW)]);
    }
    this.trunk = pts;
  }
  trunkTip() { return this.trunk[this.trunk.length - 1]; }

  _bunchLocal() {
    const f = this.food;
    if (f === null) return null;
    const p = f.lookPoint(depthScale(f.pos.y, this.dcfg));
    const [lx, ly] = this._toLocal(p.x, p.y);
    return [lx - 4.0, ly - 0.42 * f.d];
  }

  // ------------------------------------------------------------------ hooks
  onBehaviourStart(name) {
    if (name === "rumble") this.audio.play("rumble");
    else if (name === "trumpet") this.audio.play("trumpet");
    else if (name === "flap") this.triggerBlink();
    else if (name === "dust") this.dustBlown = false;
  }
  onEatStart(_food) { this.plucked = false; }
  onBite(food, _last) {
    this.audio.play("chomp");
    const [mx, my] = this.foodFxPoint(food);
    this.particles.crumbs(mx, my, this.body.pos.y + 4, 6, food.colors, 1.1);
    this.bliss = 0.35;
    this.earWv += 4.0;
  }
  onHappyStart() {
    this.audio.play("trumpet");
    this.stomped = false;
    const [hx, hy] = this._toWorld(...this._head(100.0, -230.0));
    this.particles.hearts(hx, hy, 3, 1.1);
  }

  // ------------------------------------------------------------------ animation
  _legQ(off) { return (this.body.gaitPhase + off) % 1.0; }

  updateAnim(dt) {
    const t = this.time;
    const st = this.state, beh = this.behaviour, bt = this.behT;
    const b = this.body;
    const gw = b.gaitWeight();
    let liftT = 0.0, curlT = 0.0, headT = 0.0, flapT = 0.0, rearT = 0.0, swayT = 0.0;
    let swingT = 0.5 * b.aN + 0.13 * Math.sin(TAU * b.gaitPhase) * gw;
    let target = null, ikW = 0.0;
    let chew = 0.0;
    this.bliss = Math.max(0.0, this.bliss - dt);

    if (st === EAT && this.food !== null) {
      const et = this.stateT;
      const f = this.food;
      if (et < Elephant.PLUCK) {
        const w = smoothstep(0.1, 0.7, et);
        target = this._bunchLocal(); ikW = w;
        liftT = 0.55 * w; headT = -0.16 * w;
      } else {
        if (!this.plucked) {
          this.plucked = true;
          this.pluckLocal = this.trunkTip();
          f.held = true;
          if (f.tree !== null) f.tree.shake = 1.0;
          this.audio.play("rustle");
          const [tx, ty] = this._toWorld(...this.pluckLocal);
          this.particles.crumbs(tx, ty, f.pos.y, 6, [[92, 170, 66], [124, 196, 82], [64, 130, 52]], 1.0);
        }
        const u = smoothstep(...Elephant.TO_MOUTH, et);
        this.holdU = u;
        let mouth = this._head(MOUTH_PT[0] + 6.0, MOUTH_PT[1] + 4.0);
        if (et >= Elephant.CHEW_FROM) {
          const c = Math.sin(TAU * 2.2 * (et - Elephant.CHEW_FROM));
          chew = c;
          this.mouthOpen = Math.max(0.0, c);
          mouth = [mouth[0], mouth[1] + 3.0 * c];
        }
        target = [lerp(this.pluckLocal[0], mouth[0], u), lerp(this.pluckLocal[1], mouth[1], u)];
        ikW = 1.0 - smoothstep(...Elephant.RETURN, et);
        curlT = u * (1.0 - smoothstep(...Elephant.RETURN, et));
        liftT = 0.55 * (1.0 - u);
        headT = -0.16 * (1.0 - u) - 0.05 * u;
        flapT = et > Elephant.CHEW_FROM ? 0.5 + 0.5 * Math.sin(t * TAU * 1.1) : 0.0;
      }
    } else if (st === HAPPY) {
      const ht = this.stateT;
      const env = 1.0 - smoothstep(1.2, 1.6, ht);
      liftT = 1.0 * env; headT = -0.2 * env; flapT = 1.0 * env;
      swingT += 0.12 * Math.sin(ht * 16.0) * env;
      rearT = 0.075 * Math.sin(Math.PI * clamp(ht / 0.9, 0.0, 1.0));
      if (ht > 0.85 && !this.stomped) {
        this.stomped = true;
        this.audio.play("thud");
        for (const fx of [FORE_X, FORE_X + 10]) {
          const [wx] = this._toWorld(fx, 0.0);
          this.particles.burst(wx, b.pos.y - 4, 4, DUST, 0.6);
        }
      }
    } else {
      this.mouthOpen *= Math.exp(-dt / 0.06);
      if (beh === "flap") {
        const env = Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1)) ** 0.5;
        flapT = env * (0.5 + 0.5 * Math.sin(bt * TAU * 1.6));
      } else if (beh === "swing") {
        swingT += 0.45 * Math.sin(bt * 2.6) * Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1));
      } else if (beh === "trumpet") {
        const env = Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1)) ** 0.4;
        liftT = env; headT = -0.18 * env; flapT = env;
        swingT += 0.1 * Math.sin(bt * 16.0) * env;
      } else if (beh === "rumble") {
        this.rumbleAmt = Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1));
        this.bliss = Math.max(this.bliss, 0.05);
      } else if (beh === "sway") {
        swayT = 0.035 * Math.sin(bt * 2.2) * Math.sin(Math.PI * clamp(bt / this.behDur, 0, 1));
      } else if (beh === "dust") {
        const u = bt;
        if (u < 0.5) {
          target = [172.0, -10.0]; ikW = smoothstep(0.0, 0.45, u);
          headT = 0.06 * ikW;
        } else if (u < 0.9) {
          const s = smoothstep(0.5, 0.85, u);
          target = [lerp(172.0, 10.0, s), lerp(-10.0, -320.0, s)]; ikW = 1.0;
          headT = lerp(0.06, -0.12, s);
          if (u > 0.8 && !this.dustBlown) {
            this.dustBlown = true;
            this.audio.play("whoosh");
            const [tx, ty] = this._toWorld(...this.trunkTip());
            const r = this.rng;
            for (let i = 0; i < this.particles.n(14); i++) {
              this.particles.emit(0, tx, ty, -b.facing * r.uniform(150, 380), r.uniform(-260, -40),
                r.uniform(0.7, 1.1), r.uniform(7, 13), r.choice(DUST), 260.0);
            }
          }
        } else {
          target = [10.0, -320.0]; ikW = 1.0 - smoothstep(0.9, 1.6, u);
          headT = -0.12 * ikW;
        }
      }
    }
    if (beh !== "rumble") this.rumbleAmt *= Math.exp(-dt / 0.1);
    if ((st === IDLE || st === MOVE) && beh === null) {
      flapT = Math.max(flapT, 0.18 * gw * (0.5 + 0.5 * Math.sin(TAU * b.gaitPhase)));
    }

    const k = 1.0 - Math.exp(-dt / 0.09);
    this.lift += (liftT - this.lift) * k;
    this.curl += (curlT - this.curl) * k;
    this.headAng += (headT - this.headAng) * k;
    this.flap += (flapT - this.flap) * (1.0 - Math.exp(-dt / 0.06));
    this.rear += (rearT - this.rear) * (1.0 - Math.exp(-dt / 0.05));
    this.swayRot += (swayT - this.swayRot) * k;
    this.chew += (chew - this.chew) * (1.0 - Math.exp(-dt / 0.03));
    [this.swing, this.swingV] = scalarSpring(this.swing, this.swingV, swingT, 7.0, 0.22, dt);
    [this.earW, this.earWv] = scalarSpring(this.earW, this.earWv, -0.4 * b.aN, 12.0, 0.3, dt);
    this.tailA = 0.35 * Math.sin(t * 2.3) + 0.25 * Math.sin(TAU * b.gaitPhase) * gw;
    this._trunkPose(this.lift, this.curl, this.swing, target, ikW);
    this._footfalls(gw);
  }

  /** A thud and a little dust when a front foot lands. */
  _footfalls(gw) {
    const offs = [0.0, 0.25, 0.5, 0.75];
    offs.forEach((off, i) => {
      const q = this._legQ(off);
      const landed = q < this.prevQ[i] - 0.5;
      this.prevQ[i] = q;
      if (landed && gw > 0.4 && (this.state === IDLE || this.state === MOVE)) {
        const front = i === 1 || i === 3;
        if (front) this.audio.play("thud");
        const fx = (front ? FORE_X : HIND_X) + (i < 2 ? 10.0 : 0.0);
        const [wx] = this._toWorld(fx, 0.0);
        this.particles.burst(wx, this.body.pos.y - 3, front ? 3 : 2, DUST, 0.45 * this.depth);
      }
    });
  }

  // ------------------------------------------------------------------ drawing
  _poseRig() {
    const b = this.body;
    let [sx, sy] = b.squash();
    const breathe = 1.0 + 0.008 * Math.sin(this.time * TAU * 0.3);
    sy *= breathe * (1.0 + 0.012 * this.rumbleAmt * Math.sin(this.time * 70.0));
    const roll = radians(1.3) * Math.sin(TAU * b.gaitPhase) * b.gaitWeight();
    this.rig.setPose(this.depth, sx, sy, b.flipScale(), -(b.pitch * 0.5) - this.rear + roll + this.swayRot,
      [HIND_X, 0.0], b.bob(), this.hop);
  }

  /** Foot offset (dx, dy) from the hip column and the swing lift (0..1) for leg phase q. */
  _foot(q, w) {
    const A = 0.5 * DUTY * this.cfg.stride;
    if (q < DUTY) return [A * (1.0 - 2.0 * q / DUTY) * w, 0.0, 0.0];
    const s = (q - DUTY) / (1.0 - DUTY);
    const up = Math.sin(Math.PI * s);
    return [(-A + 2.0 * A * easeInOut(s)) * w, -13.0 * up * w, up * w];
  }

  _leg(rig, hipX, q, fore, color, outline, fill) {
    const w = this.body.gaitWeight();
    let [fx, fy, up] = this._foot(q, w);
    if (fore && this.rear > 0) fy -= this.rear * (FORE_X - HIND_X) * 0.9;
    const hip = rig.pt(hipX, HIP_Y);
    const foot = rig.pt(hipX + fx, fy - 8.0, false);
    const mx = (hip[0] + foot[0]) / 2, my = (hip[1] + foot[1]) / 2;
    const facing = rig._ax >= 0 ? 1.0 : -1.0;
    const knee = [mx + (fore ? -1.0 : 1.0) * 9.0 * up * rig.k * facing, my];
    const k = rig.k * 0.5;
    const o = rig.o;
    if (outline) {
      rig.strokeS(hip, knee, (27.0 + o) * k, rig.OL);
      rig.strokeS(knee, foot, (24.0 + o) * k, rig.OL);
      rig.ell(hipX + fx, fy - 5.0, 25.0, 9.0, rig.OL, 0.0, o, 28, false);
    }
    if (fill) {
      rig.strokeS(hip, knee, 27.0 * k, color);
      rig.strokeS(knee, foot, 24.0 * k, color);
      rig.ell(hipX + fx, fy - 5.0, 25.0, 9.0, color, 0.0, 0.0, 28, false);
      for (const dx of [4.0, 12.0, 20.0]) rig.ell(hipX + fx + dx - 6.0, fy - 6.0, 4.6, 4.0, TOE, 0.0, 0.0, 28, false);
      for (const j of [-1, 1]) {
        const a = [knee[0] - 15 * k, knee[1] + j * 5 * k];
        const b2 = [knee[0] + 15 * k, knee[1] + j * 5 * k + 2 * k];
        rig.strokeS(a, b2, 1.1 * k, color === SKIN ? SKIN_W : WRINKLE_FAR);
      }
    }
  }

  drawRig(rig) {
    this._poseRig();
    const o = rig.o, OL = rig.OL, k = rig.k;
    const Hd = (x, y) => this._head(x, y);
    const q = (off) => this._legQ(off);

    // --- tail (behind the body)
    const tx = -122.0, ty = -142.0;
    const a = 2.05 + this.tailA;
    const t1 = [tx + Math.cos(a) * 26, ty + Math.sin(a) * 26];
    const a2 = a + 0.25 * Math.sin(this.time * 3.1);
    const t2 = [t1[0] + Math.cos(a2) * 22, t1[1] + Math.sin(a2) * 22];
    for (const [col, r] of [[OL, 3.4 + o], [SKIN_D, 3.4]]) {
      rig.strokeS(rig.pt(tx, ty), rig.pt(...t1), r * k * 0.5, col);
      rig.strokeS(rig.pt(...t1), rig.pt(...t2), r * 0.8 * k * 0.5, col);
    }
    rig.ell(t2[0], t2[1] + 4, 5.5, 9.0, OL, a2 - Math.PI / 2, o);
    rig.ell(t2[0], t2[1] + 4, 5.5, 9.0, TUFT, a2 - Math.PI / 2);

    // --- far legs (darker, slightly behind)
    this._leg(rig, HIND_X + 12.0, q(0.0), false, SKIN_D, true, true);
    this._leg(rig, FORE_X + 12.0, q(0.25), true, SKIN_D, true, true);

    // --- far ear peeking over the head
    let [ex, ey] = Hd(68.0, -206.0);
    rig.ell(ex, ey, 22.0, 26.0, OL, -0.3 + this.headAng, o);
    rig.ell(ex, ey, 22.0, 26.0, SKIN_D, -0.3 + this.headAng);

    // --- silhouette: outlines of body, head and near legs first, then fills (so they merge)
    const body = [[-72.0, -124.0, 54.0, 60.0, 0.0], [-12.0, -132.0, 94.0, 64.0, 0.0],
      [52.0, -124.0, 50.0, 56.0, 0.0], [-8.0, -102.0, 82.0, 42.0, 0.0]];
    const head = [[...Hd(98.0, -164.0), 54.0, 52.0, this.headAng], [...Hd(104.0, -198.0), 36.0, 22.0, this.headAng],
      [...Hd(116.0, -132.0), 30.0, 24.0, this.headAng]];
    const all = body.concat(head);
    for (const [cx, cy, rx, ry, an] of all) rig.ell(cx, cy, rx, ry, OL, an, o);
    this._leg(rig, HIND_X, q(0.5), false, SKIN, true, false);
    this._leg(rig, FORE_X, q(0.75), true, SKIN, true, false);
    for (const [cx, cy, rx, ry, an] of all) rig.ell(cx, cy, rx, ry, SKIN, an);
    rig.ell(-10.0, -84.0, 70.0, 16.0, BELLY_SH);
    this._leg(rig, HIND_X, q(0.5), false, SKIN, false, true);
    this._leg(rig, FORE_X, q(0.75), true, SKIN, false, true);
    for (const x0 of [-60.0, -30.0]) rig.strokeS(rig.pt(x0, -176.0), rig.pt(x0 + 6, -160.0), 1.2 * k * 0.5, SKIN_W);

    // --- near ear: hinged at its front edge, folds in as it fans; it sits behind the eye, so the face shows
    const hinge = [76.0, -160.0];
    const sxe = 1.0 - 0.42 * this.flap;
    const er = -0.28 * this.flap + 0.12 * this.earW + this.headAng;
    const cx0 = 46.0 - hinge[0], cy0 = -156.0 - hinge[1];
    let [dx, dy] = rotate(cx0 * sxe, cy0, er);
    [ex, ey] = Hd(hinge[0] + dx, hinge[1] + dy);
    rig.ell(ex, ey, 44.0 * sxe, 60.0, OL, er, o);
    rig.ell(ex, ey, 44.0 * sxe, 60.0, SKIN, er);
    [dx, dy] = rotate(-4.0 * sxe, 2.0, er);
    rig.ell(ex + dx, ey + dy, 30.0 * sxe, 44.0, EAR_IN, er);
    [dx, dy] = rotate(10.0 * sxe, 0.0, er);
    rig.ell(ex + dx, ey + dy, 12.0 * sxe, 40.0, EAR_IN_L, er);

    // --- face
    const [mx, my] = Hd(...MOUTH_PT);
    if (this.mouthOpen > 0.05) {
      rig.ell(mx, my, 9.0, 3.0 + 7.0 * this.mouthOpen, OL, 0.0, o * 0.6);
      rig.ell(mx, my, 9.0, 3.0 + 7.0 * this.mouthOpen, MOUTH);
      rig.ell(mx - 1, my + 3.0 * this.mouthOpen, 6.0, 2.5 * this.mouthOpen + 0.5, TONGUE);
    } else {
      rig.strokeS(rig.pt(mx - 8, my - 2), rig.pt(mx, my + 2), 1.6 * k * 0.5, OL);
      rig.strokeS(rig.pt(mx, my + 2), rig.pt(mx + 6, my), 1.6 * k * 0.5, OL);
    }
    [ex, ey] = Hd(116.0, -186.0); // clear of the ear and the trunk base
    if (this.state === HAPPY || this.bliss > 0) {
      for (const [[x0, y0], [x1, y1]] of [[[ex - 8, ey + 2], [ex, ey - 5]], [[ex, ey - 5], [ex + 8, ey + 2]]]) {
        rig.strokeS(rig.pt(x0, y0), rig.pt(x1, y1), 2.4 * k * 0.5, EYE);
      }
    } else if (this.blink > 0.3) {
      rig.strokeS(rig.pt(ex - 8, ey), rig.pt(ex + 8, ey + 1), 2.4 * k * 0.5, EYE);
    } else {
      rig.ell(ex, ey, 9.0, 11.0, EYE);
      rig.ell(ex + 3.0, ey - 4.5, 3.6, 3.6, [255, 255, 255]);
      rig.ell(ex - 3.0, ey + 4.0, 1.7, 1.7, [255, 255, 255]);
      [[-6.0, -13.0], [-1.0, -15.0]].forEach(([lx, ly], j) => {
        rig.strokeS(rig.pt(ex + lx, ey - 8), rig.pt(ex + lx - 3 - j, ey + ly - 3), 1.3 * k * 0.5, EYE);
      });
    }
    const brow = [Hd(106.0, -204.0), Hd(122.0, -203.0)];
    rig.strokeS(rig.pt(...brow[0]), rig.pt(...brow[1]), 1.4 * k * 0.5, SKIN_W);

    // --- the bunch, held at the trunk tip (drawn first, so the trunk wraps around it)
    const f = this.food;
    if (this.state === EAT && f !== null && f.held) {
      const [ttx, tty] = this.trunk[this.trunk.length - 1];
      const [px, py] = rig.pt(ttx + lerp(2.0, 10.0, this.holdU), tty + lerp(0.4, 0.05, this.holdU) * f.d);
      const size = Math.trunc(f.big.width * rig.k / rig.ss / this.cfg.art_scale * f.scaleNow());
      if (size >= 2) rig.blitS(f.big, px - size / 2, py - size / 2, size, size);
    }

    this._tusk(rig, false); // the far tusk is behind the trunk (only its root shows)

    // --- trunk (outlined, merged into the face at its base)
    const pts = this.trunk.map(([x, y]) => rig.pt(x, y));
    rig.taperS(pts, (R0 + o) * k * 0.5, (R1 + o) * k * 0.5, OL);
    rig.taperS(pts, R0 * k * 0.5, R1 * k * 0.5, SKIN);
    const [tbx, tby] = this.trunk[0];
    rig.ell(tbx - 7.0, tby - 5.0, R0 + 1.0, R0, SKIN); // hide the outline where trunk meets face
    rig.ell(...Hd(104.0, -158.0), 10.0, 6.5, BLUSH); // cheek, between the ear and the trunk
    const n = pts.length;
    for (let i = 2; i < n - 1; i++) {
      const [ax, ay] = pts[i - 1], [cx, cy] = pts[i + 1];
      const ddx = cx - ax, ddy = cy - ay;
      const d = Math.hypot(ddx, ddy) || 1.0;
      const r = lerp(R0, R1, i / (n - 1)) * k * 0.5 * 0.7;
      const nx = -ddy / d * r, ny = ddx / d * r;
      const [px, py] = pts[i];
      rig.strokeS([px + nx, py + ny], [px - nx * 0.3, py - ny * 0.3], 1.4 * k * 0.5, SKIN_W);
    }
    const [ax, ay] = this.trunk[this.trunk.length - 2], [cx, cy] = this.trunk[this.trunk.length - 1];
    const tipA = Math.atan2(cy - ay, cx - ax);
    rig.ell(cx, cy, 10.0, 5.5, TIP, tipA + Math.PI / 2);
    for (const side of [-1, 1]) {
      const [nx, ny] = rotate(1.5, side * 3.5, tipA);
      rig.ell(cx + nx, cy + ny, 2.4, 1.9, [70, 60, 70], tipA + Math.PI / 2);
    }
    this._tusk(rig, true);
  }

  /** Short young-elephant tusk: from the upper jaw beside the trunk, curving forward, down, then up. */
  _tusk(rig, near) {
    const dx = near ? 0.0 : -6.0;
    const dy = near ? 0.0 : -3.0;
    let ptsL = [[124.0, -128.0], [138.0, -116.0], [154.0, -110.0], [168.0, -114.0], [176.0, -124.0]];
    if (!near) ptsL = ptsL.slice(0, 3); // a full far tusk next to the near one reads as a fork
    const pts = ptsL.map(([x, y]) => rig.pt(...this._head(x + dx, y + dy)));
    const k = rig.k * 0.5, o = rig.o;
    const [col, dark] = near ? [IVORY, IVORY_D] : [IVORY_D, IVORY_DD];
    rig.taperS(pts, (6.5 + o) * k, (2.0 + o) * k, rig.OL);
    rig.taperS(pts, 6.5 * k, 2.0 * k, col);
    rig.taperS(pts.slice(0, 3), 2.0 * k, 1.0 * k, dark);
    const [lx, ly] = this._head(126.0 + dx, -127.0 + dy);
    rig.ell(lx, ly, 8.0, 6.5, near ? SKIN : SKIN_D, this.headAng - 0.5);
    const [sx0, sy0] = this._head(132.0 + dx, -122.0 + dy);
    rig.strokeS(rig.pt(sx0 - 2.0, sy0 - 6.0), rig.pt(sx0, sy0 + 2.0), 1.3 * k, SKIN_W);
  }

  shadowDx() { return 6.0; }
}
Elephant.kind = "elephant";
Elephant.rigSize = [760, 440];
Elephant.rigOrigin = [380, 400];
Elephant.shadowW = 290.0;
Elephant.behaviours = [
  ["flap", 3.0, [1.6, 2.6]],
  ["swing", 2.5, [2.0, 3.0]],
  ["dust", 1.2, [1.7, 1.7]],
  ["rumble", 1.5, [1.3, 1.3]],
  ["trumpet", 0.6, [1.5, 1.5]],
  ["sway", 2.0, [2.5, 4.0]],
];
Elephant.PLUCK = 0.75;
Elephant.TO_MOUTH = [0.75, 1.3];
Elephant.CHEW_FROM = 1.3;
Elephant.RETURN = [2.55, 2.9];
Elephant.biteTimes = [1.45, 1.95, 2.45];
Elephant.eatDuration = 2.9;
