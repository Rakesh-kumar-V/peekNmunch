// A port of CPython's `random.Random` (Mersenne Twister MT19937 + the same seeding and the same
// random/uniform/randint/randrange/choice/choices algorithms). The painted backgrounds are generated with
// `Random(7)` in the Python game; using the exact same number stream makes them come out identical.

const N = 624, M = 397;

export class PyRandom {
  /** seed: a non-negative integer (as in Python), or undefined for a random seed. */
  constructor(seed) {
    this.mt = new Uint32Array(N);
    this.mti = N + 1;
    this.seed(seed);
  }

  seed(seed) {
    let key;
    if (seed === undefined || seed === null) {
      key = new Uint32Array(4);
      crypto.getRandomValues(key);
      key = Array.from(key);
    } else {
      // Python: abs(int) split into 32-bit words, least significant first.
      let n = BigInt(Math.abs(Math.trunc(seed)));
      key = [];
      while (n > 0n) { key.push(Number(n & 0xffffffffn)); n >>= 32n; }
      if (key.length === 0) key = [0];
    }
    this._initByArray(key);
  }

  _initGenrand(s) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < N; i++) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
    }
    this.mti = N;
  }

  _initByArray(key) {
    const mt = this.mt;
    this._initGenrand(19650218);
    let i = 1, j = 0;
    const len = key.length;
    for (let k = Math.max(N, len); k; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0;
      i++; j++;
      if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
      if (j >= len) j = 0;
    }
    for (let k = N - 1; k; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
      i++;
      if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
    }
    mt[0] = 0x80000000;
  }

  _genrand() {
    const mt = this.mt;
    let y;
    if (this.mti >= N) {
      let kk = 0;
      for (; kk < N - M; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff);
        mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      for (; kk < N - 1; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff);
        mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      y = (mt[N - 1] & 0x80000000) | (mt[0] & 0x7fffffff);
      mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      this.mti = 0;
    }
    y = mt[this.mti++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  random() {
    const a = this._genrand() >>> 5, b = this._genrand() >>> 6;
    return (a * 67108864.0 + b) * (1.0 / 9007199254740992.0);
  }

  getrandbits(k) {
    if (k <= 32) return this._genrand() >>> (32 - k);
    throw new Error("getrandbits > 32 not needed");
  }

  _randbelow(n) {
    if (n <= 0) return 0;
    const k = Math.floor(Math.log2(n)) + 1; // n.bit_length()
    let r = this.getrandbits(k);
    while (r >= n) r = this.getrandbits(k);
    return r;
  }

  uniform(a, b) { return a + (b - a) * this.random(); }
  randrange(start, stop) {
    if (stop === undefined) return this._randbelow(start);
    return start + this._randbelow(stop - start);
  }
  randint(a, b) { return a + this._randbelow(b - a + 1); }
  choice(seq) { return seq[this._randbelow(seq.length)]; }

  /** Python random.choices(population, weights)[0] */
  choiceWeighted(population, weights) {
    const cum = [];
    let acc = 0;
    for (const w of weights) { acc += w; cum.push(acc); }
    const total = cum[cum.length - 1];
    const x = this.random() * total;
    // bisect_right(cum, x, 0, hi=n-1)
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (x < cum[mid]) hi = mid; else lo = mid + 1;
    }
    return population[lo];
  }

  /** random.sample(seq, k): k distinct items (order random). */
  sample(seq, k) {
    const pool = seq.slice();
    const out = [];
    for (let i = 0; i < k; i++) {
      const j = this._randbelow(pool.length);
      out.push(pool[j]);
      pool.splice(j, 1);
    }
    return out;
  }
}
