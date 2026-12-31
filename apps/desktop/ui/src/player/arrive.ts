// How the letters of a title arrive, counted like the export does it
// (`crates/aero-render/src/titles.rs`). Times are milliseconds.

import type { TitleAnimation } from '../film/model.ts';

/** [between two parts, for one part] at most. */
const PACE: Record<TitleAnimation, [number, number]> = {
  own: [0, 800],
  typing: [75, 1],
  letters: [45, 400],
  words: [260, 450],
  rise: [0, 800],
  focus: [0, 900],
  slam: [0, 600],
  wipe: [0, 900],
};

/** How much sooner than its turn a key goes down, in percent of a turn: nobody
 * types like a machine. */
const HASTE = [0, 18, 5, 30, 10, 24, 0, 35, 12, 28, 6, 20, 32];
/** How long the cursor behind the last letter is seen, and then not. */
const BLINK = 530;

const STAGED: TitleAnimation[] = ['typing', 'letters', 'words'];

/** Characters with the marks that belong to them, or words with the space
 * after them. */
export function partsOf(text: string, animation: TitleAnimation): string[] {
  if (!STAGED.includes(animation)) return [text];
  if (animation === 'words') return text.match(/\s*\S+\s*/gu) ?? [text];
  return text.match(/.[\u0300-\u036f\u200d\ufe0f]*/gsu) ?? [text];
}

export interface Arrival {
  /** When all of it is there. */
  ready: number;
  /** 0 to 1 for each part. */
  parts: number[];
  /** 0 to 1 for the soft halo, which comes last. */
  halo: number;
  /** The part behind which the cursor of a typed title stands, when it is seen. */
  cursor: number | null;
}

const part = (value: number) => Math.min(1, Math.max(0, value));

export function arrivalAt(animation: TitleAnimation, count: number, at: number, length: number): Arrival {
  // The title has to be read as well.
  const most = (length * 2) / 5;
  const [between, one] = PACE[animation];
  const grow = Math.max(1, Math.min(most, one));
  const step = Math.min(between, Math.max(0, (most - grow) / Math.max(1, count - 1)));
  const ready = step * (count - 1) + grow;
  const late = STAGED.includes(animation) || animation === 'wipe' ? 0.75 : 0.4;
  const typed = animation === 'typing';
  const from = Array.from({ length: count }, (_, i) => step * (typed ? i - HASTE[i % HASTE.length]! / 100 : i));
  const last = Math.max(0, from.findLastIndex((ms) => ms <= at));
  const seen = last < count - 1 || Math.floor((at - from[last]!) / BLINK) % 2 === 0;
  return {
    ready,
    parts: from.map((ms) => part((at - ms) / grow)),
    halo: part((at - ready * late) / (ready / 2)),
    cursor: typed && seen ? last : null,
  };
}
