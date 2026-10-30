// Source Monitor: real media from ProjectState, integer source frame marks and
// an append that sends canonical exact-rational source times. Native mode adds
// a proxy-first video preview (convertFileSrc) with play/pause and one-frame
// stepping; video currentTime is presentation-only and never feeds the marks
// or the append request.
import { useEffect, useRef, useState } from 'react';
import type { MediaDescriptor } from '../bindings';
import { formatId, nextId } from '../api/ids';
import { formatFrameTimecode, parseFrameRate, type Rational } from '../api/time';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Button } from '../components/Button';
import { parseGotoFrameInput } from './gotoFrameParser';
import {
  frameFromVideoTime,
  frameToVideoTime,
  resolveSourcePreview,
  shouldLoopByVideoTime,
  sourceAppendRequest,
  sourceReplaceRequest,
  stepFrame,
} from './sourceMonitorPreview';

interface SourceMonitorProps {
  media: MediaDescriptor | null;
  usedClipIds: string[];
  selectedClipId?: string | null;
}

function rateOf(media: MediaDescriptor): Rational | null {
  return parseFrameRate(`${media.frame_rate.num}/${media.frame_rate.den}`);
}

function computeRangeDurationFrames(markIn: number, markOut: number): number {
  return Math.max(0, markOut - markIn + 1);
}

