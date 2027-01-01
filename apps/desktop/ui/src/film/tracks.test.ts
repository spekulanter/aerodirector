import test from 'node:test';
import assert from 'node:assert/strict';
import { leastHeard, makerOf, nameIn, playingIn, shelvesOf, trackName } from './tracks.ts';
import { PLAIN } from './sounds.ts';

test('a track is called by its name only', () => {
  assert.equal(trackName('Jar na dedine Chillout (GPT).wav'), 'Jar na dedine Chillout');
  assert.equal(trackName('Jar na dedine Chillout (GPT)-3.wav'), 'Jar na dedine Chillout 3');
  assert.equal(trackName('Jar (appka).wav'), 'Jar');
  assert.equal(trackName('aero-calm-80bpm-62s-5.wav'), 'Od appky, pokojná, 80 bpm');
  assert.equal(trackName('Leto 2.mp3'), 'Leto 2');
});

test('among the music of a film its name is left out', () => {
  const film = '12-07.2024 Hrad+Jazero';
  assert.equal(nameIn(film, '12-07 2024 Hrad Jazero Radostná (appka)-2.wav'), 'Radostná 2');
  // Nothing else would be left, or it is another word.
  assert.equal(nameIn(film, '12-07 2024 Hrad Jazero (GPT)-2.wav'), '12-07 2024 Hrad Jazero 2');
  assert.equal(nameIn('Jar', 'Jarmok Letná (GPT).wav'), 'Jarmok Letná');
  assert.equal(nameIn('', 'Leto.mp3'), 'Leto');
});

test('who made it', () => {
  assert.equal(makerOf('Jar (GPT)-2.wav'), 'GPT');
  assert.equal(makerOf('Jar (appka).wav'), 'Appka');
  assert.equal(makerOf('aero-calm-80bpm-62s-5.wav'), 'Appka');
  assert.equal(makerOf('Leto.mp3'), null);
});

test('a new film sees its own music and the songs of the person, the newest first', () => {
  const item = (file: string, origin: 'own' | 'this_film' | 'other_film', came: number) => ({ file, origin, came });
  const all = [item('a', 'this_film', 1), item('b', 'other_film', 9), item('c', 'own', 5), item('d', 'this_film', 7), item('e', 'other_film', 3)];
  const files = (playing: string[]) => {
    const { made, own, others } = shelvesOf(all, playing);
    return [made, own, others].map((list) => list.map((t) => t.file).join(''));
  };
  assert.deepEqual(files([]), ['da', 'c', 'be']);
  // What plays here is among its own music wherever it came from.
  assert.deepEqual(files(['e', 'c']), ['dea', 'c', 'b']);
});

test('all tracks of the film count as playing', () => {
  assert.deepEqual(playingIn(null), []);
  const parts = [{ at: 1000, file: 'b', start: 0, blend: 0 }, { at: 2000, file: null, start: 0, blend: 0 }];
  assert.deepEqual(playingIn({ file: 'a', start: 0, volume: 0, shape: { ...PLAIN, parts } }), ['a', 'b']);
});

test('new music is of a kind the film has heard least', () => {
  const kinds = [{ text: 'Orchester' }, { text: 'House' }, { text: 'Chillout' }];
  const files: string[] = [];
  const got = Array.from({ length: 6 }, () => {
    const next = leastHeard(kinds, files, 'film-1');
    assert.ok(next);
    files.push(`Jar ${next.text} (appka).wav`);
    return next.text;
  });
  assert.equal(new Set(got.slice(0, 3)).size, 3);
  assert.deepEqual(got.slice(3), got.slice(0, 3));
  assert.equal(new Set(['a', 'b', 'c', 'd'].map((film) => leastHeard(kinds, [], film)?.text)).size > 1, true);
  assert.equal(leastHeard([], files, 'film-1'), undefined);
});
