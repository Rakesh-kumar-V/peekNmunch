// Main loop, scene state machine (WAITING -> CALIBRATING -> PLAYING), fixed-timestep update
// (port of popcorn/app.py).

import * as render from "./render.js";
import { W, H } from "./render.js";
import { Audio as GameAudio } from "./audio.js";
import { Voice } from "./voice.js";
import { makeConfig } from "./config.js";
import { Calibration, drawStarFace } from "./gaze/calibration.js";
import { ConfidenceGate, FixationDetector, OneEuro } from "./gaze/filters.js";
import { GazeMapper } from "./gaze/mapping.js";
import { Noise1D, clamp, degrees } from "./mathutil.js";
import { V2 } from "./vec.js";
import { PyRandom } from "./pyrandom.js";
import { Particles } from "./world/particles.js";
import { Spawner } from "./world/spawner.js";
import { buildPlantation } from "./world/plantation.js";
import { Mouse } from "./animals/mouse.js";
import { Pigeon } from "./animals/pigeon.js";
import { Elephant } from "./animals/elephant.js";
import { KeyFilter, InputLock } from "./input.js";
import { Camera } from "./gaze/camera.js";
import { log } from "./log.js";

const WAITING = "WAITING", CALIBRATING = "CALIBRATING", PLAYING = "PLAYING";
const DBG_FONT = "bold 19px 'LookNMunchDejaVu', sans-serif";

let fontPromise = null;
/** The letter glyphs use the same font file as the Python game (DejaVu Sans Bold), shipped with the page. */
export function loadGameFont() {
  if (!fontPromise) {
    const url = new URL("../../assets/fonts/DejaVuSans-Bold.ttf", import.meta.url).href;
    const face = new FontFace(render.GLYPH_FONT, `url(${url})`, { weight: "700" });
    fontPromise = face.load().then((f) => { document.fonts.add(f); return true; }, (e) => {
      log.warn("could not load the letter font; using the browser's bold sans-serif", e);
      return false;
    });
  }
  return fontPromise;
}

/** Bounded FIFO like collections.deque(maxlen=n). */
class Deque {
  constructor(maxlen) { this.maxlen = maxlen; this.items = []; }
  push(x) { this.items.push(x); if (this.items.length > this.maxlen) this.items.shift(); }
  remove(x) { const i = this.items.indexOf(x); if (i >= 0) this.items.splice(i, 1); }
  clear() { this.items.length = 0; }
  get length() { return this.items.length; }
  [Symbol.iterator]() { return this.items[Symbol.iterator](); }
}

/**
 * opts: {animal, windowed, debug, simGaze, noCamera, skipCalibration, cameraId, laser, calibPoints, quitWord,
 *        noVoice, voiceURI, screenSizeCm: [w, h] | null, smokeSeconds}
 */
