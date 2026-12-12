// Procedural side-view mouse: verlet tail, trotting legs, spring ears, whiskers, sit-up nibbling
// (port of popcorn/animals/mouse.py).

import { Animal, EAT, HAPPY, IDLE } from "./base.js";
import { V2, clamp, easeInOut, lerp, rotate, scalarSpring, smoothstep, radians, TAU } from "../mathutil.js";
import { hexRgb, shade } from "../render.js";

const BODY = hexRgb("#b9aca0");
const BELLY = hexRgb("#efe4d8");
const EAR_IN = hexRgb("#f4b6c2");
const PINK = [236, 140, 158];
const TAIL = [214, 170, 172];
const PAW = [240, 178, 186];
const EYE = [34, 24, 22];
// shades used every frame, computed once
const PAW_FAR = shade(PAW, 0.85);
const BODY_FAR = shade(BODY, 0.82);
const EAR_BACK = shade(BODY, 0.9);
const CHEEK = shade(BELLY, 0.98);

export class Mouse extends Animal {
  constructor(...a) {
    super(...a);
    this.tail = [];
    this.tailPrev = [];
    this.ear = 0.0;
    this.earV = 0.0;
    this.whisk = 0.0;
    this.whiskV = 0.0;
    this.nextTwitch = 1.0;
    this.sit = 0.0;
    this.headRot = 0.0;
    this.headRotTarget = 0.0;
    this.cheek = 0.0;
    this.nibble = 0.0;
    this.mouthOpen = 0.0;
    this.tailCurl = 0.0;
    this.pawUp = 0.0;
    this._initTail();
  }

  // ------------------------------------------------------------------ tail (verlet rope)
  _tailAnchor() {
    const rig = this.rig;
    this._poseRig();
    const [sx, sy] = rig.pt(-60, -22);
    const [wx, wy] = rig.scratchToWorld(sx, sy);
    return new V2(this.body.pos.x + wx, this.body.pos.y + wy);
  }

  _initTail() {
    const a = this._tailAnchor();
    const d = this.depth;
    this.tail = [];
    for (let i = 0; i < Mouse.TAIL_N; i++) {
      this.tail.push(new V2(a.x - this.body.facing * i * Mouse.TAIL_SEG * d, a.y + Math.min(18.0, i * 3.0)));
    }
    this.tailPrev = this.tail.map((p) => p.copy());
  }

