// The programs of the graphics card that draw a film. A card needs long to
// prepare a program: one with every transition in it took eighteen seconds, and
// the whole window stood still meanwhile. So each kind of transition is a small
// program of its own, prepared beside the work when a film needs it. Every
// formula follows the export (`script.rs`, `effects.rs` and `joins.rs` of
// `aero-render` and FFmpeg's `xfade`).

import { TABLE_SIZE } from './grade.ts';
import type { Effect } from './effects.ts';
import type { Transition } from './transitions.ts';

export const KINDS: Record<Transition, number> = {
  none: 0,
  fade: 0,
  dissolve: 0,
  fade_black: 1,
  fade_white: 2,
  wipe_left: 3,
  wipe_right: 4,
  wipe_up: 5,
  wipe_down: 6,
  slide_left: 7,
  slide_right: 8,
  slide_up: 9,
  slide_down: 10,
  smooth_left: 11,
  smooth_right: 12,
  circle_open: 13,
  circle_close: 14,
  radial: 15,
  zoom_in: 16,
  pixelize: 17,
  whip_left: 18,
  whip_right: 19,
  whip_up: 20,
  whip_down: 21,
  zoom_through: 22,
  spin: 23,
  blur: 24,
  light_leak: 25,
  glitch: 26,
  beat_zoom: 27,
  portal: 28,
  zoom_blend: 29,
  zoom_punch: 30,
  lens: 31,
  lens_close: 37,
  negative: 32,
  slices: 33,
  torn_paper: 34,
  mist: 35,
  snapshot: 36,
};

export const EFFECT_KINDS: Record<Effect, number> = {
  none: 0,
  // These two are moves of the camera.
  pulse: 0,
  shake: 0,
  miniature: 1,
  dream: 2,
  sunlight: 3,
  color_returns: 4,
  only_warm: 5,
  only_green: 6,
  only_blue: 7,
  photo: 8,
  window: 9,
  blackout: 10,
};

/** Everything a film can need: the clips alone, and each blend of two. */
/** What a program can do to a clip: blur and light, take colour away, or both.
 * A program carries only what its clips use, because the blur costs the most. */
export const PLAIN = 0;
export const LIGHT = 1;
export const COLOUR = 2;

export function extraOf(effect: Effect): number {
  const kind = EFFECT_KINDS[effect];
  return kind === 0 ? PLAIN : kind < 4 || kind === EFFECT_KINDS.photo ? LIGHT : COLOUR;
}

export function needsOf(clips: { transition: Transition; transitionFrames: number; effect: Effect }[]) {
  return clips.flatMap((clip, i) => {
    const effects = extraOf(clip.effect);
    const before = clips[i - 1];
    const alone = { transition: null, effects };
    if (!before || clip.transitionFrames === 0) return [alone];
    return [alone, { transition: clip.transition, effects: effects | extraOf(before.effect) }];
  });
}

/** Transitions that are a family of their own, in the order of their numbers. */
const OWN = ['blur', 'leak', 'glitch', 'landing', 'portal', 'closer', 'punch', 'lens', 'negative', 'slices', 'torn', 'mist', 'snapshot', 'closing'] as const;
/** `still` shows one clip, `simple` has all transitions of one step. */
export const FAMILIES = ['still', 'simple', 'whip', 'rush', ...OWN] as const;
export type Family = (typeof FAMILIES)[number];

export function familyOf(transition: Transition): Exclude<Family, 'still'> {
  const kind = KINDS[transition];
  if (kind < 18) return 'simple';
  if (kind < 22) return 'whip';
  if (kind < 24) return 'rush';
  return OWN[kind - 24]!;
}

