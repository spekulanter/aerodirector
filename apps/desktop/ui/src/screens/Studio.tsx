import { useEffect, useMemo, useState } from 'react';
import type { Screen } from './types';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { MediaBin } from '../studio/MediaBin';
import { SourceMonitor } from '../studio/SourceMonitor';
import { PreviewPane } from '../studio/PreviewPane';
import { LivePreview } from '../studio/LivePreview';
import { EffectsLibrary } from '../studio/EffectsLibrary';
import { Timeline } from '../studio/Timeline';
import { Inspector } from '../studio/Inspector';
import { ExportDialog } from '../studio/ExportDialog';
import { ExportHistoryDialog } from '../studio/ExportHistoryDialog';
import { AiDirectorDialog } from '../studio/AiDirectorDialog';
import { EmptyState } from '../components/EmptyState';
import { Button } from '../components/Button';
import { nativeApi, CommandError } from '../api/native';
import { computeProjectStats, formatProjectSummary } from '../studio/projectStats';
import { formatSeqTime, parseFrameRate } from '../api/time';

interface StudioProps {
  setScreen: (s: Screen) => void;
}

const kbdStyle: React.CSSProperties = {
  fontFamily: 'monospace',
  fontSize: '10px',
  background: 'var(--color-bg-base)',
  border: '1px solid var(--color-border)',
  borderRadius: '3px',
  padding: '1px 5px',
  marginRight: '4px',
};

export function Studio({ setScreen }: StudioProps) {
  const { mode, state, busy, openProject, sequenceRate } = useProject();
  const { generationBusy } = useJobs();
  const [showExport, setShowExport] = useState(false);
  const [showExportHistory, setShowExportHistory] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [exactPreview, setExactPreview] = useState(false);
  const [leftTab, setLeftTab] = useState<'media' | 'effects'>('media');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  // Show something in the Source Monitor right away: the first media in the bin.
  const firstMediaId = state?.media[0]?.id ?? null;
  useEffect(() => {
    if (selectedMediaId === null && firstMediaId !== null) setSelectedMediaId(firstMediaId);
  }, [selectedMediaId, firstMediaId]);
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

  const handleRelink = async (id: string) => {
    try {
      await nativeApi.relinkMedia(id);
    } catch (e) {
      window.alert(e instanceof CommandError ? e.message : 'Relink failed.');
    }
  };

  return (
    <div className="Studio">
      <div className="Studio-main">
        <div className="Studio-left">
          <div className="LeftTabs" role="tablist" aria-label="Library">
            <button type="button" role="tab" aria-selected={leftTab === 'media'} className={leftTab === 'media' ? 'active' : ''} onClick={() => setLeftTab('media')}>Media</button>
            <button type="button" role="tab" aria-selected={leftTab === 'effects'} className={leftTab === 'effects' ? 'active' : ''} onClick={() => setLeftTab('effects')}>Effects</button>
          </div>
          {leftTab === 'effects' ? <EffectsLibrary selectedClipId={selectedClipId} /> : <MediaBin
            media={state.media}
            thumbnails={state.thumbnails}
            selectedId={selectedMediaId}
            onPick={(id) => setSelectedMediaId(id)}
            onClearSelection={() => setSelectedMediaId(null)}
            onImport={handleImport}
            importDisabled={busy || generationBusy}
            missingIds={state.missing_media}
            onRelink={mode === 'native' ? (id) => { void handleRelink(id); } : undefined}
          />}
        </div>
        <div className="Studio-center">
          <SourceMonitor media={media} usedClipIds={state.timeline.clips.map((c) => c.clip_id)} selectedClipId={selectedClipId} />
          {mode === 'native' && !exactPreview ? (
            <LivePreview onExact={() => setExactPreview(true)} />
          ) : (
            <div className="Monitor-wrap">
              {mode === 'native' && (
                <button type="button" className="Button Monitor-switch" onClick={() => setExactPreview(false)}>
                  Back to live preview
                </button>
              )}
              <PreviewPane />
            </div>
          )}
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

          <Button 
            onClick={() => setShowShortcuts(!showShortcuts)} 
            style={{ fontSize: '11px' }}
            aria-expanded={showShortcuts}
            aria-controls="studio-shortcuts-panel"
          >
            {showShortcuts ? 'Hide Shortcuts' : 'Shortcuts'}
          </Button>
          <Button onClick={() => setShowExportHistory(true)} style={{ fontSize: '11px' }}>
            Export History
          </Button>
          {mode === 'native' && (
            <Button onClick={() => setShowAi(true)} style={{ fontSize: '11px' }} disabled={busy || generationBusy}>
              AI Director
            </Button>
          )}
        </div>
        {showShortcuts && (
          <div 
            id="studio-shortcuts-panel"
            role="region"
            aria-label="Keyboard shortcuts quick reference"
            style={{
              padding: '8px 12px',
              background: 'var(--color-bg-panel)',
              borderTop: '1px solid var(--color-border)',
              fontSize: '11px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '12px',
              maxHeight: '120px',
              overflowY: 'auto',
            }}
          >
            <div>
              <div style={{ fontWeight: 600, marginBottom: '4px', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em' }}>Timeline</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div><kbd style={kbdStyle}>S</kbd> Split clip</div>
                <div><kbd style={kbdStyle}>M</kbd> Move to playhead</div>
                <div><kbd style={kbdStyle}>Del</kbd> Delete clip</div>
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: '4px', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em' }}>Source Monitor</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div><kbd style={kbdStyle}>I</kbd> Mark in <kbd style={kbdStyle}>O</kbd> Mark out</div>
                <div><kbd style={kbdStyle}>E</kbd> Append to timeline</div>
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: '4px', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em' }}>Playback</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div><kbd style={kbdStyle}>Space</kbd> Play/Pause</div>
                <div><kbd style={kbdStyle}>←</kbd><kbd style={kbdStyle}>→</kbd> Step frame</div>
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: '4px', color: 'var(--color-text-muted)', textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.05em' }}>More</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div><kbd style={kbdStyle}>?</kbd> Full shortcuts list</div>
                <div><kbd style={kbdStyle}>Ctrl+Z</kbd> Undo</div>
              </div>
            </div>
          </div>
        )}
        <Timeline
          selectedClipId={selectedClipId}
          onClipSelect={(id) => setSelectedClipId(id)}
        />
      </div>
      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
      {showExportHistory && <ExportHistoryDialog onClose={() => setShowExportHistory(false)} />}
      {showAi && <AiDirectorDialog onClose={() => setShowAi(false)} />}
    </div>
  );
}
