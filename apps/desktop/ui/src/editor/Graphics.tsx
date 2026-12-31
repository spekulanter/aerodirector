// The moving graphics to choose from. Each plays under the pointer; a click
// shows it on the film in the big player, a drag puts it there.

import { useEffect, useRef, useState } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { FIRST_LOOK, marksPlace, newGraphic, putGraphic, shownFrame } from '../film/graphics.ts';
import { clipAt, GRAPHICS } from '../film/model.ts';
import type { GraphicKind } from '../film/model.ts';
import type { Thing } from '../film/trial.ts';
import { useThing } from '../ui/drag.tsx';
import { graphicNames } from '../i18n/sk.ts';
import { draw, faceOf, isWords } from '../player/draw.ts';
import type { Point } from '../player/draw.ts';
import { spansOf } from '../player/graphics.ts';
import { rgbOf } from '../film/titles.ts';
import { paint } from '../player/paint.ts';

const WIDTH = 176;
const HEIGHT = 99;
const ROUND = 3.4;
/** Letters on a button have to be bigger than in the film. */
const SIZE = 2.3;

/** Where the places are on a button. */
const PLACES: Partial<Record<GraphicKind, Point[]>> = {
  label: [[600, 760]],
  pin: [[960, 900]],
  beacon: [[960, 470]],
  bubble: [
    [700, 930],
    [960, 420],
  ],
  arrow: [
    [820, 900],
    [1240, 480],
  ],
  circle: [[960, 540]],
  target: [[960, 430]],
  box: [
    [520, 330],
    [1400, 860],
  ],
  spotlight: [[960, 540]],
  route: [
    [330, 860],
    [700, 560],
    [1050, 760],
    [1480, 520],
  ],
  area: [
    [520, 260],
    [1420, 200],
    [1580, 840],
    [380, 920],
  ],
  distance: [
    [380, 700],
    [1540, 700],
  ],
  height: [
    [640, 960],
    [640, 260],
  ],
};

function Sample({ kind, moving }: { kind: GraphicKind; moving: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const pen = canvas.current?.getContext('2d');
    if (!pen) return;
    const { text, subtitle = '', style = 'caption', color = 'white' } = FIRST_LOOK[kind];
    const show = (at: number) => {
      pen.clearRect(0, 0, WIDTH * 2, HEIGHT * 2);
      const marks = draw({
        kind,
        text: kind === 'counter' ? '1 250' : text,
        subtitle: kind === 'bar' ? '' : subtitle,
        face: faceOf(style, ''),
        size: kind === 'counter' || kind === 'confetti' ? 1.7 : SIZE,
        color: rgbOf(color),
        reach: 300,
        places: PLACES[kind] ?? [],
        canvas: [1920, 1080],
        at,
        length: ROUND,
      });
      // The picture behind is dark already.
      paint(pen, marks.map((m) => (isWords(m) ? { ...m, glow: 0 } : m)), (WIDTH * 2) / 1920);
    };
    if (!moving) {
      show(1.9);
      // Letters that come later are painted once more.
      let gone = false;
      void document.fonts?.ready.then(() => {
        if (!gone) show(1.9);
      });
      return () => {
        gone = true;
      };
    }
    let next = 0;
    const started = performance.now();
    const step = (time: number) => {
      show((Math.max(0, time - started) / 1000) % ROUND);
      next = requestAnimationFrame(step);
    };
    next = requestAnimationFrame(step);
    return () => cancelAnimationFrame(next);
  }, [kind, moving]);
  return <canvas ref={canvas} width={WIDTH * 2} height={HEIGHT * 2} aria-hidden="true" />;
}

function Tile({ kind, picture, disabled, thing }: { kind: GraphicKind; picture: string | undefined; disabled: boolean; thing: Thing }) {
  const [moving, setMoving] = useState(false);
  const handle = useThing();
  const { name, about } = graphicNames[kind];
  return (
    <button
      type="button"
      className="effect graphic"
      disabled={disabled}
      title={about}
      {...handle(thing)}
      onPointerEnter={() => setMoving(true)}
      onPointerLeave={() => setMoving(false)}
      onFocus={() => setMoving(true)}
      onBlur={() => setMoving(false)}
    >
      <span className="effect-picture">
        {picture && <img src={picture} alt="" />}
        <Sample kind={kind} moving={moving} />
      </span>
      <span>{name}</span>
    </button>
  );
}

export function GraphicsTab() {
  const { film, video, clock, shot, select, keepGraphic, setAim } = useFilm();
  const none = film.clips.length === 0;
  const picture = shot(clipAt(film, clock.frame)?.clip.shot ?? film.clips[0]?.shot ?? null)?.pictures[1];
  const make = (kind: GraphicKind, frame: number) => {
    const made = newGraphic(film, video, kind, frame);
    const [span] = made ? spansOf({ ...film, graphics: [made] }, video) : [];
    return made && span ? { made, span } : null;
  };
  const thingOf = (kind: GraphicKind): Thing => ({
    key: `graphic:${kind}`,
    name: graphicNames[kind].name,
    lands: 'time',
    look: () => {
      const one = make(kind, clock.frame);
      return one && { film: putGraphic(film, one.made), from: one.span.first, to: one.span.first + one.span.count };
    },
    put: ({ frame }) => {
      const one = make(kind, frame);
      if (!one) return;
      clock.pause();
      void keepGraphic('Pridať grafiku', one.made);
      clock.seek(Math.max(frame, shownFrame(film, one.span)));
      select(one.made.id);
      if (marksPlace(kind)) setAim(one.made.id);
    },
  });
  const tiles = (marks: boolean) => (
    <div className="effect-group">
      {GRAPHICS.filter((kind) => marksPlace(kind) === marks).map((kind) => (
        <Tile key={kind} kind={kind} picture={picture} disabled={none} thing={thingOf(kind)} />
      ))}
    </div>
  );
  return (
    <div className="library-body">
      <p className="hint">Klikni a uvidíš ju vo filme. Potiahni ju na časovú os a potom klikni v obraze na miesto, ktoré má označiť. Appka ho bude sledovať, aj keď sa dron hýbe.</p>
      <h3>Na mieste v obraze</h3>
      {tiles(true)}
      <h3>Cez celý obraz</h3>
      {tiles(false)}
    </div>
  );
}
