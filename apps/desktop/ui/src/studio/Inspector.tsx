import { LOOKS } from './lookModel';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import type { CreativeLook, EditRequest, MediaDescriptor, TimelineClip } from '../bindings';
import { prepareGain, prepareFade, dedupCommit, FLICKS_PER_SEC } from './inspectorAudioDedup';
import { protectionToggle } from './protectionModel';
import { prepareTransitionFrames, dedupTransitionCommit, transitionRecoveryValue } from './transitionModel';
import {
  transitionDurationAction,
  transitionPresetAction,
  transitionKindAction,
  resolveTransitionKind,
  TRANSITION_KINDS,
  TRANSITION_KIND_LABELS,
} from './transitionPresetModel';
import type { TransitionPresetKey, TransitionKind } from './transitionPresetModel';
import { formatSeqTime, parseFrameRate, exactTimeToFrame, formatFrameTimecode, frameFlicks } from '../api/time';
import { parseId } from '../api/ids';
import { formatSequenceRateDisplay, formatTotalDuration, computeTimelineDurationFlicks } from './timelineSummary.ts';
import { extractFilename, findMediaById } from './inspectorSourceLookup';
import { useJobs } from '../project/jobStore';
import { muteToggle } from './muteModel';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
  onOneTap: () => void;
  onImport: () => void;
  disabled: boolean;
}

export function Inspector({ clip, onExport, onQuickAdjust, onOneTap, onImport, disabled }: InspectorProps) {
  const { edit, sequenceRate, state, busy: projectBusy, mode } = useProject();
  const { generationBusy } = useJobs();
  const busy = projectBusy || generationBusy;
  const clips = state?.timeline.clips ?? [];
  const selectedId = clip?.clip_id ?? null;
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyGenRef = useRef(0);
  const mountedRef = useRef(true);

  // Commit-phase synchronous invalidation — useLayoutEffect runs after DOM
  // commit but before paint and before promise continuations (microtasks).
  // Only fires for committed renders, not abandoned ones. This closes the
  // window where a pending promise could resolve after a selection change
  // but before passive effects flush.
  useLayoutEffect(() => {
    ++copyGenRef.current;
    setCopyStatus('idle');
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [clip?.clip_id]);

  // Commit-phase unmount cleanup — useLayoutEffect cleanup runs synchronously
  // when the component unmounts, before any pending promise continuations.
  // This closes the window where a pending clipboard write could resolve
  // after unmount but before passive effect cleanup.
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyId = useCallback(async () => {
    if (!clip) return;
    const thisGen = ++copyGenRef.current;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      if (!mountedRef.current || copyGenRef.current !== thisGen) return;
      setCopyStatus('failed');
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current && copyGenRef.current === thisGen) {
          setCopyStatus('idle');
          copyTimerRef.current = null;
        }
      }, 2000);
      return;
    }
    try {
      await navigator.clipboard.writeText(clip.clip_id);
      if (!mountedRef.current || copyGenRef.current !== thisGen) return;
      setCopyStatus('copied');
    } catch {
      if (!mountedRef.current || copyGenRef.current !== thisGen) return;
      setCopyStatus('failed');
    }
    if (mountedRef.current && copyGenRef.current === thisGen) {
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current && copyGenRef.current === thisGen) {
          setCopyStatus('idle');
          copyTimerRef.current = null;
        }
      }, 2000);
    }
  }, [clip]);

  const toggle = muteToggle({ clips, selectedId, mode, busy });

  const onToggleMute = async () => {
    if (toggle.kind !== 'ready') return;
    await edit(toggle.request);
  };

  if (!clip) {
    const totalDurationFlicks = computeTimelineDurationFlicks(clips);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
        <h3>Inspector</h3>
        <ProjectSummary sequenceRate={sequenceRate} totalDurationFlicks={totalDurationFlicks} />
        {mode === 'native' && <LookSection look={state?.look ?? 'none'} edit={edit} busy={busy} />}
        <div style={{ flex: 1 }} />
        <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
        <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
        <Button onClick={onOneTap} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>One Tap / Regenerate</Button>
        <Button onClick={onImport} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
      <h3>Inspector</h3>
      <TimelineSummary clips={clips} sequenceRate={sequenceRate} />
      {mode === 'native' && <LookSection look={state?.look ?? 'none'} edit={edit} busy={busy} />}
      {clip ? (
        <>
          <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)', display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
            <span>Clip {clip.clip_id.slice(-8)}</span>
            <button
              type="button"
              onClick={handleCopyId}
              aria-label="Copy clip ID"
              title="Copy full clip ID to clipboard"
              style={{
                background: 'none',
                border: '1px solid var(--color-border)',
                borderRadius: '3px',
                cursor: 'pointer',
                fontSize: '10px',
                padding: '1px 6px',
                color: copyStatus === 'copied' ? 'var(--color-text-success, #4caf50)'
                  : copyStatus === 'failed' ? 'var(--color-text-error, #f44336)'
                  : 'var(--color-text-muted)',
                transition: 'color 0.2s',
              }}
            >
              {copyStatus === 'copied' ? '✓ Copied' : copyStatus === 'failed' ? '✗ Failed' : '⧉ Copy ID'}
            </button>
          </div>
          <div aria-live="polite" role="status" style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px', overflow: 'hidden' }}>
            {copyStatus === 'copied' ? 'Clip ID copied to clipboard' : copyStatus === 'failed' ? 'Failed to copy clip ID' : ''}
          </div>
          <ClipInfoSection clip={clip} media={state?.media ?? []} sequenceRate={sequenceRate} edit={edit} busy={busy} mode={mode} />
          <AudioSection key={clip.clip_id} clip={clip} edit={edit} />
          <TransitionPresetSection key={`transition-preset-${clip.clip_id}`} clip={clip} sequenceRate={sequenceRate} edit={edit} busy={busy} mode={mode} />
          <TransitionSection key={`transition-${clip.clip_id}`} clip={clip} edit={edit} />
          <SpeedSection key={`speed-${clip.clip_id}`} clip={clip} edit={edit} busy={busy} />
          <div style={{ marginTop: 'var(--space-3)', padding: 'var(--space-3)', backgroundColor: 'var(--color-bg-secondary)', borderRadius: '4px' }}>
            <div style={{ fontSize: '12px', fontWeight: 500, marginBottom: 'var(--space-2)' }}>Clip Audio</div>
            <Button
              onClick={onToggleMute}
              disabled={toggle.kind === 'disabled'}
              style={{ width: '100%' }}
              title={toggle.kind === 'disabled' ? toggle.reason : toggle.description}
            >
              {toggle.label}
            </Button>
          </div>
        </>
      ) : (
        <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
      )}

      <BackgroundMusicSection
        bgm={state?.background_music ?? null}
        edit={edit}
      />

      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
      <Button onClick={onOneTap} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>One Tap / Regenerate</Button>
      <Button onClick={onImport} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
    </div>
  );
}

