import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as Pointer } from 'react';
import { GripVertical, Lock } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan, placed } from '../film/model.ts';
import type { Film, Span, Track } from '../film/model.ts';
import { beatsUnder, stretches } from '../film/sounds.ts';
import { move } from '../film/edit.ts';
import { landingAt } from '../film/trial.ts';
import { clockText, secondsText, useFrame } from '../player/clock.ts';
import { Joins } from '../editor/Joins.tsx';
import { follow, useDropZone } from '../ui/drag.tsx';
import { readyPictures } from '../film/ready.ts';

/** Where the part with music lies on something as wide as the film. */
export const under = ({ from, to }: Span, length: number) => ({
  left: `${(from / Math.max(1, length)) * 100}%`,
  width: `${((to - from) / Math.max(1, length)) * 100}%`,
});

/** Beats of the music that fall into the part of the film that has it, as parts
 * of its length in milliseconds. */
export const beatsIn = (film: Film, tracks: Track[], long: number): { part: number; bar: boolean }[] =>
  beatsUnder(film.music, tracks, long).map(({ ms, bar }) => ({ part: ms / long, bar }));

/** Where the first track is strongest, as a part of the music's length. */
export function peakIn(film: Film, tracks: Track[], long: number): number | null {
  const [first] = film.music ? stretches(film.music, long) : [];
  const track = tracks.find((t) => t.file === first?.file);
  if (!first || !track) return null;
  // Heard more than once in a much longer film, the last one is the real one.
  const piece = first.pieces.findLast((p) => track.peak > p.start && track.peak < p.start + p.to - p.from);
  return piece ? (piece.from + track.peak - piece.start) / long : null;
}

