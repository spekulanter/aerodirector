import { useMemo, useState } from 'react';
import type { Screen } from './types';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { MediaBin } from '../studio/MediaBin';
import { MediaSearchFilter } from '../studio/MediaSearchFilter';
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
  const { mode, state, busy, openProject } = useProject();
  const { generationBusy } = useJobs();
  const [showExport, setShowExport] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [mediaSearch, setMediaSearch] = useState('');
  const filteredMedia = useMemo(() => {
    if (!state) return [];
    const q = mediaSearch.trim().toLowerCase();
    if (!q) return state.media;
    return state.media.filter((m) => m.original_path.toLowerCase().includes(q));
  }, [state, mediaSearch]);
  const media = useMemo(
    () => state?.media.find((m) => m.id === selectedMediaId) ?? null,
    [state, selectedMediaId],
  );

  if (state === null) {
    return (
      <div className="Home">
        <h2>Studio</h2>
        <EmptyState message={mode === 'native' ? 'No project open. New or Open a project first.' : 'Browser demo: create a demo project first (New).'} />
        <div className="Home-actions">
          <Button onClick={async () => { const ok = await openProject(); if (ok) setScreen('Studio'); }}>Open Project</Button>
          <Button onClick={() => setScreen('Home')}>Home</Button>
        </div>
      </div>
    );
  }

  const handleImport = () => {
    if (!busy && !generationBusy) {
      setScreen('Import');
    }
  };

  return (
    <div className="Studio">
      <div className="Studio-main">
        <div className="Studio-left">
          <MediaSearchFilter value={mediaSearch} onChange={setMediaSearch} />
          <MediaBin
            media={filteredMedia}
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
            clip={selectedClipId ? state.timeline.clips.find((c) => c.clip_id === selectedClipId) ?? null : null}
            onExport={() => setShowExport(true)}
            onQuickAdjust={() => setScreen('QuickAdjust')}
            onImport={handleImport}
            disabled={busy || generationBusy}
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
