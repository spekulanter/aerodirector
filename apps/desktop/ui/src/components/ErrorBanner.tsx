interface ErrorBannerProps {
  message: string;
  onDismiss?: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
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
