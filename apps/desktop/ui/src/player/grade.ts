// The colours of a film as one lookup table, computed exactly like
// `crates/aero-render/src/color.rs`, so the live preview and the exported film
// show the same colours. `grade.test.ts` holds both to the same numbers.

export type Rgb = [number, number, number];

export interface ColorAdjust {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temperature: number;
  tint: number;
  saturation: number;
  vibrance: number;
}

export const NO_ADJUST: ColorAdjust = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
};

export type Look =
  | 'none'
  | 'natural_pop'
  | 'warm_cinematic'
  | 'vivid'
  | 'cool_teal'
  | 'orange_teal'
  | 'golden_hour'
  | 'moody'
  | 'faded'
  | 'black_white';

export interface Grade {
  clip: ColorAdjust;
  clipLook: Look;
  film: ColorAdjust;
  filmLook: Look;
  /** Percent of the film look that is used. */
  strength: number;
}

/** Points along one side of the table. */
export const TABLE_SIZE = 33;

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const luma = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const each = (c: Rgb, f: (v: number, i: number) => number): Rgb => [f(c[0], 0), f(c[1], 1), f(c[2], 2)];
const modulo = (v: number, by: number) => ((v % by) + by) % by;

function smooth(from: number, to: number, v: number): number {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
}

function contrast(v: number, amount: number, pivot: number): number {
  const x = clamp(v);
  return x <= pivot
    ? pivot * (x / pivot) ** amount
    : 1 - (1 - pivot) * ((1 - x) / (1 - pivot)) ** amount;
}

function saturate(c: Rgb, amount: number): Rgb {
  const y = luma(c);
  return each(c, (v) => clamp(y + (v - y) * amount));
}

function chroma(c: Rgb): number {
  const high = Math.max(...c);
  return high <= 0 ? 0 : (high - Math.min(...c)) / high;
}

function hue([r, g, b]: Rgb): number {
  const high = Math.max(r, g, b);
  const range = high - Math.min(r, g, b);
  if (range <= 1e-6) return 0;
  const sector =
    high === r ? modulo((g - b) / range, 6) : high === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return sector * 60;
}

function nearHue(at: number, center: number, width: number): number {
  const away = modulo(at - center + 180, 360) - 180;
  return 1 - smooth(0, width, Math.abs(away));
}

function turnHue(c: Rgb, degrees: number): Rgb {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const y = luma(c);
  const k = (1 - cos) / 3;
  const s = Math.sin(angle) / Math.sqrt(3);
  const d = each(c, (v) => v - y);
  const turned: Rgb = [
    d[0] * (cos + k) + d[1] * (k - s) + d[2] * (k + s),
    d[0] * (k + s) + d[1] * (cos + k) + d[2] * (k - s),
    d[0] * (k - s) + d[1] * (k + s) + d[2] * (cos + k),
  ];
  const shift = luma(turned);
  return each(turned, (v) => clamp(v - shift + y));
}

export function isUntouched(a: ColorAdjust): boolean {
  return Object.values(a).every((v) => v === 0);
}

function adjust(input: Rgb, a: ColorAdjust): Rgb {
  if (isUntouched(a)) return input;
  const exposure = a.exposure / 100;
  const highlights = a.highlights / 100;
  const shadows = a.shadows / 100;
  const temperature = a.temperature / 100;
  const tint = a.tint / 100;
  const gain = 2 ** (exposure * 1.5);
  let balance: Rgb = [
    1 + 0.28 * temperature + 0.1 * tint,
    1 - 0.16 * tint,
    1 - 0.3 * temperature + 0.1 * tint,
  ];
  const level = luma(balance);
  balance = each(balance, (v) => v / level);
  let c = each(input, (v, i) => {
    const peak = gain * balance[i]!;
    const linear = clamp(v) ** 2.2 * peak;
    const roll = (x: number) => 1 - Math.exp(-(x - 0.6) / 0.4);
    const rolled = peak > 1 && linear > 0.6 ? 0.6 + (0.4 * roll(linear)) / roll(peak) : linear;
    return rolled ** (1 / 2.2);
  });
  const y = luma(c);
  const bend = (away: number) => {
    const t = Math.min(away / 0.6, 1);
    return away * (1 - t) * (1 - t);
  };
  const lift = shadows * 0.85 * bend(y) + highlights * 0.75 * bend(1 - y);
  if (y > 1e-4) c = each(c, (v) => clamp(v * (1 + lift / y)));
  if (a.contrast !== 0) c = each(c, (v) => contrast(v, 2 ** ((a.contrast / 100) * 0.8), 0.45));
  const muted = 1 - chroma(c);
  return saturate(
    c,
    (1 + a.saturation / 100) * (1 + (a.vibrance / 100) * 0.9 * muted * smooth(0.02, 0.2, chroma(c))),
  );
}

interface Recipe {
  contrast: number;
  pivot: number;
  /** Turn, saturation and brightness of greens, then of blues. */
  greens: Rgb;
  blues: Rgb;
  /** The same for reds and oranges. */
  warms?: Rgb;
  saturation: number;
  shadows: Rgb;
  middle: Rgb;
  lights: Rgb;
  black: number;
  white: number;
}

const PLAIN: Recipe = {
  contrast: 1,
  pivot: 0.42,
  greens: [0, 1, 0],
  blues: [0, 1, 0],
  saturation: 1,
  shadows: [0, 0, 0],
  middle: [0, 0, 0],
  lights: [0, 0, 0],
  black: 0,
  white: 1,
};

