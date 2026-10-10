import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import type { EditRequest, TimelineClip } from '../bindings';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
  onImport: () => void;
  disabled: boolean;
}

export function Inspector({ clip, onExport, onQuickAdjust, onImport, disabled }: InspectorProps) {
  const { edit, state } = useProject();
  const revision = state?.revision.revision ?? '0';
  const inFlight = useRef(false);
  const blocked = useRef(false);
  const queue = useRef<EditRequest[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);

  const drainQueue = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      while (queue.current.length > 0) {
        // Peek at the head; only remove after successful edit.
        const next = queue.current[0];
        let ok = false;
        try {
          ok = await edit(next);
        } catch {
          // edit() rejected its Promise — treat same as returning false.
          ok = false;
        }
        if (!ok) {
          // Retain the failed request at the head plus all successors.
          // Enter blocked state: new arrivals will append but not drain.
          blocked.current = true;
          setQueueError('Audio edit failed. Retry to try again.');
          return;
        }
        // Success: remove the head and clear any previous error.
        queue.current.shift();
        setQueueError(null);
      }
    } finally {
      inFlight.current = false;
    }
  }, [edit]);

  const applyAudioEdit = useCallback(async (request: EditRequest) => {
    queue.current.push(request);
    // Only drain if not blocked. Blocked queue waits for explicit Retry.
    if (!blocked.current) {
      await drainQueue();
    }
  }, [drainQueue]);

  const retryQueue = useCallback(async () => {
    // Clear blocked state and resume FIFO drain from the retained head.
    blocked.current = false;
    setQueueError(null);
    await drainQueue();
  }, [drainQueue]);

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
        revision={revision}
        onApply={applyAudioEdit}
        queueError={queueError}
        onRetry={retryQueue}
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
  revision: string;
  onApply: (request: EditRequest) => Promise<void>;
  queueError: string | null;
  onRetry: () => Promise<void>;
}

function AudioSection({ clip, onApply, queueError, onRetry }: AudioSectionProps) {
  const [gainValue, setGainValue] = useState(clip.audio_gain_db);
  const [fadeInValue, setFadeInValue] = useState(clip.audio_fade_in / 705_600_000);
  const [fadeOutValue, setFadeOutValue] = useState(clip.audio_fade_out / 705_600_000);
  const editing = useRef(false);

  // Sync local state when the clip's authoritative values change externally
  // (undo/redo, batch edit) and the user is not actively editing.
  useEffect(() => {
    if (editing.current) return;
    setGainValue(clip.audio_gain_db);
    setFadeInValue(clip.audio_fade_in / 705_600_000);
    setFadeOutValue(clip.audio_fade_out / 705_600_000);
  }, [clip.audio_gain_db, clip.audio_fade_in, clip.audio_fade_out]);

  const gainDb = clip.audio_gain_db;
  const fadeInSec = clip.audio_fade_in / 705_600_000;
  const fadeOutSec = clip.audio_fade_out / 705_600_000;

  const handleGainChange = (newGain: number) => {
    editing.current = true;
    setGainValue(newGain);
  };

  const handleGainCommit = () => {
    const clamped = Math.max(-60, Math.min(12, gainValue));
    const rounded = Math.round(clamped * 10) / 10;
    setGainValue(rounded);
    editing.current = false;
    if (rounded !== clip.audio_gain_db) {
      void onApply({ type: 'set_audio_gain', clip_id: clip.clip_id, gain_db: rounded });
    }
  };

  const handleFadeInChange = (newFadeIn: number) => {
    editing.current = true;
    setFadeInValue(newFadeIn);
  };

  const handleFadeInCommit = () => {
    const flicks = Math.round(fadeInValue * 705_600_000);
    const aligned = Math.round(flicks / 14700) * 14700;
    setFadeInValue(aligned / 705_600_000);
    editing.current = false;
    if (aligned !== clip.audio_fade_in) {
      void onApply({ type: 'set_audio_fade_in', clip_id: clip.clip_id, duration: aligned });
    }
  };

  const handleFadeOutChange = (newFadeOut: number) => {
    editing.current = true;
    setFadeOutValue(newFadeOut);
  };

  const handleFadeOutCommit = () => {
    const flicks = Math.round(fadeOutValue * 705_600_000);
    const aligned = Math.round(flicks / 14700) * 14700;
    setFadeOutValue(aligned / 705_600_000);
    editing.current = false;
    if (aligned !== clip.audio_fade_out) {
      void onApply({ type: 'set_audio_fade_out', clip_id: clip.clip_id, duration: aligned });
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
          <Button onClick={() => void onRetry()} style={{ fontSize: '11px', padding: '2px 8px' }}>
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
            onMouseUp={handleGainCommit}
            onKeyUp={handleGainCommit}
            style={{ flex: 1 }}
          />
          <input
            type="number"
            min={-60}
            max={12}
            step={0.1}
            value={gainValue}
            onChange={(e) => handleGainChange(parseFloat(e.target.value) || 0)}
            onBlur={handleGainCommit}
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
          onBlur={handleFadeInCommit}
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
          onBlur={handleFadeOutCommit}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeOutSec.toFixed(3)}s
        </div>
      </div>
    </div>
  );
}
