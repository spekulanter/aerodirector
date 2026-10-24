import type { CSSProperties, ReactNode } from 'react';

interface ButtonProps {
  children?: ReactNode;
  primary?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  style?: CSSProperties;
  'aria-label'?: string;
}

export function Button({ children, primary, disabled, onClick, style, 'aria-label': ariaLabel }: ButtonProps) {
  return (
    <button
      className={`Button ${primary ? 'Button--primary' : ''}`}
      disabled={disabled}
      onClick={onClick}
      style={style}
      aria-label={ariaLabel}
    >{children}</button>
  );
}
