import { useMemo, useState } from 'react';
import type { Screen } from './types';
import { useProject } from '../project/store';
import { MediaBin } from '../studio/MediaBin';
import { SourceMonitor } from '../studio/SourceMonitor';
import { PreviewPane } from '../studio/PreviewPane';
import { Timeline } from '../studio/Timeline';
import { Inspector } from '../studio/Inspector';
import { ExportDialog } from '../studio/ExportDialog';
import { EmptyState } from '../components/EmptyState';
import { Button } from '../components/Button';

interface StudioProps {
  setScreen: (s: Screen) => void;
}

export function Studio({ setScreen }: StudioProps) {
  const { mode, state, openProject } = useProject();
  const [showExport, setShowExport] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const media = useMemo(
    () => state?.media.find((m) => m.id === selectedMediaId) ?? null,
    [state, selectedMediaId],
  );
  const selectedClip = useMemo(
    () => (selectedClipId ? state?.timeline.clips.find((c) => c.clip_id === selectedClipId) ?? null : null),
    [state, selectedClipId],
  );

  if (state === null) {
    return (
      <div className="Home">
        <h2>Studio</h2>
        <EmptyState message={mode === 'native' ? 'No project open. New or Open a project first.' : 'Browser demo: create a demo project first (New).'} />
        <div className="Home-actions">
          <Button onClick={() => void openProject()}>Open Project</Button>
          <Button onClick={() => setScreen('Home')}>Home</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="Studio">
      <div className="Studio-main">
        <div className="Studio-left">
          <MediaBin
            media={state.media}
            thumbnails={state.thumbnails}
            selectedId={selectedMediaId}
            onPick={(id) => setSelectedMediaId(id)}
          />
        </div>
        <div className="Studio-center">
          <SourceMonitor media={media} usedClipIds={state.timeline.clips.map((c) => c.clip_id)} />
          <PreviewPane />
        </div>
        <div className="Studio-right">
          <Inspector
            clip={selectedClip}
            onExport={() => setShowExport(true)}
            onQuickAdjust={() => setScreen('QuickAdjust')}
          />
        </div>
      </div>
      <div className="Studio-bottom">
        <Timeline
          selectedClipId={selectedClipId}
          onClipSelect={(id) => setSelectedClipId(id)}
        />
      </div>
      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
    </div>
  );
}
