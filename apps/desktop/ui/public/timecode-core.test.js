import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseRate,
  parseTimecode,
  framesToTimecode,
  framesToSeconds,
  framesToFlicks,
  FLICKS_PER_SECOND,
} from "./timecode-core.js";

describe("parseRate", () => {
  it("parses integer fps", () => {
    const r = parseRate("24");
    assert.equal(r.fps, 24);
    assert.equal(r.num, 24);
    assert.equal(r.den, 1);
  });

  it("parses rational fps", () => {
    const r = parseRate("30000/1001");
    assert.equal(r.num, 30000);
    assert.equal(r.den, 1001);
    assert.ok(Math.abs(r.fps - 29.970029970) < 0.001);
  });

  it("returns null for zero denominator", () => {
    assert.equal(parseRate("30/0"), null);
  });

  it("returns null for zero numerator", () => {
    assert.equal(parseRate("0/1"), null);
  });

  it("returns null for non-numeric", () => {
    assert.equal(parseRate("abc"), null);
  });

  it("rejects multiple slashes", () => {
    assert.equal(parseRate("30/1/2"), null);
  });

  it("rejects negative sign in rate", () => {
    assert.equal(parseRate("-24"), null);
  });

  it("rejects decimal in rate", () => {
    assert.equal(parseRate("29.97"), null);
  });

  it("rejects non-digit characters in rational parts", () => {
    assert.equal(parseRate("30x/1001"), null);
    assert.equal(parseRate("30000/1x"), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseRate(""), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseRate(24), null);
    assert.equal(parseRate(null), null);
  });
});

describe("parseTimecode", () => {
  it("parses zero timecode", () => {
    assert.equal(parseTimecode("00:00:00:00", 30), 0);
  });

  it("parses 1 second at 30fps", () => {
    assert.equal(parseTimecode("00:00:01:00", 30), 30);
  });

  it("parses 1 hour at 24fps", () => {
    assert.equal(parseTimecode("01:00:00:00", 24), 86400);
  });

  it("parses mixed timecode at 29.97", () => {
    const fps = 30000 / 1001;
    const frames = parseTimecode("00:01:00:00", fps);
    assert.equal(frames, 1800);
  });

  it("rejects frames >= fps", () => {
    assert.equal(parseTimecode("00:00:00:30", 30), null);
  });

  it("rejects seconds >= 60", () => {
    assert.equal(parseTimecode("00:00:60:00", 30), null);
  });

  it("rejects minutes >= 60", () => {
    assert.equal(parseTimecode("00:60:00:00", 30), null);
  });

  it("rejects wrong number of parts", () => {
    assert.equal(parseTimecode("00:00:00", 30), null);
    assert.equal(parseTimecode("00:00:00:00:00", 30), null);
  });

  it("rejects empty string", () => {
    assert.equal(parseTimecode("", 30), null);
  });

  it("rejects non-digit characters in fields", () => {
    assert.equal(parseTimecode("1x:00:00:00", 30), null);
    assert.equal(parseTimecode("00:2a:00:00", 30), null);
    assert.equal(parseTimecode("00:00:01 :00", 30), null);
    assert.equal(parseTimecode("00:00:00:+", 30), null);
  });

  it("rejects negative sign in fields", () => {
    assert.equal(parseTimecode("-1:00:00:00", 30), null);
    assert.equal(parseTimecode("00:-1:00:00", 30), null);
  });

  it("rejects decimal point in fields", () => {
    assert.equal(parseTimecode("01.5:00:00:00", 30), null);
  });

  it("rejects non-string input", () => {
    assert.equal(parseTimecode(123, 30), null);
    assert.equal(parseTimecode(null, 30), null);
  });
});

describe("framesToTimecode", () => {
  it("formats zero", () => {
    const rate = parseRate("30");
    assert.equal(framesToTimecode(0, rate), "00:00:00:00");
  });

  it("formats 30 frames at 30fps = 1 second", () => {
    const rate = parseRate("30");
    assert.equal(framesToTimecode(30, rate), "00:00:01:00");
  });

  it("formats 86400 frames at 24fps = 1 hour", () => {
    const rate = parseRate("24");
    assert.equal(framesToTimecode(86400, rate), "01:00:00:00");
  });

  it("formats complex timecode at 29.97", () => {
    const rate = parseRate("30000/1001");
    assert.equal(framesToTimecode(1800, rate), "00:01:00:00");
  });

  it("rejects negative frames", () => {
    const rate = parseRate("30");
    assert.equal(framesToTimecode(-5, rate), null);
  });

  it("rejects decimal frames", () => {
    const rate = parseRate("30");
    assert.equal(framesToTimecode(1.5, rate), null);
  });

  it("rejects NaN", () => {
    const rate = parseRate("30");
    assert.equal(framesToTimecode(NaN, rate), null);
  });

  it("rejects Infinity", () => {
    const rate = parseRate("30");
    assert.equal(framesToTimecode(Infinity, rate), null);
  });
});

describe("framesToSeconds", () => {
  it("converts integer rate", () => {
    const rate = parseRate("30");
    assert.equal(framesToSeconds(30, rate), 1);
  });

  it("converts rational rate", () => {
    const rate = parseRate("30000/1001");
    const secs = framesToSeconds(30000, rate);
    assert.ok(Math.abs(secs - 1001) < 0.001);
  });

  it("zero frames = zero seconds", () => {
    const rate = parseRate("24");
    assert.equal(framesToSeconds(0, rate), 0);
  });

  it("rejects negative frames", () => {
    const rate = parseRate("30");
    assert.equal(framesToSeconds(-1, rate), null);
  });

  it("rejects decimal frames", () => {
    const rate = parseRate("30");
    assert.equal(framesToSeconds(1.5, rate), null);
  });
});

describe("framesToFlicks", () => {
  it("converts 1 second worth of frames to flicks", () => {
    const rate = parseRate("30");
    assert.equal(framesToFlicks(30, rate), FLICKS_PER_SECOND);
  });

  it("zero frames = zero flicks", () => {
    const rate = parseRate("24");
    assert.equal(framesToFlicks(0, rate), 0);
  });

  it("converts rational rate correctly", () => {
    const rate = parseRate("30000/1001");
    const flicks = framesToFlicks(30000, rate);
    assert.equal(flicks, 1001 * FLICKS_PER_SECOND);
  });

  it("rejects negative frames", () => {
    const rate = parseRate("30");
    assert.equal(framesToFlicks(-1, rate), null);
  });

  it("rejects decimal frames", () => {
    const rate = parseRate("30");
    assert.equal(framesToFlicks(2.7, rate), null);
  });
});

describe("roundtrip", () => {
  it("parseTimecode -> framesToTimecode roundtrips at 24fps", () => {
    const rate = parseRate("24");
    const tc = "01:23:45:12";
    const frames = parseTimecode(tc, rate.fps);
    assert.equal(framesToTimecode(frames, rate), tc);
  });

  it("parseTimecode -> framesToTimecode roundtrips at 29.97fps", () => {
    const rate = parseRate("30000/1001");
    const tc = "00:10:30:15";
    const frames = parseTimecode(tc, rate.fps);
    assert.equal(framesToTimecode(frames, rate), tc);
  });

  it("parseTimecode -> framesToTimecode roundtrips at 60fps", () => {
    const rate = parseRate("60");
    const tc = "02:00:00:59";
    const frames = parseTimecode(tc, rate.fps);
    assert.equal(framesToTimecode(frames, rate), tc);
  });
});
