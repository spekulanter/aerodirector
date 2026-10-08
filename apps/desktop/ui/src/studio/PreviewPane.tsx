import { useState, useEffect, useRef } from 'react';
import { renderPreview } from '../api/mock';
import { ProgressBar } from '../components/ProgressBar';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';

export function PreviewPane() {
  const { mode, state } = useProject();
  const { jobs } = useJobs();
  
  const [renderingDemo, setRenderingDemo] = useState(false);
  const [previewJobId, setPreviewJobId] = useState<number | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  const revision = state?.revision.revision ?? '0';
  const clipsCount = state?.timeline.clips.length ?? 0;
  
  const activeJobIdRef = useRef<number | null>(null);
  activeJobIdRef.current = previewJobId;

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
    if (mode !== 'native' || revision === '0') return;
    
    // Avoid rendering empty timelines
    if (clipsCount === 0) {
      setVideoSrc(null);
      setErrorMsg(null);
      setPreviewJobId(null);
      return;
    }
    
    let cancelled = false;
    
    const runPreview = async () => {
      // Cancel superseded job
      if (activeJobIdRef.current !== null) {
        try {
          await nativeApi.cancelJob(activeJobIdRef.current);
        } catch (e) {
          // ignore
        }
      }
      
      try {
        const id = await nativeApi.renderPreview(revision);
        if (cancelled) return;
        setPreviewJobId(id);
      } catch (e) {
        if (!cancelled) {
          setErrorMsg(String(e));
        }
      }
    };
    
    void runPreview();
    
    return () => {
      cancelled = true;
      if (activeJobIdRef.current !== null) {
        nativeApi.cancelJob(activeJobIdRef.current).catch(() => {});
      }
    };
  }, [mode, revision, clipsCount]);

  const activeJob = previewJobId !== null ? jobs[previewJobId] : null;

  useEffect(() => {
    if (activeJob?.state === 'Done' && activeJob.completion?.path) {
      // Suppress stale results
      if (activeJob.completion.revision === revision) {
        if (isTauriEnvironment()) {
          setVideoSrc(convertFileSrc(activeJob.completion.path));
        } else {
          setVideoSrc(activeJob.completion.path);
        }
        setErrorMsg(null);
      }
    } else if (activeJob?.state === 'Failed' && activeJob.error) {
      setErrorMsg(`${activeJob.error.code}: ${activeJob.error.message}`);
    }
  }, [activeJob, revision]);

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
          <video 
            src={videoSrc} 
            controls 
            style={{ width: '100%', height: '100%', background: '#111', objectFit: 'contain' }} 
          />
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
