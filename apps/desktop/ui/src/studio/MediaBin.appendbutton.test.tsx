export {};
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { MediaBin } from './MediaBin';
import type { MediaDescriptor } from '../bindings';

const mockMedia: MediaDescriptor[] = [
  { id: 'm1', original_path: '/path/video1.mp4', frame_count: 100, frame_rate: { num: 30, den: 1 }, time_base: { num: 30, den: 1 }, duration: { ticks: '100', time_base: { num: 30, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
  { id: 'm2', original_path: '/path/video2.mp4', frame_count: 200, frame_rate: { num: 30, den: 1 }, time_base: { num: 30, den: 1 }, duration: { ticks: '200', time_base: { num: 30, den: 1 } }, resolution: { width: 1920, height: 1080 }, has_audio: true, proxy_path: null, dji_summary: null, srt_path: null },
];

describe('MediaBin Append to Timeline button', () => {
  it('is hidden when no items are selected', () => {
    const onPick = vi.fn();
    const { queryByText } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );
    expect(queryByText('Append to Timeline')).toBeNull();
  });

  it('is visible when items are selected and onAppendSelected is provided', () => {
    const onPick = vi.fn();
    const onAppend = vi.fn();
    const { getByText } = render(
      <MediaBin
        media={mockMedia}
        selectedIds={new Set(['m1'])}
        onPick={onPick}
        onAppendSelected={onAppend}
      />
    );
    expect(getByText('Append to Timeline')).toBeTruthy();
  });

  it('calls onAppendSelected when clicked', () => {
    const onPick = vi.fn();
    const onAppend = vi.fn();
    const { getByText } = render(
      <MediaBin
        media={mockMedia}
        selectedIds={new Set(['m1', 'm2'])}
        onPick={onPick}
        onAppendSelected={onAppend}
      />
    );

    fireEvent.click(getByText('Append to Timeline'));
    expect(onAppend).toHaveBeenCalledTimes(1);
  });

  it('is disabled when busy is true', () => {
    const onPick = vi.fn();
    const onAppend = vi.fn();
    const { getByText } = render(
      <MediaBin
        media={mockMedia}
        selectedIds={new Set(['m1'])}
        onPick={onPick}
        onAppendSelected={onAppend}
        busy={true}
      />
    );

    const btn = getByText('Append to Timeline').closest('button');
    expect(btn?.disabled).toBe(true);
  });
});