export class App {
  constructor(opts, canvas, audioCtx, onExit) {
    this.opts = opts;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.ctx.imageSmoothingQuality = "high";
    this.onExit = onExit;
    this.cfg = makeConfig();
    this.cfg.camera.deviceId = opts.cameraId || "";
    this.cfg.calib.use_edge_midpoints = opts.calibPoints === 9;
    this.cfg.input.quit_word = opts.quitWord || "";
    log.info(`exit: ${this.cfg.input.quit_word ? "the quit word" : "Alt+Esc (no quit word given)"}`);
    this.windowed = !!opts.windowed;
    this.debug = !!opts.debug;
    this.rng = new PyRandom();
    this.running = true;
    this.exitCode = 0;
    this.camera = null;
    this.tStart = performance.now() / 1000;

    // ---- display / input ----
    this.lock = new InputLock(!this.windowed);
    document.body.classList.toggle("hide-cursor", !this.windowed);

    // ---- assets & world ----
    this.kind = opts.animal;
    this.audio = new GameAudio(audioCtx, this.cfg.audio, this.kind === "elephant", this.rng);
    if (opts.noVoice) this.cfg.voice.enabled = false;
    if (opts.voiceURI) this.cfg.voice.voiceURI = opts.voiceURI;
    this.voice = new Voice(this.cfg.voice, this.audio);
    this.foodKind = { mouse: "popcorn", pigeon: "crumb", elephant: "banana" }[this.kind];
    const bgRng = new PyRandom(7);
    this.trees = []; // scene objects drawn depth-sorted with the animal (banana plantation)
    if (this.kind === "elephant") {
      [this.bg, this.trees] = buildPlantation(bgRng, this.cfg.display, this.cfg.display.supersample);
    } else if (this.kind === "mouse") {
      this.bg = render.buildKitchenFloor(bgRng);
    } else {
      this.bg = render.buildPark(bgRng);
    }
    this.shadows = new render.ShadowCache();
    this.glyphs = new render.GlyphCache(this.cfg.food.letter_px);
    this.sprites = new render.SpriteCache(this.cfg.display.supersample);
    this.particles = new Particles(this.cfg.robust.particle_pool, this.cfg.robust.max_letters, this.glyphs,
      this.sprites, this.rng, this.cfg.food.letter_rise_px);
    this.spawner = new Spawner(this.cfg.food, this.foodKind, this.rng, this.cfg.display.supersample, this.trees);
    this.animal = this._makeAnimal();
    this.keys = new KeyFilter(this.cfg.input.quit_word, this.cfg.input.calib_word, this.cfg.input.max_spawns_per_sec);

    // ---- gaze ----
    const g = this.cfg.gaze;
    this.smokeEnd = opts.smokeSeconds > 0 ? opts.smokeSeconds : 0;
    this.simGaze = !!opts.simGaze || this.smokeEnd > 0;
    this.useCamera = !(opts.noCamera || this.simGaze);
    let screenMm;
    if (opts.screenSizeCm) {
      screenMm = [opts.screenSizeCm[0] * 10, opts.screenSizeCm[1] * 10];
      log.info(`screen size from the options: ${screenMm[0].toFixed(0)}x${screenMm[1].toFixed(0)} mm`);
    } else {
      screenMm = g.screen_mm;
      log.info(`screen size unknown; assuming ${screenMm[0].toFixed(0)}x${screenMm[1].toFixed(0)} mm (set the screen size)`);
    }
    this.mapper = new GazeMapper(g, screenMm);
    if (this.useCamera) this.mapper.load(); // prior; replaced by a successful calibration
    this.euro = new OneEuro(g.euro_min_cutoff, g.euro_beta, g.euro_d_cutoff);
    const diag = Math.hypot(W, H);
    this.fixdet = new FixationDetector(g.fixation_window, g.fixation_dispersion * diag, g.fixation_min_samples);
    this.gate = new ConfidenceGate(g.lost_timeout);
    this.fixation = null;
    this.rawPt = null;
    this.filtPt = null;
    this.targetPt = null;
    this.autonomous = true;
    this.lastFrameId = -1;
    this.simNext = 0.0;
    this.pendingOnline = new Deque(8);
    this.wanderNoise = new Noise1D(this.rng);
    this.wanderTarget = null;
    this.autoFood = null;
    this.wanderPause = 0.0;
    this.wanderT = this.rng.uniform(0, 50);
    this.laser = !!opts.laser;
    this.laserSprite = this.laser ? render.laserSprite(18) : null;
    this.laserTrail = new Deque(8);
    this.calibLoo = null;
    this.mouse = { x: 0, y: 0, inside: false };
    if (this.useCamera) {
      this.camera = new Camera(this.cfg, this.debug);
      this.camera.start();
    }
    this.calibration = new Calibration(this.cfg.calib, this.audio, this.particles, this.rng);

    // ---- state ----
    this.state = PLAYING;
    this.stateT = 0.0;
    if (this.useCamera && !opts.skipCalibration) this._enter(WAITING);
    this.fps = 0.0;
    this.errors = [];
    this.safeMode = false;
    this.smokeNext = 0.0;
    this.smokeStats = {};
    this.smokeQuitSent = false;
    this.smokeQueue = [];
    this.now = performance.now() / 1000;
    this.statsNext = this.now + 10.0;
    this.quality = 0;
    this.workEma = 0.0;
    this.overSince = null;
    this.underSince = null;
    this._raf = 0;
    this._skipToggle = false;
    this._listeners = [];
    log.info(`startup took ${(performance.now() / 1000 - this.tStart).toFixed(2)}s (animal=${this.kind} camera=${this.useCamera} sim_gaze=${this.simGaze})`);
  }

  // ------------------------------------------------------------------ setup helpers
  _makeAnimal() {
    const start = new V2(W / 2, H * 0.78);
    const C = this.kind === "elephant" ? Elephant : this.kind === "pigeon" ? Pigeon : Mouse;
    const acfg = this.cfg[this.kind];
    return new C(acfg, this.cfg.display, this.rng, this.particles, this.audio, start);
  }

  _enter(state) {
    log.info(`state ${this.state} -> ${state}`);
    this.state = state;
    this.stateT = 0.0;
    if (state === CALIBRATING) {
      for (const f of this.spawner.foods) if (!f.claimed) f.startFade();
      this._stashModel = [this.mapper.model, this.mapper.calib.slice(), this.mapper.source];
      this.calibration.start();
    }
    if (state === WAITING || state === CALIBRATING) this.animal.setTarget(new V2(W / 2, H - 70), 0.6, true);
    if (state === PLAYING) {
      this.fixation = null;
      this.fixdet.reset();
      this.euro.reset();
    }
  }

