import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
import { frameFlicks, parseFrameRate } from '../api/time';
import { timeToFrame, frameToTime, frameTimecode, clampFrame } from './previewTransport';
import { formatResolution } from './previewResolution';
import { currentPlayhead, publishPlayhead, sequenceToVideo, subscribePlayhead, videoToSequence } from './playheadSync';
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

  // Shared playhead: the Timeline drives the player, and the player drives the
  // Timeline while it plays or is scrubbed. Clocks differ by transition overlap.
  const FLICKS = 705_600_000;
  const clipsRef = useRef(state?.timeline.clips ?? []);
  clipsRef.current = state?.timeline.clips ?? [];
  const frameFlicksNum = useMemo(() => {
    try {
      return Number(frameFlicks(rate));
    } catch {
      return null;
    }
  }, [rate]);

  useEffect(() => {
    const seekTo = (flicks: number) => {
      const video = videoRef.current;
      if (!video || frameFlicksNum === null) return;
      const t = sequenceToVideo(flicks, clipsRef.current, frameFlicksNum) / FLICKS;
      if (Math.abs(video.currentTime - t) > 0.0005) video.currentTime = t;
    };
    const off = subscribePlayhead((flicks, source) => {
      if (source === 'timeline') seekTo(flicks);
    });
    const video = videoRef.current;
    const onMeta = () => seekTo(currentPlayhead());
    video?.addEventListener('loadedmetadata', onMeta);
    return () => {
      off();
      video?.removeEventListener('loadedmetadata', onMeta);
    };
  }, [videoSrc, frameFlicksNum]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || frameFlicksNum === null) return;
    const push = () => {
      const seq = videoToSequence(Math.round(video.currentTime * FLICKS), clipsRef.current, frameFlicksNum);
      const snapped = Math.round(seq / frameFlicksNum) * frameFlicksNum;
      if (snapped !== currentPlayhead()) publishPlayhead(snapped, 'player');
    };
    let timer: number | null = null;
    const onPlay = () => {
      if (timer === null) timer = window.setInterval(push, 66);
    };
    const onStop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      push();
    };
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onStop);
    video.addEventListener('ended', onStop);
    video.addEventListener('seeked', push);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onStop);
      video.removeEventListener('ended', onStop);
      video.removeEventListener('seeked', push);
    };
  }, [videoSrc, frameFlicksNum]);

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
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const el = e.target as HTMLElement | null;
        const tag = el?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || el?.isContentEditable) return;
        const video = videoRef.current;
        if (!video) return;
        e.preventDefault();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
        return;
      }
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
    // no idle coalescing, nothing is left pending. Revision 0 is not "empty": a
    // project reopened from disk starts at revision 0 with its clips in place.
    if (clipsCount === 0) {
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
        className="Monitor Monitor--player"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        role="region"
        aria-label="Preview"
      >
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
          <div className="Player">
            <div className="Player-stage">
              <video
                ref={videoRef}
                src={videoSrc}
                data-main-preview
                className="Player-video"
                onDoubleClick={handleDoubleClick}
                onClick={handleDoubleClick}
                style={{ objectFit: fitMode }}
              />
              {feedbackIcon && (
                <div
                  aria-hidden="true"
                  data-testid="preview-feedback-icon"
                  className="Player-feedback"
                  style={{ animation: `preview-fadeout ${FEEDBACK_DURATION_MS}ms ease-out forwards` }}
                >
                  {feedbackIcon === 'play' ? '▶' : '⏸'}
                </div>
              )}
              {resolution && (
                <span
                  aria-label={`Video resolution ${resolution}`}
                  title={`Resolution: ${resolution}`}
                  className="Player-badge"
                >
                  {resolution}
                </span>
              )}
              <div className="Player-corner">
                <button
                  type="button"
                  className="Button"
                  aria-label={fitMode === 'contain' ? 'Switch to fill mode' : 'Switch to fit mode'}
                  title={fitMode === 'contain' ? 'Fill — zoom to remove letterboxing' : 'Fit — show full frame'}
                  onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
                >
                  {fitMode === 'contain' ? 'Fill' : 'Fit'}
                </button>
                <button
                  type="button"
                  className="Button"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? 'Exit fullscreen (F)' : 'Enter fullscreen (F)'}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                >
                  ⛶
                </button>
              </div>
            </div>
            <div role="toolbar" aria-label="Preview transport" className="Player-bar">
              <button
                type="button"
                className="Button"
                onClick={() => {
                  if (videoRef.current) {
                    if (videoRef.current.paused) videoRef.current.play().catch(() => {});
                    else videoRef.current.pause();
                  }
                }}
                aria-label={playing ? 'Pause' : 'Play'}
                title="Play / pause (Space)"
              >
                {playing ? '⏸' : '▶'}
              </button>
              <button type="button" className="Button" onClick={() => frameStep(-1)} aria-label="Step back one frame" title="Back one frame (←)">
                ◀
              </button>
              <button type="button" className="Button" onClick={() => frameStep(1)} aria-label="Step forward one frame" title="Forward one frame (→)">
                ▶
              </button>
              <span ref={timecodeRef} aria-label="Current timecode" className="StatusMono Player-timecode">
                00:00:00:00
              </span>
              <input
                type="range"
                className="Player-seek"
                aria-label="Seek preview"
                min={0}
                max={duration > 0 ? duration : 1}
                step="any"
                value={Math.min(currentTime, duration > 0 ? duration : 1)}
                onChange={(e) => {
                  const video = videoRef.current;
                  if (video) video.currentTime = Number(e.target.value);
                }}
              />
              <span
                aria-label={`Elapsed time ${formatTime(currentTime)} of ${formatTime(duration)}`}
                className="StatusMono"
              >
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
              <button
                type="button"
                className="Button"
                aria-label={muted ? 'Unmute preview audio' : 'Mute preview audio'}
                title={muted ? 'Unmute' : 'Mute'}
                onClick={toggleMute}
              >
                {muted ? '🔇' : '🔊'}
              </button>
              <button
                type="button"
                className="Button"
                aria-label={`Playback speed ${playbackRate}x. Click to change.`}
                title={`Playback speed: ${playbackRate}x`}
                onClick={cyclePlaybackRate}
              >
                {playbackRate}x
              </button>
            </div>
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
