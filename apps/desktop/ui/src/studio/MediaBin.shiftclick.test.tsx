import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { MediaBin } from './MediaBin';
import type { MediaDescriptor } from '../bindings';

const mockMedia: MediaDescriptor[] = [
  { id: 'm1', original_path: '/path/video1.mp4', frame_count: 100, frame_rate: { num: 30, den: 1 } },
  { id: 'm2', original_path: '/path/video2.mp4', frame_count: 200, frame_rate: { num: 30, den: 1 } },
  { id: 'm3', original_path: '/path/video3.mp4', frame_count: 150, frame_rate: { num: 30, den: 1 } },
  { id: 'm4', original_path: '/path/video4.mp4', frame_count: 300, frame_rate: { num: 30, den: 1 } },
  { id: 'm5', original_path: '/path/video5.mp4', frame_count: 250, frame_rate: { num: 30, den: 1 } },
];

describe('MediaBin Shift+Click range selection', () => {
  it('selects single item on normal click', () => {
    const onPick = vi.fn();
    const { getByTitle } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );
    
    fireEvent.click(getByTitle('/path/video2.mp4'));
    
    expect(onPick).toHaveBeenCalledWith('m2', { shiftKey: false, ctrlKey: false });
  });

  it('selects range on Shift+Click', () => {
    const onPick = vi.fn();
    const { getByTitle } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );
    
    // First click on m1
    fireEvent.click(getByTitle('/path/video1.mp4'));
    
    // Shift+Click on m3
    fireEvent.click(getByTitle('/path/video3.mp4'), { shiftKey: true });
    
    expect(onPick).toHaveBeenLastCalledWith('m3', { 
      shiftKey: true, 
      ctrlKey: false, 
      rangeIds: ['m1', 'm2', 'm3'] 
    });
  });

  it('toggles item on Ctrl+Click', () => {
    const onPick = vi.fn();
    const { getByTitle } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1'])} onPick={onPick} />
    );
    
    // Ctrl+Click on m2
    fireEvent.click(getByTitle('/path/video2.mp4'), { ctrlKey: true });
    
    expect(onPick).toHaveBeenCalledWith('m2', { shiftKey: false, ctrlKey: true });
  });
});
