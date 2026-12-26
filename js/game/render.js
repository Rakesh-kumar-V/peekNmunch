// Logical surface helpers: background pre-render, depth scaling, shadow/glyph caches, character rig
// (port of popcorn/render.py). Everything is drawn on 2-D canvases in the same 1920x1080 logical space.

import { clamp, lerp, rotate, TAU } from "./mathutil.js";

export const W = 1920, H = 1080;

export const LETTER_COLORS = [
  [255, 89, 94], [255, 146, 76], [255, 202, 58], [138, 201, 38],
  [25, 196, 160], [25, 130, 196], [106, 76, 147], [240, 98, 186],
];

export const GLYPH_FONT = "LookNMunchDejaVu";

export function depthScale(y, dcfg) {
  const [a, b] = dcfg.depth_near_y_scale;
  return lerp(a, b, clamp(y / dcfg.logical_h, 0.0, 1.0));
}

export function hexRgb(h) {
  h = h.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function shade(c, f) {
  if (f >= 1.0) return c.map((v) => Math.trunc(clamp(v + (255 - v) * (f - 1.0), 0, 255)));
  return c.map((v) => Math.trunc(clamp(v * f, 0, 255)));
}

export function mix(a, b, t) {
  return [Math.trunc(lerp(a[0], b[0], t)), Math.trunc(lerp(a[1], b[1], t)), Math.trunc(lerp(a[2], b[2], t))];
}

const _css = new Map();
const _rgba = new Map();
/** CSS colour string for [r, g, b] or [r, g, b, a(0-255)]. */
export function css(c) {
  if (c.length > 3) return rgba(c, c[3]);
  const key = (c[0] << 16) | (c[1] << 8) | c[2];
  let s = _css.get(key);
  if (s === undefined) { s = `rgb(${c[0]},${c[1]},${c[2]})`; _css.set(key, s); }
  return s;
}

/** css([...c, a]) without building the array; the strings are cached (particles fade through every alpha). */
export function rgba(c, a) {
  const r = c[0], g = c[1], b = c[2];
  if (((r | g | b | a) & ~255) !== 0 || r !== (r | 0) || g !== (g | 0) || b !== (b | 0) || a !== (a | 0)) {
    return `rgba(${r},${g},${b},${a / 255})`; // not 8-bit integers: not cached
  }
  const key = (r << 24 | g << 16 | b << 8 | a) >>> 0;
  let s = _rgba.get(key);
  if (s === undefined) { s = `rgba(${r},${g},${b},${a / 255})`; _rgba.set(key, s); }
  return s;
}

export function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// ---------------------------------------------------------------------------------------------
// Sprite trimming
// ---------------------------------------------------------------------------------------------

let _bounds = null; // [x0, y0, x1, y1] grown by every draw.* call while drawnBounds() runs
function grow(x0, y0, x1, y1) {
  const b = _bounds;
  if (x0 < b[0]) b[0] = x0;
  if (y0 < b[1]) b[1] = y0;
  if (x1 > b[2]) b[2] = x1;
  if (y1 > b[3]) b[3] = y1;
}
function growPts(pts, pad) {
  for (const p of pts) grow(p[0] - pad, p[1] - pad, p[0] + pad, p[1] + pad);
}

/** Runs fn (which paints a sprite with the draw.* primitives) and returns [its result, the area it painted]:
 * [x0, y0, x1, y1], including stroke widths and a pixel of anti-aliasing. No pixels are read back. */
export function drawnBounds(fn) {
  const prev = _bounds;
  const b = _bounds = [Infinity, Infinity, -Infinity, -Infinity];
  try {
    return [fn(), b];
  } finally {
    _bounds = prev;
  }
}

/** The painted area of a w x h sprite after scaling it by `scale`, as an integer box [x, y, w, h] grown by
 * `margin` (for smoothing filters) and aligned to `align` (so the image's mipmap levels line up the same way). */
export function spriteBox(b, scale, w, h, margin = 0, align = 1) {
  if (!(b[2] >= b[0])) return [0, 0, w, h];
  const x0 = Math.max(0, Math.floor((Math.floor(b[0] * scale) - margin) / align) * align);
  const y0 = Math.max(0, Math.floor((Math.floor(b[1] * scale) - margin) / align) * align);
  const x1 = Math.min(w, Math.ceil((Math.ceil(b[2] * scale) + margin) / align) * align);
  const y1 = Math.min(h, Math.ceil((Math.ceil(b[3] * scale) + margin) / align) * align);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, w, h];
}

