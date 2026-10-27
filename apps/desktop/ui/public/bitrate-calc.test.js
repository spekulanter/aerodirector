import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseDuration,
  formatDuration,
  parseFileSize,
  formatFileSize,
  parseBitrate,
  formatBitrate,
  calculateBitrate,
  calculateFileSize,
  calculateDuration,
  validateFileSizeInput,
  validateBitrateInput,
  validateDurationInput,
} from "./bitrate-calc.js";

describe("parseDuration", () => {
  it("parses HH:MM:SS format", () => {
    assert.equal(parseDuration("01:30:00"), 5400);
  });

  it("parses MM:SS format", () => {
    assert.equal(parseDuration("90:00"), 5400);
  });

  it("parses SS format", () => {
    assert.equal(parseDuration("5400"), 5400);
  });

  it("parses zero duration", () => {
    assert.equal(parseDuration("00:00:00"), 0);
  });

  it("rejects seconds >= 60", () => {
    assert.equal(parseDuration("00:00:60"), null);
  });

  it("rejects minutes >= 60", () => {
    assert.equal(parseDuration("00:60:00"), null);
  });

  it("rejects non-numeric", () => {
    assert.equal(parseDuration("abc"), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseDuration(""), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseDuration(123), null);
    assert.equal(parseDuration(null), null);
  });
});

describe("formatDuration", () => {
  it("formats 5400 seconds to 01:30:00", () => {
    assert.equal(formatDuration(5400), "01:30:00");
  });

  it("formats 0 seconds to 00:00:00", () => {
    assert.equal(formatDuration(0), "00:00:00");
  });

  it("formats negative to 00:00:00", () => {
    assert.equal(formatDuration(-100), "00:00:00");
  });

  it("formats non-finite to 00:00:00", () => {
    assert.equal(formatDuration(NaN), "00:00:00");
    assert.equal(formatDuration(Infinity), "00:00:00");
  });
});

describe("parseFileSize", () => {
  it("parses GB", () => {
    assert.equal(parseFileSize("1.5 GB"), 1.5 * 1024 * 1024 * 1024);
  });

  it("parses MB", () => {
    assert.equal(parseFileSize("500 MB"), 500 * 1024 * 1024);
  });

  it("parses KB", () => {
    assert.equal(parseFileSize("1024 KB"), 1024 * 1024);
  });

  it("parses B", () => {
    assert.equal(parseFileSize("1024 B"), 1024);
  });

  it("parses without unit (defaults to B)", () => {
    assert.equal(parseFileSize("1024"), 1024);
  });

  it("is case-insensitive", () => {
    assert.equal(parseFileSize("1.5 gb"), 1.5 * 1024 * 1024 * 1024);
    assert.equal(parseFileSize("500 mb"), 500 * 1024 * 1024);
  });

  it("rejects negative values", () => {
    assert.equal(parseFileSize("-1 GB"), null);
  });

  it("rejects non-numeric", () => {
    assert.equal(parseFileSize("abc GB"), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseFileSize(""), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseFileSize(1024), null);
    assert.equal(parseFileSize(null), null);
  });
});

describe("formatFileSize", () => {
  it("formats bytes to GB", () => {
    assert.equal(formatFileSize(1.5 * 1024 * 1024 * 1024), "1.50 GB");
  });

  it("formats bytes to MB", () => {
    assert.equal(formatFileSize(500 * 1024 * 1024), "500.00 MB");
  });

  it("formats bytes to KB", () => {
    assert.equal(formatFileSize(1024), "1.00 KB");
  });

  it("formats bytes to B", () => {
    assert.equal(formatFileSize(512), "512 B");
  });

  it("formats 0 to 0 B", () => {
    assert.equal(formatFileSize(0), "0 B");
  });

  it("formats negative to 0 B", () => {
    assert.equal(formatFileSize(-100), "0 B");
  });

  it("formats non-finite to 0 B", () => {
    assert.equal(formatFileSize(NaN), "0 B");
    assert.equal(formatFileSize(Infinity), "0 B");
  });
});

describe("parseBitrate", () => {
  it("parses Gbps", () => {
    assert.equal(parseBitrate("1 Gbps"), 1000 * 1000 * 1000);
  });

  it("parses Mbps", () => {
    assert.equal(parseBitrate("10 Mbps"), 10 * 1000 * 1000);
  });

  it("parses kbps", () => {
    assert.equal(parseBitrate("5000 kbps"), 5000 * 1000);
  });

  it("parses bps", () => {
    assert.equal(parseBitrate("1000 bps"), 1000);
  });

  it("parses without unit (defaults to bps)", () => {
    assert.equal(parseBitrate("1000"), 1000);
  });

  it("is case-insensitive", () => {
    assert.equal(parseBitrate("10 mbps"), 10 * 1000 * 1000);
    assert.equal(parseBitrate("10 MBPS"), 10 * 1000 * 1000);
  });

  it("rejects negative values", () => {
    assert.equal(parseBitrate("-10 Mbps"), null);
  });

  it("rejects non-numeric", () => {
    assert.equal(parseBitrate("abc Mbps"), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseBitrate(""), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseBitrate(1000), null);
    assert.equal(parseBitrate(null), null);
  });
});

