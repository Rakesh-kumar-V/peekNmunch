// Camera capture -> tracker worker -> latest gaze sample (port of popcorn/gaze/camera.py).
//
// Privacy: the camera stream stays in this tab. Frames are handed to a local worker as ImageBitmaps,
// processed in memory and dropped; only the newest sample (numbers, no pixels) is kept. Nothing is stored
// or sent anywhere. The stream is stopped when the game ends.

import { log } from "../log.js";

export async function listCameras() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === "videoinput");
  } catch (_) {
    return [];
  }
}

export class Camera {
  constructor(cfg, debug) {
    this.cfg = cfg;
    this.cam = cfg.camera;
    this.debug = debug;
    this.status = "starting"; // starting | loading | ready | no_camera | error
    this.trackerReady = false;
    this.cameraOpen = false;
    this.fps = 0.0;
    this.procMs = 0.0;
    this.maxRate = 0.0; // frames/s to run the tracker at; 0 = every frame (set by the quality governor)
    this.delegate = "";
    this._sample = null;
    this._halted = false;
    this._worker = null;
    this._stream = null;
    this._video = null;
    this._busy = false;
    this._lastProc = -1e9;
    this._n = 0;
    this._tLast = performance.now() / 1000;
    this._retry = null;
    this._frameCb = null;
    this._noCamLogged = false;
    this._errors = 0;
    this._opening = false;
  }

  get ready() { return this.trackerReady && this.cameraOpen; }

  latest() { return this._sample; }

