import type { ReactNode } from 'react';

interface IconButtonProps {
  icon: ReactNode;
  onClick?: () => void;
}

export function IconButton({ icon, onClick }: IconButtonProps) {
  return <button className="Button" onClick={onClick}>{icon}</button>;
}
