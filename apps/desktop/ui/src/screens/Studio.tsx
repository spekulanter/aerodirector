import { useMemo, useState } from 'react';
import type { Screen } from './types';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { MediaBin } from '../studio/MediaBin';
import { MediaSearchFilter, type MediaContentFilter, type MediaResolutionFilter } from '../studio/MediaSearchFilter';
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
  const [mediaContentFilter, setMediaContentFilter] = useState<MediaContentFilter>('all');
  const [mediaResolutionFilter, setMediaResolutionFilter] = useState<MediaResolutionFilter>('all');
  const filteredMedia = useMemo(() => {
    if (!state) return [];
    let result = state.media;
    const q = mediaSearch.trim().toLowerCase();
    if (q) {
      result = result.filter((m) => m.original_path.toLowerCase().includes(q));
    }
    if (mediaContentFilter === 'with_audio') {
      result = result.filter((m) => m.has_audio);
    } else if (mediaContentFilter === 'silent') {
      result = result.filter((m) => !m.has_audio);
    }
    if (mediaResolutionFilter === '4k') {
      result = result.filter((m) => m.resolution.height >= 2160);
    } else if (mediaResolutionFilter === '1080p') {
      result = result.filter((m) => m.resolution.height >= 1080 && m.resolution.height < 2160);
    }
    return result;
  }, [state, mediaSearch, mediaContentFilter, mediaResolutionFilter]);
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
          <MediaSearchFilter
            value={mediaSearch}
            onChange={setMediaSearch}
            contentFilter={mediaContentFilter}
            onContentFilterChange={setMediaContentFilter}
            resolutionFilter={mediaResolutionFilter}
            onResolutionFilterChange={setMediaResolutionFilter}
          />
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