interface ProjectSummaryProps {
  sequenceRate: string | null;
  totalDurationFlicks: bigint;
}

function ProjectSummary({ sequenceRate, totalDurationFlicks }: ProjectSummaryProps) {
  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Project Summary</h4>
      <div style={{ fontSize: '11px', lineHeight: '1.6' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Sequence Rate:</span>
          <span>{formatSequenceRateDisplay(sequenceRate)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Total Duration:</span>
          <span>{formatTotalDuration(totalDurationFlicks)}</span>
        </div>
      </div>
    </div>
  );
}

/** Project-wide look: one choice for the whole programme, undoable like any edit. */
function LookSection({ look, edit, busy }: { look: CreativeLook; edit: (request: EditRequest) => Promise<boolean>; busy: boolean }) {
  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Look</h4>
      <select
        aria-label="Project look"
        value={look}
        disabled={busy}
        onChange={(e) => void edit({ type: 'set_look', look: e.target.value as CreativeLook })}
        style={{ width: '100%', fontSize: '12px' }}
      >
        {LOOKS.map(({ value, label }) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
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
  media: readonly MediaDescriptor[];
  sequenceRate: string | null;
  edit: (request: EditRequest) => Promise<boolean>;
  busy: boolean;
  mode: 'native' | 'demo';
}

function ClipInfoSection({ clip, media, sequenceRate, edit, busy, mode }: ClipInfoSectionProps) {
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

  const sourceFilename = useMemo(() => {
    const sourceMedia = findMediaById(media, clip.media_id);
    return sourceMedia ? extractFilename(sourceMedia.original_path) : null;
  }, [media, clip.media_id]);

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

        {sourceFilename && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--color-text-muted)' }}>Source:</span>
            <span style={{ fontSize: '10px' }} title={sourceFilename}>{sourceFilename}</span>
          </div>
        )}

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

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: 'var(--color-text-muted)' }}>Transition:</span>
          <span>{clip.transition_in_frames === 0 ? 'Hard cut' : `${clip.transition_in_frames} frames`}</span>
        </div>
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

interface BackgroundMusicSectionProps {
  bgm: { file_path: string; volume_db: number } | null;
  edit: (request: EditRequest) => Promise<boolean>;
}

function BackgroundMusicSection({ bgm, edit }: BackgroundMusicSectionProps) {
  const [volumeValue, setVolumeValue] = useState(bgm?.volume_db ?? 0);
  const [volumeText, setVolumeText] = useState((bgm?.volume_db ?? 0).toFixed(1));
  const editing = useRef(false);
  const volumeFocused = useRef(false);
  const lastCommittedVolume = useRef(bgm?.volume_db ?? 0);

  useEffect(() => {
    if (editing.current) return;
    const v = bgm?.volume_db ?? 0;
    lastCommittedVolume.current = v;
    setVolumeValue(v);
    setVolumeText(v.toFixed(1));
  }, [bgm?.file_path, bgm?.volume_db]);

  const handlePickFile = async () => {
    const path = await nativeApi.pickAudioFilePath();
    if (!path) return;
    const vol = bgm?.volume_db ?? 0;
    await edit({ type: 'set_background_music', file_path: path, volume_db: vol });
  };

  const handleClear = async () => {
    await edit({ type: 'set_background_music', file_path: null, volume_db: 0 });
  };

  const handleVolumeSliderChange = (newVol: number) => {
    editing.current = true;
    const safe = Number.isFinite(newVol) ? newVol : 0;
    setVolumeValue(safe);
    setVolumeText(safe.toFixed(1));
  };

  const commitVolume = async () => {
    const rounded = Math.round(volumeValue * 10) / 10;
    const clamped = Math.max(-60, Math.min(12, rounded));
    setVolumeValue(clamped);
    setVolumeText(clamped.toFixed(1));
    editing.current = false;
    const value = dedupCommit(clamped, lastCommittedVolume.current);
    if (bgm && value !== null) {
      lastCommittedVolume.current = value;
      await edit({ type: 'set_background_music', file_path: bgm.file_path, volume_db: value });
    }
  };

  const commitVolumeFromText = async () => {
    const parsed = parseFloat(volumeText);
    const safe = Number.isFinite(parsed) ? parsed : volumeValue;
    const clamped = Math.max(-60, Math.min(12, Math.round(safe * 10) / 10));
    setVolumeValue(clamped);
    setVolumeText(clamped.toFixed(1));
    editing.current = false;
    const value = dedupCommit(clamped, lastCommittedVolume.current);
    if (bgm && value !== null) {
      lastCommittedVolume.current = value;
      await edit({ type: 'set_background_music', file_path: bgm.file_path, volume_db: value });
    }
  };

  const handleKeyDown = async (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      await commitVolumeFromText();
    }
  };

  const fileName = bgm ? bgm.file_path.split(/[\\/]/).pop() ?? bgm.file_path : null;

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Background Music</h4>

      {bgm ? (
        <div style={{ marginBottom: 'var(--space-2)', fontSize: '11px' }}>
          <div style={{ color: 'var(--color-text-muted)', marginBottom: '4px', wordBreak: 'break-all' }}>
            {fileName}
          </div>
          <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
            Volume (dB)
          </label>
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <input
              type="range"
              min={-60}
              max={12}
              step={0.1}
              value={volumeValue}
              onChange={(e) => handleVolumeSliderChange(parseFloat(e.target.value))}
              onMouseUp={() => void commitVolume()}
              onKeyUp={() => void commitVolume()}
              onBlur={() => void commitVolume()}
              style={{ flex: 1 }}
            />
            <input
              type="text"
              inputMode="decimal"
              value={volumeText}
              onChange={(e) => setVolumeText(e.target.value)}
              onFocus={() => { volumeFocused.current = true; }}
              onBlur={() => { volumeFocused.current = false; void commitVolumeFromText(); }}
              onKeyDown={(e) => void handleKeyDown(e)}
              style={{ width: '60px', fontSize: '11px' }}
            />
          </div>
          <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
            Current: {bgm.volume_db.toFixed(1)} dB
          </div>
          <Button onClick={() => void handleClear()} style={{ marginTop: '4px', fontSize: '11px', width: '100%' }}>
            Remove
          </Button>
        </div>
      ) : (
        <Button onClick={() => void handlePickFile()} style={{ fontSize: '11px', width: '100%' }}>
          Choose audio file…
        </Button>
      )}
    </div>
  );
}

