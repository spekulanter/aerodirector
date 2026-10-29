// Resolution Calculator utility — pure functions for video resolution math

export var MAX_SAFE_DIGITS = 16;

export var COMMON_RESOLUTIONS = [
  { label: "4K UHD", w: 3840, h: 2160 },
  { label: "DCI 4K", w: 4096, h: 2160 },
  { label: "QHD", w: 2560, h: 1440 },
  { label: "1080p FHD", w: 1920, h: 1080 },
  { label: "DCI 2K", w: 2048, h: 1080 },
  { label: "720p HD", w: 1280, h: 720 },
  { label: "576p PAL", w: 720, h: 576 },
  { label: "480p NTSC", w: 720, h: 480 },
  { label: "360p", w: 640, h: 360 },
  { label: "240p", w: 426, h: 240 },
];

/**
 * Greatest common divisor (Euclidean algorithm).
 */
export function gcd(a, b) {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b !== 0) {
    var t = b;
    b = a % b;
    a = t;
  }
  return a;
}

/**
 * Reduce a width:height pair to simplest integer ratio.
 * Returns { w, h } where w and h are coprime integers.
 */
export function reduceRatio(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  w = Math.round(w);
  h = Math.round(h);
  if (w <= 0 || h <= 0) return null;
  var g = gcd(w, h);
  return { w: w / g, h: h / g };
}

/**
 * Parse a resolution string like "1920x1080", "1920×1080", "1920 X 1080".
 * Returns { w, h } or null if invalid.
 * Rejects digit strings that exceed MAX_SAFE_DIGITS to prevent precision loss.
 */
export function parseResolution(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().toLowerCase();
  if (!trimmed) return null;
  var match = trimmed.match(/^(\d+)\s*[x×]\s*(\d+)$/);
  if (!match) return null;
  if (match[1].length > MAX_SAFE_DIGITS || match[2].length > MAX_SAFE_DIGITS) return null;
  var w = parseInt(match[1], 10);
  var h = parseInt(match[2], 10);
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h)) return null;
  if (w <= 0 || h <= 0) return null;
  return { w: w, h: h };
}

/**
 * Format width and height as "W × H".
 */
export function formatResolution(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return "";
  return Math.round(w) + " \u00d7 " + Math.round(h);
}

/**
 * Parse an aspect ratio string like "16:9", "16/9", or "1.78".
 * Returns { w, h } reduced ratio, or null if invalid.
 */
export function parseAspectRatio(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim();
  if (!trimmed) return null;

  // Try "W:H" or "W/H" format
  var ratioMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*[:\/]\s*(\d+(?:\.\d+)?)$/);
  if (ratioMatch) {
    var rw = parseFloat(ratioMatch[1]);
    var rh = parseFloat(ratioMatch[2]);
    if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) return null;
    // Convert to integer ratio by multiplying to clear decimals
    var scale = 1;
    var decW = (rw.toString().split(".")[1] || "").length;
    var decH = (rh.toString().split(".")[1] || "").length;
    var maxDec = Math.max(decW, decH);
    if (maxDec > 0) {
      scale = Math.pow(10, maxDec);
      rw = rw * scale;
      rh = rh * scale;
    }
    return reduceRatio(rw, rh);
  }

  // Try decimal format (e.g., "1.78" for 16:9)
  var decMatch = trimmed.match(/^(\d+(?:\.\d+)?)$/);
  if (decMatch) {
    var decimal = parseFloat(decMatch[1]);
    if (!Number.isFinite(decimal) || decimal <= 0) return null;
    // Convert decimal to integer ratio: decimal = w/h, so w = decimal * 1000, h = 1000
    var iw = Math.round(decimal * 1000);
    var ih = 1000;
    return reduceRatio(iw, ih);
  }

  return null;
}

/**
 * Format a reduced ratio as "W:H".
 */
export function formatAspectRatio(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return "";
  return Math.round(w) + ":" + Math.round(h);
}

/**
 * Calculate target height to maintain aspect ratio when width changes.
 * Returns the new height (may be fractional — caller rounds).
 */
export function scaleByWidth(srcW, srcH, targetW) {
  if (!Number.isFinite(srcW) || !Number.isFinite(srcH) || !Number.isFinite(targetW)) return null;
  if (srcW <= 0 || srcH <= 0 || targetW <= 0) return null;
  return (srcH * targetW) / srcW;
}

