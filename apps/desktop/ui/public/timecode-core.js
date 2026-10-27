export var FLICKS_PER_SECOND = 10000000;

export function parseRate(value) {
  if (value.indexOf("/") !== -1) {
    var parts = value.split("/");
    var num = parseInt(parts[0], 10);
    var den = parseInt(parts[1], 10);
    if (den === 0 || isNaN(num) || isNaN(den)) return null;
    return { num: num, den: den, fps: num / den };
  }
  var fps = parseInt(value, 10);
  if (isNaN(fps) || fps <= 0) return null;
  return { num: fps, den: 1, fps: fps };
}

export function parseTimecode(str, fps) {
  var trimmed = str.trim();
  if (!trimmed) return null;
  var parts = trimmed.split(":");
  if (parts.length !== 4) return null;
  var h = parseInt(parts[0], 10);
  var m = parseInt(parts[1], 10);
  var s = parseInt(parts[2], 10);
  var f = parseInt(parts[3], 10);
  if (isNaN(h) || isNaN(m) || isNaN(s) || isNaN(f)) return null;
  if (h < 0 || m < 0 || s < 0 || f < 0) return null;
  if (m >= 60 || s >= 60) return null;
  if (f >= Math.ceil(fps)) return null;
  var totalSeconds = h * 3600 + m * 60 + s;
  return totalSeconds * Math.ceil(fps) + f;
}

export function framesToTimecode(totalFrames, rate) {
  var fps = Math.ceil(rate.fps);
  if (totalFrames < 0) totalFrames = 0;
  var f = totalFrames % fps;
  var remaining = Math.floor(totalFrames / fps);
  var s = remaining % 60;
  remaining = Math.floor(remaining / 60);
  var m = remaining % 60;
  var h = Math.floor(remaining / 60);
  return pad2(h) + ":" + pad2(m) + ":" + pad2(s) + ":" + pad2(f);
}

export function framesToSeconds(totalFrames, rate) {
  return (totalFrames * rate.den) / rate.num;
}

export function framesToFlicks(totalFrames, rate) {
  var seconds = (totalFrames * rate.den) / rate.num;
  return Math.round(seconds * FLICKS_PER_SECOND);
}

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}
