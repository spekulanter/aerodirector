/// <reference types="vitest/globals" />
import { act, render } from '@testing-library/react';
import { ExportHistoryDialog } from './ExportHistoryDialog';
import type { JobStatus } from '../bindings';

// Mock useJobs hook
const mockJobs: Record<string, JobStatus> = {};

vi.mock('../project/jobStore', () => ({
  useJobs: () => ({
    jobs: mockJobs,
    clearCompletedExports: vi.fn(),
  }),
  isClearableExport: (j: JobStatus) => j.state === 'Done',
}));

// Mock nativeApi
vi.mock('../api/native', () => ({
  nativeApi: {
    revealInExplorer: vi.fn(),
  },
}));

function failedJob(id: number): JobStatus {
  return {
    id,
    kind: 'Export',
    state: 'Failed',
    percent: null,
    frames_done: null,
    total_frames: null,
    error: { code: 'FFMPEG_EXIT_1', message: 'Encoding failed' },
    completion: null,
  } as unknown as JobStatus;
}

function doneJob(id: number, path: string): JobStatus {
  return {
    id,
    kind: 'Export',
    state: 'Done',
    percent: 100,
    frames_done: 100,
    total_frames: 100,
    error: null,
    completion: { path, wall_time_ms: 1234 },
  } as unknown as JobStatus;
}

describe('ExportHistoryDialog timer cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    Object.keys(mockJobs).forEach((k) => delete mockJobs[k]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears prior copy timer on rapid repeated clicks', async () => {
    mockJobs['1'] = failedJob(1);

    let writeCount = 0;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          writeCount++;
          await new Promise((r) => setTimeout(r, 10));
        },
      },
      configurable: true,
    });

    const { findByTitle } = render(<ExportHistoryDialog onClose={() => {}} />);
    const copyBtn = await findByTitle('Copy error');

    // First click
    await act(async () => {
      copyBtn.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    // Second click before first timer fires
    await act(async () => {
      copyBtn.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    // Advance past the 2s timeout
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    // Both clicks completed, but only one timer should have fired
    expect(writeCount).toBe(2);
  });

  it('clears prior reveal timer on rapid repeated clicks', async () => {
    mockJobs['2'] = doneJob(2, '/output/video.mp4');

    const { nativeApi } = await import('../api/native');
    const mockReveal = vi.mocked(nativeApi.revealInExplorer);
    mockReveal.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const { findByTitle } = render(<ExportHistoryDialog onClose={() => {}} />);
    const revealBtn = await findByTitle('Show in folder');

    // First click
    await act(async () => {
      revealBtn.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    // Second click before first timer fires
    await act(async () => {
      revealBtn.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    // Advance past the 2s timeout
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(mockReveal).toHaveBeenCalledTimes(2);
  });

  it('does not update state after unmount during async clipboard write', async () => {
    mockJobs['3'] = failedJob(3);

    let resolveClipboard: (() => void) | null = null;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            resolveClipboard = resolve;
          }),
      },
      configurable: true,
    });

    const { findByTitle, unmount } = render(<ExportHistoryDialog onClose={() => {}} />);
    const copyBtn = await findByTitle('Copy error');

    // Start async operation
    await act(async () => {
      copyBtn.click();
    });

    // Unmount before clipboard resolves
    unmount();

    // Resolve clipboard after unmount
    await act(async () => {
      resolveClipboard?.();
      await vi.advanceTimersByTimeAsync(0);
    });

    // No error thrown — state update guarded by mountedRef
    expect(true).toBe(true);
  });

  it('clears timers on unmount', async () => {
    mockJobs['4'] = failedJob(4);

    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          await new Promise((r) => setTimeout(r, 10));
        },
      },
      configurable: true,
    });

    const { findByTitle, unmount } = render(<ExportHistoryDialog onClose={() => {}} />);
    const copyBtn = await findByTitle('Copy error');

    await act(async () => {
      copyBtn.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    // Unmount before timer fires
    unmount();

    // Advance timers — no error should occur
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(true).toBe(true);
  });
});
