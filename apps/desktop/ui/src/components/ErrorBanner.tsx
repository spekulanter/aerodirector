interface ErrorBannerProps {
  message: string;
}

export function ErrorBanner({ message }: ErrorBannerProps) {
  return <div style={{ background: 'var(--color-danger)', padding: '8px' }}>{message}</div>;
}
