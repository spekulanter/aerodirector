// What the helper knows: the parts of both screens, the first walk through
// them, and how things are done. The same file is the guide `app` of the AI.

import type { ClipPart, LibraryPart } from '../film/model.ts';
import type { Section } from '../settings/SettingsWindow.tsx';
import type { Mode } from '../shell/TopBar.tsx';
import content from './help.json' with { type: 'json' };

/** A part of the screen, marked there with `data-help`. */
export interface Place {
  id: string;
  name: string;
  what: string;
  in: Mode[];
  /** Goes on over the whole timeline. */
  row?: boolean;
  /** Not drawn when the whole screen is explained, it lies inside another. */
  map?: boolean;
}

/** What has to be open before a place can be shown. */
export interface Opening {
  library?: LibraryPart;
  side?: 'properties' | 'director';
  part?: ClipPart;
  /** A clip is chosen, or nothing is. */
  clip?: boolean;
}

export interface Step {
  place: string;
  do: string;
  open?: Opening;
}

export interface Task {
  id: string;
  /** Index into `groups`. */
  group: number;
  ask: string;
  /** Other words people look for. */
  words: string;
  /** It is done in the settings. */
  settings?: Section;
  steps: Step[];
}

interface Help {
  places: Place[];
  tours: Record<Mode, string[]>;
  groups: string[];
  tasks: Task[];
  keys: [string, string][];
}

export const HELP = content as unknown as Help;

export const placeOf = (id: string) => HELP.places.find((p) => p.id === id);

/** The first walk through a screen says what each part is for. */
export const tourOf = (mode: Mode): Step[] => HELP.tours[mode].map((place) => ({ place, do: placeOf(place)!.what }));

/** Words without marks and capitals, so that „Zvuk auta“ is found as „zvuky“. */
const wordsIn = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);

/** Slovak words change at the end, so their beginnings are compared. */
const near = (typed: string, word: string) => {
  if (word.startsWith(typed)) return true;
  const least = Math.max(4, Math.min(typed.length, word.length) - 2);
  return typed.length >= 4 && word.length >= 4 && typed.slice(0, least) === word.slice(0, least);
};

/** Tasks for what somebody typed, the best ones first. */
export function findTasks(text: string): Task[] {
  const typed = wordsIn(text);
  if (typed.length === 0) return HELP.tasks;
  return HELP.tasks
    .map((task) => {
      const ask = wordsIn(task.ask);
      const more = wordsIn(task.words);
      const points = typed.reduce((sum, t) => sum + (ask.some((w) => near(t, w)) ? 3 : more.some((w) => near(t, w)) ? 2 : 0), 0);
      return { task, points };
    })
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points)
    .map(({ task }) => task);
}

const KEY = 'aerodirector.helped';

/** Whether the walk through this screen was offered already. */
export function helped(mode: Mode): boolean {
  try {
    return (localStorage.getItem(KEY) ?? '').split(' ').includes(mode);
  } catch {
    return true;
  }
}

export function keepHelped(mode: Mode) {
  try {
    if (!helped(mode)) localStorage.setItem(KEY, `${localStorage.getItem(KEY) ?? ''} ${mode}`.trim());
  } catch {
    // It is offered once more, nothing worse.
  }
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where a part of the screen is now, or null when it is not there. */
export function boxOf(place: Place): Box | null {
  const found = document.querySelector(`[data-help="${place.id}"]`);
  if (!found) return null;
  const { left, top, width, height } = found.getBoundingClientRect();
  if (!place.row) return { left, top, width, height };
  const whole = found.closest('.timeline')?.getBoundingClientRect();
  return { left, top, width: (whole?.right ?? left + width) - left, height };
}

const GAP = 14;
const EDGE = 10;

/** Where a card of this size does not cover what it speaks about. */
export function besideOf(box: Box | null, card: { width: number; height: number }, screen: { width: number; height: number }) {
  const within = (value: number, size: number, whole: number) => Math.max(EDGE, Math.min(value, whole - size - EDGE));
  const middle = { left: (screen.width - card.width) / 2, top: (screen.height - card.height) / 2 };
  if (!box) return middle;
  const across = within(box.left + box.width / 2 - card.width / 2, card.width, screen.width);
  const along = within(box.top + box.height / 2 - card.height / 2, card.height, screen.height);
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const above = { fits: box.top > card.height + GAP + EDGE, left: across, top: box.top - card.height - GAP };
  const below = { fits: screen.height - bottom > card.height + GAP + EDGE, left: across, top: bottom + GAP };
  const after = { fits: screen.width - right > card.width + GAP + EDGE, left: right + GAP, top: along };
  const before = { fits: box.left > card.width + GAP + EDGE, left: box.left - card.width - GAP, top: along };
  const order = box.height > box.width ? [after, before, below, above] : [above, below, after, before];
  const place = order.find((o) => o.fits);
  return place ? { left: place.left, top: place.top } : middle;
}
