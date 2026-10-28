// ND Filter Calculator — pure functions for exposure and ND filter math

/**
 * Standard ND filter strengths with label, stop reduction, and factor.
 */
export var ND_FILTERS = [
  { label: "ND2",  stops: 1, factor: 2 },
  { label: "ND4",  stops: 2, factor: 4 },
  { label: "ND8",  stops: 3, factor: 8 },
  { label: "ND16", stops: 4, factor: 16 },
  { label: "ND32", stops: 5, factor: 32 },
  { label: "ND64", stops: 6, factor: 64 },
  { label: "ND128", stops: 7, factor: 128 },
  { label: "ND256", stops: 8, factor: 256 },
  { label: "ND400", stops: 8.6, factor: 400 },
  { label: "ND512", stops: 9, factor: 512 },
  { label: "ND1024", stops: 10, factor: 1024 },
  { label: "ND2048", stops: 11, factor: 2048 },
];

/**
 * Common lighting condition presets with approximate EV values at ISO 100.
 */
export var LIGHTING_PRESETS = [
  { label: "Bright snow/sand", ev: 15 },
  { label: "Sunny (f/16 rule)", ev: 14 },
  { label: "Slight overcast", ev: 13 },
  { label: "Overcast", ev: 12 },
  { label: "Open shade", ev: 11 },
  { label: "Heavy overcast", ev: 10 },
  { label: "Golden hour", ev: 9 },
  { label: "Indoor (bright)", ev: 8 },
  { label: "Indoor (normal)", ev: 7 },
  { label: "Indoor (dim)", ev: 5 },
];

/**
 * Standard frame rates for video.
 */
export var STANDARD_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60, 100, 120];

/**
 * Common aperture (f-stop) values.
 */
export var STANDARD_APERTURES = [1.4, 1.8, 2, 2.8, 4, 5.6, 8, 11, 16, 22];

/**
 * Compute the target shutter speed denominator for the 180-degree shutter rule.
 * Shutter = 1 / (2 * fps).
 * Returns the denominator (e.g., 50 for 25fps, 60 for 29.97fps).
 * Returns null if fps is invalid.
 */
export function targetShutterDenominator(fps) {
  if (!isValidFps(fps)) return null;
  return Math.round(2 * fps);
}

/**
 * Format a shutter speed denominator as a display string "1/N".
 */
export function formatShutterSpeed(denominator) {
  if (denominator === null || denominator === undefined || denominator <= 0) return "";
  return "1/" + denominator + "s";
}

/**
 * Compute the EV at ISO 100 given actual EV at a different ISO.
 * EV_100 = EV_actual + log2(ISO/100)
 */
export function evAtIso100(evActual, iso) {
  if (!isValidEv(evActual) || !isValidIso(iso)) return null;
  return evActual + Math.log2(iso / 100);
}

/**
 * Compute the actual EV given EV at ISO 100 and a specific ISO.
 * EV_actual = EV_100 - log2(ISO/100)
 */
export function evFromIso100(ev100, iso) {
  if (!isValidEv(ev100) || !isValidIso(iso)) return null;
  return ev100 - Math.log2(iso / 100);
}

/**
 * Compute the required ND filter stop reduction.
 *
 * The 180-degree shutter rule says shutter = 1/(2*fps).
 * At the target shutter, the correct exposure EV = log2(N^2 / t) where N = f-number, t = shutter time.
 * The required ND stops = sceneEV - correctEV_at_target_shutter.
 *
 * @param {number} sceneEv100 - Scene EV at ISO 100
 * @param {number} fps - Frame rate
 * @param {number} aperture - F-number
 * @param {number} iso - ISO value
 * @returns {number|null} Required ND stop reduction (positive = needs ND), or null if invalid
 */
export function requiredNdStops(sceneEv100, fps, aperture, iso) {
  if (!isValidEv(sceneEv100)) return null;
  if (!isValidFps(fps)) return null;
  if (!isValidAperture(aperture)) return null;
  if (!isValidIso(iso)) return null;

  var shutterDen = targetShutterDenominator(fps);
  if (shutterDen === null) return null;
  var shutterTime = 1 / shutterDen;

  var sceneEvActual = evFromIso100(sceneEv100, iso);
  if (sceneEvActual === null) return null;

  var correctEvAtShutter = Math.log2(aperture * aperture / shutterTime);

  return sceneEvActual - correctEvAtShutter;
}

/**
 * Find the closest standard ND filter for a given stop reduction.
 * Returns the filter with the closest stop value, or null if no ND needed (stops <= 0).
 */
export function findClosestNdFilter(stops) {
  if (stops === null || stops === undefined || !Number.isFinite(stops)) return null;
  if (stops <= 0.3) return null;

  var best = null;
  var bestDiff = Infinity;
  for (var i = 0; i < ND_FILTERS.length; i++) {
    var diff = Math.abs(ND_FILTERS[i].stops - stops);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = ND_FILTERS[i];
    }
  }
  return best;
}

