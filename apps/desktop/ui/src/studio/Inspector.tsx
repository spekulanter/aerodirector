import { useMemo } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import { formatSeqTime } from '../api/time';

interface InspectorProps {
  onExport: () => void;
  onQuickAdjust: () => void;
}

export function Inspector({ onExport, onQuickAdjust }: InspectorProps) {
  const { state, sequenceRate } = useProject();
  const clips = state?.timeline.clips ?? [];

  const summary = useMemo(() => {
    if (!state) return null;
    const totalDuration = clips.reduce((sum, c) => sum + c.duration, 0);
    const protectedCount = clips.filter((c) => c.protected).length;
    const rateNum = sequenceRate ? parseInt(sequenceRate.split('/')[0], 10) : 0;
    const rateDen = sequenceRate ? parseInt(sequenceRate.split('/')[1], 10) : 1;
    return { totalDuration, protectedCount, rateNum, rateDen };
  }, [state, clips, sequenceRate]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <h3>Inspector</h3>
      {summary && (
        <div style={{ marginBottom: 'var(--space-3)', fontSize: '12px', color: 'var(--color-text-muted)' }}>
          <div style={{ fontWeight: 600, marginBottom: '4px', color: 'var(--color-text)' }}>Timeline</div>
          <div>{clips.length} clip{clips.length !== 1 ? 's' : ''}{summary.protectedCount > 0 && <> · {summary.protectedCount} protected</>}</div>
          <div style={{ fontFamily: 'monospace' }}>
            {formatSeqTime(summary.totalDuration, summary.rateNum, summary.rateDen)}
          </div>
          {sequenceRate && <div>{sequenceRate.replace('/', '∶')} fps</div>}
        </div>
      )}
      <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
    </div>
  );
}
