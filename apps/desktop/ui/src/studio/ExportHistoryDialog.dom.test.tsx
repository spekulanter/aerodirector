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

describe('ExportHistoryDialog async race safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    Object.keys(mockJobs).forEach((k) => delete mockJobs[k]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stale copy attempt cannot overwrite status or schedule a second timer', async () => {
    mockJobs['1'] = failedJob(1);

    // Controlled promises: each click gets its own resolver
    const resolvers: (() => void)[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            resolvers.push(resolve);
          }),
      },
      configurable: true,
    });

    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    const { findByTitle, queryByText } = render(
      <ExportHistoryDialog onClose={() => {}} />,
    );
    const copyBtn = await findByTitle('Copy error');

    // Click 1 — starts attempt 1 (slow)
    await act(async () => {
      copyBtn.click();
    });
    expect(resolvers).toHaveLength(1);

    // Click 2 — starts attempt 2 (will resolve first)
    await act(async () => {
      copyBtn.click();
    });
    expect(resolvers).toHaveLength(2);

    // Record setTimeout call count before any resolution
    const setTimeoutBeforeResolve = setTimeoutSpy.mock.calls.length;

    // Resolve attempt 2 FIRST (the latest operation)
    await act(async () => {
      resolvers[1]!();
      await Promise.resolve();
    });

    // Status should show '✓ Copied'
    expect(queryByText('✓ Copied')).not.toBeNull();

    // Exactly one setTimeout(…, 2000) should have been scheduled by attempt 2
    const scheduledByAttempt2 = setTimeoutSpy.mock.calls.length - setTimeoutBeforeResolve;
    expect(scheduledByAttempt2).toBe(1);

    // Now resolve attempt 1 (stale — should be a no-op)
    await act(async () => {
      resolvers[0]!();
      await Promise.resolve();
    });

    // No additional timer should have been scheduled by the stale attempt
    expect(setTimeoutSpy.mock.calls.length).toBe(setTimeoutBeforeResolve + 1);

    // Status should still be '✓ Copied' (not reset, not changed)
    expect(queryByText('✓ Copied')).not.toBeNull();

    // Advance 2s from attempt 2's completion — status should reset to idle
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(queryByText('✓ Copied')).toBeNull();

    setTimeoutSpy.mockRestore();
  });

  it('stale reveal attempt cannot overwrite status or schedule a second timer', async () => {
    mockJobs['2'] = doneJob(2, '/output/video.mp4');

    const { nativeApi } = await import('../api/native');
    const mockReveal = vi.mocked(nativeApi.revealInExplorer);

    const resolvers: (() => void)[] = [];
    mockReveal.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    const { findByTitle, queryByText } = render(
      <ExportHistoryDialog onClose={() => {}} />,
    );
    const revealBtn = await findByTitle('Show in folder');

    // Click 1 — slow
    await act(async () => {
      revealBtn.click();
    });
    expect(resolvers).toHaveLength(1);

    // Click 2 — will resolve first
    await act(async () => {
      revealBtn.click();
    });
    expect(resolvers).toHaveLength(2);

    const setTimeoutBeforeResolve = setTimeoutSpy.mock.calls.length;

    // Resolve attempt 2 first
    await act(async () => {
      resolvers[1]!();
      await Promise.resolve();
    });
    expect(queryByText('✓ Opened')).not.toBeNull();

    const scheduledByAttempt2 = setTimeoutSpy.mock.calls.length - setTimeoutBeforeResolve;
    expect(scheduledByAttempt2).toBe(1);

    // Resolve stale attempt 1
    await act(async () => {
      resolvers[0]!();
      await Promise.resolve();
    });

    // No additional timer
    expect(setTimeoutSpy.mock.calls.length).toBe(setTimeoutBeforeResolve + 1);
    expect(queryByText('✓ Opened')).not.toBeNull();

    // Full 2s from attempt 2 — resets to idle
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(queryByText('✓ Opened')).toBeNull();

    setTimeoutSpy.mockRestore();
  });

  it('does not schedule timer or update state after unmount during async clipboard write', async () => {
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

    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    const { findByTitle, unmount } = render(
      <ExportHistoryDialog onClose={() => {}} />,
    );
    const copyBtn = await findByTitle('Copy error');

    // Start async operation
    await act(async () => {
      copyBtn.click();
    });

    const setTimeoutBeforeUnmount = setTimeoutSpy.mock.calls.length;

    // Unmount before clipboard resolves
    unmount();

    // Resolve clipboard after unmount
    await act(async () => {
      resolveClipboard?.();
      await Promise.resolve();
    });

    // No timer should have been scheduled (mountedRef guard prevented it)
    expect(setTimeoutSpy.mock.calls.length).toBe(setTimeoutBeforeUnmount);

    // Advancing timers produces no errors and no additional calls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(setTimeoutSpy.mock.calls.length).toBe(setTimeoutBeforeUnmount);

    setTimeoutSpy.mockRestore();
  });

  it('clears pending timers on unmount so they do not fire', async () => {
    mockJobs['4'] = failedJob(4);

    const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout');

    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          await new Promise((r) => setTimeout(r, 10));
        },
      },
      configurable: true,
    });

    const { findByTitle, unmount } = render(
      <ExportHistoryDialog onClose={() => {}} />,
    );
    const copyBtn = await findByTitle('Copy error');

    // Complete the copy so a 2s timer is scheduled
    await act(async () => {
      copyBtn.click();
      await vi.advanceTimersByTimeAsync(10);
    });

    // Unmount while timer is pending — cleanup effect must call clearTimeout
    unmount();

    // clearTimeout was called at least once (for the pending copy timer)
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    // Advancing real time past 2s produces no errors
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    clearTimeoutSpy.mockRestore();
  });
});
