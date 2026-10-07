import { useState, useEffect } from 'react';
import { getTimeline, applyEdit, undo, redo } from '../api/mock';
import type { TimelineView } from '../api/types';

interface TimelineProps {
  rev: number;
  setRev: (updater: (r: number) => number) => void;
  setSaveState: (s: string) => void;
}

export function Timeline({ rev, setRev, setSaveState }: TimelineProps) {
  const [timeline, setTimeline] = useState<TimelineView>({ clips: [] });
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    getTimeline().then(setTimeline);
  }, [rev]);
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      setSaveState('Saving...');
      if (e.key === 's' || e.key === 'S') {
        if (selected) {
          await applyEdit('0', {
            type: 'split',
            clip_id: selected,
            at: 0,
            right_clip_id: Date.now().toString(),
          });
        }
        setRev((r) => r + 1);
      } else if (e.key === 'Delete') {
        if (selected) {
          if (e.shiftKey) {
            await applyEdit('0', { type: 'ripple_delete', track_id: '0', range: { start: 0, end: 10000 } });
          } else {
            await applyEdit('0', { type: 'delete', clip_id: selected });
          }
          setRev((r) => r + 1);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        if (e.shiftKey) await redo();
        else await undo();
        setRev((r) => r + 1);
      }
      setSaveState('Saved');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selected, setRev, setSaveState]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ marginBottom: 'var(--space-2)' }}>Timeline (Click ruler to set playhead, click clip to select)</div>
      <div className="Timeline">
        {timeline.clips.map(c => (
          <div
            key={c.clip_id}
            className={`TimelineClip ${selected === c.clip_id ? 'selected' : ''}`}
            style={{ width: `${Math.max(100, c.duration / 10000000)}px` }}
            onClick={() => setSelected(c.clip_id)}
          >Clip {c.clip_id}</div>
        ))}
      </div>
    </div>
  );
}
