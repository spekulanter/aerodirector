import { useState } from 'react';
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
  const [copied, setCopied] = useState(false);

  const versionInfo = `${APP_NAME} ${APP_VERSION}\nEnvironment: ${environment}\nLicense: ${APP_LICENSE}`;

  async function handleCopyVersion() {
    if (!navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(versionInfo);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write failed silently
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
      <div className="Modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
        <Button onClick={handleCopyVersion} disabled={!navigator.clipboard?.writeText}>
          {copied ? '✓ Copied' : 'Copy version info'}
        </Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
