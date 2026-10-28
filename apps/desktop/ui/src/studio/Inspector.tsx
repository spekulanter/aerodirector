import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import type { EditRequest, TimelineClip } from '../bindings';
import { prepareGain, dedupCommit, setAudioGainRequest, GAIN_MIN, GAIN_MAX } from './inspectorAudioDedup';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
}

export function Inspector({ clip, onExport, onQuickAdjust }: InspectorProps) {
  const { edit, busy } = useProject();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
      <h3>Inspector</h3>
      {clip ? (
        <AudioGainSection clip={clip} edit={edit} busy={busy} />
      ) : (
        <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
      )}
      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
    </div>
  );
}

interface AudioGainSectionProps {
  clip: TimelineClip;
  edit: (requests: EditRequest | EditRequest[]) => Promise<boolean>;
  busy: boolean;
}

function AudioGainSection({ clip, edit, busy }: AudioGainSectionProps) {
  const [gainValue, setGainValue] = useState(clip.audio_gain_db);
  const [gainText, setGainText] = useState(clip.audio_gain_db.toFixed(1));
  const editing = useRef(false);
  const gainFocused = useRef(false);
  const lastCommittedGain = useRef(clip.audio_gain_db);
  const inFlight = useRef(false);
  const queue = useRef<EditRequest[]>([]);

  const drainQueue = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      while (queue.current.length > 0) {
        const next = queue.current[0];
        queue.current.shift();
        try {
          await edit(next);
        } catch {
          lastCommittedGain.current = clip.audio_gain_db;
        }
      }
    } finally {
      inFlight.current = false;
    }
  }, [edit, clip.audio_gain_db]);

  const applyAudioEdit = useCallback(async (request: EditRequest) => {
    queue.current.push(request);
    await drainQueue();
  }, [drainQueue]);

  useEffect(() => {
    if (editing.current) return;
    setGainValue(clip.audio_gain_db);
    lastCommittedGain.current = clip.audio_gain_db;
    if (!gainFocused.current) setGainText(clip.audio_gain_db.toFixed(1));
  }, [clip.clip_id, clip.audio_gain_db]);

  const handleGainSliderChange = (newGain: number) => {
    editing.current = true;
    const safe = Number.isFinite(newGain) ? newGain : 0;
    setGainValue(safe);
    setGainText(safe.toFixed(1));
  };

  const commitGain = () => {
    const rounded = prepareGain(gainValue);
    setGainValue(rounded);
    setGainText(rounded.toFixed(1));
    editing.current = false;
    const value = dedupCommit(rounded, lastCommittedGain.current);
    if (value !== null) {
      lastCommittedGain.current = value;
      void applyAudioEdit(setAudioGainRequest(clip.clip_id, value));
    }
  };

  const commitGainFromText = () => {
    const parsed = parseFloat(gainText);
    const rounded = prepareGain(Number.isFinite(parsed) ? parsed : gainValue);
    setGainValue(rounded);
    setGainText(rounded.toFixed(1));
    editing.current = false;
    const value = dedupCommit(rounded, lastCommittedGain.current);
    if (value !== null) {
      lastCommittedGain.current = value;
      void applyAudioEdit(setAudioGainRequest(clip.clip_id, value));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      commitGainFromText();
    }
  };

  const gainDb = clip.audio_gain_db;

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Audio</h4>
      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Gain (dB)
        </label>
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <input
            type="range"
            min={GAIN_MIN}
            max={GAIN_MAX}
            step={0.1}
            value={gainValue}
            onChange={(e) => handleGainSliderChange(parseFloat(e.target.value))}
            onMouseUp={commitGain}
            onKeyUp={commitGain}
            onBlur={commitGain}
            disabled={busy}
            aria-label="Audio gain in decibels"
            style={{ flex: 1 }}
          />
          <input
            type="text"
            inputMode="decimal"
            value={gainText}
            onChange={(e) => setGainText(e.target.value)}
            onFocus={() => { gainFocused.current = true; }}
            onBlur={() => { gainFocused.current = false; commitGainFromText(); }}
            onKeyDown={handleKeyDown}
            disabled={busy}
            aria-label="Audio gain value in decibels"
            style={{ width: '60px', fontSize: '11px' }}
          />
        </div>
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {gainDb.toFixed(1)} dB
        </div>
      </div>
    </div>
  );
}