/**
 * Find the next stronger ND filter (rounds up) for a given stop reduction.
 * Ensures at least enough ND is applied. Returns null if no ND needed.
 */
export function findNextStrongerNdFilter(stops) {
  if (stops === null || stops === undefined || !Number.isFinite(stops)) return null;
  if (stops <= 0.3) return null;

  for (var i = 0; i < ND_FILTERS.length; i++) {
    if (ND_FILTERS[i].stops >= stops - 0.1) {
      return ND_FILTERS[i];
    }
  }
  return ND_FILTERS[ND_FILTERS.length - 1];
}

/**
 * Compute the resulting shutter speed denominator given scene EV, aperture, ISO, and ND filter.
 * This tells you what shutter speed you'd actually get with a specific ND filter.
 *
 * @param {number} sceneEv100 - Scene EV at ISO 100
 * @param {number} aperture - F-number
 * @param {number} iso - ISO
 * @param {number} ndStops - ND filter stop reduction
 * @returns {number|null} Shutter denominator, or null if invalid
 */
export function resultingShutterDenominator(sceneEv100, aperture, iso, ndStops) {
  if (!isValidEv(sceneEv100)) return null;
  if (!isValidAperture(aperture)) return null;
  if (!isValidIso(iso)) return null;
  if (ndStops === null || ndStops === undefined || !Number.isFinite(ndStops)) return null;

  var sceneEvActual = evFromIso100(sceneEv100, iso);
  if (sceneEvActual === null) return null;

  var effectiveEv = sceneEvActual - ndStops;
  var shutterTime = (aperture * aperture) / Math.pow(2, effectiveEv);
  if (shutterTime <= 0 || !Number.isFinite(shutterTime)) return null;

  return Math.round(1 / shutterTime);
}

/**
 * Compute the EV given aperture and shutter time.
 * EV = log2(N^2 / t) where N = f-number, t = shutter time in seconds.
 */
export function evFromExposure(aperture, shutterTime) {
  if (!isValidAperture(aperture)) return null;
  if (shutterTime === null || shutterTime === undefined || !Number.isFinite(shutterTime) || shutterTime <= 0) return null;
  return Math.log2((aperture * aperture) / shutterTime);
}

/**
 * Compute the approximate EV for a given scene at a specific ISO.
 * Returns the EV value that would be metered.
 */
export function sceneEvAtIso(sceneEv100, iso) {
  return evFromIso100(sceneEv100, iso);
}

/**
 * Format an ND filter as a display string with stops info.
 */
export function formatNdFilter(filter) {
  if (!filter) return "";
  var stopsStr = Number.isInteger(filter.stops) ? String(filter.stops) : filter.stops.toFixed(1);
  return filter.label + " (" + stopsStr + " stop" + (filter.stops !== 1 ? "s" : "") + ")";
}

/**
 * Format an EV value to 1 decimal place.
 */
export function formatEv(ev) {
  if (ev === null || ev === undefined || !Number.isFinite(ev)) return "";
  return ev.toFixed(1);
}

/**
 * Parse a numeric string input, stripping commas and whitespace.
 * Returns a number or null if invalid.
 */
export function parseNumericInput(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n)) return null;
  return n;
}

/**
 * Parse an f-number string like "2.8" or "f/2.8".
 * Returns a positive number or null.
 */
export function parseAperture(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().replace(/^f\/?/i, "").replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

/**
 * Parse an ISO string like "100" or "100".
 * Returns a positive integer or null.
 */
export function parseIso(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  var n = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

/**
 * Parse an EV string like "14" or "14.5".
 * Returns a finite number or null.
 */
export function parseEv(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().replace(/,/g, "");
  if (!trimmed) return null;
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n)) return null;
  return n;
}

/**
 * Validate that a value is a valid positive f-number.
 */
export function isValidAperture(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Validate that a value is a valid positive ISO.
 */
export function isValidIso(value) {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value > 0;
}

/**
 * Validate that a value is a valid positive frame rate.
 */
export function isValidFps(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Validate that a value is a valid EV (any finite number).
 */
export function isValidEv(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validate numeric input string for live UI feedback.
 * Returns empty string if valid, or a short error message.
 */
export function validateNumericInput(str) {
  if (typeof str !== "string" || str.trim() === "") return "";
  var trimmed = str.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return "Must be a positive number";
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return "Must be greater than 0";
  return "";
}

/**
 * Validate EV input string for live UI feedback.
 * Returns empty string if valid, or a short error message.
 */
export function validateEvInput(str) {
  if (typeof str !== "string" || str.trim() === "") return "";
  var trimmed = str.trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return "Must be a number";
  return "";
}

/**
 * Validate aperture (f-number) input string for live UI feedback.
 */
export function validateApertureInput(str) {
  if (typeof str !== "string" || str.trim() === "") return "";
  var trimmed = str.trim().replace(/^f\/?/i, "").replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return "Must be a positive number (e.g. 2.8)";
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return "Must be greater than 0";
  return "";
}
