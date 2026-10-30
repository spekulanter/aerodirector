/// <reference types="vitest/globals" />
import { act, render } from '@testing-library/react';
import { Inspector } from './Inspector';
import type { TimelineClip } from '../bindings';

vi.mock('../project/store', () => ({
  useProject: () => ({
    edit: vi.fn(),
    sequenceRate: '30/1',
    state: null,
    busy: false,
    mode: 'native',
  }),
}));

vi.mock('../project/jobStore', () => ({
  useJobs: () => ({ generationBusy: false }),
}));

function mockClip(id: string): TimelineClip {
  return {
    clip_id: id,
    media_id: 'media_123',
    sequence_start: 0,
    duration: 705600000,
    source_in: { num: '0', den: '1' },
    source_out: { num: '1', den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  } as TimelineClip;
}

function renderInspector(clip: TimelineClip | null) {
  return render(
    <Inspector
      clip={clip}
      onExport={() => {}}
      onQuickAdjust={() => {}}
      onImport={() => {}}
      disabled={false}
    />,
  );
}

function rerenderInspector(rerender: (ui: React.ReactElement) => void, clip: TimelineClip | null) {
  rerender(
    <Inspector
      clip={clip}
      onExport={() => {}}
      onQuickAdjust={() => {}}
      onImport={() => {}}
      disabled={false}
    />,
  );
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
    const { getByRole } = renderInspector(mockClip('clip_abc123def456'));

    const copyButton = getByRole('button', { name: /copy clip id/i });
    expect(copyButton).toBeTruthy();
    expect(copyButton.textContent).toContain('Copy ID');
  });

  it('copies full clip ID to clipboard when button is clicked', async () => {
    const { getByRole } = renderInspector(mockClip('clip_abc123def456'));

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(writeTextMock).toHaveBeenCalledWith('clip_abc123def456');
  });

  it('shows copied feedback after successful copy', async () => {
    const { getByRole } = renderInspector(mockClip('clip_abc123def456'));

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('✓ Copied');
  });

  it('shows failed feedback when clipboard write throws', async () => {
    writeTextMock.mockRejectedValueOnce(new Error('denied'));
    const { getByRole } = renderInspector(mockClip('clip_abc123def456'));

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('✗ Failed');
  });

  it('shows failed feedback when clipboard API is unavailable', async () => {
    Object.assign(navigator, { clipboard: undefined });
    const { getByRole } = renderInspector(mockClip('clip_abc123def456'));

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('✗ Failed');
  });

  it('resets copy status when selected clip changes', async () => {
    const clip1 = mockClip('clip_aaa');
    const clip2 = mockClip('clip_bbb');
    const { getByRole, rerender } = renderInspector(clip1);

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('✓ Copied');

    rerender(
      <Inspector
        clip={clip2}
        onExport={() => {}}
        onQuickAdjust={() => {}}
        onImport={() => {}}
        disabled={false}
      />,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('Copy ID');
  });

  it('does not render copy button when no clip is selected', () => {
    const { queryByRole } = renderInspector(null);
    expect(queryByRole('button', { name: /copy clip id/i })).toBeNull();
  });

  it('announces copy status via aria-live region', async () => {
    const { container } = renderInspector(mockClip('clip_abc123def456'));

    await act(async () => {
      container.querySelector('button')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });

    const status = container.querySelector('[aria-live="polite"]');
    expect(status).toBeTruthy();
    expect(status!.textContent).toContain('Clip ID copied to clipboard');
  });

  it('does not apply stale copy status when clip changes during pending write', async () => {
    let resolveWrite!: () => void;
    writeTextMock.mockReturnValueOnce(new Promise<void>((r) => { resolveWrite = r; }));

    const clip1 = mockClip('clip_aaa');
    const clip2 = mockClip('clip_bbb');
    const { getByRole, rerender } = renderInspector(clip1);

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    rerender(
      <Inspector
        clip={clip2}
        onExport={() => {}}
        onQuickAdjust={() => {}}
        onImport={() => {}}
        disabled={false}
      />,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('Copy ID');

    await act(async () => {
      resolveWrite();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('Copy ID');
  });

  it('does not apply stale status after A→B→A selection change during pending write', async () => {
    let resolveWrite!: () => void;
    writeTextMock.mockReturnValueOnce(new Promise<void>((r) => { resolveWrite = r; }));

    const clipA = mockClip('clip_aaa');
    const clipB = mockClip('clip_bbb');
    const { getByRole, rerender } = renderInspector(clipA);

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      rerenderInspector(rerender, clipB);
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      rerenderInspector(rerender, clipA);
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('Copy ID');

    await act(async () => {
      resolveWrite();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('Copy ID');
  });

  it('does not update state or schedule timer after unmount during pending write', async () => {
    let resolveWrite!: () => void;
    writeTextMock.mockReturnValueOnce(new Promise<void>((r) => { resolveWrite = r; }));

    const { getByRole, unmount } = renderInspector(mockClip('clip_aaa'));

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    unmount();

    await act(async () => {
      resolveWrite();
      await new Promise((r) => setTimeout(r, 0));
    });
  });

  it('discards earlier overlapping request when second click settles first', async () => {
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;
    writeTextMock
      .mockReturnValueOnce(new Promise<void>((r) => { resolveFirst = r; }))
      .mockReturnValueOnce(new Promise<void>((r) => { resolveSecond = r; }));

    const { getByRole } = renderInspector(mockClip('clip_aaa'));

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      getByRole('button', { name: /copy clip id/i }).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      resolveSecond();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('✓ Copied');

    await act(async () => {
      resolveFirst();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(getByRole('button', { name: /copy clip id/i }).textContent).toContain('✓ Copied');
  });
});
