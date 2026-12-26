// Logging: to the browser console and to an in-memory ring buffer (the options popup can save it as a
// file on this computer). Nothing is ever sent anywhere.

const MAX = 2000;
const lines = [];

function stamp() {
  const d = new Date();
  return d.toTimeString().slice(0, 8) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

function add(level, msg, err) {
  let line = `${stamp()} ${level.padEnd(7)} ${msg}`;
  if (err) line += ` :: ${err && err.stack ? err.stack : err}`;
  lines.push(line);
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  const fn = level === "ERROR" ? console.error : level === "WARNING" ? console.warn : console.log;
  fn.call(console, "[lookNmunch] " + msg, err || "");
}

export const log = {
  info: (m) => add("INFO", m),
  warn: (m, e) => add("WARNING", m, e),
  error: (m, e) => add("ERROR", m, e),
  text: () => lines.join("\n"),
};
