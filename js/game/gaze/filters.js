// One-Euro filter, I-DT fixation detector, and the gaze validity (confidence) gate
// (port of popcorn/gaze/filters.py).

export class OneEuro {
  constructor(minCutoff, beta, dCutoff) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.reset();
  }
  static _alpha(cutoff, dt) {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }
  reset() { this.x = null; this.t = null; this.dx = [0.0, 0.0]; }
  filter(x, y, t) {
    if (this.x === null || this.t === null || t <= this.t) {
      if (this.x === null || this.t === null) { this.x = [x, y]; this.t = t; }
      return this.x;
    }
    const dt = Math.min(0.5, t - this.t);
    this.t = t;
    const ad = OneEuro._alpha(this.dCutoff, dt);
    const d = [(x - this.x[0]) / dt, (y - this.x[1]) / dt];
    this.dx = [this.dx[0] + ad * (d[0] - this.dx[0]), this.dx[1] + ad * (d[1] - this.dx[1])];
    const speed = Math.hypot(this.dx[0], this.dx[1]);
    const a = OneEuro._alpha(this.minCutoff + this.beta * speed, dt);
    this.x = [this.x[0] + a * (x - this.x[0]), this.x[1] + a * (y - this.x[1])];
    return this.x;
  }
}

/** Dispersion-threshold (I-DT) fixation detection over a sliding time window. */
export class FixationDetector {
  constructor(window, maxDispersionPx, minSamples) {
    this.window = window;
    this.maxDisp = maxDispersionPx;
    this.minSamples = minSamples;
    this.buf = [];
  }
  reset() { this.buf.length = 0; }
  add(x, y, t, features) {
    this.buf.push([t, x, y, features]);
    if (this.buf.length > 64) this.buf.shift();
    while (this.buf.length && t - this.buf[0][0] > this.window) this.buf.shift();
    if (this.buf.length < this.minSamples || t - this.buf[0][0] < this.window * 0.7) return null;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, sx = 0, sy = 0;
    for (const p of this.buf) {
      x0 = Math.min(x0, p[1]); x1 = Math.max(x1, p[1]);
      y0 = Math.min(y0, p[2]); y1 = Math.max(y1, p[2]);
      sx += p[1]; sy += p[2];
    }
    if ((x1 - x0) + (y1 - y0) > this.maxDisp) return null;
    const feats = this.buf.map((p) => p[3]).filter((f) => f);
    let mean = null;
    if (feats.length) {
      mean = new Array(feats[0].length).fill(0);
      for (const f of feats) for (let i = 0; i < f.length; i++) mean[i] += f[i];
      for (let i = 0; i < mean.length; i++) mean[i] /= feats.length;
    }
    return { x: sx / this.buf.length, y: sy / this.buf.length, t, features: mean };
  }
}

/** Tracks how long it has been since the last valid gaze sample. */
export class ConfidenceGate {
  constructor(timeout) { this.timeout = timeout; this.lastValid = -1e9; }
  markValid(t) { this.lastValid = t; }
  confident(now) { return now - this.lastValid <= this.timeout; }
}