describe("formatBitrate", () => {
  it("formats bps to Gbps", () => {
    assert.equal(formatBitrate(1000 * 1000 * 1000), "1.00 Gbps");
  });

  it("formats bps to Mbps", () => {
    assert.equal(formatBitrate(10 * 1000 * 1000), "10.00 Mbps");
  });

  it("formats bps to Mbps (5000 kbps = 5 Mbps)", () => {
    assert.equal(formatBitrate(5000 * 1000), "5.00 Mbps");
  });

  it("formats bps to bps", () => {
    assert.equal(formatBitrate(500), "500 bps");
  });

  it("formats 0 to 0 bps", () => {
    assert.equal(formatBitrate(0), "0 bps");
  });

  it("formats negative to 0 bps", () => {
    assert.equal(formatBitrate(-100), "0 bps");
  });

  it("formats non-finite to 0 bps", () => {
    assert.equal(formatBitrate(NaN), "0 bps");
    assert.equal(formatBitrate(Infinity), "0 bps");
  });
});

describe("calculateBitrate", () => {
  it("calculates bitrate from file size and duration", () => {
    var fileSizeBytes = 1.5 * 1024 * 1024 * 1024; // 1.5 GB
    var durationSec = 5400; // 1.5 hours
    var bps = calculateBitrate(fileSizeBytes, durationSec);
    assert.ok(bps !== null);
    // (1.5 * 1024^3 * 8) / 5400 ≈ 2,386,093 bps ≈ 2.39 Mbps
    assert.ok(Math.abs(bps - 2386093) < 1);
  });

  it("returns null for zero file size", () => {
    assert.equal(calculateBitrate(0, 100), null);
  });

  it("returns null for zero duration", () => {
    assert.equal(calculateBitrate(1000, 0), null);
  });

  it("returns null for negative file size", () => {
    assert.equal(calculateBitrate(-1000, 100), null);
  });

  it("returns null for non-finite values", () => {
    assert.equal(calculateBitrate(NaN, 100), null);
    assert.equal(calculateBitrate(1000, NaN), null);
  });
});

describe("calculateFileSize", () => {
  it("calculates file size from bitrate and duration", () => {
    var bitrateBps = 10 * 1000 * 1000; // 10 Mbps
    var durationSec = 3600; // 1 hour
    var bytes = calculateFileSize(bitrateBps, durationSec);
    assert.ok(bytes !== null);
    // (10,000,000 * 3600) / 8 = 4,500,000,000 bytes = 4.5 GB (decimal)
    assert.equal(bytes, 4500000000);
  });

  it("returns null for zero bitrate", () => {
    assert.equal(calculateFileSize(0, 100), null);
  });

  it("returns null for zero duration", () => {
    assert.equal(calculateFileSize(1000, 0), null);
  });

  it("returns null for negative bitrate", () => {
    assert.equal(calculateFileSize(-1000, 100), null);
  });

  it("returns null for non-finite values", () => {
    assert.equal(calculateFileSize(NaN, 100), null);
    assert.equal(calculateFileSize(1000, NaN), null);
  });
});

describe("calculateDuration", () => {
  it("calculates duration from file size and bitrate", () => {
    var fileSizeBytes = 4.5 * 1024 * 1024 * 1024; // 4.5 GB (binary)
    var bitrateBps = 10 * 1000 * 1000; // 10 Mbps
    var sec = calculateDuration(fileSizeBytes, bitrateBps);
    assert.ok(sec !== null);
    // (4.5 * 1024^3 * 8) / 10,000,000 ≈ 3865.47 seconds
    assert.ok(Math.abs(sec - 3865.47) < 0.01);
  });

  it("returns null for zero file size", () => {
    assert.equal(calculateDuration(0, 1000), null);
  });

  it("returns null for zero bitrate", () => {
    assert.equal(calculateDuration(1000, 0), null);
  });

  it("returns null for negative file size", () => {
    assert.equal(calculateDuration(-1000, 1000), null);
  });

  it("returns null for non-finite values", () => {
    assert.equal(calculateDuration(NaN, 1000), null);
    assert.equal(calculateDuration(1000, NaN), null);
  });
});

describe("validateFileSizeInput", () => {
  it("returns value for valid positive input", () => {
    var result = validateFileSizeInput("1.5 GB");
    assert.equal(result.error, null);
    assert.equal(result.value, 1.5 * 1024 * 1024 * 1024);
  });

  it("returns error for invalid format", () => {
    var result = validateFileSizeInput("abc");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid file size"));
  });

  it("returns error for zero input", () => {
    var result = validateFileSizeInput("0 GB");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("greater than zero"));
  });

  it("returns error for empty string", () => {
    var result = validateFileSizeInput("");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid file size"));
  });
});

describe("validateBitrateInput", () => {
  it("returns value for valid positive input", () => {
    var result = validateBitrateInput("10 Mbps");
    assert.equal(result.error, null);
    assert.equal(result.value, 10 * 1000 * 1000);
  });

  it("returns error for invalid format", () => {
    var result = validateBitrateInput("abc");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid bitrate"));
  });

  it("returns error for zero input", () => {
    var result = validateBitrateInput("0 Mbps");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("greater than zero"));
  });

  it("returns error for empty string", () => {
    var result = validateBitrateInput("");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid bitrate"));
  });
});

describe("validateDurationInput", () => {
  it("returns value for valid positive input", () => {
    var result = validateDurationInput("01:30:00");
    assert.equal(result.error, null);
    assert.equal(result.value, 5400);
  });

  it("returns error for invalid format", () => {
    var result = validateDurationInput("abc");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid duration"));
  });

  it("returns error for zero input", () => {
    var result = validateDurationInput("00:00:00");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("greater than zero"));
  });

  it("returns error for empty string", () => {
    var result = validateDurationInput("");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid duration"));
  });
});
