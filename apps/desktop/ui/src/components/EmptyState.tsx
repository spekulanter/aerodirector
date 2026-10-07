interface EmptyStateProps {
  message: string;
}

export function EmptyState({ message }: EmptyStateProps) {
  return <div style={{ color: 'var(--color-text-muted)' }}>{message}</div>;
}
