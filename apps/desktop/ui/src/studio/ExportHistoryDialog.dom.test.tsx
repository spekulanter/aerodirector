/// <reference types="vitest/globals" />
import { render, fireEvent } from '@testing-library/react';
import { ExportHistoryDialog } from './ExportHistoryDialog';

// Mock the useJobs hook
const mockJobs: Record<number, any> = {};
vi.mock('../project/jobStore', () => ({
  useJobs: () => ({
    jobs: mockJobs,
    clearCompletedExports: vi.fn(),
  }),
  isClearableExport: (job: any) => job.kind === 'Export' && (job.state === 'Done' || job.state === 'Failed'),
}));

describe('ExportHistoryDialog retry action', () => {
  beforeEach(() => {
    // Reset mock jobs before each test
    Object.keys(mockJobs).forEach((key) => delete mockJobs[Number(key)]);
  });

  it('shows retry button for failed exports', () => {
    mockJobs[1] = {
      id: 1,
      kind: 'Export',
      state: 'Failed',
      percent: null,
      frames_done: null,
      total_frames: null,
      completion: null,
      error: { code: 'test', message: 'Test error' },
    };

    const onClose = vi.fn();
    const onRetry = vi.fn();

    const { getByLabelText } = render(
      <ExportHistoryDialog onClose={onClose} onRetry={onRetry} />
    );

    const retryButton = getByLabelText('Retry export #1');
    expect(retryButton).toBeTruthy();
  });

  it('shows retry button for cancelled exports', () => {
    mockJobs[2] = {
      id: 2,
      kind: 'Export',
      state: 'Cancelled',
      percent: null,
      frames_done: null,
      total_frames: null,
      completion: null,
      error: null,
    };

    const onClose = vi.fn();
    const onRetry = vi.fn();

    const { getByLabelText } = render(
      <ExportHistoryDialog onClose={onClose} onRetry={onRetry} />
    );

    const retryButton = getByLabelText('Retry export #2');
    expect(retryButton).toBeTruthy();
  });

  it('does not show retry button for completed exports', () => {
    mockJobs[3] = {
      id: 3,
      kind: 'Export',
      state: 'Done',
      percent: null,
      frames_done: null,
      total_frames: null,
      completion: { path: '/test.mp4', revision: 'abc', wall_time_ms: 1000, imported: [], thumbnails: [] },
      error: null,
    };

    const onClose = vi.fn();
    const onRetry = vi.fn();

    const { queryByLabelText } = render(
      <ExportHistoryDialog onClose={onClose} onRetry={onRetry} />
    );

    const retryButton = queryByLabelText('Retry export #3');
    expect(retryButton).toBeNull();
  });

  it('calls onRetry callback when retry button is clicked', () => {
    mockJobs[5] = {
      id: 5,
      kind: 'Export',
      state: 'Failed',
      percent: null,
      frames_done: null,
      total_frames: null,
      completion: null,
      error: { code: 'test', message: 'Test error' },
    };

    const onClose = vi.fn();
    const onRetry = vi.fn();

    const { getByLabelText } = render(
      <ExportHistoryDialog onClose={onClose} onRetry={onRetry} />
    );

    const retryButton = getByLabelText('Retry export #5');
    fireEvent.click(retryButton);

    expect(onClose).toHaveBeenCalled();
    expect(onRetry).toHaveBeenCalled();
  });

  it('does not render retry button when onRetry is not provided', () => {
    mockJobs[6] = {
      id: 6,
      kind: 'Export',
      state: 'Failed',
      percent: null,
      frames_done: null,
      total_frames: null,
      completion: null,
      error: { code: 'test', message: 'Test error' },
    };

    const onClose = vi.fn();

    const { queryByLabelText } = render(
      <ExportHistoryDialog onClose={onClose} />
    );

    const retryButton = queryByLabelText('Retry export #6');
    expect(retryButton).toBeNull();
  });
});
