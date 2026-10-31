// Manual timeline: renders real ProjectState clips and forwards keyboard edits
// as revision-checked commands. No client-side timeline mutation.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { publishPlayhead, subscribePlayhead } from './playheadSync';
import { Waveform } from './Waveform';
import { nativeApi } from '../api/native';
import type { Waveform as WaveformData } from '../bindings';
import type { MouseEvent } from 'react';
import type { TimelineClip } from '../bindings';
import { formatId, nextId, parseId, TRACK_V1 } from '../api/ids';
import { FLICKS_PER_SECOND, formatSeqTime, snapToFlicks } from '../api/time';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { timelineViewIsStale } from '../project/jobSession';
import { PinControls } from './PinControls';
import { protectionToggle } from './protectionModel';
import { canSplitAtPlayhead } from './splitModel';
import { reorderAction } from './reorderModel';
import { dragReorderAction } from './dragReorderModel';
import type { ClipBox } from './dragReorderModel';
import { beginTrimDrag, updateTrimDrag, describeTrimAction, mediaSourceFlicks, trimEdgeAtX } from './dragTrimModel';
import type { DragTrimAction, DragTrimEdge, TrimDragSession } from './dragTrimModel';
import { trimAction, trimFromKeyEvent } from './trimModel';
import { resolveManualGrid } from './timelineGrid';
import { ZOOM_DEFAULT, ZOOM_MIN, ZOOM_MAX, MIN_CLIP_PX, clampFitZoom, zoomIn, zoomOut, clipWidthPx, formatZoomPercent, zoomToFitDuration } from './timelineZoomModel';
import { selectAdjacentClip } from './clipSelectModel';
import { computeAppendPlayhead } from './appendPlayhead';
import { parseGotoFrameInput } from './gotoFrameParser';
import { dragKind, lookTarget, readPayload, transitionTarget } from './effectDrop';

interface Box {
  left: number;
  width: number;
}

function clipEnd(c: TimelineClip): number {
  return c.sequence_start + c.duration;
}

// Integer flicks at an x position (container space) measured against rendered
// clip boxes; between-box clicks snap to the next clip start.
export function flicksAtX(ordered: { clip: TimelineClip; box: Box }[], x: number): number | null {
  if (ordered.length === 0) return null;
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (x <= first.box.left) return 0;
  if (x >= last.box.left + last.box.width) return clipEnd(last.clip);
  for (const { clip, box } of ordered) {
    if (x < box.left) return clip.sequence_start;
    if (x <= box.left + box.width) {
      const frac = (x - box.left) / Math.max(1, box.width);
      return Math.round(clip.sequence_start + frac * clip.duration);
    }
  }
  return clipEnd(last.clip);
}

export function containerXForFlicks(ordered: { clip: TimelineClip; box: Box }[], flicks: number): number | null {
  if (ordered.length === 0) return null;
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (flicks <= first.clip.sequence_start) return first.box.left;
  if (flicks >= clipEnd(last.clip)) return last.box.left + last.box.width;
  for (const { clip, box } of ordered) {
    if (flicks < clip.sequence_start) return box.left;
    if (flicks <= clipEnd(clip)) return box.left + ((flicks - clip.sequence_start) / Math.max(1, clip.duration)) * box.width;
  }
  return null;
}

function orderedBoxes(clips: TimelineClip[], refs: Map<string, HTMLDivElement>, container: HTMLDivElement | null) {
  if (!container) return [];
  const contLeft = container.getBoundingClientRect().left - container.scrollLeft;
  return clips
    .map((clip) => {
      const el = refs.get(clip.clip_id);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { clip, box: { left: rect.left - contLeft, width: rect.width } };
    })
    .filter((v): v is { clip: TimelineClip; box: Box } => v !== null)
    .sort((a, z) => a.clip.sequence_start - z.clip.sequence_start);
}

interface TimelineProps {
  selectedClipId?: string | null;
  onClipSelect?: (clipId: string | null) => void;
}

