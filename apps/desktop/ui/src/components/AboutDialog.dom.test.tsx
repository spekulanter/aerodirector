import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AboutDialog } from './AboutDialog';

describe('AboutDialog clipboard feedback', () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
    });
  });

  it('shows success status after successful copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const onClose = vi.fn();
    render(<AboutDialog onClose={onClose} />);

    const copyButton = screen.getByRole('button', { name: /copy version info/i });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('AeroDirector')
      );
    });

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/copied to clipboard/i);
    expect(status).toHaveAttribute('aria-live', 'polite');

    vi.advanceTimersByTime(2000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows error status when clipboard write fails', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const onClose = vi.fn();
    render(<AboutDialog onClose={onClose} />);

    const copyButton = screen.getByRole('button', { name: /copy version info/i });
    fireEvent.click(copyButton);

    await waitFor(() => {
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent(/failed to copy/i);
      expect(status).toHaveAttribute('aria-live', 'polite');
    });

    vi.advanceTimersByTime(3000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows error when clipboard API unavailable', () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    const onClose = vi.fn();
    render(<AboutDialog onClose={onClose} />);

    const copyButton = screen.getByRole('button', { name: /copy version info/i });
    fireEvent.click(copyButton);

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/clipboard not available/i);
  });

  it('does not dismiss newer feedback when an earlier timeout fires', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const onClose = vi.fn();
    render(<AboutDialog onClose={onClose} />);

    const copyButton = screen.getByRole('button', { name: /copy version info/i });

    // First click — success feedback with 2s auto-dismiss
    fireEvent.click(copyButton);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/copied to clipboard/i);
    });

    // Advance 1.5s — first timeout has NOT fired yet
    vi.advanceTimersByTime(1500);

    // Second click — resets the timer; status should still be visible
    fireEvent.click(copyButton);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/copied to clipboard/i);
    });

    // Advance another 1.5s — the ORIGINAL timeout would have fired at 2s from
    // the first click, but the newer click should have replaced it
    vi.advanceTimersByTime(1500);
    expect(screen.queryByRole('status')).toBeInTheDocument();

    // Advance the remaining 500ms — now the second click's 2s timer has elapsed
    vi.advanceTimersByTime(500);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('does not update state after unmount', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const onClose = vi.fn();
    const { unmount } = render(<AboutDialog onClose={onClose} />);

    const copyButton = screen.getByRole('button', { name: /copy version info/i });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/copied to clipboard/i);
    });

    // Unmount before the 2s timer fires
    unmount();

    // Advancing timers after unmount must not throw (no state update on unmounted component)
    expect(() => {
      vi.advanceTimersByTime(3000);
    }).not.toThrow();
  });
});
