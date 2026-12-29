// Draws one moment of the film with WebGL: two pictures, their colour tables,
// the transition between them and the finishing pass. Every formula follows
// the export (`script.rs`, `effects.rs` and `joins.rs` of `aero-render` and
// FFmpeg's `xfade`), so the preview is the film and not a sketch of it.

import { gradeTable, isNeutral, TABLE_SIZE } from './grade.ts';
import type { Grade } from './grade.ts';

import { view } from './effects.ts';
import type { Camera, Effect, Motion } from './effects.ts';
import type { Transition } from './transitions.ts';

export type { Effect, Motion, Transition };

export interface Layer extends Camera {
  picture: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  grade: Grade;
  /** How many times stronger than in the film the moves are. */
  strong?: number;
}

export interface Moment {
  now: Layer;
  /** The clip before, while the transition runs. */
  before: Layer | null;
  transition: Transition;
  /** How far the transition is, 0 to 1. */
  blend: number;
  /** Length of the transition in frames. */
  frames: number;
  vignette: number;
  grain: number;
  /** Opening and closing fade, 0 black to 1 full. */
  light: number;
  /** Height of one black bar as a part of the picture. */
  bar: number;
}

const KINDS: Record<Transition, number> = {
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
};

const EFFECT_KINDS: Record<Effect, number> = {
  none: 0,
  // These two are moves of the camera.
  pulse: 0,
  shake: 0,
  miniature: 1,
  dream: 2,
  sunlight: 3,
};

