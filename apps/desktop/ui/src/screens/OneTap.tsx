import { useState, useEffect } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { OneTapStyle } from '../bindings';

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  const { mode, state, refresh } = useProject();
  const { jobs, reconcileJob } = useJobs();
  
  const [style, setStyle] = useState<OneTapStyle>('Highlight');
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(30);
  const [customDuration, setCustomDuration] = useState<string>('15');
  
  const [jobId, setJobId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  const activeJob = jobId !== null ? jobs[jobId] : null;

  const isEligible = mode === 'native' && state !== null;
  const hasMedia = isEligible && state.media.length > 0;
  const isTimelineEmpty = isEligible && state.timeline.clips.length === 0;

  useEffect(() => {
    // If job completes, we can trigger refresh
    if (activeJob && (activeJob.state === 'Done' || activeJob.completion)) {
      // Job completed successfully or applied but autosave failed
      // Refresh to pull the new timeline
      void refresh().then(() => {
        // We could automatically navigate back or show a success message
        // The brief says: "On actual completion refresh real project and navigate/show normal editable timeline"
        // Wait, what if there's an autosave_failed error? We should probably show it before navigating away,
        // or navigate to Studio and let the general Project error/notice banner show it?
        // Actually, let's just show it here if it failed autosave, otherwise navigate to Studio immediately.
        if (activeJob.error?.code !== 'autosave_failed') {
          setScreen('Studio');
        }
      });
    }
  }, [activeJob?.state, activeJob?.completion, activeJob?.error?.code, refresh, setScreen]);

  const handleSubmit = async () => {
    setErrorMsg(null);
    try {
      if (!isEligible || !state) return;
      const targetSeconds = durationPreset === 'custom' ? parseInt(customDuration, 10) : durationPreset;
      if (isNaN(targetSeconds) || targetSeconds <= 0) {
        throw new Error('Duration must be a positive integer.');
      }
      const id = await nativeApi.oneTap(state.revision.revision, style, targetSeconds);
      setJobId(id);
      await reconcileJob(id);
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  const handleCancel = async () => {
    if (jobId !== null) {
      try {
        await nativeApi.cancelJob(jobId);
      } catch (e) {
        setErrorMsg(String(e));
      }
    }
  };

  return (
    <div className="Home">
      <h2>One Tap</h2>
      
      {!isEligible && <ErrorBanner message="One Tap requires a real native project." />}
      {isEligible && !hasMedia && <ErrorBanner message="Please import media into the project before running One Tap." />}
      {isEligible && !isTimelineEmpty && (
        <ErrorBanner message="The timeline is not empty. Manual material preservation and regeneration is not available yet. Please use an empty timeline." />
      )}
      
      {errorMsg && <ErrorBanner message={errorMsg} />}
      
      {activeJob?.error && !activeJob.completion && (
         <ErrorBanner message={`${activeJob.error.code}: ${activeJob.error.message}`} />
      )}
      
      {activeJob?.completion && activeJob?.error?.code === 'autosave_failed' && (
         <ErrorBanner message={`One Tap applied to timeline successfully, but failed to save project: ${activeJob.error.message}`} />
      )}
      
      {activeJob ? (
        <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div>One Tap... {activeJob.state}</div>
          {activeJob.percent !== null ? (
            <ProgressBar progress={activeJob.percent} />
          ) : activeJob.frames_done !== null && activeJob.total_frames !== null && activeJob.total_frames > 0 ? (
            <ProgressBar progress={(activeJob.frames_done / activeJob.total_frames) * 100} />
          ) : null}
          
          <div className="Home-actions" style={{ marginTop: '20px' }}>
            {(activeJob.state === 'Running' || activeJob.state === 'Queued') && (
              <Button onClick={() => void handleCancel()}>Cancel One Tap</Button>
            )}
            {(activeJob.state === 'Failed' || activeJob.state === 'Cancelled' || activeJob.completion) && (
              <Button onClick={() => setScreen('Studio')}>Go to Studio</Button>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '400px', margin: '0 auto' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Style</strong></label>
            <label>
              <input type="radio" checked={style === 'Highlight'} onChange={() => setStyle('Highlight')} />
              Highlight
            </label>
            <label>
              <input type="radio" checked={style === 'Cinematic'} onChange={() => setStyle('Cinematic')} />
              Cinematic
            </label>
          </div>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Target Duration</strong></label>
            {[30, 60, 90].map(secs => (
              <label key={secs}>
                <input type="radio" checked={durationPreset === secs} onChange={() => setDurationPreset(secs)} />
                {secs} seconds
              </label>
            ))}
            <label>
              <input type="radio" checked={durationPreset === 'custom'} onChange={() => setDurationPreset('custom')} />
              Custom
              {durationPreset === 'custom' && (
                <input 
                  type="number" 
                  value={customDuration} 
                  onChange={e => setCustomDuration(e.target.value)}
                  style={{ marginLeft: '8px', width: '60px' }}
                  min="1"
                  step="1"
                />
              )}
            </label>
          </div>

          <div className="Home-actions" style={{ marginTop: '20px' }}>
            <Button onClick={() => setScreen('Home')}>Back</Button>
            <Button 
              primary 
              onClick={() => void handleSubmit()} 
              disabled={!isEligible || !hasMedia || !isTimelineEmpty}
            >
              Generate
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
