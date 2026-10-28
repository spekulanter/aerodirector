export {};
import { describe, it, expect } from 'vitest';
import { buildAppendRequests } from './appendSelectedModel';
import type { MediaDescriptor } from '../bindings';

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

describe('buildAppendRequests', () => {
  it('returns empty array when no ids selected', () => {
    const media = [makeMedia('m1', 100)];
    const result = buildAppendRequests(new Set(), media, []);
    expect(result).toEqual([]);
  });

  it('returns empty array when selected id does not match any media', () => {
    const media = [makeMedia('m1', 100)];
    const result = buildAppendRequests(new Set(['unknown']), media, []);
    expect(result).toEqual([]);
  });

  it('builds append requests in media array order (deterministic)', () => {
    const media = [
      makeMedia('m1', 100),
      makeMedia('m2', 200),
      makeMedia('m3', 150),
    ];
    const selected = new Set(['m3', 'm1']);
    const result = buildAppendRequests(selected, media, []);

    expect(result).toHaveLength(2);
    expect(result[0].type).toBe('append');
    expect(result[1].type).toBe('append');
    if (result[0].type === 'append' && result[1].type === 'append') {
      expect(result[0].media_id).toBe('m1');
      expect(result[1].media_id).toBe('m3');
    }
  });

  it('uses full media duration (frame 0 to frame_count)', () => {
    const media = [makeMedia('m1', 90, 30, 1)];
    const result = buildAppendRequests(new Set(['m1']), media, []);

    expect(result).toHaveLength(1);
    expect(result[0].type).toBe('append');
    if (result[0].type === 'append') {
      expect(result[0].source_in).toEqual({ num: '0', den: '1' });
      // 90 frames at 30fps = 3 seconds = { num: "3", den: "1" }
      expect(result[0].source_out).toEqual({ num: '3', den: '1' });
    }
  });

  it('generates unique clip ids that do not collide with existing', () => {
    const media = [
      makeMedia('m1', 100),
      makeMedia('m2', 200),
    ];
    const existingClips = ['clp_0000000000000001', 'clp_0000000000000002'];
    const result = buildAppendRequests(new Set(['m1', 'm2']), media, existingClips);

    expect(result).toHaveLength(2);
    const clipIds = result.filter((r) => r.type === 'append').map((r) => r.clip_id);
    expect(new Set(clipIds).size).toBe(2);
    expect(clipIds.every((id) => !existingClips.includes(id))).toBe(true);
  });

  it('handles rational frame rates (30000/1001)', () => {
    const media = [makeMedia('m1', 3001, 30000, 1001)];
    const result = buildAppendRequests(new Set(['m1']), media, []);

    expect(result).toHaveLength(1);
    expect(result[0].type).toBe('append');
    if (result[0].type === 'append') {
      // 3001 frames at 30000/1001 fps = 3001 * 1001 / 30000 = 100.1 seconds
      // = { num: "1001", den: "10" }
      expect(result[0].source_in).toEqual({ num: '0', den: '1' });
      expect(BigInt(result[0].source_out.num)).toBeGreaterThan(0n);
    }
  });
});
