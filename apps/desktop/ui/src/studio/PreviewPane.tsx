import { useState, useEffect, useRef, useCallback } from 'react';
import { renderPreview } from '../api/mock';
import { ProgressBar } from '../components/ProgressBar';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { isFreshCompletion } from '../project/jobReducer';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { formatPreviewError } from './previewModelError';
import { PREVIEW_IDLE_INITIAL, PREVIEW_IDLE_MS, reducePreviewIdle, type PreviewIdleState } from './previewIdleSchedule';
import { parseFrameRate } from '../api/time';
import { timeToFrame, frameToTime, frameTimecode, clampFrame } from './previewTransport';
import { formatResolution } from './previewResolution';
import { feedbackForToggle, FEEDBACK_DURATION_MS, type FeedbackIcon } from './previewFeedback';

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function PreviewPane() {
  const { mode, state, sequenceRate } = useProject();
  const { jobs } = useJobs();

  const [renderingDemo, setRenderingDemo] = useState(false);
  const [previewJobId, setPreviewJobId] = useState<number | null>(null);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [resolution, setResolution] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [feedbackIcon, setFeedbackIcon] = useState<FeedbackIcon | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revision = state?.revision.revision ?? '0';
  const clipsCount = state?.timeline.clips.length ?? 0;
  const monitorRef = useRef<HTMLDivElement>(null);

  // The id of the preview job we currently consider authoritative for the
  // shown revision. A ref (not state) so a superseded effect's cleanup can read
  // the id that the in-flight submit eventually produced and cancel it.
  const activeJobIdRef = useRef<number | null>(null);

  // Coalescing schedule for revision-triggered renders: rapid revisions only
  // re-arm the idle window; the render submits once the window elapses.
  const idleRef = useRef<PreviewIdleState>(PREVIEW_IDLE_INITIAL);

  const cancelActive = useCallback(() => {
    const id = activeJobIdRef.current;
    if (id === null) return;
    activeJobIdRef.current = null;
    nativeApi.cancelJob(id).catch(() => {
      // Already terminal / unknown: nothing left to cancel.
    });
  }, []);

  // Transport controls: sequence rate, video ref, and frame-accurate timecode.
  const parsedRate = sequenceRate ? parseFrameRate(sequenceRate) : null;
  const rate = parsedRate ?? { num: 30n, den: 1n };

  const timecodeRef = useRef<HTMLSpanElement>(null);
  const durationRef = useRef<number>(0);
  const [playing, setPlaying] = useState(false);

  // Capture video duration when metadata loads; reset timecode display.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onMeta = () => {
      durationRef.current = video.duration;
      if (timecodeRef.current) timecodeRef.current.textContent = '00:00:00:00';
    };
    video.addEventListener('loadedmetadata', onMeta);
    return () => video.removeEventListener('loadedmetadata', onMeta);
  }, [videoSrc]);

  // Reset playback state when video source changes (new render).
  useEffect(() => {
    setPlaying(false);
    durationRef.current = 0;
  }, [videoSrc]);

  // Frame stepping: seek to the start of the next/previous frame, clamped.
  const frameStep = useCallback((direction: -1 | 1) => {
    const video = videoRef.current;
    if (!video || !videoSrc) return;
    const currentFrame = timeToFrame(video.currentTime, rate);
    const targetFrame = clampFrame(currentFrame + BigInt(direction), durationRef.current, rate);
    video.currentTime = frameToTime(targetFrame, rate);
  }, [videoSrc, rate]);

  // Update timecode display from video playback position (direct DOM, no re-render).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onTimeUpdate = () => {
      if (timecodeRef.current) {
        const frame = timeToFrame(video.currentTime, rate);
        timecodeRef.current.textContent = frameTimecode(frame, rate);
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    return () => {
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
    };
  }, [rate, videoSrc]);

  // Fullscreen toggle
  const toggleFullscreen = useCallback(() => {
    const el = monitorRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === monitorRef.current);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'f' || e.key === 'F') {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleFullscreen]);

  // Keyboard shortcuts scoped to PreviewPane container focus.
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (!videoSrc) return;
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        if (videoRef.current) {
          if (videoRef.current.paused) videoRef.current.play().catch(() => {});
          else videoRef.current.pause();
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        frameStep(-1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        frameStep(1);
        break;
    }
  }, [videoSrc, frameStep]);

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
    // clip cannot linger after the timeline is cleared. This path is immediate:
    // no idle coalescing, nothing is left pending.
    if (revision === '0' || clipsCount === 0) {
      idleRef.current = reducePreviewIdle(idleRef.current, { type: 'reset' }).state;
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

    // Coalesce rapid revision changes: every revision re-arms the short idle
    // window, and only the revision still pending when the window elapses is
    // submitted. Cleanup clears the timer, so at most one submit is in flight
    // per idle window and no orphan render survives supersession.
    const armed = reducePreviewIdle(idleRef.current, { type: 'revision', revision });
    idleRef.current = armed.state;

    const idleTimer = window.setTimeout(() => {
      const fired = reducePreviewIdle(idleRef.current, { type: 'idle' });
      idleRef.current = fired.state;
      if (fired.decision.type !== 'render') return;
      void runPreview();
    }, PREVIEW_IDLE_MS);

    return () => {
      superseded = true;
      window.clearTimeout(idleTimer);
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
      setErrorMsg(formatPreviewError(activeJob.error));
    } else if (activeJob.state === 'Cancelled') {
      setVideoSrc(null);
    }
  }, [activeJob, revision]);

  useEffect(() => {
    const el = videoRef.current;
    if (el) el.playbackRate = playbackRate;
  }, [playbackRate, videoSrc]);

  useEffect(() => {
    setResolution(null);
    const el = videoRef.current;
    if (!el) return;
    const onLoaded = () => {
      const label = formatResolution(el.videoWidth, el.videoHeight);
      setResolution(label);
      setDuration(el.duration);
    };
    const onTime = () => setCurrentTime(el.currentTime);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onLoaded);
    if (el.readyState >= 1) onLoaded();
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onLoaded);
    };
  }, [videoSrc]);

  useEffect(() => {
    const el = videoRef.current;
    if (el) el.muted = muted;
  }, [muted, videoSrc]);

  const cyclePlaybackRate = useCallback(() => {
    setPlaybackRate((r) => {
      const idx = PLAYBACK_RATES.indexOf(r as typeof PLAYBACK_RATES[number]);
      return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    });
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((m) => !m);
  }, []);

  const showFeedback = useCallback((icon: FeedbackIcon) => {
    setFeedbackIcon(icon);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setFeedbackIcon(null);
      feedbackTimerRef.current = null;
    }, FEEDBACK_DURATION_MS);
  }, []);

  const handleDoubleClick = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const icon = feedbackForToggle(video.paused);
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
    showFeedback(icon);
  }, [showFeedback]);

  useEffect(() => {
    setFeedbackIcon(null);
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  }, [videoSrc]);

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  if (mode === 'native') {
    const isRendering = activeJob && (activeJob.state === 'Running' || activeJob.state === 'Queued');
    const framesDone = activeJob?.frames_done ?? 0;
    const totalFrames = activeJob?.total_frames ?? 1;
    const progress = totalFrames > 0 ? (framesDone / totalFrames) * 100 : 0;

    return (
      <div
        ref={monitorRef}
        className="Monitor"
        style={{ flexDirection: 'column', flex: 1, position: 'relative' }}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        role="region"
        aria-label="Preview"
      >
        {videoSrc && (
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen (F)' : 'Enter fullscreen (F)'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            style={{
              position: 'absolute',
              top: 'var(--space-2, 8px)',
              right: 'var(--space-2, 8px)',
              zIndex: 2,
              width: 28,
              height: 28,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(0,0,0,0.55)',
              color: '#fff',
              border: '1px solid rgba(255,255,255,0.2)',
              borderRadius: 4,
              cursor: 'pointer',
              fontSize: 14,
              lineHeight: 1,
              padding: 0,
            }}
          >
            {isFullscreen ? '⛶' : '⛶'}
          </button>
        )}
        {clipsCount === 0 ? (
          <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '32px', opacity: 0.5 }} aria-hidden="true">🎬</span>
            <div style={{ fontWeight: 600 }}>No clips on timeline</div>
            <div>Import media and drag clips to the timeline to see a preview here.</div>
          </div>
        ) : errorMsg ? (
          <div style={{ color: 'var(--color-error)' }}>{errorMsg}</div>
        ) : isRendering ? (
          <div style={{ width: '80%', textAlign: 'center' }}>
            Rendering preview...
            <ProgressBar progress={progress} />
          </div>
        ) : videoSrc ? (
          <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, userSelect: 'none' }}>
            <div style={{ position: 'relative', width: '100%', flex: 1, minHeight: 0 }}>
              <video
                ref={videoRef}
                src={videoSrc}
                controls
                data-main-preview
                onDoubleClick={handleDoubleClick}
                style={{ width: '100%', height: '100%', minHeight: 0, background: '#111', objectFit: fitMode }}
              />
              {feedbackIcon && (
                <div
                  aria-hidden="true"
                  data-testid="preview-feedback-icon"
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    fontSize: '48px',
                    color: 'rgba(255, 255, 255, 0.85)',
                    textShadow: '0 2px 8px rgba(0, 0, 0, 0.6)',
                    pointerEvents: 'none',
                    animation: `preview-fadeout ${FEEDBACK_DURATION_MS}ms ease-out forwards`,
                  }}
                >
                  {feedbackIcon === 'play' ? '▶' : '⏸'}
                </div>
              )}
            </div>
            {resolution && (
              <span
                aria-label={`Video resolution ${resolution}`}
                title={`Resolution: ${resolution}`}
                style={{
                  position: 'absolute',
                  top: 'var(--space-1)',
                  left: 'var(--space-1)',
                  padding: '2px 6px',
                  fontSize: '10px',
                  opacity: 0.85,
                  background: 'rgba(0, 0, 0, 0.6)',
                  color: '#fff',
                  borderRadius: '3px',
                  pointerEvents: 'none',
                  fontFamily: 'ui-monospace, monospace',
                }}
              >
                {resolution}
              </span>
            )}
            <button
              type="button"
              className="Button"
              aria-label={fitMode === 'contain' ? 'Switch to fill mode' : 'Switch to fit mode'}
              title={fitMode === 'contain' ? 'Fill — zoom to remove letterboxing' : 'Fit — show full frame'}
              onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
              style={{
                position: 'absolute',
                top: 'var(--space-1)',
                right: 'var(--space-1)',
                padding: '2px 6px',
                fontSize: '10px',
                opacity: 0.85,
              }}
            >
              {fitMode === 'contain' ? 'Fill' : 'Fit'}
            </button>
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
            <span
              aria-label={`Elapsed time ${formatTime(currentTime)} of ${formatTime(duration)}`}
              title={`${formatTime(currentTime)} / ${formatTime(duration)}`}
              style={{
                position: 'absolute',
                bottom: 'var(--space-1)',
                left: 'var(--space-1)',
                padding: '2px 6px',
                fontSize: '10px',
                opacity: 0.85,
                background: 'rgba(0,0,0,0.5)',
                color: '#fff',
                borderRadius: '2px',
                pointerEvents: 'none',
              }}
            >
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
            <div
              role="toolbar"
              aria-label="Preview transport"
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', flexShrink: 0 }}
            >
              <button
                type="button"
                onClick={() => {
                  if (videoRef.current) {
                    if (videoRef.current.paused) videoRef.current.play().catch(() => {});
                    else videoRef.current.pause();
                  }
                }}
                aria-label={playing ? 'Pause' : 'Play'}
                style={{ background: 'none', border: '1px solid var(--color-border, #555)', color: 'inherit', borderRadius: 3, padding: '2px 8px', cursor: 'pointer' }}
              >
                {playing ? '⏸' : '▶'}
              </button>
              <button
                type="button"
                onClick={() => frameStep(-1)}
                aria-label="Step back one frame"
                style={{ background: 'none', border: '1px solid var(--color-border, #555)', color: 'inherit', borderRadius: 3, padding: '2px 8px', cursor: 'pointer' }}
              >
                ◀
              </button>
              <button
                type="button"
                onClick={() => frameStep(1)}
                aria-label="Step forward one frame"
                style={{ background: 'none', border: '1px solid var(--color-border, #555)', color: 'inherit', borderRadius: 3, padding: '2px 8px', cursor: 'pointer' }}
              >
                ▶
              </button>
              <span
                ref={timecodeRef}
                aria-label="Current timecode"
                style={{ fontFamily: 'monospace', fontSize: '0.9em', color: 'var(--color-text-secondary, #ccc)', marginLeft: 'auto' }}
              >
                00:00:00:00
              </span>
            </div>
            <button
              type="button"
              className="Button"
              aria-label={muted ? 'Unmute preview audio' : 'Mute preview audio'}
              title={muted ? 'Unmute' : 'Mute'}
              onClick={toggleMute}
              style={{
                position: 'absolute',
                bottom: 'var(--space-1)',
                left: 'var(--space-1)',
                padding: '2px 6px',
                fontSize: '12px',
                opacity: 0.85,
              }}
            >
              {muted ? '🔇' : '🔊'}
            </button>
          </div>
        ) : (
          <div style={{ color: 'var(--color-text-muted)' }}>Preparing...</div>
        )}
      </div>
    );
  }

  return (
    <div ref={monitorRef} className="Monitor" style={{ flex: 1 }}>
      {renderingDemo ? (
        <div style={{ width: '80%' }}>Rendering preview (demo)…<ProgressBar progress={50} /></div>
      ) : (
        <video style={{ width: '100%', height: '100%', background: '#111' }} poster="" />
      )}
    </div>
  );
}
