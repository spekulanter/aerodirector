import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  gcd,
  simplifyRatio,
  formatRatio,
  ratioToDecimal,
  formatDecimal,
  identifyRatio,
  computeMatchingHeight,
  computeMatchingWidth,
  parseDimension,
  isValidDimension,
  isPositiveNumber,
  validateDimensionInput,
  validateRatioInput,
  parseRatioComponent,
  COMMON_RATIOS,
} from "./aspect-ratio-calc.js";

describe("gcd", () => {
  it("computes gcd of 1920 and 1080", () => {
    assert.equal(gcd(1920, 1080), 120);
  });

  it("computes gcd of 16 and 9", () => {
    assert.equal(gcd(16, 9), 1);
  });

  it("computes gcd of 4 and 2", () => {
    assert.equal(gcd(4, 2), 2);
  });

  it("computes gcd of 100 and 100", () => {
    assert.equal(gcd(100, 100), 100);
  });

  it("returns 0 for zero input", () => {
    assert.equal(gcd(0, 5), 0);
    assert.equal(gcd(5, 0), 0);
  });

  it("returns 0 for non-integer input", () => {
    assert.equal(gcd(1.5, 3), 0);
    assert.equal(gcd(3, 2.7), 0);
  });

  it("handles negative inputs via abs", () => {
    assert.equal(gcd(-4, 6), 2);
    assert.equal(gcd(4, -6), 2);
  });
});

describe("simplifyRatio", () => {
  it("simplifies 1920:1080 to 16:9", () => {
    var r = simplifyRatio(1920, 1080);
    assert.deepEqual(r, { w: 16, h: 9 });
  });

  it("simplifies 1280:720 to 16:9", () => {
    var r = simplifyRatio(1280, 720);
    assert.deepEqual(r, { w: 16, h: 9 });
  });

  it("simplifies 1024:768 to 4:3", () => {
    var r = simplifyRatio(1024, 768);
    assert.deepEqual(r, { w: 4, h: 3 });
  });

  it("simplifies 1:1 to 1:1", () => {
    var r = simplifyRatio(1, 1);
    assert.deepEqual(r, { w: 1, h: 1 });
  });

  it("simplifies 3840:2160 to 16:9", () => {
    var r = simplifyRatio(3840, 2160);
    assert.deepEqual(r, { w: 16, h: 9 });
  });

  it("returns null for zero width", () => {
    assert.equal(simplifyRatio(0, 1080), null);
  });

  it("returns null for zero height", () => {
    assert.equal(simplifyRatio(1920, 0), null);
  });

  it("returns null for negative width", () => {
    assert.equal(simplifyRatio(-1920, 1080), null);
  });

  it("returns null for non-integer", () => {
    assert.equal(simplifyRatio(1920.5, 1080), null);
  });

  it("returns null for non-number input", () => {
    assert.equal(simplifyRatio("1920", 1080), null);
    assert.equal(simplifyRatio(1920, null), null);
  });
});

describe("formatRatio", () => {
  it("formats simplified ratio as W:H", () => {
    assert.equal(formatRatio({ w: 16, h: 9 }), "16:9");
  });

  it("formats 4:3", () => {
    assert.equal(formatRatio({ w: 4, h: 3 }), "4:3");
  });

  it("returns empty string for null", () => {
    assert.equal(formatRatio(null), "");
  });
});

describe("ratioToDecimal", () => {
  it("computes 16/9 decimal", () => {
    var d = ratioToDecimal(16, 9);
    assert.ok(Math.abs(d - 16 / 9) < 0.0001);
  });

  it("computes 4/3 decimal", () => {
    var d = ratioToDecimal(4, 3);
    assert.ok(Math.abs(d - 4 / 3) < 0.0001);
  });

  it("computes 1:1 as 1", () => {
    assert.equal(ratioToDecimal(1, 1), 1);
  });

  it("returns null for zero height", () => {
    assert.equal(ratioToDecimal(1920, 0), null);
  });

  it("returns null for invalid input", () => {
    assert.equal(ratioToDecimal(0, 1080), null);
    assert.equal(ratioToDecimal(-1, 100), null);
  });
});

describe("formatDecimal", () => {
  it("formats 16/9 with trailing zero stripping", () => {
    var result = formatDecimal(16 / 9);
    assert.equal(result, "1.7778");
  });

  it("formats exact 1 without decimal point", () => {
    assert.equal(formatDecimal(1), "1");
  });

  it("formats 1.5 correctly", () => {
    assert.equal(formatDecimal(1.5), "1.5");
  });

  it("returns empty for null", () => {
    assert.equal(formatDecimal(null), "");
  });

  it("returns empty for NaN", () => {
    assert.equal(formatDecimal(NaN), "");
  });

  it("returns empty for Infinity", () => {
    assert.equal(formatDecimal(Infinity), "");
  });
});

