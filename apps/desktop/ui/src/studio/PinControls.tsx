// Pin controls: lists existing pins, pins/unpins the selected clip's exact
// range and pins a typed frame range. Every change is one revision-checked,
// undoable edit; the list always renders the host's reported pins.
import { useEffect, useRef, useState } from 'react';
import type { PinnedRange, TimelineClip } from '../bindings';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import {
  clipPinAction, clipRange, describePin, gridForRate, isKnownFrameGrid, frameGridNotice, overlappingPins, PIN_EXPLAINER, PIN_PARTIAL_NOTE,
  partialPinClips, pinAllClipsAction, buildPinAllRequests, rangePinAction, unpinAction,
} from './pinModel';

export function PinControls({ clips, selectedId }: { clips: TimelineClip[]; selectedId: string | null }) {
  const { mode, state, busy: projectBusy, edit, sequenceRate, sequenceRateStatus, sequenceRateError, retrySequenceRate } = useProject();
  const { generationBusy } = useJobs();
  const busy = projectBusy || generationBusy;
  const pins: PinnedRange[] = state?.timeline.pinned_ranges ?? [];
  const [startText, setStartText] = useState('');
  const [endText, setEndText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [batchInFlight, setBatchInFlight] = useState(false);

  useEffect(() => {
    const clip = selectedId !== null ? clips.find((c) => c.clip_id === selectedId) : undefined;
    const range = clip ? clipRange(clip) : null;
    if (range !== null) {
      setStartText(String(range.start));
      setEndText(String(range.end));
    }
  }, [selectedId, clips]);

  const gate = { mode, busy, hasProject: state !== null };
  const grid = gridForRate(sequenceRate);
  const sequenceEnd = clips.reduce((m, c) => Math.max(m, c.sequence_start + c.duration), 0);
  const clipAction = clipPinAction(gate, clips, pins, selectedId);
  const rangeAction = rangePinAction(gate, startText, endText, grid, sequenceEnd);
  const pinAllAction = pinAllClipsAction(gate, clips, pins);
  const overlaps = overlappingPins(pins);
  const partial = partialPinClips(pins, clips);

  const run = async (request: Parameters<typeof edit>[0]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setMessage(null);
    try {
      const ok = await edit(request);
      if (!ok) setMessage('Pin change was not applied; the list shows the current state.');
    } finally {
      inFlight.current = false;
    }
  };

  const handlePinAll = async () => {
    if (pinAllAction.kind !== 'ready' || batchInFlight) return;
    const requests = buildPinAllRequests(clips, pins);
    if (requests.length === 0) return;
    setBatchInFlight(true);
    setMessage(null);
    try {
      let failed = 0;
      for (const req of requests) {
        const ok = await edit(req);
        if (!ok) failed++;
      }
      if (failed > 0) setMessage(`${failed} of ${requests.length} pin changes were not applied; the list shows the current state.`);
    } finally {
      setBatchInFlight(false);
    }
  };

  return (
    <section aria-label="Pinned ranges" style={{ fontSize: '12px', marginBottom: 'var(--space-2)' }}>
      <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="Button"
          disabled={clipAction.kind === 'disabled'}
          aria-disabled={clipAction.kind === 'disabled'}
          title={clipAction.kind === 'ready' ? clipAction.description : clipAction.reason}
          onClick={() => clipAction.kind === 'ready' && void run(clipAction.request)}
        >
          📌 {clipAction.label}
        </button>
        <button
          type="button"
          className="Button"
          disabled={pinAllAction.kind === 'disabled' || batchInFlight}
          aria-disabled={pinAllAction.kind === 'disabled' || batchInFlight}
          title={pinAllAction.kind === 'ready' ? pinAllAction.description : pinAllAction.reason}
          onClick={() => void handlePinAll()}
        >
          📌 {batchInFlight ? 'Pinning…' : pinAllAction.label}
        </button>
        <label>
          Pin frames from{' '}
          <input
            className="StatusMono"
            inputMode="numeric"
            size={6}
            value={startText}
            onChange={(e) => setStartText(e.target.value)}
            disabled={busy || mode === 'demo' || !isKnownFrameGrid(grid)}
          />
        </label>
        <label>
          to{' '}
          <input
            className="StatusMono"
            inputMode="numeric"
            size={6}
            value={endText}
            onChange={(e) => setEndText(e.target.value)}
            disabled={busy || mode === 'demo' || !isKnownFrameGrid(grid)}
          />
        </label>
        <button
          type="button"
          className="Button"
          disabled={startText === '' && endText === ''}
          aria-label="Clear frame inputs"
          title="Clear frame inputs"
          onClick={() => { setStartText(''); setEndText(''); }}
        >
          Clear
        </button>
        <button
          type="button"
          className="Button"
          disabled={rangeAction.kind === 'disabled'}
          aria-disabled={rangeAction.kind === 'disabled'}
          title={rangeAction.kind === 'ready' ? rangeAction.description : rangeAction.reason}
          onClick={() => rangeAction.kind === 'ready' && void run(rangeAction.request)}
        >
          {rangeAction.label}
        </button>
        {mode !== 'demo' && state !== null && !isKnownFrameGrid(grid) && (
          <span role="status" style={{ color: 'var(--color-text-muted)' }}>
            {frameGridNotice(sequenceRateStatus, sequenceRateError)}
          </span>
        )}
        {sequenceRateStatus === 'failed' && (
          <button type="button" className="Button" disabled={busy} onClick={retrySequenceRate}>
            Retry frame rate
          </button>
        )}
        {isKnownFrameGrid(grid) && rangeAction.kind === 'disabled' && (startText !== '' || endText !== '') && (
          <span role="status" style={{ color: 'var(--color-text-muted)' }}>{rangeAction.reason}</span>
        )}
      </div>
      <div style={{ color: 'var(--color-text-muted)', marginTop: '2px' }}>{PIN_EXPLAINER}</div>
      {message && <div role="alert" style={{ color: 'var(--color-danger)' }}>{message}</div>}
      <ul aria-label="Pinned ranges list" style={{ margin: '4px 0', paddingLeft: '16px' }}>
        {pins.length === 0 && <li style={{ color: 'var(--color-text-muted)' }}>No pinned ranges.</li>}
        {pins.map((p, i) => {
          const un = unpinAction(gate, pins, p);
          const label = describePin(p, grid);
          return (
            <li key={`${p.track}:${p.seq.start}:${p.seq.end}`}>
              <span className="StatusMono">📌 {label}</span>
              {overlaps.has(i) && <span> · overlaps another pin</span>}{' '}
              <button
                type="button"
                className="Button"
                disabled={un.kind === 'disabled'}
                aria-disabled={un.kind === 'disabled'}
                aria-label={`Unpin ${label}`}
                title={un.kind === 'ready' ? un.description : un.reason}
                onClick={() => un.kind === 'ready' && void run(un.request)}
              >
                Unpin
              </button>
            </li>
          );
        })}
      </ul>
      {partial.length > 0 && <div style={{ color: 'var(--color-text-muted)' }}>{PIN_PARTIAL_NOTE}</div>}
    </section>
  );
}
