import { useEffect, useRef } from 'react';

interface DismissibleEntry {
  dismiss: () => void;
}

const dismissibleStack: DismissibleEntry[] = [];

interface ErrorBannerProps {
  message: string;
  onDismiss?: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  const entryRef = useRef<DismissibleEntry | null>(null);

  useEffect(() => {
    if (!onDismiss) return;

    const entry: DismissibleEntry = { dismiss: onDismiss };
    entryRef.current = entry;
    dismissibleStack.push(entry);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (dismissibleStack.length === 0) return;
      if (dismissibleStack[dismissibleStack.length - 1] !== entry) return;
      onDismiss();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const idx = dismissibleStack.indexOf(entry);
      if (idx !== -1) dismissibleStack.splice(idx, 1);
      entryRef.current = null;
    };
  }, [onDismiss]);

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
