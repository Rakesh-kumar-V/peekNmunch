// Procedurally synthesised sounds (port of popcorn/audio.py): the same formulas, computed into
// Float32Arrays and played through Web Audio. No sound files. Never throws if there is no audio device.

import { log } from "./log.js";

// ---------------------------------------------------------------------------------------------
// numpy-like helpers
// ---------------------------------------------------------------------------------------------

function env(n, attack, rate) {
  const e = new Float64Array(n).fill(1.0);
  const a = Math.max(1, Math.trunc(attack * rate));
  for (let i = 0; i < Math.min(a, n); i++) e[i] = a === 1 ? 0.0 : i / (a - 1);
  return e;
}

function lowpass(x, alpha) {
  const y = new Float64Array(x.length);
  let acc = 0.0;
  for (let i = 0; i < x.length; i++) { acc += alpha * (x[i] - acc); y[i] = acc; }
  return y;
}

function fadeOut(x, rate, t = 0.006) {
  const n = Math.min(x.length, Math.trunc(t * rate));
  for (let i = 0; i < n; i++) x[x.length - n + i] *= n === 1 ? 0 : 1.0 - i / (n - 1);
  return x;
}

function hanning(m) {
  const w = new Float64Array(m);
  if (m === 1) { w[0] = 1; return w; }
  for (let i = 0; i < m; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (m - 1));
  return w;
}

function scale(x, k) { for (let i = 0; i < x.length; i++) x[i] *= k; return x; }

function norm(x, peak) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  return scale(x, peak / (m || 1.0));
}

let twr = new Float64Array(0), twi = new Float64Array(0);

/** In-place radix-2 complex FFT (re, im of power-of-two length). The twiddle factors of a stage come from the
 * same rotation recurrence as always (restarted at 1 for every block, so every block uses the same sequence);
 * they are just computed once per stage instead of once per block. The arithmetic of every butterfly is
 * unchanged, so the result is bit-for-bit the same. */
