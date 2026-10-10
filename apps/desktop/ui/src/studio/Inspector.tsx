import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import type { EditRequest, TimelineClip } from '../bindings';
import { prepareGain, prepareFade, dedupCommit, FLICKS_PER_SEC } from './inspectorAudioDedup';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
  onImport: () => void;
  disabled: boolean;
}

export function Inspector({ clip, onExport, onQuickAdjust, onImport, disabled }: InspectorProps) {
  const { edit } = useProject();

  if (!clip) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <h3>Inspector</h3>
        <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
        <div style={{ flex: 1 }} />
        <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
        <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
        <Button onClick={onImport} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
      <h3>Inspector</h3>
      <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>
        Clip {clip.clip_id.slice(-8)}
      </div>

      <AudioSection
        key={clip.clip_id}
        clip={clip}
        edit={edit}
      />

      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
      <Button onClick={onImport} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
    </div>
  );
}

interface AudioSectionProps {
  clip: TimelineClip;
  edit: (request: EditRequest) => Promise<boolean>;
}

function AudioSection({ clip, edit }: AudioSectionProps) {
  const [gainValue, setGainValue] = useState(clip.audio_gain_db);
  const [fadeInValue, setFadeInValue] = useState(clip.audio_fade_in / FLICKS_PER_SEC);
  const [fadeOutValue, setFadeOutValue] = useState(clip.audio_fade_out / FLICKS_PER_SEC);
  const editing = useRef(false);

  // Track last committed values to suppress duplicate submissions from
  // rapid mouseup/blur/keyup events while the clip hasn't changed.
  const lastCommittedGain = useRef(clip.audio_gain_db);
  const lastCommittedFadeIn = useRef(clip.audio_fade_in);
  const lastCommittedFadeOut = useRef(clip.audio_fade_out);

  // Queue state lives here (keyed by clip_id) so it resets on clip change.
  const inFlight = useRef(false);
  const blocked = useRef(false);
  const queue = useRef<EditRequest[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);

  const drainQueue = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      while (queue.current.length > 0) {
        const next = queue.current[0];
        let ok = false;
        try {
          ok = await edit(next);
        } catch {
          ok = false;
        }
        if (!ok) {
          blocked.current = true;
          setQueueError('Audio edit failed. Retry to try again.');
          return;
        }
        queue.current.shift();
        setQueueError(null);
      }
    } finally {
      inFlight.current = false;
    }
  }, [edit]);

  const applyAudioEdit = useCallback(async (request: EditRequest) => {
    queue.current.push(request);
    if (!blocked.current) {
      await drainQueue();
    }
  }, [drainQueue]);

  const retryQueue = useCallback(async () => {
    blocked.current = false;
    setQueueError(null);
    await drainQueue();
  }, [drainQueue]);

  // Sync local state and dedup tracking when the clip's authoritative values change externally.
  useEffect(() => {
    if (editing.current) return;
    setGainValue(clip.audio_gain_db);
    setFadeInValue(clip.audio_fade_in / FLICKS_PER_SEC);
    setFadeOutValue(clip.audio_fade_out / FLICKS_PER_SEC);
    lastCommittedGain.current = clip.audio_gain_db;
    lastCommittedFadeIn.current = clip.audio_fade_in;
    lastCommittedFadeOut.current = clip.audio_fade_out;
  }, [clip.clip_id, clip.audio_gain_db, clip.audio_fade_in, clip.audio_fade_out]);

  const gainDb = clip.audio_gain_db;
  const fadeInSec = clip.audio_fade_in / FLICKS_PER_SEC;
  const fadeOutSec = clip.audio_fade_out / FLICKS_PER_SEC;

  const handleGainChange = (newGain: number) => {
    editing.current = true;
    setGainValue(Number.isFinite(newGain) ? newGain : 0);
  };

  const commitGain = () => {
    const rounded = prepareGain(gainValue);
    setGainValue(rounded);
    editing.current = false;
    const value = dedupCommit(rounded, lastCommittedGain.current);
    if (value !== null) {
      lastCommittedGain.current = value;
      void applyAudioEdit({ type: 'set_audio_gain', clip_id: clip.clip_id, gain_db: value });
    }
  };

  const handleFadeInChange = (newFadeIn: number) => {
    editing.current = true;
    setFadeInValue(Number.isFinite(newFadeIn) ? Math.max(0, newFadeIn) : 0);
  };

  const commitFadeIn = () => {
    const aligned = prepareFade(fadeInValue);
    setFadeInValue(aligned / FLICKS_PER_SEC);
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeIn.current);
    if (value !== null) {
      lastCommittedFadeIn.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_in', clip_id: clip.clip_id, duration: value });
    }
  };

  const handleFadeOutChange = (newFadeOut: number) => {
    editing.current = true;
    setFadeOutValue(Number.isFinite(newFadeOut) ? Math.max(0, newFadeOut) : 0);
  };

  const commitFadeOut = () => {
    const aligned = prepareFade(fadeOutValue);
    setFadeOutValue(aligned / FLICKS_PER_SEC);
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeOut.current);
    if (value !== null) {
      lastCommittedFadeOut.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_out', clip_id: clip.clip_id, duration: value });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, commit: () => void) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    }
  };

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Audio</h4>

      {queueError && (
        <div style={{
          marginBottom: 'var(--space-2)',
          padding: '6px 8px',
          backgroundColor: 'var(--color-danger-bg, #fef2f2)',
          border: '1px solid var(--color-danger, #dc2626)',
          borderRadius: '4px',
          fontSize: '11px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
        }}>
          <span style={{ color: 'var(--color-danger, #dc2626)' }}>{queueError}</span>
          <Button onClick={() => void retryQueue()} style={{ fontSize: '11px', padding: '2px 8px' }}>
            Retry
          </Button>
        </div>
      )}

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Gain (dB)
        </label>
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <input
            type="range"
            min={-60}
            max={12}
            step={0.1}
            value={gainValue}
            onChange={(e) => handleGainChange(parseFloat(e.target.value))}
            onMouseUp={commitGain}
            onKeyUp={commitGain}
            onBlur={commitGain}
            style={{ flex: 1 }}
          />
          <input
            type="number"
            min={-60}
            max={12}
            step={0.1}
            value={gainValue}
            onChange={(e) => handleGainChange(parseFloat(e.target.value) || 0)}
            onBlur={commitGain}
            onKeyDown={(e) => handleKeyDown(e, commitGain)}
            style={{ width: '60px', fontSize: '11px' }}
          />
        </div>
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {gainDb.toFixed(1)} dB
        </div>
      </div>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Fade-in (seconds)
        </label>
        <input
          type="number"
          min={0}
          step={0.001}
          value={fadeInValue}
          onChange={(e) => handleFadeInChange(parseFloat(e.target.value) || 0)}
          onBlur={commitFadeIn}
          onKeyDown={(e) => handleKeyDown(e, commitFadeIn)}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeInSec.toFixed(3)}s
        </div>
      </div>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Fade-out (seconds)
        </label>
        <input
          type="number"
          min={0}
          step={0.001}
          value={fadeOutValue}
          onChange={(e) => handleFadeOutChange(parseFloat(e.target.value) || 0)}
          onBlur={commitFadeOut}
          onKeyDown={(e) => handleKeyDown(e, commitFadeOut)}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeOutSec.toFixed(3)}s
        </div>
      </div>
    </div>
  );
}
