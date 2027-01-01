import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as Press, ReactNode } from 'react';
import { ClipboardPaste, Copy, Film as FilmIcon, Lock, AudioLines, Magnet, MapPin, Music, Plus, Scissors, Shrink, Sparkles, Trash2, Type, ZoomIn, ZoomOut } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Choose } from '../film/FilmProvider.tsx';
import { musicSpan, placed, seconds, toFrames } from '../film/model.ts';
import type { Clip, Film, Title } from '../film/model.ts';
import { change, changeTitle, move, remove, trim } from '../film/edit.ts';
import { joinRange } from '../film/effects.ts';
import { hasPart } from '../player/effects.ts';
import { EffectsLane } from './EffectsLane.tsx';
import { canLand, landingAt } from '../film/trial.ts';
import type { Landing, Thing } from '../film/trial.ts';
import { beatFrames } from '../film/sounds.ts';
import { clockText, secondsText, useFrame } from '../player/clock.ts';
import { follow, useDropZone } from '../ui/drag.tsx';
import { Joins } from './Joins.tsx';
import { graphicRows, GraphicsLane } from './GraphicsLane.tsx';
import { MusicLane, SoundsLane, soundRows } from './SoundLanes.tsx';
import { ClipMarks, marksText, SpeedCurve } from './ClipMarks.tsx';
import { readyPictures } from '../film/ready.ts';
import { placeOf } from '../help/places.ts';
import { IconButton } from '../ui/parts.tsx';
import { shotsText, t, titleAnimations, transitions } from '../i18n/sk.ts';

/** Three seconds fill the view at most; a very long timeline would be slow. */
const mostZoom = (long: number) => Math.min(60, Math.max(12, long / 3));
/** Pixels beside the film inside the scrolled part. */
const MARGIN = 12;
/** How near an edge jumps to a beat or a cut, in pixels. */
const PULL = 8;

type Drag =
  | { kind: 'trim'; id: string; edge: 'start' | 'end'; from: number; done: number; now: Clip }
  | { kind: 'move'; ids: string[]; by: number; gap: number }
  /** The length of the transition into a clip. */
  | { kind: 'join'; id: string; frames: number }
  | { kind: 'title'; id: string; from: number; at: number; frames: number; part: 'all' | 'start' | 'end' };

/** Something from the library over the timeline. */
interface Drop {
  thing: Thing;
  landing: Landing;
}

/** How near the timeline is seen and which part of it: the wheel, the keys and
 * the middle button. What is under the pointer stays there. */
