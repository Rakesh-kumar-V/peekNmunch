// Spoken letter and number names (browser counterpart of popcorn/voice.py).
//
// Default: the built-in voice. assets/voice/*.wav were made with the desktop game's own offline engine
// (Flite, voice "slt") and processing, so the game sounds the same in every browser, with no speech engine
// needed (tools/make_voice.py remakes them). They are decoded once into Web Audio buffers, so a key press
// plays its word at once. Speech has its own "channel": a new key cuts off the word still playing, so the
// voice never lags behind a key-mashing child.
//
// Optional: a speech voice installed on this computer (Web Speech API), restricted to voices that run
// locally (voice.localService === true). Network voices would send each word to a cloud service, so they
// are never offered.

import { log } from "./log.js";

export const SYMBOLS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];

// How each symbol is said by a system voice. Spelled out, because a lone "A" is often read as "uh".
export const SPOKEN = {
  A: "ay", B: "bee", C: "see", D: "dee", E: "ee", F: "eff", G: "jee", H: "aitch", I: "eye", J: "jay",
  K: "kay", L: "ell", M: "em", N: "en", O: "oh", P: "pee", Q: "cue", R: "ar", S: "ess", T: "tee",
  U: "you", V: "vee", W: "double you", X: "ex", Y: "why", Z: "zee",
  0: "zero", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine",
};

/** Resolves to the list of local (offline) system voices. Voices load asynchronously in some browsers. */
export function localVoices(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) { resolve([]); return; }
    const pick = () => speechSynthesis.getVoices().filter((v) => v.localService);
    if (speechSynthesis.getVoices().length) { resolve(pick()); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(pick()); } };
    speechSynthesis.addEventListener("voiceschanged", finish, { once: true });
    setTimeout(finish, timeoutMs);
  });
}

const clipCache = new WeakMap(); // AudioContext -> Promise<Map<symbol, AudioBuffer>>

/** Decode the built-in clips once per AudioContext. */
function loadClips(ctx) {
  if (!clipCache.has(ctx)) {
    const base = new URL("../../assets/voice/", import.meta.url);
    const one = async (sym) => {
      const r = await fetch(new URL(`${sym}.wav`, base));
      if (!r.ok) throw new Error(`${sym}.wav: HTTP ${r.status}`);
      return [sym, await ctx.decodeAudioData(await r.arrayBuffer())];
    };
    clipCache.set(ctx, Promise.allSettled(SYMBOLS.map(one)).then((res) => {
      const out = new Map();
      for (const r of res) {
        if (r.status === "fulfilled") out.set(r.value[0], r.value[1]);
        else log.warn("could not load a voice clip", r.reason);
      }
      return out;
    }));
  }
  return clipCache.get(ctx);
}

export class Voice {
  /** cfg: config.voice. audio: the game's Audio (its AudioContext plays the built-in voice). */
  constructor(cfg, audio) {
    this.cfg = cfg;
    this.ready = false;
    this.clips = null;    // built-in voice
    this.system = null;   // or a local system voice
    this.ctx = audio && audio.ok ? audio.ctx : null;
    this.current = null;
    if (!cfg.enabled) { log.info("spoken letters off (disabled)"); return; }
    if (cfg.voiceURI) this._useSystem(cfg.voiceURI);
    else this._useBuiltIn();
  }

  _useBuiltIn() {
    if (!this.ctx) { log.info("spoken letters off (no audio)"); return; }
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this.cfg.volume;
    this.gain.connect(this.ctx.destination);
    loadClips(this.ctx).then((clips) => {
      this.clips = clips;
      this.ready = clips.size > 0;
      log.info(this.ready ? `spoken letters ready: built-in voice (flite slt), ${clips.size} words`
        : "built-in voice clips could not be loaded; letters will not be spoken");
    });
  }

  _useSystem(uri) {
    localVoices().then((voices) => {
      const v = voices.find((x) => x.voiceURI === uri);
      if (v) {
        this.system = v;
        this.ready = true;
        log.info(`spoken letters ready: ${v.name} (${v.lang}, local system voice)`);
      } else {
        log.info("the chosen system voice is not available here; using the built-in voice");
        this._useBuiltIn();
      }
    });
  }

  say(symbol) {
    if (!this.ready) return;
    const sym = symbol.toUpperCase();
    try {
      if (this.system) {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(this.cfg.spoken[sym] || SPOKEN[sym] || sym);
        u.voice = this.system;
        u.lang = this.system.lang;
        u.volume = this.cfg.volume;
        u.pitch = Math.min(2, this.cfg.pitch);
        u.rate = this.cfg.rate;
        speechSynthesis.speak(u);
        return;
      }
      const buf = this.clips.get(sym);
      if (!buf) return;
      if (this.ctx.state !== "running") this.ctx.resume();
      this._stopCurrent();
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain);
      src.onended = () => { if (this.current === src) this.current = null; };
      src.start();
      this.current = src;
    } catch (e) {
      log.error("could not speak " + symbol, e);
    }
  }

  _stopCurrent() {
    if (!this.current) return;
    try { this.current.stop(); } catch (_) { /* already ended */ }
    this.current = null;
  }

  stop() {
    this._stopCurrent();
    try { if (this.system) speechSynthesis.cancel(); } catch (_) { /* ignore */ }
  }
}
