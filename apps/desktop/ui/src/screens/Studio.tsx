import { useState } from 'react';
import type { Screen } from '../App';
import { MediaBin } from '../studio/MediaBin';
import { SourceMonitor } from '../studio/SourceMonitor';
import { PreviewPane } from '../studio/PreviewPane';
import { Timeline } from '../studio/Timeline';
import { Inspector } from '../studio/Inspector';
import { ExportDialog } from '../studio/ExportDialog';

interface StudioProps {
  setScreen: (s: Screen) => void;
  setSaveState: (s: string) => void;
}

export function Studio({ setScreen, setSaveState }: StudioProps) {
  const [showExport, setShowExport] = useState(false);
  const [rev, setRev] = useState(0);
  return (
    <div className="Studio">
      <div className="Studio-main">
        <div className="Studio-left">
          <MediaBin />
        </div>
        <div className="Studio-center">
          <SourceMonitor setRev={setRev} />
          <PreviewPane rev={rev} />
        </div>
        <div className="Studio-right">
          <Inspector
            onExport={() => setShowExport(true)}
            onQuickAdjust={() => setScreen('QuickAdjust')}
          />
        </div>
      </div>
      <div className="Studio-bottom">
        <Timeline rev={rev} setRev={setRev} setSaveState={setSaveState} />
      </div>
      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
    </div>
  );
}
