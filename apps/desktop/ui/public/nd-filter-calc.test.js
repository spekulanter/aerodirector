import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  targetShutterDenominator,
  formatShutterSpeed,
  evAtIso100,
  evFromIso100,
  requiredNdStops,
  findClosestNdFilter,
  findNextStrongerNdFilter,
  resultingShutterDenominator,
  evFromExposure,
  formatNdFilter,
  formatEv,
  parseNumericInput,
  parseAperture,
  parseIso,
  parseEv,
  isValidAperture,
  isValidIso,
  isValidFps,
  isValidEv,
  validateNumericInput,
  validateEvInput,
  validateApertureInput,
  ND_FILTERS,
  LIGHTING_PRESETS,
  STANDARD_FPS,
  STANDARD_APERTURES,
} from "./nd-filter-calc.js";

describe("targetShutterDenominator", () => {
  it("returns 50 for 25fps", () => {
    assert.equal(targetShutterDenominator(25), 50);
  });

  it("returns 60 for 29.97fps", () => {
    assert.equal(targetShutterDenominator(29.97), 60);
  });

  it("returns 48 for 24fps", () => {
    assert.equal(targetShutterDenominator(24), 48);
  });

  it("returns 120 for 60fps", () => {
    assert.equal(targetShutterDenominator(60), 120);
  });

  it("returns 100 for 50fps", () => {
    assert.equal(targetShutterDenominator(50), 100);
  });

  it("returns 48 for 23.976fps", () => {
    assert.equal(targetShutterDenominator(23.976), 48);
  });

  it("returns null for zero fps", () => {
    assert.equal(targetShutterDenominator(0), null);
  });

  it("returns null for negative fps", () => {
    assert.equal(targetShutterDenominator(-24), null);
  });

  it("returns null for non-number", () => {
    assert.equal(targetShutterDenominator("24"), null);
    assert.equal(targetShutterDenominator(null), null);
  });
});

describe("formatShutterSpeed", () => {
  it("formats 50 as 1/50s", () => {
    assert.equal(formatShutterSpeed(50), "1/50s");
  });

  it("formats 60 as 1/60s", () => {
    assert.equal(formatShutterSpeed(60), "1/60s");
  });

  it("returns empty for null", () => {
    assert.equal(formatShutterSpeed(null), "");
  });

  it("returns empty for zero", () => {
    assert.equal(formatShutterSpeed(0), "");
  });
});

describe("evAtIso100", () => {
  it("returns same EV at ISO 100", () => {
    var result = evAtIso100(14, 100);
    assert.ok(Math.abs(result - 14) < 0.001);
  });

  it("increases EV for higher ISO", () => {
    var result = evAtIso100(10, 400);
    assert.ok(Math.abs(result - 12) < 0.001);
  });

  it("decreases EV for lower ISO", () => {
    var result = evAtIso100(14, 50);
    assert.ok(Math.abs(result - 13) < 0.001);
  });

  it("returns null for invalid EV", () => {
    assert.equal(evAtIso100(null, 100), null);
  });

  it("returns null for invalid ISO", () => {
    assert.equal(evAtIso100(14, -100), null);
  });
});

describe("evFromIso100", () => {
  it("returns same EV at ISO 100", () => {
    var result = evFromIso100(14, 100);
    assert.ok(Math.abs(result - 14) < 0.001);
  });

  it("decreases EV for higher ISO (more sensitive)", () => {
    var result = evFromIso100(14, 400);
    assert.ok(Math.abs(result - 12) < 0.001);
  });

  it("returns null for invalid inputs", () => {
    assert.equal(evFromIso100(null, 100), null);
    assert.equal(evFromIso100(14, 0), null);
  });
});

