# PopCorn in the browser: implementation plan

Goal: the whole PopCorn game (mouse, pigeon, elephant, gaze tracking, calibration, sounds, spoken letters)
running in a web browser from a GitHub Pages site, with **everything executed locally** in the visitor's
browser, **no telemetry**, and **no change to how the game looks**.

## Technology choices

| Python original | Browser port | Why |
|---|---|---|
| pygame window, 1920×1080 logical surface, `SCALED` | one `<canvas>` with a 1920×1080 backing store, CSS-scaled and letterboxed | the same logical resolution, so every coordinate and size from the Python code carries over unchanged |
| pygame.draw / gfxdraw, 2× supersampled character rig | Canvas 2D paths; the `Rig` keeps the same local → scratch transform | identical geometry; canvas anti-aliasing replaces the 2× supersample + smoothscale (same result) |
| `random.Random(7)` for the painted backgrounds | `PyRandom`: a port of CPython's Mersenne Twister, seeding, `random/uniform/randint/choice/choices` | the kitchen floor, park and plantation are generated from the same random numbers, so they come out the same |
| numpy sound synthesis → pygame.mixer | the same formulas into Float32Arrays → Web Audio `AudioBuffer`s | same sounds, no audio files |
| Flite / eSpeak via ctypes | Web Speech API, **local voices only** (`voice.localService === true`) | network voices would send the letters to a cloud service, so they are never used |
| OpenCV camera thread + MediaPipe Tasks (Python) | `getUserMedia` + MediaPipe Tasks for Web **vendored in the repo**, running in a **module Web Worker** | the same face landmarker model and features; the worker keeps the game loop smooth like the Python thread did |
| numpy linear algebra (ridge fit, LOO) | small hand-written solver (in `gaze/mapping.js`) | no dependencies |
| `logs/calibration.json` | `localStorage` (this browser only) | nothing leaves the computer |
| keyboard grab (Wayland shortcut inhibitor) | Fullscreen API + Keyboard Lock API + `beforeunload` guard + Screen Wake Lock | the closest the browser allows |
| command-line flags | a home page with an **Options** popup (and optional URL parameters to pre-fill it) | same options, no terminal |

No build step and no framework: plain ES modules, so the folder can be served as is (GitHub Pages or
`python3 -m http.server`). Third-party code: only `@mediapipe/tasks-vision` (Apache-2.0) and the DejaVu
Sans Bold font (the same font the Python game uses for the big letters), both stored in the repo.

**No telemetry, enforced:** a strict Content-Security-Policy (`default-src 'self'`) blocks every request
to another origin, there are no analytics, fonts or CDNs, and the MediaPipe files were checked for
network calls (there are none; it loads its WASM and model from our own folder).

## Module map (Python → JS)

```
popcorn/config.py            -> js/game/config.js
popcorn/mathutil.py          -> js/game/mathutil.js (+ pyrandom.js, vec.js)
popcorn/render.py            -> js/game/render.js
popcorn/audio.py             -> js/game/audio.js (+ dsp.js: FFT)
popcorn/voice.py             -> js/game/voice.js
popcorn/input_lock.py        -> js/game/input.js
popcorn/app.py               -> js/game/app.js
popcorn/animals/*.py         -> js/game/animals/*.js
popcorn/world/*.py           -> js/game/world/*.js
popcorn/gaze/filters.py      -> js/game/gaze/filters.js
popcorn/gaze/mapping.py      -> js/game/gaze/mapping.js
popcorn/gaze/calibration.py  -> js/game/gaze/calibration.js
popcorn/gaze/camera.py       -> js/game/gaze/camera.js   (main thread: camera + frame pump)
popcorn/gaze/tracker.py      -> js/game/gaze/worker.js   (worker: MediaPipe + face lock)
popcorn/gaze/features.py     -> js/game/gaze/features.js (used by the worker)
popcorn/__main__.py (CLI)    -> index.html + js/home.js (home page, options popup)
```

## Command-line flags → Options popup

| Flag | Option |
|---|---|
| `--animal` | animal cards on the home page |
| `--windowed` | "Play in a window (development)" |
| `--debug` | "Debug overlay" |
| `--sim-gaze` | "Use the mouse as the gaze" |
| `--no-camera` | "Use the camera" off |
| `--skip-calibration` | "Skip calibration" |
| `--camera N` | camera list |
| `--laser` | "Laser pointer" |
| `--calib-points {5,9}` | "Calibration points" |
| `--quit-word WORD` | "Secret quit word" (same validation rules) |
| `--no-voice` | "Say letters and numbers" off (+ choice of local voice) |
| `--screen-size WxH` | "Screen size (cm)" (browsers cannot read the EDID) |
| `--smoke-seconds` | hidden URL parameter `?smoke=20` (self-test) |

## Browser limits (documented in the README)

* A web page cannot block OS shortcuts (Super, Alt+Tab, Ctrl+Alt+Del). In full screen, Keyboard Lock
  (Chrome/Edge) captures Esc, Ctrl+W and most browser shortcuts; holding Esc for 2 s always leaves
  full screen (browser rule). The game re-enters full screen on the next key press.
* The camera needs a secure origin: `https://` (GitHub Pages) or `http://localhost`. Opening
  `index.html` as a `file://` does not work for ES modules and WASM, so a tiny local server is used.

## Steps

1. Core: config, math, PyRandom, render helpers, backgrounds, caches, Rig.
2. World: food, particles, spawner, plantation; animals: steering, base, mouse, pigeon, elephant.
3. Audio synthesis and voice.
4. Gaze: filters, mapping, calibration, camera + worker.
5. App loop (fixed 1/120 s step, states WAITING → CALIBRATING → PLAYING), input, quit word, laser, debug.
6. Home page + options popup + settings persistence.
7. Verify in a browser: each animal, sim-gaze, smoke test, real camera, compare screenshots with the
   Python game.
