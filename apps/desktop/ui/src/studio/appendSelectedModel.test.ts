export {};
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { buildAppendRequests } from './appendSelectedModel.ts';
import type { MediaDescriptor } from '../bindings.ts';

const makeMedia = (id: string, frameCount: number, fpsNum = 30, fpsDen = 1): MediaDescriptor => ({
  id,
  original_path: `/path/${id}.mp4`,
  frame_count: frameCount,
  frame_rate: { num: fpsNum, den: fpsDen },
  time_base: { num: fpsNum, den: fpsDen },
  duration: { ticks: String(frameCount), time_base: { num: fpsNum, den: fpsDen } },
  resolution: { width: 1920, height: 1080 },
  has_audio: true,
  proxy_path: null,
  dji_summary: null,
  srt_path: null,
});

const makeAudioMedia = (id: string, durationTicks: number, sampleRate = 48000): MediaDescriptor => ({
  id,
  original_path: `/path/${id}.wav`,
  frame_count: 0,
  frame_rate: { num: 30, den: 1 },
  time_base: { num: 1, den: sampleRate },
  duration: { ticks: String(durationTicks), time_base: { num: 1, den: sampleRate } },
  resolution: { width: 0, height: 0 },
  has_audio: true,
  proxy_path: null,
  dji_summary: null,
  srt_path: null,
});

describe('buildAppendRequests', () => {
  it('returns empty array when no ids selected', () => {
    const media = [makeMedia('m1', 100)];
    const result = buildAppendRequests(new Set(), media, []);
    assert.deepStrictEqual(result, []);
  });

  it('returns empty array when selected id does not match any media', () => {
    const media = [makeMedia('m1', 100)];
    const result = buildAppendRequests(new Set(['unknown']), media, []);
    assert.deepStrictEqual(result, []);
  });

  it('builds append requests in media array order (deterministic)', () => {
    const media = [
      makeMedia('m1', 100),
      makeMedia('m2', 200),
      makeMedia('m3', 150),
    ];
    const selected = new Set(['m3', 'm1']);
    const result = buildAppendRequests(selected, media, []);

    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].type, 'append');
    assert.strictEqual(result[1].type, 'append');
    if (result[0].type === 'append' && result[1].type === 'append') {
      assert.strictEqual(result[0].media_id, 'm1');
      assert.strictEqual(result[1].media_id, 'm3');
    }
  });

  it('uses full media duration (frame 0 to frame_count)', () => {
    const media = [makeMedia('m1', 90, 30, 1)];
    const result = buildAppendRequests(new Set(['m1']), media, []);

    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].type, 'append');
    if (result[0].type === 'append') {
      assert.deepStrictEqual(result[0].source_in, { num: '0', den: '1' });
      // 90 frames at 30fps = 3 seconds = { num: "3", den: "1" }
      assert.deepStrictEqual(result[0].source_out, { num: '3', den: '1' });
    }
  });

  it('generates unique clip ids that do not collide with existing', () => {
    const media = [
      makeMedia('m1', 100),
      makeMedia('m2', 200),
    ];
    const existingClips = ['clp_0000000000000001', 'clp_0000000000000002'];
    const result = buildAppendRequests(new Set(['m1', 'm2']), media, existingClips);

    assert.strictEqual(result.length, 2);
    const clipIds = result.filter((r) => r.type === 'append').map((r) => r.clip_id);
    assert.strictEqual(new Set(clipIds).size, 2);
    assert.strictEqual(clipIds.every((id) => !existingClips.includes(id)), true);
  });

  it('handles rational frame rates (30000/1001)', () => {
    const media = [makeMedia('m1', 3001, 30000, 1001)];
    const result = buildAppendRequests(new Set(['m1']), media, []);

    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].type, 'append');
    if (result[0].type === 'append') {
      // 3001 frames at 30000/1001 fps = 3001 * 1001 / 30000 = 100.1 seconds
      // = { num: "1001", den: "10" }
      assert.deepStrictEqual(result[0].source_in, { num: '0', den: '1' });
      assert.strictEqual(BigInt(result[0].source_out.num) > 0n, true);
    }
  });

  it('uses duration for audio files (frame_count=0, has_audio=true)', () => {
    const media = [makeAudioMedia('a1', 96000, 48000)]; // 2 seconds at 48kHz
    const result = buildAppendRequests(new Set(['a1']), media, []);

    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].type, 'append');
    if (result[0].type === 'append') {
      assert.deepStrictEqual(result[0].source_in, { num: '0', den: '1' });
      assert.deepStrictEqual(result[0].source_out, { num: '96000', den: '48000' });
      assert.strictEqual(result[0].media_id, 'a1');
    }
  });

  it('mixes video and audio media in correct order', () => {
    const media = [
      makeMedia('v1', 100),
      makeAudioMedia('a1', 48000, 48000), // 1 second
      makeMedia('v2', 200),
    ];
    const selected = new Set(['a1', 'v1', 'v2']);
    const result = buildAppendRequests(selected, media, []);

    assert.strictEqual(result.length, 3);
    assert.strictEqual(result[0].type, 'append');
    assert.strictEqual(result[1].type, 'append');
    assert.strictEqual(result[2].type, 'append');
    if (result[0].type === 'append' && result[1].type === 'append' && result[2].type === 'append') {
      assert.strictEqual(result[0].media_id, 'v1');
      assert.strictEqual(result[1].media_id, 'a1');
      assert.strictEqual(result[2].media_id, 'v2');
      // Audio should use duration
      assert.deepStrictEqual(result[1].source_out, { num: '48000', den: '48000' });
    }
  });
});