describe("requiredNdStops", () => {
  it("sunny f/16 rule at 25fps ISO 100 f/2.8 needs ~5.4 stops", () => {
    var stops = requiredNdStops(14, 25, 2.8, 100);
    assert.ok(stops !== null);
    assert.ok(stops > 5 && stops < 6, "Expected ~5.4 stops, got " + stops);
  });

  it("sunny at 30fps ISO 100 f/4 needs ~4.1 stops", () => {
    var stops = requiredNdStops(14, 30, 4, 100);
    assert.ok(stops !== null);
    assert.ok(stops > 3.5 && stops < 4.5, "Expected ~4.1 stops, got " + stops);
  });

  it("overcast at 25fps ISO 200 f/2.8 needs fewer stops", () => {
    var sunnyStops = requiredNdStops(14, 25, 2.8, 100);
    var overcastStops = requiredNdStops(12, 25, 2.8, 100);
    assert.ok(overcastStops < sunnyStops);
  });

  it("returns null for invalid fps", () => {
    assert.equal(requiredNdStops(14, 0, 2.8, 100), null);
  });

  it("returns null for invalid aperture", () => {
    assert.equal(requiredNdStops(14, 25, 0, 100), null);
  });

  it("returns null for invalid ISO", () => {
    assert.equal(requiredNdStops(14, 25, 2.8, 0), null);
  });

  it("higher ISO at same sceneEv100 requires less ND (sensor more sensitive)", () => {
    var low = requiredNdStops(14, 25, 2.8, 100);
    var high = requiredNdStops(14, 25, 2.8, 800);
    assert.ok(high < low);
  });

  it("wider aperture (smaller f-number) requires more ND", () => {
    var narrow = requiredNdStops(14, 25, 8, 100);
    var wide = requiredNdStops(14, 25, 1.4, 100);
    assert.ok(wide > narrow);
  });
});

describe("findClosestNdFilter", () => {
  it("returns ND8 for ~3 stops", () => {
    var filter = findClosestNdFilter(3);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND8");
  });

  it("returns ND16 for ~4 stops", () => {
    var filter = findClosestNdFilter(4);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND16");
  });

  it("returns ND2 for 1 stop", () => {
    var filter = findClosestNdFilter(1);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND2");
  });

  it("returns null for zero stops (no ND needed)", () => {
    assert.equal(findClosestNdFilter(0), null);
  });

  it("returns null for negative stops", () => {
    assert.equal(findClosestNdFilter(-2), null);
  });

  it("returns null for very small stops (< 0.3)", () => {
    assert.equal(findClosestNdFilter(0.2), null);
  });

  it("returns ND64 for ~6 stops", () => {
    var filter = findClosestNdFilter(6);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND64");
  });

  it("returns closest for fractional stops", () => {
    var filter = findClosestNdFilter(3.5);
    assert.ok(filter !== null);
    assert.ok(filter.label === "ND4" || filter.label === "ND8");
  });
});

describe("findNextStrongerNdFilter", () => {
  it("returns ND8 for exactly 3 stops", () => {
    var filter = findNextStrongerNdFilter(3);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND8");
  });

  it("returns ND16 for 3.5 stops (rounds up)", () => {
    var filter = findNextStrongerNdFilter(3.5);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND16");
  });

  it("returns ND2 for 0.5 stops", () => {
    var filter = findNextStrongerNdFilter(0.5);
    assert.ok(filter !== null);
    assert.equal(filter.label, "ND2");
  });

  it("returns null for zero stops", () => {
    assert.equal(findNextStrongerNdFilter(0), null);
  });
});

describe("resultingShutterDenominator", () => {
  it("computes shutter with ND filter applied", () => {
    var den = resultingShutterDenominator(14, 2.8, 100, 8);
    assert.ok(den !== null);
    assert.ok(den > 0);
  });

  it("returns null for invalid EV", () => {
    assert.equal(resultingShutterDenominator(null, 2.8, 100, 8), null);
  });

  it("returns null for invalid aperture", () => {
    assert.equal(resultingShutterDenominator(14, 0, 100, 8), null);
  });

  it("returns null for invalid ISO", () => {
    assert.equal(resultingShutterDenominator(14, 2.8, 0, 8), null);
  });

  it("returns null for invalid ND stops", () => {
    assert.equal(resultingShutterDenominator(14, 2.8, 100, null), null);
  });
});

