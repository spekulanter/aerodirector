import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseDuration,
  formatDuration,
  parseFrameRate,
  formatFrameRate,
  formatFrameCount,
  parseFrameCount,
  calculateFrames,
  calculateDuration,
  calculateFrameRate,
  matchCommonFrameRate,
  formatTimecode,
  validateDurationInput,
  validateFrameRateInput,
  validateFrameCountInput,
} from "./frame-counter-calc.js";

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

describe("parseFrameRate", () => {
  it("parses plain number", () => {
    assert.equal(parseFrameRate("30"), 30);
  });

  it("parses decimal number", () => {
    assert.ok(Math.abs(parseFrameRate("29.97") - 29.97) < 0.001);
  });

  it("parses fraction format 24000/1001", () => {
    var fps = parseFrameRate("24000/1001");
    assert.ok(fps !== null);
    assert.ok(Math.abs(fps - 24000 / 1001) < 0.001);
  });

  it("parses fraction format 30000/1001", () => {
    var fps = parseFrameRate("30000/1001");
    assert.ok(fps !== null);
    assert.ok(Math.abs(fps - 30000 / 1001) < 0.001);
  });

  it("rejects zero", () => {
    assert.equal(parseFrameRate("0"), null);
  });

  it("rejects negative", () => {
    assert.equal(parseFrameRate("-30"), null);
  });

  it("rejects non-numeric", () => {
    assert.equal(parseFrameRate("abc"), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseFrameRate(""), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseFrameRate(30), null);
    assert.equal(parseFrameRate(null), null);
  });

  it("rejects division by zero", () => {
    assert.equal(parseFrameRate("30/0"), null);
  });

  it("rejects trailing junk like '30fps'", () => {
    assert.equal(parseFrameRate("30fps"), null);
  });

  it("rejects trailing junk like '29.97 Hz'", () => {
    assert.equal(parseFrameRate("29.97 Hz"), null);
  });

  it("rejects leading junk like 'fps30'", () => {
    assert.equal(parseFrameRate("fps30"), null);
  });

  it("rejects embedded junk like '30 fps extra'", () => {
    assert.equal(parseFrameRate("30 fps extra"), null);
  });
});

describe("formatFrameRate", () => {
  it("formats integer fps", () => {
    assert.equal(formatFrameRate(30), "30");
  });

  it("formats fractional fps with 3 decimals", () => {
    assert.equal(formatFrameRate(29.97), "29.97");
  });

  it("strips trailing zeros", () => {
    assert.equal(formatFrameRate(24.0), "24");
    assert.equal(formatFrameRate(25.10), "25.1");
  });

  it("formats 23.976", () => {
    assert.equal(formatFrameRate(23.976), "23.976");
  });

  it("formats 0 to '0'", () => {
    assert.equal(formatFrameRate(0), "0");
  });

  it("formats negative to '0'", () => {
    assert.equal(formatFrameRate(-30), "0");
  });

  it("formats non-finite to '0'", () => {
    assert.equal(formatFrameRate(NaN), "0");
    assert.equal(formatFrameRate(Infinity), "0");
  });
});

describe("formatFrameCount", () => {
  it("formats with thousands separators", () => {
    assert.equal(formatFrameCount(129600), "129,600");
  });

  it("formats small numbers without separator", () => {
    assert.equal(formatFrameCount(999), "999");
  });

  it("formats 0", () => {
    assert.equal(formatFrameCount(0), "0");
  });

  it("formats negative to '0'", () => {
    assert.equal(formatFrameCount(-100), "0");
  });

  it("formats non-finite to '0'", () => {
    assert.equal(formatFrameCount(NaN), "0");
  });

  it("rounds fractional frames", () => {
    assert.equal(formatFrameCount(129600.7), "129,601");
  });
});

describe("parseFrameCount", () => {
  it("parses plain integer", () => {
    assert.equal(parseFrameCount("129600"), 129600);
  });

  it("parses with comma separators", () => {
    assert.equal(parseFrameCount("129,600"), 129600);
  });

  it("parses zero", () => {
    assert.equal(parseFrameCount("0"), 0);
  });

  it("rejects negative", () => {
    assert.equal(parseFrameCount("-100"), null);
  });

  it("rejects non-numeric", () => {
    assert.equal(parseFrameCount("abc"), null);
  });

  it("rejects decimal", () => {
    assert.equal(parseFrameCount("12.5"), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseFrameCount(""), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseFrameCount(129600), null);
    assert.equal(parseFrameCount(null), null);
  });
});

describe("calculateFrames", () => {
  it("calculates frames from duration and fps", () => {
    assert.equal(calculateFrames(5400, 30), 162000);
  });

  it("calculates frames at 29.97 fps", () => {
    var frames = calculateFrames(5400, 30000 / 1001);
    assert.ok(frames !== null);
    assert.ok(Math.abs(frames - 161838) <= 1);
  });

  it("returns 0 for zero duration", () => {
    assert.equal(calculateFrames(0, 30), 0);
  });

  it("returns null for negative duration", () => {
    assert.equal(calculateFrames(-100, 30), null);
  });

  it("returns null for zero fps", () => {
    assert.equal(calculateFrames(100, 0), null);
  });

  it("returns null for non-finite values", () => {
    assert.equal(calculateFrames(NaN, 30), null);
    assert.equal(calculateFrames(100, NaN), null);
  });
});