const VERTEX = `#version 300 es
in vec2 corner; out vec2 uv;
void main() { uv = vec2(corner.x, 1.0 - corner.y); gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;

/** One clip as the shader sees it: `raw` is its graded picture under the
 * digital camera, the other function adds the effect of the clip. `taps` is how
 * many places a blur looks at. */
const side = (S: 'A' | 'B', name: 'a' | 'b') => `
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
vec3 soft${S}(vec2 at, float size, int taps) {
  vec3 sum = vec3(0.0);
  float from = random(at) * 6.2832;
  for (int i = 0; i < taps; i++) {
    float far = size * sqrt(-2.0 * log(1.0 - (float(i) + 0.5) / float(taps)));
    float angle = from + float(i) * 2.39996;
    sum += raw${S}(at + far * vec2(cos(angle), sin(angle) * aspect));
  }
  return sum / float(taps);
}
vec3 ${name}(vec2 at, int taps) {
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
}
vec3 ${name}(vec2 at) { return ${name}(at, 32); }`;

const FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D picA, picB; uniform sampler3D tableA, tableB;
uniform vec4 windowA, windowB; uniform vec2 fitA, fitB, partA, partB;
uniform float turnA, turnB; uniform int effectA, effectB;
uniform int kind; uniform float blend, frames, vignette, grain, light, bar, aspect, seed;
const float PI = 3.14159265;
float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 screen(vec3 x, vec3 y) { return 1.0 - (1.0 - x) * (1.0 - y); }
float spot(vec2 at, vec2 place, float size) {
  vec2 d = (at - place) * vec2(1.0, 1.0 / aspect);
  return exp(-dot(d, d) / size);
}
${side('A', 'a')}
${side('B', 'b')}
vec3 through(vec3 ground, float q) {
  vec3 first = mix(ground, a(uv), smoothstep(0.8, 1.0, q));
  vec3 second = mix(b(uv), ground, smoothstep(0.2, 1.0, q));
  return mix(second, first, q);
}
float eased(float p) { p = clamp(p, 0.0, 1.0); return p * p * p * (p * (p * 6.0 - 15.0) + 10.0); }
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
}
vec3 rush() {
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
}
// A blend over the middle of the transition.
float middle() {
  float start = floor(0.3 * frames + 0.5);
  return clamp((blend * frames - start) / max(1.0, frames - 2.0 * start), 0.0, 1.0);
}
vec3 blurred() {
  float away = 1.0 - abs(2.0 * blend - 1.0), far = 0.0163 * away * away * (3.0 - 2.0 * away), m = middle();
  if (far < 0.0005) return mix(a(uv), b(uv), m);
  vec3 c = vec3(0.0);
  if (m < 1.0) c += (1.0 - m) * softA(uv, far, 40);
  if (m > 0.0) c += m * softB(uv, far, 40);
  return c;
}
vec3 leak() {
  float p = blend, e = sin(PI * p), flood = pow(e, 4.0);
  float one = spot(uv, vec2(-0.15 + 1.3 * p, 0.3), 0.16), two = spot(uv, vec2(1.1 - 1.1 * p, 0.85), 0.1);
  vec3 l = e * (vec3(1.0, 0.42, 0.16) * one + vec3(0.9, 0.55, 0.28) * two) + vec3(0.5, 0.5, 0.44) * flood;
  return screen(mix(a(uv), b(uv), middle()), 1.0 - exp(-1.7 * l));
}
float chance(uint x, uint y) {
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
}
vec2 zoomed(float scale) { return (uv - 0.5) / scale + 0.5; }
// A blend between two parts of the transition, in whole frames.
float melted(float from, float to) {
  float start = floor(from * frames + 0.5), end = max(start + 1.0, floor(to * frames + 0.5));
  return clamp((floor(blend * frames + 0.001) - start) / (end - start), 0.0, 1.0);
}
vec3 landing() {
  float m = melted(0.34, 0.48);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames, u = max(0.0, t - 0.3) / 0.7;
    if (m < 1.0) sum += (1.0 - m) * a(zoomed(pow(2.1, pow(min(1.0, t / 0.48), 2.0))), 4);
    if (m > 0.0) sum += m * b(zoomed(1.0 - 0.4 * exp(-2.6 * u) * (1.0 - u)), 4);
  }
  return sum / 12.0;
}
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
}
vec3 closer() {
  float m = melted(0.2, 0.8);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float t = blend + float(i) / 12.0 / frames;
    if (m < 1.0) sum += (1.0 - m) * a(zoomed(1.0 + 0.38 * t * t), 4);
    if (m > 0.0) sum += m * b(zoomed(1.0 - 0.24 * (1.0 - t) * (1.0 - t)), 4);
  }
  return sum / 12.0;
}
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
}
vec3 joined() {
  float p = blend, q = 1.0 - blend;
  if (p >= 1.0) return b(uv);
  if (kind == 30) return punched();
  if (kind == 29) return closer();
  if (kind == 28) return portal();
  if (kind == 27) return landing();
  if (kind >= 26) return glitch();
  if (kind == 25) return leak();
  if (kind == 24) return blurred();
  if (kind >= 22) return rush();
  if (kind >= 18) return whip();
  float far = length((uv - 0.5) * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  if (kind == 0) return mix(a(uv), b(uv), p);
  // FFmpeg mixes with the ends of the scale, a little past black and white.
  if (kind == 1) return through(vec3(-0.0731), q);
  if (kind == 2) return through(vec3(1.0913), q);
  if (kind == 3) return uv.x > q ? b(uv) : a(uv);
  if (kind == 4) return uv.x > p ? a(uv) : b(uv);
  if (kind == 5) return uv.y > q ? b(uv) : a(uv);
  if (kind == 6) return uv.y > p ? a(uv) : b(uv);
  if (kind == 7) return uv.x > q ? b(uv - vec2(q, 0.0)) : a(uv + vec2(p, 0.0));
  if (kind == 8) return uv.x < p ? b(uv + vec2(q, 0.0)) : a(uv - vec2(p, 0.0));
  if (kind == 9) return uv.y > q ? b(uv - vec2(0.0, q)) : a(uv + vec2(0.0, p));
  if (kind == 10) return uv.y < p ? b(uv + vec2(0.0, q)) : a(uv - vec2(0.0, p));
  if (kind == 11) return mix(a(uv), b(uv), smoothstep(0.0, 1.0, 1.0 + uv.x - q * 2.0));
  if (kind == 12) return mix(a(uv), b(uv), smoothstep(0.0, 1.0, 2.0 - uv.x - q * 2.0));
  if (kind == 13) return mix(b(uv), a(uv), smoothstep(0.0, 1.0, far + (q - 0.5) * 3.0));
  if (kind == 14) return mix(a(uv), b(uv), smoothstep(0.0, 1.0, far + (p - 0.5) * 3.0));
  if (kind == 15) {
    vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
    return mix(a(uv), b(uv), smoothstep(0.0, 1.0, atan(d.x, d.y) - (q - 0.5) * PI * 2.5));
  }
  if (kind == 16) {
    vec3 near = a((uv - 0.5) * smoothstep(0.5, 1.0, q) + 0.5);
    return mix(b(uv), near, smoothstep(0.0, 0.5, q));
  }
  float size = ceil(min(p, q) * 50.0) / 50.0 * 2.0 / 20.0;
  vec2 cell = size * vec2(1.0 / aspect, 1.0);
  vec2 at = size > 0.0 ? min((floor(uv / cell) + 0.5) * cell, vec2(0.999)) : uv;
  return mix(a(at), b(at), p);
}
void main() {
  if (uv.y < bar || uv.y > 1.0 - bar) { color = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 c = joined();
  float far = length((uv - 0.5) * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  c *= pow(cos(0.75 * vignette * far), 4.0);
  c += (random(uv + seed) - 0.5) * grain * 24.0 / 255.0;
  color = vec4(c * light, 1.0);
}`;

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('the graphics card gave no shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'program');
  }
  return program;
}

