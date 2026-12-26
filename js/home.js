// Home page: animal choice, the options popup (the desktop game's command-line flags), and starting the game.
// Settings are kept in this browser's localStorage only.

import { App, loadGameFont } from "./game/app.js";
import { makeConfig } from "./game/config.js";
import { log } from "./game/log.js";
import { localVoices } from "./game/voice.js";
import { listCameras } from "./game/gaze/camera.js";
import { clearSavedCalibration } from "./game/gaze/mapping.js";
import * as render from "./game/render.js";
import { W, H } from "./game/render.js";
import { PyRandom } from "./game/pyrandom.js";
import { V2 } from "./game/vec.js";
import { Particles } from "./game/world/particles.js";
import { buildPlantation } from "./game/world/plantation.js";
import { Mouse } from "./game/animals/mouse.js";
import { Pigeon } from "./game/animals/pigeon.js";
import { Elephant } from "./game/animals/elephant.js";

document.documentElement.classList.add("js-ok");

const STORE = "looknmunch.options";
const LEGACY_STORE = "popcorn.options"; // the game's old name: still read, so saved options carry over
const CALIB_WORD = makeConfig().input.calib_word;
const DEFAULTS = {
  animal: "mouse", gaze: "camera", cameraId: "", calibPoints: 5, skipCalibration: false, screenW: "", screenH: "",
  quitWord: "", windowed: false, voice: true, voiceURI: "", laser: false, debug: false,
};

const $ = (id) => document.getElementById(id);
let state = loadState();
let smokeSeconds = 0;
let cameras = [];
let app = null;
let audioCtx = null;

function loadState() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(STORE) || localStorage.getItem(LEGACY_STORE) || "{}") || {}; } catch (_) { s = {}; }
  return { ...DEFAULTS, ...s };
}

function saveState() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (_) { /* private mode: fine */ }
}

// ---------------------------------------------------------------- URL parameters (same names as the flags)
/** Settings in the address (a shared link) are applied once, saved like any other setting (so they show in
 * Options), and then removed from the address bar, so a reload or the Back button never replays them. */
function applyUrl() {
  const p = new URLSearchParams(location.search);
  if (![...p.keys()].length) return;
  const flag = (k) => p.has(k) && p.get(k) !== "0" && p.get(k) !== "false";
  if (["mouse", "pigeon", "elephant"].includes(p.get("animal"))) state.animal = p.get("animal");
  if (flag("windowed")) state.windowed = true;
  if (flag("debug")) state.debug = true;
  if (flag("laser")) state.laser = true;
  if (flag("skip-calibration")) state.skipCalibration = true;
  if (flag("no-voice")) state.voice = false;
  if (flag("sim-gaze")) state.gaze = "mouse";
  if (flag("no-camera")) state.gaze = "none";
  if (["5", "9"].includes(p.get("calib-points"))) state.calibPoints = Number(p.get("calib-points"));
  if (p.has("quit-word")) state.quitWord = p.get("quit-word");
  if (p.has("screen-size")) {
    const m = /^\s*([\d.]+)\s*x\s*([\d.]+)\s*(cm)?\s*$/i.exec(p.get("screen-size"));
    if (m) { state.screenW = m[1]; state.screenH = m[2]; }
  }
  if (p.has("smoke")) smokeSeconds = Math.max(0, Number(p.get("smoke")) || 0); // developer self-test, never saved
  saveState();
  history.replaceState(null, "", location.pathname + location.hash);
}

// ---------------------------------------------------------------- validation (same rules as the desktop game)
function quitWordError(text) {
  const w = (text || "").trim().toLowerCase();
  if (!w) return null;
  if (!/^[a-z]+$/.test(w)) return "Only the letters a–z are allowed.";
  if (w.length < 3 || w.length > 16) return "Must be 3 to 16 letters long (4 or more is safer).";
  if (w.endsWith(CALIB_WORD) || CALIB_WORD.endsWith(w)) return `Must not overlap the recalibration word '${CALIB_WORD}'.`;
  return null;
}

