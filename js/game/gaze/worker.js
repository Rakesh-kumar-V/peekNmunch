// Face tracker worker (port of popcorn/gaze/tracker.py): MediaPipe FaceLandmarker (Tasks API, VIDEO mode)
// -> gaze sample, with the closest-face lock. Runs in a module Web Worker so the game loop stays smooth,
// like the camera thread in the Python game.
//
// Privacy: frames arrive as ImageBitmaps, are processed in memory and closed immediately. The MediaPipe
// code, its WASM and the model are all loaded from this site's own folder; nothing is sent anywhere.

import { FilesetResolver, FaceLandmarker } from "../../../vendor/mediapipe/vision_bundle.mjs";
import { compute, eyeGeometry, EYE_A, EYE_B, IRIS_A, IRIS_B } from "./features.js";

let landmarker = null;
let cfg = null;
let lock = null;
let lastTs = 0;
let frameId = 0;
let iodS = 0.0;
let iodCenter = null;
let canvas = null, ctx2d = null;
let debug = false;

const post = (m) => self.postMessage(m);
const warn = (msg) => post({ type: "log", level: "warn", msg });
const info = (msg) => post({ type: "log", level: "info", msg });

/** Lock onto the closest face (largest inter-ocular distance) and keep it. */
class FaceLock {
  constructor(c) { this.cfg = c; this.center = null; this.iod = 0.0; this.lastSeen = -1e9; this.challengerSince = null; }
  update(faces, now) {
    faces = faces.filter((f) => f.iod >= this.cfg.min_iod_frac);
    if (this.center !== null && now - this.lastSeen > this.cfg.lost_timeout) {
      info("face lock lost");
      this.center = null;
      this.challengerSince = null;
    }
    if (!faces.length) return null;
    if (this.center === null) {
      const best = faces.reduce((a, b) => (b.iod > a.iod ? b : a));
      info(`face lock acquired (IOD ${best.iod.toFixed(3)} of frame width)`);
      return this._take(best, now);
    }
    const [cx, cy] = this.center;
    const d = (f) => Math.hypot(f.center[0] - cx, f.center[1] - cy);
    const cur = faces.reduce((a, b) => (d(b) < d(a) ? b : a));
    if (d(cur) > 0.25) return null;
    const bigger = faces.filter((f) => f !== cur && f.iod > this.cfg.switch_ratio * cur.iod);
    if (bigger.length) {
      if (this.challengerSince === null) this.challengerSince = now;
      else if (now - this.challengerSince > this.cfg.switch_hold) {
        const nw = bigger.reduce((a, b) => (b.iod > a.iod ? b : a));
        info(`face lock switched to a closer face (IOD ${nw.iod.toFixed(3)} vs ${cur.iod.toFixed(3)})`);
        this.challengerSince = null;
        return this._take(nw, now);
      }
    } else {
      this.challengerSince = null;
    }
    return this._take(cur, now);
  }
  _take(f, now) { this.center = f.center; this.iod = f.iod; this.lastSeen = now; return f; }
}

/** Rotation accessor R(r, c) for MediaPipe's 4x4 transformation matrix. The data layout is detected from
 * where the translation sits (column-major puts it at 12..14). */
function rotationOf(m) {
  if (!m || !m.data || m.data.length < 16) return null;
  const d = m.data;
  const colMajor = Math.abs(d[12]) + Math.abs(d[13]) + Math.abs(d[14]) >= Math.abs(d[3]) + Math.abs(d[7]) + Math.abs(d[11]);
  return colMajor ? (r, c) => d[c * 4 + r] : (r, c) => d[r * 4 + c];
}

/** Yaw-corrected, lightly smoothed inter-ocular distance (fraction of frame width). */
function distance(face, R) {
  let iod = face.iod;
  if (R) {
    const c = Math.abs(Math.cos(Math.atan2(R(0, 2), R(2, 2))));
    iod /= Math.max(0.5, c);
  }
  const a = cfg.gaze.distance_smooth;
  if (iodCenter === null || iodS <= 0 || Math.abs(iod / iodS - 1.0) > 0.35
    || Math.hypot(face.center[0] - iodCenter[0], face.center[1] - iodCenter[1]) > 0.25) {
    iodS = iod;
  } else {
    iodS += a * (iod - iodS);
  }
  iodCenter = face.center;
  return iodS;
}

