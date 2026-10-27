import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionTimer } from './SessionTimer';

describe('SessionTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    document.getElementById('session-timer-root')?.remove();
    vi.useRealTimers();
  });

  it('creates its own DOM host and cleans up on unmount', () => {
    expect(document.getElementById('session-timer-root')).toBeNull();
    const { unmount } = render(<SessionTimer />);
    const host = document.getElementById('session-timer-root');
    expect(host).not.toBeNull();
    expect(host!.parentElement).toBe(document.body);
    unmount();
    expect(document.getElementById('session-timer-root')).toBeNull();
  });

  it('computes elapsed from monotonic clock, not tick count', () => {
    const perfNow = vi.spyOn(performance, 'now');
    let now = 0;
    perfNow.mockImplementation(() => now);

    render(<SessionTimer />);

    now = 5000;
    act(() => { vi.advanceTimersByTime(1000); });
    const display = document.querySelector('#session-timer-root [aria-hidden="true"]');
    expect(display!.textContent).toBe('00:00:05');

    now = 65000;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(display!.textContent).toBe('00:01:05');

    perfNow.mockRestore();
  });

  it('exposes role="timer" and aria-live polite live region', () => {
    render(<SessionTimer />);
    const timer = document.querySelector('#session-timer-root [role="timer"]');
    expect(timer).not.toBeNull();

    const live = document.querySelector('#session-timer-root [aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live!.getAttribute('role')).toBe('status');
    expect(live!.textContent).toBe('Session started');
  });

  it('updates live region text every 60 seconds', () => {
    const perfNow = vi.spyOn(performance, 'now');
    let now = 0;
    perfNow.mockImplementation(() => now);

    render(<SessionTimer />);

    now = 60_000;
    act(() => { vi.advanceTimersByTime(1000); });
    const live = document.querySelector('#session-timer-root [aria-live="polite"]');
    expect(live!.textContent).toBe('Session duration 00:01:00');

    now = 120_000;
    act(() => { vi.advanceTimersByTime(1000); });
    expect(live!.textContent).toBe('Session duration 00:02:00');

    perfNow.mockRestore();
  });

  it('does not announce every second — visible text is aria-hidden', () => {
    render(<SessionTimer />);
    const visible = document.querySelector('#session-timer-root [aria-hidden="true"]');
    expect(visible).not.toBeNull();
    expect(visible!.getAttribute('aria-live')).toBeNull();
  });
});
