// The music and the sounds on the timeline: cuts and the level of the music,
// and every sound where it is heard.

import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as Press } from 'react';
import { Lock } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan } from '../film/model.ts';
import type { Film, FilmMusic, MusicShape, Video } from '../film/model.ts';
import {
  addPoint,
  dropPoint,
  heard,
  levelAt,
  LOUDEST,
  moveCut,
  movePoint,
  moveSound,
  QUIETEST,
  soundName,
  stretches,
  stretchSound,
} from '../film/sounds.ts';
import { nameIn } from '../film/tracks.ts';
import type { Heard } from '../film/sounds.ts';
import { levelText, t } from '../i18n/sk.ts';
import { clockText } from '../player/clock.ts';
import { beatsIn, peakIn, Wave } from '../quick/FilmStrip.tsx';
import { follow } from '../ui/drag.tsx';

/** How the timeline turns places into frames. */
export interface Ruler {
  /** Pixels per frame. */
  scale: number;
  /** The nearest beat, when it is near enough. */
  pulled: (frame: number) => number;
  frameAt: (x: number) => number;
}

/** Pixels above and below the curve, so that its points can be grabbed. */
const ROOM = 6;
const heightOf = (tenths: number) => (LOUDEST - tenths) / (LOUDEST - QUIETEST);

