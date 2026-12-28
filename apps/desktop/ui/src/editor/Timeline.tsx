import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as Press, WheelEvent } from 'react';
import { Film as FilmIcon, Lock, Magnet, Music, Scissors, Type, ZoomIn, ZoomOut } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, placed, toFrames } from '../film/model.ts';
import type { Clip } from '../film/model.ts';
import { changeTitle, clipOf, insert, move, split, trim } from '../film/edit.ts';
import { clockText, secondsText, useFrame } from '../player/clock.ts';
import { beatsIn, Wave } from '../quick/FilmStrip.tsx';
import { SHOT_DRAG } from '../quick/ShotList.tsx';
import { IconButton } from '../ui/parts.tsx';
import { shotsText, t, transitions } from '../i18n/sk.ts';

const ZOOM_MIN = 1;
const ZOOM_MAX = 12;
/** How near an edge jumps to a beat or a cut, in pixels. */
const PULL = 8;

type Drag =
  | { kind: 'trim'; id: string; edge: 'start' | 'end'; from: number; done: number }
  | { kind: 'move'; id: string; x: number; by: number; gap: number }
  | { kind: 'title'; id: string; from: number; at: number; frames: number; part: 'all' | 'start' | 'end' };

function Playhead({ wide }: { wide: number }) {
  const { clock, length } = useFilm();
  const frame = useFrame(clock);
  return <i className="playhead" style={{ transform: `translateX(${(frame / Math.max(1, length)) * wide}px)` }} />;
}

/** Pictures of a clip, repeated so that they never stretch. */
function Thumbs({ clip, wide }: { clip: Clip; wide: number }) {
  const { shot, shots } = useFilm();
  const own = shot(clip.shot) ?? shots.find((s) => s.video === clip.video);
  const count = Math.max(1, Math.ceil(wide / 104));
  if (!own || own.pictures.length === 0) return null;
  return (
    <span className="thumbs">
      {Array.from({ length: count }, (_, i) => (
        <img
          key={i}
          src={own.pictures[Math.min(own.pictures.length - 1, Math.floor((i / count) * own.pictures.length))]}
          alt=""
          draggable={false}
        />
      ))}
    </span>
  );
}