/** Colour tables kept on the graphics card. */
const TABLES_KEPT = 24;

export class Stage {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly places = new Map<string, WebGLUniformLocation | null>();
  private readonly pictures: [WebGLTexture, WebGLTexture];
  private readonly tables = new Map<string, WebGLTexture>();

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl;
    this.program = compile(gl);
    gl.useProgram(this.program);
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(this.program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    this.pictures = [this.picture(), this.picture()];
    ['picA', 'picB', 'tableA', 'tableB'].forEach((name, i) => gl.uniform1i(this.at(name), i));
  }

  private at(name: string): WebGLUniformLocation | null {
    let place = this.places.get(name);
    if (place === undefined) {
      place = this.gl.getUniformLocation(this.program, name);
      this.places.set(name, place);
    }
    return place;
  }

  private picture(): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  }

  private table(grade: Grade): WebGLTexture {
    const key = isNeutral(grade) ? 'plain' : JSON.stringify(grade);
    const kept = this.tables.get(key);
    if (kept) {
      // Most recently used last.
      this.tables.delete(key);
      this.tables.set(key, kept);
      return kept;
    }
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, texture);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
      gl.texParameteri(gl.TEXTURE_3D, side, gl.CLAMP_TO_EDGE);
    }
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const n = TABLE_SIZE;
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, gradeTable(grade));
    this.tables.set(key, texture);
    if (this.tables.size > TABLES_KEPT) {
      const [oldest, old] = this.tables.entries().next().value!;
      gl.deleteTexture(old);
      this.tables.delete(oldest);
    }
    return texture;
  }

  private layer(side: 0 | 1, layer: Layer, aspect: number) {
    const { gl } = this;
    const name = side === 0 ? 'A' : 'B';
    const table = this.table(layer.grade);
    gl.activeTexture(gl.TEXTURE0 + side);
    gl.bindTexture(gl.TEXTURE_2D, this.pictures[side]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, layer.picture);
    gl.activeTexture(gl.TEXTURE2 + side);
    gl.bindTexture(gl.TEXTURE_3D, table);
    const { window, turn } = view(layer, layer.strong);
    gl.uniform4fv(this.at(`window${name}`), window);
    gl.uniform1f(this.at(`turn${name}`), turn);
    gl.uniform1i(this.at(`effect${name}`), EFFECT_KINDS[layer.effect]);
    gl.uniform2f(this.at(`part${name}`), layer.part, layer.seconds);
    // The whole picture is shown; missing edges are black.
    const own = layer.width / layer.height;
    gl.uniform2f(this.at(`fit${name}`), Math.max(1, aspect / own), Math.max(1, own / aspect));
  }

  draw(moment: Moment) {
    const { gl } = this;
    const { width, height } = gl.canvas;
    const aspect = width / height;
    gl.viewport(0, 0, width, height);
    // Side B always holds the clip that is on; A only matters while blending.
    this.layer(1, moment.now, aspect);
    this.layer(0, moment.before ?? moment.now, aspect);
    gl.uniform1i(this.at('kind'), KINDS[moment.transition]);
    gl.uniform1f(this.at('blend'), moment.before ? moment.blend : 1);
    gl.uniform1f(this.at('frames'), Math.max(1, moment.frames));
    gl.uniform1f(this.at('vignette'), moment.vignette / 100);
    gl.uniform1f(this.at('grain'), moment.grain / 100);
    gl.uniform1f(this.at('light'), moment.light);
    gl.uniform1f(this.at('bar'), moment.bar);
    gl.uniform1f(this.at('aspect'), aspect);
    gl.uniform1f(this.at('seed'), Math.random());
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
