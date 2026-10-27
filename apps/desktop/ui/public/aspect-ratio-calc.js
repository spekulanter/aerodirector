// Aspect Ratio Calculator — pure functions for ratio/dimension math

/**
 * Standard video aspect ratios with labels and decimal values.
 */
export var COMMON_RATIOS = [
  { label: "1:1", w: 1, h: 1, decimal: 1 },
  { label: "4:3", w: 4, h: 3, decimal: 4 / 3 },
  { label: "3:2", w: 3, h: 2, decimal: 3 / 2 },
  { label: "16:9", w: 16, h: 9, decimal: 16 / 9 },
  { label: "16:10", w: 16, h: 10, decimal: 16 / 10 },
  { label: "21:9", w: 21, h: 9, decimal: 21 / 9 },
  { label: "2.39:1", w: 2.39, h: 1, decimal: 2.39 },
  { label: "2.35:1", w: 2.35, h: 1, decimal: 2.35 },
  { label: "1.85:1", w: 1.85, h: 1, decimal: 1.85 },
  { label: "9:16", w: 9, h: 16, decimal: 9 / 16 },
  { label: "3:4", w: 3, h: 4, decimal: 3 / 4 },
  { label: "2:3", w: 2, h: 3, decimal: 2 / 3 },
];

/**
 * Compute greatest common divisor of two positive integers using Euclidean algorithm.
 */
export function gcd(a, b) {
  if (!Number.isInteger(a) || !Number.isInteger(b)) return 0;
  a = Math.abs(a);
  b = Math.abs(b);
  if (a === 0 || b === 0) return 0;
  while (b !== 0) {
    var t = b;
    b = a % b;
    a = t;
  }
  return a;
}

/**
 * Simplify a width:height ratio to lowest integer terms.
 * Returns { w, h } or null if inputs are invalid.
 */
export function simplifyRatio(width, height) {
  if (!isValidDimension(width) || !isValidDimension(height)) return null;
  var w = Math.round(width);
  var h = Math.round(height);
  if (w === 0 || h === 0) return null;
  var g = gcd(w, h);
  return { w: w / g, h: h / g };
}

/**
 * Format a simplified ratio as a display string "W:H".
 */
export function formatRatio(simplified) {
  if (!simplified) return "";
  return simplified.w + ":" + simplified.h;
}

/**
 * Compute the decimal value of a ratio (width / height).
 * Returns number or null if invalid.
 */
export function ratioToDecimal(width, height) {
  if (!isValidDimension(width) || !isValidDimension(height)) return null;
  if (height === 0) return null;
  return width / height;
}

/**
 * Format decimal ratio to display string with up to 4 decimal places.
 * Trailing zeros stripped.
 */
export function formatDecimal(decimal) {
  if (decimal === null || decimal === undefined || !Number.isFinite(decimal)) return "";
  var str = decimal.toFixed(4);
  str = str.replace(/\.?0+$/, "");
  return str;
}

/**
 * Identify the closest standard aspect ratio for a given decimal value.
 * Returns the matching preset or null if no close match within tolerance.
 */
export function identifyRatio(decimal) {
  if (!Number.isFinite(decimal) || decimal <= 0) return null;
  var bestMatch = null;
  var bestDiff = Infinity;
  var TOLERANCE = 0.02;
  for (var i = 0; i < COMMON_RATIOS.length; i++) {
    var diff = Math.abs(decimal - COMMON_RATIOS[i].decimal);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestMatch = COMMON_RATIOS[i];
    }
  }
  if (bestDiff > TOLERANCE) return null;
  return bestMatch;
}

/**
 * Compute matching height given width and ratio (w:h).
 * Width must be a positive integer; ratio components may be positive numbers (integer or decimal).
 * Returns integer or null.
 */
export function computeMatchingHeight(width, ratioW, ratioH) {
  if (!isValidDimension(width)) return null;
  if (!isPositiveNumber(ratioW) || !isPositiveNumber(ratioH)) return null;
  if (ratioW === 0) return null;
  return Math.round(width * ratioH / ratioW);
}

/**
 * Compute matching width given height and ratio (w:h).
 * Height must be a positive integer; ratio components may be positive numbers (integer or decimal).
 * Returns integer or null.
 */
export function computeMatchingWidth(height, ratioW, ratioH) {
  if (!isValidDimension(height)) return null;
  if (!isPositiveNumber(ratioW) || !isPositiveNumber(ratioH)) return null;
  if (ratioH === 0) return null;
  return Math.round(height * ratioW / ratioH);
}

/**
 * Parse a dimension string (e.g., "1920", "1,920") to a positive integer.
 * Returns null if invalid.
 */
export function parseDimension(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  var n = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

/**
 * Check if a value is a valid positive dimension (integer > 0).
 */
export function isValidDimension(value) {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value > 0;
}

/**
 * Check if a value is a positive finite number (integer or decimal, > 0).
 * Used for ratio components which may be decimal (e.g. 2.39).
 */
export function isPositiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Validate dimension input string for live UI feedback.
 * Returns empty string if valid, or a short error message.
 */
export function validateDimensionInput(str) {
  if (typeof str !== "string" || str.trim() === "") return "";
  var trimmed = str.trim().replace(/,/g, "");
  if (!/^\d+$/.test(trimmed)) return "Must be a positive number";
  var n = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n <= 0) return "Must be a positive number";
  return "";
}

/**
 * Validate ratio input (a single dimension part like "16" or "2.39").
 * Returns empty string if valid, or a short error message.
 */
export function validateRatioInput(str) {
  if (typeof str !== "string" || str.trim() === "") return "";
  var trimmed = str.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return "Must be a positive number";
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return "Must be greater than 0";
  return "";
}

/**
 * Parse a ratio component string (supports integers and decimals like "2.39").
 * Returns positive number or null.
 */
export function parseRatioComponent(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}