export function Timeline() {
  const { film, clock, length, shot, shots, video, tracks, selected, select, apply, touchedByAi } = useFilm();
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(true);
  const [room, setRoom] = useState(1000);
  const [drag, setDrag] = useState<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const track = tracks.find((m) => m.file === film.music?.file);
  const clips = placed(film);
  const wide = Math.max(100, room * zoom);
  const scale = wide / Math.max(1, length);

  useEffect(() => {
    if (!scroller.current) return;
    const watch = new ResizeObserver(([entry]) => entry && setRoom(entry.contentRect.width - 24));
    watch.observe(scroller.current);
    return () => watch.disconnect();
  }, []);

  const beats = useMemo(() => beatsIn(film, track, length), [film, track, length]);
  const peak = track && film.music ? (track.peak - film.music.start) / milliseconds(length, film.rate) : -1;
  const beatFrames = useMemo(() => beats.map((b) => Math.round(b.part * length)), [beats, length]);

  const frameAt = (x: number) => {
    const box = scroller.current;
    if (!box) return 0;
    return (x - box.getBoundingClientRect().left + box.scrollLeft - 12) / scale;
  };
  /** The nearest beat, when it is near enough to pull. */
  const pulled = (frame: number) => {
    if (!snap) return Math.round(frame);
    const near = beatFrames.reduce((a, b) => (Math.abs(b - frame) < Math.abs(a - frame) ? b : a), Infinity);
    return Math.abs(near - frame) * scale < PULL ? near : Math.round(frame);
  };

  const follow = (go: (e: PointerEvent) => void, stop: (e: PointerEvent) => void) => {
    const end = (e: PointerEvent) => {
      window.removeEventListener('pointermove', go);
      window.removeEventListener('pointerup', end);
      stop(e);
    };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', end);
  };

  const scrub = (e: Press) => {
    if (e.button !== 0) return;
    clock.pause();
    clock.seek(frameAt(e.clientX));
    follow(
      (m) => clock.seek(frameAt(m.clientX)),
      () => undefined,
    );
  };

  const pressEdge = (e: Press, clip: Clip, at: number, edge: 'start' | 'end') => {
    e.stopPropagation();
    const source = video(clip.video);
    if (e.button !== 0 || !source) return;
    select(clip.id);
    clock.pause();
    const from = e.clientX;
    let done = 0;
    let wanted = 0;
    follow(
      (m) => {
        const by = (m.clientX - from) / scale;
        // The end of a clip is a cut; it likes to fall on a beat.
        wanted = edge === 'end' ? pulled(at + clip.frames + by) - at - clip.frames : Math.round(by);
        const next = trim(film, clip.id, edge, wanted, source);
        const now = next.clips.find((c) => c.id === clip.id)!;
        done = now.frames - clip.frames;
        setDrag({ kind: 'trim', id: clip.id, edge, from, done });
        clock.seek(edge === 'end' ? at + now.frames - 1 : at);
      },
      () => {
        setDrag(null);
        if (done !== 0) apply('Skrátiť záber', (f) => trim(f, clip.id, edge, wanted, source));
      },
    );
  };

  const pressClip = (e: Press, clip: Clip) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    select(clip.id);
    const x = e.clientX;
    const old = film.clips.findIndex((c) => c.id === clip.id);
    let gap = old;
    let moved = false;
    follow(
      (m) => {
        moved ||= Math.abs(m.clientX - x) > 5;
        if (!moved) return;
        const frame = frameAt(m.clientX);
        gap = clips.filter((p) => p.at + p.clip.frames / 2 < frame).length;
        setDrag({ kind: 'move', id: clip.id, x, by: m.clientX - x, gap });
      },
      (m) => {
        setDrag(null);
        if (!moved) {
          clock.pause();
          clock.seek(frameAt(m.clientX));
          return;
        }
        const to = gap > old ? gap - 1 : gap;
        if (to !== old) apply('Presunúť záber', (f) => move(f, clip.id, to));
      },
    );
  };

  const pressTitle = (e: Press, id: string, part: 'all' | 'start' | 'end') => {
    e.stopPropagation();
    const title = film.titles.find((x) => x.id === id);
    if (e.button !== 0 || !title) return;
    select(id);
    const from = e.clientX;
    let next = { at: title.at, frames: title.frames };
    follow(
      (m) => {
        const by = Math.round((m.clientX - from) / scale);
        if (part === 'all') next = { at: Math.max(0, title.at + by), frames: title.frames };
        else if (part === 'end') next = { at: title.at, frames: Math.max(15, title.frames + by) };
        else {
          const at = Math.min(title.at + title.frames - 15, Math.max(0, title.at + by));
          next = { at, frames: title.at + title.frames - at };
        }
        setDrag({ kind: 'title', id, from, ...next, part });
      },
      () => {
        setDrag(null);
        if (next.at !== title.at || next.frames !== title.frames) {
          apply('Posunúť titulok', (f) => changeTitle(f, id, next));
        }
        // Show the title being worked on.
        if (clock.frame < next.at || clock.frame >= next.at + next.frames) {
          clock.pause();
          clock.seek(next.at + next.frames / 2);
        }
      },
    );
  };

  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * (e.deltaY < 0 ? 1.2 : 1 / 1.2))));
  };

  const cut = () => apply('Rozdeliť záber', (f) => split(f, clock.frame, video));
  const stepSeconds = [1, 2, 5, 10, 30, 60].find((s) => toFrames(s, film.rate) * scale > 64) ?? 120;
  const ticks = Array.from(
    { length: Math.floor(length / toFrames(stepSeconds, film.rate)) + 1 },
    (_, i) => i * toFrames(stepSeconds, film.rate),
  );
  const shown = (clip: Clip) =>
    drag?.kind === 'trim' && drag.id === clip.id ? clip.frames + drag.done : clip.frames;

  let x = 0;
  return (
    <section className="timeline" aria-label="Časová os" onWheel={onWheel}>
      <div className="timeline-tools">
        <IconButton name="Rozdeliť tu (S)" onClick={cut}>
          <Scissors />
        </IconButton>
        <IconButton name="Prichytávať na rytmus" active={snap} aria-pressed={snap} onClick={() => setSnap(!snap)}>
          <Magnet />
        </IconButton>
        <span className="timeline-info">
          {shotsText(film.clips.length)}, {clockText(length, film.rate)}
          {track && `, ${Math.round(track.bpm)} úderov za minútu`}
        </span>
        <IconButton name="Oddialiť" onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z / 1.5))}>
          <ZoomOut />
        </IconButton>
        <input
          type="range"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={0.1}
          value={zoom}
          aria-label="Priblíženie osi"
          onChange={(e) => setZoom(Number(e.target.value))}
        />
        <IconButton name="Priblížiť" onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z * 1.5))}>
          <ZoomIn />
        </IconButton>
      </div>
      <div className="timeline-heads" aria-hidden="true">
        <span />
        <span title={t.titles}>
          <Type />
        </span>
        <span title={t.video}>
          <FilmIcon />
        </span>
        <span title={t.music}>
          <Music />
        </span>
      </div>
      <div className="timeline-scroll" ref={scroller}>
        <div
          className="timeline-body"
          style={{ width: wide }}
          onPointerDown={scrub}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(SHOT_DRAG)) e.preventDefault();
          }}
          onDrop={(e) => {
            const found = shots.find((s) => s.id === e.dataTransfer.getData(SHOT_DRAG));
            const source = found && video(found.video);
            const frame = frameAt(e.clientX);
            const gap = clips.filter((p) => p.at + p.clip.frames / 2 < frame).length;
            if (found && source) {
              apply('Pridať záber', (f) => insert(f, clipOf(f, found, source, toFrames(4, f.rate)), gap));
            }
          }}
        >
          <div className="ruler">
            {ticks.map((f) => (
              <span key={f} style={{ left: f * scale }}>
                {clockText(f, film.rate)}
              </span>
            ))}
          </div>
          <div className="lane titles-lane">
            {film.titles.map((title) => {
              const now = drag?.kind === 'title' && drag.id === title.id ? drag : title;
              return (
                <div
                  key={title.id}
                  role="button"
                  tabIndex={0}
                  className={`title-block ${title.id === selected ? 'chosen' : ''} ${touchedByAi.has(title.id) ? 'by-ai' : ''}`}
                  style={{ left: now.at * scale, width: now.frames * scale }}
                  onPointerDown={(e) => pressTitle(e, title.id, 'all')}
                  onKeyDown={(e) => e.key === 'Enter' && select(title.id)}
                >
                  <i className="edge start" onPointerDown={(e) => pressTitle(e, title.id, 'start')} />
                  {title.text}
                  <i className="edge end" onPointerDown={(e) => pressTitle(e, title.id, 'end')} />
                </div>
              );
            })}
          </div>
          <div className="lane video-lane">
            {clips.map(({ clip, at, index }) => {
              const frames = shown(clip);
              const left = x;
              x += frames * scale;
              const own = shot(clip.shot);
              const lifted = drag?.kind === 'move' && drag.id === clip.id;
              return (
                <div
                  key={clip.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Záber ${index + 1}: ${own?.subject || clip.shot || ''}`}
                  className={`clip ${clip.id === selected ? 'chosen' : ''} ${touchedByAi.has(clip.id) ? 'by-ai' : ''} ${lifted ? 'lifted' : ''} ${drag?.kind === 'move' && drag.gap === index ? 'drop-before' : ''}`}
                  style={{
                    left,
                    width: frames * scale - 2,
                    transform: lifted ? `translateX(${drag.by}px)` : undefined,
                  }}
                  onPointerDown={(e) => pressClip(e, clip)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      select(clip.id);
                      clock.seek(at);
                    }
                  }}
                >
                  <Thumbs clip={clip} wide={frames * scale} />
                  {clip.transitionFrames > 0 && (
                    <span
                      className="blend"
                      style={{ width: clip.transitionFrames * scale }}
                      title={transitions[clip.transition]}
                    />
                  )}
                  <span className="clip-name">
                    {clip.protected && <Lock />}
                    {own?.subject || clip.shot}
                  </span>
                  <span className="clip-about">
                    {secondsText(frames, film.rate)}
                    {clip.percent !== 100 && ` · ${clip.percent} %`}
                  </span>
                  <i className="edge start" onPointerDown={(e) => pressEdge(e, clip, at, 'start')} />
                  <i className="edge end" onPointerDown={(e) => pressEdge(e, clip, at, 'end')} />
                </div>
              );
            })}
          </div>
          <div className="lane music-lane">
            {film.music && (
              <div className="music-block">
                <Wave film={film} track={track} length={length} />
                {beats.map((b) => (
                  <i key={b.part} className={b.bar ? 'bar' : ''} style={{ left: `${b.part * 100}%` }} />
                ))}
                {peak > 0 && peak < 1 && <b style={{ left: `${peak * 100}%` }}>vrchol</b>}
                <span>{film.music.file.replace(/\.\w+$/, '')}</span>
              </div>
            )}
          </div>
          <Playhead wide={wide} />
        </div>
      </div>
    </section>
  );
}