function screenSize() {
  const w = parseFloat(state.screenW), h = parseFloat(state.screenH);
  if (!state.screenW && !state.screenH) return { value: null, error: null };
  if (!(w >= 10 && w <= 300 && h >= 5 && h <= 200)) return { value: null, error: "Screen size out of range (10–300 cm wide, 5–200 cm high)." };
  return { value: [w, h], error: null };
}

function errors() {
  const e = [];
  const q = quitWordError(state.quitWord);
  if (q) e.push(`Quit word: ${q}`);
  const s = screenSize().error;
  if (s) e.push(s);
  return e;
}

// ---------------------------------------------------------------- equivalent command line
function commandLine() {
  const a = ["./run.sh"];
  if (state.animal !== "mouse") a.push("--animal", state.animal);
  if (state.windowed) a.push("--windowed");
  if (state.debug) a.push("--debug");
  if (state.gaze === "mouse") a.push("--sim-gaze");
  if (state.gaze === "none") a.push("--no-camera");
  if (state.gaze === "camera") {
    if (state.skipCalibration) a.push("--skip-calibration");
    const i = cameras.findIndex((c) => c.deviceId === state.cameraId);
    if (state.cameraId && i > 0) a.push("--camera", String(i));
    if (Number(state.calibPoints) === 9) a.push("--calib-points", "9");
    const s = screenSize().value;
    if (s) a.push("--screen-size", `${s[0]}x${s[1]}`);
  }
  if (state.laser) a.push("--laser");
  const q = state.quitWord.trim().toLowerCase();
  if (q) a.push("--quit-word", $("quit-word").type === "text" ? q : "•".repeat(q.length));
  if (!state.voice) a.push("--no-voice");
  return a.join(" ");
}

// ---------------------------------------------------------------- UI
function refresh() {
  for (const c of document.querySelectorAll(".card")) c.setAttribute("aria-pressed", String(c.dataset.animal === state.animal));
  const gazeTxt = { camera: "goes where the child looks (camera)", mouse: "follows the mouse pointer", none: "walks on its own (no camera)" }[state.gaze];
  const q = state.quitWord.trim();
  const parts = [`The ${state.animal} ${gazeTxt}`, state.windowed ? "in a window (Esc quits)" : "full screen",
    q ? "quit with your secret word" : "quit with Alt+Esc"];
  if (!state.voice) parts.push("letters not spoken");
  if (state.laser) parts.push("laser dot");
  if (state.debug) parts.push("debug overlay");
  $("summary").textContent = parts.join(" · ");
  $("quit-help").innerHTML = state.windowed
    ? "Press <kbd>Esc</kbd> (windowed mode)."
    : q ? "Type your secret quit word. To recalibrate the eye tracking, type <kbd>c</kbd> <kbd>a</kbd> <kbd>l</kbd> <kbd>i</kbd>."
      : "Press <kbd>Alt</kbd>+<kbd>Esc</kbd>. To recalibrate the eye tracking, type <kbd>c</kbd> <kbd>a</kbd> <kbd>l</kbd> <kbd>i</kbd>.";
  // options form
  for (const r of document.querySelectorAll('input[name="gaze"]')) r.checked = r.value === state.gaze;
  $("camera-set").disabled = state.gaze !== "camera";
  $("camera").value = state.cameraId;
  if ($("camera").value !== state.cameraId) $("camera").value = "";
  $("calib-points").value = String(state.calibPoints);
  $("skip-calibration").checked = state.skipCalibration;
  $("screen-w").value = state.screenW;
  $("screen-h").value = state.screenH;
  $("quit-word").value = state.quitWord;
  $("windowed").checked = state.windowed;
  $("voice").checked = state.voice;
  $("voice-name").disabled = !state.voice;
  $("voice-name").value = state.voiceURI;
  if ($("voice-name").value !== state.voiceURI) $("voice-name").value = "";
  $("laser").checked = state.laser;
  $("debug").checked = state.debug;
  const qe = quitWordError(state.quitWord);
  $("quit-word-msg").textContent = qe || "Letters a–z, 3–16 long (4 or more is safer). Typing it is then the only way out; Alt+Esc no longer works.";
  $("quit-word-msg").classList.toggle("error", !!qe);
  $("cmdline").textContent = commandLine();
}

