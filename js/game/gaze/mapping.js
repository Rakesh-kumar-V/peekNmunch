// Feature vector -> screen point (port of popcorn/gaze/mapping.py; see that file for the full derivation).
//
// Uncalibrated: the default head + eye formula (tuned for toddlers who turn the whole head).
// Calibrated: a viewing-geometry model, so the calibration stays valid when the viewer moves after it:
//   gx = 0.5 + (Dx * 2t * ex           + lin_x(features)) / iod
//   gy = y0  + (Dy * 2t * aspect * ey  + lin_y(features)) / iod
// The head part is fixed by physics; only the eye-in-head part is fitted (ridge regression), and the model
// with the lowest leave-one-out error is used if it beats the default mapping. After calibration a slow
// drift offset is learned while playing. The calibration is kept in this browser's localStorage.

import { clamp } from "../mathutil.js";
import { log } from "../log.js";

const FORMAT_VERSION = 4;
const STORE_KEY = "looknmunch.calibration";
const STORE_LAST_KEY = "looknmunch.calibration_last";
// The game's old name: still read, so a saved calibration carries over.
const LEGACY_STORE_KEY = "popcorn.calibration";
const LEGACY_STORE_LAST_KEY = "popcorn.calibration_last";

export const F_H = 0, F_V = 1, F_YAW = 2, F_PITCH = 3, F_LH = 4, F_LV = 5, F_EX = 6, F_EY = 7, F_IOD = 8, F_ASP = 9;
const N_RAW = 10;
const A_EYE_X = 10, A_EYE_Y = 11, A_DEF_X = 14, A_DEF_Y = 15;

const CANDIDATES = [
  ["affine", [A_EYE_X], [F_LV], 4],
  ["split", [F_H, F_LH], [F_LV], 5],
  ["full", [F_H, F_V, F_LH, F_LV], [F_LV, F_LH], -1],
];

const MIN_IOD = 1e-3;

// ---------------------------------------------------------------------------------------------
// Linear algebra
// ---------------------------------------------------------------------------------------------

class LinAlgError extends Error {}

/** Solve A x = b (A square) by Gaussian elimination with partial pivoting. */
function solve(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new LinAlgError("singular matrix");
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

function wavg(vals, w) {
  let s = 0, sw = 0;
  for (let i = 0; i < vals.length; i++) { s += vals[i] * w[i]; sw += w[i]; }
  return s / sw;
}

// ---------------------------------------------------------------------------------------------
// Viewing geometry
// ---------------------------------------------------------------------------------------------

export class Geometry {
  constructor(t, dx, dy, y0, screenMm, iodMm, headGain = 1.0) {
    Object.assign(this, { t, dx, dy, y0, screenMm, iodMm, headGain });
  }
  static fromConfig(cfg, screenMm) {
    const t = Math.tan(cfg.camera_hfov_deg * Math.PI / 180 / 2);
    return new Geometry(t, cfg.viewer_iod_mm / (2 * t * screenMm[0]), cfg.viewer_iod_mm / (2 * t * screenMm[1]),
      cfg.camera_y_offset, [screenMm[0], screenMm[1]], cfg.viewer_iod_mm, cfg.head_gain);
  }
  distanceCm(iod) { return this.iodMm / (2 * this.t * Math.max(iod, MIN_IOD)) / 10.0; }
  posX(a) { return this.dx * 2 * this.t * a[F_EX]; }
  posY(a) { return this.dy * 2 * this.t * a[F_ASP] * a[F_EY]; }
  fixedX(a) { return this.posX(a) + this.dx * this.headGain * a[F_YAW]; }
  fixedY(a) { return this.posY(a) + this.dy * this.headGain * a[F_PITCH]; }
}

const iodOf = (a) => Math.max(a[F_IOD], MIN_IOD);

// ---------------------------------------------------------------------------------------------
// Default (uncalibrated) mapping
// ---------------------------------------------------------------------------------------------

function parts(f, cfg) {
  const [h, v, yaw, pitch, lookH, lookV, cx, cy] = f;
  const headX = yaw + cfg.k_pos_x * cx;
  const eyeX = cfg.gh * h * cfg.k_eye + 0.5 * lookH * cfg.k_bs;
  const headY = pitch + cfg.k_pos_y * cy;
  const eyeY = cfg.gv * v + 0.5 * lookV;
  return [headX, eyeX, headY, eyeY];
}

export function defaultRaw(f, cfg) {
  const [hx, ex, hy, ey] = parts(f, cfg);
  return [0.5 + cfg.kx * (hx + ex), cfg.gy_offset + cfg.ky * (hy + ey)];
}

export function defaultMap(f, cfg) {
  const [gx, gy] = defaultRaw(f, cfg);
  return [clamp(gx, 0.0, 1.0), clamp(gy, 0.0, 1.0)];
}

export function augment(f, cfg) {
  if (f.length < N_RAW) throw new Error(`feature vector has ${f.length} entries, expected ${N_RAW}`);
  const [h, v, yaw, pitch, lookH, lookV] = f;
  const eyeX = cfg.gh * h * cfg.k_eye + 0.5 * lookH * cfg.k_bs;
  const eyeY = cfg.gv * v + 0.5 * lookV;
  const [dx, dy] = defaultRaw(f, cfg);
  return [...f.slice(0, N_RAW), eyeX, eyeY, yaw + eyeX, pitch + eyeY, dx, dy];
}

const defaultFromAug = (a) => [clamp(a[A_DEF_X], 0.0, 1.0), clamp(a[A_DEF_Y], 0.0, 1.0)];

// ---------------------------------------------------------------------------------------------
// One-axis weighted ridge on standardised features (intercept not penalised)
// ---------------------------------------------------------------------------------------------

function solveAxis(X, y, w, alpha) {
  const n = X.length, p = X[0].length;
  const mean = [], std = [];
  for (let j = 0; j < p; j++) {
    const col = X.map((r) => r[j]);
    const m = wavg(col, w);
    const s = Math.sqrt(wavg(col.map((v) => (v - m) ** 2), w));
    mean.push(m);
    std.push(s < 1e-6 ? 1.0 : s);
  }
  const Z = X.map((r) => [...r.map((v, j) => (v - mean[j]) / std[j]), 1]);
  const q = p + 1;
  const A = Array.from({ length: q }, () => new Array(q).fill(0));
  const b = new Array(q).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < q; a++) {
      b[a] += Z[i][a] * y[i] * w[i];
      for (let c = 0; c < q; c++) A[a][c] += Z[i][a] * Z[i][c] * w[i];
    }
  }
  for (let a = 0; a < q - 1; a++) A[a][a] += alpha;
  return [mean, std, solve(A, b)];
}

