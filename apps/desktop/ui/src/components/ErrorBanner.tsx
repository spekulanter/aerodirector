import React from 'react';
export function ErrorBanner({ message }: any) {
  return <div style={{background:'var(--color-danger)', padding:'8px'}}>{message}</div>;
}