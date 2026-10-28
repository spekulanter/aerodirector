export {};
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MediaBin } from './MediaBin.tsx';
import type { MediaDescriptor } from '../bindings.ts';

const mockMedia: MediaDescriptor[] = [
  { id: 'm1', original_path: '/path/video1.mp4', frame_count: 90, frame_rate: { num: 30, den: 1 }, time_base: { num: 30, den: 1 }, duration: { ticks: '90', time_base: { num: 30, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
  { id: 'm2', original_path: '/path/video2.mp4', frame_count: 180, frame_rate: { num: 30, den: 1 }, time_base: { num: 30, den: 1 }, duration: { ticks: '180', time_base: { num: 30, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
  { id: 'm3', original_path: '/path/video3.mp4', frame_count: 60, frame_rate: { num: 30, den: 1 }, time_base: { num: 30, den: 1 }, duration: { ticks: '60', time_base: { num: 30, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
];

describe('MediaBin selected duration display', () => {
  it('does not show duration when no items are selected', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );
    const header = container.querySelector('[data-testid="selection-summary"]');
    expect(header).toBeNull();
  });

  it('shows count and duration for single selected item', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1'])} onPick={onPick} />
    );
    const summary = container.querySelector('[data-testid="selection-summary"]');
    // m1 = 90 frames at 30fps = 3 seconds → "0:03"
    expect(summary?.textContent).toContain('1 selected');
    expect(summary?.textContent).toContain('0:03');
  });

  it('shows total duration for multiple selected items', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm2'])} onPick={onPick} />
    );
    const summary = container.querySelector('[data-testid="selection-summary"]');
    // m1=90 frames (3s) + m2=180 frames (6s) = 9s → "0:09"
    expect(summary?.textContent).toContain('2 selected');
    expect(summary?.textContent).toContain('0:09');
  });

  it('updates duration when selection changes', () => {
    const onPick = vi.fn();
    const { container, rerender } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1'])} onPick={onPick} />
    );

    let summary = container.querySelector('[data-testid="selection-summary"]');
    // m1 = 90 frames at 30fps = 3s → "0:03"
    expect(summary?.textContent).toContain('0:03');

    rerender(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm3'])} onPick={onPick} />
    );

    summary = container.querySelector('[data-testid="selection-summary"]');
    // m1=90 frames (3s) + m3=60 frames (2s) = 5s → "0:05"
    expect(summary?.textContent).toContain('0:05');
  });

  it('handles mixed frame rates correctly', () => {
    const mixedMedia: MediaDescriptor[] = [
      { id: 'm1', original_path: '/path/video1.mp4', frame_count: 30, frame_rate: { num: 30, den: 1 }, time_base: { num: 30, den: 1 }, duration: { ticks: '30', time_base: { num: 30, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
      { id: 'm2', original_path: '/path/video2.mp4', frame_count: 24, frame_rate: { num: 24, den: 1 }, time_base: { num: 24, den: 1 }, duration: { ticks: '24', time_base: { num: 24, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
    ];
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mixedMedia} selectedIds={new Set(['m1', 'm2'])} onPick={onPick} />
    );
    const summary = container.querySelector('[data-testid="selection-summary"]');
    // m1=30 frames at 30fps (1s) + m2=24 frames at 24fps (1s) = 2s → "0:02"
    expect(summary?.textContent).toContain('0:02');
  });

  it('hides summary when selection is cleared after non-empty selection', () => {
    const onPick = vi.fn();
    const { container, rerender } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm2'])} onPick={onPick} />
    );

    let summary = container.querySelector('[data-testid="selection-summary"]');
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toContain('2 selected');

    // Clear selection
    rerender(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );

    summary = container.querySelector('[data-testid="selection-summary"]');
    expect(summary).toBeNull();
  });

  it('has an accessible label on the selection summary', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1'])} onPick={onPick} />
    );
    const summary = container.querySelector('[data-testid="selection-summary"]');
    expect(summary?.getAttribute('role')).toBe('status');
    expect(summary?.getAttribute('aria-label')).toContain('selected');
    expect(summary?.getAttribute('aria-label')).toContain('duration');
  });
});
