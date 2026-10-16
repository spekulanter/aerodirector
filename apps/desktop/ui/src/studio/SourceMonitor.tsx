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
import {
  frameFromVideoTime,
  frameToVideoTime,
  resolveSourcePreview,
  sourceAppendRequest,
  stepFrame,
} from './sourceMonitorPreview';

interface SourceMonitorProps {
  media: MediaDescriptor | null;
  usedClipIds: string[];
}

function rateOf(media: MediaDescriptor): Rational | null {
  return parseFrameRate(`${media.frame_rate.num}/${media.frame_rate.den}`);
}

export function SourceMonitor({ media, usedClipIds }: SourceMonitorProps) {
  const { busy: projectBusy, edit, mode } = useProject();
  const { generationBusy } = useJobs();
  const busy = projectBusy || generationBusy;
  const rate = media ? rateOf(media) : null;
  const frameCount = media ? media.frame_count : 0;
  const [position, setPosition] = useState(0);
  const [markIn, setMarkIn] = useState(0);
  const [markOut, setMarkOut] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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
    setPlaying(false);
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = 0;
    }
  }, [media?.id, frameCount]);

  // Pause first, then seek: stepping always leaves the transport paused at the
  // target integer frame.
  const stepBy = (delta: number) => {
    if (busy || !media || !rate) return;
    const next = stepFrame(position, delta, frameCount);
    const video = videoRef.current;
    if (video) {
      if (!video.paused) video.pause();
      video.currentTime = frameToVideoTime(next, rate);
    }
    setPosition(next);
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

  const onTimeUpdate = () => {
    if (!rate) return;
    const video = videoRef.current;
    setPosition(frameFromVideoTime(video ? video.currentTime : 0, rate, frameCount));
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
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
        setMarkIn(position);
        setMessage(null);
      } else if (e.key === 'o' || e.key === 'O') {
        setMarkOut(position);
        setMessage(null);
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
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
        void edit(
          sourceAppendRequest(clipId, media.id, markIn, markOut, rate),
        );
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [busy, media, rate, frameCount, position, markIn, markOut, usedClipIds, edit]);

  if (!media) {
    return <div className="Monitor" style={{ flex: 1, flexDirection: 'column' }}>Source Monitor — select media in the Media Bin</div>;
  }

  return (
    <div className="Monitor SourceMonitor">
      <div className="SourceMonitor-header">
        Source Monitor — {media.original_path.split(/[\\/]/).pop()}
        {' · '}frame {position} / {Math.max(0, frameCount - 1)} · in {rate ? formatFrameTimecode(BigInt(markIn), rate) : markIn} · out {rate ? formatFrameTimecode(BigInt(markOut), rate) : markOut}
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
        <span className="SourceMonitor-hints">←/→ step frame · I mark in · O mark out · E append</span>
      </div>
    </div>
  );
}
