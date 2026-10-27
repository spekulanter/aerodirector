import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ErrorBanner } from './ErrorBanner';

afterEach(() => {
  cleanup();
});

describe('ErrorBanner', () => {
  it('renders message', () => {
    render(<ErrorBanner message="Test error" />);
    expect(screen.getByText('Test error')).toBeTruthy();
  });

  it('renders dismiss button when onDismiss provided', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Test error" onDismiss={onDismiss} />);
    expect(screen.getByLabelText('Dismiss error')).toBeTruthy();
  });

  it('does not render dismiss button when onDismiss not provided', () => {
    render(<ErrorBanner message="Test error" />);
    expect(screen.queryByLabelText('Dismiss error')).toBeNull();
  });

  it('calls onDismiss when dismiss button clicked', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Test error" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByLabelText('Dismiss error'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('has role="alert" for accessibility', () => {
    render(<ErrorBanner message="Test error" />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('has aria-live="assertive" for accessibility', () => {
    render(<ErrorBanner message="Test error" />);
    expect(screen.getByRole('alert').getAttribute('aria-live')).toBe('assertive');
  });

  it('does not throw on Escape when onDismiss not provided', () => {
    render(<ErrorBanner message="Test error" />);
    expect(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    }).not.toThrow();
  });

  it('dismisses on Escape when it is the only dismissible banner', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Test error" onDismiss={onDismiss} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('only topmost banner dismisses when multiple are mounted', () => {
    const first = vi.fn();
    const second = vi.fn();
    const third = vi.fn();
    render(
      <>
        <ErrorBanner message="first" onDismiss={first} />
        <ErrorBanner message="second" onDismiss={second} />
        <ErrorBanner message="third" onDismiss={third} />
      </>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(third).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it('does not dismiss when Escape is defaultPrevented', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Test error" onDismiss={onDismiss} />);

    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    event.preventDefault();
    document.dispatchEvent(event);

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('does not dismiss while a modal/dialog is open', () => {
    const onDismiss = vi.fn();
    render(
      <>
        <div role="dialog" aria-label="modal" />
        <ErrorBanner message="Test error" onDismiss={onDismiss} />
      </>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('resumes dismiss after dialog is removed', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(
      <>
        <div role="dialog" aria-label="modal" />
        <ErrorBanner message="Test error" onDismiss={onDismiss} />
      </>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).not.toHaveBeenCalled();

    rerender(<ErrorBanner message="Test error" onDismiss={onDismiss} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not dismiss after unmount (listener cleanup)', () => {
    const onDismiss = vi.fn();
    const { unmount } = render(
      <ErrorBanner message="Test error" onDismiss={onDismiss} />,
    );
    unmount();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('second banner takes over after first unmounts', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <>
        <ErrorBanner message="first" onDismiss={first} />
        <ErrorBanner message="second" onDismiss={second} />
      </>,
    );

    rerender(<ErrorBanner message="second" onDismiss={second} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('stack order stable when non-top banner callback identity changes', () => {
    const topDismiss = vi.fn();
    const bottomA = vi.fn();
    const { rerender } = render(
      <>
        <ErrorBanner message="bottom" onDismiss={bottomA} />
        <ErrorBanner message="top" onDismiss={topDismiss} />
      </>,
    );

    // Change the non-top banner's callback identity
    const bottomB = vi.fn();
    rerender(
      <>
        <ErrorBanner message="bottom" onDismiss={bottomB} />
        <ErrorBanner message="top" onDismiss={topDismiss} />
      </>,
    );

    // Top banner must still own Escape — bottom's callback change must not steal ownership
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(topDismiss).toHaveBeenCalledTimes(1);
    expect(bottomA).not.toHaveBeenCalled();
    expect(bottomB).not.toHaveBeenCalled();
  });

  it('calls latest callback when identity changes on the topmost banner', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <ErrorBanner message="only" onDismiss={first} />,
    );

    rerender(<ErrorBanner message="only" onDismiss={second} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  describe('autoDismissMs', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not auto-dismiss when autoDismissMs is not provided', () => {
      const onDismiss = vi.fn();
      render(<ErrorBanner message="Test error" onDismiss={onDismiss} />);
      vi.advanceTimersByTime(60000);
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it('does not auto-dismiss when onDismiss is not provided', () => {
      expect(() => {
        render(<ErrorBanner message="Test error" autoDismissMs={3000} />);
        vi.advanceTimersByTime(3000);
      }).not.toThrow();
    });

    it('calls onDismiss after the specified delay', () => {
      const onDismiss = vi.fn();
      render(<ErrorBanner message="Test error" onDismiss={onDismiss} autoDismissMs={3000} />);
      expect(onDismiss).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2999);
      expect(onDismiss).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('resets timer when message changes', () => {
      const onDismiss = vi.fn();
      const { rerender } = render(
        <ErrorBanner message="first" onDismiss={onDismiss} autoDismissMs={3000} />,
      );
      vi.advanceTimersByTime(2000);
      expect(onDismiss).not.toHaveBeenCalled();

      rerender(<ErrorBanner message="second" onDismiss={onDismiss} autoDismissMs={3000} />);
      vi.advanceTimersByTime(2000);
      expect(onDismiss).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('does not call onDismiss after unmount', () => {
      const onDismiss = vi.fn();
      const { unmount } = render(
        <ErrorBanner message="Test error" onDismiss={onDismiss} autoDismissMs={3000} />,
      );
      unmount();
      vi.advanceTimersByTime(3000);
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it('treats autoDismissMs={0} as immediate dismiss', () => {
      const onDismiss = vi.fn();
      render(<ErrorBanner message="Test error" onDismiss={onDismiss} autoDismissMs={0} />);
      expect(onDismiss).not.toHaveBeenCalled();
      vi.advanceTimersByTime(0);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });
  });
});
