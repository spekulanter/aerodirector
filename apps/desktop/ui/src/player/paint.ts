// Paints the marks of moving graphics on a canvas, as the export does with a
// subtitle file.

import { GLOW, isWords, SHADOW, SHADOW_BLUR, tallOf } from './draw.ts';
import type { Mark, Point, Rgb, Shape, Words } from './draw.ts';

const css = ([r, g, b]: Rgb, opacity = 1) => `rgb(${r} ${g} ${b} / ${opacity})`;

/** Far enough that what casts a shadow is never seen itself. */
const AWAY = 10_000;

/** Paint only the shadow of something: that is a soft edge without a filter. */
function soft(pen: CanvasRenderingContext2D, scale: number, blur: number, color: string, paint: () => void) {
  pen.save();
  pen.shadowColor = color;
  // A shadow's blur is twice the spread of its edge, in pixels of the canvas.
  pen.shadowBlur = blur * 2 * scale;
  pen.shadowOffsetX = AWAY * scale;
  pen.translate(-AWAY, 0);
  paint();
  pen.restore();
}

function shape(pen: CanvasRenderingContext2D, { rings, color, opacity, blur, shadow }: Shape, scale: number) {
  const path = new Path2D();
  for (const ring of rings) {
    ring.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
    path.closePath();
  }
  const fill = () => {
    pen.fillStyle = '#000';
    pen.fill(path);
  };
  if (shadow) soft(pen, scale, SHADOW_BLUR, css([0, 0, 0], opacity * SHADOW), fill);
  if (blur > 0) {
    soft(pen, scale, blur, css(color, opacity), fill);
    return;
  }
  pen.fillStyle = css(color, opacity);
  pen.fill(path);
}

const drafts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

/** The browser makes light letters a quarter bolder than they are, black ones
 * not. So they are written in black beside the picture and coloured there. */
function letters(pen: CanvasRenderingContext2D, scale: number, color: string, opacity: number, text: string, at: Point) {
  const { canvas } = pen;
  const draft = drafts.get(canvas) ?? document.createElement('canvas').getContext('2d');
  if (!draft) return;
  drafts.set(canvas, draft);
  const { width, height } = canvas;
  // Setting the size clears it.
  draft.canvas.width = width;
  draft.canvas.height = height;
  draft.setTransform(scale, 0, 0, scale, 0, 0);
  draft.font = pen.font;
  draft.letterSpacing = pen.letterSpacing;
  draft.fontKerning = pen.fontKerning;
  draft.textAlign = pen.textAlign;
  draft.fillText(text, at[0], at[1]);
  draft.setTransform(1, 0, 0, 1, 0, 0);
  draft.globalCompositeOperation = 'source-in';
  draft.fillStyle = color;
  draft.fillRect(0, 0, width, height);
  pen.save();
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.globalAlpha = opacity;
  pen.drawImage(draft.canvas, 0, 0);
  pen.restore();
}

function words(pen: CanvasRenderingContext2D, mark: Words, scale: number) {
  const { text, font, size, spacing, at, align, color, opacity, glow, window, turn } = mark;
  pen.save();
  if (window) {
    const [left, top, right, bottom] = window;
    pen.beginPath();
    pen.rect(left, top, Math.max(0, right - left), bottom - top);
    pen.clip();
  }
  if (turn !== 0) {
    pen.translate(at[0], at[1]);
    pen.rotate((turn * Math.PI) / 180);
    pen.translate(-at[0], -at[1]);
  }
  // The app knows this one as a weight of its family.
  pen.font = font === 'Barlow Medium' ? `500 ${size}px Barlow` : `${size}px "${font}"`;
  pen.letterSpacing = `${spacing}px`;
  pen.fontKerning = 'none';
  pen.textBaseline = 'alphabetic';
  pen.textAlign = align === 'middle' ? 'center' : align;
  if (glow > 0.004) {
    const tall = tallOf(font, size);
    soft(pen, scale, 0.85 * Math.min(60, tall * 0.3), css([0, 0, 0], GLOW * glow), () => {
      pen.lineJoin = 'round';
      pen.lineWidth = tall * 0.6;
      // So wide that it covers the letters, too: a second shadow would double it.
      pen.strokeText(text, at[0], at[1]);
    });
  }
  if (opacity > 0.004) letters(pen, scale, css(color), opacity, text, at);
  pen.restore();
}

/** `scale` is how many pixels of the canvas one unit of the marks has. */
export function paint(pen: CanvasRenderingContext2D, marks: Mark[], scale: number) {
  pen.setTransform(scale, 0, 0, scale, 0, 0);
  for (const mark of marks) {
    if (isWords(mark)) words(pen, mark, scale);
    else shape(pen, mark, scale);
  }
  pen.setTransform(1, 0, 0, 1, 0, 0);
}
