import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { readPanelCollapsed, writePanelCollapsed } from './panelStorage';

interface PanelProps {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  title?: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  storageKey?: string;
}

export function Panel({ children, className, style, title, collapsible = false, defaultCollapsed = false, storageKey }: PanelProps) {
  const [collapsed, setCollapsed] = useState(
    storageKey ? () => readPanelCollapsed(storageKey, defaultCollapsed) : defaultCollapsed,
  );

  const handleToggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    if (storageKey) writePanelCollapsed(storageKey, next);
  };

  useEffect(() => {
    if (!collapsible) return;
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as { collapsed: boolean } | undefined;
      if (!detail) return;
      setCollapsed(detail.collapsed);
      if (storageKey) writePanelCollapsed(storageKey, detail.collapsed);
    };
    window.addEventListener('studio-panels-collapse', handler);
    return () => window.removeEventListener('studio-panels-collapse', handler);
  }, [collapsible, storageKey]);

  const header = title ? (
    <div className="Panel-header">
      {collapsible ? (
        <button
          type="button"
          className="Panel-toggle"
          onClick={handleToggle}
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
