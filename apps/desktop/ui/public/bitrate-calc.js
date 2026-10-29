// Bitrate Calculator utility — pure functions for bitrate/file-size/duration math

export var BITS_PER_MEGABYTE = 8 * 1024 * 1024;
export var BITS_PER_GIGABYTE = 8 * 1024 * 1024 * 1024;
export var SECONDS_PER_MINUTE = 60;
export var SECONDS_PER_HOUR = 3600;

/**
 * Parse duration string in HH:MM:SS or MM:SS or SS format to seconds.
 * Returns null if invalid.
 * Allows minutes >= 60 in MM:SS format and seconds >= 60 in SS format for flexibility.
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
  var h = Math.floor(seconds / SECONDS_PER_HOUR);
  var m = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  var s = Math.floor(seconds % SECONDS_PER_MINUTE);
  return pad2(h) + ":" + pad2(m) + ":" + pad2(s);
}

/**
 * Parse file size string (e.g., "1.5 GB", "500 MB") to bytes.
 * Returns null if invalid.
 */
export function parseFileSize(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().toUpperCase();
  if (!trimmed) return null;
  var match = trimmed.match(/^([\d.]+)\s*(GB|MB|KB|B)?$/);
  if (!match) return null;
  var value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  var unit = match[2] || "B";
  if (unit === "GB") return value * 1024 * 1024 * 1024;
  if (unit === "MB") return value * 1024 * 1024;
  if (unit === "KB") return value * 1024;
  return value;
}

/**
 * Format bytes to human-readable string.
 */
export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  if (bytes >= 1024) return (bytes / 1024).toFixed(2) + " KB";
  return bytes.toFixed(0) + " B";
}

/**
 * Parse bitrate string (e.g., "10 Mbps", "5000 kbps") to bits per second.
 * Returns null if invalid.
 */
export function parseBitrate(str) {
  if (typeof str !== "string") return null;
  var trimmed = str.trim().toLowerCase();
  if (!trimmed) return null;
  var match = trimmed.match(/^([\d.]+)\s*(gbps|mbps|kbps|bps)?$/);
  if (!match) return null;
  var value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  var unit = match[2] || "bps";
  if (unit === "gbps") return value * 1000 * 1000 * 1000;
  if (unit === "mbps") return value * 1000 * 1000;
  if (unit === "kbps") return value * 1000;
  return value;
}

/**
 * Format bits per second to human-readable string.
 */
export function formatBitrate(bps) {
  if (!Number.isFinite(bps) || bps < 0) return "0 bps";
  if (bps >= 1000 * 1000 * 1000) return (bps / (1000 * 1000 * 1000)).toFixed(2) + " Gbps";
  if (bps >= 1000 * 1000) return (bps / (1000 * 1000)).toFixed(2) + " Mbps";
  if (bps >= 1000) return (bps / 1000).toFixed(2) + " kbps";
  return bps.toFixed(0) + " bps";
}

/**
 * Calculate bitrate (bps) from file size (bytes) and duration (seconds).
 */
export function calculateBitrate(fileSizeBytes, durationSeconds) {
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) return null;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  return (fileSizeBytes * 8) / durationSeconds;
}

/**
 * Calculate file size (bytes) from bitrate (bps) and duration (seconds).
 */
export function calculateFileSize(bitrateBps, durationSeconds) {
  if (!Number.isFinite(bitrateBps) || bitrateBps <= 0) return null;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  return (bitrateBps * durationSeconds) / 8;
}

/**
 * Calculate duration (seconds) from file size (bytes) and bitrate (bps).
 */
export function calculateDuration(fileSizeBytes, bitrateBps) {
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) return null;
  if (!Number.isFinite(bitrateBps) || bitrateBps <= 0) return null;
  return (fileSizeBytes * 8) / bitrateBps;
}

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}

/**
 * Validate file size input string.
 * Returns { value, error } where value is parsed bytes (or null) and error is message (or null).
 */
export function validateFileSizeInput(str) {
  var parsed = parseFileSize(str);
  if (parsed === null) {
    return { value: null, error: "Invalid file size. Use format like '1.5 GB' or '500 MB'." };
  }
  if (parsed <= 0) {
    return { value: null, error: "File size must be greater than zero." };
  }
  return { value: parsed, error: null };
}

/**
 * Validate bitrate input string.
 * Returns { value, error } where value is parsed bps (or null) and error is message (or null).
 */
export function validateBitrateInput(str) {
  var parsed = parseBitrate(str);
  if (parsed === null) {
    return { value: null, error: "Invalid bitrate. Use format like '10 Mbps' or '5000 kbps'." };
  }
  if (parsed <= 0) {
    return { value: null, error: "Bitrate must be greater than zero." };
  }
  return { value: parsed, error: null };
}

/**
 * Validate duration input string.
 * Returns { value, error } where value is parsed seconds (or null) and error is message (or null).
 */
export function validateDurationInput(str) {
  var parsed = parseDuration(str);
  if (parsed === null) {
    return { value: null, error: "Invalid duration. Use format like '01:30:00' or '90:00'." };
  }
  if (parsed <= 0) {
    return { value: null, error: "Duration must be greater than zero." };
  }
  return { value: parsed, error: null };
}
