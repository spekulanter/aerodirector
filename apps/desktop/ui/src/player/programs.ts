// Prepares the programs of the graphics card without making anybody wait.

import { fragment, VERTEX } from './shaders.ts';
import type { Family } from './shaders.ts';

/** How often the card is asked whether it is done, in milliseconds. */
const PAUSE = 25;

export interface Program {
  use: WebGLProgram;
  at: (name: string) => WebGLUniformLocation | null;
}

interface Making {
  program: WebGLProgram;
  ready: Program | null;
  failed: boolean;
}

const keyOf = (family: Family, effects: boolean) => `${family}${effects ? '+' : ''}`;

export class Programs {
  private readonly all = new Map<string, Making>();
  private readonly done: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private over = false;

  /** `news` is told whenever another program can be used. */
  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly news: () => void,
  ) {
    const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    this.done = parallel?.COMPLETION_STATUS_KHR;
  }

  /** The program, or null while the card still prepares it. */
  get(family: Family, effects: boolean): Program | null {
    return (this.all.get(keyOf(family, effects)) ?? this.start(family, effects)).ready;
  }

  /** The program, however long it takes. For the smallest one only. */
  now(family: Family, effects: boolean): Program {
    const making = this.all.get(keyOf(family, effects)) ?? this.start(family, effects);
    if (!making.ready) this.finish(making);
    if (!making.ready) throw new Error(this.gl.getProgramInfoLog(making.program) ?? 'program');
    return making.ready;
  }

  private start(family: Family, effects: boolean): Making {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, text] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment(family, effects)],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('the graphics card gave no shader');
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    // Every program reads the corners of the picture from the same place.
    gl.bindAttribLocation(program, 0, 'corner');
    gl.linkProgram(program);
    const making: Making = { program, ready: null, failed: false };
    this.all.set(keyOf(family, effects), making);
    this.ask();
    return making;
  }

  private ask() {
    if (this.over) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const { gl, done } = this;
      let news = false;
      let open = false;
      for (const making of this.all.values()) {
        if (making.ready || making.failed) continue;
        // Asking for the result itself would wait for it.
        if (done !== undefined && !gl.getProgramParameter(making.program, done) && !gl.isContextLost()) {
          open = true;
          continue;
        }
        this.finish(making);
        news = true;
      }
      if (open) this.ask();
      if (news) this.news();
    }, PAUSE);
  }

  private finish(making: Making) {
    const { gl } = this;
    if (!gl.getProgramParameter(making.program, gl.LINK_STATUS)) {
      making.failed = true;
      return;
    }
    gl.useProgram(making.program);
    ['picA', 'picB', 'tableA', 'tableB'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(making.program, name), i));
    const places = new Map<string, WebGLUniformLocation | null>();
    making.ready = {
      use: making.program,
      at: (name) => {
        let place = places.get(name);
        if (place === undefined) {
          place = gl.getUniformLocation(making.program, name);
          places.set(name, place);
        }
        return place;
      },
    };
  }

  dispose() {
    this.over = true;
    clearTimeout(this.timer);
  }
}
