// Manual timeline: renders real ProjectState clips and forwards keyboard edits
// as revision-checked commands. No client-side timeline mutation.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import type { TimelineClip, ColorLabel } from '../bindings';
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

const COLOR_PALETTE: { value: ColorLabel; hex: string; label: string }[] = [
  { value: 'red', hex: '#ef4444', label: 'Red' },
  { value: 'orange', hex: '#f97316', label: 'Orange' },
  { value: 'yellow', hex: '#eab308', label: 'Yellow' },
  { value: 'green', hex: '#22c55e', label: 'Green' },
  { value: 'blue', hex: '#3b82f6', label: 'Blue' },
  { value: 'purple', hex: '#a855f7', label: 'Purple' },
];

function getColorHex(color: ColorLabel | null): string | null {
  if (!color) return null;
  return COLOR_PALETTE.find((c) => c.value === color)?.hex ?? null;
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
        if (selectedClip.locked) {
          setMessage('Clip is locked. Unlock it first to split.');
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
        if (selectedClip.locked) {
          setMessage('Clip is locked. Unlock it first to delete.');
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
            if (selectedClip?.locked) {
              setMessage('Clip is locked. Unlock it first to trim.');
              return;
            }
            const action = trimAction({ clips, selectedId: selected, edge: trim.edge, extend: trim.extend, busy, grid });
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
        if (selectedClip.locked) {
          setMessage('Clip is locked. Unlock it first to move.');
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
        const delta = key === ',' ? -grid : grid;
        setPlayhead((p) => Math.max(0, Number(snapToFlicks(BigInt(p) + delta, grid))));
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
  }, [busy, selectedClip, playhead, grid, manual.notice, edit, undo, redo, clips, selected, dragClipId]);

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
    setPlayhead(Math.max(0, Number(snapToFlicks(BigInt(flicks), grid))));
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
        <span style={{ display: 'inline-flex', gap: '2px', alignItems: 'center' }} aria-label="Clip color label">
          {COLOR_PALETTE.map((c) => (
            <button
              key={c.value}
              type="button"
              className="Button"
              style={{
                width: '20px',
                height: '20px',
                padding: 0,
                backgroundColor: c.hex,
                border: selectedClip?.color_label === c.value ? '2px solid var(--color-text)' : '1px solid var(--color-border)',
                cursor: busy || !selectedClip ? 'not-allowed' : 'pointer',
                opacity: busy || !selectedClip ? 0.5 : 1,
              }}
              disabled={busy || !selectedClip}
              aria-label={`Set label ${c.label}`}
              title={`Set label ${c.label}`}
              onClick={() => void edit({ type: 'set_color_label', clip_id: selectedClip!.clip_id, color: c.value })}
            />
          ))}
          <button
            type="button"
            className="Button"
            style={{
              width: '20px',
              height: '20px',
              padding: 0,
              backgroundColor: 'var(--color-bg)',
              border: selectedClip?.color_label === null ? '2px solid var(--color-text)' : '1px solid var(--color-border)',
              cursor: busy || !selectedClip ? 'not-allowed' : 'pointer',
              opacity: busy || !selectedClip ? 0.5 : 1,
              fontSize: '10px',
            }}
            disabled={busy || !selectedClip}
            aria-label="Clear label"
            title="Clear label"
            onClick={() => void edit({ type: 'set_color_label', clip_id: selectedClip!.clip_id, color: null })}
          >
            ✕
          </button>
        </span>
        <button
          type="button"
          className="Button"
          disabled={busy || !selectedClip}
          aria-label={selectedClip?.locked ? 'Unlock clip' : 'Lock clip'}
          title={selectedClip?.locked ? 'Unlock clip (allow edits)' : 'Lock clip (prevent accidental edits)'}
          onClick={() => void edit({ type: 'set_locked', clip_id: selectedClip!.clip_id, locked: !selectedClip!.locked })}
        >
          {selectedClip?.locked ? '🔒' : '🔓'} {selectedClip?.locked ? 'Locked' : 'Lock'}
        </button>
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
      </div>
      <PinControls clips={clips} selectedId={selected} />
      <div style={{ marginBottom: '4px', color: 'var(--color-text-muted)', fontSize: '11px' }}>
        keys: , . playhead {manual.kind === 'authoritative' ? '±1f' : manual.kind === 'demo' ? '±clip' : '±—'} ·
        Home/End timeline start/end ·
        S split · [ ] trim ±1f (Shift extends) · M move to playhead · Del delete ·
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
            title={`clip ${c.clip_id} · media ${c.media_id} · ${timecode(c.duration)}${c.protected ? ' · protected' : ''}${c.locked ? ' · locked' : ''}${c.color_label ? ` · ${c.color_label} label` : ''}`}
          >
            {c.color_label && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: '3px',
                  backgroundColor: getColorHex(c.color_label) ?? 'transparent',
                  borderTopLeftRadius: '3px',
                  borderTopRightRadius: '3px',
                }}
                aria-hidden="true"
              />
            )}
            {c.locked && (
              <span className="TimelineClip-locked-indicator" role="img" aria-label="Locked clip" style={{ position: 'absolute', top: '2px', right: '2px', fontSize: '10px' }}>
                🔒
              </span>
            )}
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