export const VERTEX = `#version 300 es
in vec2 corner; out vec2 uv;
void main() { uv = vec2(corner.x, 1.0 - corner.y); gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;

/** One clip as the shader sees it: `raw` is its graded picture under the
 * digital camera, the last function adds the effect of the clip, which costs
 * the most. `taps` is how many places a blur looks at. */
const side = (S: 'A' | 'B', name: 'a' | 'b', effects: number, blurs: boolean) => `
vec3 raw${S}(vec2 at) {
  at = abs(at - 2.0 * floor(at * 0.5 + 0.5));
  vec2 d = (at - 0.5) * vec2(aspect, 1.0);
  float c = cos(turn${S}), s = sin(turn${S});
  d = vec2(c * d.x + s * d.y, c * d.y - s * d.x) / vec2(aspect, 1.0);
  vec2 p = (window${S}.xy + window${S}.zw * 0.5 + d * window${S}.zw - 0.5) * fit${S} + 0.5;
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) return vec3(0.0);
  vec3 seen = textureLod(pic${S}, p, 0.0).rgb;
  return textureLod(table${S}, seen * ${(TABLE_SIZE - 1).toFixed(1)} / ${TABLE_SIZE.toFixed(1)} + 0.5 / ${TABLE_SIZE.toFixed(1)}, 0.0).rgb;
}
${
  effects & LIGHT || blurs
    ? `vec3 soft${S}(vec2 at, float size, int taps) {
  vec3 sum = vec3(0.0);
  float from = random(at) * 6.2832;
  for (int i = 0; i < taps; i++) {
    float far = size * sqrt(-2.0 * log(1.0 - (float(i) + 0.5) / float(taps)));
    float angle = from + float(i) * 2.39996;
    sum += raw${S}(at + far * vec2(cos(angle), sin(angle) * aspect));
  }
  return sum / float(taps);
}`
    : ''
}
${
  effects
    ? `vec3 ${name}(vec2 at, int taps) {
  // The effect can last for a part of the clip only, and comes and goes there.
  float strong = part${S}.z;
  vec3 plain = raw${S}(at);
  if (strong <= 0.0) return plain;
  vec2 seen = at;${
        effects & LIGHT
          ? `
  float size = 0.0, much = 0.0;
  if (effect${S} == 1) {
    size = 0.006;
    much = smoothstep(0.1, 0.34, abs(at.y - 0.56));
  } else if (effect${S} == 2) { size = 0.012; much = 1.0; }
  else if (effect${S} == 8) {
    // A photograph over its own blurred picture.
    vec2 d = abs(at - 0.5) * vec2(1.0, 1.0 / aspect) - 0.38 * vec2(1.0, 1.0 / aspect);
    if (max(d.x, d.y) < 0.0) seen = (at - 0.5) / 0.76 + 0.5;
    else if (max(d.x, d.y) < 0.008) return mix(plain, vec3(1.0), strong);
    else {
      seen = (at - 0.5) * 0.8 + 0.5;
      size = 0.016;
      much = 0.62 * (1.0 - 0.5 * exp(-length(max(d - 0.008, 0.0)) / 0.02));
    }
  }`
          : ''
      }
  vec3 c = raw${S}(seen);
  ${effects & COLOUR ? `if (effect${S} > 3 && effect${S} != 8) return mix(plain, coloured(c, at, effect${S}, part${S}.x), strong);` : ''}${
    effects & LIGHT
      ? `
  // One blur for all of them: the loop is what a card needs long to prepare.
  vec3 blurred = much > 0.0 ? soft${S}(seen, size, taps) : c;
  if (effect${S} == 1) c = painted(mix(c, blurred, much));
  else if (effect${S} == 2) c = mix(c, screen(c, blurred), 0.38);
  else if (effect${S} == 8) c = much > 0.0 ? blurred * much : c;
  else if (effect${S} == 3) {
    vec2 sun = vec2(0.96 - 0.22 * part${S}.x, -0.06 + 0.1 * part${S}.x);
    float wide = (0.62 + 0.06 * sin(2.1 * part${S}.y)) * spot(at, sun, 0.2);
    float core = 0.35 * spot(at, sun, 0.02);
    c = screen(c, min(vec3(1.0), vec3(1.0, 0.7, 0.36) * wide + vec3(1.0, 0.92, 0.75) * core));
  }`
      : ''
  }
  return mix(plain, c, strong);
}`
    : `vec3 ${name}(vec2 at, int taps) { return raw${S}(at); }`
}
vec3 ${name}(vec2 at) { return ${name}(at, 32); }`;

/** Models are painted in strong colours: contrast 12 and saturation 28. */
const PAINTED = `vec3 painted(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 low = 0.45 * pow(c / 0.45, vec3(1.0688)), high = 1.0 - 0.55 * pow((1.0 - c) / 0.55, vec3(1.0688));
  c = mix(high, low, step(c, vec3(0.45)));
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return clamp(y + (c - y) * 1.28, 0.0, 1.0);
}`;

/** Effects that only take colour away. */
const COLOURED = `float lightness(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 coloured(vec3 c, vec2 at, int effect, float part) {
  if (effect == 10) return vec3(0.0);
  vec3 grey = vec3(lightness(c));
  if (effect == 4) {
    float far = length((at - 0.5) * vec2(aspect, 1.0)) / (0.5 * length(vec2(aspect, 1.0)));
    float open = smoothstep(0.06, 0.66, part);
    return mix(grey, c, smoothstep(0.0, 0.4, open * 1.4 - far));
  }
  if (effect == 9) {
    float open = smoothstep(0.1, 0.75, part);
    vec2 past = abs(at - 0.5) - mix(vec2(0.17, 0.33), vec2(0.505), open);
    float line = max(past.x, past.y / aspect);
    return line < 0.0 ? c : line < 0.0016 ? vec3(1.0) : grey * 0.55;
  }
  float most = max(c.r, max(c.g, c.b)), strong = most - min(c.r, min(c.g, c.b));
  float hue = 0.0;
  if (strong > 0.0) hue = 60.0 * (most == c.r ? mod((c.g - c.b) / strong, 6.0) : most == c.g ? (c.b - c.r) / strong + 2.0 : (c.r - c.g) / strong + 4.0);
  vec2 kept = effect == 5 ? vec2(24.0, 34.0) : effect == 6 ? vec2(105.0, 40.0) : vec2(212.0, 36.0);
  float off = abs(hue - kept.x);
  off = min(off, 360.0 - off);
  return mix(grey, c, (1.0 - smoothstep(kept.y, kept.y + 22.0, off)) * smoothstep(0.05, 0.17, strong));
}`;

const CHANCE = `float chance(uint x, uint y) {
  uint h = x * 0x9E3779B1u ^ y * 0x85EBCA77u;
  h ^= h >> 15; h *= 0xC2B2AE3Du; h ^= h >> 13;
  return float(h >> 8) / 16777216.0;
}`;

/** Clouds and the fibres of paper, the same as in `textures.rs`. */
const CLOUD = `${CHANCE}
float hills(vec2 p) {
  uvec2 i = uvec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i.x, i.y), chance(i.x + 1u, i.y), f.x), mix(chance(i.x, i.y + 1u), chance(i.x + 1u, i.y + 1u), f.x), f.y);
}
float cloud(vec2 p) {
  float sum = 0.0, high = 1.0;
  for (int i = 0; i < 3; i++) { sum += high * hills(p * exp2(float(i)) + 17.0 * float(i)); high *= 0.5; }
  return sum / 1.75;
}`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D picA, picB; uniform sampler3D tableA, tableB;
uniform vec4 windowA, windowB; uniform vec2 fitA, fitB; uniform vec3 partA, partB;
uniform float turnA, turnB; uniform int effectA, effectB;
uniform int kind; uniform float blend, frames, begun, vignette, grain, light, bar, aspect, seed;
const float PI = 3.14159265;
float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 screen(vec3 x, vec3 y) { return 1.0 - (1.0 - x) * (1.0 - y); }
float spot(vec2 at, vec2 place, float size) {
  vec2 d = (at - place) * vec2(1.0, 1.0 / aspect);
  return exp(-dot(d, d) / size);
}`;