  _updateTail(dt) {
    const N = Mouse.TAIL_N;
    if (this.tail.length !== N) this._initTail();
    const anchor = this._tailAnchor();
    const d = this.depth;
    const seg = Mouse.TAIL_SEG * d;
    const floor = this.body.pos.y - 3 * d + this.hop * 0.3;
    const damping = 0.96;
    const gravity = 520.0 * d;
    const back = -this.body.facing * 90.0 * d;
    const dt2 = dt * dt;
    for (let i = 1; i < N; i++) {
      const p = this.tail[i], q = this.tailPrev[i];
      const vx = (p.x - q.x) * damping, vy = (p.y - q.y) * damping;
      q.update(p);
      p.x += vx + back * dt2;
      p.y += vy + gravity * dt2;
    }
    this.tail[0].update(anchor);
    this.tailPrev[0].update(anchor);
    for (let it = 0; it < 3; it++) {
      for (let i = 1; i < N; i++) {
        const a = this.tail[i - 1], b = this.tail[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1e-6;
        const diff = (dist - seg) / dist;
        if (i === 1) {
          b.x -= dx * diff; b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.5; a.y += dy * diff * 0.5;
          b.x -= dx * diff * 0.5; b.y -= dy * diff * 0.5;
        }
      }
      for (let i = 1; i < N - 1; i++) {
        const a = this.tail[i - 1], b = this.tail[i], c = this.tail[i + 1];
        b.x += ((a.x + c.x) * 0.5 - b.x) * 0.15;
        b.y += ((a.y + c.y) * 0.5 - b.y) * 0.15;
      }
      for (let i = 1; i < N; i++) if (this.tail[i].y > floor) this.tail[i].y = floor;
    }
    const tip = this.tail[N - 1];
    if (!(Number.isFinite(tip.x) && Number.isFinite(tip.y)) || tip.distanceTo(anchor) > seg * N * 2) this._initTail();
  }

  // ------------------------------------------------------------------ hooks
  onBehaviourStart(name) { if (name === "look") this.triggerBlink(); }
  onEatStart(_food) { this.cheek = 0.0; }
  onBite(food, _last) {
    this.audio.play("munch");
    this.cheek = Math.min(1.0, this.cheek + 0.34);
    const [mx, my] = this._mouthWorld();
    this.particles.crumbs(mx, my, this.body.pos.y + 4, 5, food.colors, 0.9);
    this.earV += 3.0;
  }
  onHappyStart() {
    this.audio.play("squeak");
    this.particles.hearts(this.body.pos.x, this.body.pos.y - 120 * this.depth, 3);
  }

  _mouthWorld() {
    this._poseRig();
    const [sx, sy] = this.rig.pt(...this._headPt(74, -36));
    const [wx, wy] = this.rig.scratchToWorld(sx, sy);
    return [this.body.pos.x + wx, this.body.pos.y + wy];
  }

  // ------------------------------------------------------------------ secondary animation
  updateAnim(dt) {
    const t = this.time;
    const st = this.state, beh = this.behaviour, bt = this.behT;
    let sitTarget = 0.0;
    if (st === EAT) {
      sitTarget = smoothstep(Mouse.SIT_START, Mouse.SIT_START + Mouse.SIT_TIME, this.stateT);
      if (this.stateT > this.eatDuration - 0.15) {
        sitTarget = 1.0 - smoothstep(this.eatDuration - 0.15, this.eatDuration, this.stateT);
      }
    } else if (beh === "groom") {
      sitTarget = bt < this.behDur - 0.2 ? 1.0 : 0.0;
    }
    this.sit += (sitTarget - this.sit) * (1.0 - Math.exp(-dt / 0.06));
    if (st === EAT && this.food !== null) this.food.held = this.stateT >= Mouse.SIT_START;
    let earTarget = -0.45 * this.body.aN;
    if (st === EAT) earTarget += 0.12 * Math.sin(t * 9.0);
    [this.ear, this.earV] = scalarSpring(this.ear, this.earV, earTarget, 14.0, 0.28, dt);
    this.nextTwitch -= dt;
    if (this.nextTwitch <= 0) {
      this.nextTwitch = this.rng.uniform(0.5, 2.0);
      if (st === IDLE) this.whiskV += this.rng.choice([-1, 1]) * this.rng.uniform(2.0, 4.0);
    }
    [this.whisk, this.whiskV] = scalarSpring(this.whisk, this.whiskV, 0.0, 22.0, 0.35, dt);
    if (beh === "look") {
      const seq = [0.0, 0.28, 0.28, -0.22, -0.22, 0.0];
      const i = clamp(bt / this.behDur * (seq.length - 1), 0, seq.length - 1.001);
      const k = Math.trunc(i);
      this.headRotTarget = lerp(seq[k], seq[k + 1], easeInOut(i - k));
    } else {
      this.headRotTarget = 0.0;
    }
    this.headRot += (this.headRotTarget - this.headRot) * (1.0 - Math.exp(-dt / 0.08));
    if (st === EAT && this.stateT > Mouse.SIT_START + Mouse.SIT_TIME * 0.5) {
      this.nibble = Math.sin(t * TAU * 7.5);
      this.mouthOpen = Math.max(0.0, this.nibble);
    } else if (beh === "groom") {
      this.nibble = 0.5 * Math.sin(t * TAU * 3.0);
      this.mouthOpen = 0.0;
    } else {
      this.nibble *= Math.exp(-dt / 0.05);
      this.mouthOpen *= Math.exp(-dt / 0.05);
    }
    if (st !== EAT) this.cheek *= Math.exp(-dt / 0.5);
    this.tailCurl += ((st === EAT || st === HAPPY ? 1.0 : 0.0) - this.tailCurl) * (1.0 - Math.exp(-dt / 0.2));
    this._updateTail(dt);
  }

  // ------------------------------------------------------------------ drawing
  _poseRig() {
    const b = this.body;
    let [sx, sy] = b.squash();
    const breathe = 1.0 + (this.behaviour === "breathe" ? 0.015 : 0.006) * Math.sin(this.time * TAU * 0.4);
    const ls = this.landSquash();
    sx *= breathe * (1.0 + 0.12 * ls);
    sy *= breathe * (1.0 - 0.12 * ls);
    const sitAng = radians(22) * this.sit;
    this.rig.setPose(this.depth, sx, sy, b.flipScale(), -(b.pitch + sitAng), [-34.0, -12.0],
      b.bob() * (1.0 - this.sit), this.hop);
  }

  /** Head-local point -> body-local point (head turn, nibble bob, sniff lift). */
  _headPt(x, y) {
    const hx = 44.0, hy = -44.0;
    const [dx, dy] = rotate(x - hx, y - hy, -this.headRot * 0.5);
    const lift = this.behaviour === "sniff" ? -3.0 : 0.0;
    const bob = 2.0 * this.nibble;
    return [hx + dx, hy + dy + lift + bob];
  }

  drawRig(rig) {
    this._poseRig();
    const b = this.body;
    const o = rig.o;
    const OL = rig.OL;
    const w = b.gaitWeight() * (1.0 - this.sit);
    const phase = b.gaitPhase;
    const amp = this.cfg.stride / 4.0;
    const Hp = (x, y) => this._headPt(x, y);
    const k = rig.k;

    // --- tail (world-space rope, behind everything)
    const pts = [];
    const n = this.tail.length;
    this.tail.forEach((p, i) => {
      const sway = Math.sin(this.time * 2.2 - i * 0.5) * 5.0 * (i / n) ** 1.5 * (1.0 - b.gaitWeight());
      const curl = -this.tailCurl * 14.0 * (i / n) ** 3;
      pts.push(rig.worldToScratch(p.x - this.body.pos.x, p.y - this.body.pos.y + sway + curl));
    });
    rig.taperS(pts, (5.5 + o) * k * 0.5, (1.5 + o) * k * 0.5, OL);
    rig.taperS(pts, 5.5 * k * 0.5, 1.6 * k * 0.5, TAIL);

    // --- legs: trot, diagonal pairs in phase (front-left with back-right).
    const foot = (q) => {
      q = ((q % 1.0) + 1.0) % 1.0;
      if (q < 0.5) return [amp * (1.0 - 4.0 * q), 0.0];
      const s = (q - 0.5) / 0.5;
      return [-amp + 2.0 * amp * easeInOut(s), -7.0 * Math.sin(Math.PI * s)];
    };

    const leg = (hipX, phaseOff, color, far, front) => {
      let [fx, fy] = foot(phase + phaseOff);
      fx *= w; fy *= w;
      const dx = far ? 5.0 : 0.0;
      let hip;
      if (front) hip = rig.pt(lerp(hipX, hipX + 12.0, this.sit) + dx, lerp(-20.0, -36.0, this.sit));
      else hip = rig.pt(hipX + dx, -20.0);
      let ft;
      if (front && this.sit > 0.05) {
        let tgt;
        if (this.state === EAT) tgt = [70.0 + dx * 0.4, -46.0];
        else tgt = [68.0 + 4 * Math.sin(this.time * 18), -54.0];
        const [fxR, fyR] = rig.localRotated(...tgt);
        const gx = hipX + dx + fx, gy = fy;
        const px = lerp(gx, fxR, this.sit);
        const py = lerp(gy, fyR, this.sit);
        ft = rig.pt(px, py, false);
      } else {
        ft = rig.pt(hipX + dx + fx - (!front ? 6.0 * this.sit : 0), fy, false);
      }
      const r = 5.0 * k * 0.5;
      rig.strokeS(hip, ft, r + o * k * 0.5, OL);
      rig.strokeS(hip, ft, r, color);
      rig.circleS(OL, ft, (5.5 + o) * k * 0.5);
      rig.circleS(!far ? PAW : PAW_FAR, ft, 5.5 * k * 0.5);
    };

    const farCol = BODY_FAR;
    leg(-30.0, 0.0, farCol, true, false);
    leg(30.0, 0.5, farCol, true, true);

    // --- back ear (behind the head)
    let [ex, ey] = Hp(36.0, -72.0);
    ex -= 10; ey += 2;
    let ea = this.ear - 0.25;
    rig.ell(ex, ey, 17, 20, OL, ea, o);
    rig.ell(ex, ey, 17, 20, EAR_BACK, ea);

    // --- body + head silhouette: all outlines first, then all fills, so the outline merges.
    const parts = [
      [-16.0, -36.0, 46.0, 33.0, 0.0],
      [14.0, -33.0, 40.0, 27.0, -0.08],
      [...Hp(46.0, -46.0), 28.0, 27.0, 0.0],
      [...Hp(68.0, -40.0), 21.0, 14.0, 0.18],
    ];
    for (const [cx, cy, rx, ry, a] of parts) rig.ell(cx, cy, rx, ry, OL, a, o);
    for (const [cx, cy, rx, ry, a] of parts) rig.ell(cx, cy, rx, ry, BODY, a);
    rig.ell(6.0, -20.0, 38.0, 12.0, BELLY, -0.05);
    let [cx, cy] = Hp(58.0, -34.0);
    const cr = 6.0 + 7.0 * this.cheek;
    rig.ell(cx, cy, cr, cr * 0.8, CHEEK);
    rig.ell(cx + 2, cy + 1, cr * 0.55, cr * 0.4, [246, 196, 196]);

    // --- food in the paws (drawn before the near legs so paws hold it)
    const f = this.food;
    if (this.state === EAT && f !== null && f.held) {
      const lift = smoothstep(Mouse.SIT_START, Mouse.SIT_START + Mouse.SIT_TIME, this.stateT);
      const gx = this.cfg.mouth_dx, gy = 0.0;
      const [hx, hy] = rig.localRotated(72.0, -44.0);
      const fx = lerp(gx, hx, lift), fy = lerp(gy, hy + 2.0 * this.nibble, lift);
      const [px, py] = rig.pt(fx, fy, false);
      const size = Math.trunc(f.big.width * rig.k / rig.ss / this.cfg.art_scale * f.scaleNow());
      if (size >= 2) rig.blitS(f.big, px - size / 2, py - size / 2, size, size);
    }

    // --- near legs
    leg(-30.0, 0.5, BODY, false, false);
    leg(30.0, 0.0, BODY, false, true);

    // --- front ear
    [ex, ey] = Hp(40.0, -74.0);
    ea = this.ear;
    rig.ell(ex, ey, 19, 22, OL, ea, o);
    rig.ell(ex, ey, 19, 22, BODY, ea);
    const [ix, iy] = rotate(0, 2, ea);
    rig.ell(ex + ix, ey + iy, 12, 15, EAR_IN, ea);

    // --- eye
    [ex, ey] = Hp(60.0 + 3.0 * this.headRot, -52.0);
    if (this.state === HAPPY) {
      const a0 = rig.pt(ex - 7, ey + 2), a1 = rig.pt(ex, ey - 5), a2 = rig.pt(ex + 7, ey + 2);
      rig.strokeS(a0, a1, 2.2 * k * 0.5, EYE);
      rig.strokeS(a1, a2, 2.2 * k * 0.5, EYE);
    } else if (this.blink > 0.3) {
      rig.strokeS(rig.pt(ex - 8, ey), rig.pt(ex + 8, ey + 1), 2.2 * k * 0.5, EYE);
    } else {
      rig.ell(ex, ey, 9.5, 10.5, EYE);
      rig.ell(ex + 3, ey - 4, 3.4, 3.4, [255, 255, 255]);
      rig.ell(ex - 3, ey + 3.5, 1.6, 1.6, [255, 255, 255]);
    }

    // --- nose, mouth, whiskers
    let tremble = 0.0;
    if (this.behaviour === "sniff" || this.state === EAT) tremble = Math.sin(this.time * TAU * 14.0);
    const [nx, ny] = Hp(88.0 + tremble * 1.0, -42.0);
    rig.ell(nx, ny, 5.5, 5.0, OL, 0, o * 0.6);
    rig.ell(nx, ny, 5.5, 5.0, PINK);
    const [mx, my] = Hp(78.0, -32.0);
    if (this.mouthOpen > 0.05) rig.ell(mx, my, 4.0, 3.5 * this.mouthOpen + 0.5, [110, 50, 60]);
    else rig.strokeS(rig.pt(mx - 4, my), rig.pt(mx + 2, my + 1), 1.4 * k * 0.5, OL);
    const [wx, wy] = Hp(82.0, -38.0);
    [-0.28, 0.0, 0.26].forEach((baseA, j) => {
      const a = baseA + this.whisk * 0.15 + tremble * 0.06 * (j - 1);
      const ex2 = wx + Math.cos(a) * 34, ey2 = wy + Math.sin(a) * 34;
      rig.strokeS(rig.pt(wx, wy), rig.pt(ex2, ey2), 1.0 * k * 0.5, [90, 70, 60]);
    });
  }
}
Mouse.kind = "mouse";
Mouse.rigSize = [640, 400];
Mouse.rigOrigin = [320, 305];
Mouse.shadowW = 150.0;
Mouse.behaviours = [
  ["sniff", 3.0, [1.2, 2.2]],
  ["look", 2.5, [1.6, 2.6]],
  ["groom", 1.5, [1.5, 1.5]],
  ["breathe", 2.0, [2.5, 4.5]],
];
Mouse.biteTimes = [0.45, 0.90, 1.35];
Mouse.eatDuration = 1.55;
Mouse.SIT_START = 0.15;
Mouse.SIT_TIME = 0.2;
Mouse.TAIL_N = 12;
Mouse.TAIL_SEG = 11.0;
