import { useState, type CSSProperties, type ReactNode } from 'react';

interface PanelProps {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  title?: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}

export function Panel({ children, className, style, title, collapsible = false, defaultCollapsed = false }: PanelProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  const header = title ? (
    <div className="Panel-header">
      {collapsible ? (
        <button
          type="button"
          className="Panel-toggle"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${title} panel`}
        >
          <span className="Panel-chevron" aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
          <span className="Panel-title">{title}</span>
        </button>
      ) : (
        <div className="Panel-title">{title}</div>
      )}
    </div>
  ) : null;

  return (
    <div className={`Panel ${className || ''}`} style={style}>
      {header}
      {!collapsed && <div className="Panel-content">{children}</div>}
    </div>
  );
}
