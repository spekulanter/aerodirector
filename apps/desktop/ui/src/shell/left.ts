// Where the person left off in each film, so that opening it again is going on.
// The film itself is saved by the app; this is only the desk around it.

import type { Wish } from '../quick/wish.ts';
import type { Mode } from './TopBar.tsx';

export interface Left {
  mode: Mode;
  /** Frame the player stands at. */
  at: number;
  wish: Wish;
}

const KEY = 'aerodirector.left';
const MOST = 40;

/** The film left last is the last one. */
function all(): [string, Left][] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? (kept as [string, Left][]).filter((entry) => Array.isArray(entry) && entry[1]?.wish) : [];
  } catch {
    return [];
  }
}

export const leftAt = (film: string): Left | undefined => all().find(([id]) => id === film)?.[1];

export function keepLeft(film: string, left: Left) {
  const others = all().filter(([id]) => id !== film);
  try {
    localStorage.setItem(KEY, JSON.stringify([...others, [film, left]].slice(-MOST)));
  } catch {
    // Not kept, nothing lost.
  }
}
