import React from 'react';
export function Button({ children, primary, disabled, onClick, style }: any) {
  return <button className={`Button ${primary ? 'Button--primary' : ''}`} disabled={disabled} onClick={onClick} style={style}>{children}</button>;
}