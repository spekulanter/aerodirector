import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ErrorBanner } from './ErrorBanner';

describe('ErrorBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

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

  it('calls onDismiss when Escape key pressed', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner message="Test error" onDismiss={onDismiss} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not call onDismiss on Escape when onDismiss not provided', () => {
    render(<ErrorBanner message="Test error" />);
    expect(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    }).not.toThrow();
  });

  it('has role="alert" for accessibility', () => {
    render(<ErrorBanner message="Test error" />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('has aria-live="assertive" for accessibility', () => {
    render(<ErrorBanner message="Test error" />);
    expect(screen.getByRole('alert')).toHaveAttribute('aria-live', 'assertive');
  });
});