/** The loudness curve of the part the film uses, drawn as one shape. */
export function Wave({ track, start, span }: { track: Track | undefined; start: number; span: number }) {
  const path = useMemo(() => {
    if (!track || track.wave.length === 0) return '';
    const points = 240;
    const height = Array.from({ length: points + 1 }, (_, i) => {
      const at = ((start + (span * i) / points) / track.milliseconds) * (track.wave.length - 1);
      const low = track.wave[Math.floor(at)] ?? 0;
      const high = track.wave[Math.ceil(at)] ?? low;
      return low + (high - low) * (at % 1);
    });
    return `M0 100 ${height.map((h, i) => `L${i} ${100 - h * 0.92}`).join(' ')} L${points} 100 Z`;
  }, [track, start, span]);
  if (!path) return null;
  return (
    <svg className="wave" viewBox="0 0 240 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function Head({ time = false }: { time?: boolean }) {
  const { clock, length, film } = useFilm();
  const frame = useFrame(clock);
  return (
    <i className={`strip-head ${time ? 'held' : ''}`} style={{ left: `${(frame / Math.max(1, length - 1)) * 100}%` }}>
      {time && <output>{clockText(frame, film.rate, true)}</output>}
    </i>
  );
}

export function FilmStrip() {
  const { film, clock, length, shot, video, ready, tracks, marked, select, apply, touchedByAi } = useFilm();
  const strip = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
  /** The person goes through the film by dragging. */
  const [scrubbing, setScrubbing] = useState(false);
  const [wide, setWide] = useState(1000);
  useEffect(() => {
    if (!whole.current) return;
    const watch = new ResizeObserver(([entry]) => entry && setWide(entry.contentRect.width));
    watch.observe(whole.current);
    return () => watch.disconnect();
  }, []);
  const clips = placed(film);
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const beats = useMemo(() => beatsIn(film, tracks, long), [film, tracks, long]);
  const peak = peakIn(film, tracks, long);

  const frameAt = (x: number) => {
    const box = strip.current?.getBoundingClientRect();
    return box ? ((x - box.left) / box.width) * length : 0;
  };
  /** Between which clips something dropped at `x` lands. */
  const gapAt = (x: number) => {
    const frame = frameAt(x);
    return clips.filter((p) => p.at + p.clip.frames / 2 < frame).length;
  };

  /** Go through the film, like on the timeline of the Studio. A press without
   * a move also chooses the clip under it. */
  const scrub = (e: Pointer, id: string | null) => {
    if (e.button !== 0) return;
    const { clientX: from } = e;
    let moved = false;
    clock.pause();
    clock.seek(frameAt(from));
    follow(
      (m) => {
        moved ||= Math.abs(m.clientX - from) > 3;
        if (moved) setScrubbing(true);
        clock.seek(frameAt(m.clientX));
      },
      () => {
        setScrubbing(false);
        if (!moved && id) select(id);
      },
    );
  };
  /** The grip of a clip moves it to another place. */
  const carry = (e: Pointer, id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    select(id);
    follow(
      (m) => setDrop(gapAt(m.clientX)),
      (m) => {
        setDrop(null);
        const gap = gapAt(m.clientX);
        apply('Presunúť záber', (f) => move(f, [id], gap));
      },
    );
  };

  // Only shots are offered beside the strip.
  const landing = (x: number) => landingAt(film, video, clips.length > 0 ? frameAt(x) : 0);
  useDropZone(whole, {
    over: (x) => setDrop(landing(x).gap),
    leave: () => setDrop(null),
    drop: (x, thing) => thing.put(landing(x)),
  });

  if (film.clips.length === 0) {
    return (
      <section className={`strip empty ${drop === null ? '' : 'over'}`} aria-label="Film" ref={whole}>
        <p>Vyber štýl a daj vytvoriť film. Alebo sem potiahni zábery, ktoré v ňom chceš mať.</p>
      </section>
    );
  }
  return (
    <section className="strip" aria-label="Film" ref={whole}>
      <div className="strip-beats" aria-hidden="true" onPointerDown={(e) => scrub(e, null)}>
        <div className="under" style={under(span, length)}>
          {beats.map((b) => (
            <i key={b.part} className={b.bar ? 'bar' : ''} style={{ left: `${b.part * 100}%` }} />
          ))}
          {peak !== null && <b style={{ left: `${peak * 100}%` }}>vrchol hudby</b>}
        </div>
      </div>
      <div
        className="strip-clips"
        ref={strip}
      >
        {clips.map(({ clip, at, index }) => {
          const own = shot(clip.shot);
          const picture = own?.pictures[1] ?? readyPictures(video(clip.video), ready)[2];
          return (
            <button
              key={clip.id}
              type="button"
              className={`strip-clip ${marked.includes(clip.id) ? 'chosen' : ''} ${touchedByAi.has(clip.id) ? 'by-ai' : ''} ${drop === index ? 'drop-before' : ''} ${drop === clips.length && index === clips.length - 1 ? 'drop-after' : ''}`}
              style={{ flexGrow: clip.frames, backgroundImage: picture ? `url("${picture}")` : undefined }}
              onPointerDown={(e) => scrub(e, clip.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  select(clip.id);
                  clock.seek(at);
                }
              }}
              aria-label={`Záber ${index + 1}: ${own?.subject || own?.id || ''}, ${secondsText(clip.frames, film.rate)}`}
            >
              {clip.transitionFrames > 0 && (
                <span className="strip-blend" style={{ width: `${(clip.transitionFrames / clip.frames) * 100}%` }} />
              )}
              {/* Only the chosen clip can be carried away, so that going
                  through the film never moves one by accident. */}
              {marked.includes(clip.id) && (
                <span className="strip-grip" title="Potiahni a presuň záber inam" onPointerDown={(e) => carry(e, clip.id)}>
                  <GripVertical />
                </span>
              )}
              {clip.protected && <Lock className="strip-lock" />}
              <span className="strip-length">{secondsText(clip.frames, film.rate)}</span>
            </button>
          );
        })}
        {film.titles.map((t) => (
          <span
            key={t.id}
            className="strip-title"
            style={{ left: `${(t.at / length) * 100}%`, width: `${(t.frames / length) * 100}%` }}
          >
            {t.text}
          </span>
        ))}
        <Head time={scrubbing} />
        <Joins
          wide={(frames) => (frames / Math.max(1, length)) * wide}
          left={(frame) => `${(frame / Math.max(1, length)) * 100}%`}
          onDrag={(e) => scrub(e, null)}
        />
      </div>
      <div className="strip-wave" onPointerDown={(e) => scrub(e, null)}>
        <div className="under" style={under(span, length)}>
          {film.music &&
            stretches(film.music, long).flatMap((s) =>
              s.pieces.map((p) => (
                <span key={p.from} style={{ left: `${(p.from / long) * 100}%`, width: `${((p.to - p.from) / long) * 100}%` }}>
                  <Wave track={tracks.find((m) => m.file === s.file)} start={p.start} span={p.to - p.from} />
                </span>
              )),
            )}
        </div>
        <Head />
      </div>
    </section>
  );
}
