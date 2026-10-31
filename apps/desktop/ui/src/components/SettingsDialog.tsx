import { useState, useEffect } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { getSavedPreset, savePreset, getSavedOutputDir, saveOutputDir, clearOutputDir } from '../studio/exportPreferences';
import { getRecentProjects, clearAllRecentProjects } from '../project/recentProjects';
import { getAutoReopenPreference, setAutoReopenPreference } from './settingsModel';
import type { AiSettings, ExportPreset, McpStatus } from '../bindings';
import { isTauriEnvironment } from '../env';
import { nativeApi } from '../api/native';
import { MusicSettingsSection } from './MusicSettingsSection';

interface SettingsDialogProps {
  onClose: () => void;
}

export function SettingsDialog({ onClose }: SettingsDialogProps) {
  const [exportPreset, setExportPreset] = useState<ExportPreset>(getSavedPreset());
  const [outputDir, setOutputDir] = useState<string>(getSavedOutputDir() ?? '');
  const [autoReopen, setAutoReopen] = useState<boolean>(getAutoReopenPreference());
  const [recentCount, setRecentCount] = useState<number>(getRecentProjects().length);
  const [saved, setSaved] = useState(false);
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [aiUrl, setAiUrl] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const native = isTauriEnvironment();

  useEffect(() => {
    if (!native) return;
    nativeApi.aiSettings().then((a) => { setAi(a); setAiUrl(a.base_url); setAiModel(a.model); }).catch(() => undefined);
    nativeApi.mcpStatus().then(setMcp).catch((e) => setMcpError(e instanceof Error ? e.message : String(e)));
  }, [native]);

  const handleAiSave = async (clearKey: boolean) => {
    setAiMessage(null);
    try {
      const next = await nativeApi.aiSetSettings(aiUrl, aiModel, clearKey ? '' : aiKey === '' ? undefined : aiKey);
      setAi(next);
      setAiKey('');
      setAiMessage('AI settings saved.');
    } catch (e) {
      setAiMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const handleMcpToggle = async (enabled: boolean) => {
    setMcpError(null);
    try {
      setMcp(await nativeApi.mcpSetEnabled(enabled));
    } catch (e) {
      setMcpError(e instanceof Error ? e.message : String(e));
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
  };

  useEffect(() => {
    setRecentCount(getRecentProjects().length);
  }, [saved]);

  const handleSave = () => {
    savePreset(exportPreset);
    const trimmedDir = outputDir.trim();
    if (trimmedDir) {
      saveOutputDir(trimmedDir);
    } else {
      clearOutputDir();
    }
    setAutoReopenPreference(autoReopen);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleClearRecent = () => {
    clearAllRecentProjects();
    setRecentCount(getRecentProjects().length);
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
              <span style={{ fontSize: '14px' }}>Recent projects ({recentCount}) — favorites preserved</span>
              <Button onClick={handleClearRecent} disabled={recentCount === 0} title="Clears non-favorited projects; favorites are preserved">
                Clear Recent
              </Button>
            </div>
          </div>
        </section>

        {native && (
          <section>
            <h3 style={{ fontSize: '13px', margin: '0 0 var(--space-2) 0', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              AI Director
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                Uses an OpenAI-compatible endpoint you choose (OpenAI, OpenRouter, a local model). When you press Send, your request and the clip list (file names and frames, no paths) go to that endpoint. Nothing is sent otherwise.
              </span>
              <label style={{ fontSize: '13px' }}>
                Endpoint
                <input type="text" value={aiUrl} onChange={(e) => setAiUrl(e.target.value)} placeholder="https://api.openai.com/v1" style={{ width: '100%' }} />
              </label>
              <label style={{ fontSize: '13px' }}>
                Model
                <input type="text" value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder="model name" style={{ width: '100%' }} />
              </label>
              <label style={{ fontSize: '13px' }}>
                API key {ai?.has_key ? '(saved)' : '(optional for local models)'}
                <input type="password" value={aiKey} onChange={(e) => setAiKey(e.target.value)} placeholder={ai?.has_key ? 'leave empty to keep the saved key' : ''} style={{ width: '100%' }} autoComplete="off" />
              </label>
              <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                The key is stored in this app's settings folder on this computer.
              </span>
              <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                <Button onClick={() => void handleAiSave(false)}>Save AI settings</Button>
                {ai?.has_key && <Button onClick={() => void handleAiSave(true)}>Remove saved key</Button>}
                {aiMessage && <span role="status" style={{ fontSize: '13px' }}>{aiMessage}</span>}
              </div>
            </div>
          </section>
        )}

        {native && <MusicSettingsSection />}

        {native && (
          <section>
            <h3 style={{ fontSize: '13px', margin: '0 0 var(--space-2) 0', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              AI control (MCP)
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: '14px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={mcp?.enabled ?? false}
                  disabled={mcp === null}
                  onChange={(e) => void handleMcpToggle(e.target.checked)}
                  style={{ width: '16px', height: '16px' }}
                />
                <span>Let a local AI client edit the open project</span>
              </label>
              <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                Off by default. Listens on this computer only and needs the token below. The AI cannot touch protected clips, remove protection or read file paths.
              </span>
              {mcp?.enabled && (
                <>
                  <div style={{ fontSize: '13px' }}>
                    {mcp.running ? 'Running' : 'Not running'} at <code>{mcp.url}</code>{' '}
                    <Button onClick={() => copy(mcp.url)}>Copy URL</Button>
                  </div>
                  <div style={{ fontSize: '13px' }}>
                    Token: <code>{showToken ? mcp.token : '••••••••••••••••'}</code>{' '}
                    <Button onClick={() => setShowToken((s) => !s)}>{showToken ? 'Hide' : 'Show'}</Button>{' '}
                    <Button onClick={() => copy(mcp.token)}>Copy token</Button>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                    Claude Code: <code>claude mcp add --transport http aerodirector {mcp.url} --header "Authorization: Bearer &lt;token&gt;"</code>
                  </div>
                </>
              )}
              <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                Music: an AI client can pick a soundtrack only from the music library folder (and ask for a music brief that matches your video). Put tracks you made or downloaded there.{' '}
                <Button onClick={() => void nativeApi.openMusicFolder()}>Open music folder</Button>
              </span>
              {(mcp?.error || mcpError) && (
                <span role="alert" style={{ fontSize: '13px', color: 'var(--color-danger, #ef4444)' }}>
                  {mcp?.error ?? mcpError}
                </span>
              )}
            </div>
          </section>
        )}
      </div>

      <div className="Modal-actions" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
        {saved && <span style={{ color: 'var(--color-success, #22c55e)', fontSize: '13px' }}>✓ Saved</span>}
        <Button onClick={handleSave}>Save</Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
