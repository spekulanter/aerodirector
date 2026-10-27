// Manual timeline: renders real ProjectState clips and forwards keyboard edits
// as revision-checked commands. No client-side timeline mutation.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import type { TimelineClip } from '../bindings';
import { formatId, nextId, parseId, TRACK_V1 } from '../api/ids';
import { formatSeqTime, snapToFlicks } from '../api/time';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { timelineViewIsStale } from '../project/jobSession';
import { PinControls } from './PinControls';
import { protectionToggle } from './protectionModel';
import { reorderAction } from './reorderModel';
import { dragReorderAction } from './dragReorderModel';
import type { ClipBox } from './dragReorderModel';
import { trimAction, trimFromKeyEvent } from './trimModel';
import { resolveManualGrid } from './timelineGrid';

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
  const busy = projectBusy || generationBusy;
  const clips = state?.timeline.clips ?? [];
  const revision = state?.revision.revision ?? '0';
  const [selected, setSelected] = useState<string | null>(externalSelectedId ?? null);
  const [playhead, setPlayhead] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [markerLeft, setMarkerLeft] = useState<number | null>(null);
  const [viewSession, setViewSession] = useState<number | null>(sessionId);
  const [dragClipId, setDragClipId] = useState<string | null>(null);
  const [dropIndicatorLeft, setDropIndicatorLeft] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1.0);
  const [gotoValue, setGotoValue] = useState('');
  const [gotoError, setGotoError] = useState<string | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const toggleInFlight = useRef(false);
  const clipRefs = useRef(new Map<string, HTMLDivElement>());
  const containerRef = useRef<HTMLDivElement | null>(null);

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
    setZoom(1.0);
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
  }, [playhead, clips, revision]);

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

  const selectedClip = clips.find((c) => c.clip_id === selected) ?? null;

  const toggle = protectionToggle({ clips, selectedId: selected, mode, busy });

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

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      if (busy) return;
      // Suppress all timeline hotkeys while a drag is in progress.
      if (dragClipId !== null) return;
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
        // Skip trim if Ctrl/Meta is held without Alt (browser/OS shortcuts).
        // Allow AltGr (Ctrl+Alt on Windows/Linux) for international bracket input.
        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          // Ctrl/Meta without Alt → skip (browser shortcut like Ctrl+Z).
        } else {
          const trim = trimFromKeyEvent(e.shiftKey, e.key);
          if (trim) {
            e.preventDefault();
            // When snap is enabled, use full grid (1 frame); otherwise half-grid (sub-frame).
            const trimGrid = snapEnabled ? grid : (grid !== null ? grid / 2n : null);
            const action = trimAction({ clips, selectedId: selected, edge: trim.edge, extend: trim.extend, busy, grid: trimGrid });
            if (action.kind === 'disabled') {
              setMessage(action.reason);
              return;
            }
            setMessage(null);
            void edit(action.request);
          }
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
        // When snap is enabled, step by full grid (1 frame); otherwise half-grid (sub-frame).
        const step = snapEnabled ? grid : grid / 2n;
        const delta = key === ',' ? -step : step;
        setPlayhead((p) => Math.max(0, Number(snapToFlicks(BigInt(p) + delta, snapEnabled ? grid : step))));
      } else if (key === 'Home') {
        e.preventDefault();
        setPlayhead(0);
      } else if (key === 'End') {
        e.preventDefault();
        const timelineEnd = clips.length > 0 ? Math.max(...clips.map(clipEnd)) : 0;
        setPlayhead(timelineEnd);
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
  }, [busy, selectedClip, playhead, grid, manual.notice, edit, undo, redo, clips, selected, dragClipId, snapEnabled]);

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
    // When snap is enabled, quantize to the frame grid; otherwise use raw position.
    const target = snapEnabled ? Number(snapToFlicks(BigInt(flicks), grid)) : flicks;
    setPlayhead(Math.max(0, target));
  };

  // Drag-and-drop reorder handlers.
  const onClipDragStart = (e: React.DragEvent<HTMLDivElement>, clipId: string) => {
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

  const onTimelineDragOver = (e: React.DragEvent<HTMLDivElement>) => {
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
    setZoom(available / naturalWidth);
    container.scrollLeft = 0;
  };

  const onResetZoom = () => {
    setZoom(1.0);
    const container = containerRef.current;
    if (container) {
      container.scrollLeft = 0;
    }
  };

  const onZoomToClip = () => {
    if (!selectedClip) return;
    const container = containerRef.current;
    if (!container) return;
    const clipDurationSec = selectedClip.duration / 10000000;
    if (clipDurationSec <= 0) return;
    const containerWidth = container.clientWidth;
    if (containerWidth <= 0) return;
    const padding = 32;
    const available = containerWidth - 2 * padding;
    if (available <= 0) return;
    const newZoom = available / clipDurationSec;
    setZoom(newZoom);
    // Calculate scroll position to center the selected clip.
    // Clips render sequentially: clip pixel offset = sum of widths of all preceding clips.
    const clipPixelStart = clips
      .filter((c) => c.sequence_start < selectedClip.sequence_start)
      .reduce((sum, c) => sum + (c.duration / 10000000) * newZoom, 0);
    const clipPixelWidth = clipDurationSec * newZoom;
    container.scrollLeft = clipPixelStart - (containerWidth - clipPixelWidth) / 2;
  };

  const onGotoSubmit = () => {
    if (grid === null) {
      setGotoError(manual.notice);
      return;
    }
    const input = gotoValue.trim();
    if (!input) {
      setGotoError('Enter a frame number or timecode.');
      return;
    }
    // Parse timecode (HH:MM:SS:FF) or frame number
    let targetFrame: number;
    const timecodeMatch = input.match(/^(\d+):(\d{2}):(\d{2}):(\d+)$/);
    if (timecodeMatch) {
      const [, h, m, s, f] = timecodeMatch;
      const hours = parseInt(h, 10);
      const minutes = parseInt(m, 10);
      const seconds = parseInt(s, 10);
      const frames = parseInt(f, 10);
      const fps = Number(grid) / 10000000;
      targetFrame = Math.round((hours * 3600 + minutes * 60 + seconds) * fps + frames);
    } else {
      const frameNum = parseInt(input, 10);
      if (isNaN(frameNum)) {
        setGotoError('Invalid format. Use frame number or HH:MM:SS:FF.');
        return;
      }
      targetFrame = frameNum;
    }
    // Validate against timeline duration
    const maxFrame = Math.max(0, Math.round((end / 10000000) * (Number(grid) / 10000000)));
    if (targetFrame < 0 || targetFrame > maxFrame) {
      setGotoError(`Frame out of range (0-${maxFrame}).`);
      return;
    }
    // Seek playhead
    const targetFlicks = Math.round(targetFrame * 10000000 / (Number(grid) / 10000000));
    setPlayhead(Math.max(0, Number(snapToFlicks(BigInt(targetFlicks), grid))));
    setGotoError(null);
    setGotoValue('');
  };

  const end = clips.length > 0 ? Math.max(...clips.map(clipEnd)) : 0;

  // Clip the playhead is inside (if any) and local time within that clip.
  const playheadClip = clips.find((c) => c.sequence_start <= playhead && playhead < clipEnd(c)) ?? null;
  const playheadLocal = playheadClip ? playhead - playheadClip.sequence_start : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ marginBottom: 'var(--space-2)', display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
        <span>Timeline — click to set playhead, click clip to select</span>
        <span className="StatusMono">playhead {timecode(playhead)}</span>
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
        <button
          type="button"
          className={`Button ${snapEnabled ? 'Button--active' : ''}`}
          aria-pressed={snapEnabled}
          aria-describedby="snap-help"
          title={snapEnabled ? 'Snap to frame grid is ON — click to disable' : 'Snap to frame grid is OFF — click to enable'}
          onClick={() => setSnapEnabled(!snapEnabled)}
        >
          {snapEnabled ? '🧲 ' : '⊘ '}Snap
        </button>
        <span id="snap-help" className="visually-hidden">
          {snapEnabled ? 'Snap enabled: playhead seeks and trims snap to frame grid' : 'Snap disabled: playhead seeks and trims use sub-frame precision'}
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
          aria-label="Reset zoom to 100%"
          title="Reset zoom to 100%"
          onClick={onResetZoom}
        >
          1×
        </button>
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
        <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)', fontSize: '12px' }}>
          <span className="visually-hidden" id="goto-label">Go to frame or timecode</span>
          <input
            type="text"
            value={gotoValue}
            onChange={(e) => {
              setGotoValue(e.target.value);
              setGotoError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onGotoSubmit();
              }
            }}
            placeholder="Frame or HH:MM:SS:FF"
            aria-label="Go to frame or timecode"
            aria-describedby="goto-error"
            style={{
              width: '140px',
              padding: '2px 6px',
              fontSize: '11px',
              border: gotoError ? '1px solid var(--color-danger, #f66)' : '1px solid var(--color-border, #444)',
              borderRadius: '3px',
              background: 'var(--color-surface, #1a1a1a)',
              color: 'var(--color-text, #fff)',
            }}
          />
          <button
            type="button"
            className="Button"
            onClick={onGotoSubmit}
            aria-label="Go to specified frame or timecode"
            title="Go to frame or timecode"
            style={{ fontSize: '11px', padding: '2px 8px' }}
          >
            Go
          </button>
        </label>
        {gotoError && (
          <span id="goto-error" role="alert" style={{ color: 'var(--color-danger, #f66)', fontSize: '11px' }}>
            {gotoError}
          </span>
        )}
      </div>
      <PinControls clips={clips} selectedId={selected} />
      <div style={{ marginBottom: '4px', color: 'var(--color-text-muted)', fontSize: '11px' }}>
        keys: , . playhead {manual.kind === 'authoritative' ? (snapEnabled ? '±1f' : '±½f') : manual.kind === 'demo' ? '±clip' : '±—'} ·
        Home/End timeline start/end ·
        S split · [ ] trim {snapEnabled ? '±1f' : '±½f'} (Shift extends) · M move to playhead · Del delete ·
        Shift+Del ripple · Alt+Shift+←/→ reorder · drag to reorder · Ctrl+Z/Y undo/redo
      </div>
      {grid === null && (
        <div role="status" style={{ color: 'var(--color-text-muted)', fontSize: '11px', marginBottom: '4px' }}>
          {manual.notice}
        </div>
      )}
      {message && (
        <div role="status" aria-live="polite" style={{ color: 'var(--color-danger)', fontSize: '12px', marginBottom: '4px' }}>
          {message}
        </div>
      )}
      <div
        ref={containerRef}
        className="Timeline"
        tabIndex={0}
        onClick={onTimelineClick}
        onDragOver={onTimelineDragOver}
        onDrop={onTimelineDrop}
      >
        {clips.map((c) => (
          <div
            key={c.clip_id}
            ref={(el) => {
              if (el) clipRefs.current.set(c.clip_id, el);
              else clipRefs.current.delete(c.clip_id);
            }}
            className={`TimelineClip ${selected === c.clip_id ? 'selected' : ''} ${dragClipId === c.clip_id ? 'dragging' : ''}`}
            style={{ width: `${Math.max(100, (c.duration / 10000000) * zoom)}px` }}
            draggable={!busy && grid !== null}
            onDragStart={(e) => onClipDragStart(e, c.clip_id)}
            onDragEnd={onDragEnd}
            onClick={(e) => {
              e.stopPropagation();
              setSelected(c.clip_id);
              onClipSelect?.(c.clip_id);
              setPlayheadFromClientX(e.clientX);
            }}
            title={`clip ${c.clip_id} · media ${c.media_id} · ${timecode(c.duration)}${c.protected ? ' · protected' : ''}`}
          >
            {c.protected && (
              <span className="TimelineClip-lock" role="img" aria-label="Protected clip">
                🔒
              </span>
            )}
            Clip {parseId(c.clip_id)?.value.toString(16) ?? c.clip_id}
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