/** A copy of the box [x, y, w, h] of a canvas. Drawing an image costs per pixel even where it is fully
 * transparent, so sprites with wide transparent margins are drawn from a trimmed copy, offset by the box origin. */
export function cropCanvas(cv, box) {
  if (box[0] === 0 && box[1] === 0 && box[2] === cv.width && box[3] === cv.height) return cv;
  const out = makeCanvas(box[2], box[3]);
  out.getContext("2d").drawImage(cv, -box[0], -box[1]);
  return out;
}

// ---------------------------------------------------------------------------------------------
// pygame.draw-like primitives
// ---------------------------------------------------------------------------------------------

export const draw = {
  rect(ctx, col, x, y, w, h) {
    if (_bounds !== null) grow(x - 1, y - 1, x + w + 1, y + h + 1);
    ctx.fillStyle = css(col);
    ctx.fillRect(x, y, w, h);
  },
  circle(ctx, col, cx, cy, r, width = 0) {
    if (r <= 0) return;
    if (_bounds !== null) grow(cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1);
    ctx.beginPath();
    if (width > 0) {
      const rr = Math.max(0.5, r - width / 2);
      ctx.arc(cx, cy, rr, 0, TAU);
      ctx.lineWidth = Math.min(width, r * 2);
      ctx.strokeStyle = css(col);
      ctx.stroke();
    } else {
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.fillStyle = css(col);
      ctx.fill();
    }
  },
  /** Ellipse inscribed in the rect (x, y, w, h), like pygame.draw.ellipse. */
  ellipse(ctx, col, x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    if (_bounds !== null) grow(x - 1, y - 1, x + w + 1, y + h + 1);
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, TAU);
    ctx.fillStyle = css(col);
    ctx.fill();
  },
  polygon(ctx, col, pts, width = 0) {
    if (pts.length < 2) return;
    if (_bounds !== null) growPts(pts, (width > 0 ? width / 2 : 0) + 1);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (width > 0) {
      ctx.lineWidth = width;
      ctx.lineJoin = "round";
      ctx.strokeStyle = css(col);
      ctx.stroke();
    } else {
      ctx.fillStyle = css(col);
      ctx.fill();
    }
  },
  line(ctx, col, a, b, width = 1) {
    ctx.beginPath();
    let ax = a[0], ay = a[1], bx = b[0], by = b[1];
    if (width % 2 === 1) { // crisp 1-px rows/columns, as pygame draws them
      if (ay === by) { ay += 0.5; by += 0.5; }
      if (ax === bx) { ax += 0.5; bx += 0.5; }
    }
    if (_bounds !== null) {
      const pad = width / 2 + 1;
      grow(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad);
    }
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineWidth = width;
    ctx.lineCap = "butt";
    ctx.strokeStyle = css(col);
    ctx.stroke();
  },
  lines(ctx, col, closed, pts, width = 1) {
    if (pts.length < 2) return;
    if (_bounds !== null) growPts(pts, width / 2 + 1);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (closed) ctx.closePath();
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";
    ctx.strokeStyle = css(col);
    ctx.stroke();
  },
};

// ---------------------------------------------------------------------------------------------
// Backgrounds
// ---------------------------------------------------------------------------------------------

function linspace(a, b, n, i) { return n === 1 ? a : a + (b - a) * i / (n - 1); }

