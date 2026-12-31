// Draws one moment of the film with WebGL: two pictures, their colour tables,
// the transition between them and the finishing pass. The formulas are in
// `shaders.ts`; they follow the export, so the preview is the film and not a
// sketch of it.

import { gradeTable, isNeutral, TABLE_SIZE } from './grade.ts';
import type { Grade } from './grade.ts';

import { view } from './effects.ts';
import type { Camera, Effect, EffectNow, Motion } from './effects.ts';
import { Programs } from './programs.ts';
import type { Program } from './programs.ts';
import { EFFECT_KINDS, extraOf, familyOf, KINDS, PLAIN } from './shaders.ts';
import type { Transition } from './transitions.ts';

export type { Effect, Motion, Transition };

export interface Layer extends Camera {
  picture: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  grade: Grade;
  /** Where in its effect the clip is, when that lasts for a part of it. */
  effectNow?: EffectNow;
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
  /** Part of a flight through the lens that is over before it starts, because it
   * is shorter than the one in the opening. */
  begun?: number;
  vignette: number;
  grain: number;
  /** Opening and closing fade, 0 black to 1 full. */
  light: number;
  /** Height of one black bar as a part of the picture. */
  bar: number;
}

/** Colour tables kept on the graphics card. */
const TABLES_KEPT = 24;

export class Stage {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: Programs;
  private readonly hearers = new Set<() => void>();
  private readonly pictures: [WebGLTexture, WebGLTexture];
  private readonly tables = new Map<string, WebGLTexture>();

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl;
    this.programs = new Programs(gl, () => this.hearers.forEach((hear) => hear()));
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.pictures = [this.picture(), this.picture()];
    // One clip without anything around it can always be shown.
    this.programs.now('still', PLAIN);
  }

  /** Told when a transition or an effect can be drawn that could not before. */
  listen(hear: () => void): () => void {
    this.hearers.add(hear);
    return () => this.hearers.delete(hear);
  }

  /** Prepare what a film needs before the player comes to it. */
  expect(joins: Iterable<{ transition: Transition | null; effects: number }>) {
    for (const { transition, effects } of joins) this.programs.get(transition ? familyOf(transition) : 'still', effects);
  }

  /** The program for this moment. Until it is prepared the nearest one there is
   * draws: without the effect, then a plain blend, then a cut. */
  private choose({ now, before, transition }: Moment): { program: Program; join: Transition; two: boolean } {
    const has = (layer: Layer | null) => (layer ? extraOf(layer.effect) : PLAIN);
    const effects = has(now) | has(before);
    const { programs } = this;
    if (before) {
      const family = familyOf(transition);
      const own = programs.get(family, effects) ?? programs.get(family, PLAIN);
      if (own) return { program: own, join: transition, two: true };
      const plain = programs.get('simple', PLAIN);
      if (plain) return { program: plain, join: 'fade', two: true };
    }
    return { program: programs.get('still', effects) ?? programs.now('still', PLAIN), join: 'none', two: false };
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

  private layer({ at }: Program, side: 0 | 1, layer: Layer, aspect: number) {
    const { gl } = this;
    const name = side === 0 ? 'A' : 'B';
    gl.activeTexture(gl.TEXTURE0 + side);
    gl.bindTexture(gl.TEXTURE_2D, this.pictures[side]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, layer.picture);
    gl.activeTexture(gl.TEXTURE2 + side);
    // A new table is filled where it is used, not in the place of the other clip.
    gl.bindTexture(gl.TEXTURE_3D, this.table(layer.grade));
    const { window, turn } = view(layer, layer.strong);
    gl.uniform4fv(at(`window${name}`), window);
    gl.uniform1f(at(`turn${name}`), turn);
    gl.uniform1i(at(`effect${name}`), EFFECT_KINDS[layer.effect]);
    const { part, seconds, strength } = layer.effectNow ?? { ...layer, strength: 1 };
    gl.uniform3f(at(`part${name}`), part, seconds, strength);
    // The whole picture is shown; missing edges are black.
    const own = layer.width / layer.height;
    gl.uniform2f(at(`fit${name}`), Math.max(1, aspect / own), Math.max(1, own / aspect));
  }

  draw(moment: Moment) {
    const { gl } = this;
    const { width, height } = gl.canvas;
    const aspect = width / height;
    gl.viewport(0, 0, width, height);
    const { program, join, two } = this.choose(moment);
    const { at } = program;
    gl.useProgram(program.use);
    // Side B always holds the clip that is on; A only matters while blending.
    this.layer(program, 1, moment.now, aspect);
    if (two && moment.before) this.layer(program, 0, moment.before, aspect);
    gl.uniform1i(at('kind'), KINDS[join]);
    gl.uniform1f(at('blend'), two ? moment.blend : 1);
    gl.uniform1f(at('frames'), Math.max(1, moment.frames));
    gl.uniform1f(at('begun'), moment.begun ?? 0);
    gl.uniform1f(at('vignette'), moment.vignette / 100);
    gl.uniform1f(at('grain'), moment.grain / 100);
    gl.uniform1f(at('light'), moment.light);
    gl.uniform1f(at('bar'), moment.bar);
    gl.uniform1f(at('aspect'), aspect);
    gl.uniform1f(at('seed'), Math.random());
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    this.hearers.clear();
    this.programs.dispose();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
