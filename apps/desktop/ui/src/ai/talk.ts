// The conversation with the director, as it is drawn. Pure, so that it can be
// tested without a screen.

import type { Who, Word } from '../bindings.ts';
import { follow } from './activity.ts';
import type { Activity, Entry } from './activity.ts';

export interface Talk {
  id: number;
  /** Null when nobody wrote anything: advice, or an AI from outside. */
  request: string | null;
  log: Entry[];
  reply: string | null;
  who: Who | null;
  /** Which panel asked for ideas. */
  about: 'sounds' | 'music' | null;
  /** A review of the film, not work on it. */
  advice: boolean;
  /** Undo steps the answer made. */
  steps: number;
  /** The film as the answer left it: only then all of it can go back. */
  after: string | null;
  /** Why there is no proper answer. */
  trouble: string | null;
  running: boolean;
}

const blank = (id: number): Talk => ({
  id,
  request: null,
  log: [],
  reply: null,
  who: null,
  advice: false,
  about: null,
  steps: 0,
  after: null,
  trouble: null,
  running: false,
});

const nextId = (talks: Talk[]) => (talks.at(-1)?.id ?? 0) + 1;

/** What was said earlier, kept with the film. */
export function fromWords(words: Word[]): Talk[] {
  const talks: Talk[] = [];
  for (const word of words) {
    const last = talks.at(-1);
    if (word.who === null) talks.push({ ...blank(nextId(talks)), request: word.text });
    else if (last && last.reply === null && !word.advice) {
      talks[talks.length - 1] = { ...last, reply: word.text, who: word.who, steps: word.steps ?? 0 };
    } else talks.push({ ...blank(nextId(talks)), reply: word.text, who: word.who, advice: word.advice ?? false });
  }
  return talks;
}

export const begin = (talks: Talk[], request: string | null, advice = false, about: Talk['about'] = null): Talk[] => [
  ...talks,
  { ...blank(nextId(talks)), request, advice, about, running: true },
];

export function changeLast(talks: Talk[], change: (talk: Talk) => Talk): Talk[] {
  const last = talks.at(-1);
  return last ? [...talks.slice(0, -1), change(last)] : talks;
}

/** An AI did something. Without a request from here it came from outside. */
export function noted(talks: Talk[], activity: Activity): Talk[] {
  const last = talks.at(-1);
  const open = last && (last.running || (last.request === null && last.reply === null));
  return changeLast(open ? talks : [...talks, blank(nextId(talks))], (talk) => ({
    ...talk,
    log: follow(talk.log, activity),
  }));
}

export const soundIn = (talks: Talk[]): boolean => talks.some((talk) => talk.log.some((e) => e.tool === 'listen_to_film'));

export const picturesIn = (talks: Talk[]): number =>
  talks.reduce((sum, talk) => sum + talk.log.reduce((n, e) => n + (e.done ? e.pictures : 0), 0), 0);
