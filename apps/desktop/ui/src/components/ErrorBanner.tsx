import { useEffect, useRef } from 'react';

interface DismissibleEntry {
  dismiss: () => void;
}

const dismissibleStack: DismissibleEntry[] = [];

interface ErrorBannerProps {
  message: string;
  onDismiss?: () => void;
  autoDismissMs?: number;
}

export function ErrorBanner({ message, onDismiss, autoDismissMs }: ErrorBannerProps) {
  const callbackRef = useRef(onDismiss);
  callbackRef.current = onDismiss;

  useEffect(() => {
    if (!onDismiss) return;

    const entry: DismissibleEntry = {
      dismiss: () => callbackRef.current?.(),
    };
    dismissibleStack.push(entry);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (dismissibleStack.length === 0) return;
      if (dismissibleStack[dismissibleStack.length - 1] !== entry) return;
      entry.dismiss();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const idx = dismissibleStack.indexOf(entry);
      if (idx !== -1) dismissibleStack.splice(idx, 1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!onDismiss]);

  useEffect(() => {
    if (autoDismissMs == null || !onDismiss) return;
    const id = setTimeout(() => callbackRef.current?.(), autoDismissMs);
    return () => clearTimeout(id);
  }, [autoDismissMs, message, onDismiss]);

  return (
    <div className="ErrorBanner" role="alert" aria-live="assertive">
      <span>{message}</span>
      {onDismiss && (
        <button className="ErrorBanner-dismiss" onClick={onDismiss} aria-label="Dismiss error">
          ✕
        </button>
      )}
    </div>
  );
}
