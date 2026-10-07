import React from 'react';
export function Panel({ children, className, style }: any) {
  return <div className={`${className || ''}`} style={style}>{children}</div>;
}