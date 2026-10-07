import type { ReactNode } from 'react';

interface ModalProps {
  children: ReactNode;
}

export function Modal({ children }: ModalProps) {
  return (
    <div className="Modal-overlay">
      <div className="Modal">{children}</div>
    </div>
  );
}