  _finishCalibration() {
    const pairs = this.calibration.resultPairs();
    for (const [f, t] of pairs) {
      const sg = (x, n) => (x >= 0 ? "+" : "") + x.toFixed(n);
      log.info(`  point (${t[0].toFixed(2)}, ${t[1].toFixed(2)}): yaw ${sg(degrees(f[2]), 1)} pitch ${sg(degrees(f[3]), 1)} `
        + `h ${(f[0] + 0.5).toFixed(3)} v ${(f[1] + 0.5).toFixed(3)} lookH ${sg(f[4], 2)} lookV ${sg(f[5], 2)} `
        + `eyes (${(f[6] + 0.5).toFixed(2)}, ${(f[7] + 0.5).toFixed(2)}) at ${(this.mapper.distanceCm(f) || 0).toFixed(0)} cm`);
    }
    const loo = this.mapper.setCalibration(pairs);
    if (pairs.length) this.mapper.save(true, loo !== null); // keep the raw points of every attempt
    if (loo === null) {
      const [model, calib, source] = this._stashModel;
      this.mapper.model = model; this.mapper.calib = calib; this.mapper.source = source;
      if (model === null) this.mapper.load();
      log.info(`calibration failed (${pairs.length} points); using ${this.mapper.source} mapping`);
    } else {
      this.calibLoo = loo;
      this.mapper.save();
    }
    this._enter(PLAYING);
  }

  // ------------------------------------------------------------------ main loop
  /** Call from a user gesture (the Play click), so full screen and the keyboard lock are allowed. */
  start() {
    this.lock.apply();
    const on = (target, type, fn, o) => { target.addEventListener(type, fn, o); this._listeners.push([target, type, fn, o]); };
    on(window, "keydown", (e) => this._keyDownEvent(e), { capture: true });
    on(window, "keyup", (e) => { this._block(e); this.keys.keyUp(e.code || e.key); }, { capture: true });
    on(window, "blur", () => { log.info("window focus lost"); this.keys.clearHeld(); });
    on(document, "visibilitychange", () => {
      if (document.hidden) this.keys.clearHeld();
      else this.lock.keepAwake();
    });
    on(window, "beforeunload", (e) => { if (!this.windowed && this.running) { e.preventDefault(); e.returnValue = ""; } });
    on(window, "contextmenu", (e) => e.preventDefault());
    on(this.canvas, "pointermove", (e) => this._pointer(e));
    on(this.canvas, "pointerenter", (e) => this._pointer(e));
    on(this.canvas, "pointerleave", () => { this.mouse.inside = false; });
    on(window, "resize", () => this._layout());
    this._layout();
    this.lastT = performance.now() / 1000;
    this.tStart = this.lastT; // the first frame: start-up time (and a hidden tab) must not count
    this.acc = 0.0;
    this.fpsN = 0;
    this.fpsT = this.lastT;
    this._raf = requestAnimationFrame((ts) => this._tick(ts));
  }

  _layout() {
    // Letterbox the 1920x1080 canvas into the window (like pygame.SCALED).
    const vw = window.innerWidth, vh = window.innerHeight;
    const s = Math.min(vw / W, vh / H);
    const cw = Math.floor(W * s), ch = Math.floor(H * s);
    Object.assign(this.canvas.style, { width: `${cw}px`, height: `${ch}px`, left: `${Math.floor((vw - cw) / 2)}px`, top: `${Math.floor((vh - ch) / 2)}px` });
  }

  _pointer(e) {
    const r = this.canvas.getBoundingClientRect();
    this.mouse.x = Math.trunc(((e.clientX - r.left) / r.width) * W);
    this.mouse.y = Math.trunc(((e.clientY - r.top) / r.height) * H);
    this.mouse.inside = true;
  }

  _block(e) {
    // Keep the browser from acting on the child's keys (scrolling, find, shortcuts...). Browser-reserved
    // shortcuts can only be caught in full screen with the Keyboard Lock (Chrome/Edge).
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
  }

  _keyDownEvent(e) {
    this._block(e);
    if (!this.running) return;
    if (this.lock.lost) this.lock.apply(); // a key press is a user gesture: take full screen back
    try {
      this._handleKey(e);
    } catch (err) {
      this._error("events", err);
    }
  }

  _handleKey(e) {
    if (this.windowed && e.key === "Escape") {
      log.info("Esc in windowed mode: quitting");
      this.running = false;
      return;
    }
    this._onKey(e);
  }

  _tick() {
    if (!this.running) { this._shutdown(); return; }
    this._raf = requestAnimationFrame((ts) => this._tick(ts));
    const t = performance.now() / 1000;
    if (this.quality >= 2) { // the governor's 30 fps cap
      this._skipToggle = !this._skipToggle;
      if (this._skipToggle && t - this.lastT < 1 / 40) return;
    }
    const frameDt = Math.min(t - this.lastT, this.cfg.display.max_frame_dt);
    this.lastT = t;
    this.now = t;
    try {
      this._handleEvents();
      if (this.smokeEnd > 0 && this.running) this._smoke(frameDt);
    } catch (err) {
      this._error("events", err);
    }
    if (!this.running) return;
    const fixed = this.cfg.display.fixed_dt;
    if (this.safeMode) {
      this._safeFrame(frameDt);
    } else {
      try {
        this.acc += frameDt;
        this._frameUpdate(frameDt);
        let steps = 0;
        while (this.acc >= fixed && steps < 24) {
          this._step(fixed);
          this.acc -= fixed;
          steps += 1;
        }
        if (steps >= 24) this.acc = 0.0;
        this._draw();
      } catch (err) {
        this.acc = 0.0;
        this._error("frame", err);
      }
    }
    const workMs = (performance.now() / 1000 - t) * 1000.0;
    this._governor(workMs);
    this.fpsN += 1;
    if (t - this.fpsT >= 0.5) {
      this.fps = this.fpsN / (t - this.fpsT);
      this.fpsN = 0;
      this.fpsT = t;
    }
    if (this.now >= this.statsNext) {
      this.statsNext = this.now + 30.0;
      this._logStats();
    }
  }

