# PopCorn in the browser

The PopCorn toddler game, running entirely in a web browser. Every letter or number key pops a piece of food onto
the floor, with a pop, a big colourful letter or number, and a voice saying its name. A little animal (a **mouse**
with popcorn, a **pigeon** with bread crumbs, or a baby **elephant** in a banana plantation) walks to where the
child is looking, using the webcam, and eats the food.

This is a port of the desktop (Python/pygame) game. It looks and behaves the same: the scenes are generated from
the same random numbers, the animals and food are drawn with the same shapes and colours, the sounds are
synthesised with the same formulas, and the eye tracking uses the same MediaPipe face model, features,
calibration and filters.

## Privacy: everything stays on your computer

- All code, the face-tracking model, its WebAssembly runtime and the font are files in this folder. Nothing is
  loaded from other websites (no CDNs, no web fonts), and the page's Content Security Policy
  (`connect-src 'self'`) stops it from sending anything to any other server.
- **No telemetry, no analytics, no cookies, no accounts.**
- The camera picture is processed in a Web Worker inside the tab, frame by frame, in memory. It is never stored,
  recorded or uploaded. The camera is switched off when the game ends.
- Letter names are spoken with the built-in voice: 36 short sound clips in `assets/voice/`, made with the
  desktop game's own offline speech engine (Flite), so it sounds the same and works in every browser. In Options
  you can pick a voice installed on the computer instead (`localService` voices only). Online voices, which would
  send the words to a cloud service, are never used.
- Your settings and the last eye-tracking calibration are kept in this browser's `localStorage`. "Forget the saved
  calibration" in Options removes the calibration. The log stays in memory; "Save log" in Options writes it to a file
  on your computer only when you click it.

## Run it

### On GitHub Pages

Push this folder to a repository and enable Pages (Settings → Pages → deploy from the branch, root folder). Open
`https://<you>.github.io/<repo>/`. The `.nojekyll` file makes Pages serve every file as is.

### Locally

The page must come from a web server (browsers do not run modules, WebAssembly workers or the camera from
`file://` pages). From this folder:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/>. The camera only works on `https://` pages or on `localhost`.

### Browsers

Chrome or Edge (desktop) give the best result: they support the Keyboard Lock API, so in full screen the game
can catch Esc, Alt+Tab-like shortcuts and most browser shortcuts. Firefox and Safari run the game too, but a child
can leave full screen or the tab more easily there.

## Playing

1. Pick an animal on the home page.
2. Optionally open **Options** (see below).
3. Click **Play**. The first time, the browser asks for the camera; click Allow. The game goes full screen.
4. A star appears: the child follows it with their eyes for about 11 s (calibration). Then key mashing starts.

**How to quit:** press **Alt+Esc** (hold Alt, then press Esc). If you set a secret quit word, typing that word is
the only way out instead. In windowed mode, Esc quits.

**To recalibrate the eye tracking, type `c` `a` `l` `i`.**

What the browser does not let a page block: holding Esc always leaves full screen (the game takes full screen back
at the next key press), and closing the tab or pressing Ctrl+W shows a "Leave site?" question. If no camera is
found, or the camera is refused, the animal walks to the food on its own.

## Options (the desktop game's command-line flags)

