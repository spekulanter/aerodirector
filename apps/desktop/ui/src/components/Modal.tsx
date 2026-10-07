import React from 'react';
export function Modal({ children }: any) {
  return <div className="Modal-overlay"><div className="Modal">{children}</div></div>;
}