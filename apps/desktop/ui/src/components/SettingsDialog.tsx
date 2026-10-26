import { useState, useEffect } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { getSavedPreset, savePreset, getSavedOutputDir, saveOutputDir } from '../studio/exportPreferences';
import { getRecentProjects, clearAllRecentProjects } from '../project/recentProjects';
import type { ExportPreset } from '../bindings';

interface SettingsDialogProps {
  onClose: () => void;
}

const AUTO_REOPEN_KEY = 'aerodirector:autoReopenLastProject';

function getAutoReopenPreference(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTO_REOPEN_KEY) : null;
    return raw !== 'false';
  } catch {
    return true;
  }
}

function setAutoReopenPreference(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTO_REOPEN_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // Storage unavailable — silently degrade
  }
}

export function SettingsDialog({ onClose }: SettingsDialogProps) {
  const [exportPreset, setExportPreset] = useState<ExportPreset>(getSavedPreset());
  const [outputDir, setOutputDir] = useState<string>(getSavedOutputDir() ?? '');
  const [autoReopen, setAutoReopen] = useState<boolean>(getAutoReopenPreference());
  const [recentCount, setRecentCount] = useState<number>(getRecentProjects().length);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setRecentCount(getRecentProjects().length);
  }, [saved]);

  const handleSave = () => {
    savePreset(exportPreset);
    if (outputDir.trim()) {
      saveOutputDir(outputDir.trim());
    }
    setAutoReopenPreference(autoReopen);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleClearRecent = () => {
    clearAllRecentProjects();
    setRecentCount(0);
  };

  return (
    <Modal onClose={onClose} aria-label="Application settings">
      <h2 style={{ margin: 0, fontSize: 'var(--font-lg)' }}>Settings</h2>
      
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', maxHeight: '60vh', overflowY: 'auto' }}>
        <section>
          <h3 style={{ fontSize: '13px', margin: '0 0 var(--space-2) 0', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Export
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', fontSize: '14px' }}>
              <span>Default export preset</span>
              <select
                value={exportPreset}
                onChange={(e) => setExportPreset(e.target.value as ExportPreset)}
                style={{
                  padding: '6px 8px',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-bg-panel)',
                  color: 'var(--color-text-base)',
                  fontSize: '13px',
                }}
              >
                <option value="Export1080p">1080p</option>
                <option value="Export4K30">4K 30fps</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', fontSize: '14px' }}>
              <span>Default output directory</span>
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="e.g., C:\Users\You\Videos"
                style={{
                  padding: '6px 8px',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-bg-panel)',
                  color: 'var(--color-text-base)',
                  fontSize: '13px',
                }}
              />
            </label>
          </div>
        </section>

        <section>
          <h3 style={{ fontSize: '13px', margin: '0 0 var(--space-2) 0', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            General
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: '14px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoReopen}
                onChange={(e) => setAutoReopen(e.target.checked)}
                style={{ width: '16px', height: '16px' }}
              />
              <span>Auto-reopen last project on startup</span>
            </label>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
              <span style={{ fontSize: '14px' }}>Recent projects ({recentCount})</span>
              <Button onClick={handleClearRecent} disabled={recentCount === 0}>
                Clear All
              </Button>
            </div>
          </div>
        </section>
      </div>

      <div className="Modal-actions" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
        {saved && <span style={{ color: 'var(--color-success, #22c55e)', fontSize: '13px' }}>✓ Saved</span>}
        <Button onClick={handleSave}>Save</Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
