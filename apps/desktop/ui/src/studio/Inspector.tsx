import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import type { EditRequest, TimelineClip } from '../bindings';
import { prepareGain, prepareFade, dedupCommit, FLICKS_PER_SEC } from './inspectorAudioDedup';
import { protectionToggle } from './protectionModel';
import { transitionDurationAction, transitionPresetAction, transitionKindAction, resolveTransitionKind } from './transitionModel';
import type { TransitionPresetKey, TransitionKind } from './transitionModel';
import { TRANSITION_KINDS, TRANSITION_KIND_LABELS } from './transitionModel';
import { formatSeqTime, parseFrameRate, exactTimeToFrame, formatFrameTimecode, frameFlicks } from '../api/time';
import { parseId } from '../api/ids';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
  onImport: () => void;
  disabled: boolean;
}

export function Inspector({ clip, onExport, onQuickAdjust, onImport, disabled }: InspectorProps) {
  const { edit, sequenceRate, state, busy, mode } = useProject();
  const clips = state?.timeline.clips ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
      <h3>Inspector</h3>
      <TimelineSummary clips={clips} sequenceRate={sequenceRate} />
      {clip ? (
        <>
          <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>
            Clip {clip.clip_id.slice(-8)}
          </div>
          <ClipInfoSection clip={clip} sequenceRate={sequenceRate} edit={edit} busy={busy} mode={mode} />
          <TransitionSection clip={clip} sequenceRate={sequenceRate} edit={edit} busy={busy} mode={mode} />
          <AudioSection key={clip.clip_id} clip={clip} edit={edit} />
        </>
      ) : (
        <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
      )}
      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
      <Button onClick={onImport} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
    </div>
  );
}

interface TimelineSummaryProps {
  clips: readonly TimelineClip[];
  sequenceRate: string | null;
}

function TimelineSummary({ clips, sequenceRate }: TimelineSummaryProps) {
  const summary = useMemo(() => {
    if (clips.length === 0) return null;
    const totalDuration = clips.reduce((sum, c) => sum + c.duration, 0);
    const protectedCount = clips.filter((c) => c.protected).length;
    const rate = sequenceRate ? parseFrameRate(sequenceRate) : null;
    const grid = rate ? frameFlicks(rate) : null;
    return { totalDuration, protectedCount, grid };
  }, [clips, sequenceRate]);

  if (!summary || !summary.grid) return null;

  return (
    <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)', lineHeight: '1.6' }}>
      <div style={{ fontWeight: 600, color: 'var(--color-text)', marginBottom: '2px' }}>Timeline</div>
      <div>
        {clips.length} clip{clips.length !== 1 ? 's' : ''}
        {summary.protectedCount > 0 && <> · {summary.protectedCount} protected</>}
      </div>
      <div style={{ fontFamily: 'monospace' }}>
        {formatSeqTime(summary.totalDuration, 705600000, Number(summary.grid))}
      </div>
      {sequenceRate && <div>{sequenceRate.replace('/', '∶')} fps</div>}
    </div>
  );
}

interface ClipInfoSectionProps {
  clip: TimelineClip;
  sequenceRate: string | null;
  edit: (request: EditRequest) => Promise<boolean>;
  busy: boolean;
  mode: 'native' | 'demo';
}