describe("identifyRatio", () => {
  it("identifies 16:9 from decimal 1.7778", () => {
    var match = identifyRatio(16 / 9);
    assert.ok(match !== null);
    assert.equal(match.label, "16:9");
  });

  it("identifies 4:3 from decimal 1.333", () => {
    var match = identifyRatio(4 / 3);
    assert.ok(match !== null);
    assert.equal(match.label, "4:3");
  });

  it("identifies 1:1 from decimal 1", () => {
    var match = identifyRatio(1);
    assert.ok(match !== null);
    assert.equal(match.label, "1:1");
  });

  it("identifies 2.39:1 from decimal 2.39", () => {
    var match = identifyRatio(2.39);
    assert.ok(match !== null);
    assert.equal(match.label, "2.39:1");
  });

  it("returns null for unknown ratio", () => {
    assert.equal(identifyRatio(1.2345), null);
  });

  it("returns null for negative", () => {
    assert.equal(identifyRatio(-1), null);
  });

  it("returns null for zero", () => {
    assert.equal(identifyRatio(0), null);
  });

  it("returns null for NaN", () => {
    assert.equal(identifyRatio(NaN), null);
  });

  it("matches close values within tolerance", () => {
    var match = identifyRatio(1.78);
    assert.ok(match !== null);
    assert.equal(match.label, "16:9");
  });
});

describe("computeMatchingHeight", () => {
  it("computes height 1080 for width 1920 at 16:9", () => {
    assert.equal(computeMatchingHeight(1920, 16, 9), 1080);
  });

  it("computes height 720 for width 1280 at 16:9", () => {
    assert.equal(computeMatchingHeight(1280, 16, 9), 720);
  });

  it("computes height 768 for width 1024 at 4:3", () => {
    assert.equal(computeMatchingHeight(1024, 4, 3), 768);
  });

  it("computes height 1080 for width 1440 at 4:3", () => {
    assert.equal(computeMatchingHeight(1440, 4, 3), 1080);
  });

  it("returns null for zero ratioW", () => {
    assert.equal(computeMatchingHeight(1920, 0, 9), null);
  });

  it("returns null for invalid width", () => {
    assert.equal(computeMatchingHeight(0, 16, 9), null);
    assert.equal(computeMatchingHeight(-100, 16, 9), null);
  });

  it("returns null for non-integer width", () => {
    assert.equal(computeMatchingHeight(1920.5, 16, 9), null);
  });

  it("computes height for decimal ratio 2.39:1 with width 2390", () => {
    assert.equal(computeMatchingHeight(2390, 2.39, 1), 1000);
  });

  it("computes height for decimal ratio 2.35:1 with width 2350", () => {
    assert.equal(computeMatchingHeight(2350, 2.35, 1), 1000);
  });

  it("computes height for decimal ratio 1.85:1 with width 1850", () => {
    assert.equal(computeMatchingHeight(1850, 1.85, 1), 1000);
  });

  it("returns null for non-positive ratioW", () => {
    assert.equal(computeMatchingHeight(1920, -1, 9), null);
    assert.equal(computeMatchingHeight(1920, 0, 9), null);
  });

  it("returns null for NaN ratio", () => {
    assert.equal(computeMatchingHeight(1920, NaN, 9), null);
  });
});

describe("computeMatchingWidth", () => {
  it("computes width 1920 for height 1080 at 16:9", () => {
    assert.equal(computeMatchingWidth(1080, 16, 9), 1920);
  });

  it("computes width 1280 for height 720 at 16:9", () => {
    assert.equal(computeMatchingWidth(720, 16, 9), 1280);
  });

  it("computes width 1024 for height 768 at 4:3", () => {
    assert.equal(computeMatchingWidth(768, 4, 3), 1024);
  });

  it("returns null for zero ratioH", () => {
    assert.equal(computeMatchingWidth(1080, 16, 0), null);
  });

  it("returns null for invalid height", () => {
    assert.equal(computeMatchingWidth(0, 16, 9), null);
  });

  it("computes width for decimal ratio 2.39:1 with height 1000", () => {
    assert.equal(computeMatchingWidth(1000, 2.39, 1), 2390);
  });

  it("computes width for decimal ratio 1.85:1 with height 1000", () => {
    assert.equal(computeMatchingWidth(1000, 1.85, 1), 1850);
  });

  it("returns null for non-positive ratioH", () => {
    assert.equal(computeMatchingWidth(1080, 16, -1), null);
    assert.equal(computeMatchingWidth(1080, 16, 0), null);
  });

  it("returns null for NaN ratio", () => {
    assert.equal(computeMatchingWidth(1080, 16, NaN), null);
  });
});

