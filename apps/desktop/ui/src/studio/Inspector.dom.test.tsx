/// <reference types="vitest/globals" />
import { act, render } from '@testing-library/react';
import { Inspector } from './Inspector';
import type { TimelineClip } from '../bindings';

function mockClip(id: string): TimelineClip {
  return {
    clip_id: id,
    media_id: 'media_123',
    sequence_start: 0,
    duration: 705600000, // 1 second at 705600000 ticks/sec
    source_in: { num: '0', den: '1' },
    source_out: { num: '1', den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  } as TimelineClip;
}

describe('Inspector Copy Clip ID', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });
  });

  it('renders copy button when clip is selected', () => {
    const clip = mockClip('clip_abc123def456');
    const { getByRole } = render(
      <Inspector
        clip={clip}
        onExport={() => {}}
        onQuickAdjust={() => {}}
        onImport={() => {}}
        disabled={false}
      />,
    );

    const copyButton = getByRole('button', { name: /copy clip id/i });
    expect(copyButton).toBeTruthy();
    expect(copyButton.textContent).toContain('Copy ID');
  });

  it('copies full clip ID to clipboard when button is clicked', async () => {
    const clip = mockClip('clip_abc123def456');
    const { getByRole } = render(
      <Inspector
        clip={clip}
        onExport={() => {}}
        onQuickAdjust={() => {}}
        onImport={() => {}}
        disabled={false}
      />,
    );

    const copyButton = getByRole('button', { name: /copy clip id/i });
    
    await act(async () => {
      copyButton.click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(writeTextMock).toHaveBeenCalledWith('clip_abc123def456');
  });

  it('shows copied feedback after clicking', async () => {
    const clip = mockClip('clip_abc123def456');
    const { getByRole } = render(
      <Inspector
        clip={clip}
        onExport={() => {}}
        onQuickAdjust={() => {}}
        onImport={() => {}}
        disabled={false}
      />,
    );

    const copyButton = getByRole('button', { name: /copy clip id/i });
    
    await act(async () => {
      copyButton.click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(copyButton.textContent).toContain('✓ Copied');
  });

  it('does not render copy button when no clip is selected', () => {
    const { queryByRole } = render(
      <Inspector
        clip={null}
        onExport={() => {}}
        onQuickAdjust={() => {}}
        onImport={() => {}}
        disabled={false}
      />,
    );

    const copyButton = queryByRole('button', { name: /copy clip id/i });
    expect(copyButton).toBeNull();
  });
});
