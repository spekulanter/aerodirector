import React from 'react';
export function Modal({ children }: Record<string, unknown>) {
  return <div className="Modal-overlay"><div className="Modal">{children}</div></div>;
}