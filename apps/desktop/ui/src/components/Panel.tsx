import React from 'react';
export function Panel({ children, className, style }: Record<string, unknown>) {
  return <div className={`${className || ''}`} style={style}>{children}</div>;
}