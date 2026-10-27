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
import { Panel } from '../components/Panel';

interface StudioProps {
  setScreen: (s: Screen) => void;
}

export function Studio({ setScreen }: StudioProps) {
  const { mode, state, busy, openProject } = useProject();
  const { generationBusy } = useJobs();
  const [showExport, setShowExport] = useState(false);
  const [showExportHistory, setShowExportHistory] = useState(false);
  const [allCollapsed, setAllCollapsed] = useState(false);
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

  const handleToggleAllPanels = () => {
    const next = !allCollapsed;
    setAllCollapsed(next);
    window.dispatchEvent(new CustomEvent('studio-panels-collapse', { detail: { collapsed: next } }));
  };

  return (
    <div className="Studio">
      <div className="Studio-toolbar">
        <button
          type="button"
          className="Studio-toolbar-btn"
          onClick={handleToggleAllPanels}
          aria-label={allCollapsed ? 'Expand all panels' : 'Collapse all panels'}
          title={allCollapsed ? 'Expand all panels' : 'Collapse all panels'}
        >
          {allCollapsed ? '▸ Expand All' : '▾ Collapse All'}
        </button>
      </div>
      <div className="Studio-main">
        <div className="Studio-left">
          <Panel title="Media" collapsible storageKey="media">
            <MediaBin
              media={state.media}
              thumbnails={state.thumbnails}
              selectedId={selectedMediaId}
              onPick={(id) => setSelectedMediaId(id)}
            />
          </Panel>
        </div>
        <div className="Studio-center">
          <Panel title="Source" collapsible storageKey="source">
            <SourceMonitor media={media} usedClipIds={state.timeline.clips.map((c) => c.clip_id)} />
          </Panel>
          <Panel title="Preview" collapsible storageKey="preview">
            <PreviewPane />
          </Panel>
        </div>
        <div className="Studio-right">
          <Panel title="Inspector" collapsible storageKey="inspector">
            <Inspector
              clip={selectedClipId ? state.timeline.clips.find((c) => c.clip_id === selectedClipId) ?? null : null}
              onExport={() => setShowExport(true)}
              onQuickAdjust={() => setScreen('QuickAdjust')}
              onImport={handleImport}
              disabled={busy || generationBusy}
            />
          </Panel>
        </div>
      </div>
      <div className="Studio-bottom">
        <Panel title="Timeline" collapsible storageKey="timeline">
          <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '4px 8px' }}>
            <Button onClick={() => setShowExportHistory(true)} style={{ fontSize: '11px' }}>
              Export History
            </Button>
          </div>
          <Timeline
            selectedClipId={selectedClipId}
            onClipSelect={(id) => setSelectedClipId(id)}
          />
        </Panel>
      </div>
      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
      {showExportHistory && <ExportHistoryDialog onClose={() => setShowExportHistory(false)} />}
    </div>
  );
}