  _governor(workMs) {
    // Adaptive quality so slow machines stay smooth.
    const pc = this.cfg.perf;
    const now = this.now;
    if (!pc.enabled || now - this.tStart < 3.0) return; // ignore start-up spikes
    this.workEma += (workMs - this.workEma) * 0.05;
    const behind = this.workEma > pc.degrade_ms || (this.quality === 0 && this.fps > 0 && this.fps < 50);
    const healthy = this.workEma < pc.recover_ms && (this.quality === 2 || this.fps >= 55);
    if (behind && this.quality < 2) {
      this.underSince = null;
      if (this.overSince === null) this.overSince = now;
      else if (now - this.overSince >= pc.degrade_after) {
        this._setQuality(this.quality + 1);
        this.overSince = null;
      }
    } else if (healthy && this.quality > 0) {
      this.overSince = null;
      if (this.underSince === null) this.underSince = now;
      else if (now - this.underSince >= pc.recover_after) {
        this._setQuality(this.quality - 1);
        this.underSince = null;
      }
    } else {
      this.overSince = this.underSince = null;
    }
  }

  _setQuality(q) {
    log.info(`quality level ${this.quality} -> ${q} (avg frame work ${this.workEma.toFixed(1)} ms)`);
    this.quality = q;
    this.particles.density = q >= 1 ? 0.5 : 1.0;
    if (this.camera !== null) this.camera.maxRate = q >= 2 ? this.cfg.perf.camera_rate_low : 0.0;
    this.workEma = this.cfg.perf.degrade_ms * 0.8; // settle before judging the new level
  }

  _logStats() {
    const mem = performance.memory ? `${(performance.memory.usedJSHeapSize / 1e6).toFixed(1)}MB` : "n/a";
    const cam = this.camera;
    log.info(`stats: quality=${this.quality} work=${this.workEma.toFixed(1)}ms fps=${this.fps.toFixed(1)} heap=${mem} `
      + `food=${this.spawner.foods.length} eaten=${this.animal.eatenCount} state=${this.state} animal=${this.animal.state} `
      + `autonomous=${this.autonomous} map=${this.mapper.source} cam=${cam ? `${cam.status}/${cam.fps.toFixed(0)}fps` : "off"}`);
  }

  _error(where, err) {
    log.error(`exception in ${where} (frame skipped)`, err);
    const now = performance.now() / 1000;
    this.errors.push(now);
    if (this.errors.length > this.cfg.robust.max_errors + 1) this.errors.shift();
    const recent = this.errors.filter((e) => now - e <= this.cfg.robust.error_window);
    if (recent.length > this.cfg.robust.max_errors && !this.safeMode) {
      this.safeMode = true;
      log.error(`persistent errors (${recent.length} in ${this.cfg.robust.error_window.toFixed(0)}s): switching to the minimal safe loop`);
    }
  }

  // ------------------------------------------------------------------ events
  _handleEvents() {
    // Synthetic key presses of the smoke test (posted last frame, like pygame.event.post).
    const q = this.smokeQueue;
    this.smokeQueue = [];
    for (const [type, e] of q) {
      if (!this.running) break;
      if (type === "down") this._handleKey(e);
      else this.keys.keyUp(e.code || e.key);
    }
  }

  _onKey(e) {
    const res = this.keys.keyDown(e, this.now);
    if (res.word === "quit" && res.letter === null) {
      log.info("Alt+Esc: shutting down");
      this.running = false;
      return;
    }
    if (res.letter === null) {
      if (this.smokeEnd > 0) this._stat("ignored");
      return;
    }
    if (this.smokeEnd > 0) this._stat("letters");
    if (res.spawn && this.state === PLAYING) {
      try {
        this._spawn(res.letter);
      } catch (err) {
        this._error("spawn", err);
      }
    }
    if (res.word === "quit") {
      log.info("quit word typed: shutting down");
      this.running = false;
    } else if (res.word === "calib") {
      if (this.useCamera && this.camera !== null && this.camera.status !== "error") {
        log.info("calibration word typed");
        this._enter(this.camera.ready ? CALIBRATING : WAITING);
      } else {
        log.info("calibration word typed but no camera is in use; ignored");
      }
    }
  }

  _stat(k) { this.smokeStats[k] = (this.smokeStats[k] || 0) + 1; }

