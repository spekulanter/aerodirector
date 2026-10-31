import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useProject } from '../project/store';
import { isTauriEnvironment } from '../env';
import { frameFlicks, parseFrameRate } from '../api/time';
import { frameTimecode, timeToFrame } from './previewTransport';
import { currentPlayhead, publishPlayhead, sequenceToVideo, subscribePlayhead, videoToSequence } from './playheadSync';
import { buildSchedule, FLICKS_PER_SECOND, locate, scheduleDuration, sourceTimeAt, type LiveEntry } from './liveSchedule';
import { transitionFrame } from './liveTransition';
import { lookCss } from './lookCss';

function formatTime(flicks: number): string {
  const s = Math.max(0, Math.floor(flicks / FLICKS_PER_SECOND));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

const BASE_STYLE: Record<string, string> = {
  position: 'absolute',
  inset: '0',
  width: '100%',
  height: '100%',
  objectFit: 'contain',
  background: '#000',
};

/**
 * Instant preview: plays the proxy files of the clips directly and blends them
 * with CSS, so looks, transitions and trims show up the moment they change
 * with no rendering step. The export is still rendered by FFmpeg, so this
 * preview is a close approximation of it, not the exact pixels.
 */
export function LivePreview({ onExact }: { onExact?: () => void }) {
  const { state, sequenceRate } = useProject();
  const rate = (sequenceRate ? parseFrameRate(sequenceRate) : null) ?? { num: 30n, den: 1n };
  const frameFlicksNum = useMemo(() => {
    try {
      return Number(frameFlicks(rate));
    } catch {
      return null;
    }
  }, [rate.num, rate.den]); // eslint-disable-line react-hooks/exhaustive-deps

  const clips = state?.timeline.clips ?? [];
  const entries = useMemo(
    () => (frameFlicksNum === null ? [] : buildSchedule(clips, frameFlicksNum)),
    [clips, frameFlicksNum],
  );
  const duration = useMemo(() => scheduleDuration(entries), [entries]);
  const look = state?.look ?? 'none';
  const urls = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of state?.media ?? []) {
      const path = m.proxy_path ?? m.original_path;
      map.set(m.id, isTauriEnvironment() ? convertFileSrc(path) : path);
    }
    return map;
  }, [state?.media]);
  const musicPath = state?.background_music?.file_path ?? null;

  const els = useRef<Array<HTMLVideoElement | null>>([null, null]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tRef = useRef(0);
  const playingRef = useRef(false);
  const clockRef = useRef({ wall: 0, t: 0 });
  const rafRef = useRef<number | null>(null);
  const lastPublishRef = useRef(0);
  const entriesRef = useRef<LiveEntry[]>(entries);
  entriesRef.current = entries;
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  const lookRef = useRef(look);
  lookRef.current = look;

  const [playing, setPlaying] = useState(false);
  const [shownTime, setShownTime] = useState(0);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);

  const prepare = useCallback((entry: LiveEntry, t: number, active: boolean, style: Record<string, string | number>) => {
    const el = els.current[entry.index % 2];
    const url = urlsRef.current.get(entry.mediaId);
    if (!el || !url) return;
    const want = active ? sourceTimeAt(entry, t) : entry.sourceIn;
    el.dataset.want = String(want);
    if (el.dataset.clipId !== entry.clipId || el.dataset.url !== url) {
      el.dataset.clipId = entry.clipId;
      el.dataset.url = url;
      el.dataset.ready = '0';
      el.preload = 'auto';
      el.src = url;
      el.addEventListener(
        'loadedmetadata',
        () => {
          el.currentTime = Number(el.dataset.want ?? 0);
          el.dataset.ready = '1';
          if (playingRef.current && el.dataset.active === '1') void el.play().catch(() => {});
        },
        { once: true },
      );
    }
    el.dataset.active = active ? '1' : '0';
    el.style.cssText = '';
    Object.assign(el.style, BASE_STYLE);
    el.style.opacity = active ? '1' : '0';
    el.style.zIndex = active ? '1' : '0';
    el.style.filter = lookCss(entry.look);
    Object.assign(el.style, style);
    if (el.dataset.ready !== '1') return;
    el.playbackRate = Math.min(16, Math.max(0.0625, entry.speed));
    if (active && playingRef.current) {
      if (el.paused) void el.play().catch(() => {});
      if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want;
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - want) > 0.02) el.currentTime = want;
    }
  }, []);

  const apply = useCallback(
    (t: number) => {
      const list = entriesRef.current;
      const stage = stageRef.current;
      const loc = locate(list, t);
      if (!loc || !stage) {
        for (const el of els.current) {
          if (el) {
            el.pause();
            el.style.opacity = '0';
          }
        }
        return;
      }
      stage.style.filter = lookCss(lookRef.current);
      const used = new Set<number>();
      if (loc.blend) {
        const frame = transitionFrame(loc.current.kind, loc.blend.progress);
        stage.style.background = frame.backdrop ?? '#000';
        prepare(loc.blend.outgoing, t, true, { zIndex: 1, ...frame.out });
        prepare(loc.current, t, true, { zIndex: 2, ...frame.incoming });
        used.add(loc.blend.outgoing.index % 2);
        used.add(loc.current.index % 2);
      } else {
        stage.style.background = '#000';
        prepare(loc.current, t, true, {});
        used.add(loc.current.index % 2);
        const next = list[loc.current.index + 1];
        if (next && !used.has(next.index % 2)) {
          prepare(next, t, false, {});
          used.add(next.index % 2);
        }
      }
      els.current.forEach((el, i) => {
        if (el && !used.has(i)) {
          el.pause();
          el.style.opacity = '0';
        }
      });
      const audio = audioRef.current;
      if (audio && audio.src) {
        const seconds = t / FLICKS_PER_SECOND;
        if (playingRef.current) {
          if (audio.paused) void audio.play().catch(() => {});
          if (Math.abs(audio.currentTime - seconds) > 0.3) audio.currentTime = seconds;
        } else if (!audio.paused) {
          audio.pause();
        }
      }
      if (timecodeRef.current) {
        timecodeRef.current.textContent = frameTimecode(timeToFrame(t / FLICKS_PER_SECOND, rate), rate);
      }
    },
    [prepare, rate.num, rate.den], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const publish = useCallback(
    (t: number, force: boolean) => {
      if (frameFlicksNum === null) return;
      const now = performance.now();
      if (!force && now - lastPublishRef.current < 66) return;
      lastPublishRef.current = now;
      const seq = videoToSequence(Math.round(t), clipsRef.current, frameFlicksNum);
      const snapped = Math.round(seq / frameFlicksNum) * frameFlicksNum;
      if (snapped !== currentPlayhead()) publishPlayhead(snapped, 'player');
    },
    [frameFlicksNum],
  );

  const seek = useCallback(
    (t: number, fromTimeline = false) => {
      const end = Math.max(0, scheduleDuration(entriesRef.current) - (frameFlicksNum ?? 0));
      const clamped = Math.max(0, Math.min(t, end));
      tRef.current = clamped;
      clockRef.current = { wall: performance.now(), t: clamped };
      apply(clamped);
      setShownTime(clamped);
      if (!fromTimeline) publish(clamped, true);
    },
    [apply, publish, frameFlicksNum],
  );

  const pause = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    apply(tRef.current);
    publish(tRef.current, true);
  }, [apply, publish]);

  const play = useCallback(() => {
    if (entriesRef.current.length === 0) return;
    const end = scheduleDuration(entriesRef.current);
    if (tRef.current >= end - (frameFlicksNum ?? 0) * 2) tRef.current = 0;
    playingRef.current = true;
    setPlaying(true);
    clockRef.current = { wall: performance.now(), t: tRef.current };
    const tick = () => {
      if (!playingRef.current) return;
      const t = clockRef.current.t + ((performance.now() - clockRef.current.wall) / 1000) * FLICKS_PER_SECOND;
      const finish = scheduleDuration(entriesRef.current) - (frameFlicksNum ?? 0);
      if (t >= finish) {
        tRef.current = Math.max(0, finish);
        pause();
        return;
      }
      tRef.current = t;
      apply(t);
      publish(t, false);
      if (performance.now() % 200 < 20) setShownTime(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [apply, publish, pause, frameFlicksNum]);

  const toggle = useCallback(() => {
    if (playingRef.current) pause();
    else play();
  }, [pause, play]);

  const step = useCallback(
    (direction: -1 | 1) => {
      if (frameFlicksNum === null) return;
      if (playingRef.current) pause();
      seek(tRef.current + direction * frameFlicksNum);
    },
    [frameFlicksNum, pause, seek],
  );

  // Every edit shows at once: re-apply the current moment whenever clips,
  // transitions, speed, look or media change. No rendering is involved.
  useEffect(() => {
    if (tRef.current > Math.max(0, duration - (frameFlicksNum ?? 0))) tRef.current = Math.max(0, duration - (frameFlicksNum ?? 0));
    apply(tRef.current);
    setShownTime(tRef.current);
  }, [entries, look, urls, duration, apply, frameFlicksNum]);

  // The Timeline drives the preview when it is clicked or scrubbed.
  useEffect(() => {
    if (frameFlicksNum === null) return;
    return subscribePlayhead((flicks, source) => {
      if (source !== 'timeline') return;
      if (playingRef.current) pause();
      seek(sequenceToVideo(flicks, clipsRef.current, frameFlicksNum), true);
    });
  }, [frameFlicksNum, pause, seek]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (/^(input|textarea|select|button)$/i.test(el.tagName) || el.isContentEditable)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggle();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        step(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, step]);

  useEffect(
    () => () => {
      playingRef.current = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (musicPath) {
      audio.src = isTauriEnvironment() ? convertFileSrc(musicPath) : musicPath;
      audio.volume = Math.min(1, Math.pow(10, (state?.background_music?.volume_db ?? 0) / 20));
    } else {
      audio.removeAttribute('src');
    }
  }, [musicPath, state?.background_music?.volume_db]);

  if (entries.length === 0) {
    return (
      <div className="Monitor Monitor--player" role="region" aria-label="Preview">
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '32px', opacity: 0.5 }} aria-hidden="true">🎬</span>
          <div style={{ fontWeight: 600 }}>No clips on timeline</div>
          <div>Import media and drag clips to the timeline to see a preview here.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="Monitor Monitor--player" role="region" aria-label="Live preview" data-live-preview>
      <div className="Player">
        <div className="Player-stage">
          <div ref={stageRef} className="LiveStage">
            <video ref={(el) => { els.current[0] = el; }} muted playsInline />
            <video ref={(el) => { els.current[1] = el; }} muted playsInline />
          </div>
          <audio ref={audioRef} />
          <span className="Player-badge" title="Instant preview of the proxies. Looks and transitions are close approximations; the export is exact.">
            Live preview
          </span>
          {onExact && (
            <div className="Player-corner">
              <button type="button" className="Button" onClick={onExact} title="Render the exact result with FFmpeg (slower)">
                Exact render
              </button>
            </div>
          )}
        </div>
        <div role="toolbar" aria-label="Preview transport" className="Player-bar">
          <button type="button" className="Button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
            {playing ? '⏸' : '▶'}
          </button>
          <button type="button" className="Button" onClick={() => step(-1)} aria-label="Step back one frame" title="Back one frame (←)">◀</button>
          <button type="button" className="Button" onClick={() => step(1)} aria-label="Step forward one frame" title="Forward one frame (→)">▶</button>
          <span ref={timecodeRef} aria-label="Current timecode" className="StatusMono Player-timecode">00:00:00:00</span>
          <input
            type="range"
            className="Player-seek"
            aria-label="Seek preview"
            min={0}
            max={Math.max(1, duration)}
            step={frameFlicksNum ?? 1}
            value={Math.min(shownTime, Math.max(1, duration))}
            onChange={(e) => {
              if (playingRef.current) pause();
              seek(Number(e.target.value));
            }}
          />
          <span className="StatusMono">{formatTime(shownTime)} / {formatTime(duration)}</span>
        </div>
      </div>
    </div>
  );
}