async function init(msg) {
  cfg = msg.cfg;
  debug = msg.debug;
  lock = new FaceLock(cfg.face);
  const fileset = await FilesetResolver.forVisionTasks(msg.wasmBase, true);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: msg.modelUrl, delegate },
    runningMode: "VIDEO",
    numFaces: cfg.camera.num_faces,
    minFaceDetectionConfidence: cfg.camera.min_detection_conf,
    minFacePresenceConfidence: cfg.camera.min_presence_conf,
    minTrackingConfidence: cfg.camera.min_tracking_conf,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
  let delegate = "GPU";
  try {
    landmarker = await FaceLandmarker.createFromOptions(fileset, { ...opts("GPU"), canvas: new OffscreenCanvas(1, 1) });
  } catch (e) {
    warn(`GPU delegate unavailable (${e && e.message ? e.message : e}); using the CPU`);
    delegate = "CPU";
    landmarker = await FaceLandmarker.createFromOptions(fileset, opts("CPU"));
  }
  post({ type: "ready", delegate });
}

function processFrame(bitmap, t) {
  frameId += 1;
  const w = bitmap.width, h = bitmap.height;
  if (!canvas || canvas.width !== w || canvas.height !== h) {
    canvas = new OffscreenCanvas(w, h);
    ctx2d = canvas.getContext("2d", { willReadFrequently: false });
  }
  // Mirror, so left/right match the child's view (cv2.flip(frame, 1) in the Python game).
  ctx2d.setTransform(-1, 0, 0, 1, w, 0);
  ctx2d.drawImage(bitmap, 0, 0);
  bitmap.close();
  let ts = Math.round(performance.now());
  if (ts <= lastTs) ts = lastTs + 1;
  lastTs = ts;
  const res = landmarker.detectForVideo(canvas, ts);
  const sample = { t, frameId, faceFound: false, features: null, valid: false, eyesOpen: false, bbox: null, iod: 0,
    confidence: 0, feat: null, allBoxes: [], debugPts: null, frameW: w, frameH: h };
  const faces = [], arrays = [];
  (res.faceLandmarks || []).forEach((lms, i) => {
    if (lms.length < 478) return;
    const px = lms.map((p) => [p.x * w, p.y * h]);
    const [, iodPx] = eyeGeometry(px);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of lms) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    faces.push({ idx: i, center: [(x0 + x1) / 2, (y0 + y1) / 2], bbox: [x0, y0, x1, y1], iod: iodPx / w });
    arrays.push({ px, lms });
    sample.allBoxes.push([x0, y0, x1, y1]);
  });
  sample.faceFound = faces.length > 0;
  const locked = lock.update(faces, t);
  if (locked === null) return sample;
  const { px, lms } = arrays[faces.indexOf(locked)];
  const blend = {};
  const bs = res.faceBlendshapes && res.faceBlendshapes[locked.idx];
  if (bs) for (const c of bs.categories) blend[c.categoryName] = c.score;
  const mats = res.facialTransformationMatrixes;
  const R = rotationOf(mats && mats[locked.idx]);
  const f = compute(px, blend, R, w, h, distance(locked, R), cfg.gaze, warn);
  sample.feat = { h: f.h, v: f.v, yaw: f.yaw, pitch: f.pitch, lookH: f.lookH, lookV: f.lookV, blink: f.blink, eyesOpen: f.eyesOpen };
  sample.features = f.vec;
  sample.bbox = locked.bbox;
  sample.iod = f.vec[8];
  sample.eyesOpen = f.eyesOpen;
  sample.valid = f.eyesOpen;
  sample.confidence = 1.0 - f.blink;
  if (debug) {
    const ids = [EYE_A.c1, EYE_A.c2, EYE_B.c1, EYE_B.c2, EYE_A.up, EYE_A.lo, EYE_B.up, EYE_B.lo, IRIS_A, IRIS_B];
    sample.debugPts = ids.map((i) => [lms[i].x, lms[i].y]);
  }
  return sample;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === "init") {
      await init(msg);
    } else if (msg.type === "frame") {
      if (!landmarker) { msg.bitmap.close(); post({ type: "sample", sample: null, procMs: 0 }); return; }
      const t0 = performance.now();
      const sample = processFrame(msg.bitmap, msg.t);
      post({ type: "sample", sample, procMs: performance.now() - t0 });
    } else if (msg.type === "close") {
      try { if (landmarker) landmarker.close(); } catch (_) { /* */ }
      landmarker = null;
      self.close();
    }
  } catch (e) {
    if (msg.type === "frame") {
      try { msg.bitmap.close(); } catch (_) { /* */ }
      post({ type: "sample", sample: null, procMs: 0, error: String(e && e.stack ? e.stack : e) });
    } else {
      post({ type: "error", msg: String(e && e.stack ? e.stack : e) });
    }
  }
};