function lin(x, mean, std, coef) {
  let s = coef[coef.length - 1];
  for (let j = 0; j < x.length; j++) s += (x[j] - mean[j]) / std[j] * coef[j];
  return s;
}

const pick = (a, idx) => idx.map((i) => a[i]);

function targets(A, Y, w, g) {
  const tx = [], ty = [], wi = [];
  for (let i = 0; i < A.length; i++) {
    const iod = Math.max(A[i][F_IOD], MIN_IOD);
    tx.push((Y[i][0] - 0.5) * iod - g.fixedX(A[i]));
    ty.push((Y[i][1] - g.y0) * iod - g.fixedY(A[i]));
    wi.push(w[i] / iod ** 2);
  }
  const m = wi.reduce((s, v) => s + v, 0) / wi.length;
  return [tx, ty, wi.map((v) => v / m)];
}

function fit(A, Y, w, xIdx, yIdx, alpha, g) {
  const [tx, ty, wi] = targets(A, Y, w, g);
  return [solveAxis(A.map((a) => pick(a, xIdx)), tx, wi, alpha), solveAxis(A.map((a) => pick(a, yIdx)), ty, wi, alpha)];
}

function predict(a, xIdx, yIdx, px, py, g, off = [0.0, 0.0]) {
  const iod = iodOf(a);
  const gx = 0.5 + (g.fixedX(a) + lin(pick(a, xIdx), ...px) + off[0]) / iod;
  const gy = g.y0 + (g.fixedY(a) + lin(pick(a, yIdx), ...py) + off[1]) / iod;
  return [clamp(gx, 0.0, 1.0), clamp(gy, 0.0, 1.0)];
}

class AxisModel {
  constructor(name, xIdx, yIdx, px, py, loo, geo) {
    Object.assign(this, { name, xIdx: [...xIdx], yIdx: [...yIdx], px, py, loo, geo });
    this.off = [0.0, 0.0];
  }
  predictAug(a) { return predict(a, this.xIdx, this.yIdx, this.px, this.py, this.geo, this.off); }
  unclamped(a) {
    const iod = iodOf(a);
    return [0.5 + (this.geo.fixedX(a) + lin(pick(a, this.xIdx), ...this.px) + this.off[0]) / iod,
      this.geo.y0 + (this.geo.fixedY(a) + lin(pick(a, this.yIdx), ...this.py) + this.off[1]) / iod];
  }
  toDict() {
    return { name: this.name, x_idx: this.xIdx, y_idx: this.yIdx, mx: this.px[0], sx: this.px[1], cx: this.px[2],
      my: this.py[0], sy: this.py[1], cy: this.py[2], loo: this.loo };
  }
  static fromDict(d, geo) {
    return new AxisModel(d.name, d.x_idx, d.y_idx, [d.mx, d.sx, d.cx], [d.my, d.sy, d.cy], Number(d.loo ?? 1.0), geo);
  }
}

