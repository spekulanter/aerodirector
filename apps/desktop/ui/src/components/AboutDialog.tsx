import { useState, useEffect, useRef } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { isTauriEnvironment } from '../env';

const APP_NAME = 'AeroDirector';
const APP_VERSION = '0.1.0';
const APP_LICENSE = 'Apache-2.0';

interface AboutDialogProps {
  onClose: () => void;
}

export function AboutDialog({ onClose }: AboutDialogProps) {
  const environment = isTauriEnvironment() ? 'Native (Tauri)' : 'Browser Demo';
  const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const versionInfo = `${APP_NAME} ${APP_VERSION}\nEnvironment: ${environment}\nLicense: ${APP_LICENSE}`;

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  async function handleCopyVersion() {
    if (statusTimerRef.current !== null) {
      clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }

    if (!navigator.clipboard?.writeText) {
      setStatus({ type: 'error', message: 'Clipboard not available' });
      statusTimerRef.current = window.setTimeout(() => {
        statusTimerRef.current = null;
        setStatus(null);
      }, 3000);
      return;
    }
    try {
      await navigator.clipboard.writeText(versionInfo);
      setStatus({ type: 'success', message: 'Version info copied to clipboard' });
      statusTimerRef.current = window.setTimeout(() => {
        statusTimerRef.current = null;
        setStatus(null);
      }, 2000);
    } catch {
      setStatus({ type: 'error', message: 'Failed to copy — check browser permissions' });
      statusTimerRef.current = window.setTimeout(() => {
        statusTimerRef.current = null;
        setStatus(null);
      }, 3000);
    }
  }

  return (
    <Modal onClose={onClose} aria-label="About AeroDirector">
      <h2 id="about-dialog-title" style={{ margin: 0, fontSize: '1.25rem' }}>
        {APP_NAME}
      </h2>
      <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px' }}>
        <dt>Version</dt>
        <dd style={{ margin: 0 }}>{APP_VERSION}</dd>
        <dt>Environment</dt>
        <dd style={{ margin: 0 }}>{environment}</dd>
        <dt>License</dt>
        <dd style={{ margin: 0 }}>{APP_LICENSE}</dd>
      </dl>
      {status && (
        <div
          role="status"
          aria-live="polite"
          style={{
            marginTop: '12px',
            padding: '8px 12px',
            borderRadius: '4px',
            fontSize: '13px',
            backgroundColor: status.type === 'success' ? 'var(--color-success-bg, #d4edda)' : 'var(--color-error-bg, #f8d7da)',
            color: status.type === 'success' ? 'var(--color-success-text, #155724)' : 'var(--color-error-text, #721c24)',
            border: `1px solid ${status.type === 'success' ? 'var(--color-success-border, #c3e6cb)' : 'var(--color-error-border, #f5c6cb)'}`,
          }}
        >
          {status.message}
        </div>
      )}
      <div className="Modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
        <Button onClick={handleCopyVersion}>
          {status?.type === 'success' ? '✓ Copied' : 'Copy version info'}
        </Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
