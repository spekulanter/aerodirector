import { strict as assert } from 'node:assert';
import type { MediaDescriptor } from '../bindings.ts';
import { sortMedia } from './mediaBinSort.ts';

function item(id: string, path: string, ticks: string, num = 1, den = 30): MediaDescriptor {
  return {
    id,
    original_path: path,
    proxy_path: null,
    frame_rate: { num: 30, den: 1 },
    time_base: { num: 1, den: 30 },
    frame_count: 30,
    duration: { ticks, time_base: { num, den } },
    resolution: { width: 1920, height: 1080 },
    has_audio: false,
    dji_summary: null,
    srt_path: null,
  };
}

const clip10 = item('10', '/media/clip10.mp4', '30');
const clip2 = item('2', '/media/clip2.mp4', '30');
const equalDurationAt60fps = item('30', '/media/clip30.mp4', '60', 1, 60);
const shortClip = item('short', '/media/short.mp4', '15');
const input = [clip10, equalDurationAt60fps, clip2, shortClip];

assert.deepEqual(sortMedia(input, 'name', 'asc').map((m) => m.id), ['2', '10', '30', 'short']);
assert.deepEqual(sortMedia(input, 'name', 'desc').map((m) => m.id), ['short', '30', '10', '2']);
assert.deepEqual(sortMedia(input, 'duration', 'asc').map((m) => m.id), ['short', '2', '10', '30']);
assert.deepEqual(sortMedia(input, 'duration', 'desc').map((m) => m.id), ['30', '10', '2', 'short']);
assert.deepEqual(input.map((m) => m.id), ['10', '30', '2', 'short']);

console.log('mediaBinSort.test.ts passed');
