export var FLICKS_PER_SECOND = 10000000;

var DIGITS_ONLY = /^\d+$/;

function isNonNegativeInteger(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && Number.isInteger(v);
}

export function parseRate(value) {
  if (typeof value !== "string" || value.length === 0) return null;
  if (value.indexOf("/") !== -1) {
    var slashParts = value.split("/");
    if (slashParts.length !== 2) return null;
    if (!DIGITS_ONLY.test(slashParts[0]) || !DIGITS_ONLY.test(slashParts[1])) return null;
    var num = parseInt(slashParts[0], 10);
    var den = parseInt(slashParts[1], 10);
    if (num === 0 || den === 0) return null;
    return { num: num, den: den, fps: num / den };
  }
  if (!DIGITS_ONLY.test(value)) return null;
  var fps = parseInt(value, 10);
  if (isNaN(fps) || fps <= 0) return null;
  return { num: fps, den: 1, fps: fps };
}

export function parseTimecode(str, fps) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim();
  if (!trimmed) return null;
  var parts = trimmed.split(":");
  if (parts.length !== 4) return null;
  for (var i = 0; i < 4; i++) {
    if (!DIGITS_ONLY.test(parts[i])) return null;
  }
  var h = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var s = parseInt(parts[2], 10);
  var f = parseInt(parts[3], 10);
  if (m >= 60 || s >= 60) return null;
  if (f >= Math.ceil(fps)) return null;
  var totalSeconds = h * 3600 + m * 60 + s;
  return totalSeconds * Math.ceil(fps) + f;
}

export function framesToTimecode(totalFrames, rate) {
  if (!isNonNegativeInteger(totalFrames)) return null;
  var fps = Math.ceil(rate.fps);
  var f = totalFrames % fps;
  var remaining = Math.floor(totalFrames / fps);
  var s = remaining % 60;
  remaining = Math.floor(remaining / 60);
  var m = remaining % 60;
  var h = Math.floor(remaining / 60);
  return pad2(h) + ":" + pad2(m) + ":" + pad2(s) + ":" + pad2(f);
}

export function framesToSeconds(totalFrames, rate) {
  if (!isNonNegativeInteger(totalFrames)) return null;
  return (totalFrames * rate.den) / rate.num;
}

export function framesToFlicks(totalFrames, rate) {
  if (!isNonNegativeInteger(totalFrames)) return null;
  var seconds = (totalFrames * rate.den) / rate.num;
  return Math.round(seconds * FLICKS_PER_SECOND);
}

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}
