// Draws one moment of the film with WebGL: two pictures, their colour tables,
// the transition between them and the finishing pass. Every formula follows
// the export (`crates/aero-render/src/script.rs` and FFmpeg's `xfade`), so the
// preview is the film and not a sketch of it.

import { gradeTable, isNeutral, TABLE_SIZE } from './grade.ts';
import type { Grade } from './grade.ts';

export type Transition =
  | 'none'
  | 'fade'
  | 'dissolve'
  | 'fade_black'
  | 'fade_white'
  | 'wipe_left'
  | 'wipe_right'
  | 'wipe_up'
  | 'wipe_down'
  | 'slide_left'
  | 'slide_right'
  | 'slide_up'
  | 'slide_down'
  | 'smooth_left'
  | 'smooth_right'
  | 'circle_open'
  | 'circle_close'
  | 'radial'
  | 'zoom_in'
  | 'pixelize';

export type Motion =
  | 'none'
  | 'push_in'
  | 'pull_out'
  | 'drift_left'
  | 'drift_right'
  | 'drift_up'
  | 'drift_down';

export interface Layer {
  picture: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  grade: Grade;
  motion: Motion;
  /** How much of the clip has been shown, 0 to 1. */
  part: number;
}

export interface Moment {
  now: Layer;
  /** The clip before, while the transition runs. */
  before: Layer | null;
  transition: Transition;
  /** How far the transition is, 0 to 1. */
  blend: number;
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
};

/** Part of the picture a digital move cuts off, as in the export. */
const MOTION_CUT = 8 / 108;

/** The visible window of a slow digital move: [left, top, width, height]. */
export function motionWindow(motion: Motion, part: number): [number, number, number, number] {
  const p = Math.min(1, Math.max(0, part));
  let cut = MOTION_CUT;
  let x = 0.5;
  let y = 0.5;
  if (motion === 'none') cut = 0;
  else if (motion === 'push_in') cut *= p;
  else if (motion === 'pull_out') cut *= 1 - p;
  else if (motion === 'drift_left') x = 1 - p;
  else if (motion === 'drift_right') x = p;
  else if (motion === 'drift_up') y = 1 - p;
  else y = p;
  return [cut * x, cut * y, 1 - cut, 1 - cut];
}

const VERTEX = `#version 300 es
in vec2 corner; out vec2 uv;
void main() { uv = vec2(corner.x, 1.0 - corner.y); gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D picA, picB; uniform sampler3D tableA, tableB;
uniform vec4 windowA, windowB; uniform vec2 fitA, fitB;
uniform int kind; uniform float blend, vignette, grain, light, bar, aspect, seed;
const float PI = 3.14159265;
vec3 take(sampler2D pic, sampler3D table, vec4 win, vec2 fit, vec2 at) {
  vec2 p = win.xy + at * win.zw;
  p = (p - 0.5) * fit + 0.5;
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) return vec3(0.0);
  vec3 c = texture(pic, p).rgb;
  return texture(table, c * ${(TABLE_SIZE - 1).toFixed(1)} / ${TABLE_SIZE.toFixed(1)} + 0.5 / ${TABLE_SIZE.toFixed(1)}).rgb;
}
vec3 a(vec2 at) { return take(picA, tableA, windowA, fitA, at); }
vec3 b(vec2 at) { return take(picB, tableB, windowB, fitB, at); }
float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 through(vec3 ground, float q) {
  vec3 first = mix(ground, a(uv), smoothstep(0.8, 1.0, q));
  vec3 second = mix(b(uv), ground, smoothstep(0.2, 1.0, q));
  return mix(second, first, q);
}
vec3 joined() {
  float p = blend, q = 1.0 - blend;
  if (p >= 1.0) return b(uv);
  float far = length((uv - 0.5) * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  if (kind == 0) return mix(a(uv), b(uv), p);
  if (kind == 1) return through(vec3(0.0), q);
  if (kind == 2) return through(vec3(1.0), q);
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
    gl.uniform4fv(this.at(`window${name}`), motionWindow(layer.motion, layer.part));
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