const SPEED_CHOICES = [50, 75, 100, 125, 150, 200];

interface SpeedSectionProps {
  clip: TimelineClip;
  edit: (request: EditRequest) => Promise<boolean>;
  busy: boolean;
}

/** Constant clip speed. The clip keeps its length on the timeline, so faster
 *  shows more of the source and slower shows less. */
function SpeedSection({ clip, edit, busy }: SpeedSectionProps) {
  const [failed, setFailed] = useState(false);
  const current = clip.speed_pct;
  const choices = SPEED_CHOICES.includes(current) ? SPEED_CHOICES : [...SPEED_CHOICES, current].sort((a, b) => a - b);
  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Speed</h4>
      <select
        aria-label="Clip speed"
        value={current}
        disabled={busy}
        onChange={(e) => {
          setFailed(false);
          void edit({ type: 'set_speed', clip_id: clip.clip_id, speed_pct: Number(e.target.value) }).then((ok) => {
            if (!ok) setFailed(true);
          });
        }}
        style={{ fontSize: '11px' }}
      >
        {choices.map((pct) => (
          <option key={pct} value={pct}>{pct / 100}×{pct === 100 ? ' (normal)' : ''}</option>
        ))}
      </select>
      {failed && (
        <div role="alert" style={{ fontSize: '10px', color: 'var(--color-danger, #c0392b)' }}>
          Not applied: the faster clip would run past the end of the source.
        </div>
      )}
    </div>
  );
}