/** Darken the edges and lighten/haze the top so the floor reads as receding. */
export function vignetteAndDepth(canvas, farTint, strength) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const vx = new Float64Array(w);
  for (let x = 0; x < w; x++) { const xs = linspace(-1, 1, w, x) * 0.85; vx[x] = xs * xs; }
  // In the clear middle (k = 0) the vignette factor is exactly 1, so a channel value v only gets the row's depth
  // haze: a 256-entry table per row, from the same expression, replaces Math.pow and the per-channel math there.
  const lut = new Uint8Array(256);
  for (let y = 0; y < h; y++) {
    const ys = linspace(-1, 1, h, y);
    const yy = ys * ys;
    const dd = 1.0 - linspace(0, 1, h, y);
    const depth = dd * dd * farTint;
    let lutReady = false;
    let p = y * w * 4;
    for (let x = 0; x < w; x++, p += 4) {
      const dist = Math.sqrt(vx[x] + yy);
      const k = clamp(dist - 0.55, 0.0, 1.0);
      if (k === 0) {
        if (!lutReady) {
          for (let v = 0; v < 256; v++) {
            let f = v * 1.0;
            f = f + (255.0 - f) * depth;
            lut[v] = Math.trunc(clamp(f, 0, 255));
          }
          lutReady = true;
        }
        d[p] = lut[d[p]];
        d[p + 1] = lut[d[p + 1]];
        d[p + 2] = lut[d[p + 2]];
        continue;
      }
      const vig = 1.0 - strength * Math.pow(k, 1.6);
      for (let c = 0; c < 3; c++) {
        let f = d[p + c] * vig;
        f = f + (255.0 - f) * depth;
        d[p + c] = Math.trunc(clamp(f, 0, 255));
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function buildKitchenFloor(rng) {
  const surf = makeCanvas(W, H);
  const ctx = surf.getContext("2d");
  const wallH = 96;
  for (let y = 0; y < wallH; y++) draw.rect(ctx, mix([250, 236, 214], [242, 222, 196], y / wallH), 0, y, W, 1);
  for (let x = 0; x < W; x += 64) {
    for (let y = 18; y < wallH - 26; y += 34) {
      draw.circle(ctx, [246, 214, 196], x + (Math.floor(y / 34) % 2) * 32, y, 5);
    }
  }
  draw.rect(ctx, [226, 196, 160], 0, wallH - 22, W, 22);
  draw.rect(ctx, [204, 168, 128], 0, wallH - 4, W, 4);
  let y = wallH;
  const baseCols = [[214, 164, 112], [206, 154, 102], [222, 172, 120], [200, 150, 98]];
  while (y < H) {
    const ds = lerp(0.80, 1.10, y / H);
    const ph = 54 * ds;
    const y0 = Math.trunc(y), y1 = Math.trunc(Math.min(H, y + ph));
    let x = -rng.uniform(0, 300);
    while (x < W) {
      const plen = rng.uniform(360, 620) * ds;
      const col = shade(rng.choice(baseCols), rng.uniform(0.95, 1.05));
      draw.rect(ctx, col, Math.trunc(x), y0, Math.trunc(plen) + 1, y1 - y0);
      for (let g = 0; g < 3; g++) {
        const gy = rng.uniform(y0 + 4, y1 - 4);
        const amp = rng.uniform(0.6, 2.0);
        const freq = rng.uniform(0.01, 0.03);
        const ph0 = rng.uniform(0, 6.28);
        const pts = [];
        for (let px = Math.trunc(x); px < Math.trunc(x + plen); px += 12) pts.push([px, gy + amp * Math.sin(px * freq + ph0)]);
        if (pts.length > 1) draw.lines(ctx, shade(col, 0.93), false, pts, 1);
      }
      draw.line(ctx, shade(col, 0.8), [Math.trunc(x), y0 + 2], [Math.trunc(x), y1 - 2], 2);
      x += plen;
    }
    draw.line(ctx, [170, 120, 80], [0, y1 - 1], [W, y1 - 1], 2);
    draw.line(ctx, [232, 190, 140], [0, y0], [W, y0], 1);
    y += ph;
  }
  vignetteAndDepth(surf, 0.22, 0.45);
  return surf;
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  let j = poly.length - 1;
  for (let i = 0; i < poly.length; i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi) inside = !inside;
    j = i;
  }
  return inside;
}

export function buildPark(rng) {
  const surf = makeCanvas(W, H);
  const ctx = surf.getContext("2d");
  const hedgeH = 100;
  for (let y = 0; y < H; y++) draw.rect(ctx, mix([176, 214, 140], [120, 184, 96], y / H), 0, y, W, 1);
  for (let x = -40; x < W + 80; x += 70) {
    const r = rng.randint(55, 85);
    draw.circle(ctx, [96, 150, 88], x, hedgeH - 30 + rng.randint(-10, 10), r);
  }
  for (let x = -20; x < W + 80; x += 90) {
    const r = rng.randint(30, 50);
    draw.circle(ctx, [116, 170, 100], x, hedgeH - 50 + rng.randint(-8, 8), r);
  }
  const ptsL = [], ptsR = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const yy = lerp(hedgeH + 10, H + 20, t);
    const cx = W * 0.52 + 260 * Math.sin(t * 3.0 + 0.6) * (0.4 + t);
    const half = lerp(90, 330, t);
    ptsL.push([cx - half, yy]);
    ptsR.push([cx + half, yy]);
  }
  const path = ptsL.concat(ptsR.slice().reverse());
  draw.polygon(ctx, [176, 150, 112], path.map(([x, y]) => [x, y + 6]));
  draw.polygon(ctx, [228, 206, 166], path);
  for (let n = 0; n < 260; n++) {
    const t = rng.random();
    const i = Math.min(39, Math.trunc(t * 40));
    const [lx, ly] = ptsL[i], [rx] = ptsR[i];
    const px = rng.uniform(lx + 10, rx - 10);
    const ds = lerp(0.8, 1.1, ly / H);
    draw.ellipse(ctx, rng.choice([[212, 188, 148], [240, 222, 188], [200, 176, 136]]), px, ly, 10 * ds, 6 * ds);
  }
  for (let n = 0; n < 900; n++) {
    const yy = hedgeH + (H - hedgeH) * Math.sqrt(rng.random());
    const xx = rng.uniform(0, W);
    if (pointInPoly(xx, yy, path)) continue;
    const ds = lerp(0.8, 1.1, yy / H);
    const col = rng.choice([[96, 160, 80], [110, 176, 86], [86, 146, 72]]);
    for (const k of [-1, 0, 1]) {
      draw.line(ctx, col, [xx + k * 4 * ds, yy], [xx + k * 7 * ds, yy - rng.uniform(8, 16) * ds], 2);
    }
    if (rng.random() < 0.06) {
      const fc = rng.choice([[255, 255, 255], [255, 230, 120], [255, 190, 210]]);
      for (let a = 0; a < 5; a++) {
        const [ox, oy] = rotate(4 * ds, 0, a * 1.2566);
        draw.circle(ctx, fc, xx + ox, yy - 12 * ds + oy, 3 * ds);
      }
      draw.circle(ctx, [255, 200, 60], xx, yy - 12 * ds, 2 * ds);
    }
  }
  vignetteAndDepth(surf, 0.20, 0.45);
  return surf;
}

// ---------------------------------------------------------------------------------------------
// Caches
// ---------------------------------------------------------------------------------------------

/** Soft elliptical shadows. In pygame, every nested ellipse writes the same RGBA (60, 40, 20, 22) to a
 * per-pixel-alpha surface (pygame.draw does not blend), so the shadow is one flat ellipse at alpha 22,
 * multiplied by the surface alpha. Drawn directly here. */
export class ShadowCache {
  draw(ctx, x, y, w, h, alpha = 255) {
    if (w < 2 || h < 2) return;
    const kw = Math.max(2, Math.floor(Math.trunc(w) / 4) * 4);
    const kh = Math.max(2, Math.floor(Math.trunc(h) / 2) * 2);
    ctx.globalAlpha = (22 / 255) * (alpha / 255);
    draw.ellipse(ctx, [60, 40, 20], x - kw / 2, y - kh / 2, kw, kh);
    ctx.globalAlpha = 1;
  }
}

/** Big outlined letter renders, cached per (letter, colour). */
export class GlyphCache {
  constructor(px) {
    this.px = px;
    this.font = `bold ${px}px ${GLYPH_FONT}, "DejaVu Sans", "Verdana", sans-serif`;
    this.cache = new Map();
  }
  get(letter, color) {
    const key = letter + css(color);
    let s = this.cache.get(key);
    if (s === undefined) {
      const m0 = makeCanvas(1, 1).getContext("2d");
      m0.font = this.font;
      const m = m0.measureText(letter);
      const asc = m.fontBoundingBoxAscent ?? this.px * 0.928;
      const desc = m.fontBoundingBoxDescent ?? this.px * 0.236;
      const fw = Math.ceil(m.width), fh = Math.ceil(asc + desc);
      const o = Math.max(4, Math.floor(this.px / 26));
      s = makeCanvas(fw + 2 * o, fh + 2 * o);
      const ctx = s.getContext("2d");
      ctx.font = this.font;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = css([74, 52, 38]);
      for (let k = 0; k < 16; k++) {
        const a = k * TAU / 16;
        ctx.fillText(letter, o + o * Math.cos(a), o + o * Math.sin(a) + asc);
      }
      ctx.fillStyle = css(color);
      ctx.fillText(letter, o, o + asc);
      this.cache.set(key, s);
    }
    return s;
  }
}

/** A glowing red laser dot with a white-hot core (built once). pygame writes each ring's RGBA without
 * blending, so the rings are drawn as non-overlapping annuli to get the same stepped glow. */
export function laserSprite(r) {
  const size = r * 4;
  const s = makeCanvas(size, size);
  const ctx = s.getContext("2d");
  const c = size / 2;
  for (let i = 12; i >= 1; i--) {
    const rr = r * 2 * i / 12;
    const inner = r * 2 * (i - 1) / 12;
    const a = Math.trunc(10 + 120 * (1 - i / 12) ** 2);
    ctx.beginPath();
    ctx.arc(c, c, rr, 0, TAU);
    if (inner > 0) ctx.arc(c, c, inner, 0, TAU, true);
    ctx.fillStyle = css([255, 30, 30, a]);
    ctx.fill("evenodd");
  }
  draw.circle(ctx, [255, 40, 40], c, c, r * 0.55);
  draw.circle(ctx, [255, 200, 200], c, c, r * 0.3);
  return s;
}

function smoothscale(src, w, h) {
  const out = makeCanvas(w, h);
  const ctx = out.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  return out;
}

/** Cache key for a sprite: a number (no string building per particle per frame) for 8-bit colours. */
function spriteKey(kind, size, c) {
  const r = c[0], g = c[1], b = c[2];
  if (((r | g | b) & ~255) === 0 && r === (r | 0) && g === (g | 0) && b === (b | 0) && size === (size | 0) && size < 1 << 20) {
    return ((size * 2 + kind) * 16777216) + (r << 16 | g << 8 | b);
  }
  return (kind ? "s" : "h") + size + css(c);
}

/** Small pre-rendered sprites (heart, sparkle star) scaled to a few sizes. */
export class SpriteCache {
  constructor(ss) {
    this.ss = ss;
    this.cache = new Map();
  }
  heart(size, color = [255, 92, 130]) {
    size = Math.max(6, Math.floor(size / 2) * 2);
    const key = spriteKey(0, size, color);
    let s = this.cache.get(key);
    if (s === undefined) {
      const big = size * 2;
      const b = makeCanvas(big + 8, big + 8);
      const ctx = b.getContext("2d");
      const ol = [74, 52, 38];
      for (const [grow, col] of [[5, ol], [0, color]]) {
        const r = big * 0.27 + grow;
        draw.circle(ctx, col, 4 + big * 0.29, 4 + big * 0.34, r);
        draw.circle(ctx, col, 4 + big * 0.71, 4 + big * 0.34, r);
        draw.polygon(ctx, col, [[4 + big * 0.04 - grow * 0.6, 4 + big * 0.42],
          [4 + big * 0.96 + grow * 0.6, 4 + big * 0.42], [4 + big * 0.5, 4 + big * 0.95 + grow]]);
      }
      draw.circle(ctx, [255, 200, 215], 4 + big * 0.3, 4 + big * 0.3, big * 0.08);
      s = smoothscale(b, size + 4, size + 4);
      this.cache.set(key, s);
    }
    return s;
  }
  star(size, color) {
    size = Math.max(6, Math.floor(size / 2) * 2);
    const key = spriteKey(1, size, color);
    let s = this.cache.get(key);
    if (s === undefined) {
      const big = size * 2;
      const b = makeCanvas(big, big);
      const ctx = b.getContext("2d");
      const c = big / 2;
      const pts = [];
      for (let i = 0; i < 8; i++) {
        const r = c * (i % 2 === 0 ? 1.0 : 0.32);
        const a = i * Math.PI / 4 - Math.PI / 2;
        pts.push([c + r * Math.cos(a), c + r * Math.sin(a)]);
      }
      draw.polygon(ctx, color, pts);
      draw.circle(ctx, [255, 255, 255], c, c, big * 0.12);
      s = smoothscale(b, size, size);
      this.cache.set(key, s);
    }
    return s;
  }
}

// ---------------------------------------------------------------------------------------------
// Character rig
// ---------------------------------------------------------------------------------------------

const _UNIT = new Map();
function unit(n) {
  let t = _UNIT.get(n);
  if (t === undefined) {
    const cs = [], sn = [];
    for (let i = 0; i < n; i++) { cs.push(Math.cos(i * TAU / n)); sn.push(Math.sin(i * TAU / n)); }
    t = [cs, sn];
    _UNIT.set(n, t);
  }
  return t;
}

/** Draws a character in local coordinates (facing right, origin on the floor under the body, y up is
 * negative). Points are computed in "scratch" coordinates (supersampled by ss, exactly as in the Python
 * rig); the canvas transform maps scratch coordinates back to the screen, and canvas anti-aliasing does
 * the job of the 2x supersample + smoothscale. */
export class Rig {
  constructor(w, h, origin, ss, outlinePx, outlineColor) {
    this.w = w; this.h = h; this.ss = ss;
    this.ox = origin[0] * ss; this.oy = origin[1] * ss;
    this.origin = origin;
    this.o = outlinePx;
    this.OL = outlineColor;
    this.ctx = null;
    this.setPose();
  }

  setPose(depth = 1.0, sx = 1.0, sy = 1.0, flip = 1.0, rot = 0.0, pivot = [0.0, 0.0], lift = 0.0, hop = 0.0) {
    this.k = depth * this.ss;
    this.sx = sx; this.sy = sy; this.flip = flip;
    this.rot = rot; this.pivot = pivot; this.lift = lift; this.hop = hop;
    this._c = Math.cos(rot); this._s = Math.sin(rot);
    this._ax = sx * flip * this.k;
    this._ay = sy * this.k;
  }

  /** Start drawing onto ctx with the body origin at world (x, y). */
  begin(ctx, x, y) {
    this.ctx = ctx;
    ctx.save();
    ctx.setTransform(1 / this.ss, 0, 0, 1 / this.ss, x - this.origin[0], y - this.origin[1]);
  }
  finish() {
    this.ctx.restore();
    this.ctx = null;
  }

  // -- transforms --
  /** rot=true: a body point (rotates with the body and bobs). rot=false: a ground point (feet). */
  pt(x, y, rot = true) {
    if (rot) {
      if (this.rot) {
        const [px, py] = this.pivot;
        const dx = x - px, dy = y - py;
        x = px + dx * this._c - dy * this._s;
        y = py + dx * this._s + dy * this._c;
      }
      y += this.lift;
    }
    y += this.hop;
    return [this.ox + x * this._ax, this.oy + y * this._ay];
  }
  localRotated(x, y) {
    if (!this.rot) return [x, y];
    const [px, py] = this.pivot;
    const dx = x - px, dy = y - py;
    return [px + dx * this._c - dy * this._s, py + dx * this._s + dy * this._c];
  }
  worldToScratch(dx, dy) { return [this.ox + dx * this.ss, this.oy + dy * this.ss]; }
  scratchToWorld(sx, sy) { return [(sx - this.ox) / this.ss, (sy - this.oy) / this.ss]; }

  // -- raw drawing (scratch coordinates) --
  circleS(color, c, r) {
    if (!this.ctx || r <= 0) return;
    draw.circle(this.ctx, color, c[0], c[1], r);
  }
  linesS(color, pts, width) {
    if (!this.ctx) return;
    draw.lines(this.ctx, color, false, pts, width);
  }
  blitS(img, x, y, w, h) {
    if (!this.ctx) return;
    this.ctx.drawImage(img, x, y, w, h);
  }
  polygonS(color, pts) {
    if (!this.ctx) return;
    draw.polygon(this.ctx, color, pts);
  }

  // -- primitives (local units) --
  ell(cx, cy, rx, ry, color, ang = 0.0, grow = 0.0, n = 28, rot = true) {
    rx += grow; ry += grow;
    if (rx <= 0 || ry <= 0 || !this.ctx) return;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let m00 = rx * ca, m01 = -ry * sa, m10 = rx * sa, m11 = ry * ca;
    if (rot && this.rot) {
      const c = this._c, s_ = this._s;
      [m00, m01, m10, m11] = [c * m00 - s_ * m10, c * m01 - s_ * m11, s_ * m00 + c * m10, s_ * m01 + c * m11];
    }
    const [bx, by] = this.pt(cx, cy, rot);
    const ax = this._ax, ay = this._ay;
    m00 *= ax; m01 *= ax; m10 *= ay; m11 *= ay;
    const [cs, sn] = unit(n);
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const u = cs[i], v = sn[i];
      const x = bx + m00 * u + m01 * v, y = by + m10 * u + m11 * v;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = css(color);
    ctx.fill();
  }

  ellOl(cx, cy, rx, ry, color, ang = 0.0, rot = true, n = 28) {
    this.ell(cx, cy, rx, ry, this.OL, ang, this.o, n, rot);
    this.ell(cx, cy, rx, ry, color, ang, 0.0, n, rot);
  }

  poly(ptsLocal, color, rot = true) {
    this.polygonS(color, ptsLocal.map(([x, y]) => this.pt(x, y, rot)));
  }

  /** Thick round-capped line, width in local units. */
  stroke(x0, y0, x1, y1, width, color, rot = true) {
    const a = this.pt(x0, y0, rot), b = this.pt(x1, y1, rot);
    this.strokeS(a, b, width * this.k * 0.5 * (Math.abs(this.sx * this.flip) * 0.5 + 0.5), color);
  }

  /** Round-capped thick line in scratch coordinates, radius r in scratch px. */
  strokeS(a, b, r, color) {
    const ctx = this.ctx;
    if (!ctx || r <= 0) return;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineWidth = 2 * r;
    ctx.lineCap = "round";
    ctx.strokeStyle = css(color);
    ctx.stroke();
  }

  /** Tapered polyline in scratch coordinates (radius r0 at the start, r1 at the end). */
  taperS(pts, r0, r1, color) {
    const n = pts.length;
    if (n < 2 || !this.ctx) return;
    const left = [], right = [];
    for (let i = 0; i < n; i++) {
      const [ax, ay] = pts[Math.max(0, i - 1)];
      const [bx, by] = pts[Math.min(n - 1, i + 1)];
      const dx = bx - ax, dy = by - ay;
      const d = Math.hypot(dx, dy) || 1.0;
      const r = lerp(r0, r1, i / (n - 1));
      const nx = -dy / d * r, ny = dx / d * r;
      left.push([pts[i][0] + nx, pts[i][1] + ny]);
      right.push([pts[i][0] - nx, pts[i][1] - ny]);
    }
    this.polygonS(color, left.concat(right.reverse()));
    this.circleS(color, pts[0], r0);
    this.circleS(color, pts[n - 1], Math.max(1.0, r1));
  }
}
