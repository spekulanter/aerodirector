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
};

export const EFFECT_KINDS: Record<Effect, number> = {
  none: 0,
  // These two are moves of the camera.
  pulse: 0,
  shake: 0,
  miniature: 1,
  dream: 2,
  sunlight: 3,
};

/** Everything a film can need: the clips alone, and each blend of two. */
export function needsOf(clips: { transition: Transition; transitionFrames: number; effect: Effect }[]) {
  return clips.flatMap((clip, i) => {
    const effects = EFFECT_KINDS[clip.effect] > 0;
    const before = clips[i - 1];
    const alone = { transition: null, effects };
    if (!before || clip.transitionFrames === 0) return [alone];
    return [alone, { transition: clip.transition, effects: effects || EFFECT_KINDS[before.effect] > 0 }];
  });
}

/** `still` shows one clip, `simple` has all transitions of one step. */
export const FAMILIES = ['still', 'simple', 'whip', 'rush', 'blur', 'leak', 'glitch', 'landing', 'portal', 'closer', 'punch', 'lens'] as const;
export type Family = (typeof FAMILIES)[number];

export function familyOf(transition: Transition): Exclude<Family, 'still'> {
  const kind = KINDS[transition];
  if (kind < 18) return 'simple';
  if (kind < 22) return 'whip';
  if (kind < 24) return 'rush';
  return (['blur', 'leak', 'glitch', 'landing', 'portal', 'closer', 'punch', 'lens'] as const)[kind - 24]!;
}

export const VERTEX = `#version 300 es
in vec2 corner; out vec2 uv;
void main() { uv = vec2(corner.x, 1.0 - corner.y); gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;

/** One clip as the shader sees it: `raw` is its graded picture under the
 * digital camera, the last function adds the effect of the clip, which costs
 * the most. `taps` is how many places a blur looks at. */
const side = (S: 'A' | 'B', name: 'a' | 'b', effects: boolean, blurs: boolean) => `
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
  effects || blurs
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
  vec3 c = raw${S}(at);
  if (effect${S} == 1) {
    float t = clamp((abs(at.y - 0.56) - 0.1) / 0.24, 0.0, 1.0);
    if (t > 0.0) c = mix(c, soft${S}(at, 0.006, taps), t * t * (3.0 - 2.0 * t));
  } else if (effect${S} == 2) {
    c = mix(c, screen(c, soft${S}(at, 0.012, taps)), 0.38);
  } else if (effect${S} == 3) {
    vec2 sun = vec2(0.96 - 0.22 * part${S}.x, -0.06 + 0.1 * part${S}.x);
    float wide = (0.62 + 0.06 * sin(2.1 * part${S}.y)) * spot(at, sun, 0.2);
    float core = 0.35 * spot(at, sun, 0.02);
    c = screen(c, min(vec3(1.0), vec3(1.0, 0.7, 0.36) * wide + vec3(1.0, 0.92, 0.75) * core));
  }
  return c;
}`
    : `vec3 ${name}(vec2 at, int taps) { return raw${S}(at); }`
}
vec3 ${name}(vec2 at) { return ${name}(at, 32); }`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D picA, picB; uniform sampler3D tableA, tableB;
uniform vec4 windowA, windowB; uniform vec2 fitA, fitB, partA, partB;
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
    `float chance(uint x, uint y) {
  uint h = x * 0x9E3779B1u ^ y * 0x85EBCA77u;
  h ^= h >> 15; h *= 0xC2B2AE3Du; h ^= h >> 13;
  return float(h >> 8) / 16777216.0;
}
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
// The size of the hole in the lens of the ready-made openings, frame by frame.
float hole(float p) { return 0.05 * pow(15.0, p + 0.8 * p * p - 0.8 * p * p * p); }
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
export function fragment(family: Family, effects: boolean): string {
  if (family === 'still') return [HEAD, side('B', 'b', effects, false), 'vec3 joined() { return b(uv); }', MAIN].join('\n');
  const [text, name] = JOINS[family];
  const blurs = family === 'blur';
  return [
    HEAD,
    side('A', 'a', effects, blurs),
    side('B', 'b', effects, blurs),
    text,
    `vec3 joined() { return blend >= 1.0 ? b(uv) : ${name}(); }`,
    MAIN,
  ].join('\n');
}