const MIDDLE = `// A blend over the middle of the transition.
float middle() {
  float start = floor(0.3 * frames + 0.5);
  return clamp((blend * frames - start) / max(1.0, frames - 2.0 * start), 0.0, 1.0);
}`;

const ZOOMED = `vec2 zoomed(float scale) { return (uv - 0.5) / scale + 0.5; }`;

/** The size of the hole in the lens of the ready-made openings and closings,
 * frame by frame. */
const HOLE = 'float hole(float p) { return 0.05 * pow(15.0, p + 0.8 * p * p - 0.8 * p * p * p); }';

const MELTED = `// A blend between two parts of the transition, in whole frames.
float melted(float from, float to) {
  float start = floor(from * frames + 0.5), end = max(start + 1.0, floor(to * frames + 0.5));
  return clamp((floor(blend * frames + 0.001) - start) / (end - start), 0.0, 1.0);
}`;

/** What each family adds, and the function that joins the two pictures. */
const JOINS: Record<Exclude<Family, 'still'>, [text: string, name: string]> = {
  simple: [
    `// Where each picture is seen and how much of the second one: a card prepares
// two pictures much sooner than two for every kind.
vec3 simple() {
  float p = blend, q = 1.0 - blend, m = p;
  float far = length((uv - 0.5) * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  vec2 x = uv, y = uv;
  if (kind == 3) m = uv.x > q ? 1.0 : 0.0;
  else if (kind == 4) m = uv.x > p ? 0.0 : 1.0;
  else if (kind == 5) m = uv.y > q ? 1.0 : 0.0;
  else if (kind == 6) m = uv.y > p ? 0.0 : 1.0;
  else if (kind == 7) { m = uv.x > q ? 1.0 : 0.0; x.x += p; y.x -= q; }
  else if (kind == 8) { m = uv.x < p ? 1.0 : 0.0; x.x -= p; y.x += q; }
  else if (kind == 9) { m = uv.y > q ? 1.0 : 0.0; x.y += p; y.y -= q; }
  else if (kind == 10) { m = uv.y < p ? 1.0 : 0.0; x.y -= p; y.y += q; }
  else if (kind == 11) m = smoothstep(0.0, 1.0, 1.0 + uv.x - q * 2.0);
  else if (kind == 12) m = smoothstep(0.0, 1.0, 2.0 - uv.x - q * 2.0);
  else if (kind == 13) m = 1.0 - smoothstep(0.0, 1.0, far + (q - 0.5) * 3.0);
  else if (kind == 14) m = smoothstep(0.0, 1.0, far + (p - 0.5) * 3.0);
  else if (kind == 15) {
    vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
    m = smoothstep(0.0, 1.0, atan(d.x, d.y) - (q - 0.5) * PI * 2.5);
  } else if (kind == 16) {
    x = (uv - 0.5) * smoothstep(0.5, 1.0, q) + 0.5;
    m = 1.0 - smoothstep(0.0, 0.5, q);
  } else if (kind == 17) {
    float size = ceil(min(p, q) * 50.0) / 50.0 * 2.0 / 20.0;
    vec2 cell = size * vec2(1.0 / aspect, 1.0);
    if (size > 0.0) x = y = min((floor(uv / cell) + 0.5) * cell, vec2(0.999));
  }
  vec3 one = a(x), two = b(y);
  if (kind == 1 || kind == 2) {
    // FFmpeg mixes with the ends of the scale, a little past black and white.
    vec3 ground = vec3(kind == 1 ? -0.0731 : 1.0913);
    one = mix(ground, one, smoothstep(0.8, 1.0, q));
    two = mix(two, ground, smoothstep(0.2, 1.0, q));
  }
  return mix(one, two, m);
}`,
    'simple',
  ],
  whip: [
    `float eased(float p) { p = clamp(p, 0.0, 1.0); return p * p * p * (p * (p * 6.0 - 15.0) + 10.0); }
// The two pictures side by side, seen \`way\` pictures further.
vec3 beside(vec2 at, float way) {
  bool level = kind < 20, forward = kind == 18 || kind == 20;
  float x = (level ? at.x : at.y) + (forward ? way : 1.0 - way);
  bool next = x >= 1.0;
  if (next) x -= 1.0;
  vec2 there = level ? vec2(x, at.y) : vec2(at.x, x);
  return next == forward ? b(there, 4) : a(there, 4);
}
vec3 whip() {
  float way = eased(blend), trail = (eased(blend + 1.0 / frames) - way) * 0.6;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float off = ((float(i) + 0.5) / 16.0 - 0.5) * trail;
    sum += beside(uv + (kind < 20 ? vec2(off, 0.0) : vec2(0.0, off)), way);
  }
  return sum / 16.0;
}`,
    'whip',
  ],
  rush: [`vec3 rush() {
  bool first = blend < 0.5;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames;
    float q = first ? pow(2.0 * t, 2.0) : pow(max(0.0, 2.0 - 2.0 * t), 2.0);
    float turn = kind == 22 ? 0.0 : (first ? q : -q) * 0.87266;
    float scale = kind == 22 ? (first ? pow(2.2, q) : pow(1.5, -q)) : 1.0 + 0.45 * q;
    vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
    d = vec2(cos(turn) * d.x + sin(turn) * d.y, cos(turn) * d.y - sin(turn) * d.x) / scale;
    vec2 at = d / vec2(aspect, 1.0) + 0.5;
    sum += first ? a(at, 4) : b(at, 4);
  }
  return sum / 12.0;
}`, 'rush'],
  blur: [
    `${MIDDLE}
vec3 blurred() {
  float away = 1.0 - abs(2.0 * blend - 1.0), far = 0.0163 * away * away * (3.0 - 2.0 * away), m = middle();
  if (far < 0.0005) return mix(a(uv), b(uv), m);
  vec3 c = vec3(0.0);
  if (m < 1.0) c += (1.0 - m) * softA(uv, far, 40);
  if (m > 0.0) c += m * softB(uv, far, 40);
  return c;
}`,
    'blurred',
  ],
  leak: [
    `${MIDDLE}
vec3 leak() {
  float p = blend, e = sin(PI * p), flood = pow(e, 4.0);
  float one = spot(uv, vec2(-0.15 + 1.3 * p, 0.3), 0.16), two = spot(uv, vec2(1.1 - 1.1 * p, 0.85), 0.1);
  vec3 l = e * (vec3(1.0, 0.42, 0.16) * one + vec3(0.9, 0.55, 0.28) * two) + vec3(0.5, 0.5, 0.44) * flood;
  return screen(mix(a(uv), b(uv), middle()), 1.0 - exp(-1.7 * l));
}`,
    'leak',
  ],
  glitch: [
    `${CHANCE}
vec3 glitch() {
  float at = floor(blend * frames + 0.001);
  uint tick = uint(at) / 2u, stripe = uint(clamp(uv.y, 0.0, 0.9999) * 18.0);
  float strength = min(1.0, sin(PI * (at + 0.5) / frames) * 1.8);
  float aside = chance(stripe, tick) > 0.5 ? (chance(stripe + 64u, tick) - 0.5) * 0.11 * strength : 0.0;
  float apart = 0.009 * strength;
  vec2 r = uv + vec2(aside - apart, 0.0), g = uv + vec2(aside, 0.0), l = uv + vec2(aside + apart, 0.0);
  if (blend < 0.5) return vec3(a(r, 8).r, a(g, 8).g, a(l, 8).b);
  return vec3(b(r, 8).r, b(g, 8).g, b(l, 8).b);
}`,
    'glitch',
  ],
  landing: [
    `${ZOOMED}
${MELTED}
vec3 landing() {
  float m = melted(0.34, 0.48);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames, u = max(0.0, t - 0.3) / 0.7;
    if (m < 1.0) sum += (1.0 - m) * a(zoomed(pow(2.1, pow(min(1.0, t / 0.48), 2.0))), 4);
    if (m > 0.0) sum += m * b(zoomed(1.0 - 0.4 * exp(-2.6 * u) * (1.0 - u)), 4);
  }
  return sum / 12.0;
}`,
    'landing',
  ],
  portal: [
    `${ZOOMED}
vec3 portal() {
  vec3 around = vec3(0.0), inside = vec3(0.0);
  float mask = 0.0, soft = 0.012;
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames;
    float near = pow(1.0 / 0.07, t * t * (3.0 - 2.0 * t)), size = 0.07 * near;
    around += a(zoomed(near), 4);
    inside += b(zoomed(size), 4);
    vec2 edge = (0.5 * size * (1.0 + 4.0 * soft) - abs(uv - 0.5)) * vec2(1.0, 1.0 / aspect) / soft;
    vec2 cover = 1.0 / (1.0 + exp(-1.7 * edge));
    mask += cover.x * cover.y;
  }
  float come = min(1.0, floor(blend * frames + 0.001) / 3.0);
  return mix(around, inside, mask / 12.0 * come) / 12.0;
}`,
    'portal',
  ],
  closer: [
    `${ZOOMED}
${MELTED}
vec3 closer() {
  float m = melted(0.2, 0.8);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames;
    if (m < 1.0) sum += (1.0 - m) * a(zoomed(1.0 + 0.38 * t * t), 4);
    if (m > 0.0) sum += m * b(zoomed(1.0 - 0.24 * (1.0 - t) * (1.0 - t)), 4);
  }
  return sum / 12.0;
}`,
    'closer',
  ],
  punch: [
    `${ZOOMED}
// A violent rush, a hard cut on a whole frame, and the next picture comes to rest.
vec3 punched() {
  bool first = floor(blend * frames + 0.001) < clamp(floor((frames * 2.0 + 2.0) / 5.0), 1.0, frames - 1.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames;
    sum += first
      ? a(zoomed(pow(4.2, pow(min(1.0, t / 0.4), 2.0))), 4)
      : b(zoomed(1.0 - 0.1 * pow(1.0 - max(0.0, t - 0.4) / 0.6, 2.0)), 4);
  }
  return sum / 12.0;
}`,
    'punched',
  ],
  lens: [
    `${ZOOMED}
${HOLE}
vec3 lens() {
  // A shorter one is the last part of the whole flight.
  float p = mix(begun, 1.0, blend);
  float r = hole(p), far = length((uv - 0.5) * vec2(1.0, 1.0 / aspect));
  float m = smoothstep(0.0, 1.0, (r - far) / (0.1 * r)) * smoothstep(0.0, 0.22, blend);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = min(1.0, p + float(i) / 12.0 * (1.0 - begun) / frames);
    float small = pow(1.0 + pow(0.27 / hole(t), 4.0), -0.25);
    sum += b(zoomed(1.0 - (1.0 - small) * (1.0 - pow(t, 4.0))), 4);
  }
  return mix(a(uv), sum / 12.0, m);
}`,
    'lens',
  ],
  // The same backwards: the picture that ends is in the hole and gets small.
  closing: [
    `${ZOOMED}
${HOLE}
vec3 closing() {
  float way = 1.0 - begun, p = 1.0 - blend * way;
  float r = hole(p), far = length((uv - 0.5) * vec2(1.0, 1.0 / aspect));
  float m = smoothstep(0.0, 1.0, (r - far) / (0.1 * r)) * smoothstep(0.0, 0.22, 1.0 - blend);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = max(0.0, p - float(i) / 12.0 * way / frames);
    float small = pow(1.0 + pow(0.27 / hole(t), 4.0), -0.25);
    sum += a(zoomed(1.0 - (1.0 - small) * (1.0 - pow(t, 4.0))), 4);
  }
  return mix(b(uv), sum / 12.0, m);
}`,
    'closing',
  ],
  negative: [
    `// A cool negative spreads from the middle, and the next picture comes out of its own.
vec3 turned() {
  float at = floor(blend * frames + 0.001);
  bool first = at < ceil(frames / 2.0);
  vec3 c = first ? a(uv) : b(uv), no = 1.0 - c;
  no = 0.45 * no + 0.55 * vec3(0.8, 0.93, 1.12) * dot(no, vec3(0.2126, 0.7152, 0.0722));
  float far = length((uv - 0.5) * vec2(aspect, 1.0)) / (0.5 * length(vec2(aspect, 1.0)));
  float q = clamp(first ? (at + 1.0) / frames / 0.26 : (at / frames - 0.58) / 0.42, 0.0, 1.0);
  float round = clamp((q * 1.4 - far) / 0.4, 0.0, 1.0);
  return mix(c, min(no, 1.0), smoothstep(0.0, 1.0, first ? round : 1.0 - round));
}`,
    'turned',
  ],
  slices: [
    `float eased(float p) { p = clamp(p, 0.0, 1.0); return p * p * p * (p * (p * 6.0 - 15.0) + 10.0); }
vec3 slices() {
  int strip = int(clamp(uv.x, 0.0, 0.9999) * 5.0);
  float late = float[5](0.2, 0.0, 0.3, 0.1, 0.4)[strip];
  bool up = strip % 2 == 0;
  float way = eased((blend - late) / 0.6), trail = (eased((blend + 1.0 / frames - late) / 0.6) - way) * 0.6;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float y = uv.y + ((float(i) + 0.5) / 16.0 - 0.5) * trail + (up ? way : 1.0 - way);
    bool next = y >= 1.0;
    vec2 there = vec2(uv.x, next ? y - 1.0 : y);
    sum += next == up ? b(there, 4) : a(there, 4);
  }
  return sum / 16.0;
}`,
    'slices',
  ],
  torn: [
    `${CLOUD}
// The next picture is a sheet of paper; its edge is torn and throws a shadow.
vec3 torn() {
  float v = uv.y, x = uv.x - (1.34 * blend * blend * (3.0 - 2.0 * blend) - 0.24);
  float edge = 0.09 * (cloud(vec2(v * 6.0, 3.7)) - 0.5) + 0.012 * (cloud(vec2(v * 70.0, 11.3)) - 0.5) + 0.06 * (v - 0.5);
  float end = edge + 0.010 + 0.022 * cloud(vec2(v * 11.0, 21.9)) + 0.004 * cloud(vec2(v * 160.0, 31.1));
  if (x < edge) return b(uv);
  if (x < end) return vec3(0.965, 0.95, 0.925) * (0.9 + 0.1 * cloud(vec2((x + 0.1) * 90.0, v * 50.0)));
  return a(uv) * (1.0 - 0.5 * exp(-(x - end) / 0.022));
}`,
    'torn',
  ],
  mist: [
    `${CLOUD}
vec3 mist() {
  float p = blend, e = sin(PI * p);
  float thick = clamp((cloud(vec2(uv.x + 0.16 * p, uv.y / aspect) * 5.0) - 0.22) / 0.56, 0.0, 1.0);
  vec3 c = mix(a(uv), b(uv), smoothstep(0.0, 0.45, p * 1.45 - thick));
  return mix(c, vec3(0.859, 0.890, 0.929), 0.85 * e * e * (0.35 + 0.65 * thick));
}`,
    'mist',
  ],
  snapshot: [
    `${MELTED}
// A flash, and the picture is a photograph that falls out of the next one.
vec3 snapshot() {
  float back = 1.0 - pow(1.0 - clamp((blend - 0.03) / 0.4, 0.0, 1.0), 3.0);
  float fall = pow(clamp((blend - 0.6) / 0.4, 0.0, 1.0), 2.0);
  float turn = 0.3 * fall - 0.07 * back;
  // Places on the photograph, in picture widths from its middle.
  vec2 half_ = 0.5 * vec2(1.0, 1.0 / aspect);
  vec2 d = (uv - 0.5) * vec2(1.0, 1.0 / aspect) - fall * vec2(0.1, 1.35 / aspect);
  d = vec2(cos(turn) * d.x + sin(turn) * d.y, cos(turn) * d.y - sin(turn) * d.x) / (1.0 - 0.36 * back);
  vec2 past = abs(d) - half_;
  float far = max(past.x, past.y);
  vec3 c;
  if (far < 0.0) c = a(d / vec2(1.0, 1.0 / aspect) + 0.5);
  else if (far < 0.022) c = vec3(1.0);
  else {
    float away = length(max(past - 0.022, 0.0));
    c = b(uv) * (1.0 - (away < 0.05 ? 0.45 * exp(-away / 0.012) : 0.0));
  }
  return mix(c, vec3(1.0), 0.85 * (1.0 - melted(0.0, 0.18)));
}`,
    'snapshot',
  ],
};

const MAIN = `void main() {
  if (uv.y < bar || uv.y > 1.0 - bar) { color = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 c = joined();
  float far = length((uv - 0.5) * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  c *= pow(cos(0.75 * vignette * far), 4.0);
  c += (random(uv + seed) - 0.5) * grain * 24.0 / 255.0;
  color = vec4(c * light, 1.0);
}`;

/** The text of one program. */
export function fragment(family: Family, effects: number): string {
  const colours = [...(effects & COLOUR ? [COLOURED] : []), ...(effects & LIGHT ? [PAINTED] : [])];
  if (family === 'still') return [HEAD, ...colours, side('B', 'b', effects, false), 'vec3 joined() { return b(uv); }', MAIN].join('\n');
  const [text, name] = JOINS[family];
  const blurs = family === 'blur';
  return [
    HEAD,
    ...colours,
    side('A', 'a', effects, blurs),
    side('B', 'b', effects, blurs),
    text,
    `vec3 joined() { return blend >= 1.0 ? b(uv) : ${name}(); }`,
    MAIN,
  ].join('\n');
}
