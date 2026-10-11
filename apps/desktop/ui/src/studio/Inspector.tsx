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

  // Text buffer state for number inputs. While focused, the input shows
  // whatever the user types (including intermediate "-" or "."); the
  // committed numeric value is only updated on blur or Enter.
  const [gainText, setGainText] = useState(clip.audio_gain_db.toFixed(1));
  const [fadeInText, setFadeInText] = useState((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(3));
  const [fadeOutText, setFadeOutText] = useState((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(3));
  const gainFocused = useRef(false);
  const fadeInFocused = useRef(false);
  const fadeOutFocused = useRef(false);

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
          // Pop the failed request so Retry doesn't re-send the same
          // invalid value (e.g. fade exceeding half-duration). The UI
          // sync effect will reset controls to the last good value.
          queue.current.shift();
          blocked.current = true;
          setQueueError('Audio edit rejected. Values reset to last valid.');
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
    // Reset controls to the clip's authoritative values (the last good state).
    setGainValue(clip.audio_gain_db);
    setGainText(clip.audio_gain_db.toFixed(1));
    setFadeInValue(clip.audio_fade_in / FLICKS_PER_SEC);
    setFadeInText((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(3));
    setFadeOutValue(clip.audio_fade_out / FLICKS_PER_SEC);
    setFadeOutText((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(3));
    lastCommittedGain.current = clip.audio_gain_db;
    lastCommittedFadeIn.current = clip.audio_fade_in;
    lastCommittedFadeOut.current = clip.audio_fade_out;
    await drainQueue();
  }, [drainQueue, clip]);

  // Sync local state and dedup tracking when the clip's authoritative values change externally.
  useEffect(() => {
    if (editing.current) return;
    setGainValue(clip.audio_gain_db);
    setFadeInValue(clip.audio_fade_in / FLICKS_PER_SEC);
    setFadeOutValue(clip.audio_fade_out / FLICKS_PER_SEC);
    lastCommittedGain.current = clip.audio_gain_db;
    lastCommittedFadeIn.current = clip.audio_fade_in;
    lastCommittedFadeOut.current = clip.audio_fade_out;
    // Also sync text buffers when not focused.
    if (!gainFocused.current) setGainText(clip.audio_gain_db.toFixed(1));
    if (!fadeInFocused.current) setFadeInText((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(3));
    if (!fadeOutFocused.current) setFadeOutText((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(3));
  }, [clip.clip_id, clip.audio_gain_db, clip.audio_fade_in, clip.audio_fade_out]);

  const gainDb = clip.audio_gain_db;
  const fadeInSec = clip.audio_fade_in / FLICKS_PER_SEC;
  const fadeOutSec = clip.audio_fade_out / FLICKS_PER_SEC;
  // Duration-aware cap: fades must not exceed half the clip duration.
  const clipDurationSec = clip.duration / FLICKS_PER_SEC;
  const halfDurationSec = clipDurationSec / 2;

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
      void applyAudioEdit({ type: 'set_audio_gain', clip_id: clip.clip_id, gain_db: value });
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
      void applyAudioEdit({ type: 'set_audio_gain', clip_id: clip.clip_id, gain_db: value });
    }
  };

  const handleFadeInChange = (newFadeIn: number) => {
    editing.current = true;
    setFadeInValue(Number.isFinite(newFadeIn) ? Math.max(0, newFadeIn) : 0);
  };

  const commitFadeIn = () => {
    const aligned = prepareFade(fadeInValue, halfDurationSec);
    setFadeInValue(aligned / FLICKS_PER_SEC);
    setFadeInText((aligned / FLICKS_PER_SEC).toFixed(3));
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeIn.current);
    if (value !== null) {
      lastCommittedFadeIn.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_in', clip_id: clip.clip_id, duration: value });
    }
  };

  const commitFadeInFromText = () => {
    const parsed = parseFloat(fadeInText);
    const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : fadeInValue;
    const aligned = prepareFade(safe, halfDurationSec);
    setFadeInValue(aligned / FLICKS_PER_SEC);
    setFadeInText((aligned / FLICKS_PER_SEC).toFixed(3));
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
    const aligned = prepareFade(fadeOutValue, halfDurationSec);
    setFadeOutValue(aligned / FLICKS_PER_SEC);
    setFadeOutText((aligned / FLICKS_PER_SEC).toFixed(3));
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeOut.current);
    if (value !== null) {
      lastCommittedFadeOut.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_out', clip_id: clip.clip_id, duration: value });
    }
  };

  const commitFadeOutFromText = () => {
    const parsed = parseFloat(fadeOutText);
    const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : fadeOutValue;
    const aligned = prepareFade(safe, halfDurationSec);
    setFadeOutValue(aligned / FLICKS_PER_SEC);
    setFadeOutText((aligned / FLICKS_PER_SEC).toFixed(3));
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
      (e.target as HTMLInputElement).blur();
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
            onChange={(e) => handleGainSliderChange(parseFloat(e.target.value))}
            onMouseUp={commitGain}
            onKeyUp={commitGain}
            onBlur={commitGain}
            style={{ flex: 1 }}
          />
          <input
            type="text"
            inputMode="decimal"
            value={gainText}
            onChange={(e) => setGainText(e.target.value)}
            onFocus={() => { gainFocused.current = true; }}
            onBlur={() => { gainFocused.current = false; commitGainFromText(); }}
            onKeyDown={(e) => handleKeyDown(e, commitGainFromText)}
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
          type="text"
          inputMode="decimal"
          value={fadeInText}
          onChange={(e) => setFadeInText(e.target.value)}
          onFocus={() => { fadeInFocused.current = true; }}
          onBlur={() => { fadeInFocused.current = false; commitFadeInFromText(); }}
          onKeyDown={(e) => handleKeyDown(e, commitFadeInFromText)}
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
          type="text"
          inputMode="decimal"
          value={fadeOutText}
          onChange={(e) => setFadeOutText(e.target.value)}
          onFocus={() => { fadeOutFocused.current = true; }}
          onBlur={() => { fadeOutFocused.current = false; commitFadeOutFromText(); }}
          onKeyDown={(e) => handleKeyDown(e, commitFadeOutFromText)}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeOutSec.toFixed(3)}s
        </div>
      </div>
    </div>
  );
}
