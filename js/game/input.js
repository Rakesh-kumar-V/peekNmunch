// Letter/digit detection, held-key suppression, spawn rate limit and the magic-word buffer
// (port of KeyFilter in popcorn/input_lock.py), plus the browser's version of the keyboard grab.

import { log } from "./log.js";

/** Quitting: with a quit word, typing that word is the only way out. Without one, Alt+Esc quits. */
export class KeyFilter {
  constructor(quitWord, calibWord, maxPerSec) {
    this.quitWord = quitWord;
    this.calibWord = calibWord;
    this.bufLen = Math.max(quitWord.length, calibWord.length);
    this.buf = [];
    this.maxPerSec = maxPerSec;
    this.spawnTimes = [];
    this.held = new Set();
  }

  clearHeld() { this.held.clear(); }
  keyUp(code) { this.held.delete(code); }

  /** Map a KeyboardEvent to a letter a-z or digit 0-9, or null. Letters follow the keyboard layout (like
   * pygame's key symbols); digits come from the top row or the keypad (with or without Num Lock). */
  static symbolOf(e) {
    if (typeof e.key === "string" && /^[a-zA-Z]$/.test(e.key)) return e.key.toLowerCase();
    let m = /^Digit([0-9])$/.exec(e.code || "");
    if (m) return m[1];
    m = /^Numpad([0-9])$/.exec(e.code || "");
    if (m) return m[1];
    return null;
  }

  /** Returns {letter, spawn, word}. */
  keyDown(e, now) {
    const res = { letter: null, spawn: false, word: null };
    if (!this.quitWord && e.key === "Escape" && e.altKey) { res.word = "quit"; return res; }
    if (e.ctrlKey || e.altKey || e.metaKey) return res;
    const letter = KeyFilter.symbolOf(e);
    if (letter === null) return res;
    const code = e.code || e.key;
    if (this.held.has(code) || e.repeat) return res; // a held key is one press
    this.held.add(code);
    this.buf.push(letter);
    if (this.buf.length > this.bufLen) this.buf.shift();
    res.letter = letter;
    const word = this.buf.join("");
    if (this.quitWord && word.endsWith(this.quitWord)) res.word = "quit";
    else if (word.endsWith(this.calibWord)) res.word = "calib";
    if (this.spawnTimes.length < this.maxPerSec || now - this.spawnTimes[0] >= 1.0) {
      this.spawnTimes.push(now);
      if (this.spawnTimes.length > this.maxPerSec) this.spawnTimes.shift();
      res.spawn = true;
    }
    return res;
  }
}

/** Full screen + Keyboard Lock + screen wake lock: the closest a web page gets to the Python game's
 * keyboard grab. Re-applied on the next key press if the browser dropped it (e.g. after holding Esc). */
export class InputLock {
  constructor(enabled) {
    this.enabled = enabled;
    this.wakeLock = null;
    this._warned = false;
  }

  /** Must be called from a user gesture (click / key press). */
  async apply() {
    if (!this.enabled) return;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      }
    } catch (e) {
      log.warn("full screen was refused", e);
    }
    try {
      if (navigator.keyboard && navigator.keyboard.lock) {
        await navigator.keyboard.lock();
      } else if (!this._warned) {
        this._warned = true;
        log.warn("Keyboard Lock API not available in this browser: Esc and browser shortcuts cannot be blocked");
      }
    } catch (e) {
      log.warn("keyboard lock failed", e);
    }
    await this.keepAwake();
  }

  async keepAwake() {
    try {
      if ("wakeLock" in navigator && (!this.wakeLock || this.wakeLock.released)) {
        this.wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch (_) { /* not allowed (hidden tab, battery saver): harmless */ }
  }

  get lost() { return this.enabled && !document.fullscreenElement; }

  release() {
    try { if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock(); } catch (_) { /* */ }
    try { if (this.wakeLock) this.wakeLock.release(); } catch (_) { /* */ }
    this.wakeLock = null;
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (_) { /* */ }
  }
}
