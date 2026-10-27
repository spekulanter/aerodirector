import { useState } from 'react';
import { Button } from '../components/Button';

interface InspectorProps {
  onExport: () => void;
  onQuickAdjust: () => void;
}

export function Inspector({ onExport, onQuickAdjust }: InspectorProps) {
  const [muted, setMuted] = useState(false);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <h3>Inspector</h3>
      <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>

      <div style={{ marginTop: 'var(--space-4)', padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-secondary)', borderRadius: '4px' }}>
        <div style={{ fontSize: '12px', fontWeight: 500, marginBottom: 'var(--space-2)' }}>Audio</div>
        <Button
          onClick={() => setMuted(!muted)}
          style={{ width: '100%' }}
        >
          {muted ? '🔇 Unmute' : '🔊 Mute'}
        </Button>
      </div>
      
      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
    </div>
  );
}
