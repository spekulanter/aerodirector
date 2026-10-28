import { describe, expect, it } from 'vitest';
import type { MediaDescriptor } from '../bindings';
import { compareMediaByDuration, compareMediaByName, sortMedia } from './mediaBinSort';

function media(id: string, filename: string, frameCount: number): MediaDescriptor {
  return {
    id,
    original_path: `/footage/${filename}`,
    proxy_path: null,
    frame_rate: { num: 24, den: 1 },
    time_base: { num: 1, den: 24 },
    frame_count: frameCount,
    duration: { ticks: '0', time_base: { num: 1, den: 24 } },
    resolution: { width: 1920, height: 1080 },
    has_audio: false,
    dji_summary: null,
    srt_path: null,
  } as unknown as MediaDescriptor;
}

describe('mediaBinSort helpers', () => {
  describe('compareMediaByName', () => {
    it('sorts alphabetically by filename', () => {
      const a = media('1', 'alpha.mov', 100);
      const b = media('2', 'beta.mov', 100);
      expect(compareMediaByName(a, b)).toBeLessThan(0);
      expect(compareMediaByName(b, a)).toBeGreaterThan(0);
    });

    it('is case-insensitive', () => {
      const a = media('1', 'Alpha.mov', 100);
      const b = media('2', 'beta.mov', 100);
      expect(compareMediaByName(a, b)).toBeLessThan(0);
    });

    it('returns 0 for identical names', () => {
      const a = media('1', 'same.mov', 100);
      const b = media('2', 'same.mov', 200);
      expect(compareMediaByName(a, b)).toBe(0);
    });
  });

  describe('compareMediaByDuration', () => {
    it('sorts by frame count ascending', () => {
      const short = media('1', 'a.mov', 48);
      const long = media('2', 'b.mov', 240);
      expect(compareMediaByDuration(short, long)).toBeLessThan(0);
      expect(compareMediaByDuration(long, short)).toBeGreaterThan(0);
    });

    it('falls back to name when durations are equal', () => {
      const a = media('1', 'alpha.mov', 100);
      const b = media('2', 'beta.mov', 100);
      expect(compareMediaByDuration(a, b)).toBeLessThan(0);
    });

    it('handles zero frame count', () => {
      const zero = media('1', 'a.mov', 0);
      const positive = media('2', 'b.mov', 48);
      expect(compareMediaByDuration(zero, positive)).toBeLessThan(0);
    });
  });

  describe('sortMedia', () => {
    const items = [
      media('3', 'charlie.mov', 240),
      media('1', 'alpha.mov', 48),
      media('2', 'beta.mov', 120),
    ];

    it('sorts by name ascending by default', () => {
      const sorted = sortMedia(items, 'name', 'asc');
      expect(sorted.map(m => m.id)).toEqual(['1', '2', '3']);
    });

    it('sorts by name descending', () => {
      const sorted = sortMedia(items, 'name', 'desc');
      expect(sorted.map(m => m.id)).toEqual(['3', '2', '1']);
    });

    it('sorts by duration ascending', () => {
      const sorted = sortMedia(items, 'duration', 'asc');
      expect(sorted.map(m => m.id)).toEqual(['1', '2', '3']);
    });

    it('sorts by duration descending', () => {
      const sorted = sortMedia(items, 'duration', 'desc');
      expect(sorted.map(m => m.id)).toEqual(['3', '2', '1']);
    });

    it('does not mutate the input array', () => {
      const original = [...items];
      sortMedia(items, 'name', 'desc');
      expect(items).toEqual(original);
    });

    it('handles empty array', () => {
      const sorted = sortMedia([], 'name', 'asc');
      expect(sorted).toEqual([]);
    });

    it('handles single item', () => {
      const sorted = sortMedia([items[0]], 'duration', 'desc');
      expect(sorted).toEqual([items[0]]);
    });
  });
});