function readForm() {
  state.gaze = document.querySelector('input[name="gaze"]:checked')?.value || "camera";
  state.cameraId = $("camera").value;
  state.calibPoints = Number($("calib-points").value);
  state.skipCalibration = $("skip-calibration").checked;
  state.screenW = $("screen-w").value;
  state.screenH = $("screen-h").value;
  state.quitWord = $("quit-word").value;
  state.windowed = $("windowed").checked;
  state.voice = $("voice").checked;
  state.voiceURI = $("voice-name").value;
  state.laser = $("laser").checked;
  state.debug = $("debug").checked;
  saveState();
  refresh();
}

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

async function fillCameras(ask) {
  if (ask) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      s.getTracks().forEach((t) => t.stop());
    } catch (e) {
      setStatus(`Camera not available: ${e && e.name ? e.name : e}`, true);
    }
  }
  cameras = await listCameras();
  const sel = $("camera");
  sel.replaceChildren(new Option("Default camera", ""));
  cameras.forEach((c, i) => sel.add(new Option(c.label || `Camera ${i + 1}`, c.deviceId)));
  refresh();
}

async function fillVoices() {
  const voices = await localVoices();
  const sel = $("voice-name");
  sel.replaceChildren(new Option("Built-in voice (same as the desktop game)", ""));
  for (const v of voices) sel.add(new Option(`${v.name} (${v.lang}, on this computer)`, v.voiceURI));
  $("voice-msg").textContent = "The built-in voice comes with the game and works in every browser. "
    + (voices.length ? "Voices installed on this computer can be chosen too; online voices are never used."
      : "This browser has no voices installed on the computer to choose from; online voices are never used.");
  refresh();
}

