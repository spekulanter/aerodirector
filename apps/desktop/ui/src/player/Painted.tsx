// A canvas over the picture that shows what `draw` and `drawCard` make.

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Mark } from './draw.ts';
import { CANVAS } from './graphics.ts';
import { paint } from './paint.ts';

/** Changes when the fonts are there: letters are painted once more then. */
export function useLetters(names: string[]): number {
  const [ready, setReady] = useState(0);
  const fonts = [...new Set(names)].sort().join('|');
  useEffect(() => {
    if (!fonts || !document.fonts?.load) return;
    let gone = false;
    const wanted = ['500 20px Barlow', ...fonts.split('|').filter((f) => f !== 'Barlow Medium').map((f) => `20px "${f}"`)];
    void Promise.allSettled(wanted.map((f) => document.fonts.load(f, 'Ahoj 123 čšž'))).then(() => {
      if (!gone) setReady((n) => n + 1);
    });
    return () => {
      gone = true;
    };
  }, [fonts]);
  return ready;
}

/** `marks` are painted again whenever they are another list. */
export function Painted({ marks, fonts, style }: { marks: Mark[]; fonts: string[]; style?: CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [wide, setWide] = useState(0);
  const letters = useLetters(fonts);
  const drawn = useRef(false);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const watch = new ResizeObserver(([entry]) => entry && setWide(Math.min(1920, Math.round(entry.contentRect.width * window.devicePixelRatio))));
    watch.observe(surface);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const surface = canvas.current;
    const pen = surface?.getContext('2d');
    if (!surface || !pen || wide === 0) return;
    const high = Math.round((wide * 9) / 16);
    if (surface.width !== wide || surface.height !== high) {
      surface.width = wide;
      surface.height = high;
    } else if (drawn.current) pen.clearRect(0, 0, wide, high);
    drawn.current = marks.length > 0;
    if (marks.length > 0) paint(pen, marks, wide / CANVAS[0]);
  }, [marks, wide, letters]);

  return <canvas className="graphics" ref={canvas} style={style} aria-hidden="true" />;
}
