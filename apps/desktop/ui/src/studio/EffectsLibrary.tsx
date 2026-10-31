import { useEffect, useMemo, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useProject } from '../project/store';
import { isTauriEnvironment } from '../env';
import type { CreativeLook, TransitionKind } from '../bindings';
import { LOOKS } from './lookModel';
import { lookCss } from './lookCss';
import { transitionFrame } from './liveTransition';
import { MIME_LOOK, MIME_TRANSITION } from './effectDrop';

export const TRANSITIONS: ReadonlyArray<{ value: TransitionKind; label: string }> = [
  { value: 'fade', label: 'Fade' },
  { value: 'dissolve', label: 'Dissolve' },
  { value: 'fadeblack', label: 'Dip to black' },
  { value: 'fadewhite', label: 'Dip to white' },
  { value: 'wipeleft', label: 'Wipe left' },
  { value: 'wiperight', label: 'Wipe right' },
  { value: 'wipeup', label: 'Wipe up' },
  { value: 'wipedown', label: 'Wipe down' },
  { value: 'slideleft', label: 'Slide left' },
  { value: 'slideright', label: 'Slide right' },
  { value: 'slideup', label: 'Slide up' },
  { value: 'slidedown', label: 'Slide down' },
  { value: 'smoothleft', label: 'Soft wipe left' },
  { value: 'smoothright', label: 'Soft wipe right' },
  { value: 'circleopen', label: 'Circle open' },
  { value: 'circleclose', label: 'Circle close' },
  { value: 'radial', label: 'Radial' },
  { value: 'zoomin', label: 'Zoom in' },
  { value: 'pixelize', label: 'Pixelize' },
];

const DEFAULT_TRANSITION_FRAMES = 15;

function TransitionTile({ kind, label, onPick }: { kind: TransitionKind; label: string; onPick: () => void }) {
  const [progress, setProgress] = useState(0.5);
  const [hover, setHover] = useState(false);
  const raf = useRef<number | null>(null);
  useEffect(() => {
    if (!hover) {
      setProgress(0.5);
      return;
    }
    const start = performance.now();
    const tick = () => {
      setProgress(((performance.now() - start) % 1400) / 1400);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [hover]);
  const frame = transitionFrame(kind, progress);
  return (
    <div
      className="FxTile"
      draggable
      role="button"
      tabIndex={0}
      title={`${label}: drag onto a cut, or select the clip after the cut and click`}
      onDragStart={(e) => {
        e.dataTransfer.setData(MIME_TRANSITION, kind);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onPick();
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className="FxTile-preview" style={{ background: frame.backdrop ?? '#000' }}>
        <div className="FxTile-a" style={frame.out as React.CSSProperties} />
        <div className="FxTile-b" style={frame.incoming as React.CSSProperties} />
      </div>
      <span className="FxTile-label">{label}</span>
    </div>
  );
}

/** Looks and transitions that apply instantly: click, or drag onto the timeline. */
export function EffectsLibrary({ selectedClipId }: { selectedClipId: string | null }) {
  const { state, edit, busy } = useProject();
  const [message, setMessage] = useState<string | null>(null);
  const thumb = useMemo(() => {
    const path = state?.thumbnails[0]?.path;
    if (!path) return null;
    return isTauriEnvironment() ? convertFileSrc(path) : path;
  }, [state?.thumbnails]);
  const clips = state?.timeline.clips ?? [];
  const selected = clips.find((c) => c.clip_id === selectedClipId) ?? null;
  const activeLook = (selected?.look && selected.look !== 'none' ? selected.look : null) ?? state?.look ?? 'none';

  const applyLook = (look: CreativeLook) => {
    if (busy) return;
    setMessage(null);
    if (selected) void edit({ type: 'set_clip_look', clip_id: selected.clip_id, look });
    else void edit({ type: 'set_look', look });
  };

  const applyTransition = (kind: TransitionKind) => {
    if (busy) return;
    const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
    const index = selected ? ordered.findIndex((c) => c.clip_id === selected.clip_id) : -1;
    if (!selected || index < 1) {
      setMessage('Select a clip that follows a cut, or drag the transition onto a cut.');
      return;
    }
    setMessage(null);
    void edit({
      type: 'set_transition',
      clip_id: selected.clip_id,
      frames: selected.transition_in_frames > 0 ? selected.transition_in_frames : DEFAULT_TRANSITION_FRAMES,
      kind,
    });
  };

  return (
    <div className="FxLibrary">
      <section>
        <h4>Looks</h4>
        <p className="FxHint">
          Drag onto a clip. Click applies to {selected ? 'the selected clip' : 'the whole video'}.
        </p>
        <div className="FxGrid">
          {LOOKS.map((l) => (
            <div
              key={l.value}
              className={`FxTile${activeLook === l.value ? ' active' : ''}`}
              draggable
              role="button"
              tabIndex={0}
              onDragStart={(e) => {
                e.dataTransfer.setData(MIME_LOOK, l.value);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => applyLook(l.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyLook(l.value);
              }}
            >
              <div
                className="FxTile-preview"
                style={{
                  backgroundImage: thumb ? `url("${thumb}")` : 'linear-gradient(135deg,#8ec5e8,#3f6b4b)',
                  filter: lookCss(l.value),
                }}
              />
              <span className="FxTile-label">{l.label}</span>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h4>Transitions</h4>
        <p className="FxHint">Drag onto a cut between two clips. Hover to see how it moves.</p>
        <div className="FxGrid">
          {TRANSITIONS.map((t) => (
            <TransitionTile key={t.value} kind={t.value} label={t.label} onPick={() => applyTransition(t.value)} />
          ))}
        </div>
      </section>
      {message && <p className="FxMessage" role="status">{message}</p>}
    </div>
  );
}
