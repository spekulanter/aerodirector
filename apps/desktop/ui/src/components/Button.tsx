import type { CSSProperties, ReactNode } from 'react';

interface ButtonProps {
  children?: ReactNode;
  primary?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  style?: CSSProperties;
  'aria-label'?: string;
  size?: 'small' | 'medium';
}

const sizeStyles: Record<string, CSSProperties> = {
  small: { padding: '4px 10px', fontSize: '12px' },
};

export function Button({ children, primary, disabled, onClick, style, 'aria-label': ariaLabel, size }: ButtonProps) {
  const sizeStyle = size ? sizeStyles[size] : undefined;
  const mergedStyle = sizeStyle ? { ...sizeStyle, ...style } : style;
  return (
    <button
      className={`Button ${primary ? 'Button--primary' : ''} ${size ? `Button--${size}` : ''}`}
      disabled={disabled}
      onClick={onClick}
      style={mergedStyle}
      aria-label={ariaLabel}
    >{children}</button>
  );
}
