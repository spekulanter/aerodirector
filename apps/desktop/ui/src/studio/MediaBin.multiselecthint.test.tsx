import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MediaBin } from './MediaBin';
import type { MediaDescriptor } from '../bindings';

const mockMedia: MediaDescriptor[] = [
  { id: 'm1', original_path: '/path/video1.mp4', frame_count: 100, frame_rate: { num: 30, den: 1 } },
  { id: 'm2', original_path: '/path/video2.mp4', frame_count: 200, frame_rate: { num: 30, den: 1 } },
  { id: 'm3', original_path: '/path/video3.mp4', frame_count: 150, frame_rate: { num: 30, den: 1 } },
];

describe('MediaBin multi-select hint', () => {
  it('does not show hint when no items are selected', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set()} onPick={onPick} />
    );

    const kbdElements = container.querySelectorAll('kbd');
    expect(kbdElements).toHaveLength(0);
  });

  it('shows hint with kbd elements when items are selected', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm2'])} onPick={onPick} />
    );

    const kbdElements = container.querySelectorAll('kbd');
    expect(kbdElements.length).toBeGreaterThanOrEqual(3);
    const kbdTexts = Array.from(kbdElements).map(el => el.textContent);
    expect(kbdTexts).toContain('Shift');
    expect(kbdTexts).toContain('Ctrl');
    expect(kbdTexts).toContain('Cmd');
  });

  it('hint does not disrupt the selected count display', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1', 'm2', 'm3'])} onPick={onPick} />
    );

    const header = container.querySelector('div > div:first-child');
    expect(header?.textContent).toContain('Media Bin (3 selected)');
  });

  it('hint is accessible to screen readers', () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={mockMedia} selectedIds={new Set(['m1'])} onPick={onPick} />
    );

    const hintDiv = container.querySelector('[aria-hidden="true"]');
    expect(hintDiv).toBeNull();
    const kbdElements = container.querySelectorAll('kbd');
    const kbdTexts = Array.from(kbdElements).map(el => el.textContent);
    expect(kbdTexts).toContain('Shift');
    expect(kbdTexts).toContain('Ctrl');
    expect(kbdTexts).toContain('Cmd');
  });
});
