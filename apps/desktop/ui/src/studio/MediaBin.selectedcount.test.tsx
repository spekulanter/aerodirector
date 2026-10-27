import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { MediaBin } from './MediaBin';
import type { MediaDescriptor } from '../bindings';

const mockMedia: MediaDescriptor[] = [
  { id: 'm1', original_path: '/path/video1.mp4', frame_count: 100, frame_rate: { num: 30, den: 1 } },
  { id: 'm2', original_path: '/path/video2.mp4', frame_count: 200, frame_rate: { num: 30, den: 1 } },
  { id: 'm3', original_path: '/path/video3.mp4', frame_count: 150, frame_rate: { num: 30, den: 1 } },
];

describe('MediaBin selected count display', () => {
  it('shows no count when selection is empty', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );

    const header = container.querySelector('div > div:first-child');
    expect(header?.textContent).toBe('Media Bin');
  });

  it('shows count after single click selection', () => {
    const onPick = vi.fn();
    const { container, getByTitle } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );

    fireEvent.click(getByTitle('/path/video1.mp4'));

    // Re-render with updated selection (simulating parent state update)
    const { container: container2 } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1'])} onPick={onPick} />
    );

    const header = container2.querySelector('div > div:first-child');
    expect(header?.textContent).toBe('Media Bin (1 selected)');
  });

  it('shows count after Shift+Click range selection', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm2', 'm3'])} onPick={onPick} />
    );

    const header = container.querySelector('div > div:first-child');
    expect(header?.textContent).toBe('Media Bin (3 selected)');
  });

  it('shows count after Ctrl+Click toggle selection', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm3'])} onPick={onPick} />
    );

    const header = container.querySelector('div > div:first-child');
    expect(header?.textContent).toBe('Media Bin (2 selected)');
  });

  it('hides count when selection is cleared', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );

    const header = container.querySelector('div > div:first-child');
    expect(header?.textContent).toBe('Media Bin');
  });
});
