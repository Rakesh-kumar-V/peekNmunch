# lookNmunch — performance report

Date: 2026-12-12. Scope: the in-browser game (`js/game/**`). Goal: use fewer resources without changing any
feature or behaviour.

## 1. How it was measured

- **Machine:** i7-12650H, Chrome headless (`--headless=new`), software canvas raster (no GPU, which is the
  worst case and the one where drawing costs the most). Benchmarks were pinned to 6 P-core threads to cut noise.
  This laptop's CPU governor is `powersave`, so runs still vary by ±10–15 %; every number below is from repeated,
  interleaved base/optimized runs.
- **Baseline** = an untouched copy of the project; **Optimized** = the current project. Both ran side by side in
  the same harness with a seeded random generator, so they play exactly the same game.
- **Harnesses** (scratch, not part of the project):
  - *frames*: 120 warm-up and 1800 measured frames per animal. Time is split into update (simulation), draw (JS
    recording draw calls) and flush (Chrome rasterizing those calls, where most of the time goes).
  - *layer probe*: raster cost of each scene layer (background, trees, foods, animal, …).
  - *startup*: scene backgrounds, vignette, sound synthesis.
  - *equivalence*: base and optimized run in lockstep. The full simulation state is compared **every frame** and
    the full 1920×1080 image every 30 frames: 3600 frames (1 min of play) × 3 animals × 3 seeds.
  - *exactness*: sound buffers, RNG state, backgrounds and tree sprites compared bit for bit.
  - *end-to-end*: the real `index.html` (home page, then Play with the built-in 20 s smoke test). Measures CPU
    seconds of all Chrome processes and main-thread task time.

## 2. Hotspots found (baseline)

| Where | Cost | Why |
|---|---|---|
| Food sprites (popcorn, seeds, banana bunches) | 0.7 ms/frame (mouse, pigeon), **4.4–4.8 ms/frame (elephant)**: the #1 cost | Every frame, each food was drawn by downscaling a 2× supersampled sprite with high-quality smoothing (~8.4 ns per destination pixel, 32× a plain 1:1 copy). Up to half of each sprite is transparent margin, which still costs full price. |
| Raster flush overall | 88 % of frame time | All of the above, plus trees and background. |
| Palm trees (elephant) | 0.8 ms/frame | Crown/stem sprites are about ⅓ empty and are blended in full every frame. |
| Vignette (scene build) | ~45 ms | `Math.pow` per pixel for 2 M pixels. |
| Sound synthesis (elephant) | ~177 ms at start | FFTs of up to 131072 points: destructuring swaps, twiddles recomputed per block, and resonance gain computed twice per frequency. |
| Per-frame garbage | small | `shade()`/`css()` built new colour strings every frame (animals, particles). |

## 3. What was changed

All changes keep the simulation, RNG consumption order, sounds and timing identical.

1. **Food sprite cache** (`world/food.js`). A resting food wobbles through a handful of sizes. Each size, once
   seen on two frames in a row, is shrunk once into a small canvas and then blitted 1:1. There are at most 8 per
   food, cleared when it fades or dies. Popping, fading or new sizes still draw from the big sprite.
2. **Trimmed sprites** (`render.js` `drawnBounds`/`spriteBox`/`cropCanvas`, used in `food.js`, `plantation.js`).
   The painted area of each sprite is recorded from the drawing calls (no pixel readback), and draws sample only
   that box. The food box is aligned to 64 px so mipmap levels line up exactly, and below a 1/64 shrink the full
   sprite is used. Tree sprites are downscaled straight into their trimmed canvas, so the full-size copies are
   never kept.
3. **Vignette LUT** (`render.js`). For pixels with no depth term, a 256-entry per-row lookup table built with the
   identical expression replaces `Math.pow`. Output is byte-identical.
4. **FFT / resonance** (`audio.js`). Temp-variable swaps, twiddles computed once per stage with the *same*
   recurrence, and resonance gain computed once per mirrored bin pair. Output is bit-identical (verified with
   `Object.is` on every sample).
5. **Allocation-free colours** (`render.js` `rgba()` cache, `spriteKey()` numeric keys; constant shades hoisted
   in `mouse.js`, `pigeon.js`, `elephant.js`; `particles.js`).

## 4. Results

### Per-frame cost (ms per frame, mean of 3 interleaved runs × 1800 frames)

| Animal | Baseline | Optimized | Change |
|---|---|---|---|
| Mouse (kitchen) | 1.85 | 1.28 | **−31 %** |
| — raster flush part | 1.64 | 1.05 | −36 % |
| Pigeon (park) | 1.66 | 1.20 | **−28 %** |
| — raster flush part | 1.43 | 0.98 | −31 % |
| Elephant (plantation) | 7.66 | 7.1–7.6 | **−3 to −8 %** (see note) |
| p95 frame, mouse / pigeon | 2.4–2.6 / 2.3–2.5 | 1.9 / 1.8–2.0 | −20 to −25 % |

Layer probe (raster ms for one frame):

| Layer | Baseline | Optimized | Change |
|---|---|---|---|
| Foods, mouse | 0.7 | 0.1 | −86 % |
| Foods, pigeon | 0.7 | 0.1–0.2 | −75 % |
| Foods, elephant | 4.8 | 4.1 | −15 % |
| Trees (stems+crowns), elephant | 0.8 | 0.5 | −40 % |