function useView(length: number, long: number) {
  const { clock } = useFilm();
  const section = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(1000);
  const [zoom, setZoom] = useState(1);
  const most = mostZoom(long);
  const near = Math.min(zoom, most);
  const wide = Math.max(100, room * near);
  const scale = wide / Math.max(1, length);
  /** Newer than what is drawn when the wheel turns fast. */
  const now = useRef({ zoom: near, scale, most });
  now.current = { zoom: near, scale, most };
  const hold = useRef<{ frame: number; x: number } | null>(null);

  const zoomTo = useRef((change: (zoom: number) => number, pointer?: number) => {
    const box = scroller.current;
    if (!box) return;
    const next = Math.min(now.current.most, Math.max(1, change(now.current.zoom)));
    if (next === now.current.zoom) return;
    now.current.zoom = next;
    const head = MARGIN + clock.frame * now.current.scale - box.scrollLeft;
    const middle = head >= 0 && head <= box.clientWidth ? head : box.clientWidth / 2;
    const x = pointer === undefined ? middle : pointer - box.getBoundingClientRect().left;
    hold.current = { frame: (x + box.scrollLeft - MARGIN) / now.current.scale, x };
    setZoom(next);
  }).current;
  useLayoutEffect(() => {
    const held = hold.current;
    hold.current = null;
    if (held && scroller.current) scroller.current.scrollLeft = MARGIN + held.frame * scale - held.x;
  }, [scale]);

  useEffect(() => {
    const turn = (e: WheelEvent) => {
      const box = scroller.current;
      if (!box) return;
      const by = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 33 : 1);
      e.preventDefault();
      if (e.altKey || e.ctrlKey || e.metaKey) zoomTo((z) => z * Math.exp(-by * 0.0018), e.clientX);
      else box.scrollLeft += by;
    };
    // Windows would go to the menu of the window after Alt.
    const release = (e: KeyboardEvent) => e.key === 'Alt' && e.preventDefault();
    const press = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.body;
      if (e.defaultPrevented || target.closest('input:not([type="range"]), textarea, select, dialog')) return;
      if (e.key === '+' || e.key === '=') zoomTo((z) => z * 1.4);
      else if (e.key === '-') zoomTo((z) => z / 1.4);
      else if (e.key.toLowerCase() === 'z' && e.shiftKey && !e.ctrlKey && !e.metaKey) zoomTo(() => 1);
      else return;
      e.preventDefault();
    };
    const box = section.current;
    box?.addEventListener('wheel', turn, { passive: false });
    window.addEventListener('keyup', release);
    window.addEventListener('keydown', press);
    return () => {
      box?.removeEventListener('wheel', turn);
      window.removeEventListener('keyup', release);
      window.removeEventListener('keydown', press);
    };
  }, [zoomTo]);

  // The timeline goes along with the player, unless the person looks elsewhere.
  const held = useRef(false);
  useEffect(() => {
    let last = scroller.current?.scrollLeft ?? 0;
    let along = true;
    return clock.listen(() => {
      const box = scroller.current;
      if (!box || held.current) return;
      const x = MARGIN + clock.frame * now.current.scale - box.scrollLeft;
      if (x >= 0 && x <= box.clientWidth) along = true;
      else {
        if (clock.playing && Math.abs(box.scrollLeft - last) > 1) along = false;
        if (along || !clock.playing) box.scrollLeft += x - box.clientWidth * (clock.playing ? 0.08 : 0.5);
      }
      last = box.scrollLeft;
    });
  }, [clock]);
  /** A press anywhere on the timeline: it stays still while something is
   * dragged, and the middle button moves it. */
  const press = (e: Press) => {
    const box = scroller.current;
    held.current = true;
    const from = box?.scrollLeft ?? 0;
    const pans = e.button === 1;
    follow(
      (m) => {
        if (pans && box) box.scrollLeft = from + e.clientX - m.clientX;
      },
      () => {
        held.current = false;
      },
    );
  };
  return { section, scroller, setRoom, zoom: near, most, wide, scale, zoomTo, press };
}

/** Ctrl adds one more, Shift takes everything between. */
const how = (e: Press): Choose => (e.shiftKey ? 'upto' : e.ctrlKey || e.metaKey ? 'also' : 'only');

/** Titles seen at the same time lie in rows under each other. */
function rowsOf(titles: Title[]): Map<string, number> {
  const ends: number[] = [];
  const rows = new Map<string, number>();
  for (const title of [...titles].sort((a, b) => a.at - b.at)) {
    const free = ends.findIndex((end) => end <= title.at);
    const row = free < 0 ? ends.length : free;
    ends[row] = title.at + title.frames;
    rows.set(title.id, row);
  }
  return rows;
}

function Playhead({ wide }: { wide: number }) {
  const { clock, length } = useFilm();
  const frame = useFrame(clock);
  return <i className="playhead" style={{ transform: `translateX(${(frame / Math.max(1, length)) * wide}px)` }} />;
}

/** Where on the timeline something from the library lies when it is let go,
 * in frames; null when the clips themselves show it. */
function lineOf(film: Film, length: number, { thing, landing }: Drop): number | null {
  switch (thing.lands) {
    case 'time':
      return landing.frame;
    case 'cut':
      return placed(film).find((p) => p.clip.id === landing.cut)?.at ?? null;
    case 'start':
      return 0;
    case 'end':
      return length;
    default:
      return null;
  }
}

/** Pictures of a clip, repeated so that they never stretch. */
function Thumbs({ clip, wide, high }: { clip: Clip; wide: number; high: number }) {
  const { shot, shots, video, ready } = useFilm();
  const own = shot(clip.shot) ?? shots.find((s) => s.video === clip.video);
  const pictures = own?.pictures ?? readyPictures(video(clip.video), ready);
  const count = Math.max(1, Math.ceil(wide / Math.max(104, high * 1.4)));
  if (pictures.length === 0) return null;
  return (
    <span className="thumbs">
      {Array.from({ length: count }, (_, i) => (
        <img
          key={i}
          src={pictures[Math.min(pictures.length - 1, Math.floor((i / count) * pictures.length))]}
          alt=""
          draggable={false}
        />
      ))}
    </span>
  );
}

