import type { CSSProperties, ReactNode } from 'react';

interface ButtonProps {
  children?: ReactNode;
  primary?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  style?: CSSProperties;
}

export function Button({ children, primary, disabled, onClick, style }: ButtonProps) {
  return (
    <button
      className={`Button ${primary ? 'Button--primary' : ''}`}
      disabled={disabled}
      onClick={onClick}
      style={style}
    >{children}</button>
  );
}