  _spawn(letter) {
    const f = this.spawner.spawn(this.animal.pos.copy());
    const d = render.depthScale(f.pos.y, this.cfg.display);
    this.audio.play("pop");
    if (f.tree !== null) this.audio.play("rustle");
    this.voice.say(letter);
    const look = f.lookPoint(d); // where the child will look: the bunch up on the tree, or the floor item
    const n = this.rng.randint(this.cfg.food.burst_particles[0], this.cfg.food.burst_particles[1]);
    this.particles.burst(look.x, look.y - 20 * d, n, render.LETTER_COLORS, d);
    let ly = look.y - 90 * d;
    if (ly < 200) ly = look.y + 120 * d; // no room above a bunch near the top of the screen: letter below
    this.particles.letter(letter, this.rng.choice(render.LETTER_COLORS), look.x, ly, this.cfg.food.letter_life);
    if (this.useCamera && this.cfg.gaze.online_enabled) this.pendingOnline.push([look, this.now]);
    if (this.smokeEnd > 0) this._stat("spawned");
  }

  // ------------------------------------------------------------------ per-frame logic
  _frameUpdate(dt) {
    this.stateT += dt;
    this.particles.update(dt); // cosmetic only: once per frame is plenty
    this._pollGaze();
    if (this.state === WAITING) {
      const cam = this.camera;
      const loading = cam !== null && (cam.status === "loading" || cam.status === "starting");
      const timeout = loading ? this.cfg.calib.ready_timeout_loading : this.cfg.calib.ready_timeout;
      if (cam === null || cam.status === "error" || cam.status === "no_camera") {
        log.info(`camera/tracker unavailable (${cam ? cam.status : "none"}): skipping calibration`);
        this._enter(PLAYING);
      } else if (cam.ready) {
        this._enter(CALIBRATING);
      } else if (this.stateT > timeout) {
        log.info(`tracker not ready after ${timeout.toFixed(0)}s: skipping calibration`);
        this._enter(PLAYING);
      }
    } else if (this.state === CALIBRATING) {
      const sample = this.camera ? this.camera.latest() : null;
      this.calibration.update(dt, sample);
      const [gx] = this.calibration.grabberPos();
      if (!this.animal.busy && this.animal.arrived) this.animal.body.face(gx > this.animal.pos.x ? 1 : -1); // watch the star
      if (this.calibration.done) this._finishCalibration();
    } else if (this.state === PLAYING) {
      this._chooseTarget(dt);
    }
  }

  _pollGaze() {
    const now = this.now;
    if (this.simGaze) {
      if (this.smokeEnd > 0) return; // smoke mode feeds synthetic points itself
      if (now >= this.simNext) {
        this.simNext = now + 1.0 / this.cfg.gaze.sim_rate_hz;
        if (this.mouse.inside && document.hasFocus()) this._gazePoint(this.mouse.x, this.mouse.y, now, null);
      }
      return;
    }
    if (this.camera === null) return;
    const s = this.camera.latest();
    if (s === null || s.frameId === this.lastFrameId) return;
    this.lastFrameId = s.frameId;
    if (s.valid && s.features !== null) {
      const [gx, gy] = this.mapper.predict(s.features);
      this._gazePoint(gx * W, gy * H, s.t, s.features);
    }
  }

  _gazePoint(x, y, t, features) {
    this.rawPt = [x, y];
    this.gate.markValid(this.now);
    const [fx, fy] = this.euro.filter(x, y, t);
    this.filtPt = [fx, fy];
    if (this.laser) this.laserTrail.push([fx, fy]);
    const fix = this.fixdet.add(fx, fy, t, features);
    if (fix !== null) {
      this.fixation = fix;
      if (features !== null && fix.features !== null && fix.features !== undefined) this._onlineCalibration(fix);
    }
  }

  _onlineCalibration(fix) {
    const g = this.cfg.gaze;
    for (const item of [...this.pendingOnline]) {
      const [pos, t0] = item;
      if (this.now - t0 > g.online_watch) {
        this.pendingOnline.remove(item);
        continue;
      }
      if (Math.hypot(fix.x - pos.x, fix.y - pos.y) <= g.online_max_dist * W) {
        this.mapper.addOnline(fix.features, [pos.x / W, pos.y / H]);
        this.pendingOnline.remove(item);
        break;
      }
    }
  }

