import { Button } from '../components/Button';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { muteToggle } from './muteModel';

interface InspectorProps {
  selectedClipId?: string | null;
  onExport: () => void;
  onQuickAdjust: () => void;
}

export function Inspector({ selectedClipId = null, onExport, onQuickAdjust }: InspectorProps) {
  const { mode, state, busy: projectBusy, edit } = useProject();
  const { generationBusy } = useJobs();
  const busy = projectBusy || generationBusy;
  const clips = state?.timeline.clips ?? [];
  const selectedId = selectedClipId;

  const toggle = muteToggle({ clips, selectedId, mode, busy });

  const onToggleMute = async () => {
    if (toggle.kind !== 'ready') return;
    await edit(toggle.request);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <h3>Inspector</h3>
      <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>

      <div style={{ marginTop: 'var(--space-4)', padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-secondary)', borderRadius: '4px' }}>
        <div style={{ fontSize: '12px', fontWeight: 500, marginBottom: 'var(--space-2)' }}>Audio</div>
        <Button
          onClick={onToggleMute}
          disabled={toggle.kind === 'disabled'}
          style={{ width: '100%' }}
          title={toggle.kind === 'disabled' ? toggle.reason : toggle.description}
        >
          {toggle.label}
        </Button>
      </div>

      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
    </div>
  );
}