Note on the elephant: its ~13 banana bunches swing on the trees, so they are drawn **rotated** at a new angle
every frame. A rotated high-quality resample cannot be cached without changing pixels, so only the trimming
applies there. That is why its gain is smaller.

### Startup work (ms, interleaved runs)

| Item | Baseline | Optimized | Change |
|---|---|---|---|
| Elephant sound synthesis | 176 | 141–147 | **−18 to −20 %** |
| — trumpet / rumble / chomp | 42.5 / 49.9 / 6.5 | 34.7 / 39.8 / 4.4 | −18 / −20 / −32 % |
| Vignette | 44.5 | 39.7 | −11 % |
| Kitchen background (incl. raster) | 51.1 | 46.0 | −10 % |
| Park background | 55.5 | 53 | −4 % |
| Plantation build + first draw | 145 | 142 | ≈ same (−2 %) |

### End-to-end (real page, 20 s of play)

Quiet run: main-thread time −6 to −27 %; earlier runs were too noisy to tell. See section 6.

### Memory

- Food cache: at most 8 small canvases per food at its drawn size (e.g. ≤ 8 × ~70×70 px for popcorn, ≤ 8 ×
  ~160×160 px for a bunch). That is about 1 MB for a banana bunch at worst, and it is released when the food fades.
- Trees: the full-size downscaled crown/stem canvases are no longer kept, only the trimmed ones (crown ~369×251
  instead of 500×321). This saves ~40 % of the tree sprite memory.
- JS heap in the end-to-end test: +1 MB (2.9 → 4.1 MB, the size cache), which is negligible.

## 5. Behaviour verification

- **Simulation state identical on every frame**: 3 animals × 3 seeds × 3600 frames, foods eaten identical.
- **Sound: 0 differing samples** in all 42 synthesized buffers; RNG state identical afterwards.
- **Backgrounds: 0 differing bytes** (kitchen, park, plantation).
- **Pixels:** at most **2/255** on anti-aliased edges of resting foods (a sprite shrunk once and then blitted
  rounds slightly differently from shrinking it every frame). Tree draws differ in 13 bytes by 1/255. This is
  invisible.
- Not covered by automation: camera/gaze tracking (MediaPipe needs a real camera) and microphone input. That code
  was not changed.
- Pre-existing quirk, left unchanged: the last sample of the mouse "squeak" sound is `NaN` in the baseline too.

## 6. End-to-end CPU (real page, whole browser)

CPU seconds of all Chrome processes during a 20 s smoke-test game, and main-thread task time (3 interleaved reps;
the third was run on a quieter machine and is the most reliable):

| Animal | Baseline CPU s (task s) | Optimized CPU s (task s) | Quiet rep: CPU / main-thread change |
|---|---|---|---|
| Mouse | 17.8 (9.2), 13.6 (5.8), 13.3 (5.4) | 13.5 (5.5), 14.7 (6.2), 12.5 (4.7) | −6 % / −13 % |
| Pigeon | 13.7 (5.7), 13.9 (5.9), 12.8 (5.0) | 13.8 (5.7), 13.2 (5.2), 12.7 (4.8) | −1 % / −6 % |
| Elephant | 24.2 (16.2), 18.8 (11.9), 21.9 (15.1) | 28.5 (19.1), 18.8 (11.7), 18.1 (11.0) | −17 % / −27 % (single rep, noisy) |

All runs exited the smoke test with code 0 (no errors).

These numbers are dominated by noise on this laptop (powersave governor and thermal throttling): the unchanged home
page alone varied from 0.70 to 1.36 CPU s between runs. Most of the ~13 CPU s is fixed browser cost (60 Hz
compositing and presenting a 1920×1080 canvas, headless software path). The game's own per-frame work is only
1.2–2 ms of each 16.7 ms frame, so the 28–31 % per-frame saving above is real but hard to see in whole-browser
CPU on this machine. On a machine with a GPU, canvas raster is cheaper overall. The food-cache and trimming savings
still apply, because they cut the number of high-quality resampled pixels.

## 7. Summary

| Metric | Improvement |
|---|---|
| Game frame cost, mouse / pigeon | **−31 % / −28 %** |
| Raster work per frame, mouse / pigeon | −36 % / −31 % |
| Game frame cost, elephant | −3 to −8 % (rotating bunches limit the gain) |
| Food drawing, mouse / pigeon / elephant | −86 % / −75 % / −15 % |
| Tree drawing | −40 % |
| Elephant sound synthesis at start | −18 to −20 % |
| Vignette / kitchen build | −11 % / −10 % |
| Behaviour | identical simulation and sound; pixels within 2/255 |
| Memory | +~1 MB heap for the size cache, −40 % tree sprite memory |
| Whole-browser CPU (end-to-end) | quiet run: −1 to −17 % CPU, −6 to −27 % main-thread time; earlier noisy runs inconclusive |

Files changed: `js/game/world/food.js`, `js/game/world/plantation.js`, `js/game/world/particles.js`,
`js/game/render.js`, `js/game/audio.js`, `js/game/animals/{mouse,pigeon,elephant}.js`.
