// The moving graphics to choose from. Each plays under the pointer; a click
// puts it into the film where the player stands.

import { useEffect, useRef, useState } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { FIRST_LOOK, marksPlace, newGraphic, shownFrame } from '../film/graphics.ts';
import { clipAt, GRAPHICS } from '../film/model.ts';
import type { GraphicKind } from '../film/model.ts';
import { graphicNames } from '../i18n/sk.ts';
import { draw, faceOf, isWords } from '../player/draw.ts';
import type { Point } from '../player/draw.ts';
import { spansOf } from '../player/graphics.ts';
import { rgbOf } from '../player/GraphicLayer.tsx';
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
      paint(pen, marks.map((m) => (isWords(m) ? { ...m, glow: false } : m)), (WIDTH * 2) / 1920);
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

function Tile({ kind, picture, disabled, onUse }: { kind: GraphicKind; picture: string | undefined; disabled: boolean; onUse: () => void }) {
  const [moving, setMoving] = useState(false);
  const { name, about } = graphicNames[kind];
  return (
    <button
      type="button"
      className="effect graphic"
      disabled={disabled}
      title={about}
      onClick={onUse}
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
  const use = (kind: GraphicKind) => {
    const made = newGraphic(film, video, kind, clock.frame);
    if (!made) return;
    clock.pause();
    void keepGraphic('Pridať grafiku', made);
    const span = spansOf({ ...film, graphics: [made] }, video)[0];
    if (span && clock.frame < shownFrame(film, span)) clock.seek(shownFrame(film, span));
    select(made.id);
    if (marksPlace(kind)) setAim(made.id);
  };
  const tiles = (marks: boolean) => (
    <div className="effect-group">
      {GRAPHICS.filter((kind) => marksPlace(kind) === marks).map((kind) => (
        <Tile key={kind} kind={kind} picture={picture} disabled={none} onUse={() => use(kind)} />
      ))}
    </div>
  );
  return (
    <div className="library-body">
      <p className="hint">Vyber značku a klikni v obraze na miesto. Appka ho bude v zábere sledovať, aj keď sa dron hýbe.</p>
      <h3>Na mieste v obraze</h3>
      {tiles(true)}
      <h3>Cez celý obraz</h3>
      {tiles(false)}
    </div>
  );
}
