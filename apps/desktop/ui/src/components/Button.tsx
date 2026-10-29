import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  primary?: boolean;
  size?: 'small' | 'medium';
}

export function Button({ primary, className, type = 'button', size, style, ...props }: ButtonProps) {
  const mergedStyle = size === 'small' ? { padding: '4px 10px', fontSize: '12px', ...style } : style;
  return (
    <button
      {...props}
      type={type}
      style={mergedStyle}
      className={['Button', primary ? 'Button--primary' : '', size ? `Button--${size}` : '', className].filter(Boolean).join(' ')}
    />
  );
}
