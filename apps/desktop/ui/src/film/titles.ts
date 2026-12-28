// Fonts, sizes and days for captions.

import { placed } from './model.ts';
import type { Film, TitleColor, TitleStyle, Video } from './model.ts';

/** How the captions of a theme look: a style and a font of this computer. */
export interface Theme {
  id: string;
  name: string;
  style: TitleStyle;
  /** Empty is the font of the style. */
  font: string;
}

/** The styles of the app, then fonts that come with Windows. Their names and
 * sizes are the same as in `crates/aero-core/src/style.rs`. */
export const THEMES: Theme[] = [
  { id: 'cinematic', name: 'Filmový', style: 'cinematic', font: '' },
  { id: 'elegant', name: 'Elegantný', style: 'elegant', font: '' },
  { id: 'bold', name: 'Výrazný', style: 'bold', font: '' },
  { id: 'caption', name: 'Popis', style: 'caption', font: '' },
  { id: 'script', name: 'Písaný rukou', style: 'elegant', font: 'Segoe Script' },
  { id: 'handwriting', name: 'Od ruky', style: 'elegant', font: 'Ink Free' },
  { id: 'festive', name: 'Slávnostný', style: 'elegant', font: 'Gabriola' },
  { id: 'typewriter', name: 'Písací stroj', style: 'elegant', font: 'Courier New' },
  { id: 'poster', name: 'Plagát', style: 'bold', font: 'Impact' },
  { id: 'modern', name: 'Moderný', style: 'elegant', font: 'Bahnschrift' },
  { id: 'heavy', name: 'Hrubý', style: 'bold', font: 'Segoe UI Black' },
  { id: 'light', name: 'Tenký', style: 'elegant', font: 'Segoe UI Light' },
  { id: 'classic', name: 'Klasický', style: 'elegant', font: 'Georgia' },
];

/** What is known about those fonts: how much of a subtitle's size the em square
 * is, how much lower the export puts their letters, the size that suits them in percent, and the width of a wide line, a
 * letter in thousandths of the size. */
export const FONTS: Record<string, { em: number; drop: number; scale: number; letter: number }> = {
  'Segoe Script': { em: 0.6313, drop: 0, scale: 125, letter: 480 },
  'Ink Free': { em: 0.8078, drop: 0, scale: 105, letter: 490 },
  Gabriola: { em: 0.5432, drop: 0.087, scale: 200, letter: 240 },
  'Courier New': { em: 0.8828, drop: 0, scale: 100, letter: 535 },
  Impact: { em: 0.8199, drop: 0, scale: 95, letter: 410 },
  Bahnschrift: { em: 0.8332, drop: 0.1, scale: 100, letter: 490 },
  'Segoe UI Black': { em: 0.7518, drop: 0, scale: 100, letter: 500 },
  'Segoe UI Light': { em: 0.7518, drop: 0, scale: 110, letter: 410 },
  Georgia: { em: 0.8801, drop: 0, scale: 95, letter: 560 },
};

export const LEAST_SIZE = 50;
export const MOST_SIZE = 250;

/** The same colours as in `TitleColor::rgb`. */
export const COLORS: { value: TitleColor; name: string; css: string }[] = [
  { value: 'white', name: 'Biela', css: '#fcfaf6' },
  { value: 'gold', name: 'Zlatá', css: '#f2c96b' },
  { value: 'coral', name: 'Koralová', css: '#ff9a7a' },
  { value: 'sky', name: 'Nebeská', css: '#9fd4f5' },
  { value: 'mint', name: 'Mätová', css: '#a8e6c1' },
  { value: 'red', name: 'Červená', css: '#ff4b3e' },
];

/** Whether the engine takes this as the name of a font. */
export const isFontName = (name: string) =>
  name.length <= 64 && name.trim() === name && !/^[@.-]/.test(name) && /^[\p{L}\p{N} _.&'+-]*$/u.test(name);

const MONTHS = ['január', 'február', 'marec', 'apríl', 'máj', 'jún', 'júl', 'august', 'september', 'október', 'november', 'december'];
const OF_MONTH = ['januára', 'februára', 'marca', 'apríla', 'mája', 'júna', 'júla', 'augusta', 'septembra', 'októbra', 'novembra', 'decembra'];

/** The days as people write them: one day, a month, or from when to when. */
export function daysText(days: string[]): string | null {
  const all = [...new Set(days)].sort();
  const first = all[0]?.split('-').map(Number);
  const last = all.at(-1)?.split('-').map(Number);
  if (!first || !last) return null;
  const [year = 0, month = 1, day = 1] = first;
  const [lastYear = 0, lastMonth = 1] = last;
  if (all.length === 1) return `${day}. ${OF_MONTH[month - 1]} ${year}`;
  if (year !== lastYear) return `${year} – ${lastYear}`;
  if (month === lastMonth) return `${MONTHS[month - 1]} ${year}`;
  return `${MONTHS[month - 1]} – ${MONTHS[lastMonth - 1]} ${year}`;
}

const dayOf = (videos: Video[], id: number) => videos.find((v) => v.id === id && v.role === 'footage')?.filmed ?? null;

const known = (days: (string | null)[]) => days.filter((d): d is string => d !== null);

/** When all the footage was filmed. */
export const allDays = (videos: Video[]) => daysText(known(videos.map((v) => dayOf(videos, v.id))));

/** Days worth offering: of the whole film, or of everything filmed while there
 * is no film, and of the clip that plays at `frame`. */
export function filmedTexts(film: Film, videos: Video[], frame?: number): string[] {
  const used = known(film.clips.map((c) => dayOf(videos, c.video)));
  const here = frame === undefined ? undefined : placed(film).findLast((p) => p.at <= frame);
  const texts = [used.length > 0 ? daysText(used) : allDays(videos), here ? daysText(known([dayOf(videos, here.clip.video)])) : null];
  return [...new Set(texts.filter((t): t is string => t !== null))];
}
