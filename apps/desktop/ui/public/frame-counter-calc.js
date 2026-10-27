// Frame Counter utility — pure functions for frame/duration/fps math

export var COMMON_FRAME_RATES = [
  { label: "23.976", fps: 24000 / 1001 },
  { label: "24", fps: 24 },
  { label: "25", fps: 25 },
  { label: "29.97", fps: 30000 / 1001 },
  { label: "30", fps: 30 },
  { label: "50", fps: 50 },
  { label: "59.94", fps: 60000 / 1001 },
  { label: "60", fps: 60 },
];

export var SECONDS_PER_MINUTE = 60;
export var SECONDS_PER_HOUR = 3600;

/**
 * Parse duration string in HH:MM:SS or MM:SS or SS format to seconds.
 * Returns null if invalid.
 */
export function parseDuration(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim();
  if (!trimmed) return null;
  var parts = trimmed.split(":");
  if (parts.length < 1 || parts.length > 3) return null;
  for (var i = 0; i < parts.length; i++) {
    if (!/^\d+$/.test(parts[i])) return null;
  }
  var h = 0, m = 0, s = 0;
  if (parts.length === 3) {
    h = parseInt(parts[0], 10);
    m = parseInt(parts[1], 10);
    s = parseInt(parts[2], 10);
    if (m >= 60 || s >= 60) return null;
  } else if (parts.length === 2) {
    m = parseInt(parts[0], 10);
    s = parseInt(parts[1], 10);
    if (s >= 60) return null;
  } else {
    s = parseInt(parts[0], 10);
  }
  return h * SECONDS_PER_HOUR + m * SECONDS_PER_MINUTE + s;
}

/**
 * Format seconds to HH:MM:SS string.
 */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00:00";
  var totalSec = Math.floor(seconds);
  var h = Math.floor(totalSec / SECONDS_PER_HOUR);
  var m = Math.floor((totalSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  var s = totalSec % SECONDS_PER_MINUTE;
  return pad2(h) + ":" + pad2(m) + ":" + pad2(s);
}

/**
 * Parse frame rate string (e.g., "29.97", "30", "23.976", "24000/1001").
 * Returns numeric fps or null if invalid.
 */
export function parseFrameRate(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim();
  if (!trimmed) return null;

  // Try fraction format "24000/1001"
  var fracMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    var num = parseFloat(fracMatch[1]);
    var den = parseFloat(fracMatch[2]);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) return null;
    return num / den;
  }

  // Try plain number format — strict: reject trailing junk like "30fps"
  var plainMatch = trimmed.match(/^(\d+(?:\.\d+)?)$/);
  if (!plainMatch) return null;
  var fps = parseFloat(plainMatch[1]);
  if (!Number.isFinite(fps) || fps <= 0) return null;
  return fps;
}

/**
 * Format frame rate to display string with up to 3 decimal places.
 * Trailing zeros are stripped.
 */
export function formatFrameRate(fps) {
  if (!Number.isFinite(fps) || fps <= 0) return "0";
  var str = fps.toFixed(3);
  // Strip trailing zeros after decimal point
  str = str.replace(/\.?0+$/, "");
  return str;
}

/**
 * Format frame count with thousands separators.
 */
export function formatFrameCount(frames) {
  if (!Number.isFinite(frames) || frames < 0) return "0";
  return Math.round(frames).toLocaleString("en-US");
}

/**
 * Parse frame count string (e.g., "1500", "1,500").
 * Returns integer or null if invalid.
 */
export function parseFrameCount(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  var n = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}

/**
 * Calculate total frames from duration (seconds) and frame rate.
 * Returns integer frame count or null on invalid input.
 */
export function calculateFrames(durationSec, fps) {
  if (!Number.isFinite(durationSec) || !Number.isFinite(fps)) return null;
  if (durationSec < 0 || fps <= 0) return null;
  return Math.round(durationSec * fps);
}

/**
 * Calculate duration (seconds) from frame count and frame rate.
 * Returns duration in seconds or null on invalid input.
 */
export function calculateDuration(frames, fps) {
  if (!Number.isFinite(frames) || !Number.isFinite(fps)) return null;
  if (frames < 0 || fps <= 0) return null;
  return frames / fps;
}

/**
 * Calculate frame rate from frame count and duration (seconds).
 * Returns fps or null on invalid input.
 */
export function calculateFrameRate(frames, durationSec) {
  if (!Number.isFinite(frames) || !Number.isFinite(durationSec)) return null;
  if (frames < 0 || durationSec <= 0) return null;
  return frames / durationSec;
}

/**
 * Find the closest common frame rate to a given fps value.
 * Returns { label, fps, delta } or null if no match within 0.5 fps.
 */
export function matchCommonFrameRate(fps) {
  if (!Number.isFinite(fps) || fps <= 0) return null;
  var best = null;
  var bestDelta = Infinity;
  for (var i = 0; i < COMMON_FRAME_RATES.length; i++) {
    var entry = COMMON_FRAME_RATES[i];
    var delta = Math.abs(entry.fps - fps);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = { label: entry.label, fps: entry.fps, delta: delta };
    }
  }
  if (best === null || best.delta > 0.5) return null;
  return best;
}

/**
 * Format duration with sub-frame precision: HH:MM:SS:FF.
 * The FF portion is the frame remainder within the last second.
 */
export function formatTimecode(totalSeconds, fps) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "00:00:00:00";
  if (!Number.isFinite(fps) || fps <= 0) return formatDuration(totalSeconds);
  var wholeSec = Math.floor(totalSeconds);
  var fracSec = totalSeconds - wholeSec;
  var frames = Math.round(fracSec * fps);
  if (frames >= fps) {
    wholeSec += 1;
    frames = 0;
  }
  var h = Math.floor(wholeSec / SECONDS_PER_HOUR);
  var m = Math.floor((wholeSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  var s = wholeSec % SECONDS_PER_MINUTE;
  return pad2(h) + ":" + pad2(m) + ":" + pad2(s) + ":" + pad2(frames);
}

/**
 * Validate duration input.
 * Returns { value, error }.
 */
export function validateDurationInput(str) {
  var parsed = parseDuration(str);
  if (parsed === null) {
    return { value: null, error: "Invalid duration. Use HH:MM:SS, MM:SS, or seconds." };
  }
  if (parsed === 0) {
    return { value: null, error: "Duration must be greater than zero." };
  }
  return { value: parsed, error: null };
}

/**
 * Validate frame rate input.
 * Returns { value, error }.
 */
export function validateFrameRateInput(str) {
  var parsed = parseFrameRate(str);
  if (parsed === null) {
    return { value: null, error: "Invalid frame rate. Enter a number like '29.97' or '30'." };
  }
  return { value: parsed, error: null };
}

/**
 * Validate frame count input.
 * Returns { value, error }.
 */
export function validateFrameCountInput(str) {
  var parsed = parseFrameCount(str);
  if (parsed === null) {
    return { value: null, error: "Invalid frame count. Enter a positive integer." };
  }
  if (parsed === 0) {
    return { value: null, error: "Frame count must be greater than zero." };
  }
  return { value: parsed, error: null };
}

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}
