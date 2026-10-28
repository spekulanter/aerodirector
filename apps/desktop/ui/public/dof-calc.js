// Depth of Field Calculator — pure functions for DoF optics math

export var SENSOR_PRESETS = [
  { label: "Full Frame (36×24)", width: 36, height: 24 },
  { label: "APS-C Canon (22.3×14.9)", width: 22.3, height: 14.9 },
  { label: "APS-C Nikon/Sony (23.5×15.6)", width: 23.5, height: 15.6 },
  { label: "Micro Four Thirds (17.3×13)", width: 17.3, height: 13 },
  { label: "Super 35mm (24.89×18.66)", width: 24.89, height: 18.66 },
  { label: "Super 16mm (12.52×7.41)", width: 12.52, height: 7.41 },
  { label: "1\" (13.2×8.8)", width: 13.2, height: 8.8 },
];

export var DEFAULT_COC_RESOLUTION = 1500;

/**
 * Compute sensor diagonal in mm from width and height.
 */
export function sensorDiagonal(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return NaN;
  if (width <= 0 || height <= 0) return NaN;
  return Math.sqrt(width * width + height * height);
}

/**
 * Circle of confusion from sensor diagonal and viewing resolution.
 * Standard formula: CoC = diagonal / resolutionLines
 * Default resolution is 1500 lines (common for 1080p viewing).
 */
export function circleOfConfusion(diagonal, resolutionLines) {
  if (!Number.isFinite(diagonal) || diagonal <= 0) return NaN;
  if (!Number.isFinite(resolutionLines) || resolutionLines <= 0) return NaN;
  return diagonal / resolutionLines;
}

/**
 * Hyperfocal distance in mm.
 * H = (f² / (N × c)) + f
 * where f = focal length, N = f-number, c = circle of confusion.
 */
export function hyperfocalDistance(focalLength, fNumber, coc) {
  if (!Number.isFinite(focalLength) || focalLength <= 0) return NaN;
  if (!Number.isFinite(fNumber) || fNumber <= 0) return NaN;
  if (!Number.isFinite(coc) || coc <= 0) return NaN;
  return (focalLength * focalLength) / (fNumber * coc) + focalLength;
}

/**
 * Depth of field calculation.
 * Returns { near, far, hyperfocal, coc, total } in mm, or NaN fields on bad input.
 * near/far are distances from the camera plane.
 * far is Infinity when focus distance >= hyperfocal distance.
 */
export function depthOfField(focalLength, fNumber, focusDistance, sensorWidth, sensorHeight, resolutionLines) {
  var diag = sensorDiagonal(sensorWidth, sensorHeight);
  if (isNaN(diag)) return { near: NaN, far: NaN, hyperfocal: NaN, coc: NaN, total: NaN };

  var coc = circleOfConfusion(diag, resolutionLines);
  if (isNaN(coc)) return { near: NaN, far: NaN, hyperfocal: NaN, coc: NaN, total: NaN };

  if (!Number.isFinite(focalLength) || focalLength <= 0) return { near: NaN, far: NaN, hyperfocal: NaN, coc: coc, total: NaN };
  if (!Number.isFinite(fNumber) || fNumber <= 0) return { near: NaN, far: NaN, hyperfocal: NaN, coc: coc, total: NaN };
  if (!Number.isFinite(focusDistance) || focusDistance <= focalLength) return { near: NaN, far: NaN, hyperfocal: NaN, coc: coc, total: NaN };

  var H = hyperfocalDistance(focalLength, fNumber, coc);
  var s = focusDistance;
  var f = focalLength;

  var near = (H * s) / (H + (s - f));
  var farDenom = H - (s - f);
  var far;
  if (farDenom <= 0) {
    far = Infinity;
  } else {
    far = (H * s) / farDenom;
  }

  return {
    near: near,
    far: far,
    hyperfocal: H,
    coc: coc,
    total: isFinite(far) ? far - near : Infinity,
  };
}

/**
 * Format mm distance to human-readable string.
 * Automatically converts to meters when >= 1000mm.
 */
export function formatDistance(mm) {
  if (!Number.isFinite(mm) || mm < 0) return "—";
  if (mm === Infinity) return "∞";
  if (mm >= 1000) {
    return (mm / 1000).toFixed(2) + " m";
  }
  return mm.toFixed(1) + " mm";
}

/**
 * Format CoC in micrometers for display.
 */
export function formatCoC(mm) {
  if (!Number.isFinite(mm) || mm <= 0) return "—";
  return (mm * 1000).toFixed(1) + " µm";
}

/**
 * Parse a positive number from string input. Returns NaN on failure.
 */
export function parsePositiveNumber(str) {
  if (typeof str !== "string") return NaN;
  var trimmed = str.trim();
  if (!trimmed) return NaN;
  var n = parseFloat(trimmed);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  return n;
}
