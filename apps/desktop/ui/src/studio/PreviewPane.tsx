import { useState, useEffect, useRef, useCallback } from 'react';
import { renderPreview } from '../api/mock';
import { ProgressBar } from '../components/ProgressBar';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { isFreshCompletion } from '../project/jobReducer';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

export function PreviewPane() {
  const { mode, state } = useProject();
  const { jobs } = useJobs();

  const [renderingDemo, setRenderingDemo] = useState(false);
  const [previewJobId, setPreviewJobId] = useState<number | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const revision = state?.revision.revision ?? '0';
  const clipsCount = state?.timeline.clips.length ?? 0;

  // The id of the preview job we currently consider authoritative for the
  // shown revision. A ref (not state) so a superseded effect's cleanup can read
  // the id that the in-flight submit eventually produced and cancel it.
  const activeJobIdRef = useRef<number | null>(null);

  const cancelActive = useCallback(() => {
    const id = activeJobIdRef.current;
    if (id === null) return;
    activeJobIdRef.current = null;
    nativeApi.cancelJob(id).catch(() => {
      // Already terminal / unknown: nothing left to cancel.
    });
  }, []);

  useEffect(() => {
    if (mode !== 'demo' || revision === '0') return;
    setRenderingDemo(true);
    let cancelled = false;
    renderPreview().then(() => {
      if (!cancelled) setRenderingDemo(false);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, revision]);

  useEffect(() => {
    if (mode !== 'native') return;

    // Never render an empty timeline, and drop any prior preview so a stale
    // clip cannot linger after the timeline is cleared.
    if (revision === '0' || clipsCount === 0) {
      cancelActive();
      setVideoSrc(null);
      setErrorMsg(null);
      setPreviewJobId(null);
      return;
    }

    let superseded = false;
    let submittedId: number | null = null;

    const runPreview = async () => {
      // Supersede any preview still running for an older revision before we
      // submit a new one.
      cancelActive();
      setVideoSrc(null);
      setErrorMsg(null);

      try {
        const id = await nativeApi.renderPreview(revision);
        // The command returned, but the revision may have changed while it was
        // in flight. If so this job is orphaned: cancel it and keep nothing.
        if (superseded) {
          nativeApi.cancelJob(id).catch(() => {});
          return;
        }
        submittedId = id;
        activeJobIdRef.current = id;
        setPreviewJobId(id);
      } catch (e) {
        if (!superseded) setErrorMsg(String(e));
      }
    };

    void runPreview();

    return () => {
      superseded = true;
      // If the submit had already resolved, cancel it; if it resolved later the
      // in-flight branch above cancels it. Either way no orphan preview survives.
      if (submittedId !== null && activeJobIdRef.current === submittedId) {
        cancelActive();
      }
    };
  }, [mode, revision, clipsCount, cancelActive]);

  const activeJob = previewJobId !== null ? jobs[previewJobId] : null;

  useEffect(() => {
    if (!activeJob) return;
    // Only a completion produced for the revision we are showing is adopted;
    // anything older is suppressed as stale.
    if (activeJob.state === 'Done') {
      if (activeJob.completion?.path && isFreshCompletion(activeJob.completion.revision, revision)) {
        setVideoSrc(isTauriEnvironment() ? convertFileSrc(activeJob.completion.path) : activeJob.completion.path);
        setErrorMsg(null);
      }
    } else if (activeJob.state === 'Failed' && activeJob.error) {
      setErrorMsg(`${activeJob.error.code}: ${activeJob.error.message}`);
    } else if (activeJob.state === 'Cancelled') {
      setVideoSrc(null);
    }
  }, [activeJob, revision]);

  useEffect(() => {
    const el = videoRef.current;
    if (el) el.playbackRate = playbackRate;
  }, [playbackRate, videoSrc]);

  const cyclePlaybackRate = useCallback(() => {
    setPlaybackRate((r) => {
      const idx = PLAYBACK_RATES.indexOf(r as typeof PLAYBACK_RATES[number]);
      return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    });
  }, []);

  const toggleLoop = useCallback(() => {
    setLoopEnabled((prev) => !prev);
  }, []);

  if (mode === 'native') {
    const isRendering = activeJob && (activeJob.state === 'Running' || activeJob.state === 'Queued');
    const framesDone = activeJob?.frames_done ?? 0;
    const totalFrames = activeJob?.total_frames ?? 1;
    const progress = totalFrames > 0 ? (framesDone / totalFrames) * 100 : 0;

    return (
      <div className="Monitor" style={{ flexDirection: 'column', flex: 1, position: 'relative' }}>
        {clipsCount === 0 ? (
          <div style={{ color: 'var(--color-text-muted)' }}>Empty timeline</div>
        ) : errorMsg ? (
          <div style={{ color: 'var(--color-error)' }}>{errorMsg}</div>
        ) : isRendering ? (
          <div style={{ width: '80%', textAlign: 'center' }}>
            Rendering preview...
            <ProgressBar progress={progress} />
          </div>
        ) : videoSrc ? (
          <div style={{ position: 'relative', width: '100%', height: '100%' }}>
            <video
              ref={videoRef}
              src={videoSrc}
              controls
              loop={loopEnabled}
              style={{ width: '100%', height: '100%', background: '#111', objectFit: 'contain' }}
            />
            <button
              type="button"
              className="Button"
              aria-label={`Playback speed ${playbackRate}x. Click to change.`}
              title={`Playback speed: ${playbackRate}x`}
              onClick={cyclePlaybackRate}
              style={{
                position: 'absolute',
                bottom: 'var(--space-1)',
                right: 'var(--space-1)',
                padding: '2px 6px',
                fontSize: '10px',
                opacity: 0.85,
              }}
            >
              {playbackRate}x
            </button>
            <button
              type="button"
              className="Button"
              aria-label={loopEnabled ? 'Loop playback on. Click to disable.' : 'Loop playback off. Click to enable.'}
              title={loopEnabled ? 'Loop: on' : 'Loop: off'}
              onClick={toggleLoop}
              style={{
                position: 'absolute',
                bottom: 'var(--space-1)',
                left: 'var(--space-1)',
                padding: '2px 6px',
                fontSize: '10px',
                opacity: loopEnabled ? 1 : 0.5,
              }}
            >
              🔁
            </button>
          </div>
        ) : (
          <div style={{ color: 'var(--color-text-muted)' }}>Preparing...</div>
        )}
      </div>
    );
  }

  return (
    <div className="Monitor" style={{ flex: 1 }}>
      {renderingDemo ? (
        <div style={{ width: '80%' }}>Rendering preview (demo)…<ProgressBar progress={50} /></div>
      ) : (
        <video style={{ width: '100%', height: '100%', background: '#111' }} poster="" />
      )}
    </div>
  );
}