/** The transition into a clip as a slope over its beginning. Its end can be
 * dragged; `frames` is its length meanwhile. */
function Blending({ clip, frames, scale, onPress }: { clip: Clip; frames: number | null; scale: number; onPress: (e: Press) => void }) {
  const { film, video } = useFilm();
  const long = frames ?? clip.transitionFrames;
  const text = `Prechod: ${transitions[clip.transition]}, ${secondsText(long, film.rate)}`;
  const free = joinRange(film, clip.id, video) !== null;
  return (
    <>
      <span className="blend" style={{ width: long * scale }} title={text} />
      {free && (
        <i className={`blend-end ${frames === null ? '' : 'held'}`} style={{ left: long * scale }} title={`${text}. ${t.drag}.`} onPointerDown={onPress}>
          {frames !== null && <output>{secondsText(frames, film.rate)}</output>}
        </i>
      )}
    </>
  );
}

/** The name of a lane and the way to put something into it. */
function LaneHead({ help, icon, name, add, onAdd }: { help: string; icon: ReactNode; name: string; add: string; onAdd: () => void }) {
  return (
    <span data-help={help} title={placeOf(help)?.what}>
      {icon}
      <b>{name}</b>
      <IconButton name={add} onClick={onAdd}>
        <Plus />
      </IconButton>
    </span>
  );
}

function EmptyLane({ name, onAdd, children }: { name: string; onAdd: () => void; children: ReactNode }) {
  return (
    <div className={`lane empty-lane ${name}`}>
      <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={onAdd}>
        <Plus />
        {children}
      </button>
    </div>
  );
}

