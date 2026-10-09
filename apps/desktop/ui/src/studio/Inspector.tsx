import { Button } from '../components/Button';

interface InspectorProps {
  onExport: () => void;
  onQuickAdjust: () => void;
  onImport: () => void;
  importDisabled?: boolean;
}

export function Inspector({ onExport, onQuickAdjust, onImport, importDisabled }: InspectorProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <h3>Inspector</h3>
      <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
      <Button onClick={onImport} disabled={importDisabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
    </div>
  );
}
