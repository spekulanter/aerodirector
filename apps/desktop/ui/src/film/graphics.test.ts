import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_ADJUST } from '../player/grade.ts';
import { placingAt, spansOf } from '../player/graphics.ts';
import type { Clip, Film, Graphic, Video } from './model.ts';
import { GRAPHICS } from './model.ts';
import { addSpot, changeGraphic, copiedGraphic, dropSpot, FIRST_LOOK, holdPlace, isHeld, moveGraphic, moveSpot, needsHold, newGraphic, putGraphic, shownFrame, stretchGraphic, withoutWaiting } from './graphics.ts';

const rate = { num: 30, den: 1 };
const video = (id: number): Video => ({ id, name: `${id}`, role: 'footage', rate: { num: 60, den: 1 }, frames: 2000, width: 3840, height: 2160, url: null, filmed: null });
const clip = (id: number, of: number, values: Partial<Clip> = {}): Clip => ({
  id: `c${id}`, video: of, shot: null, from: 200, frames: 150, percent: 100, ramp: 'none', motion: 'none', effect: 'none', effectPart: null,
  transition: 'none', transitionFrames: 0, look: 'none', adjust: NO_ADJUST, protected: false, ...values,
});
const film = (graphics: Graphic[] = []): Film => ({
  name: 'Skúška', rate, clips: [clip(1, 1), clip(2, 2, { motion: 'push_in' }), clip(3, 1, { from: 900 })], titles: [], sounds: [], graphics, music: null,
  style: { look: 'none', strength: 100, adjust: NO_ADJUST, grain: 0, vignette: 0, bars: 'none', fadeIn: 0, fadeOut: 0 },
});
const spanOf = (f: Film, id = 'g1') => spansOf(f, video).find((s) => s.graphic.id === id)!;
const seen = (f: Film, frame: number) => placingAt(spanOf(f), f, video, [], frame).places.map(([x, y]) => [Math.round((x / 1920) * 100), Math.round((y / 1080) * 100)]);

test('every graphic can be put into the film and is there where the person looks', () => {
  for (const kind of GRAPHICS) {
    const made = newGraphic(film(), video, kind, 200)!;
    const f = film([made]);
    const span = spanOf(f);
    assert.ok(span.first <= 200 && span.first + span.count > 200, kind);
    assert.ok(span.count >= Math.min(120, FIRST_LOOK[kind].seconds * 30 - 60), `${kind} ${span.count}`);
    assert.ok(shownFrame(f, span) <= 200, kind);
  }
  assert.equal(newGraphic({ ...film(), clips: [] }, video, 'pin', 0), null);
});

test('a mark belongs to its shot and is followed there', () => {
  const pin = newGraphic(film(), video, 'pin', 160)!;
  assert.ok(isHeld(pin) && needsHold(pin, video(2)));
  const f = film([pin]);
  assert.equal(spanOf(f).first, 150);
  assert.deepEqual(seen(f, 160), [[50, 52]]);
  const there = moveSpot(f, video, pin, 220, null, [0.2, 0.7]);
  assert.deepEqual(seen(film([there]), 220), [[20, 70]]);
  assert.deepEqual(there.place.kind === 'shot' && there.place.keys.map((k) => k.frame), [340]);
  const all = { ...there, place: { ...there.place, keys: [{ frame: 100, spots: there.spots, zoom: 1000 }, { frame: 700, spots: there.spots, zoom: 1000 }] } } as Graphic;
  assert.ok(!needsHold(all, video(2)));
});

test('a graphic is moved in its shot, to another one and made longer', () => {
  const pin = newGraphic(film(), video, 'pin', 100)!;
  const f = film([pin]);
  const later = moveGraphic(f, video, spanOf(f), 20);
  assert.equal(spanOf(film([later])).first, 20);
  assert.deepEqual(later.place.kind === 'shot' && later.place.keys, pin.place.kind === 'shot' && pin.place.keys);
  const elsewhere = moveGraphic(f, video, spanOf(f), 170);
  assert.equal(elsewhere.place.kind === 'shot' && elsewhere.place.video, 2);
  assert.deepEqual(seen(film([elsewhere]), 170), seen(f, spanOf(f).first));
  const long = stretchGraphic(f, video, spanOf(f), 'end', 148);
  assert.equal(spanOf(film([long])).first + spanOf(film([long])).count, 148);
  const short = stretchGraphic(f, video, spanOf(f), 'start', 500);
  assert.ok(spanOf(film([short])).count >= 14);
  const bar = newGraphic(film(), video, 'bar', 100)!;
  const g = film([bar]);
  assert.equal(spanOf(film([moveGraphic(g, video, spanOf(g), 210)])).first, 210);
  assert.equal(spanOf(film([stretchGraphic(g, video, spanOf(g), 'end', 300)])).count, 300 - spanOf(g).first);
});

test('a mark can stand on the screen and go with the picture again', () => {
  const pin = newGraphic(film(), video, 'pin', 200)!;
  const f = film([pin]);
  const free = holdPlace(f, video, spanOf(f), 200, false);
  assert.ok(!isHeld(free) && !needsHold(free, video(2)));
  assert.deepEqual(seen(film([free]), 200), [[50, 52]]);
  const g = film([free]);
  const held = holdPlace(g, video, spanOf(g), 200, true);
  assert.ok(isHeld(held));
  assert.deepEqual(seen(film([held]), 200), [[50, 52]]);
});

test('paths get and lose places, never more than can be drawn', () => {
  let route = newGraphic(film(), video, 'route', 50)!;
  for (let i = 0; i < 20; i += 1) route = addSpot(film([route]), video, route, 50);
  assert.equal(route.spots.length, 12);
  for (let i = 0; i < 20; i += 1) route = dropSpot(film([route]), video, route, 50);
  assert.equal(route.spots.length, 2);
});

test('a copy lies on the same part of the screen', () => {
  const pin = newGraphic(film(), video, 'pin', 100)!;
  const f = film([pin]);
  const copy = copiedGraphic(f, video, pin, f, 200);
  assert.equal(copy.id, 'g2');
  const both = putGraphic(f, copy);
  const span = spanOf(both, 'g2');
  assert.equal(span.first, 200);
  assert.deepEqual(placingAt(span, both, video, [], 200).places.map(([x]) => Math.round(x / 19.2)), [50]);
});

test('an edit reaches graphics that still wait for their place', () => {
  const pin = newGraphic(film(), video, 'pin', 100)!;
  const was = film();
  const seen = putGraphic(was, pin);
  // Only the waiting one was changed: nothing for the film to remember.
  const named = withoutWaiting(was, seen, changeGraphic(seen, 'g1', { text: 'Kostol' }), [pin]);
  assert.equal(named.film, null);
  assert.equal(named.changed.get('g1')?.text, 'Kostol');
  assert.equal(named.changed.get('g1')?.place, pin.place);
  // Taken away before it arrived.
  const gone = withoutWaiting(was, seen, { ...seen, graphics: [] }, [pin]);
  assert.equal(gone.film, null);
  assert.equal(gone.changed.get('g1'), null);
  // Anything else goes into the film without it.
  const other = withoutWaiting(was, seen, { ...seen, name: 'Iný' }, [pin]);
  assert.equal(other.film?.name, 'Iný');
  assert.deepEqual(other.film?.graphics, []);
  assert.equal(other.changed.size, 0);
});
