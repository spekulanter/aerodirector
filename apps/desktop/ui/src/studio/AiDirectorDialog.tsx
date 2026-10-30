import { useState } from 'react';
import type { AiResult } from '../bindings';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { nativeApi } from '../api/native';
import { useProject } from '../project/store';

interface AiDirectorDialogProps {
  onClose: () => void;
}

/** Ask the AI Director to change the open project. Each request can be undone as a whole. */
export function AiDirectorDialog({ onClose }: AiDirectorDialogProps) {
  const { undo, refresh } = useProject();
  const [request, setRequest] = useState('');
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);

  const send = async () => {
    setWorking(true);
    setError(null);
    setResult(null);
    setUndone(false);
    try {
      setResult(await nativeApi.aiDirect(request));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
      void refresh();
    }
  };

  const undoAll = async () => {
    if (!result) return;
    for (let i = 0; i < result.edits_made; i += 1) {
      if (!(await undo())) break;
    }
    setUndone(true);
  };

  return (
    <Modal onClose={onClose} aria-label="AI Director">
      <h2 style={{ marginTop: 0 }}>AI Director</h2>
      <p style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
        Tell the AI what to change, for example “make the ending shorter” or “add a slow-motion to the second clip”. It cannot touch protected clips. Endpoint and model are set in Settings.
      </p>
      <textarea
        aria-label="What should the AI do?"
        value={request}
        onChange={(e) => setRequest(e.target.value)}
        rows={4}
        style={{ width: '100%' }}
        disabled={working}
      />
      {working && <p role="status">The AI is working…</p>}
      {error && <p role="alert" style={{ color: 'var(--color-danger, #ef4444)' }}>{error}</p>}
      {result && (
        <div role="status" style={{ marginTop: 'var(--space-2)' }}>
          <div style={{ whiteSpace: 'pre-wrap' }}>{result.reply}</div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
            {result.edits_made} edit{result.edits_made === 1 ? '' : 's'} made.
            {undone ? ' Undone.' : ''}
          </div>
        </div>
      )}
      <div className="Modal-actions" style={{ display: 'flex', gap: 'var(--space-2)' }}>
        {working ? (
          <Button onClick={() => void nativeApi.aiCancel()}>Stop</Button>
        ) : (
          <Button primary onClick={() => void send()} disabled={request.trim() === ''}>Send</Button>
        )}
        {result && result.edits_made > 0 && !undone && !working && (
          <Button onClick={() => void undoAll()}>Undo these edits</Button>
        )}
        <Button onClick={onClose} disabled={working}>Close</Button>
      </div>
    </Modal>
  );
}