/**
 * Calculate target width to maintain aspect ratio when height changes.
 * Returns the new width (may be fractional — caller rounds).
 */
export function scaleByHeight(srcW, srcH, targetH) {
  if (!Number.isFinite(srcW) || !Number.isFinite(srcH) || !Number.isFinite(targetH)) return null;
  if (srcW <= 0 || srcH <= 0 || targetH <= 0) return null;
  return (srcW * targetH) / srcH;
}

/**
 * Scale both dimensions by a percentage.
 * Returns { w, h } with rounded values.
 */
export function scaleByPercent(srcW, srcH, percent) {
  if (!Number.isFinite(srcW) || !Number.isFinite(srcH) || !Number.isFinite(percent)) return null;
  if (srcW <= 0 || srcH <= 0 || percent <= 0) return null;
  var factor = percent / 100;
  return {
    w: Math.round(srcW * factor),
    h: Math.round(srcH * factor),
  };
}

/**
 * Calculate total pixel count.
 */
export function pixelCount(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  w = Math.round(w);
  h = Math.round(h);
  if (w <= 0 || h <= 0) return null;
  return w * h;
}

/**
 * Format pixel count with thousands separators.
 */
export function formatPixelCount(pixels) {
  if (!Number.isFinite(pixels) || pixels <= 0) return "0";
  return pixels.toLocaleString("en-US");
}

/**
 * Calculate megapixels.
 */
export function megapixels(w, h) {
  var px = pixelCount(w, h);
  if (px === null) return null;
  return px / 1000000;
}

/**
 * Format megapixels to 1 decimal place.
 */
export function formatMegapixels(mp) {
  if (!Number.isFinite(mp) || mp <= 0) return "0.0 MP";
  return mp.toFixed(1) + " MP";
}

/**
 * Classify a resolution by common standard name.
 * Returns the standard name or null if no match.
 */
export function classifyResolution(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  w = Math.round(w);
  h = Math.round(h);

  // Check exact matches first
  for (var i = 0; i < COMMON_RESOLUTIONS.length; i++) {
    var r = COMMON_RESOLUTIONS[i];
    if (r.w === w && r.h === h) return r.label;
  }

  // Check by height category (landscape orientation)
  if (h >= 2160) return "4K-class";
  if (h >= 1440) return "QHD-class";
  if (h >= 1080) return "1080p-class";
  if (h >= 720) return "720p-class";
  if (h >= 576) return "576p-class";
  if (h >= 480) return "480p-class";
  return null;
}

/**
 * Validate resolution input string.
 * Returns { value, error } where value is { w, h } (or null) and error is message (or null).
 */
export function validateResolutionInput(str) {
  var parsed = parseResolution(str);
  if (parsed === null) {
    return { value: null, error: "Invalid resolution. Use format like '1920x1080'." };
  }
  return { value: parsed, error: null };
}

/**
 * Validate aspect ratio input string.
 * Returns { value, error } where value is { w, h } (or null) and error is message (or null).
 */
export function validateAspectRatioInput(str) {
  var parsed = parseAspectRatio(str);
  if (parsed === null) {
    return { value: null, error: "Invalid aspect ratio. Use '16:9', '4:3', or '1.78'." };
  }
  return { value: parsed, error: null };
}

/**
 * Validate a positive integer input.
 * Returns { value, error }.
 * Rejects digit strings that exceed MAX_SAFE_DIGITS to prevent precision loss.
 */
export function validatePositiveInt(str) {
  if (typeof str !== "string") return { value: null, error: "Enter a positive integer." };
  var trimmed = str.trim();
  if (!trimmed) return { value: null, error: "Enter a positive integer." };
  if (!/^\d+$/.test(trimmed)) return { value: null, error: "Enter a positive integer." };
  if (trimmed.length > MAX_SAFE_DIGITS) return { value: null, error: "Value is too large." };
  var n = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n)) return { value: null, error: "Value is too large." };
  if (n <= 0) return { value: null, error: "Must be greater than zero." };
  return { value: n, error: null };
}

/**
 * Validate a positive number input (supports decimals).
 * Returns { value, error }.
 */
export function validatePositiveNumber(str) {
  if (typeof str !== "string") return { value: null, error: "Enter a positive number." };
  var trimmed = str.trim();
  if (!trimmed) return { value: null, error: "Enter a positive number." };
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return { value: null, error: "Must be greater than zero." };
  return { value: n, error: null };
}
