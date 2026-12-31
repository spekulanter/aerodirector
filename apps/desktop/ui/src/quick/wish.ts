// What the one button makes a film from, and what the person wants for every
// new film.

import type { WishedAccents, WishedEffects, WishedPace } from '../bindings.ts';
import type { TitleDecor } from '../film/model.ts';
import { DECORS } from '../film/titles.ts';

export interface Wish {
  /** Null leaves everything to the director. */
  template: string | null;
  seconds: number;
  title: string;
  /** What is drawn around the name; null leaves it to the style. */
  decor: TitleDecor | null;
  /** The day of filming under the name, or alone in the corner. */
  date: boolean;
  /** A track of the library, `auto`, `compose`, `none`, or `genre:` and the
   * kind of a new track. */
  music: string;
  pace: WishedPace;
  effects: WishedEffects;
  /** Whooshes, risers and hits on the cuts. */
  accents: WishedAccents;
  /** A name over the last picture. */
  signOff: string;
  /** Null keeps what the film has. */
  intro: string | null;
  outro: string | null;
}

export const PACES: { value: WishedPace; text: string }[] = [
  { value: 'calm', text: 'Pokojné' },
  { value: 'style', text: 'Podľa štýlu' },
  { value: 'fast', text: 'Svižné' },
];
export const EFFECTS: { value: WishedEffects; text: string }[] = [
  { value: 'none', text: 'Žiadne' },
  { value: 'style', text: 'Podľa štýlu' },
  { value: 'many', text: 'Veľa' },
];
export const ACCENTS: { value: WishedAccents; text: string }[] = [
  { value: 'style', text: 'Podľa štýlu' },
  { value: 'full', text: 'Výrazné' },
  { value: 'none', text: 'Bez' },
];
/** Closing titles belong to the end, not to the name of the film. */
export const DECORATED: { value: TitleDecor; text: string }[] = [
  { value: 'none', text: 'Bez ozdoby' },
  ...DECORS.filter((d) => d.id !== 'credits').map((d) => ({ value: d.id, text: d.name })),
];
export const LENGTHS = ['15', '30', '60', '90', '180'] as const;
export const lengthText = (seconds: string) => (Number(seconds) < 100 ? `${seconds} s` : `${Number(seconds) / 60} min`);

/** The part of a wish that is the same for every new film. */
export type Usual = Pick<Wish, 'seconds' | 'pace' | 'effects' | 'accents' | 'date' | 'signOff' | 'decor'>;

const PLAIN: Usual = { seconds: 30, pace: 'style', effects: 'style', accents: 'style', date: false, signOff: '', decor: null };
const KEY = 'aerodirector.newfilm';

const one = <T,>(all: readonly { value: T }[], value: T | undefined, otherwise: T) =>
  all.some((a) => a.value === value) ? (value as T) : otherwise;

export function usual(): Usual {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Usual> | null;
    return {
      seconds: kept?.seconds && kept.seconds >= 5 && kept.seconds <= 600 ? Math.round(kept.seconds) : PLAIN.seconds,
      pace: one(PACES, kept?.pace, PLAIN.pace),
      effects: one(EFFECTS, kept?.effects, PLAIN.effects),
      accents: one(ACCENTS, kept?.accents, PLAIN.accents),
      date: kept?.date === true,
      decor: DECORATED.find((d) => d.value === kept?.decor)?.value ?? null,
      signOff: typeof kept?.signOff === 'string' ? kept.signOff.slice(0, 60) : PLAIN.signOff,
    };
  } catch {
    return PLAIN;
  }
}

export function keepUsual(next: Usual) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not kept, nothing lost.
  }
}

/** What is set behind "Viac možností", so that nothing works unseen. */
export function setText(wish: Wish, intro: boolean, outro: boolean): string {
  const said = (name: string, all: readonly { value: string; text: string }[], value: string) =>
    value === 'style' ? null : `${name} ${all.find((a) => a.value === value)?.text.toLowerCase() ?? ''}`.trim();
  const set = [
    said('tempo', PACES, wish.pace),
    said('efekty', EFFECTS, wish.effects),
    said('zvuky', ACCENTS, wish.accents),
    intro && 'intro',
    outro && 'záver',
    wish.title.trim() && 'titulok',
    wish.date && 'dátum',
    wish.signOff.trim() && 'podpis',
  ].filter(Boolean);
  return set.length > 0 ? `Nastavené: ${set.join(', ')}` : 'Stačí dĺžka a hudba';
}

const MORE = 'aerodirector.more';

/** Whether the person likes to see all the choices. */
export function moreShown(): boolean {
  try {
    return localStorage.getItem(MORE) === 'yes';
  } catch {
    return false;
  }
}

export function keepMoreShown(shown: boolean) {
  try {
    localStorage.setItem(MORE, shown ? 'yes' : 'no');
  } catch {
    // Not kept, nothing lost.
  }
}
