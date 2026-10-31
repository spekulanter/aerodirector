import { useEffect, useState } from 'react';
import type { MusicOptions, MusicSettings } from '../bindings';
import { Button } from './Button';
import { nativeApi } from '../api/native';

const FIT_LABEL = { Recommended: 'Recommended for this computer', Possible: 'Possible, limited', TooHeavy: 'Too heavy for this computer' } as const;

/** What this computer can run for music, plus the keys and address to use it. */
export function MusicSettingsSection() {
  const [opts, setOpts] = useState<MusicOptions | null>(null);
  const [settings, setSettings] = useState<MusicSettings | null>(null);
  const [localUrl, setLocalUrl] = useState('');
  const [key, setKey] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const reload = () => nativeApi.musicSettings().then((s) => { setSettings(s); setLocalUrl(s.local_url); }).catch(() => undefined);
  useEffect(() => {
    nativeApi.musicOptions().then(setOpts).catch(() => undefined);
    void reload();
  }, []);

  const save = async (removeKey: boolean) => {
    try {
      await nativeApi.musicSetSettings(removeKey ? '' : key === '' ? undefined : key, localUrl);
      setKey('');
      setNote('Saved.');
      await reload();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };

  const hw = opts?.hardware;
  return (
    <section>
      <h3 style={{ fontSize: '13px', margin: '0 0 var(--space-2) 0', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Music generation
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
          {hw
            ? `This computer: ${hw.gpu_name ?? 'no graphics card found'}${hw.vram_mb ? `, ${Math.round(hw.vram_mb / 1024)} GB video memory` : ''}${hw.ram_mb ? `, ${Math.round(hw.ram_mb / 1024)} GB RAM` : ''}.`
            : 'Checking this computer…'}
        </span>
        {opts?.options.map((o) => (
          <div key={o.id} style={{ border: '1px solid var(--color-border)', borderRadius: 4, padding: '8px', fontSize: '12px' }}>
            <strong>{o.name}</strong> — {FIT_LABEL[o.fit]}
            <div>{o.summary}</div>
            <div style={{ color: 'var(--color-text-muted)' }}>{o.requirements}</div>
            <div style={{ color: 'var(--color-text-muted)' }}>Licence: {o.licence}{o.commercial_use ? '' : ' (not for commercial use)'}</div>
            {o.setup.length > 0 && (
              <div>
                <code style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{o.setup.join('\n')}</code>
                <Button onClick={() => void navigator.clipboard?.writeText(o.setup.join('\n'))}>Copy commands</Button>{' '}
                <span style={{ color: 'var(--color-text-muted)' }}>Run them yourself in a terminal; nothing is installed for you. Then keep the server running ({o.url}).</span>
              </div>
            )}
          </div>
        ))}
        <label style={{ fontSize: '13px' }}>
          Local music server address {settings ? (settings.local_online ? '(running)' : '(not running)') : ''}
          <input type="text" value={localUrl} onChange={(e) => setLocalUrl(e.target.value)} style={{ width: '100%' }} />
        </label>
        <label style={{ fontSize: '13px' }}>
          ElevenLabs API key {settings?.has_elevenlabs_key ? '(saved)' : '(optional)'}
          <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={settings?.has_elevenlabs_key ? 'leave empty to keep the saved key' : ''} style={{ width: '100%' }} autoComplete="off" />
        </label>
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
          <Button onClick={() => void save(false)}>Save music settings</Button>
          {settings?.has_elevenlabs_key && <Button onClick={() => void save(true)}>Remove saved key</Button>}
          {note && <span role="status" style={{ fontSize: '13px' }}>{note}</span>}
        </div>
      </div>
    </section>
  );
}
