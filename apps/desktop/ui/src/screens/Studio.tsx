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
import { EmptyState } from '../components/EmptyState';
import { Button } from '../components/Button';
import { computeProjectStats, formatProjectSummary } from '../studio/projectStats';
import { formatSeqTime, parseFrameRate } from '../api/time';

interface StudioProps {
  setScreen: (s: Screen) => void;
}

export function Studio({ setScreen }: StudioProps) {
  const { mode, state, busy, openProject, sequenceRate } = useProject();
  const { generationBusy } = useJobs();
  const [showExport, setShowExport] = useState(false);
  const [showExportHistory, setShowExportHistory] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const media = useMemo(
    () => state?.media.find((m) => m.id === selectedMediaId) ?? null,
    [state, selectedMediaId],
  );
  const stats = useMemo(() => computeProjectStats(state), [state]);
  const formatDuration = useMemo(() => {
    const rate = sequenceRate ? parseFrameRate(sequenceRate) : null;
    const fpsNum = rate ? Number(rate.num) : 30;
    const fpsDen = rate ? Number(rate.den) : 1;
    return (flicks: number) => formatSeqTime(flicks, fpsNum, fpsDen);
  }, [sequenceRate]);
  const summary = useMemo(() => formatProjectSummary(stats, formatDuration), [stats, formatDuration]);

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
            onImport={handleImport}
            importDisabled={busy || generationBusy}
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
            onOneTap={() => setScreen('OneTap')}
            onImport={handleImport}
            disabled={busy || generationBusy}
          />
        </div>
      </div>
      <div className="Studio-bottom">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px' }}>
          {summary ? (
            <span className="StatusMono" style={{ fontSize: '11px' }} aria-label="Project statistics">
              {summary}
              {stats.protectedClipCount > 0 && <> · 🔒 {stats.protectedClipCount}</>}
              {stats.hasAudio && <> · 🔊</>}
            </span>
          ) : (
            <span className="StatusMono" style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>
              No clips on timeline
            </span>
          )}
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