function saveLog() {
  const blob = new Blob([log.text() + "\n"], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `looknmunch-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- thumbnails: the real scenes, drawn by the game code
function drawThumb(canvas, kind) {
  const ctx = canvas.getContext("2d");
  const cfg = makeConfig();
  const rng = new PyRandom(1);
  let bg, trees = [];
  if (kind === "elephant") [bg, trees] = buildPlantation(new PyRandom(7), cfg.display, cfg.display.supersample);
  else if (kind === "mouse") bg = render.buildKitchenFloor(new PyRandom(7));
  else bg = render.buildPark(new PyRandom(7));
  const full = render.makeCanvas(W, H);
  const g = full.getContext("2d");
  g.drawImage(bg, 0, 0);
  try {
    const particles = new Particles(16, 1, null, null, rng, 0);
    const audio = { ok: false, play() {} };
    const C = kind === "elephant" ? Elephant : kind === "pigeon" ? Pigeon : Mouse;
    const animal = new C(cfg[kind], cfg.display, rng, particles, audio, new V2(W * 0.5, H * 0.8));
    for (let i = 0; i < 30; i++) animal.update(1 / 120, []);
    animal.drawShadow(g, new render.ShadowCache());
    const items = trees.map((t) => [t.y, -1, t]).concat([[animal.pos.y, 1, animal]]);
    items.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    for (const [, , o] of items) o.draw(g);
  } catch (e) {
    log.warn(`thumbnail ${kind}: animal not drawn`, e);
    for (const t of trees) t.draw(g);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(full, 0, 0, canvas.width, canvas.height);
}

function drawThumbs() {
  const cards = [...document.querySelectorAll(".card")];
  let i = 0;
  const next = () => {
    if (i >= cards.length) return;
    const c = cards[i++];
    try { drawThumb(c.querySelector("canvas"), c.dataset.animal); } catch (e) { log.warn("thumbnail failed", e); }
    setTimeout(next, 30);
  };
  setTimeout(next, 30);
}

// ---------------------------------------------------------------- play
async function play() {
  if (app) return;
  const errs = errors();
  if (errs.length) {
    setStatus(errs.join(" "), true);
    openOptions();
    return;
  }
  setStatus("");
  // Full screen and audio must be started right inside the click.
  if (!state.windowed && document.documentElement.requestFullscreen && !document.fullscreenElement) {
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch((e) => log.warn("full screen was refused", e));
  }
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = AC ? new AC({ latencyHint: "interactive" }) : null;
    }
    if (audioCtx && audioCtx.state !== "running") audioCtx.resume();
  } catch (e) {
    log.warn("audio unavailable; continuing without sound", e);
    audioCtx = null;
  }
  $("home").hidden = true;
  $("stage").hidden = false;
  $("loading").hidden = false;
  document.body.classList.add("playing");
  await loadGameFont();
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  const q = state.quitWord.trim().toLowerCase();
  const opts = {
    animal: state.animal, windowed: state.windowed, debug: state.debug,
    simGaze: state.gaze === "mouse", noCamera: state.gaze === "none",
    skipCalibration: state.skipCalibration, cameraId: state.cameraId, laser: state.laser,
    calibPoints: Number(state.calibPoints), quitWord: q, noVoice: !state.voice, voiceURI: state.voiceURI,
    screenSizeCm: state.gaze === "camera" ? screenSize().value : null, smokeSeconds,
  };
  log.info(`=== lookNmunch starting: ${JSON.stringify({ ...opts, quitWord: q ? "(set)" : "(none: Alt+Esc)", cameraId: opts.cameraId ? "(chosen)" : "(default)" })} ===`);
  try {
    app = new App(opts, $("game"), audioCtx, onExit);
    if (opts.debug) window.__lookNmunchApp = app; // for poking at the game from the devtools console
    $("loading").hidden = true;
    app.start();
  } catch (e) {
    log.error("failed to start the game", e);
    app = null;
    onExit(1, null, e);
  }
}

function onExit(code, stats, err) {
  app = null;
  delete window.__lookNmunchApp;
  $("stage").hidden = true;
  $("home").hidden = false;
  document.body.classList.remove("playing", "hide-cursor");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (audioCtx && audioCtx.state === "running") audioCtx.suspend().catch(() => {});
  if (err) setStatus(`The game could not start: ${err.message || err}. "Save log" in Options has the details.`, true);
  else if (smokeSeconds > 0) {
    setStatus(`Self-test finished with exit code ${code} ${JSON.stringify(stats || {})}`, code !== 0);
    smokeSeconds = 0; // runs once; the next Play is a normal game
  }
  else setStatus(code === 0 ? "" : `The game ended with code ${code}.`, code !== 0);
  window.__lookNmunchExit = { code, stats };
  $("play").focus();
}

function openOptions() {
  refresh();
  $("options").showModal();
}

// ---------------------------------------------------------------- wiring
function init() {
  applyUrl();
  for (const c of document.querySelectorAll(".card")) {
    c.addEventListener("click", () => { state.animal = c.dataset.animal; saveState(); refresh(); });
  }
  $("play").addEventListener("click", play);
  $("open-options").addEventListener("click", openOptions);
  $("options-form").addEventListener("input", readForm);
  $("options-form").addEventListener("change", readForm);
  $("find-cameras").addEventListener("click", () => fillCameras(true));
  $("show-word").addEventListener("click", () => {
    const i = $("quit-word");
    i.type = i.type === "password" ? "text" : "password";
    $("show-word").textContent = i.type === "password" ? "Show" : "Hide";
    refresh();
  });
  $("clear-calibration").addEventListener("click", () => {
    clearSavedCalibration();
    $("clear-calibration").textContent = "Saved calibration forgotten";
  });
  $("save-log").addEventListener("click", saveLog);
  $("reset").addEventListener("click", () => {
    const animal = state.animal;
    state = { ...DEFAULTS, animal };
    saveState();
    refresh();
  });
  $("options").addEventListener("close", () => { if (errors().length) setStatus(errors().join(" "), true); else setStatus(""); });
  refresh();
  fillCameras(false);
  fillVoices();
  loadGameFont();
  drawThumbs();
  $("play").disabled = false;
  if (!window.isSecureContext) setStatus("The camera only works on https:// or http://localhost pages.", true);
  if (smokeSeconds > 0) {
    setStatus(`Self-test armed: Play will press random keys by itself for ${smokeSeconds} s, then quit. Reload the page to cancel.`, true);
  }
}

init();