  start() {
    this.status = "loading";
    const t0 = performance.now();
    try {
      this._worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "looknmunch-tracker" });
    } catch (e) {
      log.error(`could not start the tracker worker (${e}); gaze disabled (autonomous mode)`);
      this.status = "error";
      return;
    }
    this._worker.onmessage = (ev) => this._onMessage(ev.data, t0);
    this._worker.onerror = (ev) => {
      log.error(`tracker worker error: ${ev.message || ev}; gaze disabled (autonomous mode)`);
      this.status = "error";
      this._teardownStream();
    };
    const base = new URL("../../../", import.meta.url);
    this._worker.postMessage({
      type: "init",
      cfg: { camera: this.cam, face: this.cfg.face, gaze: this.cfg.gaze },
      wasmBase: new URL("vendor/mediapipe/wasm", base).href,
      modelUrl: new URL(this.cam.model_path, base).href,
      debug: this.debug,
    });
    // Ask for the camera straight away, so the permission prompt shows while the model loads.
    this._open();
  }

  _onMessage(m, t0) {
    if (this._halted) return;
    if (m.type === "ready") {
      this.trackerReady = true;
      this.delegate = m.delegate;
      log.info(`face landmarker loaded in ${((performance.now() - t0) / 1000).toFixed(2)}s (${m.delegate})`);
      this._updateStatus();
    } else if (m.type === "sample") {
      this._busy = false;
      if (m.error) {
        this._errors += 1;
        if (this._errors <= 3) log.error(`tracker error: ${m.error}`);
      }
      if (!this.cameraOpen) return;
      if (m.sample) {
        this._sample = m.sample;
        this.procMs = m.procMs;
        this._n += 1;
        const now = performance.now() / 1000;
        if (now - this._tLast >= 2.0) {
          this.fps = this._n / (now - this._tLast);
          this._n = 0;
          this._tLast = now;
        }
      }
    } else if (m.type === "log") {
      (m.level === "warn" ? log.warn : log.info)(m.msg);
    } else if (m.type === "error") {
      log.error(`could not load the face landmarker; gaze disabled (autonomous mode)\n${m.msg}`);
      this.status = "error";
      this._teardownStream();
    }
  }

  _updateStatus() {
    if (this.status === "error") return;
    if (!this.trackerReady) this.status = "loading";
    else if (this.cameraOpen) this.status = "ready";
    else this.status = this._opening ? "starting" : "no_camera"; // "starting": waiting for the permission prompt
  }

  async _open() {
    if (this._halted || this.status === "error") return;
    const c = this.cam;
    const video = { width: { ideal: c.width }, height: { ideal: c.height }, frameRate: { ideal: c.fps } };
    if (c.deviceId) video.deviceId = { exact: c.deviceId };
    let stream;
    this._opening = true;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("camera API unavailable (needs https or localhost)");
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (e) {
      if (!this._noCamLogged) {
        log.warn(`camera unavailable (${e && e.name ? e.name : ""} ${e && e.message ? e.message : e}); retrying every ${c.reopen_interval.toFixed(0)}s`);
        this._noCamLogged = true;
      }
      this._opening = false;
      this._scheduleReopen();
      this._updateStatus();
      return;
    }
    this._opening = false;
    if (this._halted) { stream.getTracks().forEach((t) => t.stop()); return; }
    this._noCamLogged = false;
    this._stream = stream;
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.srcObject = stream;
    this._video = v;
    const track = stream.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (this._halted) return;
      log.warn("camera stream ended; reopening");
      this._teardownStream();
      this._scheduleReopen();
      this._updateStatus();
    });
    try { await v.play(); } catch (e) { log.warn(`camera video play failed: ${e}`); }
    const s = track.getSettings ? track.getSettings() : {};
    log.info(`camera opened: ${track.label || "camera"} ${s.width || v.videoWidth}x${s.height || v.videoHeight} @ ${s.frameRate ? Math.round(s.frameRate) : "?"} fps`);
    this.cameraOpen = true;
    this._updateStatus();
    this._pump();
  }

  _scheduleReopen() {
    if (this._halted || this._retry) return;
    this._retry = setTimeout(() => { this._retry = null; this._open(); }, this.cam.reopen_interval * 1000);
  }

  _pump() {
    const v = this._video;
    if (!v || this._halted) return;
    const next = () => {
      if (this._video !== v || this._halted) return;
      if ("requestVideoFrameCallback" in v) this._frameCb = v.requestVideoFrameCallback(onFrame);
      else this._frameCb = setTimeout(onFrame, 1000 / Math.max(1, this.cam.fps));
    };
    const onFrame = () => {
      if (this._video !== v || this._halted) return;
      this._feed(v);
      next();
    };
    next();
  }

  _feed(v) {
    if (!this.trackerReady || this._busy || v.readyState < 2 || !v.videoWidth) return;
    const now = performance.now() / 1000;
    if (this.maxRate > 0 && now - this._lastProc < 1.0 / this.maxRate) return; // throttled: skip this frame
    this._lastProc = now;
    this._busy = true;
    createImageBitmap(v).then((bitmap) => {
      if (this._halted || !this._worker) { bitmap.close(); this._busy = false; return; }
      this._worker.postMessage({ type: "frame", bitmap, t: now }, [bitmap]);
    }, (e) => {
      this._busy = false;
      this._errors += 1;
      if (this._errors <= 3) log.warn(`frame grab failed: ${e}`);
    });
  }

  /** Small mirrored camera preview (debug only). */
  drawPreview(ctx, x, y, w, h) {
    const v = this._video;
    if (!v || v.readyState < 2) return false;
    ctx.save();
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(v, 0, 0, w, h);
    ctx.restore();
    return true;
  }

  _teardownStream() {
    this.cameraOpen = false;
    this._sample = null;
    if (this._video) {
      try { this._video.pause(); } catch (_) { /* */ }
      this._video.srcObject = null;
      this._video = null;
    }
    if (this._stream) {
      this._stream.getTracks().forEach((t) => t.stop());
      this._stream = null;
    }
    this._busy = false;
  }

  stop() {
    this._halted = true;
    if (this._retry) { clearTimeout(this._retry); this._retry = null; }
    this._teardownStream();
    if (this._worker) {
      try { this._worker.postMessage({ type: "close" }); } catch (_) { /* */ }
      const w = this._worker;
      setTimeout(() => w.terminate(), 500);
      this._worker = null;
    }
    log.info("camera stopped");
  }
}