function looError(A, Y, w, xIdx, yIdx, alpha, g) {
  const n = A.length;
  if (n < 3) return 1.0;
  const errs = [];
  for (let i = 0; i < n; i++) {
    const keep = (_, j) => j !== i;
    let px, py;
    try {
      [px, py] = fit(A.filter(keep), Y.filter(keep), w.filter(keep), xIdx, yIdx, alpha, g);
    } catch (e) {
      if (e instanceof LinAlgError) return 1.0;
      throw e;
    }
    const [gx, gy] = predict(A[i], xIdx, yIdx, px, py, g);
    errs.push(Math.hypot(gx - Y[i][0], gy - Y[i][1]));
  }
  return wavg(errs, w);
}

function fitAxisModel(name, A, Y, w, xIdx, yIdx, alpha, g) {
  const [px, py] = fit(A, Y, w, xIdx, yIdx, alpha, g);
  return new AxisModel(name, xIdx, yIdx, px, py, looError(A, Y, w, xIdx, yIdx, alpha, g), g);
}

export class GazeMapper {
  constructor(cfg, screenMm) {
    this.cfg = cfg;
    this.geo = Geometry.fromConfig(cfg, screenMm);
    log.info(`gaze geometry: screen ${screenMm[0].toFixed(0)}x${screenMm[1].toFixed(0)} mm, camera HFOV ${cfg.camera_hfov_deg} deg, viewer IOD ${cfg.viewer_iod_mm} mm`);
    this.calib = [];
    this.online = [];
    this.newOnline = 0;
    this.driftN = 0;
    this.model = null;
    this.source = "default";
  }

  distanceCm(f) {
    if (!f || f.length < N_RAW || f[F_IOD] <= MIN_IOD) return null;
    return this.geo.distanceCm(f[F_IOD]);
  }

  // ---- prediction ----
  predict(f) {
    if (this.model !== null) {
      try {
        return this.model.predictAug(augment(f, this.cfg));
      } catch (e) {
        log.error("calibrated predict failed; using the default mapping", e);
        this.model = null;
        this.source = "default";
      }
    }
    return defaultMap(f, this.cfg);
  }

  // ---- fitting ----
  _dataset() {
    const rows = this.calib.map(([f, t]) => [f, t, 1.0]).concat(this.online.map(([f, t]) => [f, t, this.cfg.online_weight]));
    return [rows.map((r) => augment(r[0], this.cfg)), rows.map((r) => r[1]), rows.map((r) => r[2])];
  }

  static _errOf(predictFn, A, Y, w) {
    const e = A.map((a, i) => { const [px, py] = predictFn(a); return Math.hypot(px - Y[i][0], py - Y[i][1]); });
    return wavg(e, w);
  }

  _best(A, Y, w) {
    const n = A.length;
    let best = null;
    for (const [name, xi, yi, minN] of CANDIDATES) {
      if (n < (minN < 0 ? this.cfg.full_feature_min_samples : minN)) continue;
      let m;
      try {
        m = fitAxisModel(name, A, Y, w, xi, yi, this.cfg.ridge_alpha, this.geo);
      } catch (e) {
        log.error(`fit ${name} failed`, e);
        continue;
      }
      log.info(`  candidate ${name.padEnd(9)} LOO ${m.loo.toFixed(3)}`);
      if (best === null || m.loo < best.loo) best = m;
    }
    return best;
  }

  /** Fit on calibration points. Returns the chosen model's LOO error, or null if the default is kept. */
  setCalibration(samples) {
    this.calib = samples.map(([f, t]) => [f.slice(), [t[0], t[1]]]);
    this.online = [];
    this.newOnline = 0;
    this.driftN = 0;
    this.model = null;
    this.source = "default";
    if (this.calib.length < 4) {
      log.info(`calibration has ${this.calib.length} points (<4): using the default mapping`);
      return null;
    }
    const [A, Y, w] = this._dataset();
    const defaultErr = GazeMapper._errOf(defaultFromAug, A, Y, w);
    const dist = A.map((a) => this.geo.distanceCm(a[F_IOD]));
    log.info(`calibration: ${A.length} points, viewer at ${Math.min(...dist).toFixed(0)}-${Math.max(...dist).toFixed(0)} cm, default-mapping error ${defaultErr.toFixed(3)} screen`);
    const best = this._best(A, Y, w);
    if (best === null) return null;
    if (best.loo >= defaultErr || best.loo > this.cfg.calib_max_loo) {
      log.info(`calibration not used: best model ${best.name} LOO ${best.loo.toFixed(3)} vs default ${defaultErr.toFixed(3)} (limit ${this.cfg.calib_max_loo})`);
      return null;
    }
    this.model = best;
    this.source = `calibrated:${best.name}`;
    log.info(`calibration accepted: model ${best.name}, LOO ${best.loo.toFixed(3)} (default ${defaultErr.toFixed(3)})`);
    return best.loo;
  }