export function Timeline() {
  const {
    film, clock, length, shot, video, tracks, ready, marked, select, apply, touchedByAi, copy, pasteCopied, canPaste, cut, openPart, openLibrary, say,
  } = useFilm();
  const [snap, setSnap] = useState(true);
  const { section, scroller, setRoom, zoom, most, wide, scale, zoomTo, press } = useView(length, seconds(length, film.rate));
  /** Height of the lane with the pictures. */
  const [laneHigh, setLaneHigh] = useState(74);
  const [drag, setDrag] = useState<Drag | null>(null);
  const track = tracks.find((m) => m.file === film.music?.file);
  const clips = placed(film);
  const rows = useMemo(() => rowsOf(film.titles), [film.titles]);

  useEffect(() => {
    if (!scroller.current) return;
    const lane = scroller.current.querySelector('.video-lane');
    const watch = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        if (target === lane) setLaneHigh(Math.round(contentRect.height));
        else setRoom(contentRect.width - 2 * MARGIN);
      }
    });
    watch.observe(scroller.current);
    if (lane) watch.observe(lane);
    return () => watch.disconnect();
  }, [scroller, setRoom]);

  const { from: musicFrom, to: musicTo } = musicSpan(film, video);
  const beats = useMemo(
    () => beatFrames(film, tracks, { from: musicFrom, to: musicTo }),
    [film, tracks, musicFrom, musicTo],
  );
  const heardRows = useMemo(() => soundRows(film, video), [film, video]);
  const drawnRows = useMemo(() => graphicRows(film, video), [film, video]);

  const frameAt = (x: number) => {
    const box = scroller.current;
    if (!box) return 0;
    return (x - box.getBoundingClientRect().left + box.scrollLeft - MARGIN) / scale;
  };
  /** The nearest beat, when it is near enough to pull. */
  const pulled = (frame: number) => {
    if (!snap) return Math.round(frame);
    const near = beats.reduce((a, b) => (Math.abs(b - frame) < Math.abs(a - frame) ? b : a), Infinity);
    return Math.abs(near - frame) * scale < PULL ? near : Math.round(frame);
  };

  /** Before which clip something dropped at `x` lands. */
  const gapAt = (x: number) => {
    const frame = frameAt(x);
    return clips.filter((p) => p.at + p.clip.frames / 2 < frame).length;
  };
  const [drop, setDrop] = useState<Drop | null>(null);
  /** Moments like to fall on a beat. */
  const landing = (x: number, { lands }: Thing) => {
    const frame = frameAt(x);
    return landingAt(film, video, lands === 'time' ? pulled(frame) : frame);
  };
  useDropZone(scroller, {
    over: (x, thing) => {
      const here = landing(x, thing);
      setDrop(canLand(film, thing, here) ? { thing, landing: here } : null);
    },
    leave: () => setDrop(null),
    drop: (x, thing) => {
      const here = landing(x, thing);
      if (canLand(film, thing, here)) thing.put(here);
      else say({ text: film.clips.length === 0 ? 'Najprv daj do filmu nejaké zábery.' : 'Sem sa to dať nedá.', tone: 'warn' });
    },
  });
  const line = drop && lineOf(film, length, drop);
  const changed = new Set(drop?.thing.lands === 'clip' ? drop.thing.onto?.(drop.landing) : []);
  /** Before this clip a new or moved one lies. */
  const gap = drag?.kind === 'move' ? drag.gap : drop?.thing.lands === 'gap' ? drop.landing.gap : null;

  const scrub = (e: Press) => {
    if (e.button !== 0) return;
    // Beside every clip: nothing is marked any more.
    if (!(e.target as HTMLElement).closest('.ruler')) select(null);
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
        setDrag({ kind: 'trim', id: clip.id, edge, from, done, now });
        clock.seek(edge === 'end' ? at + now.frames - 1 : at);
      },
      () => {
        setDrag(null);
        if (done !== 0) apply('Skrátiť záber', (f) => trim(f, clip.id, edge, wanted, source));
      },
    );
  };

  const pressJoin = (e: Press, clip: Clip, at: number) => {
    e.stopPropagation();
    const range = joinRange(film, clip.id, video);
    if (e.button !== 0 || !range) return;
    select(clip.id);
    clock.pause();
    const from = e.clientX;
    let frames = clip.transitionFrames;
    // Its middle shows the most of it.
    const show = () => {
      setDrag({ kind: 'join', id: clip.id, frames });
      clock.seek(at + Math.floor(frames / 2));
    };
    show();
    follow(
      (m) => {
        const wanted = pulled(at + clip.transitionFrames + (m.clientX - from) / scale) - at;
        frames = Math.min(range.max, Math.max(range.min, wanted));
        show();
      },
      () => {
        setDrag(null);
        if (frames !== clip.transitionFrames) apply('Dĺžka prechodu', (f) => change(f, clip.id, { transitionFrames: frames }));
      },
    );
  };

  const pressClip = (e: Press, clip: Clip) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const choose = how(e);
    // A marked clip takes the other marked ones along.
    const ids = marked.includes(clip.id) && choose === 'only' ? marked : [clip.id];
    if (ids.length === 1 || choose !== 'only') select(clip.id, choose);
    const x = e.clientX;
    let gap = 0;
    let moved = false;
    follow(
      (m) => {
        moved ||= Math.abs(m.clientX - x) > 5;
        if (!moved) return;
        gap = gapAt(m.clientX);
        setDrag({ kind: 'move', ids, by: m.clientX - x, gap });
      },
      (m) => {
        setDrag(null);
        if (moved) {
          apply('Presunúť záber', (f) => move(f, ids, gap));
          return;
        }
        if (choose !== 'only') return;
        select(clip.id);
        clock.pause();
        clock.seek(frameAt(m.clientX));
      },
    );
  };

  const pressTitle = (e: Press, id: string, part: 'all' | 'start' | 'end') => {
    e.stopPropagation();
    const title = film.titles.find((x) => x.id === id);
    if (e.button !== 0 || !title) return;
    select(id, how(e));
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
          apply('Posunúť nápis', (f) => changeTitle(f, id, next));
        }
        // Show the title being worked on.
        if (clock.frame < next.at || clock.frame >= next.at + next.frames) {
          clock.pause();
          clock.seek(next.at + next.frames / 2);
        }
      },
    );
  };

  const withEffects = film.clips.some((c) => hasPart(c.effect));
  const high = (inRows: { row: number }[], each: number) => `${Math.max(1, ...inRows.map((h) => h.row + 1)) * each + 3}px`;
  const lanes = {
    '--title-rows': Math.max(1, ...[...rows.values()].map((r) => r + 1)),
    '--extra': high(heardRows, 25),
    ...(drawnRows.length > 0 ? { '--graphics': high(drawnRows, 25) } : {}),
    ...(withEffects ? { '--effects': '28px' } : {}),
  } as CSSProperties;
  /** Sounds over each other need more room than the usual timeline has. */
  const tall = Math.max(0, ...heardRows.map((h) => h.row));
  const ruler = { scale, pulled, frameAt };
  const stepSeconds = [1, 2, 5, 10, 30, 60].find((s) => toFrames(s, film.rate) * scale > 64) ?? 120;
  const ticks = Array.from(
    { length: Math.floor(length / toFrames(stepSeconds, film.rate)) + 1 },
    (_, i) => i * toFrames(stepSeconds, film.rate),
  );
  const shown = (clip: Clip) =>
    drag?.kind === 'trim' && drag.id === clip.id ? clip.frames + drag.done : clip.frames;

  const placedNow: { clip: Clip; at: number }[] = [];
  clips.reduce((start, { clip }) => {
    const now = drag?.kind === 'trim' && drag.id === clip.id ? drag.now : clip;
    placedNow.push({ clip: now, at: start });
    return start + now.frames;
  }, 0);

  let x = 0;
  return (
    <section
      className={`timeline ${tall > 0 ? 'with-more' : ''} ${tall > 1 ? 'with-most' : ''} ${drawnRows.length > 0 ? 'with-graphics' : ''} ${withEffects ? 'with-effects' : ''} ${drop?.thing.lands === 'music' ? 'drop-music' : ''}`}
      aria-label="Časová os"
      ref={section}
      style={lanes}
    >
      <div className="timeline-tools" data-help="tools">
        <IconButton name="Rozdeliť tu (S)" onClick={cut}>
          <Scissors />
        </IconButton>
        <IconButton name="Kopírovať (Ctrl+C)" onClick={copy} disabled={marked.length === 0}>
          <Copy />
        </IconButton>
        <IconButton name="Vložiť na miesto prehrávača (Ctrl+V)" onClick={pasteCopied} disabled={!canPaste}>
          <ClipboardPaste />
        </IconButton>
        <IconButton
          name="Odstrániť (Delete)"
          onClick={() => apply('Odstrániť', (f) => remove(f, marked))}
          disabled={marked.length === 0}
        >
          <Trash2 />
        </IconButton>
        <IconButton name="Prichytávať na rytmus" active={snap} aria-pressed={snap} onClick={() => setSnap(!snap)}>
          <Magnet />
        </IconButton>
        <span className="timeline-info">
          {shotsText(film.clips.length)}
          {marked.length > 1 && `, označené ${marked.length}`}, {clockText(length, film.rate)}
          {track && `, ${Math.round(track.bpm)} úderov za minútu`}
        </span>
        <div className="timeline-zoom" data-help="zoom">
          <IconButton name="Ukázať celý film (Shift+Z)" disabled={zoom === 1} onClick={() => zoomTo(() => 1)}>
            <Shrink />
          </IconButton>
          <IconButton name="Oddialiť (−, alebo Alt a koliesko)" onClick={() => zoomTo((z) => z / 1.5)}>
            <ZoomOut />
          </IconButton>
          {/* Every step of it feels the same. */}
          <input
            type="range"
            min={0}
            max={Math.log2(most)}
            step={0.01}
            value={Math.log2(zoom)}
            aria-label="Priblíženie osi"
            title="Alt a koliesko myši približuje pri kurzore, samotné koliesko posúva"
            onChange={(e) => zoomTo(() => 2 ** Number(e.target.value))}
          />
          <IconButton name="Priblížiť (+, alebo Alt a koliesko)" onClick={() => zoomTo((z) => z * 1.5)}>
            <ZoomIn />
          </IconButton>
        </div>
      </div>
      <div className="timeline-heads">
        <span />
        <LaneHead help="row-titles" icon={<Type />} name={t.titles} add="Pridať nápis" onAdd={() => openLibrary('titles')} />
        {drawnRows.length > 0 && <LaneHead help="row-graphics" icon={<MapPin />} name="Grafika" add="Pridať grafiku" onAdd={() => openLibrary('graphics')} />}
        {withEffects && <LaneHead help="row-effects" icon={<Sparkles />} name="Efekty" add="Pridať efekt" onAdd={() => openLibrary('effects')} />}
        <LaneHead help="row-video" icon={<FilmIcon />} name={t.video} add="Pridať záber" onAdd={() => openLibrary('shots')} />
        <LaneHead help="row-music" icon={<Music />} name={t.music} add="Pridať hudbu" onAdd={() => openLibrary('music')} />
        <LaneHead help="row-sounds" icon={<AudioLines />} name={t.sounds} add="Pridať zvuk" onAdd={() => openLibrary('sounds')} />
      </div>
      <div
        className="timeline-scroll"
        ref={scroller}
        onPointerDownCapture={press}
        // No scrolling of its own with the middle button.
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      >
        <div
          className="timeline-body"
          style={{ width: wide }}
          onPointerDown={scrub}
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
                  className={`title-block ${marked.includes(title.id) ? 'chosen' : ''} ${touchedByAi.has(title.id) ? 'by-ai' : ''}`}
                  style={{ left: now.at * scale, width: now.frames * scale, '--row': rows.get(title.id) ?? 0 } as CSSProperties}
                  onPointerDown={(e) => pressTitle(e, title.id, 'all')}
                  onKeyDown={(e) => e.key === 'Enter' && select(title.id)}
                >
                  <i className="edge start" onPointerDown={(e) => pressTitle(e, title.id, 'start')} />
                  {title.text}
                  {title.animation !== 'own' && <small>{titleAnimations[title.animation]}</small>}
                  <i className="edge end" onPointerDown={(e) => pressTitle(e, title.id, 'end')} />
                </div>
              );
            })}
          </div>
          {drawnRows.length > 0 && <GraphicsLane ruler={ruler} rows={drawnRows} how={how} />}
          {withEffects && <EffectsLane ruler={ruler} clips={placedNow} />}
          <div className="lane video-lane">
            {clips.map(({ clip, at, index }) => {
              const frames = shown(clip);
              const left = x;
              x += frames * scale;
              const own = shot(clip.shot);
              const name = own?.subject || clip.shot || ready.find((r) => r.id === video(clip.video)?.name)?.name || '';
              const lifted = drag?.kind === 'move' && drag.ids.includes(clip.id);
              const beside = gap === index ? 'drop-before' : gap === clips.length && index === clips.length - 1 ? 'drop-after' : '';
              return (
                <div
                  key={clip.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Záber ${index + 1}: ${name}${marksText(clip)}`}
                  className={`clip ${marked.includes(clip.id) ? 'chosen' : ''} ${touchedByAi.has(clip.id) ? 'by-ai' : ''} ${lifted ? 'lifted' : ''} ${beside} ${changed.has(clip.id) ? 'drop-on' : ''}`}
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
                  <Thumbs clip={clip} wide={frames * scale} high={laneHigh} />
                  <SpeedCurve clip={clip} />
                  {clip.transitionFrames > 0 && (
                    <Blending clip={clip} frames={drag?.kind === 'join' && drag.id === clip.id ? drag.frames : null} scale={scale} onPress={(e) => pressJoin(e, clip, at)} />
                  )}
                  <span className="clip-name">
                    {clip.protected && <Lock />}
                    {name}
                  </span>
                  <ClipMarks clip={clip} frames={frames} wide={frames * scale} rate={film.rate} onOpen={openPart} />
                  <i className="edge start" onPointerDown={(e) => pressEdge(e, clip, at, 'start')} />
                  <i className="edge end" onPointerDown={(e) => pressEdge(e, clip, at, 'end')} />
                </div>
              );
            })}
            {clips.length === 0 && <p className={`lane-hint ${gap === null ? '' : 'over'}`}>Sem potiahni zábery z knižnice vľavo.</p>}
            {drag === null && <Joins wide={(frames) => frames * scale} left={(frame) => frame * scale - 1} />}
          </div>
          {film.music ? <MusicLane ruler={ruler} /> : <EmptyLane name="music-lane" onAdd={() => openLibrary('music')}>Pridať hudbu</EmptyLane>}
          {heardRows.length > 0 ? (
            <SoundsLane ruler={ruler} rows={heardRows} />
          ) : (
            <div className="lane empty-lane">
              <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => openLibrary('sounds')}>
                <Plus />
                Pridať zvuky k videu: auto, vtáky, voda
              </button>
              <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => openLibrary('accents')}>
                <Plus />
                Zvuky na strihoch: švihy, údery
              </button>
            </div>
          )}
          {line !== null && <i className="drop-line" style={{ transform: `translateX(${line * scale}px)` }} />}
          <Playhead wide={wide} />
        </div>
      </div>
    </section>
  );
}
