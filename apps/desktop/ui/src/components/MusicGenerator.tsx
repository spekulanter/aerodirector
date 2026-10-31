import { useEffect, useState } from 'react';
import type { MusicSettings } from '../bindings';
import { Button } from './Button';
import { nativeApi } from '../api/native';

/** "Generate music for this video": one description (editable), one provider, one undoable edit. */
export function MusicGenerator({ disabled }: { disabled?: boolean }) {
  const [settings, setSettings] = useState<MusicSettings | null>(null);
  const [provider, setProvider] = useState<'elevenlabs' | 'local' | null>(null);
  const [prompt, setPrompt] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    nativeApi.musicSettings().then((s) => {
      setSettings(s);
      setProvider(s.local_online ? 'local' : s.has_elevenlabs_key ? 'elevenlabs' : null);
    }).catch(() => undefined);
  }, []);

  const generate = async () => {
    if (provider === null) return;
    setWorking(true);
    setMessage(null);
    try {
      const made = await nativeApi.generateMusic(provider, prompt.trim() === '' ? null : prompt);
      setMessage(`Done: ${made.file_name} is now the soundtrack.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <label><strong>Generate music for this video</strong></label>
      {settings !== null && provider === null && (
        <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
          Set up a music source first: Settings, Music generation (local model or ElevenLabs key).
        </span>
      )}
      {provider !== null && (
        <>
          <select aria-label="Music source" value={provider} onChange={(e) => setProvider(e.target.value as 'elevenlabs' | 'local')} disabled={working}>
            {settings?.local_online && <option value="local">Local model (free, on this computer)</option>}
            {settings?.has_elevenlabs_key && <option value="elevenlabs">ElevenLabs (cloud, uses your credits)</option>}
          </select>
          <textarea
            aria-label="Music description"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Optional: describe the music. By default it is built from your timeline (length, pace, look)."
            disabled={working}
          />
          <span style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>
            Only this description and the length are sent{provider === 'elevenlabs' ? ' to ElevenLabs' : ' to the local server'}; no video, file names or paths.
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            {working ? (
              <Button onClick={() => void nativeApi.cancelMusic()}>Stop</Button>
            ) : (
              <Button onClick={() => void generate()} disabled={disabled}>Generate and use as soundtrack</Button>
            )}
          </div>
        </>
      )}
      {working && <span role="status" style={{ fontSize: '12px' }}>Generating… this can take a minute or more.</span>}
      {message && <span role="status" style={{ fontSize: '12px' }}>{message}</span>}
    </div>
  );
}
