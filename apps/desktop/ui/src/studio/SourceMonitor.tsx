// Source Monitor: real media from ProjectState, integer source frame marks and
// an append that sends canonical exact-rational source times.
import { useEffect, useState } from 'react';
import type { MediaDescriptor } from '../bindings';
import { formatId, nextId } from '../api/ids';
import { frameToExactTime, parseFrameRate, type Rational } from '../api/time';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';

interface SourceMonitorProps {
  media: MediaDescriptor | null;
  usedClipIds: string[];
}

function rateOf(media: MediaDescriptor): Rational | null {
  return parseFrameRate(`${media.frame_rate.num}/${media.frame_rate.den}`);
}

export function SourceMonitor({ media, usedClipIds }: SourceMonitorProps) {
  const { busy: projectBusy, edit } = useProject();
  const { generationBusy } = useJobs();
  const busy = projectBusy || generationBusy;
  const rate = media ? rateOf(media) : null;
  const frameCount = media ? media.frame_count : 0;
  const [position, setPosition] = useState(0);
  const [markIn, setMarkIn] = useState(0);
  const [markOut, setMarkOut] = useState(0);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    // Reset marks when the picked media changes; default range is the whole clip.
    setPosition(0);
    setMarkIn(0);
    setMarkOut(Math.max(0, frameCount - 1));
    setMessage(null);
  }, [media?.id, frameCount]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      if (busy || !media || !rate) return;
      const lastFrame = Math.max(0, frameCount - 1);
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPosition((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPosition((p) => Math.min(lastFrame, p + 1));
      } else if (e.key === 'i' || e.key === 'I') {
        setMarkIn(position);
        setMessage(null);
      } else if (e.key === 'o' || e.key === 'O') {
        setMarkOut(position);
        setMessage(null);
      } else if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        setPosition(markIn);
        setMessage(null);
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        setPosition(markOut);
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
        void edit({
          type: 'append',
          clip_id: clipId,
          media_id: media.id,
          source_in: frameToExactTime(BigInt(markIn), rate),
          source_out: frameToExactTime(BigInt(markOut) + 1n, rate),
        });
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [busy, media, rate, frameCount, position, markIn, markOut, usedClipIds, edit]);

  if (!media) {
    return <div className="Monitor" style={{ flex: 1, flexDirection: 'column' }}>Source Monitor — select media in the Media Bin</div>;
  }

  return (
    <div className="Monitor" style={{ flex: 1, flexDirection: 'column' }}>
      Source Monitor — {media.original_path.split(/[\\/]/).pop()}
      <br />
      frame {position} / {frameCount - 1} · in {markIn} · out {markOut}
      <br />
      ←/→ step frame · I mark in · O mark out · J jump to in · K jump to out · E append
      {message && <span style={{ color: 'var(--color-danger)' }}> · {message}</span>}
    </div>
  );
}