export function Timeline({ selectedClipId: externalSelectedId, onClipSelect }: TimelineProps = {}) {
  const { mode, state, busy: projectBusy, edit, undo, redo, sessionId, sequenceRate, sequenceRateStatus, sequenceRateError } = useProject();
  // Manual edits wait for an in-flight One Tap / regeneration of this project.
  const { generationBusy } = useJobs();
  const mediaNames = useMemo(
    () => new Map((state?.media ?? []).map((m) => [m.id, m.original_path.split(/[\\/]/).pop() ?? m.id])),
    [state?.media],
  );
  const busy = projectBusy || generationBusy;
  const clips = state?.timeline.clips ?? [];
  const media = state?.media ?? [];
  const revision = state?.revision.revision ?? '0';
  const [selected, setSelected] = useState<string | null>(externalSelectedId ?? null);
  const [playhead, setPlayhead] = useState(0);
  // The preview player also moves the playhead while it plays; publish only
  // changes that did not come from the player so the two never echo.
  const playheadRef = useRef(0);
  playheadRef.current = playhead;
  const fromPlayerRef = useRef(false);
  useEffect(
    () =>
      subscribePlayhead((flicks, source) => {
        if (source !== 'player' || flicks === playheadRef.current) return;
        fromPlayerRef.current = true;
        setPlayhead(flicks);
      }),
    [],
  );
  useEffect(() => {
    if (fromPlayerRef.current) {
      fromPlayerRef.current = false;
      return;
    }
    publishPlayhead(playhead, 'timeline');
  }, [playhead]);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [markerLeft, setMarkerLeft] = useState<number | null>(null);
  // Time ruler above the clips: tick positions in container pixels.
  const [ruler, setRuler] = useState<{ width: number; totalSeconds: number; ticks: { x: number; label: string }[] }>({ width: 0, totalSeconds: 0, ticks: [] });
  // Audio waveforms: the soundtrack and the audio of each source that has any.
  const [musicWave, setMusicWave] = useState<WaveformData | null>(null);
  const [mediaWaves, setMediaWaves] = useState<Record<string, WaveformData>>({});
  const musicPath = state?.background_music?.file_path ?? null;
  useEffect(() => {
    if (mode !== 'native' || musicPath === null) {
      setMusicWave(null);
      return;
    }
    let cancelled = false;
    nativeApi
      .musicWaveform()
      .then((w) => { if (!cancelled) setMusicWave(w); })
      .catch(() => { if (!cancelled) setMusicWave(null); });
    return () => { cancelled = true; };
  }, [mode, musicPath, sessionId]);
  const audioMediaIds = (state?.media ?? []).filter((m) => m.has_audio).map((m) => m.id).join(',');
  useEffect(() => {
    if (mode !== 'native' || audioMediaIds === '') return;
    let cancelled = false;
    for (const id of audioMediaIds.split(',')) {
      if (mediaWaves[id] !== undefined) continue;
      nativeApi
        .mediaWaveform(id)
        .then((w) => { if (!cancelled) setMediaWaves((prev) => ({ ...prev, [id]: w })); })
        .catch(() => undefined);
    }
    return () => { cancelled = true; };
  }, [mode, audioMediaIds, sessionId]);
  const [viewSession, setViewSession] = useState<number | null>(sessionId);
  const [dragClipId, setDragClipId] = useState<string | null>(null);
  const [dropIndicatorLeft, setDropIndicatorLeft] = useState<number | null>(null);
  const [effectDropClip, setEffectDropClip] = useState<string | null>(null);
  const [trimSession, setTrimSession] = useState<{ clipId: string; edge: DragTrimEdge; action: DragTrimAction } | null>(null);
  const [hoverEdge, setHoverEdge] = useState<{ clipId: string; edge: DragTrimEdge } | null>(null);
  const [zoom, setZoom] = useState(ZOOM_DEFAULT);
  const [centerClipId, setCenterClipId] = useState<string | null>(null);
  const [gotoValue, setGotoValue] = useState('');
  const [gotoError, setGotoError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyGenRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyMountedRef = useRef(true);
  const toggleInFlight = useRef(false);
  const clipRefs = useRef(new Map<string, HTMLDivElement>());
  const containerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (centerClipId === null) return;
    const container = containerRef.current;
    const clip = clipRefs.current.get(centerClipId);
    if (container && clip) {
      const containerRect = container.getBoundingClientRect();
      const clipRect = clip.getBoundingClientRect();
      const offset = clipRect.left - containerRect.left - (container.clientWidth - clipRect.width) / 2;
      container.scrollLeft = Math.max(0, container.scrollLeft + offset);
    }
    setCenterClipId(null);
  }, [centerClipId, zoom]);
  // Active edge-drag trim gesture (imperative: read by window listeners).
  const trimRef = useRef<TrimDragSession | null>(null);
  // Clip whose pointer-down claimed the gesture, so the native reorder drag is
  // not started from a trim handle. Cleared on the next pointer-down/drag-end.
  const suppressReorderRef = useRef<string | null>(null);
  // An edge gesture also owns the trailing click, so it must not move the playhead.
  const suppressClickRef = useRef(false);
  // Latest busy/edit for the window listeners installed by the trim effect.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const editRef = useRef(edit);
  editRef.current = edit;

  // An in-place Open swaps the project state without unmounting this component,
  // so the previous project's playhead and selection would otherwise be
  // reinterpreted as the new project's (split/move then act on them). Drop both
  // as soon as the session identity differs from the one they were captured in.
  // Done while rendering, not in an effect: the stale values are never
  // committed, so a keydown cannot reach the handlers holding them.
  if (timelineViewIsStale(viewSession, sessionId)) {
    setViewSession(sessionId);
    setPlayhead(0);
    setSelected(null);
    setZoom(ZOOM_DEFAULT);
  }

  // One authoritative frame for stepping, trimming, mouse snapping and every
  // readout: the project's sequence rate, never the clip-boundary gcd (the gcd is
  // a whole multiple of the frame, so ±1f could move the playhead by a full clip).
  // A null grid means the native rate is not known yet: frame edits are gated, not guessed.
  const manual = resolveManualGrid({ mode, sequenceRate, sequenceRateStatus, sequenceRateError, clips });
  const grid = manual.grid;
  const timecode = (x: number): string => (grid === null ? '—' : formatSeqTime(x, 705600000, Number(grid)));

  useLayoutEffect(() => {
    const ordered = orderedBoxes(clips, clipRefs.current, containerRef.current);
    setMarkerLeft(containerXForFlicks(ordered, playhead));
  }, [playhead, clips, revision, zoom]);

  // Ruler ticks follow the same piecewise clip-box mapping as the playhead, so
  // a tick always sits where the playhead would sit at that time.
  useLayoutEffect(() => {
    const ordered = orderedBoxes(clips, clipRefs.current, containerRef.current);
    if (ordered.length === 0) {
      setRuler({ width: 0, totalSeconds: 0, ticks: [] });
      return;
    }
    const totalSeconds = Math.max(...clips.map(clipEnd)) / 705_600_000;
    const last = ordered[ordered.length - 1];
    const width = last.box.left + last.box.width;
    const pxPerSecond = totalSeconds > 0 ? width / totalSeconds : 0;
    const interval = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * pxPerSecond >= 70) ?? 600;
    const ticks: { x: number; label: string }[] = [];
    for (let t = 0; t <= totalSeconds; t += interval) {
      const x = containerXForFlicks(ordered, Math.round(t * 705_600_000));
      if (x === null) continue;
      const m = Math.floor(t / 60);
      const sec = t % 60;
      ticks.push({ x, label: `${m}:${String(sec).padStart(2, '0')}` });
    }
    setRuler({ width, totalSeconds, ticks });
  }, [clips, revision, zoom]);

  useEffect(() => {
    if (selected !== null && !clips.some((c) => c.clip_id === selected)) setSelected(null);
  }, [clips, selected]);

  // Stale drag state cleanup: if the dragged clip is deleted/split or session
  // changes before drop, clear dragClipId to prevent hotkey suppression.
  useEffect(() => {
    if (dragClipId !== null && !clips.some((c) => c.clip_id === dragClipId)) {
      setDragClipId(null);
      setDropIndicatorLeft(null);
    }
  }, [clips, dragClipId]);

  const clearTrimDrag = () => {
    trimRef.current = null;
    setTrimSession(null);
  };

  // A trim gesture never survives a clip disappearing from the timeline.
  useEffect(() => {
    if (trimSession !== null && !clips.some((c) => c.clip_id === trimSession.clipId)) clearTrimDrag();
  }, [clips, trimSession]);

  // Open/close of a project swaps the state under this component: drop any
  // in-flight trim so a stale edge is never reinterpreted against the new one.
  useEffect(() => {
    trimRef.current = null;
    setTrimSession(null);
    setHoverEdge(null);
    suppressReorderRef.current = null;
    suppressClickRef.current = false;
  }, [sessionId]);

  // Edge-drag trim lifecycle: window listeners while a gesture is active, so a
  // pointer that leaves the timeline still commits or cancels cleanly. One
  // undoable TrimClip request is sent on pointer-up; Escape/unmount/session
  // change cancel without an edit.
  useEffect(() => {
    if (trimSession === null) return;
    const xAt = (clientX: number): number | null => {
      const container = containerRef.current;
      if (!container) return null;
      const rect = container.getBoundingClientRect();
      return clientX - rect.left + container.scrollLeft;
    };
    const finish = (commit: boolean, clientX: number) => {
      const session = trimRef.current;
      trimRef.current = null;
      setTrimSession(null);
      suppressReorderRef.current = null;
      if (!commit || !session) return;
      if (busyRef.current) {
        setMessage('Another edit is in progress.');
        return;
      }
      const x = xAt(clientX);
      if (x === null) return;
      const action = updateTrimDrag(session, x);
      if (action.kind === 'ready') {
        setMessage(null);
        void editRef.current(action.request);
      } else if (action.kind === 'noop') {
        setMessage(null);
      } else {
        setMessage(action.reason);
      }
    };
    const onMove = (e: PointerEvent) => {
      const session = trimRef.current;
      if (!session) return;
      const x = xAt(e.clientX);
      if (x === null) return;
      const action = updateTrimDrag(session, x);
      setTrimSession((cur) => (cur ? { ...cur, action } : cur));
      setMessage(action.kind === 'disabled' ? action.reason : null);
    };
    const onUp = (e: PointerEvent) => finish(true, e.clientX);
    const onCancel = () => finish(false, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      finish(false, 0);
      setMessage('Trim cancelled.');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey);
    document.body.style.cursor = 'col-resize';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
      document.body.style.cursor = '';
    };
  }, [trimSession !== null]);
  // After a successful Source Monitor append, move the playhead to the start of
  // the newly appended clip and scroll it into view. Uses a custom DOM event
  // ('aero:clip-appended') as an explicit signal — split, trim, move, delete,
  // and undo/redo do not dispatch this event, so they never trigger a jump.
  // The event can arrive before React has committed the refreshed timeline, so
  // it only records the clip id; the effect below resolves it once that clip is
  // actually present in `clips`.
  const [appendedClipId, setAppendedClipId] = useState<string | null>(null);
  useEffect(() => {
    const handler = (e: Event) => {
      const { clipId } = (e as CustomEvent).detail as { clipId: string };
      setAppendedClipId(clipId);
    };
    window.addEventListener('aero:clip-appended', handler);
    return () => window.removeEventListener('aero:clip-appended', handler);
  }, []);
  useEffect(() => {
    if (appendedClipId === null) return;
    const target = computeAppendPlayhead(clips, appendedClipId);
    if (target === null) return;
    setAppendedClipId(null);
    setPlayhead(target);
    const el = clipRefs.current.get(appendedClipId);
    if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'nearest' });
  }, [appendedClipId, clips]);

  // Invalidate stale copy feedback in commit phase when playhead changes.
  // useLayoutEffect runs synchronously after DOM commit but before paint, and
  // only for committed renders — abandoned concurrent renders never mutate
  // copyGenRef/copyTimerRef, so a pending promise from the committed playhead
  // cannot be incorrectly invalidated by a speculative render.
  useLayoutEffect(() => {
    ++copyGenRef.current;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (copyStatus !== 'idle') setCopyStatus('idle');
  }, [playhead]);

  // Mark mounted and clear pending timer on unmount (commit-phase cleanup).
  useLayoutEffect(() => {
    copyMountedRef.current = true;
    return () => {
      copyMountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const onCopyPlayhead = async () => {
    const tc = timecode(playhead);
    if (tc === '—') return;
    const thisGen = ++copyGenRef.current;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }
      await navigator.clipboard.writeText(tc);
      if (!copyMountedRef.current || copyGenRef.current !== thisGen) return;
      setCopyStatus('copied');
    } catch {
      if (!copyMountedRef.current || copyGenRef.current !== thisGen) return;
      setCopyStatus('failed');
    }
    if (copyMountedRef.current && copyGenRef.current === thisGen) {
      copyTimerRef.current = window.setTimeout(() => {
        if (copyMountedRef.current && copyGenRef.current === thisGen) {
          setCopyStatus('idle');
          copyTimerRef.current = null;
        }
      }, 2000);
    }
  };

  const selectedClip = clips.find((c) => c.clip_id === selected) ?? null;

  const toggle = protectionToggle({ clips, selectedId: selected, mode, busy });
  const splitEnablement = canSplitAtPlayhead(clips, selected, playhead, grid, snapEnabled);

  // Explicit manual toggle through the one revision-checked, undoable edit
  // path. The lock is never flipped locally: the host state is re-read by edit().
  const onToggleProtection = async () => {
    if (toggle.kind !== 'ready' || toggleInFlight.current) return;
    toggleInFlight.current = true;
    setMessage(null);
    try {
      const ok = await edit(toggle.request);
      if (!ok) setMessage('Protection change was not applied; the timeline shows the current state.');
    } finally {
      toggleInFlight.current = false;
    }
  };

  const mintClipId = (): string => formatId('clp', nextId('clp', clips.map((c) => c.clip_id)));

  // Button counterparts of the keyboard edits, so the manual workflow is visible.
  const doDelete = (ripple: boolean) => {
    if (!selectedClip) {
      setMessage('Select a clip first.');
      return;
    }
    setMessage(null);
    if (ripple) {
      void edit({
        type: 'ripple_delete',
        track_id: TRACK_V1,
        range: { start: selectedClip.sequence_start, end: clipEnd(selectedClip) },
      });
    } else {
      void edit({ type: 'delete', clip_id: selectedClip.clip_id });
    }
    setSelected(null);
  };
  const doMoveToPlayhead = () => {
    if (grid === null) {
      setMessage(manual.notice);
      return;
    }
    if (!selectedClip) {
      setMessage('Select a clip, then move it to the playhead.');
      return;
    }
    if (!snapEnabled && BigInt(playhead) % grid !== 0n) {
      setMessage('Playhead is between frames. Enable snap or move to a frame boundary.');
      return;
    }
    setMessage(null);
    void edit({ type: 'move', clip_id: selectedClip.clip_id, track_id: TRACK_V1, at: playhead });
  };
  // Cut the selected clip's start or end at the playhead.
  const doTrimToPlayhead = (edge: 'in' | 'out') => {
    if (grid === null) {
      setMessage(manual.notice);
      return;
    }
    if (!selectedClip) {
      setMessage('Select a clip first.');
      return;
    }
    if (!(selectedClip.sequence_start < playhead && playhead < clipEnd(selectedClip))) {
      setMessage('Put the playhead inside the selected clip first.');
      return;
    }
    if (BigInt(playhead) % grid !== 0n) {
      setMessage('Playhead is between frames. Move it to a frame boundary.');
      return;
    }
    setMessage(null);
    const delta = edge === 'in' ? playhead - selectedClip.sequence_start : playhead - clipEnd(selectedClip);
    void edit({ type: 'trim', clip_id: selectedClip.clip_id, edge, delta });
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      if (busy) return;
      // Suppress all timeline hotkeys while a drag or trim is in progress.
      if (dragClipId !== null || trimSession !== null) return;
      const key = e.key;
      if (key === 's' || key === 'S') {
        e.preventDefault();
        if (grid === null) {
          setMessage(manual.notice);
          return;
        }
        if (!selectedClip) {
          setMessage('Select a clip, then press S to split at the playhead.');
          return;
        }
        const at = playhead;
        if (!(selectedClip.sequence_start < at && at < clipEnd(selectedClip))) {
          setMessage('Playhead is outside the selected clip.');
          return;
        }
        if (!snapEnabled && BigInt(at) % grid !== 0n) {
          setMessage('Playhead is between frames. Enable snap or move to a frame boundary.');
          return;
        }
        setMessage(null);
        void edit({ type: 'split', clip_id: selectedClip.clip_id, at, right_clip_id: mintClipId() });
      } else if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault();
        if (!selectedClip) {
          setMessage('Select a clip first.');
          return;
        }
        setMessage(null);
        if (e.shiftKey) {
          void edit({
            type: 'ripple_delete',
            track_id: TRACK_V1,
            range: { start: selectedClip.sequence_start, end: clipEnd(selectedClip) },
          });
          setSelected(null);
        } else {
          void edit({ type: 'delete', clip_id: selectedClip.clip_id });
          setSelected(null);
        }
      } else if (key === '[' || key === ']' || key === '{' || key === '}') {
        const trim = trimFromKeyEvent(e.shiftKey, e.key);
        if (trim) {
          e.preventDefault();
          // Ctrl/Meta+bracket → ±5 frames (rough-cut trim). Allow AltGr (Ctrl+Alt) for international layouts.
          const isMulti = (e.ctrlKey || e.metaKey) && !e.altKey;
          const action = trimAction({ clips, selectedId: selected, edge: trim.edge, extend: trim.extend, busy, grid, stepCount: isMulti ? 5 : 1 });
          if (action.kind === 'disabled') {
            setMessage(action.reason);
            return;
          }
          setMessage(null);
          void edit(action.request);
        }
      } else if (key === 'm' || key === 'M') {
        e.preventDefault();
        if (grid === null) {
          setMessage(manual.notice);
          return;
        }
        if (!selectedClip) {
          setMessage('Select a clip, then press M to move it to the playhead.');
          return;
        }
        if (!snapEnabled && BigInt(playhead) % grid !== 0n) {
          setMessage('Playhead is between frames. Enable snap or move to a frame boundary.');
          return;
        }
        setMessage(null);
        void edit({ type: 'move', clip_id: selectedClip.clip_id, track_id: TRACK_V1, at: playhead });
      } else if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'Z')) {
        e.preventDefault();
        setMessage(null);
        void (e.shiftKey ? redo() : undo());
      } else if ((e.ctrlKey || e.metaKey) && (key === 'y' || key === 'Y')) {
        e.preventDefault();
        setMessage(null);
        void redo();
      } else if (key === ',' || key === '.') {
        e.preventDefault();
        if (grid === null) {
          setMessage(manual.notice);
          return;
        }
        const delta = snapEnabled ? grid : grid / 2n;
        setPlayhead((p) => {
          const next = BigInt(p) + (key === ',' ? -delta : delta);
          return Math.max(0, Number(snapEnabled ? snapToFlicks(next, grid) : next));
        });
      } else if (key === 'Home') {
        e.preventDefault();
        setPlayhead(0);
      } else if (key === 'End') {
        e.preventDefault();
        const timelineEnd = clips.length > 0 ? Math.max(...clips.map(clipEnd)) : 0;
        setPlayhead(timelineEnd);
      } else if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        // Clip selection navigation: only when the Timeline container owns focus.
        // This lets SourceMonitor frame stepping (←/→) work when Timeline is not focused.
        if (containerRef.current && document.activeElement === containerRef.current) {
          e.preventDefault();
          const direction = key === 'ArrowLeft' ? 'left' : 'right';
          const nextId = selectAdjacentClip(clips, selected, direction);
          if (nextId !== null) {
            setSelected(nextId);
            onClipSelect?.(nextId);
          }
        }
      } else if (e.altKey && e.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        e.preventDefault();
        if (grid === null) {
          setMessage(manual.notice);
          return;
        }
        const direction = key === 'ArrowLeft' ? 'left' : 'right';
        const action = reorderAction({ clips, selectedId: selected, direction, busy, hasGrid: true });
        if (action.kind === 'disabled') {
          setMessage(action.reason);
          return;
        }
        setMessage(null);
        void edit(action.request);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [busy, selectedClip, playhead, grid, snapEnabled, manual.notice, edit, undo, redo, clips, selected, dragClipId, trimSession]);

  const setPlayheadFromClientX = (clientX: number) => {
    const container = containerRef.current;
    if (!container || clips.length === 0) return;
    if (grid === null) {
      setMessage(manual.notice);
      return;
    }
    const rect = container.getBoundingClientRect();
    const x = clientX - rect.left + container.scrollLeft;
    const flicks = flicksAtX(orderedBoxes(clips, clipRefs.current, container), x);
    if (flicks === null) return;
    const position = BigInt(flicks);
    setPlayhead(Math.max(0, Number(snapEnabled ? snapToFlicks(position, grid) : position)));
  };

  // Drag-and-drop reorder handlers.
  const onClipDragStart = (e: React.DragEvent<HTMLDivElement>, clipId: string) => {
    // A trim gesture owns the pointer: never start a reorder from a trim handle.
    if (trimRef.current !== null || suppressReorderRef.current === clipId) {
      e.preventDefault();
      suppressReorderRef.current = null;
      return;
    }
    if (busy || grid === null) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('text/plain', clipId);
    e.dataTransfer.effectAllowed = 'move';
    setDragClipId(clipId);
    setSelected(clipId);
    onClipSelect?.(clipId);
  };

  // Edge-drag trim: pointer-down on a clip's left/right handle starts a gesture;
  // the native reorder drag is suppressed so a handle never reorders.
  const onClipPointerDown = (e: React.PointerEvent<HTMLDivElement>, clipId: string) => {
    suppressReorderRef.current = null;
    suppressClickRef.current = false;
    if (e.button !== 0 || busy || grid === null) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left + container.scrollLeft;
    const boxes: ClipBox[] = orderedBoxes(clips, clipRefs.current, container).map((o) => ({
      clip: o.clip,
      left: o.box.left,
      width: o.box.width,
    }));
    const target = clips.find((c) => c.clip_id === clipId);
    const start = beginTrimDrag({
      boxes,
      clipId,
      pointerX: x,
      grid,
      busy,
      mediaSourceFlicks: target ? mediaSourceFlicks(media, target.media_id) : null,
    });
    if (start.kind === 'no-edge') return;
    // Claim the gesture from the reorder path and keep the trailing click.
    suppressReorderRef.current = clipId;
    suppressClickRef.current = true;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(clipId);
    onClipSelect?.(clipId);
    const grabbedEdge = start.kind === 'disabled' ? start.edge : start.session.edge;
    setHoverEdge({ clipId, edge: grabbedEdge });
    if (start.kind === 'disabled') {
      setMessage(start.reason);
      return;
    }
    trimRef.current = start.session;
    setTrimSession({ clipId, edge: start.session.edge, action: updateTrimDrag(start.session, x) });
    setMessage(null);
  };

  const onClipPointerMove = (e: React.PointerEvent<HTMLDivElement>, c: TimelineClip) => {
    if (trimRef.current !== null || busy || grid === null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const edge = trimEdgeAtX({ clip: c, left: 0, width: rect.width }, e.clientX - rect.left);
    setHoverEdge((cur) => {
      if (edge === null) return cur === null ? cur : null;
      if (cur !== null && cur.clipId === c.clip_id && cur.edge === edge) return cur;
      return { clipId: c.clip_id, edge };
    });
  };

  const onClipPointerLeave = (c: TimelineClip) => {
    setHoverEdge((cur) => (cur !== null && cur.clipId === c.clip_id ? null : cur));
  };

  // A look or transition dragged in from the Effects panel.
  const effectBoxes = () => {
    const container = containerRef.current;
    if (!container) return null;
    const rect = container.getBoundingClientRect();
    return {
      container,
      rect,
      boxes: orderedBoxes(clips, clipRefs.current, container).map((o) => ({ clipId: o.clip.clip_id, left: o.box.left, width: o.box.width })),
    };
  };

  const onEffectDragOver = (e: React.DragEvent<HTMLDivElement>, kind: 'look' | 'transition') => {
    const ctx = effectBoxes();
    if (!ctx || busy) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const x = e.clientX - ctx.rect.left + ctx.container.scrollLeft;
    if (kind === 'transition') {
      const target = transitionTarget(ctx.boxes, x);
      setDropIndicatorLeft(target ? target.boundaryX : null);
      setEffectDropClip(null);
    } else {
      setEffectDropClip(lookTarget(ctx.boxes, x));
      setDropIndicatorLeft(null);
    }
  };

  const onEffectDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const payload = readPayload((t) => e.dataTransfer.getData(t));
    const ctx = effectBoxes();
    setEffectDropClip(null);
    setDropIndicatorLeft(null);
    if (!payload || !ctx || busy) return;
    e.preventDefault();
    const x = e.clientX - ctx.rect.left + ctx.container.scrollLeft;
    if (payload.kind === 'transition') {
      const target = transitionTarget(ctx.boxes, x);
      if (!target) {
        setMessage('A transition needs a cut between two clips.');
        return;
      }
      const clip = clips.find((c) => c.clip_id === target.clipId);
      setMessage(null);
      void edit({
        type: 'set_transition',
        clip_id: target.clipId,
        frames: clip && clip.transition_in_frames > 0 ? clip.transition_in_frames : 15,
        kind: payload.value,
      });
    } else {
      const clipId = lookTarget(ctx.boxes, x);
      if (!clipId) return;
      setMessage(null);
      void edit({ type: 'set_clip_look', clip_id: clipId, look: payload.value });
    }
  };

  const onTimelineDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const kind = dragKind(Array.from(e.dataTransfer.types));
    if (kind !== null && dragClipId === null) {
      onEffectDragOver(e, kind);
      return;
    }
    // Only preventDefault when an internal clip drag is active, so external
    // drags (e.g., dragging a file from the OS) can work.
    if (dragClipId === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const container = containerRef.current;
    if (!container || clips.length === 0) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left + container.scrollLeft;
    const ordered = orderedBoxes(clips, clipRefs.current, container);
    const boxes: ClipBox[] = ordered.map((o) => ({ clip: o.clip, left: o.box.left, width: o.box.width }));
    const action = dragReorderAction({ boxes, dragClipId, pointerX: x, busy });
    if (action.kind === 'ready') {
      // Position the drop indicator at the visual gap (insertAt), not the final position.
      const { insertAt } = action;
      if (insertAt >= 0 && insertAt < boxes.length) {
        setDropIndicatorLeft(boxes[insertAt].left);
      } else if (insertAt >= boxes.length && boxes.length > 0) {
        setDropIndicatorLeft(boxes[boxes.length - 1].left + boxes[boxes.length - 1].width);
      }
    } else {
      setDropIndicatorLeft(null);
    }
  };

  const onTimelineDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (dragClipId === null && dragKind(Array.from(e.dataTransfer.types)) !== null) {
      onEffectDrop(e);
      return;
    }
    e.preventDefault();
    if (dragClipId === null) return;
    const container = containerRef.current;
    if (!container || clips.length === 0) {
      setDragClipId(null);
      setDropIndicatorLeft(null);
      return;
    }
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left + container.scrollLeft;
    const y = e.clientY - rect.top;
    // Cancel if dropped outside the timeline lane vertically.
    if (y < -20 || y > rect.height + 20) {
      setDragClipId(null);
      setDropIndicatorLeft(null);
      setMessage('Drop cancelled.');
      return;
    }
    const ordered = orderedBoxes(clips, clipRefs.current, container);
    const boxes: ClipBox[] = ordered.map((o) => ({ clip: o.clip, left: o.box.left, width: o.box.width }));
    const action = dragReorderAction({ boxes, dragClipId, pointerX: x, busy });
    setDragClipId(null);
    setDropIndicatorLeft(null);
    if (action.kind === 'ready') {
      setMessage(null);
      void edit(action.request);
      // Retain keyboard focus on the timeline after successful drop.
      container.focus();
    } else if (action.kind === 'noop') {
      setMessage(null);
      container.focus();
    } else {
      setMessage(action.reason);
      container.focus();
    }
  };

  const onDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    suppressReorderRef.current = null;
    // dropEffect === 'none' means the drag was cancelled (Escape or released outside any drop target).
    if (e.dataTransfer.dropEffect === 'none') {
      setMessage('Drop cancelled.');
    }
    setDragClipId(null);
    setDropIndicatorLeft(null);
  };

  const onTimelineClick = (e: MouseEvent<HTMLDivElement>) => {
    if (clips.length === 0) return;
    setSelected(null);
    onClipSelect?.(null);
    setPlayheadFromClientX(e.clientX);
  };

  const onFit = () => {
    const container = containerRef.current;
    if (!container || clips.length === 0) return;
    const containerWidth = container.clientWidth;
    const totalDuration = clips.reduce((sum, c) => sum + c.duration, 0);
    if (totalDuration <= 0) return;
    const naturalWidth = totalDuration / 10000000;
    const padding = 16;
    const available = containerWidth - 2 * padding;
    if (available <= 0) return;
    setZoom(clampFitZoom(available / naturalWidth));
    container.scrollLeft = 0;
  };

  // Fit the whole programme into view when a project is first shown, unless the
  // person already chose a zoom.
  useLayoutEffect(() => {
    if (clips.length > 0 && zoom === ZOOM_DEFAULT) onFit();
  }, [sessionId, clips.length > 0]);

  const end = clips.length > 0 ? Math.max(...clips.map(clipEnd)) : 0;

  const onResetZoom = () => {
    setZoom(ZOOM_DEFAULT);
    if (containerRef.current) containerRef.current.scrollLeft = 0;
  };

  const onZoomToClip = () => {
    if (!selectedClip) return;
    const container = containerRef.current;
    if (!container) return;
    const fittedZoom = zoomToFitDuration(selectedClip.duration, container.clientWidth);
    if (fittedZoom === null) return;
    setCenterClipId(selectedClip.clip_id);
    setZoom(fittedZoom);
  };

  const onGotoSubmit = () => {
    if (grid === null) {
      setGotoError(manual.notice);
      return;
    }
    const result = parseGotoFrameInput(
      gotoValue,
      { num: FLICKS_PER_SECOND, den: grid },
      end > 0 ? Number((BigInt(end) - 1n) / grid) : 0,
    );
    if (!result.ok) {
      setGotoError(result.error);
      return;
    }
    setPlayhead(Number(BigInt(result.frame) * grid));
    setGotoError(null);
    setGotoValue('');
  };

  // Clip the playhead is inside (if any) and local time within that clip.
  const playheadClip = clips.find((c) => c.sequence_start <= playhead && playhead < clipEnd(c)) ?? null;
  const playheadLocal = playheadClip ? playhead - playheadClip.sequence_start : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div className="Timeline-toolbar">
        <strong>Timeline</strong>
        <span className="StatusMono">playhead {timecode(playhead)}</span>
        <button
          type="button"
          className="Button"
          onClick={() => void onCopyPlayhead()}
          disabled={grid === null}
          aria-label="Copy playhead timecode to clipboard"
          title="Copy playhead timecode"
          style={{ padding: '2px 6px', fontSize: '11px' }}
        >
          {copyStatus === 'copied' ? '✓ Copied' : copyStatus === 'failed' ? '✗ Failed' : '⧉ Copy'}
        </button>
        <span aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap' }}>
          {copyStatus === 'copied' ? 'Copied' : copyStatus === 'failed' ? 'Failed' : '\u00A0'}
        </span>
        {playheadClip && (
          <span className="StatusMono" title={`clip start ${timecode(playheadClip.sequence_start)}`}>
            in {parseId(playheadClip.clip_id)?.value.toString(16) ?? playheadClip.clip_id} · {timecode(playheadLocal)} / {timecode(playheadClip.duration)}
          </span>
        )}
        <span className="StatusMono">end {timecode(end)}</span>
        <button
          type="button"
          className="Button"
          disabled={toggle.kind === 'disabled'}
          aria-disabled={toggle.kind === 'disabled'}
          aria-describedby="protect-help"
          title={toggle.kind === 'ready' ? toggle.description : toggle.reason}
          onClick={() => void onToggleProtection()}
        >
          {toggle.kind === 'ready' && toggle.request.type === 'set_protected' && toggle.request.protected ? '🔒 ' : '🔓 '}
          {toggle.label}
        </button>
        <span id="protect-help" className="visually-hidden">
          {toggle.kind === 'ready' ? toggle.description : toggle.reason}
        </span>
        <span className="StatusMono">sel: {selected === null ? '—' : parseId(selected)?.value.toString(16) ?? selected}</span>
        <button
          type="button"
          className="Button"
          disabled={clips.length === 0}
          aria-label="Fit all clips in timeline view"
          title="Fit all clips in view"
          onClick={onFit}
        >
          Fit
        </button>
        <button
          type="button"
          className="Button"
          disabled={!splitEnablement.enabled}
          aria-label="Split selected clip at playhead"
          title={splitEnablement.enabled ? 'Split selected clip at playhead (S)' : splitEnablement.reason}
          onClick={() => {
            if (!splitEnablement.enabled || !selectedClip) return;
            setMessage(null);
            void edit({ type: 'split', clip_id: selectedClip.clip_id, at: playhead, right_clip_id: mintClipId() });
          }}
        >
          ✂ Split
        </button>
        <button type="button" className="Button" disabled={!selectedClip || busy} title="Cut the start of the selected clip at the playhead" onClick={() => doTrimToPlayhead('in')}>
          ◂ Trim start
        </button>
        <button type="button" className="Button" disabled={!selectedClip || busy} title="Cut the end of the selected clip at the playhead" onClick={() => doTrimToPlayhead('out')}>
          Trim end ▸
        </button>
        <button type="button" className="Button" disabled={!selectedClip || busy} title="Move the selected clip to the playhead (M)" onClick={doMoveToPlayhead}>
          ⇥ Move here
        </button>
        <button type="button" className="Button" disabled={!selectedClip || busy} title="Delete the selected clip, leaving a gap (Del)" onClick={() => doDelete(false)}>
          🗑 Delete
        </button>
        <button type="button" className="Button" disabled={!selectedClip || busy} title="Delete the selected clip and close the gap (Shift+Del)" onClick={() => doDelete(true)}>
          Ripple delete
        </button>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)' }}>
          <button
            type="button"
            className="Button"
            aria-label="Zoom out"
            title="Zoom out timeline"
            disabled={zoom <= ZOOM_MIN}
            onClick={() => setZoom(zoomOut(zoom))}
          >−</button>
          <span className="StatusMono" aria-label={`Timeline zoom ${formatZoomPercent(zoom)}`}>{formatZoomPercent(zoom)}</span>
          <button
            type="button"
            className="Button"
            aria-label="Zoom in"
            title="Zoom in timeline"
            disabled={zoom >= ZOOM_MAX}
            onClick={() => setZoom(zoomIn(zoom))}
          >+</button>
          <button
            type="button"
            className="Button"
            aria-label="Reset zoom"
            title="Reset zoom to 100%"
            disabled={zoom === ZOOM_DEFAULT}
            onClick={onResetZoom}
          >↺</button>
        </span>
        <button
          type="button"
          className="Button"
          disabled={!selectedClip}
          aria-label={selectedClip ? 'Zoom to fit selected clip in view' : 'Select a clip to zoom'}
          title={selectedClip ? 'Zoom to selected clip' : 'No clip selected'}
          onClick={onZoomToClip}
        >
          ⌖ Clip
        </button>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)' }}>
          <input
            type="text"
            inputMode="text"
            aria-label="Go to frame or timecode"
            placeholder="HH:MM:SS:FF / frame"
            value={gotoValue}
            onChange={(event) => {
              setGotoValue(event.target.value);
              setGotoError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onGotoSubmit();
            }}
          />
          <button type="button" className="Button" onClick={onGotoSubmit} disabled={grid === null}>
            Go
          </button>
        </span>
        <button
          type="button"
          className="Button"
          aria-pressed={snapEnabled}
          aria-label={`Snap ${snapEnabled ? 'on' : 'off'}`}
          title={snapEnabled ? 'Disable frame snapping' : 'Enable frame snapping'}
          onClick={() => setSnapEnabled((enabled) => !enabled)}
        >
          Snap {snapEnabled ? 'On' : 'Off'}
        </button>
      </div>
      {gotoError && <div role="status" aria-live="polite">{gotoError}</div>}
      <details className="Timeline-help">
        <summary>Pins and keyboard help</summary>
        <PinControls clips={clips} selectedId={selected} />
        <div>
          keys: ←/→ select clip · , . playhead {manual.kind === 'authoritative' ? (snapEnabled ? '±1f' : '±½f') : manual.kind === 'demo' ? '±clip' : '±—'} ·
          Home/End timeline start/end · S split · [ ] trim ±1f (Shift extends) · Ctrl+[ ] trim ±5f · M move to playhead · Del delete ·
          Shift+Del ripple · Alt+Shift+←/→ reorder · drag to reorder · drag clip edge to trim · Ctrl+Z/Y undo/redo
        </div>
        <div>zoom: use the +/−/↺ buttons in the toolbar above</div>
        <div>Go to frame: enter a frame number or HH:MM:SS:FF</div>
      </details>
      {grid === null && (
        <div role="status" style={{ color: 'var(--color-text-muted)', fontSize: '11px', marginBottom: '4px' }}>
          {manual.notice}
        </div>
      )}
      {trimSession && grid !== null && (
        <div role="status" aria-live="polite" className="StatusMono" style={{ marginBottom: '4px' }}>
          {describeTrimAction(trimSession.action, grid)} — drag to trim, Esc to cancel
        </div>
      )}
      {message && (
        <div role="status" aria-live="polite" style={{ color: 'var(--color-danger)', fontSize: '12px', marginBottom: '4px' }}>
          {message}
        </div>
      )}
      <div
        ref={containerRef}
        className={`Timeline${musicWave ? ' hasMusic' : ''}`}
        tabIndex={0}
        data-playhead-flicks={playhead}
        onClick={onTimelineClick}
        onDragOver={onTimelineDragOver}
        onDrop={onTimelineDrop}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) {
            setEffectDropClip(null);
            setDropIndicatorLeft(null);
          }
        }}
      >
        {ruler.width > 0 && (
          <div
            className="TimelineRuler"
            style={{ width: `${ruler.width}px` }}
            onPointerDown={(e) => {
              // Dragging the ruler scrubs the playhead.
              e.stopPropagation();
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setPlayheadFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) setPlayheadFromClientX(e.clientX);
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {ruler.ticks.map((t) => (
              <span key={t.x + t.label} className="TimelineRuler-tick" style={{ left: `${t.x}px` }}>
                {t.label}
              </span>
            ))}
          </div>
        )}
        {musicWave && ruler.width > 0 && ruler.totalSeconds > 0 && (
          <div
            className="TimelineAudioLane"
            title="Soundtrack"
            style={{ width: `${ruler.width * Math.min(1, musicWave.duration_ms / 1000 / ruler.totalSeconds)}px` }}
          >
            <Waveform
              peaks={musicWave.peaks}
              from={0}
              to={Math.min(1, ruler.totalSeconds / (musicWave.duration_ms / 1000))}
              className="TimelineAudioLane-wave"
            />
            <span className="TimelineAudioLane-label">♪ soundtrack</span>
          </div>
        )}
        {clips.map((c) => (
          <div
            key={c.clip_id}
            ref={(el) => {
              if (el) clipRefs.current.set(c.clip_id, el);
              else clipRefs.current.delete(c.clip_id);
            }}
            className={`TimelineClip ${c.protected ? '' : 'generated'} ${c.transition_in_frames > 0 ? 'hasTransition' : ''} ${c.speed_pct !== 100 ? 'hasSpeed' : ''} ${selected === c.clip_id ? 'selected' : ''} ${dragClipId === c.clip_id ? 'dragging' : ''} ${trimSession?.clipId === c.clip_id ? 'trimming' : ''} ${c.muted ? 'muted' : ''} ${effectDropClip === c.clip_id ? 'effect-drop' : ''} ${c.look && c.look !== 'none' ? 'hasLook' : ''} ${hoverEdge !== null && hoverEdge.clipId === c.clip_id ? (hoverEdge.edge === 'in' ? 'trim-in' : 'trim-out') : ''}`}
            style={{ width: `${clipWidthPx(c.duration, zoom)}px`, minWidth: `${MIN_CLIP_PX}px` }}
            data-clip-start-flicks={c.sequence_start}
            data-clip-end-flicks={clipEnd(c)}
            draggable={!busy && grid !== null}
            onDragStart={(e) => onClipDragStart(e, c.clip_id)}
            onDragEnd={onDragEnd}
            onPointerDown={(e) => onClipPointerDown(e, c.clip_id)}
            onPointerMove={(e) => onClipPointerMove(e, c)}
            onPointerLeave={() => onClipPointerLeave(c)}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              setSelected(c.clip_id);
              onClipSelect?.(c.clip_id);
              setPlayheadFromClientX(e.clientX);
            }}
            title={`clip ${c.clip_id} · media ${c.media_id} · ${timecode(c.duration)}${c.protected ? ' · protected' : ''}${c.muted ? ' · audio muted' : ''}${grid !== null ? ' · drag edge to trim' : ''}`}
          >
            {c.protected && (
              <span className="TimelineClip-lock" role="img" aria-label="Protected clip">
                🔒
              </span>
            )}
            {c.muted && (
              <span className="TimelineClip-mute" role="img" aria-label="Clip audio muted">
                🔇
              </span>
            )}
            {mediaWaves[c.media_id] && (() => {
              const w = mediaWaves[c.media_id];
              const total = w.duration_ms / 1000;
              const secs = (t: { num: string; den: string }) => Number(t.num) / Number(t.den);
              return (
                <Waveform
                  peaks={w.peaks}
                  from={secs(c.source_in) / total}
                  to={secs(c.source_out) / total}
                  className="TimelineClip-wave"
                />
              );
            })()}
            <span className="TimelineClip-name">{mediaNames.get(c.media_id) ?? 'Clip'}</span>
            <span className="TimelineClip-meta">{timecode(c.sequence_start)} · {timecode(c.duration)}{c.transition_in_frames > 0 ? ` · ${c.transition_kind} ${c.transition_in_frames}f` : ''}{c.speed_pct !== 100 ? ` · ${c.speed_pct / 100}×` : ''}{c.look && c.look !== 'none' ? ` · ${c.look}` : ''}</span>
          </div>
        ))}
        {clips.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No clips — mark source in/out and press E in the Source Monitor.
          </div>
        )}
        {dropIndicatorLeft !== null && (
          <div className="TimelineDropIndicator" style={{ left: `${dropIndicatorLeft}px` }} />
        )}
        {markerLeft !== null && <div className="TimelinePlayhead" style={{ left: `${markerLeft}px` }} />}
      </div>
    </div>
  );
}