  _snap(x, y) {
    let best = null, bestD = 1e9;
    const dcfg = this.cfg.display;
    for (const f of this.spawner.edible()) {
      const p = f.lookPoint(render.depthScale(f.pos.y, dcfg));
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > this.cfg.gaze.snap_radius) continue;
      // Nearest wins; near-ties (within 12 px) go to the newest food.
      if (d < bestD - 12 || (Math.abs(d - bestD) <= 12 && best !== null && f.id > best.id)) {
        best = f;
        bestD = d;
      }
    }
    if (best !== null) return this.animal.approachPoint(best);
    const m = this.cfg.food.play_margin;
    return new V2(clamp(x, m, W - m), clamp(y, Math.max(m, this.cfg.food.min_y), H - m));
  }

  _chooseTarget(dt) {
    const a = this.animal;
    const confident = this.gate.confident(this.now) && this.fixation !== null;
    if (confident) {
      if (this.autonomous) {
        log.info("gaze regained: following gaze");
        this.autonomous = false;
        this.wanderTarget = null;
      }
      this.targetPt = this._snap(this.fixation.x, this.fixation.y);
      a.setTarget(this.targetPt, 1.0);
      return;
    }
    if (!this.autonomous) {
      log.info(`no valid gaze for ${this.cfg.gaze.lost_timeout.toFixed(1)}s: autonomous mode`);
      this.autonomous = true;
      this.fixation = null;
      this.fixdet.reset();
      this.euro.reset();
    }
    // Commit to one food until it is eaten (otherwise key mashing makes the animal chase forever).
    let food = this.autoFood;
    if (food === null || !food.edible || food.claimed) food = this.autoFood = this.spawner.newestEdible();
    if (food !== null) {
      this.wanderTarget = null;
      this.wanderPause = 0.0;
      this.targetPt = a.approachPoint(food);
      a.setTarget(this.targetPt, 1.0);
      return;
    }
    // Wander: slow smooth-noise walk with idle pauses.
    if (a.busy) return;
    if (this.wanderPause > 0) {
      this.wanderPause -= dt;
      return;
    }
    if (this.wanderTarget !== null && a.arrived) {
      this.wanderTarget = null;
      this.wanderPause = this.rng.uniform(a.cfg.wander_pause[0], a.cfg.wander_pause[1]);
      a.setTarget(null);
      return;
    }
    if (this.wanderTarget === null) {
      this.wanderT += 0.37;
      const ang = this.wanderNoise.at(this.wanderT) * Math.PI * 2;
      const dist = this.rng.uniform(180, 480);
      const p = a.pos.add(new V2(Math.cos(ang), Math.sin(ang) * 0.6).mul(dist));
      const m = this.cfg.food.play_margin;
      p.x = clamp(p.x, m + 60, W - m - 60);
      p.y = clamp(p.y, Math.max(m, this.cfg.food.min_y), H - m);
      this.wanderTarget = p;
      this.targetPt = p;
      a.setTarget(p, a.cfg.wander_speed_factor, true);
    }
  }

  _step(dt) {
    this.animal.update(dt, this.spawner.foods);
    for (const t of this.trees) t.update(dt);
    this.spawner.update(dt);
  }

  // ------------------------------------------------------------------ drawing
  _draw() {
    const s = this.ctx;
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalAlpha = 1;
    s.drawImage(this.bg, 0, 0);
    const dcfg = this.cfg.display;
    for (const f of this.spawner.foods) f.drawShadow(s, this.shadows, render.depthScale(f.pos.y, dcfg));
    this.animal.drawShadow(s, this.shadows);
    const items = [];
    for (const f of this.spawner.foods) if (!f.held) items.push([f.pos.y, 0, f]);
    items.push([this.animal.pos.y, 1, this.animal]);
    if (this.trees.length) {
      this._fadeCrowns();
      for (const t of this.trees) items.push([t.y, -1, t]);
    }
    items.sort((p, q) => (p[0] - q[0]) || (p[1] - q[1])); // stable, like Python's sort
    for (const [, kind, obj] of items) {
      if (kind === 1 || kind === -1) obj.draw(s);
      else obj.draw(s, render.depthScale(obj.pos.y, dcfg));
    }
    this.particles.draw(s);
    this.particles.drawLetters(s);
    if (this.state === CALIBRATING) this.calibration.draw(s);
    else if (this.state === WAITING) this._drawWaiting(s);
    if (this.laser) this._drawLaser(s);
    if (this.debug) this._drawDebug(s);
  }

  _fadeCrowns() {
    // Make a tree's leaves see-through while the animal (or a bunch it is going for) is behind them.
    const a = this.animal;
    const d = a.depth;
    const bw = Math.trunc(300 * d), bh = Math.trunc(250 * d);
    const bx = Math.trunc(a.pos.x) - Math.floor(bw / 2), by = Math.trunc(a.pos.y) - bh; // midbottom
    for (const t of this.trees) {
      const r = t.crownRect();
      const hit = r.w > 0 && r.h > 0 && bw > 0 && bh > 0
        && r.x < bx + bw && bx < r.x + r.w && r.y < by + bh && by < r.y + r.h;
      const target = t.y > a.pos.y && hit ? 110 : 255;
      t.alpha += Math.trunc((target - t.alpha) * 0.15) || (target - t.alpha);
    }
  }

  _text(s, text, x, y, fg, bg) {
    s.font = DBG_FONT;
    s.textBaseline = "top";
    const w = Math.ceil(s.measureText(text).width);
    if (bg) render.draw.rect(s, bg, x, y, w, 22);
    s.fillStyle = render.css(fg);
    s.fillText(text, x, y + 2);
    return w;
  }

  _drawLaser(s) {
    // Laser-pointer view of the gaze estimate (red dot + short trail) and the chase point (ring).
    if (this.filtPt === null || this.now - this.gate.lastValid > 0.35) {
      this.laserTrail.clear();
      return;
    }
    const spr = this.laserSprite;
    const pts = [...this.laserTrail, this.filtPt];
    const n = pts.length;
    for (let i = 1; i < n; i++) { // connected trail, thicker and brighter towards the dot
      const u = i / (n - 1);
      const c = Math.trunc(150 - 110 * u);
      render.draw.line(s, [255, c, c], pts[i - 1], pts[i], Math.max(1, Math.trunc(2 + 6 * u)));
    }
    const [x, y] = this.filtPt;
    s.drawImage(spr, Math.trunc(x - spr.width / 2), Math.trunc(y - spr.height / 2));
    const smp = this.camera !== null ? this.camera.latest() : null;
    const dist = smp !== null ? this.mapper.distanceCm(smp.features) : null;
    if (dist !== null) { // estimated eye-to-screen distance, so a parent can check the seating
      const label = `${dist.toFixed(0)} cm`;
      s.font = DBG_FONT;
      const w = Math.ceil(s.measureText(label).width);
      this._text(s, label, Math.min(x + 18, W - w), Math.max(0, y - 34), [255, 255, 255], [150, 30, 30]);
    }
    if (this.state === PLAYING && !this.autonomous && this.targetPt !== null) {
      const tx = this.targetPt.x, ty = this.targetPt.y;
      render.draw.circle(s, [255, 255, 255], tx, ty, 20, 3);
      render.draw.circle(s, [40, 200, 90], tx, ty, 16, 3);
      if (Math.hypot(tx - x, ty - y) > 30) render.draw.line(s, [40, 200, 90], [x, y], [tx, ty], 1);
    }
  }

  _drawWaiting(s) {
    const t = this.stateT;
    for (let i = 0; i < 3; i++) {
      const y = H / 2 - 30 * Math.abs(Math.sin(t * 4 + i * 0.7));
      drawStarFace(s, W / 2 + (i - 1) * 110, y, 36, t * 0.8 + i, [255, 214, 120]);
    }
  }

  _drawDebug(s) {
    const cam = this.camera;
    const sg = (x, n) => (x >= 0 ? "+" : "") + x.toFixed(n);
    const lines = [
      `FPS ${this.fps.toFixed(1).padStart(5)}  state ${this.state}  ${this.safeMode ? "SAFE MODE" : ""}`,
      `gaze: ${this.simGaze ? "sim" : (cam ? "camera" : "none")}  ${this.autonomous ? "AUTONOMOUS" : "following"}  map=${this.mapper.source}`
        + (this.calibLoo !== null ? ` LOO=${this.calibLoo.toFixed(3)}` : "") + ` online=${this.mapper.online.length}`,
      `animal ${this.animal.state} pos=(${this.animal.pos.x.toFixed(0)},${this.animal.pos.y.toFixed(0)}) `
        + `food=${this.spawner.foods.length} eaten=${this.animal.eatenCount}`,
    ];
    let smp = null;
    if (cam !== null) {
      smp = cam.latest();
      lines.push(`camera ${cam.status} ${cam.fps.toFixed(1).padStart(4)} fps  proc ${cam.procMs.toFixed(1).padStart(4)} ms`
        + (cam.delegate ? `  (${cam.delegate})` : ""));
      if (smp !== null && smp.feat !== null) {
        const f = smp.feat;
        const dist = this.mapper.distanceCm(smp.features);
        lines.push(`dist ${(dist || 0).toFixed(0).padStart(3)}cm (IOD ${smp.iod.toFixed(3)})  yaw ${sg(degrees(f.yaw), 1).padStart(5)}  pitch ${sg(degrees(f.pitch), 1).padStart(5)}`
          + `  h ${f.h.toFixed(2)} v ${f.v.toFixed(2)}  lookH ${sg(f.lookH, 2)} lookV ${sg(f.lookV, 2)}`
          + `  blink ${f.blink.toFixed(2)} ${f.eyesOpen ? "OPEN" : "CLOSED"}`);
      }
      this._drawPreview(s, smp);
    }
    let y = 8;
    for (const ln of lines) {
      this._text(s, ln, 8, y, [255, 255, 255], [0, 0, 0]);
      y += 24;
    }
    if (this.rawPt) render.draw.circle(s, [230, 30, 30], this.rawPt[0], this.rawPt[1], 9);
    if (this.filtPt) render.draw.circle(s, [40, 200, 60], this.filtPt[0], this.filtPt[1], 12, 3);
    if (this.fixation !== null) render.draw.circle(s, [40, 200, 60], this.fixation.x, this.fixation.y, 22, 4);
    if (this.targetPt !== null) render.draw.circle(s, [40, 90, 230], this.targetPt.x, this.targetPt.y, 14, 4);
  }

  _drawPreview(s, smp) {
    const [pw, ph] = this.cfg.camera.preview_size;
    const x0 = W - pw - 10, y0 = 10;
    if (!this.camera.drawPreview(s, x0, y0, pw, ph) || smp === null) return;
    const box = (b, col, w) => {
      s.strokeStyle = render.css(col);
      s.lineWidth = w;
      s.strokeRect(x0 + b[0] * pw + w / 2, y0 + b[1] * ph + w / 2, (b[2] - b[0]) * pw - w, (b[3] - b[1]) * ph - w);
    };
    for (const b of smp.allBoxes) box(b, [160, 160, 160], 1);
    if (smp.bbox !== null) box(smp.bbox, [40, 220, 60], 2);
    if (smp.debugPts) {
      const p = smp.debugPts;
      for (let i = 0; i < 8; i++) render.draw.circle(s, [255, 220, 40], x0 + p[i][0] * pw, y0 + p[i][1] * ph, 2);
      render.draw.circle(s, [0, 230, 255], x0 + p[8][0] * pw, y0 + p[8][1] * ph, 3); // 468
      render.draw.circle(s, [255, 60, 220], x0 + p[9][0] * pw, y0 + p[9][1] * ph, 3); // 473
    }
  }

  // ------------------------------------------------------------------ safe mode
  _safeFrame(dt) {
    const s = this.ctx;
    try {
      s.setTransform(1, 0, 0, 1, 0, 0);
      s.globalAlpha = 1;
      this.spawner.update(dt);
      this.particles.update(dt);
      s.drawImage(this.bg, 0, 0);
      for (const t of this.trees) t.draw(s);
      for (const f of this.spawner.foods) f.draw(s, render.depthScale(f.pos.y, this.cfg.display));
      this.particles.drawLetters(s);
    } catch (_) {
      try {
        s.setTransform(1, 0, 0, 1, 0, 0);
        render.draw.rect(s, [250, 236, 214], 0, 0, W, H);
      } catch (__) { /* */ }
    }
  }

  // ------------------------------------------------------------------ smoke test
  _post(key, code, mods = {}) {
    const e = { key, code, altKey: !!mods.alt, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, metaKey: false, repeat: false };
    this.smokeQueue.push(["down", e], ["up", e]);
  }

  _smoke() {
    const el = this.now - this.tStart;
    // Synthetic gaze: a slow Lissajous with dwell, fed at 30 Hz.
    if (this.now >= this.simNext) {
      this.simNext = this.now + 1.0 / this.cfg.gaze.sim_rate_hz;
      if (Math.trunc(el / 4) % 3 !== 2) { // every third 4 s window: no gaze -> autonomous mode
        const k = Math.floor(el / 1.2) * 1.2;
        const x = W / 2 + W * 0.35 * Math.sin(k * 0.9);
        const y = H * 0.55 + H * 0.3 * Math.sin(k * 1.3);
        this._gazePoint(x, y, this.now, null);
      }
    }
    const letterKey = () => {
      const ch = String.fromCharCode(97 + this.rng.randrange(26));
      return [ch, `Key${ch.toUpperCase()}`];
    };
    if (el < this.smokeEnd) {
      if (this.now >= this.smokeNext) {
        this.smokeNext = this.now + this.rng.uniform(0.05, 0.25);
        const r = this.rng.random();
        if (r < 0.7) {
          const [ch, code] = letterKey();
          this._post(r < 0.1 ? ch.toUpperCase() : ch, code, { shift: r < 0.1 });
        } else if (r < 0.8) {
          const [ch, code] = letterKey();
          this._post(ch, code, { ctrl: true });
        } else {
          const [key, code] = this.rng.choice([["F4", "F4"], ["Tab", "Tab"], ["1", "Digit1"], [" ", "Space"],
            ["ArrowLeft", "ArrowLeft"], ["Enter", "Enter"], ["Meta", "MetaLeft"], ["5", "Numpad5"], ["F11", "F11"]]);
          this._post(key, code, { alt: key === "F4" });
        }
      }
    } else if (!this.smokeQuitSent) {
      this.smokeQuitSent = true;
      log.info(`smoke: ${JSON.stringify(this.smokeStats)}, food alive=${this.spawner.foods.length}, eaten=${this.animal.eatenCount}; sending the exit keys`);
      if (this.cfg.input.quit_word) {
        for (const ch of "x" + this.cfg.input.quit_word) this._post(ch, `Key${ch.toUpperCase()}`);
      } else {
        if (!this.windowed) this._post("Escape", "Escape"); // full screen: plain Esc must not quit
        this._post("Escape", "Escape", { alt: true });
      }
    } else if (el > this.smokeEnd + 3.0) {
      log.error("smoke: the exit keys did not stop the app");
      this.exitCode = 3;
      this.running = false;
    }
  }

  // ------------------------------------------------------------------ shutdown
  quit() { this.running = false; }

  _shutdown() {
    if (this._done) return;
    this._done = true;
    log.info("shutting down");
    cancelAnimationFrame(this._raf);
    for (const [target, type, fn, o] of this._listeners) target.removeEventListener(type, fn, o);
    this._listeners = [];
    if (this.camera !== null) {
      try { this.camera.stop(); } catch (e) { log.error("camera stop failed", e); }
    }
    this.voice.stop();
    this.lock.release();
    document.body.classList.remove("hide-cursor");
    log.info("main loop ended");
    if (this.onExit) this.onExit(this.exitCode, this.smokeStats);
  }
}