  addOnline(f, target) {
    if (this.model !== null && this.calib.length) { this._trackDrift(f, target); return; }
    this.online.push([f.slice(), target]);
    if (this.online.length > this.cfg.online_max_samples) this.online.shift();
    this.newOnline += 1;
    if (this.newOnline < this.cfg.online_refit_every) return;
    this.newOnline = 0;
    const [A, Y, w] = this._dataset();
    if (A.length < 5) return;
    const cand = this._best(A, Y, w);
    if (cand === null) return;
    const curErr = GazeMapper._errOf(this.model ? (a) => this.model.predictAug(a) : defaultFromAug, A, Y, w);
    if (cand.loo <= curErr) {
      this.model = cand;
      this.source = (this.calib.length ? "calibrated+online:" : "online:") + cand.name;
      log.info(`online refit accepted: n=${A.length} model ${cand.name} LOO ${cand.loo.toFixed(3)} (current ${curErr.toFixed(3)})`);
    } else {
      log.info(`online refit rejected: n=${A.length} LOO ${cand.loo.toFixed(3)} > current ${curErr.toFixed(3)}`);
    }
  }

  /** Calibrated: keep the calibrated eye gains and only follow slow offset drift (posture). */
  _trackDrift(f, target) {
    const m = this.model;
    const a = augment(f, this.cfg);
    const iod = iodOf(a);
    const [px, py] = m.unclamped(a);
    const lim = this.cfg.drift_max * iod;
    const b = this.cfg.drift_rate;
    [target[0] - px, target[1] - py].forEach((r, i) => { m.off[i] = clamp(m.off[i] + b * r * iod, -lim, lim); });
    this.driftN += 1;
    if (this.driftN % 5 === 0) {
      log.info(`drift correction after ${this.driftN} looks: (${(m.off[0] / iod).toFixed(3)}, ${(m.off[1] / iod).toFixed(3)}) screen at this distance`);
    }
  }

  // ---- persistence (localStorage of this browser only) ----
  save(last = false, accepted = true) {
    try {
      const data = {
        version: FORMAT_VERSION, screen_mm: this.geo.screenMm, camera_hfov_deg: this.cfg.camera_hfov_deg,
        model: this.model !== null && accepted ? this.model.toDict() : null,
        calib: this.calib.map(([f, t]) => ({ f, t, distance_cm: Math.round(this.geo.distanceCm(f[F_IOD]) * 10) / 10 })),
      };
      localStorage.setItem(last ? STORE_LAST_KEY : STORE_KEY, JSON.stringify(data));
      log.info(`saved calibration data (${last ? "last attempt" : "accepted"}) in this browser`);
    } catch (e) {
      log.error("could not save calibration", e);
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_STORE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (data.version !== FORMAT_VERSION) {
        log.info("saved calibration is from an older version; ignored");
        return false;
      }
      const [sw, sh] = data.screen_mm || [0, 0];
      if (Math.abs(sw / this.geo.screenMm[0] - 1) > 0.05 || Math.abs(sh / this.geo.screenMm[1] - 1) > 0.05
        || data.camera_hfov_deg !== this.cfg.camera_hfov_deg) {
        log.info("saved calibration was for another screen/camera setup; ignored");
        return false;
      }
      if (!data.model) return false;
      const model = AxisModel.fromDict(data.model, this.geo);
      if (model.loo > this.cfg.calib_max_loo) {
        log.info(`saved calibration ignored (LOO ${model.loo.toFixed(3)} too high)`);
        return false;
      }
      this.calib = (data.calib || []).map((d) => [d.f, d.t]);
      this.model = model;
      this.source = `saved:${model.name}`;
      log.info(`loaded saved calibration prior (model ${model.name}, ${this.calib.length} points, LOO ${model.loo.toFixed(3)})`);
      return true;
    } catch (e) {
      log.error("could not load the saved calibration", e);
      return false;
    }
  }
}

export function clearSavedCalibration() {
  try {
    for (const k of [STORE_KEY, STORE_LAST_KEY, LEGACY_STORE_KEY, LEGACY_STORE_LAST_KEY]) localStorage.removeItem(k);
  } catch (_) { /* */ }
}