| Option in the popup | Desktop flag | Meaning |
|---|---|---|
| Animal cards | `--animal {mouse,pigeon,elephant}` | Which animal and scene. |
| Where the child looks / Follow the mouse pointer / On its own | default / `--sim-gaze` / `--no-camera` | The gaze source. With the mouse pointer, moving it out of the game counts as "no gaze". |
| Camera | `--camera N` | Which camera. Click "Show camera names" to see their names (this asks for camera permission). |
| Calibration targets | `--calib-points {5,9}` | 5 (centre + corners, about 11 s) or 9 (adds the edge midpoints, about 20 s; more accurate). |
| Skip calibration | `--skip-calibration` | Start playing at once, with the last saved calibration if there is one. |
| Screen size in cm | `--screen-size WxH` | Physical size of the visible picture, used to judge the child's distance. Browsers cannot read it from the monitor, so set it for a better distance estimate (default: a typical 15.6" laptop, 34.4×19.4 cm). |
| Secret quit word | `--quit-word WORD` | Letters a–z, 3–16 long, must not overlap `cali`. Replaces Alt+Esc. |
| Windowed | `--windowed` | No full screen, Esc quits. For development. |
| Say the letter and number names | `--no-voice` (when off) | The built-in voice (the desktop game's Flite voice), or a voice installed on the computer. |
| Laser dot | `--laser` | Shows the gaze estimate as a red dot, the chase point as a ring, and the eye-to-screen distance. |
| Debug overlay | `--debug` | FPS, camera preview with eye/iris points and face box, raw/filtered gaze, target, mapping source. |

The popup also shows the equivalent desktop command line. The same options can be given as URL parameters, for
example in a link you share. They are applied once when the page opens, saved like settings chosen in Options, and
removed from the address bar, so reloading or going Back never re-applies them:

```
index.html?animal=elephant&laser&calib-points=9
index.html?windowed&sim-gaze&debug
index.html?quit-word=bubu&screen-size=34.4x19.3
```

Parameters: `animal`, `windowed`, `debug`, `sim-gaze`, `no-camera`, `skip-calibration`, `laser`, `calib-points`,
`quit-word`, `no-voice`, `screen-size`. Developers can add `smoke=SECONDS` for the self-test: the home page then says
the self-test is armed, and the next Play mashes random keys by itself, feeds a simulated gaze, then sends the exit
keys and shows the exit code on the home page (0 = passed). It runs once and is never saved.

## How it is built

Plain HTML, CSS and JavaScript modules. No build step and no dependencies to install.

| Desktop game | Browser version |
|---|---|
| pygame window, 1920×1080, `SCALED` | `<canvas>` with a 1920×1080 backing store, letterboxed to the window |
| pygame drawing, 2× supersampled characters | Canvas 2D with the same shapes and the same rig transforms |
| `random.Random(7)` backgrounds | `js/game/pyrandom.js`, a bit-exact port of CPython's Mersenne Twister |
| numpy sound synthesis + pygame.mixer | the same formulas into Web Audio buffers |
| Flite / eSpeak | the same Flite voice, as clips made by `tools/make_voice.py`; optionally a local Web Speech voice |
| OpenCV camera thread + MediaPipe (Python) | `getUserMedia` + MediaPipe Tasks for Web in a module Web Worker |
| `logs/calibration.json` | `localStorage` |
| keyboard grab | Fullscreen API + Keyboard Lock + Wake Lock + leave-page guard |

```
index.html, css/, js/home.js     home page and options popup
js/game/app.js                   main loop and state machine (WAITING → CALIBRATING → PLAYING)
js/game/render.js                drawing helpers, scenes, caches, character rig
js/game/animals/                 mouse, pigeon, elephant, steering
js/game/world/                   food, particles, spawner, banana plantation
js/game/gaze/                    camera, tracker worker, features, filters, calibration, mapping
js/game/audio.js, voice.js       synthesised sounds, spoken letters
vendor/mediapipe/                MediaPipe Tasks Vision 1.4.0 (unmodified) and its WebAssembly runtime
assets/models/face_landmarker.task, assets/fonts/DejaVuSans-Bold.ttf
```

## License

The game's own code is released under the MIT License, see `LICENSE`. The bundled third-party files below keep
their own licenses.

## Third-party files and licenses

- **MediaPipe Tasks Vision** 1.4.0 (`vendor/mediapipe/`) and the **Face Landmarker** model
  (`assets/models/face_landmarker.task`): © Google LLC, Apache License 2.0, see `vendor/mediapipe/LICENSE`.
- **Voice clips** (`assets/voice/`): made with CMU Flite (voice cmu_us_slt), © Carnegie Mellon University,
  free license, see `assets/voice/FLITE-LICENSE.txt`.
- **DejaVu Sans Bold** (`assets/fonts/`): Bitstream Vera / DejaVu fonts license, see
  `assets/fonts/DejaVu-LICENSE.txt`.
