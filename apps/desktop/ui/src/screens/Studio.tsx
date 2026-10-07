import React, { useState, useEffect } from 'react';
import { MediaBin } from '../studio/MediaBin';
import { SourceMonitor } from '../studio/SourceMonitor';
import { PreviewPane } from '../studio/PreviewPane';
import { Timeline } from '../studio/Timeline';
import { Inspector } from '../studio/Inspector';
import { ExportDialog } from '../studio/ExportDialog';
import { getTimeline } from '../api/mock';
export function Studio({ setScreen, setSaveState }: any) {
  const [showExport, setShowExport] = useState(false);
  const [rev, setRev] = useState(0);
  return <div className="Studio"><div className="Studio-main"><div className="Studio-left"><MediaBin /></div><div className="Studio-center"><SourceMonitor setRev={setRev} /><PreviewPane rev={rev} /></div><div className="Studio-right"><Inspector onExport={() => setShowExport(true)} onQuickAdjust={() => setScreen('QuickAdjust')} /></div></div><div className="Studio-bottom"><Timeline rev={rev} setRev={setRev} setSaveState={setSaveState} /></div>{showExport && <ExportDialog onClose={() => setShowExport(false)} />}</div>;
}