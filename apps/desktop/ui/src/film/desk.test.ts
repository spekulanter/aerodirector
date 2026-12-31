import { PLAIN } from './sounds.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Desk } from './desk.ts';
import { EngineError } from './engine.ts';
import type { Screen } from './engine.ts';
import { NO_ADJUST } from '../player/grade.ts';
import type { Film } from './model.ts';

const film = (name: string, volume = 0): Film => ({
  name,
  rate: { num: 30, den: 1 },
  clips: [],
  titles: [],
  music: { file: 'a.wav', start: 0, volume, shape: PLAIN },
  sounds: [], graphics: [],
  style: { look: 'none', strength: 100, adjust: NO_ADJUST, grain: 0, vignette: 0, bars: 'none', fadeIn: 0, fadeOut: 0 },
});
const louder = (f: Film) => ({ ...f, music: f.music && { ...f.music, volume: f.music.volume + 1 } });
const renamed = (name: string) => (f: Film) => ({ ...f, name });

/** An engine that keeps the film and counts what it is asked. */
function engine() {
  const steps = [film('start')];
  let at = 0;
  const screen = (): Screen => ({
    film: steps[at]!,
    videos: [],
    missing: [],
    revision: String(steps.length * 100 + at),
    depth: at,
    canUndo: at > 0,
    canRedo: at + 1 < steps.length,
  });
  const put = (next: Film) => {
    steps.splice(at + 1);
    steps.push(next);
    at += 1;
  };
  return {
    steps,
    put,
    now: () => steps[at]!,
    screen: () => Promise.resolve(screen()),
    first: screen(),
    asked: [] as boolean[],
    async arrange(revision: string, next: Film, whole: boolean) {
      this.asked.push(whole);
      await new Promise((done) => setTimeout(done, 5));
      if (revision !== screen().revision) throw new EngineError('stale_revision', '');
      if (next.name === 'bad') throw new EngineError('invalid_edit', '');
      put(next);
      return screen();
    },
    history: (n: number) => {
      at = Math.max(0, Math.min(steps.length - 1, at + n));
      return Promise.resolve(screen());
    },
  };
}

test('a change shows at once and becomes one step of the engine', async () => {
  const e = engine();
  const desk = new Desk(e, e.first, () => assert.fail());
  desk.apply('name', renamed('one'));
  assert.equal(desk.film.name, 'one');
  assert.equal(desk.saved, false);
  await desk.flush();
  assert.equal(desk.saved, true);
  assert.equal(e.now().name, 'one');
  await desk.history(-1);
  assert.equal(desk.film.name, 'start');
});

test('a change of the whole film says so to the engine', async () => {
  const e = engine();
  const desk = new Desk(e, e.first, () => assert.fail());
  desk.apply('name', renamed('one'));
  desk.apply('colours', renamed('two'), false, true);
  await desk.flush();
  assert.deepEqual(e.asked, [false, true]);
});

test('a held slider is one step, however often it reports', async () => {
  const e = engine();
  const desk = new Desk(e, e.first, () => assert.fail());
  for (let i = 0; i < 20; i += 1) desk.apply('volume', louder, true);
  assert.equal(desk.film.music?.volume, 20);
  assert.equal(e.steps.length, 1);
  desk.apply('name', renamed('after'));
  await desk.flush();
  assert.deepEqual(
    e.steps.map((s) => [s.name, s.music?.volume]),
    [
      ['start', 0],
      ['start', 20],
      ['after', 20],
    ],
  );
});

test('a change survives what the AI does in the same moment', async () => {
  const e = engine();
  const desk = new Desk(e, e.first, () => assert.fail());
  desk.apply('volume', louder);
  e.put(renamed('from the AI')(e.now()));
  await desk.flush();
  assert.deepEqual([e.now().name, e.now().music?.volume], ['from the AI', 1]);
  assert.deepEqual([desk.film.name, desk.film.music?.volume], ['from the AI', 1]);
});

test('a refused change is taken off the desk and told', async () => {
  const e = engine();
  const told: string[] = [];
  const desk = new Desk(e, e.first, (code) => told.push(code));
  desk.apply('name', renamed('bad'));
  await desk.flush();
  assert.deepEqual(told, ['invalid_edit']);
  assert.equal(desk.film.name, 'start');
  assert.equal(desk.saved, true);
});