function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  if (twr.length < n >> 1) { twr = new Float64Array(n >> 1); twi = new Float64Array(n >> 1); }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = 2 * Math.PI / len * (inverse ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    let cr = 1, ci = 0;
    for (let j = 0; j < half; j++) {
      twr[j] = cr; twi[j] = ci;
      const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
    }
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; j++) {
        const a = i + j, b = a + half;
        const c = twr[j], s = twi[j];
        const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function nextPow2(n) { let p = 1; while (p < n) p <<= 1; return p; }

// ---------------------------------------------------------------------------------------------

export class Audio {
  constructor(ctx, cfg, elephant, rng) {
    this.ctx = ctx;          // AudioContext or null
    this.cfg = cfg;
    this.elephant = elephant;
    this.rng = rng;
    this.ok = !!ctx;
    this.rate = ctx ? ctx.sampleRate : 44100;
    this.sounds = {};
    if (this.ok) {
      this.master = ctx.createGain();
      this.master.gain.value = 1.0;
      this.master.connect(ctx.destination);
    }
    this._build();
  }

  _make(mono, vol = 1.0) {
    if (!this.ok) return null;
    try {
      const buf = this.ctx.createBuffer(1, mono.length, this.rate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < mono.length; i++) {
        const v = Math.max(-1, Math.min(1, mono[i]));
        ch[i] = Math.trunc(v * 32767 * 0.9) / 32768; // same headroom as the int16 conversion in Python
      }
      return { buf, vol: this.cfg.master * vol };
    } catch (e) {
      log.error("could not build a sound", e);
      return null;
    }
  }

  _t(dur) {
    const n = Math.trunc(dur * this.rate);
    const t = new Float64Array(n);
    for (let i = 0; i < n; i++) t[i] = i / this.rate;
    return t;
  }

  _noise(n) {
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = this.rng.uniform(-1, 1);
    return x;
  }

  _pop(pitch) {
    const r = this.rate;
    const t = this._t(0.16);
    const n = t.length;
    const out = new Float64Array(n);
    let ph = 0;
    const nn = Math.trunc(0.04 * r);
    const noise = lowpass(this._noise(nn), 0.25);
    const e = env(n, 0.002, r);
    for (let i = 0; i < n; i++) {
      const f = (300 + 600 * Math.exp(-t[i] / 0.03)) * pitch;
      ph += 2 * Math.PI * f / r;
      const tone = Math.sin(ph) * Math.exp(-t[i] / 0.045);
      const nz = i < nn ? noise[i] * Math.exp(-i / (0.01 * r)) : 0;
      out[i] = (0.7 * tone + 0.6 * nz) * e[i];
    }
    return scale(fadeOut(out, r), 0.8);
  }

  _munch() {
    const r = this.rate;
    const out = new Float64Array(Math.trunc(0.26 * r));
    let pos = 0;
    for (let k = 0; k < 3; k++) {
      const n = Math.trunc(0.06 * r);
      const click = lowpass(this._noise(n), 0.12);
      const e = env(n, 0.002, r);
      if (pos + n > out.length) break;
      for (let i = 0; i < n; i++) out[pos + i] += click[i] * Math.exp(-i / (0.015 * r)) * e[i] * 1.6;
      pos += Math.trunc(this.rng.uniform(0.05, 0.085) * r);
    }
    return scale(fadeOut(out, r), 0.7);
  }

  _peck() {
    const t = this._t(0.025);
    const e = env(t.length, 0.001, this.rate);
    const out = t.map((ti, i) => Math.sin(2 * Math.PI * 1200 * ti) * Math.exp(-ti / 0.006) * e[i]);
    return scale(fadeOut(out, this.rate, 0.003), 0.6);
  }

  _squeak() {
    const r = this.rate;
    const t = this._t(0.18);
    const n = t.length, tl = t[n - 1];
    const out = new Float64Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const f = 1800 + 800 * (t[i] / tl) + 60 * Math.sin(2 * Math.PI * 28 * t[i]);
      ph += 2 * Math.PI * f / r;
      out[i] = Math.sin(ph) * Math.sin(Math.PI * t[i] / tl) ** 0.7;
    }
    return scale(fadeOut(out, r), 0.35);
  }

  _coo() {
    const r = this.rate;
    const parts = [];
    for (const dur of [0.22, 0.28]) {
      const t = this._t(dur);
      const n = t.length, tl = t[n - 1];
      const p = new Float64Array(n);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const f = 300 - 40 * (t[i] / tl);
        ph += 2 * Math.PI * f / r;
        const tone = Math.sin(ph) + 0.25 * Math.sin(2 * ph) + 0.08 * Math.sin(3 * ph);
        const am = 0.75 + 0.25 * Math.sin(2 * Math.PI * 18 * t[i]);
        p[i] = tone * am * Math.sin(Math.PI * t[i] / tl) ** 1.5;
      }
      parts.push(p, new Float64Array(Math.trunc(0.03 * r)));
    }
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Float64Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return scale(fadeOut(out, r), 0.45);
  }

  _sparkle() {
    const r = this.rate;
    const notes = [1046.5, 1174.7, 1318.5, 1568.0, 1760.0, 2093.0];
    const seq = this.rng.sample(notes, 4).sort((a, b) => a - b);
    const out = new Float64Array(Math.trunc(0.55 * r));
    seq.forEach((f, i) => {
      const t = this._t(0.25);
      const e = env(t.length, 0.002, r);
      const s = Math.trunc(i * 0.08 * r);
      for (let j = 0; j < t.length && s + j < out.length; j++) {
        out[s + j] += Math.sin(2 * Math.PI * f * t[j]) * Math.exp(-t[j] / 0.06) * e[j];
      }
    });
    return scale(fadeOut(out, r), 0.35);
  }

  // ---------- elephant ----------
  /** Smooth random contour around 0 (linear interpolation between random knots). */
  _wander(n, knotsHz, amount) {
    const k = Math.max(2, Math.trunc(n / this.rate * knotsHz) + 2);
    const pts = [];
    for (let i = 0; i < k; i++) pts.push(this.rng.uniform(-1, 1));
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? 0 : i * (k - 1) / (n - 1);
      const j = Math.min(k - 2, Math.floor(x));
      const f = x - j;
      out[i] = (pts[j] + (pts[j + 1] - pts[j]) * f) * amount;
    }
    return out;
  }

  /** Filter by a spectral envelope: gaussian resonance peaks (freq, width, gain) over a floor. */
  _resonate(x, peaks, floor, lowcut) {
    const n = x.length;
    const N = nextPow2(n);
    const re = new Float64Array(N), im = new Float64Array(N);
    re.set(x);
    fft(re, im, false);
    // Bins i and N - i are the same frequency, so they get the same gain: compute it once for both.
    for (let bin = 0; bin <= N / 2; bin++) {
      const f = bin * this.rate / N;
      let g = floor;
      for (let p = 0; p < peaks.length; p++) {
        const pk = peaks[p];
        g += pk[2] * Math.exp(-0.5 * ((f - pk[0]) / pk[1]) ** 2);
      }
      g *= 1.0 / (1.0 + (lowcut / Math.max(f, 1.0)) ** 4);
      re[bin] *= g; im[bin] *= g;
      if (bin > 0 && bin < N / 2) { re[N - bin] *= g; im[N - bin] *= g; }
    }
    fft(re, im, true);
    return re.slice(0, n);
  }

  /** Short open-air reverb: one ground reflection and a diffuse noise tail (FFT convolution). */
  _room(x, wet, tail) {
    const r = this.rate;
    const m = Math.trunc(tail * r);
    let ir = this._noise(m);
    for (let i = 0; i < m; i++) ir[i] *= Math.exp(-i / (tail * 0.25 * r));
    ir = lowpass(ir, 0.5);
    let e = 0;
    for (let i = 0; i < m; i++) e += ir[i] * ir[i];
    scale(ir, 1 / (Math.sqrt(e) || 1.0));
    ir[0] = 1.0 / wet;
    const d = Math.trunc(0.028 * r);
    ir[d] += 0.35 / wet;
    const n = x.length + m;
    const N = nextPow2(n);
    const ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
    ar.set(x); br.set(ir);
    fft(ar, ai, false);
    fft(br, bi, false);
    for (let i = 0; i < N; i++) {
      const pr = ar[i] * br[i] - ai[i] * bi[i], pi = ar[i] * bi[i] + ai[i] * br[i];
      ar[i] = pr; ai[i] = pi;
    }
    fft(ar, ai, true);
    return scale(ar.slice(0, n), wet);
  }

  _trumpet(pitch) {
    const r = this.rate;
    const dur = this.rng.uniform(1.05, 1.3);
    const n = Math.trunc(dur * r);
    const w1 = this._wander(n, 7, 0.035), w2 = this._wander(n, 45, 0.012), wa = this._wander(n, 14, 0.22);
    const sub = this._wander(n, 3, 1.6), w9 = this._wander(n, 9, 0.03), bi = this._wander(n, 2.5, 1.8);
    const noise = this._noise(n);
    const src = new Float64Array(n);
    let ph = 0, ph2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / r, u = t / dur;
      const rise = 1.0 - Math.exp(-t / 0.035);
      let f = 250 + 330 * rise + 60 * Math.exp(-(((t - 0.11) / 0.04) ** 2));
      f -= 70 * u;
      f -= 160 * Math.min(1, Math.max(0, (u - 0.82) / 0.18)) ** 1.5;
      f *= pitch * (1 + w1[i] + w2[i]);
      let amp = Math.min(1, Math.max(0, t / 0.025)) * (1 - Math.min(1, Math.max(0, (u - 0.78) / 0.22))) ** 1.3;
      amp *= 1 + wa[i];
      ph += 2 * Math.PI * f / r;
      const bright = 1.5 + 5.0 * Math.min(1, Math.max(0, amp));
      let s = Math.tanh(bright * (Math.sin(ph) + 0.35)) - Math.tanh(bright * 0.35);
      s *= 1 + 0.45 * Math.min(1, Math.max(0, sub[i])) * Math.sin(ph / 2);
      const f2 = f * 1.31 * (1 + w9[i]);
      ph2 += 2 * Math.PI * f2 / r;
      s += 0.35 * Math.min(1, Math.max(0, bi[i])) * Math.tanh(3.0 * Math.sin(ph2));
      s += noise[i] * (0.25 * (0.5 + 0.5 * Math.sin(ph)) ** 4 + 0.08);
      src[i] = s * amp;
    }
    let y = this._resonate(src, [[650, 220, 1.0], [1350, 330, 1.2], [2500, 500, 0.6], [3800, 800, 0.25]], 0.05, 220);
    y = this._room(y, 0.28, 0.45);
    return fadeOut(norm(y, 0.85), r, 0.03);
  }

  _rumble() {
    const r = this.rate;
    const dur = this.rng.uniform(1.2, 1.5);
    const n = Math.trunc(dur * r);
    const w6 = this._wander(n, 6, 0.06);
    const pulses = new Float64Array(n);
    let ph = 0, mean = 0;
    for (let i = 0; i < n; i++) {
      const u = i / r / dur;
      const f = (24 + 5 * Math.sin(Math.PI * u) - 4 * u) * (1 + w6[i]);
      ph += 2 * Math.PI * f / r;
      pulses[i] = Math.max(0.0, Math.sin(ph)) ** 8;
      mean += pulses[i];
    }
    mean /= n;
    const lp = lowpass(this._noise(n), 0.1);
    const w5 = this._wander(n, 5, 0.25);
    const src = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const u = i / r / dur;
      const amp = Math.sin(Math.PI * u) ** 0.8 * (1 + w5[i]);
      src[i] = (pulses[i] - mean + 0.06 * lp[i]) * amp;
    }
    let y = this._resonate(src, [[170, 70, 1.0], [380, 140, 0.7], [850, 260, 0.18]], 0.01, 55);
    y = this._room(y, 0.2, 0.35);
    return fadeOut(norm(y, 0.7), r, 0.03);
  }

  _thud() {
    const r = this.rate;
    const t = this._t(0.16);
    const n = t.length;
    const nz = lowpass(this._noise(n), 0.08);
    const e = env(n, 0.003, r);
    const out = new Float64Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const f = 95 * Math.exp(-t[i] / 0.08) + 50;
      ph += 2 * Math.PI * f / r;
      const body = Math.sin(ph) * Math.exp(-t[i] / 0.045);
      out[i] = (body + nz[i] * Math.exp(-t[i] / 0.02) * 2.0) * e[i];
    }
    return scale(fadeOut(out, r), 0.55);
  }

  _rustle() {
    const r = this.rate;
    const n = Math.trunc(0.45 * r);
    const x = this._noise(n);
    const lp = lowpass(x, 0.3);
    const grains = new Float64Array(n);
    let pos = 0;
    while (pos < n) {
      const g = Math.trunc(this.rng.uniform(0.012, 0.03) * r);
      const amp = this.rng.uniform(0.3, 1.0);
      const h = hanning(Math.min(g, n - pos));
      for (let i = 0; i < h.length; i++) grains[pos + i] = amp * h[i];
      pos += Math.trunc(g * this.rng.uniform(0.7, 1.3));
    }
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = (x[i] - lp[i]) * grains[i] * Math.sin(Math.PI * i / n) ** 0.6;
    return scale(fadeOut(out, r), 0.5);
  }

  _chomp() {
    const r = this.rate;
    const n = Math.trunc(0.32 * r);
    const out = new Float64Array(n);
    let pos = Math.trunc(0.01 * r);
    const cnt = this.rng.randint(3, 5);
    for (let k = 0; k < cnt; k++) {
      const g = Math.trunc(this.rng.uniform(0.008, 0.02) * r);
      if (pos + g >= n) break;
      const nz = this._noise(g), h = hanning(g);
      const amp = this.rng.uniform(0.5, 1.0);
      for (let i = 0; i < g; i++) out[pos + i] += nz[i] * h[i] * amp;
      pos += Math.trunc(this.rng.uniform(0.02, 0.05) * r);
    }
    const crunch = norm(this._resonate(out, [[2600, 900, 1.0], [5200, 1400, 0.5]], 0.05, 900), 0.6);
    const sq = this._noise(n);
    for (let i = 0; i < n; i++) sq[i] *= Math.exp(-(i / r) / 0.07);
    const squelch = norm(this._resonate(sq, [[380, 160, 1.0], [900, 250, 0.4]], 0.02, 120), 0.5);
    const e = env(n, 0.003, r);
    const y = new Float64Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / r;
      ph += 2 * Math.PI * (110 * Math.exp(-t / 0.04) + 70) / r;
      const thump = Math.sin(ph) * Math.exp(-t / 0.035);
      y[i] = (crunch[i] + squelch[i] + 0.45 * thump) * e[i];
    }
    return fadeOut(norm(y, 0.6), r, 0.02);
  }

  _whoosh() {
    const r = this.rate;
    const n = Math.trunc(0.5 * r);
    const x = this._noise(n);
    const y = new Float64Array(n);
    let acc = 0.0;
    for (let i = 0; i < n; i++) {
      const alpha = 0.05 + 0.2 * (n === 1 ? 0 : i / (n - 1));
      acc += alpha * (x[i] - acc);
      y[i] = acc * Math.sin(Math.PI * i / n) ** 1.5 * 3.0;
    }
    return scale(fadeOut(y, r), 0.5);
  }

  _build() {
    try {
      const rep = (k, f) => Array.from({ length: k }, f);
      this.sounds = {
        pop: [0.9, 0.95, 1.0, 1.05, 1.1].map((p) => this._make(this._pop(p))),
        munch: rep(4, () => this._make(this._munch())),
        peck: [this._make(this._peck())],
        squeak: [this._make(this._squeak())],
        coo: [this._make(this._coo())],
        sparkle: rep(3, () => this._make(this._sparkle())),
      };
      if (this.elephant) {
        Object.assign(this.sounds, {
          trumpet: [0.95, 1.05].map((p) => this._make(this._trumpet(p))),
          rumble: [this._make(this._rumble())],
          thud: rep(3, () => this._make(this._thud(), 0.6)),
          rustle: rep(2, () => this._make(this._rustle())),
          chomp: rep(3, () => this._make(this._chomp())),
          whoosh: [this._make(this._whoosh())],
        });
      }
    } catch (e) {
      log.error("sound synthesis failed; continuing silently", e);
      this.sounds = {};
    }
  }

  play(name) {
    try {
      const variants = this.sounds[name];
      if (!this.ok || !variants || !variants.length) return;
      const s = this.rng.choice(variants);
      if (!s) return;
      if (this.ctx.state === "suspended") this.ctx.resume();
      const src = this.ctx.createBufferSource();
      src.buffer = s.buf;
      const g = this.ctx.createGain();
      g.gain.value = s.vol;
      src.connect(g);
      g.connect(this.master);
      src.start();
    } catch (e) {
      log.error("could not play " + name, e);
    }
  }
}