function Curve({ shape, long, wide, onDraft, onDone }: {
  shape: MusicShape;
  /** Milliseconds and pixels of the music. */
  long: number;
  wide: number;
  onDraft: (shape: MusicShape | null) => void;
  onDone: (label: string, change: (shape: MusicShape) => MusicShape) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const x = (ms: number) => (ms / long) * wide;
  const y = (tenths: number) => heightOf(tenths) * 100;

  /** Millisecond and level under the pointer; whole decibels, zero pulls. */
  const under = (e: { clientX: number; clientY: number }) => {
    const { left, top, height } = box.current!.getBoundingClientRect();
    const part = (e.clientY - top) / Math.max(1, height);
    const tenths = Math.round((LOUDEST - part * (LOUDEST - QUIETEST)) / 10) * 10;
    return { at: ((e.clientX - left) / wide) * long, tenths: Math.abs(tenths) <= 10 ? 0 : tenths };
  };
  /** Drag one point of `from`; `index` is where it is there. */
  const drag = (from: MusicShape, index: number, isNew: boolean) => {
    let next = from;
    setHeld(index);
    follow(
      (m) => {
        const { at, tenths } = under(m);
        next = movePoint(from, index, Math.min(long, at), tenths);
        onDraft(next);
      },
      () => {
        setHeld(null);
        onDraft(null);
        if (isNew || next !== from) onDone('Hlasitosť hudby', () => next);
      },
    );
  };
  const pressLine = (e: Press) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { at } = under(e);
    const made = addPoint(shape, at, levelAt(shape, at));
    drag(made, made.volume.findIndex((p) => p.at === Math.round(at)), true);
  };
  const keys = (e: KeyboardEvent, index: number) => {
    const point = shape.volume[index]!;
    const by = { ArrowUp: 10, ArrowDown: -10 }[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') onDone('Hlasitosť hudby', (s) => dropPoint(s, index));
    else if (by) onDone('Hlasitosť hudby', (s) => movePoint(s, index, point.at, point.tenths + by));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const points = shape.volume;
  const line = [
    `M0 ${y(levelAt(shape, 0))}`,
    ...points.map((p) => `L${x(p.at)} ${y(p.tenths)}`),
    `L${wide} ${y(levelAt(shape, long))}`,
  ].join(' ');
  return (
    <div className="curve" ref={box} style={{ top: ROOM, bottom: ROOM }}>
      <svg viewBox={`0 0 ${wide} 100`} preserveAspectRatio="none" aria-hidden="true">
        <path className="curve-line" d={line} />
        <path className="curve-grip" d={line} onPointerDown={pressLine}>
          <title>Potiahni čiaru a hudba bude od tohto miesta tichšia alebo hlasnejšia</title>
        </path>
      </svg>
      {points.map((p, i) => (
        <button
          key={i}
          type="button"
          className={`curve-point ${held === i ? 'held' : ''}`}
          style={{ left: x(p.at), top: `${y(p.tenths)}%` }}
          aria-label={`Hlasitosť hudby ${levelText(p.tenths)} v čase ${Math.round(p.at / 1000)} s`}
          title={`${levelText(p.tenths)}. Dvojklik bod zmaže.`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            drag(shape, i, false);
          }}
          onDoubleClick={() => onDone('Hlasitosť hudby', (s) => dropPoint(s, i))}
          onKeyDown={(e) => keys(e, i)}
        >
          {held === i && <output>{levelText(p.tenths)}</output>}
        </button>
      ))}
    </div>
  );
}

export function MusicLane({ ruler }: { ruler: Ruler }) {
  const { film, tracks, video, apply, select, marked, clock } = useFilm();
  const [draft, setDraft] = useState<FilmMusic | null>(null);
  const music = draft ?? film.music;
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const beats = useMemo(() => beatsIn(film, tracks, long), [film, tracks, long]);
  if (!music || long <= 0) return <div className="lane music-lane" />;
  const wide = (span.to - span.from) * ruler.scale;
  const x = (ms: number) => (ms / long) * wide;
  const peak = peakIn(film, tracks, long);
  const change = (label: string, next: (music: FilmMusic) => FilmMusic) =>
    apply(label, (f) => (f.music ? { ...f, music: next(f.music) } : null));

  const press = (e: Press, index: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select(`m${index}`);
    clock.pause();
    clock.seek(ruler.frameAt(e.clientX));
  };
  const pressCut = (e: Press, index: number) => {
    const now = film.music;
    const part = now?.shape.parts.filter((p) => !p.joined)[index - 1];
    if (e.button !== 0 || !part || !now) return;
    e.stopPropagation();
    select(`m${index}`);
    const from = e.clientX;
    let at = part.at;
    follow(
      (m) => {
        const frame = ruler.pulled(span.from + (x(part.at) + m.clientX - from) / ruler.scale);
        at = milliseconds(frame - span.from, film.rate);
        setDraft(moveCut(now, index, at));
      },
      () => {
        setDraft(null);
        if (at !== part.at) change('Posunúť strih hudby', (m) => moveCut(m, index, at));
      },
    );
  };

  return (
    <div className="lane music-lane">
      <div className="music-block" style={{ left: span.from * ruler.scale, width: wide }}>
        {stretches(music, long).map((s) => {
          const name = s.file === null ? 'Ticho' : nameIn(film.name, s.file);
          return (
            <div
              key={s.index}
              role="button"
              tabIndex={0}
              aria-label={`Hudba: ${name}, od ${Math.round(s.from / 1000)} do ${Math.round(s.to / 1000)} s`}
              className={`music-part ${marked.includes(`m${s.index}`) ? 'chosen' : ''} ${s.file === null ? 'silent' : ''}`}
              style={{ left: x(s.from), width: Math.max(2, x(s.to - s.from)) }}
              onPointerDown={(e) => press(e, s.index)}
              onKeyDown={(e) => e.key === 'Enter' && select(`m${s.index}`)}
            >
              {s.pieces.map((p) => (
                <div key={p.from} className="piece" style={{ left: x(p.from - s.from), width: x(p.to - p.from) }}>
                  <Wave track={tracks.find((m) => m.file === s.file)} start={p.start} span={p.to - p.from} />
                </div>
              ))}
              {s.blend > 0 && <em style={{ width: x(s.blend) }} />}
              <span>{name}</span>
              {s.index > 0 && <i className="edge start" onPointerDown={(e) => pressCut(e, s.index)} />}
            </div>
          );
        })}
        {music.shape.muffled.map((m) => (
          <u key={m.from} title="Tlmená hudba" style={{ left: x(m.from), width: x(Math.min(long, m.to) - m.from) }} />
        ))}
        {beats.map((b) => (
          <i key={b.part} className={b.bar ? 'beat bar' : 'beat'} style={{ left: `${b.part * 100}%` }} />
        ))}
        {peak !== null && <b style={{ left: `${peak * 100}%` }}>vrchol</b>}
        <Curve
          shape={music.shape}
          long={long}
          wide={wide}
          onDraft={(shape) => setDraft(shape && { ...film.music!, shape })}
          onDone={(label, next) => change(label, (m) => ({ ...m, shape: next(m.shape) }))}
        />
      </div>
    </div>
  );
}

export interface InRow extends Heard {
  key: string;
  row: number;
}

/** Sounds heard at the same time lie in rows under each other. */
export function soundRows(film: Film, video: (id: number) => Video | undefined): InRow[] {
  const ends: number[] = [];
  return heard(film, video)
    .sort((a, b) => a.at - b.at)
    .map((h) => {
      // A rise and the hit it ends in share a row.
      const free = ends.findIndex((end) => end <= h.at + 60);
      const row = free < 0 ? ends.length : free;
      ends[row] = h.at + h.length;
      return { ...h, row, key: `${h.sound.id}-${h.at}` };
    });
}

/** Sounds of the picture and accents of the edit share one lane; a colour tells
 * them apart. */
export function SoundsLane({ ruler, rows }: { ruler: Ruler; rows: InRow[] }) {
  const { film, video, sounds, accents, apply, select, marked, clock, touchedByAi } = useFilm();
  const [drag, setDrag] = useState<{ key: string; by: number; end: boolean } | null>(null);
  /** Pixels per millisecond. */
  const px = (ruler.scale * film.rate.num) / (1000 * film.rate.den);
  const press = (e: Press, h: InRow, end: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select(h.sound.id);
    const from = e.clientX;
    let by = 0;
    follow(
      (m) => {
        const moved = m.clientX - from;
        by = Math.abs(moved) > 3 || by !== 0 ? moved : 0;
        if (by !== 0) setDrag({ key: h.key, by, end });
      },
      (m) => {
        setDrag(null);
        if (by === 0) {
          clock.pause();
          clock.seek(ruler.frameAt(m.clientX));
        } else if (end) apply('Dĺžka zvuku', (f) => stretchSound(f, h, by / px));
        else apply('Posunúť zvuk', (f) => moveSound(f, video, h, by / px));
      },
    );
  };
  return (
    <div className="lane sounds-lane">
      {rows.map((h) => {
        const { sound } = h;
        /** It belongs to a cut, not to the picture. */
        const ofEdit = sound.place.kind === 'cut';
        const now = drag?.key === h.key ? drag : { by: 0, end: false };
        const item = (ofEdit ? accents : sounds).find((s) => s.file === sound.file);
        return (
          <div
            key={h.key}
            role="button"
            tabIndex={0}
            aria-label={`Zvuk: ${sound.name}, od ${clockText(Math.round((h.at * film.rate.num) / (1000 * film.rate.den)), film.rate, true)}`}
            title={sound.name}
            className={`sound-block ${ofEdit ? 'accent' : ''} ${marked.includes(sound.id) ? 'chosen' : ''} ${touchedByAi.has(sound.id) ? 'by-ai' : ''}`}
            style={
              {
                left: h.at * px,
                width: Math.max(8, h.length * px + (now.end ? now.by : 0)),
                transform: now.end || now.by === 0 ? undefined : `translateX(${now.by}px)`,
                '--row': h.row,
              } as CSSProperties
            }
            onPointerDown={(e) => press(e, h, false)}
            onKeyDown={(e) => e.key === 'Enter' && select(sound.id)}
          >
            {(sound.place.kind === 'moment' || ofEdit) && item && (
              <Wave
                track={{ file: item.file, url: null, bpm: 0, milliseconds: item.milliseconds, beats: [], firstBar: 0, peak: 0, wave: item.wave, origin: 'own', came: 0 }}
                start={sound.start}
                span={h.length}
              />
            )}
            {h.cue !== null && <b style={{ left: (h.cue - h.at) * px }} />}
            <span>
              {sound.protected && !ofEdit && <Lock />}
              {sound.name || soundName(sound.file)}
            </span>
            {sound.place.kind !== 'shot' && !ofEdit && <i className="edge end" title={t.drag} onPointerDown={(e) => press(e, h, true)} />}
          </div>
        );
      })}
    </div>
  );
}