const RECIPES: Record<Exclude<Look, 'none' | 'black_white'>, Recipe> = {
  natural_pop: {
    ...PLAIN,
    contrast: 1.12,
    greens: [-4, 1.04, 0],
    blues: [-3, 1.12, -0.03],
    saturation: 1.1,
    lights: [0.006, 0.002, -0.004],
  },
  warm_cinematic: {
    contrast: 1.2,
    pivot: 0.4,
    greens: [-14, 0.78, -0.02],
    blues: [-10, 0.86, -0.04],
    saturation: 1.02,
    shadows: [-0.012, 0.004, 0.018],
    middle: [0.02, 0.004, -0.014],
    lights: [0.034, 0.012, -0.034],
    black: 0.018,
    white: 0.985,
  },
  vivid: {
    ...PLAIN,
    contrast: 1.2,
    greens: [3, 1.18, 0],
    blues: [-4, 1.24, -0.05],
    saturation: 1.2,
  },
  cool_teal: {
    contrast: 1.22,
    pivot: 0.4,
    greens: [22, 0.62, -0.03],
    blues: [-20, 1.05, -0.04],
    saturation: 1,
    shadows: [-0.034, 0.01, 0.03],
    middle: [0.004, 0, 0],
    lights: [0.04, 0.01, -0.036],
    black: 0.012,
    white: 0.99,
  },
  orange_teal: {
    contrast: 1.24,
    pivot: 0.41,
    greens: [-18, 0.62, -0.03],
    blues: [-26, 1.06, -0.05],
    warms: [4, 1.24, 0.02],
    saturation: 1.05,
    shadows: [-0.036, 0.008, 0.028],
    middle: [0.01, 0, -0.006],
    lights: [0.042, 0.014, -0.034],
    black: 0.012,
    white: 0.99,
  },
  golden_hour: {
    contrast: 1.08,
    pivot: 0.44,
    greens: [-20, 0.92, 0.01],
    blues: [-6, 0.7, 0],
    saturation: 1.06,
    shadows: [0.016, 0, -0.008],
    middle: [0.046, 0.012, -0.04],
    lights: [0.052, 0.022, -0.06],
    black: 0.012,
    white: 1,
  },
  moody: {
    contrast: 1.42,
    pivot: 0.5,
    greens: [-10, 0.52, -0.05],
    blues: [-8, 0.66, -0.06],
    saturation: 0.82,
    shadows: [-0.014, 0, 0.02],
    middle: [0, 0, 0.004],
    lights: [0.012, 0.004, -0.01],
    black: 0.02,
    white: 0.93,
  },
  faded: {
    contrast: 0.96,
    pivot: 0.45,
    greens: [-12, 0.72, 0],
    blues: [-14, 0.76, 0],
    saturation: 0.86,
    shadows: [0.01, 0.006, 0.026],
    middle: [0.014, 0.004, -0.008],
    lights: [0.016, 0.008, -0.024],
    black: 0.075,
    white: 0.955,
  },
};

function applyLook(input: Rgb, look: Look): Rgb {
  if (look === 'none') return input;
  if (look === 'black_white') {
    const y = clamp(0.36 * input[0] + 0.58 * input[1] + 0.06 * input[2]);
    const grey = 0.015 + 0.975 * contrast(y, 1.24, 0.44);
    return [grey, grey, grey];
  }
  const r = RECIPES[look];
  let c = each(input, (v) => clamp(v));
  const colourful = smooth(0.05, 0.25, chroma(c));
  for (const [center, width, change] of [
    [105, 65, r.greens],
    [215, 60, r.blues],
    [22, 42, r.warms],
  ] as const) {
    if (!change) continue;
    const [turn, saturation, light] = change;
    const near = nearHue(hue(c), center, width) * colourful;
    if (near > 0) {
      c = turnHue(c, turn * near);
      c = saturate(c, 1 + (saturation - 1) * near);
      c = each(c, (v) => clamp(v * (1 + light * near * 2)));
    }
  }
  c = each(c, (v) => contrast(v, r.contrast, r.pivot));
  c = saturate(c, r.saturation);
  const y = luma(c);
  const dark = 1 - smooth(0, 0.5, y);
  const bright = smooth(0.45, 1, y);
  const middle = Math.max(0, 1 - dark - bright);
  return each(c, (v, i) => {
    const toned = v + r.shadows[i]! * dark + r.middle[i]! * middle + r.lights[i]! * bright;
    return r.black + (r.white - r.black) * clamp(toned);
  });
}

export function applyGrade(rgb: Rgb, g: Grade): Rgb {
  let c = adjust(rgb, g.clip);
  c = applyLook(c, g.clipLook);
  c = adjust(c, g.film);
  const graded = applyLook(c, g.filmLook);
  const part = g.filmLook === 'none' ? 0 : g.strength / 100;
  return each(c, (v, i) => clamp(v + (graded[i]! - v) * part));
}

export function isNeutral(g: Grade): boolean {
  return (
    isUntouched(g.clip) &&
    isUntouched(g.film) &&
    g.clipLook === 'none' &&
    (g.filmLook === 'none' || g.strength === 0)
  );
}

/** The table as RGBA bytes with red changing fastest, ready for a 3D texture. */
export function gradeTable(g: Grade): Uint8Array {
  const last = TABLE_SIZE - 1;
  const out = new Uint8Array(TABLE_SIZE ** 3 * 4);
  let at = 0;
  for (let b = 0; b < TABLE_SIZE; b += 1) {
    for (let gr = 0; gr < TABLE_SIZE; gr += 1) {
      for (let r = 0; r < TABLE_SIZE; r += 1) {
        const c = applyGrade([r / last, gr / last, b / last], g);
        out[at] = Math.round(c[0] * 255);
        out[at + 1] = Math.round(c[1] * 255);
        out[at + 2] = Math.round(c[2] * 255);
        out[at + 3] = 255;
        at += 4;
      }
    }
  }
  return out;
}
