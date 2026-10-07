import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { listMedia, importFiles, getTimeline, applyEdit, undo, redo, exportVideo, mockMedia } from './api/mock';
import { TimelineView } from './api/types';
import '../style.css';

type Screen = 'Home' | 'Import' | 'Studio' | 'OneTap' | 'QuickAdjust';

function App() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [saveState, setSaveState] = useState('Saved');

  return (
    <div className="AppShell">
      <div className="TopBar">
        <div className="TopBar-title">AeroDirector Project</div>
        <div className="TopBar-status">{saveState}</div>
      </div>
      <div className="Screen">
        {screen === 'Home' && <Home setScreen={setScreen} />}
        {screen === 'Import' && <Import setScreen={setScreen} />}
        {screen === 'Studio' && <Studio setScreen={setScreen} setSaveState={setSaveState} />}
        {screen === 'OneTap' && <OneTap setScreen={setScreen} />}
        {screen === 'QuickAdjust' && <QuickAdjust setScreen={setScreen} />}
      </div>
    </div>
  );
}

function Home({ setScreen }: { setScreen: (s: Screen) => void }) {
  return (
    <div className="Home">
      <h1>Recent Projects</h1>
      <div style={{ color: 'var(--color-text-muted)' }}>No recent projects.</div>
      <div className="Home-actions">
        <button className="Button Button--primary" onClick={() => setScreen('Studio')}>New Project</button>
        <button className="Button" onClick={() => setScreen('Import')}>Import Footage</button>
        <button className="Button" onClick={() => setScreen('OneTap')}>One Tap</button>
      </div>
    </div>
  );
}

function Import({ setScreen }: { setScreen: (s: Screen) => void }) {
  const [importing, setImporting] = useState(false);
  const handleImport = async () => {
    setImporting(true);
    await importFiles([]);
    setImporting(false);
    setScreen('Studio');
  };
  return (
    <div className="Home">
      <h2>Import Media</h2>
      <div className="Home-actions">
        <button className="Button" onClick={handleImport} disabled={importing}>
          {importing ? 'Importing...' : 'Choose Files'}
        </button>
        <button className="Button" onClick={handleImport} disabled={importing}>Choose DCIM Folder</button>
        <button className="Button" onClick={() => setScreen('Home')} disabled={importing}>Cancel</button>
      </div>
    </div>
  );
}

function Studio({ setScreen, setSaveState }: { setScreen: (s: Screen) => void, setSaveState: (s: string) => void }) {
  const [timeline, setTimeline] = useState<TimelineView>({ clips: [] });
  const [showExport, setShowExport] = useState(false);
  const [exportProgress, setExportProgress] = useState(-1);
  const [rev, setRev] = useState(0);

  useEffect(() => {
    getTimeline().then(setTimeline);
  }, [rev]);

  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      setSaveState('Saving...');
      if (e.key === 's' || e.key === 'S') {
        // split
      } else if (e.key === 'Delete') {
        if (e.shiftKey) {
            // ripple delete
        } else {
            // delete
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        if (e.shiftKey) {
          await redo(0);
        } else {
          await undo(0);
        }
        setRev(r => r + 1);
      } else if (e.key === 'e' || e.key === 'E') {
        await applyEdit(0, {
            type: 'append',
            clip_id: Date.now(),
            media_id: mockMedia[0].id,
            source_in: { num: 0, den: 1 },
            source_out: { num: 30000, den: 1001 }
        });
        setRev(r => r + 1);
      }
      setSaveState('Saved');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="Studio">
      <div className="Studio-main">
        <div className="Studio-left">
          <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)' }}>Media Bin</div>
          <div className="MediaBin">
            {mockMedia.map(m => (
              <div key={m.id} className="MediaItem" onClick={() => {}}>
                <div className="MediaItem-thumb" />
                <div className="MediaItem-title">{m.original_path}</div>
                <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
                  {m.resolution.width}x{m.resolution.height} @ {m.frame_rate.num/m.frame_rate.den}fps
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="Studio-center">
          <div className="Monitor">Source Monitor (Press I/O to mark in/out)</div>
          <div className="Monitor">Timeline Preview</div>
        </div>
        <div className="Studio-right">
          <h3>Inspector</h3>
          <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
          <button className="Button Button--primary" style={{ marginTop: 'var(--space-4)', width: '100%' }} onClick={() => setShowExport(true)}>Export</button>
          <button className="Button" style={{ marginTop: 'var(--space-2)', width: '100%' }} onClick={() => setScreen('QuickAdjust')}>Quick Adjust</button>
        </div>
      </div>
      <div className="Studio-bottom">
        <div style={{ marginBottom: 'var(--space-2)' }}>Timeline (Press 'E' to append mock clip)</div>
        <div className="Timeline">
          {timeline.clips.map(c => (
            <div key={c.clip_id} className="TimelineClip">
              Clip {c.clip_id}
            </div>
          ))}
        </div>
      </div>
      {showExport && (
        <div className="Modal-overlay">
          <div className="Modal">
            <h2>Export Video</h2>
            {exportProgress >= 0 ? (
                <div>Progress: {exportProgress}%</div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <label><input type="radio" name="res" defaultChecked /> 1080p</label>
                    <label><input type="radio" name="res" /> 4K30</label>
                </div>
            )}
            <div className="Modal-actions">
                <button className="Button" onClick={() => { setShowExport(false); setExportProgress(-1); }} disabled={exportProgress >= 0 && exportProgress < 100}>Close</button>
                <button className="Button Button--primary" disabled={exportProgress >= 0} onClick={async () => {
                    setExportProgress(0);
                    await exportVideo(p => setExportProgress(p));
                }}>Start Export</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OneTap({ setScreen }: { setScreen: (s: Screen) => void }) {
  return (
    <div className="Home">
      <h2>One Tap</h2>
      <div className="Home-actions">
        <button className="Button" onClick={() => setScreen('Home')}>Back</button>
      </div>
    </div>
  );
}

function QuickAdjust({ setScreen }: { setScreen: (s: Screen) => void }) {
  return (
    <div className="Home">
      <h2>Quick Adjust</h2>
      <div className="Home-actions">
        <button className="Button" onClick={() => setScreen('Studio')}>Back</button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
