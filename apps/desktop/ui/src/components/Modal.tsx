import { useCallback, useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { getFocusableElements, getNextFocusIndex } from './focusTrap';

interface ModalProps {
  children: ReactNode;
  onClose?: () => void;
  closeDisabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function Modal({
  children,
  onClose,
  closeDisabled,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: ModalProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const container = contentRef.current;
    if (!container) return;

    const focusable = getFocusableElements(container);
    if (focusable.length > 0) {
      focusable[0].focus();
    } else {
      container.focus();
    }
  }, []);

  useEffect(() => {
    return () => {
      previousFocusRef.current?.focus();
    };
  }, []);

  const handleOverlayClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (closeDisabled) return;
      // Only close if clicking the overlay itself, not the dialog content
      if (e.target === overlayRef.current && onClose) {
        onClose();
      }
    },
    [onClose, closeDisabled],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Escape' && onClose && !closeDisabled) {
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key !== 'Tab') return;

      const container = contentRef.current;
      if (!container) return;

      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? focusable.indexOf(active) : -1;

      e.preventDefault();

      if (currentIndex === -1) {
        focusable[e.shiftKey ? focusable.length - 1 : 0].focus();
        return;
      }

      const nextIndex = getNextFocusIndex(
        currentIndex,
        focusable.length,
        e.shiftKey ? 'backward' : 'forward',
      );
      focusable[nextIndex].focus();
    },
    [onClose, closeDisabled],
  );

  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;

    const restoreFocus = () => {
      const active = document.activeElement as HTMLElement | null;
      if (active && container.contains(active)) return;
      const focusable = getFocusableElements(container);
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        container.focus();
      }
    };

    const observer = new MutationObserver(restoreFocus);
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'tabindex', 'hidden'],
    });

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={overlayRef} className="Modal-overlay" onKeyDown={handleKeyDown} onClick={handleOverlayClick}>
      <div
        ref={contentRef}
        className="Modal"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
      >
        {onClose && (
          <button
            type="button"
            className="Modal-close"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close dialog"
          >
            ×
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