describe("evFromExposure", () => {
  it("computes EV from f/16 at 1/60s (Sunny 16 rule = EV 14)", () => {
    var ev = evFromExposure(16, 1 / 60);
    assert.ok(Math.abs(ev - 14) < 0.1, "Expected ~14, got " + ev);
  });

  it("computes EV from f/2.8 at 1/50s", () => {
    var ev = evFromExposure(2.8, 1 / 50);
    assert.ok(ev > 8 && ev < 9, "Expected ~8.6, got " + ev);
  });

  it("returns null for invalid aperture", () => {
    assert.equal(evFromExposure(0, 1 / 50), null);
  });

  it("returns null for invalid shutter time", () => {
    assert.equal(evFromExposure(2.8, 0), null);
    assert.equal(evFromExposure(2.8, -1), null);
  });
});

describe("formatNdFilter", () => {
  it("formats ND8 with 3 stops", () => {
    assert.equal(formatNdFilter({ label: "ND8", stops: 3, factor: 8 }), "ND8 (3 stops)");
  });

  it("formats ND2 with 1 stop (singular)", () => {
    assert.equal(formatNdFilter({ label: "ND2", stops: 1, factor: 2 }), "ND2 (1 stop)");
  });

  it("formats ND400 with fractional stops", () => {
    assert.equal(formatNdFilter({ label: "ND400", stops: 8.6, factor: 400 }), "ND400 (8.6 stops)");
  });

  it("returns empty for null", () => {
    assert.equal(formatNdFilter(null), "");
  });
});

describe("formatEv", () => {
  it("formats EV with 1 decimal", () => {
    assert.equal(formatEv(14.3), "14.3");
  });

  it("returns empty for null", () => {
    assert.equal(formatEv(null), "");
  });

  it("returns empty for NaN", () => {
    assert.equal(formatEv(NaN), "");
  });
});

describe("parseNumericInput", () => {
  it("parses integer", () => {
    assert.equal(parseNumericInput("25"), 25);
  });

  it("parses decimal", () => {
    assert.equal(parseNumericInput("2.8"), 2.8);
  });

  it("parses with commas", () => {
    assert.equal(parseNumericInput("1,000"), 1000);
  });

  it("returns null for empty", () => {
    assert.equal(parseNumericInput(""), null);
  });

  it("returns null for negative", () => {
    assert.equal(parseNumericInput("-5"), null);
  });

  it("returns null for non-number", () => {
    assert.equal(parseNumericInput("abc"), null);
  });

  it("returns null for non-string", () => {
    assert.equal(parseNumericInput(null), null);
    assert.equal(parseNumericInput(25), null);
  });
});

describe("parseAperture", () => {
  it("parses plain number", () => {
    assert.equal(parseAperture("2.8"), 2.8);
  });

  it("parses f/ prefix", () => {
    assert.equal(parseAperture("f/2.8"), 2.8);
  });

  it("parses f prefix without slash", () => {
    assert.equal(parseAperture("f2.8"), 2.8);
  });

  it("returns null for empty", () => {
    assert.equal(parseAperture(""), null);
  });

  it("returns null for zero", () => {
    assert.equal(parseAperture("0"), null);
  });
});

describe("parseIso", () => {
  it("parses integer", () => {
    assert.equal(parseIso("100"), 100);
  });

  it("parses with commas", () => {
    assert.equal(parseIso("1,600"), 1600);
  });

  it("returns null for decimal", () => {
    assert.equal(parseIso("100.5"), null);
  });

  it("returns null for zero", () => {
    assert.equal(parseIso("0"), null);
  });
});

