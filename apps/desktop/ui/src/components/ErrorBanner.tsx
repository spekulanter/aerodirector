import React from 'react';
export function ErrorBanner({ message }: Record<string, unknown>) {
  return <div style={{background:'var(--color-danger)', padding:'8px'}}>{message}</div>;
}