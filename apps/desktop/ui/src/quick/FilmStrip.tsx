import { useMemo, useRef, useState } from 'react';
import type { PointerEvent as Pointer } from 'react';
import { Lock } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan, placed } from '../film/model.ts';
import type { Film, Span, Track } from '../film/model.ts';
import { beatsUnder, stretches } from '../film/sounds.ts';
import { clipOf, insert, move } from '../film/edit.ts';
import { secondsText, useFrame } from '../player/clock.ts';
import { useShotZone } from '../ui/drag.tsx';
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
  const at = track.peak - first.start;
  return at > 0 && at < first.to ? at / long : null;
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

function Head() {
  const { clock, length } = useFilm();
  const frame = useFrame(clock);
  return <i className="strip-head" style={{ left: `${(frame / Math.max(1, length - 1)) * 100}%` }} />;
}

export function FilmStrip() {
  const { film, clock, length, shot, shots, video, ready, tracks, marked, select, apply, touchedByAi } = useFilm();
  const strip = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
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

  const press = (e: Pointer, id: string) => {
    if (e.button !== 0) return;
    const { clientX: from } = e;
    let moved = false;
    const go = (m: PointerEvent) => {
      moved ||= Math.abs(m.clientX - from) > 6;
      if (moved) setDrop(gapAt(m.clientX));
    };
    const stop = (m: PointerEvent) => {
      window.removeEventListener('pointermove', go);
      window.removeEventListener('pointerup', stop);
      setDrop(null);
      if (!moved) {
        select(id);
        clock.pause();
        clock.seek(frameAt(m.clientX));
        return;
      }
      const gap = gapAt(m.clientX);
      apply('Presunúť záber', (f) => move(f, [id], gap));
    };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', stop);
  };

  useShotZone(whole, {
    over: (x) => setDrop(gapAt(x)),
    leave: () => setDrop(null),
    drop: (id, x) => {
      const found = shots.find((s) => s.id === id);
      const source = found && video(found.video);
      const gap = gapAt(x);
      if (found && source) {
        apply('Pridať záber', (f) => insert(f, clipOf(f, found, source, Math.round((4 * f.rate.num) / f.rate.den)), gap));
      }
    },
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
      <div className="strip-beats" aria-hidden="true">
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
              onPointerDown={(e) => press(e, clip.id)}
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
        <Head />
      </div>
      <div className="strip-wave">
        <div className="under" style={under(span, length)}>
          {film.music &&
            stretches(film.music, long).map((s) => (
              <span key={s.index} style={{ left: `${(s.from / long) * 100}%`, width: `${((s.to - s.from) / long) * 100}%` }}>
                <Wave track={tracks.find((m) => m.file === s.file)} start={s.start} span={s.to - s.from} />
              </span>
            ))}
        </div>
        <Head />
      </div>
    </section>
  );
}