describe("parseEv", () => {
  it("parses integer", () => {
    assert.equal(parseEv("14"), 14);
  });

  it("parses decimal", () => {
    assert.equal(parseEv("14.5"), 14.5);
  });

  it("parses negative", () => {
    assert.equal(parseEv("-2"), -2);
  });

  it("returns null for empty", () => {
    assert.equal(parseEv(""), null);
  });
});

describe("isValidAperture", () => {
  it("returns true for positive number", () => {
    assert.equal(isValidAperture(2.8), true);
  });

  it("returns false for zero", () => {
    assert.equal(isValidAperture(0), false);
  });

  it("returns false for negative", () => {
    assert.equal(isValidAperture(-1), false);
  });

  it("returns false for non-number", () => {
    assert.equal(isValidAperture("2.8"), false);
  });
});

describe("isValidIso", () => {
  it("returns true for positive integer", () => {
    assert.equal(isValidIso(100), true);
  });

  it("returns false for decimal", () => {
    assert.equal(isValidIso(100.5), false);
  });

  it("returns false for zero", () => {
    assert.equal(isValidIso(0), false);
  });
});

describe("isValidFps", () => {
  it("returns true for positive number", () => {
    assert.equal(isValidFps(25), true);
    assert.equal(isValidFps(29.97), true);
  });

  it("returns false for zero", () => {
    assert.equal(isValidFps(0), false);
  });
});

describe("isValidEv", () => {
  it("returns true for any finite number", () => {
    assert.equal(isValidEv(14), true);
    assert.equal(isValidEv(-5), true);
    assert.equal(isValidEv(0), true);
  });

  it("returns false for NaN", () => {
    assert.equal(isValidEv(NaN), false);
  });

  it("returns false for Infinity", () => {
    assert.equal(isValidEv(Infinity), false);
  });
});

describe("validateNumericInput", () => {
  it("returns empty for valid number", () => {
    assert.equal(validateNumericInput("25"), "");
  });

  it("returns empty for empty string", () => {
    assert.equal(validateNumericInput(""), "");
  });

  it("returns error for negative", () => {
    assert.ok(validateNumericInput("-5").length > 0);
  });

  it("returns error for non-numeric", () => {
    assert.ok(validateNumericInput("abc").length > 0);
  });
});

describe("validateEvInput", () => {
  it("returns empty for valid EV", () => {
    assert.equal(validateEvInput("14"), "");
    assert.equal(validateEvInput("-5"), "");
  });

  it("returns error for non-numeric", () => {
    assert.ok(validateEvInput("abc").length > 0);
  });
});

describe("validateApertureInput", () => {
  it("returns empty for valid aperture", () => {
    assert.equal(validateApertureInput("2.8"), "");
    assert.equal(validateApertureInput("f/2.8"), "");
  });

  it("returns error for zero", () => {
    assert.ok(validateApertureInput("0").length > 0);
  });

  it("returns error for non-numeric", () => {
    assert.ok(validateApertureInput("abc").length > 0);
  });
});

describe("data tables", () => {
  it("ND_FILTERS has expected entries", () => {
    assert.ok(ND_FILTERS.length >= 10);
    assert.equal(ND_FILTERS[0].label, "ND2");
    assert.equal(ND_FILTERS[0].stops, 1);
  });

  it("LIGHTING_PRESETS has expected entries", () => {
    assert.ok(LIGHTING_PRESETS.length >= 8);
    assert.equal(LIGHTING_PRESETS[0].ev, 15);
  });

  it("STANDARD_FPS has expected entries", () => {
    assert.ok(STANDARD_FPS.length >= 8);
    assert.ok(STANDARD_FPS.includes(25));
    assert.ok(STANDARD_FPS.includes(30));
  });

  it("STANDARD_APERTURES has expected entries", () => {
    assert.ok(STANDARD_APERTURES.length >= 8);
    assert.ok(STANDARD_APERTURES.includes(2.8));
    assert.ok(STANDARD_APERTURES.includes(4));
  });
});