function ClipInfoSection({ clip, sequenceRate, edit, busy, mode }: ClipInfoSectionProps) {
  const rate = useMemo(() => (sequenceRate ? parseFrameRate(sequenceRate) : null), [sequenceRate]);
  const grid = useMemo(() => (rate ? frameFlicks(rate) : null), [rate]);
  const toggle = useMemo(() => protectionToggle({ clips: [clip], selectedId: clip.clip_id, mode, busy }), [clip, mode, busy]);

  const durationLabel = useMemo(() => {
    if (!grid) return '—';
    return formatSeqTime(clip.duration, 705600000, Number(grid));
  }, [clip.duration, grid]);

  const seqStartLabel = useMemo(() => {
    if (!grid) return '—';
    return formatSeqTime(clip.sequence_start, 705600000, Number(grid));
  }, [clip.sequence_start, grid]);

  const seqEndLabel = useMemo(() => {
    if (!grid) return '—';
    return formatSeqTime(clip.sequence_start + clip.duration, 705600000, Number(grid));
  }, [clip.sequence_start, clip.duration, grid]);

  const sourceInLabel = useMemo(() => {
    if (!rate) return '—';
    const frame = exactTimeToFrame(clip.source_in, rate);
    return formatFrameTimecode(frame, rate);
  }, [clip.source_in, rate]);

  const sourceOutLabel = useMemo(() => {
    if (!rate) return '—';
    const frame = exactTimeToFrame(clip.source_out, rate);
    return formatFrameTimecode(frame, rate);
  }, [clip.source_out, rate]);

  const mediaIdDisplay = useMemo(() => {
    const parsed = parseId(clip.media_id);
    return parsed ? `${parsed.prefix}_${parsed.value.toString(16).padStart(16, '0')}` : clip.media_id;
  }, [clip.media_id]);

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Clip Info</h4>

      <div style={{ fontSize: '11px', lineHeight: '1.6' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Duration:</span>
          <span>{durationLabel}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Sequence:</span>
          <span>{seqStartLabel} → {seqEndLabel}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Source In:</span>
          <span>{sourceInLabel}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Source Out:</span>
          <span>{sourceOutLabel}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Media ID:</span>
          <span style={{ fontFamily: 'monospace', fontSize: '10px' }}>{mediaIdDisplay}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Protected:</span>
          <button
            type="button"
            onClick={() => toggle.kind === 'ready' && void edit(toggle.request)}
            disabled={toggle.kind === 'disabled'}
            aria-label={`${toggle.label} clip`}
            aria-disabled={toggle.kind === 'disabled'}
            title={toggle.kind === 'ready' ? toggle.description : toggle.reason}
            style={{
              background: 'none',
              border: '1px solid var(--color-border)',
              borderRadius: '3px',
              color: toggle.kind === 'ready' && toggle.request.type === 'set_protected' && toggle.request.protected ? 'var(--color-primary)' : 'var(--color-text-muted)',
              cursor: toggle.kind === 'disabled' ? 'not-allowed' : 'pointer',
              fontSize: '11px',
              padding: '1px 6px',
              opacity: toggle.kind === 'disabled' ? 0.6 : 1,
            }}
          >
            {toggle.kind === 'ready' && toggle.request.type === 'set_protected' && toggle.request.protected ? '🔒 ' : '🔓 '}
            {toggle.label}
          </button>
        </div>
      </div>
    </div>
  );
}

interface TransitionSectionProps {
  clip: TimelineClip;
  sequenceRate: string | null;
  edit: (request: EditRequest) => Promise<boolean>;
  busy: boolean;
  mode: 'native' | 'demo';
}

const TRANSITION_PRESET_KEYS: TransitionPresetKey[] = ['NONE', 'FADE_SHORT', 'FADE_MEDIUM', 'FADE_LONG'];

function TransitionSection({ clip, sequenceRate, edit, busy, mode }: TransitionSectionProps) {
  const fps = useMemo(() => {
    const rate = sequenceRate ? parseFrameRate(sequenceRate) : null;
    if (!rate) return 24;
    return rate.den > 0n ? Number(rate.num) / Number(rate.den) : 24;
  }, [sequenceRate]);

  const currentFrames = clip.transition_in_frames;
  const currentSeconds = currentFrames / fps;
  const currentKind = resolveTransitionKind(clip);

  const [inFlight, setInFlight] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(currentSeconds.toFixed(3));

  useEffect(() => {
    setDurationSeconds(currentSeconds.toFixed(3));
  }, [clip.clip_id, currentFrames, currentSeconds]);

  const applyPreset = async (preset: TransitionPresetKey) => {
    const action = transitionPresetAction({ clip, preset, fps, mode, busy });
    if (action.kind !== 'ready' || inFlight) return;
    setInFlight(true);
    try {
      await edit(action.request);
    } finally {
      setInFlight(false);
    }
  };

  const applyKind = async (kind: TransitionKind) => {
    const action = transitionKindAction({ clip, kind, fps, mode, busy });
    if (action.kind !== 'ready' || inFlight) return;
    setInFlight(true);
    try {
      await edit(action.request);
    } finally {
      setInFlight(false);
    }
  };

  const parsedDuration = durationSeconds.trim() === '' ? Number.NaN : Number(durationSeconds);
  const durationAction = transitionDurationAction({ clip, seconds: parsedDuration, fps, mode, busy });
  const applyDuration = async () => {
    if (durationAction.kind !== 'ready' || inFlight) return;
    setInFlight(true);
    try {
      await edit(durationAction.request);
    } finally {
      setInFlight(false);
    }
  };

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Transition</h4>
      <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>
        {TRANSITION_KIND_LABELS[currentKind]} · Current: {currentFrames} frames ({currentSeconds.toFixed(2)}s)
      </div>
      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: 'var(--space-2)' }}>
        {TRANSITION_KINDS.map((kind) => {
          const isActive = kind === currentKind;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => void applyKind(kind)}
              disabled={mode === 'demo' || busy || inFlight}
              aria-label={`${TRANSITION_KIND_LABELS[kind]} transition style`}
              aria-disabled={mode === 'demo' || busy || inFlight}
              title={`Apply ${TRANSITION_KIND_LABELS[kind].toLowerCase()} transition style`}
              style={{
                background: isActive ? 'var(--color-primary)' : 'none',
                color: isActive ? 'white' : 'var(--color-text)',
                border: '1px solid var(--color-border)',
                borderRadius: '3px',
                fontSize: '11px',
                padding: '2px 8px',
                cursor: mode === 'demo' || busy || inFlight ? 'not-allowed' : 'pointer',
                opacity: mode === 'demo' || busy || inFlight ? 0.6 : 1,
              }}
            >
              {TRANSITION_KIND_LABELS[kind]}
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
        {TRANSITION_PRESET_KEYS.map((preset) => {
          const action = transitionPresetAction({ clip, preset, fps, mode, busy });
          const isActive = action.kind === 'ready' && action.frames === currentFrames;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => void applyPreset(preset)}
              disabled={action.kind === 'disabled' || inFlight}
              aria-label={`${action.label} transition duration`}
              aria-disabled={action.kind === 'disabled' || inFlight}
              title={action.kind === 'ready' ? action.description : action.reason}
              style={{
                background: isActive ? 'var(--color-primary)' : 'none',
                color: isActive ? 'white' : 'var(--color-text)',
                border: '1px solid var(--color-border)',
                borderRadius: '3px',
                fontSize: '11px',
                padding: '2px 8px',
                cursor: action.kind === 'disabled' || inFlight ? 'not-allowed' : 'pointer',
                opacity: action.kind === 'disabled' || inFlight ? 0.6 : 1,
              }}
            >
              {action.label}
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: 'var(--space-2)' }}>
        <label htmlFor="inspector-transition-duration" style={{ fontSize: '11px' }}>Duration (seconds)</label>
        <input
          id="inspector-transition-duration"
          type="number"
          min="0"
          step="0.01"
          value={durationSeconds}
          onChange={(event) => setDurationSeconds(event.target.value)}
          disabled={mode === 'demo' || busy || inFlight}
          aria-label="Custom transition duration in seconds"
          style={{ width: '72px', fontSize: '11px' }}
        />
        <button
          type="button"
          onClick={() => void applyDuration()}
          disabled={durationAction.kind === 'disabled' || inFlight}
          title={durationAction.kind === 'ready' ? durationAction.description : durationAction.reason}
          style={{ fontSize: '11px', padding: '2px 8px' }}
        >
          Apply
        </button>
      </div>
      <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '4px' }}>
        Duration rounds to frames and may be shortened to fit the clips. Native preview and export use the same transition; browser demo preview is unavailable.
      </div>
    </div>
  );
}