describe("isPositiveNumber", () => {
  it("returns true for positive integer", () => {
    assert.equal(isPositiveNumber(1), true);
    assert.equal(isPositiveNumber(16), true);
  });

  it("returns true for positive decimal", () => {
    assert.equal(isPositiveNumber(2.39), true);
    assert.equal(isPositiveNumber(1.85), true);
    assert.equal(isPositiveNumber(0.5), true);
  });

  it("returns false for zero", () => {
    assert.equal(isPositiveNumber(0), false);
  });

  it("returns false for negative", () => {
    assert.equal(isPositiveNumber(-1), false);
    assert.equal(isPositiveNumber(-2.39), false);
  });

  it("returns false for NaN", () => {
    assert.equal(isPositiveNumber(NaN), false);
  });

  it("returns false for Infinity", () => {
    assert.equal(isPositiveNumber(Infinity), false);
  });

  it("returns false for non-number", () => {
    assert.equal(isPositiveNumber("16"), false);
    assert.equal(isPositiveNumber(null), false);
  });
});

describe("parseDimension", () => {
  it("parses '1920' to 1920", () => {
    assert.equal(parseDimension("1920"), 1920);
  });

  it("parses '1,920' to 1920", () => {
    assert.equal(parseDimension("1,920"), 1920);
  });

  it("parses '  1080  ' to 1080", () => {
    assert.equal(parseDimension("  1080  "), 1080);
  });

  it("returns null for '0'", () => {
    assert.equal(parseDimension("0"), null);
  });

  it("returns null for negative", () => {
    assert.equal(parseDimension("-100"), null);
  });

  it("returns null for decimal", () => {
    assert.equal(parseDimension("1920.5"), null);
  });

  it("returns null for non-numeric", () => {
    assert.equal(parseDimension("abc"), null);
  });

  it("returns null for empty string", () => {
    assert.equal(parseDimension(""), null);
  });

  it("returns null for non-string", () => {
    assert.equal(parseDimension(1920), null);
    assert.equal(parseDimension(null), null);
  });
});

describe("isValidDimension", () => {
  it("returns true for positive integer", () => {
    assert.equal(isValidDimension(1920), true);
    assert.equal(isValidDimension(1), true);
  });

  it("returns false for zero", () => {
    assert.equal(isValidDimension(0), false);
  });

  it("returns false for negative", () => {
    assert.equal(isValidDimension(-100), false);
  });

  it("returns false for decimal", () => {
    assert.equal(isValidDimension(1920.5), false);
  });

  it("returns false for non-number", () => {
    assert.equal(isValidDimension("1920"), false);
    assert.equal(isValidDimension(null), false);
  });
});

describe("validateDimensionInput", () => {
  it("returns empty for empty string", () => {
    assert.equal(validateDimensionInput(""), "");
  });

  it("returns empty for valid number", () => {
    assert.equal(validateDimensionInput("1920"), "");
    assert.equal(validateDimensionInput("1,920"), "");
  });

  it("returns error for non-numeric", () => {
    assert.equal(validateDimensionInput("abc"), "Must be a positive number");
  });

  it("returns error for zero", () => {
    assert.equal(validateDimensionInput("0"), "Must be a positive number");
  });

  it("returns error for decimal", () => {
    assert.equal(validateDimensionInput("19.5"), "Must be a positive number");
  });
});

describe("validateRatioInput", () => {
  it("returns empty for valid integer", () => {
    assert.equal(validateRatioInput("16"), "");
  });

  it("returns empty for valid decimal", () => {
    assert.equal(validateRatioInput("2.39"), "");
  });

  it("returns empty for empty string", () => {
    assert.equal(validateRatioInput(""), "");
  });

  it("returns error for non-numeric", () => {
    assert.equal(validateRatioInput("abc"), "Must be a positive number");
  });

  it("returns error for zero", () => {
    assert.equal(validateRatioInput("0"), "Must be greater than 0");
  });

  it("returns error for negative", () => {
    assert.equal(validateRatioInput("-5"), "Must be a positive number");
  });
});

describe("parseRatioComponent", () => {
  it("parses integer '16' to 16", () => {
    assert.equal(parseRatioComponent("16"), 16);
  });

  it("parses decimal '2.39' to 2.39", () => {
    assert.ok(Math.abs(parseRatioComponent("2.39") - 2.39) < 0.001);
  });

  it("returns null for empty", () => {
    assert.equal(parseRatioComponent(""), null);
  });

  it("returns null for non-numeric", () => {
    assert.equal(parseRatioComponent("abc"), null);
  });

  it("returns null for zero", () => {
    assert.equal(parseRatioComponent("0"), null);
  });

  it("returns null for non-string", () => {
    assert.equal(parseRatioComponent(16), null);
    assert.equal(parseRatioComponent(null), null);
  });
});

describe("COMMON_RATIOS", () => {
  it("contains at least 10 standard ratios", () => {
    assert.ok(COMMON_RATIOS.length >= 10);
  });

  it("each entry has label, w, h, decimal", () => {
    for (var i = 0; i < COMMON_RATIOS.length; i++) {
      var r = COMMON_RATIOS[i];
      assert.ok(typeof r.label === "string");
      assert.ok(typeof r.w === "number");
      assert.ok(typeof r.h === "number");
      assert.ok(typeof r.decimal === "number");
      assert.ok(r.decimal > 0);
    }
  });
});
