import React from 'react';
export function EmptyState({ message }: Record<string, unknown>) {
  return <div style={{color:'var(--color-text-muted)'}}>{message}</div>;
}