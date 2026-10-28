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
import { buildAppendRequests } from '../studio/appendSelectedModel';

interface StudioProps {
  setScreen: (s: Screen) => void;
}

export function Studio({ setScreen }: StudioProps) {
  const { mode, state, openProject, edit, busy } = useProject();
  const [showExport, setShowExport] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);

  const media = useMemo(
    () => state?.media.find((m) => m.id === lastClickedId) ?? null,
    [state, lastClickedId],
  );

  const handleMediaPick = (id: string, event: { shiftKey: boolean; ctrlKey: boolean; rangeIds?: string[] }) => {
    if (event.shiftKey && event.rangeIds) {
      setSelectedIds(new Set(event.rangeIds));
    } else if (event.ctrlKey) {
      const newSet = new Set(selectedIds);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      setSelectedIds(newSet);
    } else {
      setSelectedIds(new Set([id]));
    }
    setLastClickedId(id);
  };

  const handleAppendSelected = () => {
    if (!state || selectedIds.size === 0) return;
    const requests = buildAppendRequests(
      selectedIds,
      state.media,
      state.timeline.clips.map((c) => c.clip_id),
    );
    if (requests.length === 0) return;
    void edit(requests);
  };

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
            selectedIds={selectedIds}
            onPick={handleMediaPick}
            onAppendSelected={handleAppendSelected}
            busy={busy}
          />
        </div>
        <div className="Studio-center">
          <SourceMonitor media={media} usedClipIds={state.timeline.clips.map((c) => c.clip_id)} />
          <PreviewPane />
        </div>
        <div className="Studio-right">
          <Inspector
            onExport={() => setShowExport(true)}
            onQuickAdjust={() => setScreen('QuickAdjust')}
          />
        </div>
      </div>
      <div className="Studio-bottom">
        <Timeline />
      </div>
      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
    </div>
  );
}
