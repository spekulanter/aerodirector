// The film on the desk. What a person does shows at once; the engine gets it
// right after and has the last word. When somebody else changed the film in
// between, the person's changes are done again on top of theirs.

import { codeOf } from './engine.ts';
import type { Engine, Screen } from './engine.ts';
import type { Film } from './model.ts';

export type Change = (film: Film) => Film | null;

interface Step {
  label: string;
  changes: Change[];
  /** More of the same may come: a slider that is still held. */
  open: boolean;
  /** Many shots at once: none of them becomes the person's own work. */
  whole: boolean;
}

/** How long a held slider rests before it counts as one step. */
const REST = 260;
/** Times a change is tried again on a film that somebody else changed. */
const TRIES = 4;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function changedParts(before: Film, now: Film): Set<string> {
  const parts = (f: Film) => [...f.clips, ...f.titles, ...f.sounds, ...f.graphics];
  const old = new Map(parts(before).map((c) => [c.id, c]));
  // Which shot a clip is from is found out here, it is no change of the film.
  const bare = (c: object | undefined) => ({ ...c, shot: null });
  return new Set(parts(now).filter((c) => !same(bare(old.get(c.id)), bare(c))).map((c) => c.id));
}

export class Desk {
  /** Grows with everything that is to be drawn again. */
  version = 0;
  film: Film;
  /** Clips, titles, sounds and graphics that the AI changed last. */
  touched = new Set<string>();
  private waiting: Step[] = [];
  private beforeAi: Film | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private line: Promise<void> = Promise.resolve();
  private working = 0;
  private readonly listeners = new Set<() => void>();

  /** The film as the engine has it. */
  truth: Screen;
  private readonly engine: Pick<Engine, 'arrange' | 'history' | 'screen'>;
  private readonly refused: (code: string) => void;

  /** `refused` hears when a change could not be kept. */
  constructor(
    engine: Pick<Engine, 'arrange' | 'history' | 'screen'>,
    truth: Screen,
    refused: (code: string) => void,
  ) {
    this.engine = engine;
    this.truth = truth;
    this.refused = refused;
    this.film = truth.film;
  }

  listen = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** False while something is still on its way to the disk. */
  get saved(): boolean {
    return this.waiting.length === 0 && this.working === 0;
  }

  private tell() {
    this.version += 1;
    this.listeners.forEach((l) => l());
  }

  /** One thing after another, in the order it was asked for. */
  private inLine<T>(work: () => Promise<T>): Promise<T> {
    this.working += 1;
    const run = this.line.then(work).finally(() => {
      this.working -= 1;
      this.tell();
    });
    this.line = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private show() {
    let film = this.truth.film;
    for (const step of this.waiting) for (const change of step.changes) film = change(film) ?? film;
    this.film = film;
    this.tell();
  }

  apply(label: string, change: Change, join = false, whole = false) {
    const next = change(this.film);
    if (!next || next === this.film) return;
    this.film = next;
    this.touched = new Set();
    this.beforeAi = null;
    const last = this.waiting.at(-1);
    if (join && last?.open && last.label === label) last.changes.push(change);
    else {
      if (last) last.open = false;
      this.waiting.push({ label, changes: [change], open: join, whole });
    }
    this.tell();
    clearTimeout(this.timer);
    if (join) this.timer = setTimeout(() => void this.flush(), REST);
    else void this.flush();
  }

  /** Hand over everything that waits. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const last = this.waiting.at(-1);
    if (!last) return this.line;
    last.open = false;
    return this.inLine(() => this.send());
  }

  private async send() {
    let tries = 0;
    while (this.waiting[0] && !this.waiting[0].open) {
      const [step] = this.waiting;
      let goal = this.truth.film;
      for (const change of step.changes) goal = change(goal) ?? goal;
      try {
        if (goal !== this.truth.film) this.truth = await this.engine.arrange(this.truth.revision, goal, step.whole);
        this.waiting.shift();
        tries = 0;
      } catch (error) {
        const code = codeOf(error);
        tries += 1;
        if (code !== 'stale_revision' || tries > TRIES) {
          this.waiting = [];
          this.refused(code);
        }
        this.truth = await this.engine.screen();
      }
      this.show();
    }
  }

  /** Take back (negative) or repeat steps. */
  history(steps: number): Promise<void> {
    void this.flush();
    return this.inLine(async () => {
      this.truth = await this.engine.history(steps);
      this.touched = new Set();
      this.beforeAi = null;
      this.show();
    });
  }

  /** From now on, what changes from outside is one piece of the AI's work. */
  aiBegins(): Promise<void> {
    void this.flush();
    return this.inLine(() => {
      this.beforeAi = this.truth.film;
      this.touched = new Set();
      return Promise.resolve();
    });
  }

  /** Somebody else changed something: fetch it. */
  reload(byAi: boolean): Promise<void> {
    return this.inLine(async () => {
      const before = this.truth.film;
      this.truth = await this.engine.screen();
      if (byAi) {
        this.beforeAi ??= before;
        this.touched = changedParts(this.beforeAi, this.truth.film);
      }
      this.show();
    });
  }

  /** The engine answered with the film as it is now. */
  take(work: () => Promise<Screen>): Promise<void> {
    void this.flush();
    return this.inLine(async () => {
      this.truth = await work();
      this.touched = new Set();
      this.beforeAi = null;
      this.show();
    });
  }
}