interface AudioSectionProps {
  clip: TimelineClip;
  edit: (request: EditRequest) => Promise<boolean>;
}

function AudioSection({ clip, edit }: AudioSectionProps) {
  const [gainValue, setGainValue] = useState(clip.audio_gain_db);
  const editing = useRef(false);

  // Text buffer state for number inputs. While focused, the input shows
  // whatever the user types (including intermediate "-" or "."); the
  // committed numeric value is only updated on blur or Enter.
  const [gainText, setGainText] = useState(clip.audio_gain_db.toFixed(1));
  const [fadeInText, setFadeInText] = useState((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(6));
  const [fadeOutText, setFadeOutText] = useState((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(6));
  const [fadeInValue, setFadeInValue] = useState(clip.audio_fade_in / FLICKS_PER_SEC);
  const [fadeOutValue, setFadeOutValue] = useState(clip.audio_fade_out / FLICKS_PER_SEC);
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
  const queue = useRef<EditRequest[]>([]);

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
        // Always pop the head request whether it succeeded or failed.
        // A rejected edit (e.g. fade exceeding half-duration) is discarded
        // so later valid edits can proceed without waiting for Retry.
        queue.current.shift();
        if (!ok) {
          // Reset dedup tracking to the clip's authoritative values so the
          // next user edit is compared against the last known good state.
          lastCommittedGain.current = clip.audio_gain_db;
          lastCommittedFadeIn.current = clip.audio_fade_in;
          lastCommittedFadeOut.current = clip.audio_fade_out;
          continue;
        }
      }
    } finally {
      inFlight.current = false;
    }
  }, [edit, clip]);

  const applyAudioEdit = useCallback(async (request: EditRequest) => {
    queue.current.push(request);
    await drainQueue();
  }, [drainQueue]);

  // Sync local state and dedup tracking when the clip's authoritative values change externally.
  useEffect(() => {
    if (editing.current) return;
    setGainValue(clip.audio_gain_db);
    lastCommittedGain.current = clip.audio_gain_db;
    lastCommittedFadeIn.current = clip.audio_fade_in;
    lastCommittedFadeOut.current = clip.audio_fade_out;
    // Also sync text buffers when not focused.
    if (!gainFocused.current) setGainText(clip.audio_gain_db.toFixed(1));
    if (!fadeInFocused.current) {
      setFadeInText((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(6));
      setFadeInValue(clip.audio_fade_in / FLICKS_PER_SEC);
    }
    if (!fadeOutFocused.current) {
      setFadeOutText((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(6));
      setFadeOutValue(clip.audio_fade_out / FLICKS_PER_SEC);
    }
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

  const commitFadeInFromText = () => {
    const parsed = parseFloat(fadeInText);
    const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : clip.audio_fade_in / FLICKS_PER_SEC;
    const aligned = prepareFade(safe, halfDurationSec);
    setFadeInText((aligned / FLICKS_PER_SEC).toFixed(6));
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeIn.current);
    if (value !== null) {
      lastCommittedFadeIn.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_in', clip_id: clip.clip_id, duration: value });
    }
  };

  const commitFadeOutFromText = () => {
    const parsed = parseFloat(fadeOutText);
    const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : clip.audio_fade_out / FLICKS_PER_SEC;
    const aligned = prepareFade(safe, halfDurationSec);
    setFadeOutText((aligned / FLICKS_PER_SEC).toFixed(6));
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeOut.current);
    if (value !== null) {
      lastCommittedFadeOut.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_out', clip_id: clip.clip_id, duration: value });
    }
  };

  const handleFadeInSliderChange = (newVal: number) => {
    const safe = Number.isFinite(newVal) ? Math.max(0, newVal) : 0;
    setFadeInValue(safe);
    setFadeInText(safe.toFixed(6));
  };

  const handleFadeOutSliderChange = (newVal: number) => {
    const safe = Number.isFinite(newVal) ? Math.max(0, newVal) : 0;
    setFadeOutValue(safe);
    setFadeOutText(safe.toFixed(6));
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
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <input
            type="range"
            min={0}
            max={halfDurationSec}
            step={0.01}
            value={fadeInValue}
            onChange={(e) => handleFadeInSliderChange(parseFloat(e.target.value))}
            onMouseUp={commitFadeInFromText}
            onKeyUp={commitFadeInFromText}
            onBlur={commitFadeInFromText}
            style={{ flex: 1 }}
          />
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
        </div>
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeInSec.toFixed(6)}s
        </div>
      </div>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Fade-out (seconds)
        </label>
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <input
            type="range"
            min={0}
            max={halfDurationSec}
            step={0.01}
            value={fadeOutValue}
            onChange={(e) => handleFadeOutSliderChange(parseFloat(e.target.value))}
            onMouseUp={commitFadeOutFromText}
            onKeyUp={commitFadeOutFromText}
            onBlur={commitFadeOutFromText}
            style={{ flex: 1 }}
          />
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
        </div>
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeOutSec.toFixed(6)}s
        </div>
      </div>
    </div>
  );
}