interface TransitionSectionProps {
  clip: TimelineClip;
  edit: (request: EditRequest) => Promise<boolean>;
}

function TransitionSection({ clip, edit }: TransitionSectionProps) {
  const [framesText, setFramesText] = useState(String(clip.transition_in_frames));
  const framesFocused = useRef(false);
  const editing = useRef(false);
  const lastCommitted = useRef(clip.transition_in_frames);

  // Sync when the clip's authoritative value changes externally.
  useEffect(() => {
    if (editing.current) return;
    lastCommitted.current = clip.transition_in_frames;
    if (!framesFocused.current) setFramesText(String(clip.transition_in_frames));
  }, [clip.clip_id, clip.transition_in_frames]);

  const commit = () => {
    const parsed = parseInt(framesText, 10);
    const prepared = prepareTransitionFrames(Number.isNaN(parsed) ? NaN : parsed);
    editing.current = false;
    if (prepared === null) {
      // Invalid input — revert display to authoritative value, do not mutate.
      setFramesText(String(clip.transition_in_frames));
      return;
    }
    setFramesText(String(prepared));
    const value = dedupTransitionCommit(prepared, lastCommitted.current);
    if (value !== null) {
      lastCommitted.current = value;
      void edit({ type: 'set_transition', clip_id: clip.clip_id, frames: value, kind: clip.transition_kind }).then((ok) => {
        if (!ok) {
          // Rejected — restore the actual persisted value so the input
          // does not display a value that was not persisted.
          const recovered = transitionRecoveryValue(clip.transition_in_frames);
          lastCommitted.current = recovered;
          setFramesText(String(recovered));
        }
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      commit();
    }
  };

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Transition presets</h4>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Duration (frames)
        </label>
        <input
          type="text"
          inputMode="numeric"
          value={framesText}
          onChange={(e) => setFramesText(e.target.value)}
          onFocus={() => { framesFocused.current = true; }}
          onBlur={() => { framesFocused.current = false; commit(); }}
          onKeyDown={handleKeyDown}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          {clip.transition_in_frames === 0 ? 'Hard cut (0 = no transition)' : `Current: ${clip.transition_in_frames} frames`}
        </div>
      </div>
    </div>
  );
}

interface TransitionPresetSectionProps {
  clip: TimelineClip;
  sequenceRate: string | null;
  edit: (request: EditRequest) => Promise<boolean>;
  busy: boolean;
  mode: 'native' | 'demo';
}

const TRANSITION_PRESET_KEYS: TransitionPresetKey[] = ['NONE', 'FADE_SHORT', 'FADE_MEDIUM', 'FADE_LONG'];

function TransitionPresetSection({ clip, sequenceRate, edit, busy, mode }: TransitionPresetSectionProps) {
  const fps = useMemo(() => {
    const rate = sequenceRate ? parseFrameRate(sequenceRate) : null;
    if (!rate) return 24;
    // Only used to pick the 24- vs 30-based preset frame counts and to convert the custom
    // seconds input; the edit itself is a whole frame count.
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

  const parsedDuration = durationSeconds.trim() === '' ? Number.NaN : Number(durationSeconds);
  const durationAction = transitionDurationAction({ clip, seconds: parsedDuration, fps, mode, busy });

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

  const applyDuration = async () => {
    if (durationAction.kind !== 'ready' || inFlight) return;
    setInFlight(true);
    try {
      await edit(durationAction.request);
    } finally {
      setInFlight(false);
    }
  };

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

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Transition length</h4>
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