describe("calculateDuration", () => {
  it("calculates duration from frames and fps", () => {
    assert.equal(calculateDuration(162000, 30), 5400);
  });

  it("calculates duration at 29.97 fps", () => {
    var sec = calculateDuration(161838, 30000 / 1001);
    assert.ok(sec !== null);
    assert.ok(Math.abs(sec - 5399.99) < 0.1);
  });

  it("returns 0 for zero frames", () => {
    assert.equal(calculateDuration(0, 30), 0);
  });

  it("returns null for negative frames", () => {
    assert.equal(calculateDuration(-100, 30), null);
  });

  it("returns null for zero fps", () => {
    assert.equal(calculateDuration(100, 0), null);
  });

  it("returns null for non-finite values", () => {
    assert.equal(calculateDuration(NaN, 30), null);
    assert.equal(calculateDuration(100, NaN), null);
  });
});

describe("calculateFrameRate", () => {
  it("calculates fps from frames and duration", () => {
    assert.equal(calculateFrameRate(162000, 5400), 30);
  });

  it("returns null for zero duration", () => {
    assert.equal(calculateFrameRate(100, 0), null);
  });

  it("returns null for negative frames", () => {
    assert.equal(calculateFrameRate(-100, 100), null);
  });

  it("returns null for non-finite values", () => {
    assert.equal(calculateFrameRate(NaN, 100), null);
    assert.equal(calculateFrameRate(100, NaN), null);
  });
});

describe("matchCommonFrameRate", () => {
  it("matches exact 30 fps", () => {
    var match = matchCommonFrameRate(30);
    assert.ok(match !== null);
    assert.equal(match.label, "30");
    assert.ok(match.delta < 0.001);
  });

  it("matches 29.97 from close value", () => {
    var match = matchCommonFrameRate(29.97);
    assert.ok(match !== null);
    assert.equal(match.label, "29.97");
  });

  it("matches 24000/1001 as 23.976", () => {
    var match = matchCommonFrameRate(24000 / 1001);
    assert.ok(match !== null);
    assert.equal(match.label, "23.976");
  });

  it("returns null for out-of-range fps", () => {
    assert.equal(matchCommonFrameRate(100), null);
  });

  it("returns null for zero fps", () => {
    assert.equal(matchCommonFrameRate(0), null);
  });

  it("returns null for non-finite fps", () => {
    assert.equal(matchCommonFrameRate(NaN), null);
  });
});

describe("formatTimecode", () => {
  it("formats whole seconds at 30 fps", () => {
    assert.equal(formatTimecode(5400, 30), "01:30:00:00");
  });

  it("formats with frame remainder", () => {
    var tc = formatTimecode(5400.5, 30);
    assert.equal(tc, "01:30:00:15");
  });

  it("formats zero", () => {
    assert.equal(formatTimecode(0, 30), "00:00:00:00");
  });

  it("formats negative to 00:00:00:00", () => {
    assert.equal(formatTimecode(-100, 30), "00:00:00:00");
  });

  it("falls back to HH:MM:SS for invalid fps", () => {
    assert.equal(formatTimecode(5400, 0), "01:30:00");
    assert.equal(formatTimecode(5400, NaN), "01:30:00");
  });
});

describe("validateDurationInput", () => {
  it("returns value for valid input", () => {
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

  it("returns error for zero", () => {
    var result = validateDurationInput("00:00:00");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("greater than zero"));
  });

  it("returns error for empty string", () => {
    var result = validateDurationInput("");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
  });
});

describe("validateFrameRateInput", () => {
  it("returns value for valid input", () => {
    var result = validateFrameRateInput("29.97");
    assert.equal(result.error, null);
    assert.ok(Math.abs(result.value - 29.97) < 0.001);
  });

  it("returns value for fraction format", () => {
    var result = validateFrameRateInput("24000/1001");
    assert.equal(result.error, null);
    assert.ok(Math.abs(result.value - 24000 / 1001) < 0.001);
  });

  it("returns error for invalid format", () => {
    var result = validateFrameRateInput("abc");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid frame rate"));
  });

  it("returns error for zero", () => {
    var result = validateFrameRateInput("0");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
  });

  it("returns error for empty string", () => {
    var result = validateFrameRateInput("");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
  });

  it("returns error for trailing junk like '30fps'", () => {
    var result = validateFrameRateInput("30fps");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid frame rate"));
  });
});

describe("validateFrameCountInput", () => {
  it("returns value for valid input", () => {
    var result = validateFrameCountInput("129600");
    assert.equal(result.error, null);
    assert.equal(result.value, 129600);
  });

  it("returns value for comma-separated input", () => {
    var result = validateFrameCountInput("129,600");
    assert.equal(result.error, null);
    assert.equal(result.value, 129600);
  });

  it("returns error for invalid format", () => {
    var result = validateFrameCountInput("abc");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("Invalid frame count"));
  });

  it("returns error for zero", () => {
    var result = validateFrameCountInput("0");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
    assert.ok(result.error.includes("greater than zero"));
  });

  it("returns error for empty string", () => {
    var result = validateFrameCountInput("");
    assert.equal(result.value, null);
    assert.ok(result.error !== null);
  });
});
