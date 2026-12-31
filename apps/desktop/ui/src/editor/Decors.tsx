// Titles with decorations to choose from. Each plays under the pointer.

import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import type { TitleDecor } from '../film/model.ts';
import { DECORS, fontsOf, rgbOf } from '../film/titles.ts';
import type { Thing } from '../film/trial.ts';
import { useThing } from '../ui/drag.tsx';
import type { Decor } from '../film/titles.ts';
import { drawCard } from '../player/cards.ts';
import { faceOf, isWords } from '../player/draw.ts';
import { CANVAS } from '../player/graphics.ts';
import { paint } from '../player/paint.ts';
import { useLetters } from '../player/Painted.tsx';

const WIDTH = 176;
const HEIGHT = 99;
const ROUND = 4.4;
/** The moment that stands still on a button. */
const WHOLE = 3.2;

/** What stands on the buttons: texts as people write them. */
const SAMPLES: Record<Decor['id'], { text: string; subtitle?: string; note?: string; size: number; spot?: [number, number] }> = {
  lines: { text: 'Leto', note: '5. júna 2026', size: 1.75 },
  frame: { text: 'Tatry', subtitle: 'Slovensko', note: 'jún 2026', size: 1.9 },
  ridge: { text: 'V horách', size: 1.8, spot: [960, 690] },
  stamp: { text: 'Leto pri vode', note: 'jún 2026', size: 1.42 },
  calendar: { text: 'Výlet', note: '5. júna', size: 2, spot: [330, 800] },
  diary: { text: 'U nás doma', size: 1.7 },
  tag: { text: 'Naša chata', subtitle: 'pri lese', size: 2.2, spot: [350, 760] },
  credits: { text: 'Ďakujem', size: 1.75 },
};
const ROWS = [
  { name: 'Dron', value: 'Mini 3' },
  { name: 'Hudba', value: 'Večer' },
];

function Sample({ decor, moving }: { decor: Decor; moving: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const letters = useLetters(fontsOf({ decor: decor.id, face: faceOf(decor.style, decor.font) }));
  useEffect(() => {
    const pen = canvas.current?.getContext('2d');
    if (!pen) return;
    const { text, subtitle = '', note = '', size, spot = [960, 540] } = SAMPLES[decor.id];
    const face = faceOf(decor.style, decor.font);
    const show = (at: number) => {
      pen.clearRect(0, 0, WIDTH * 2, HEIGHT * 2);
      const marks = drawCard({
        decor: decor.id,
        text,
        subtitle,
        note,
        rows: ROWS,
        face,
        size,
        color: rgbOf(decor.color),
        spot,
        canvas: CANVAS,
        bar: 0,
        at,
        length: ROUND,
      });
      // The picture behind is dark already.
      paint(pen, marks.map((m) => (isWords(m) ? { ...m, glow: 0 } : m)), (WIDTH * 2) / CANVAS[0]);
    };
    if (!moving) {
      show(WHOLE);
      return;
    }
    let next = 0;
    const started = performance.now();
    const step = (time: number) => {
      show((Math.max(0, time - started) / 1000) % ROUND);
      next = requestAnimationFrame(step);
    };
    next = requestAnimationFrame(step);
    return () => cancelAnimationFrame(next);
  }, [decor, moving, letters]);
  return <canvas ref={canvas} width={WIDTH * 2} height={HEIGHT * 2} aria-hidden="true" />;
}

function Tile({ decor, picture, disabled, chosen, use }: { decor: Decor; picture: string | undefined; disabled: boolean; chosen: boolean | undefined; use: ButtonHTMLAttributes<HTMLButtonElement> }) {
  const [moving, setMoving] = useState(false);
  return (
    <button
      type="button"
      className="effect graphic"
      disabled={disabled}
      aria-pressed={chosen}
      title={decor.about}
      {...use}
      onPointerEnter={() => setMoving(true)}
      onPointerLeave={() => setMoving(false)}
      onFocus={() => setMoving(true)}
      onBlur={() => setMoving(false)}
    >
      <span className="effect-picture">
        {picture && <img src={picture} alt="" />}
        <Sample decor={decor} moving={moving} />
      </span>
      <span>{decor.name}</span>
    </button>
  );
}

export function Decors({
  value = 'none',
  picture,
  disabled = false,
  onChoose,
  thing,
}: {
  value?: TitleDecor;
  picture: string | undefined;
  disabled?: boolean;
  /** For a title that is there already. */
  onChoose?: (decor: Decor) => void;
  /** In the library: a new title with it. */
  thing?: (decor: Decor) => Thing;
}) {
  const handle = useThing();
  return (
    <div className="effect-group" role="group" aria-label="Titulky s ozdobami">
      {DECORS.map((decor) => (
        <Tile
          key={decor.id}
          decor={decor}
          picture={picture}
          disabled={disabled}
          chosen={thing ? undefined : decor.id === value}
          use={thing ? handle(thing(decor)) : { onClick: () => onChoose?.(decor) }}
        />
      ))}
    </div>
  );
}
