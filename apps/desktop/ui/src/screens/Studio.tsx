import { useEffect, useMemo, useState } from 'react';
import type { Screen } from './types';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { MediaBin } from '../studio/MediaBin';
import { SourceMonitor } from '../studio/SourceMonitor';
import { PreviewPane } from '../studio/PreviewPane';
import { Timeline } from '../studio/Timeline';
import { Inspector } from '../studio/Inspector';
import { ExportDialog } from '../studio/ExportDialog';
import { ExportHistoryDialog } from '../studio/ExportHistoryDialog';
import { TitleCardEditor } from '../studio/TitleCardEditor';
import { SubtitleImport } from '../studio/SubtitleImport';
import { EmptyState } from '../components/EmptyState';
import { Button } from '../components/Button';

interface StudioProps {
  setScreen: (s: Screen) => void;
}

export function Studio({ setScreen }: StudioProps) {
  const { mode, state, busy, openProject, refresh } = useProject();
  const { generationBusy } = useJobs();
  const [showExport, setShowExport] = useState(false);
  const [showExportHistory, setShowExportHistory] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const media = useMemo(
    () => state?.media.find((m) => m.id === selectedMediaId) ?? null,
    [state, selectedMediaId],
  );

  // Space bar toggles preview playback — standard NLE transport control.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select|button)$/i.test(target.tagName)) return;
      if (target?.closest('button, [role="button"]')) return;
      if (!state) return;
      const video = document.querySelector('[data-main-preview]') as HTMLVideoElement | null;
      if (!video) return;
      e.preventDefault();
      if (video.paused) {
        void video.play();
      } else {
        video.pause();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [state]);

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
          <MediaBin
            media={state.media}
            thumbnails={state.thumbnails}
            selectedId={selectedMediaId}
            onPick={(id) => setSelectedMediaId(id)}
            onRelinkSuccess={() => void refresh()}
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
          {state.timeline.title_clips.length <= 1 && (
            <TitleCardEditor
              titleClips={state.timeline.title_clips}
              disabled={busy || generationBusy}
            />
          )}
          <SubtitleImport
            titleClips={state.timeline.title_clips}
            disabled={busy || generationBusy}
          />
        </div>
      </div>
      <div className="Studio-bottom">
        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '4px 8px' }}>
          <Button onClick={() => setShowExportHistory(true)} style={{ fontSize: '11px' }}>
            Export History
          </Button>
        </div>
        <Timeline
          selectedClipId={selectedClipId}
          onClipSelect={(id) => setSelectedClipId(id)}
        />
      </div>
      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
      {showExportHistory && <ExportHistoryDialog onClose={() => setShowExportHistory(false)} />}
    </div>
  );
}