function formatFrameDuration(frames: number, rate: Rational | null): string {
  if (!rate || frames <= 0) return '0f';
  const fps = Number(rate.num) / Number(rate.den);
  const totalSeconds = frames / fps;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const remainingFrames = frames % Math.round(fps);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:${String(remainingFrames).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}:${String(remainingFrames).padStart(2, '0')}`;
}

export function SourceMonitor({ media, usedClipIds, selectedClipId = null }: SourceMonitorProps) {
  const { busy: projectBusy, edit, mode } = useProject();
  const { generationBusy } = useJobs();
  const busy = projectBusy || generationBusy;
  const rate = media ? rateOf(media) : null;
  const frameCount = media ? media.frame_count : 0;
  const [position, setPosition] = useState(0);
  const [markIn, setMarkIn] = useState(0);
  const [markOut, setMarkOut] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [looping, setLooping] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [gotoValue, setGotoValue] = useState('');
  const [gotoError, setGotoError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const preview = resolveSourcePreview(mode, media, (path) =>
    isTauriEnvironment() ? convertFileSrc(path) : path,
  );

  useEffect(() => {
    // Reset marks when the picked media changes; default range is the whole clip.
    setPosition(0);
    setMarkIn(0);
    setMarkOut(Math.max(0, frameCount - 1));
    setMessage(null);
    setGotoValue('');
    setGotoError(null);
    setPlaying(false);
    setMuted(false);
    setLooping(false);
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = 0;
      video.muted = false;
    }
  }, [media?.id, frameCount]);

  // Every position change must go through seekTo so the video frame stays
  // synchronised with the displayed counter (bar click, J/K jump, step).
  const seekTo = (frame: number) => {
    if (rate) {
      const video = videoRef.current;
      if (video) {
        if (!video.paused) video.pause();
        video.currentTime = frameToVideoTime(frame, rate);
      }
    }
    setPosition(frame);
  };

  const stepBy = (delta: number) => {
    if (busy || !media || !rate) return;
    seekTo(stepFrame(position, delta, frameCount));
  };

  const submitGoto = () => {
    if (!rate) {
      setGotoError('Frame rate is not available.');
      return;
    }
    const result = parseGotoFrameInput(gotoValue, rate, Math.max(0, frameCount - 1));
    if (!result.ok) {
      setGotoError(result.error);
      return;
    }
    seekTo(result.frame);
    setGotoValue('');
    setGotoError(null);
    setMessage(null);
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {
        // Autoplay/decode failure: stay paused, counter unchanged.
      });
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  };

  const toggleLoop = () => {
    setLooping((prev) => {
      const willLoop = !prev;
      if (willLoop && rate && markIn < markOut) {
        const video = videoRef.current;
        if (video && !video.paused) {
          const currentFrame = frameFromVideoTime(video.currentTime, rate, frameCount);
          if (currentFrame >= markOut) {
            video.currentTime = frameToVideoTime(markIn, rate);
            setPosition(markIn);
          }
        }
      }
      return willLoop;
    });
  };

  const onTimeUpdate = () => {
    if (!rate) return;
    const video = videoRef.current;
    const currentFrame = frameFromVideoTime(video ? video.currentTime : 0, rate, frameCount);
    setPosition(currentFrame);
  };

  // Boundary-accurate loop scheduling: rAF polls video.currentTime at display
  // refresh rate (~60Hz) instead of relying on throttled timeupdate (~4Hz).
  // When the playhead crosses the markOut boundary, seek back to markIn immediately.
  useEffect(() => {
    if (!looping || !playing || !rate) return;
    const video = videoRef.current;
    if (!video) return;
    let rafId: number;
    const check = () => {
      if (video.paused) return;
      if (shouldLoopByVideoTime(looping, markIn, markOut, rate, video.currentTime)) {
        video.currentTime = frameToVideoTime(markIn, rate);
        setPosition(markIn);
      }
      rafId = requestAnimationFrame(check);
    };
    rafId = requestAnimationFrame(check);
    return () => cancelAnimationFrame(rafId);
  }, [looping, playing, markIn, markOut, rate]);

  const doMarkIn = () => {
    setMarkIn(position);
    setMessage(null);
  };
  const doMarkOut = () => {
    setMarkOut(position);
    setMessage(null);
  };
  const doAppend = () => {
    if (busy || !media || !rate) return;
    if (markIn > markOut) {
      setMessage('Mark in is after mark out.');
      return;
    }
    if (markOut + 1 > frameCount) {
      setMessage('Mark out is past the last source frame.');
      return;
    }
    setMessage(null);
    const clipId = formatId('clp', nextId('clp', usedClipIds));
    void edit(sourceAppendRequest(clipId, media.id, markIn, markOut, rate)).then((ok) => {
      if (ok) window.dispatchEvent(new CustomEvent('aero:clip-appended', { detail: { clipId } }));
    });
  };
  const doReplace = () => {
    if (busy || !media || !rate) return;
    if (selectedClipId === null) {
      setMessage('Select a timeline clip to replace.');
      return;
    }
    if (markIn >= frameCount) {
      setMessage('Mark in is past the last source frame.');
      return;
    }
    setMessage(null);
    void edit(sourceReplaceRequest(selectedClipId, media.id, markIn, rate));
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        if (/^(input|textarea|select)$/i.test(target.tagName)) return;
        if (target.isContentEditable) return;
        const role = target.getAttribute('role');
        if (role === 'textbox' || role === 'combobox' || role === 'spinbutton') return;
      }
      if (busy || !media || !rate) return;
      // ArrowLeft/ArrowRight step frames only when the Timeline does NOT own
      // focus — Timeline uses plain arrows for clip selection navigation.
      const timelineFocused = document.activeElement?.classList.contains('Timeline') ?? false;
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && timelineFocused) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBy(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepBy(1);
      } else if (e.key === 'i' || e.key === 'I') {
        doMarkIn();
      } else if (e.key === 'o' || e.key === 'O') {
        doMarkOut();
      } else if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        seekTo(markIn);
        setMessage(null);
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        seekTo(markOut);
        setMessage(null);
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        doAppend();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        doReplace();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        toggleLoop();
        setMessage(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [busy, media, rate, frameCount, position, markIn, markOut, usedClipIds, selectedClipId, edit]);

  const handleBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!media || frameCount <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    seekTo(Math.round(ratio * (frameCount - 1)));
    setMessage(null);
  };

  const lastFrame = Math.max(0, frameCount - 1);
  const posPercent = lastFrame > 0 ? (position / lastFrame) * 100 : 0;
  const inPercent = lastFrame > 0 ? (Math.min(markIn, lastFrame) / lastFrame) * 100 : 0;
  const outPercent = lastFrame > 0 ? (Math.min(markOut, lastFrame) / lastFrame) * 100 : 0;
  const rangeLeft = Math.min(inPercent, outPercent);
  const rangeWidth = Math.abs(outPercent - inPercent);

  if (!media) {
    return <div className="Monitor" style={{ flex: 1, flexDirection: 'column' }}>Source Monitor — select media in the Media Bin</div>;
  }

  const rangeDurationFrames = computeRangeDurationFrames(markIn, markOut);
  const rangeDurationDisplay = formatFrameDuration(rangeDurationFrames, rate);

  return (
    <div className="Monitor SourceMonitor">
      <div className="SourceMonitor-header">
        Source Monitor — {media.original_path.split(/[\\/]/).pop()}
        {' · '}frame {position} / {Math.max(0, frameCount - 1)} · in {rate ? formatFrameTimecode(BigInt(markIn), rate) : markIn} · out {rate ? formatFrameTimecode(BigInt(markOut), rate) : markOut}
        {' · '}<span className="StatusMono" title="Selection duration">{rangeDurationDisplay}</span>
        {message && <span style={{ color: 'var(--color-danger)' }}> · {message}</span>}
      </div>
      <div className="SourceMonitor-stage">
        {preview.kind === 'video' ? (
          <video
            ref={videoRef}
            className="SourceMonitor-video"
            src={preview.src}
            preload="metadata"
            playsInline
            muted={muted}
            aria-label={`Source preview of ${media.original_path.split(/[\\/]/).pop()} (${preview.via})`}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={onTimeUpdate}
          />
        ) : (
          <div className="SourceMonitor-placeholder">{preview.label}</div>
        )}
      </div>
      <div
        role="slider"
        aria-label="Source position"
        aria-valuenow={position}
        aria-valuemin={0}
        aria-valuemax={lastFrame}
        tabIndex={-1}
        onClick={handleBarClick}
        style={{
          position: 'relative',
          height: '16px',
          marginTop: '6px',
          marginBottom: '4px',
          background: 'var(--color-surface-secondary, #2a2a2a)',
          borderRadius: '3px',
          cursor: 'pointer',
          overflow: 'hidden',
        }}
      >
        <div style={{
          position: 'absolute',
          top: 0,
          left: `${rangeLeft}%`,
          width: `${Math.max(rangeWidth, 0.5)}%`,
          height: '100%',
          background: 'var(--color-primary-dim, rgba(100, 160, 255, 0.25))',
          borderLeft: '1px solid var(--color-primary, #6af)',
          borderRight: '1px solid var(--color-primary, #6af)',
        }} />
        <div style={{
          position: 'absolute',
          top: 0,
          left: `${posPercent}%`,
          width: '2px',
          height: '100%',
          background: 'var(--color-text, #fff)',
          transform: 'translateX(-1px)',
          pointerEvents: 'none',
        }} />
      </div>
      <div className="SourceMonitor-transport SourceMonitor-edit">
        <Button onClick={doMarkIn} disabled={busy || !rate} title="Set the start of the part you want (I)">Mark in (I)</Button>
        <Button onClick={doMarkOut} disabled={busy || !rate} title="Set the end of the part you want (O)">Mark out (O)</Button>
        <Button primary onClick={doAppend} disabled={busy || !rate} title="Add the marked part to the end of the timeline (E)">Add to timeline (E)</Button>
        <Button onClick={doReplace} disabled={busy || !rate || selectedClipId === null} title="Replace the selected timeline clip with the marked part (R)">Replace selected (R)</Button>
      </div>
      <div className="SourceMonitor-transport">
        <Button onClick={() => stepBy(-1)} disabled={busy || !rate} style={{ fontSize: 11 }} aria-label="Step back one frame">
          ◀ 1f
        </Button>
        <Button onClick={togglePlay} disabled={preview.kind !== 'video'} style={{ fontSize: 11 }}>
          {playing ? 'Pause' : 'Play'}
        </Button>
        <Button onClick={() => stepBy(1)} disabled={busy || !rate} style={{ fontSize: 11 }} aria-label="Step forward one frame">
          1f ▶
        </Button>
        <Button onClick={toggleMute} disabled={preview.kind !== 'video'} style={{ fontSize: 11 }} aria-label={muted ? 'Unmute preview audio' : 'Mute preview audio'}>
          {muted ? '🔇' : '🔊'}
        </Button>
        <Button
          onClick={toggleLoop}
          disabled={preview.kind !== 'video'}
          style={{ fontSize: 11, color: looping ? 'var(--color-primary, #6af)' : undefined }}
          aria-label={looping ? 'Disable loop playback between In/Out points (L)' : 'Enable loop playback between In/Out points (L)'}
          aria-pressed={looping}
        >
          🔁
        </Button>
        <input
          type="text"
          inputMode="text"
          aria-label="Go to source frame or timecode"
          placeholder="HH:MM:SS:FF / frame"
          value={gotoValue}
          onChange={(event) => {
            setGotoValue(event.target.value);
            setGotoError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submitGoto();
          }}
          disabled={!rate || frameCount === 0}
        />
        <Button onClick={submitGoto} disabled={!rate || frameCount === 0} style={{ fontSize: 11 }}>
          Go
        </Button>
        <span className="SourceMonitor-hints" title="←/→ step · I/O marks · J/K jump · E add · R replace selected · L loop">keys: I O E R J K L ←→</span>
      </div>
      {gotoError && <div role="status" aria-live="polite">{gotoError}</div>}
    </div>
  );
}
