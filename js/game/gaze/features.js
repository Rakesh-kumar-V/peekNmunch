// Landmarks + blendshapes + head pose -> gaze feature vector (port of popcorn/gaze/features.py).
// Runs inside the tracker worker.

export const EYE_A = { c1: 33, c2: 133, up: 159, lo: 145 };   // subject's right eye
export const EYE_B = { c1: 362, c2: 263, up: 386, lo: 374 };  // subject's left eye
export const IRIS_A = 468, IRIS_B = 473;

let swapLogged = false;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** [h_ratio, v_ratio, width, lid_gap_ratio] for one eye in pixel coordinates. */
function eye(px, idx, iris) {
  const c1 = px[idx.c1], c2 = px[idx.c2];
  const [a, b] = c1[0] <= c2[0] ? [c1, c2] : [c2, c1];
  const axis = sub(b, a);
  const wsq = dot(axis, axis);
  const width = wsq > 0 ? Math.sqrt(wsq) : 1e-6;
  const h = wsq > 0 ? dot(sub(iris, a), axis) / wsq : 0.5;
  const up = px[idx.up], lo = px[idx.lo];
  const gap = lo[1] - up[1];
  const v = Math.abs(gap) > 1e-3 ? (iris[1] - up[1]) / gap : 0.5;
  return [h, v, width, gap / width];
}

/** Midpoint between the two eyes (pixels) and the inter-ocular distance (pixels, not yaw-corrected). */
export function eyeGeometry(px) {
  const ea = mid(px[EYE_A.c1], px[EYE_A.c2]);
  const eb = mid(px[EYE_B.c1], px[EYE_B.c2]);
  return [mid(ea, eb), dist(ea, eb)];
}

/** px: landmark pixel coordinates in the mirrored frame. R: (r, c) => rotation matrix entry, or null.
 * iodFrac: smoothed, yaw-corrected inter-ocular distance / frame width. */
export function compute(px, blend, R, frameW, frameH, iodFrac, cfg, warn) {
  let ia = px[IRIS_A], ib = px[IRIS_B];
  const midA = mid(px[EYE_A.c1], px[EYE_A.c2]);
  const swapped = dist(ia, midA) > dist(ib, midA);
  if (swapped) {
    [ia, ib] = [ib, ia];
    if (!swapLogged) { swapLogged = true; warn && warn("iris landmarks 468/473 appear swapped; swapping"); }
  }
  const [ha, va, wa, ga] = eye(px, EYE_A, ia);
  const [hb, vb, wb, gb] = eye(px, EYE_B, ib);
  const wsum = wa + wb;
  const h = (ha * wa + hb * wb) / wsum;
  const v = (va * wa + vb * wb) / wsum;
  const lidGap = Math.min(ga, gb);

  let yaw = 0.0, pitch = 0.0;
  if (R) {
    yaw = Math.atan2(R(0, 2), R(2, 2)) * cfg.yaw_sign;
    pitch = Math.asin(Math.max(-1.0, Math.min(1.0, -R(1, 2)))) * cfg.pitch_sign;
  }
  const g = (k) => blend[k] ?? 0;
  let lookH = (g("eyeLookOutLeft") + g("eyeLookInRight") - g("eyeLookInLeft") - g("eyeLookOutRight")) / 2;
  lookH *= cfg.look_h_sign;
  let lookV = (g("eyeLookUpLeft") + g("eyeLookUpRight")) / 2 - (g("eyeLookDownLeft") + g("eyeLookDownRight")) / 2;
  lookV *= cfg.look_v_sign;
  const blink = Math.max(g("eyeBlinkLeft"), g("eyeBlinkRight"));
  const eyesOpen = blink <= cfg.blink_threshold && lidGap >= cfg.lid_gap_min;

  const [m] = eyeGeometry(px);
  const vec = [h - 0.5, v - 0.5, yaw, pitch, lookH, lookV, m[0] / frameW - 0.5, m[1] / frameH - 0.5, iodFrac, frameH / frameW];
  return { vec, h, v, yaw, pitch, lookH, lookV, blink, lidGap, eyesOpen, irisSwapped: swapped };
}
