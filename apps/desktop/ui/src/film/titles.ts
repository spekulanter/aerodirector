// Fonts, sizes and days for captions.

import { placed } from './model.ts';
import { trackName } from './tracks.ts';
import type { Film, OwnTitle, Rate, Spot, Title, TitleColor, TitleDecor, TitlePlace, TitleRow, TitleStyle, Video } from './model.ts';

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

export function rgbOf(color: TitleColor): [number, number, number] {
  const css = COLORS.find((c) => c.value === color)?.css ?? '#fcfaf6';
  const part = (at: number) => Number.parseInt(css.slice(at, at + 2), 16);
  return [part(1), part(3), part(5)];
}

/** What a decoration has beside the name: a second line, a note, rows. */
export interface Decor {
  id: Exclude<TitleDecor, 'none'>;
  name: string;
  about: string;
  /** What it says until the person writes something else. */
  text: string;
  /** The day of filming goes here. */
  day: 'note' | 'subtitle' | 'rows';
  note: boolean;
  style: TitleStyle;
  font: string;
  color: TitleColor;
  spot: Spot;
}

const MIDDLE: Spot = { x: 5000, y: 5000 };
const CORNER: Spot = { x: 620, y: 8400 };

/** Letters, colours and places are the same as in `TitleDecor` of
 * `crates/aero-core/src/style.rs`. */
export const DECORS: Decor[] = [
  { id: 'lines', name: 'Dve linky', about: 'Linky sa roztiahnu zo stredu a odkryjú názov, dátum je nad ním.', text: 'Názov filmu', day: 'note', note: true, style: 'cinematic', font: '', color: 'white', spot: MIDDLE },
  { id: 'frame', name: 'Rám s rohmi', about: 'Rám okolo obrazu s miestom hore a dátumom dole.', text: 'Názov filmu', day: 'note', note: true, style: 'elegant', font: '', color: 'white', spot: MIDDLE },
  { id: 'ridge', name: 'Hrebeň', about: 'Najprv sa nakreslia hory, potom dopadne názov.', text: 'Názov filmu', day: 'subtitle', note: true, style: 'bold', font: '', color: 'white', spot: { x: 5000, y: 5300 } },
  { id: 'stamp', name: 'Pečiatka', about: 'Okrúhla pečiatka, názov beží po obvode a v strede je rok.', text: 'Názov filmu', day: 'note', note: true, style: 'bold', font: '', color: 'white', spot: MIDDLE },
  { id: 'calendar', name: 'Kalendár', about: 'Veľký deň, čiara a názov vedľa neho.', text: 'Názov filmu', day: 'note', note: true, style: 'elegant', font: '', color: 'white', spot: CORNER },
  { id: 'diary', name: 'Denník', about: 'Názov sa píše rukou a podčiarkne sa.', text: 'Názov filmu', day: 'subtitle', note: false, style: 'elegant', font: 'Segoe Script', color: 'white', spot: { x: 5000, y: 4800 } },
  { id: 'tag', name: 'Menovka miesta', about: 'Pásik v rohu s názvom miesta.', text: 'Názov miesta', day: 'subtitle', note: false, style: 'caption', font: '', color: 'gold', spot: CORNER },
  { id: 'credits', name: 'Záverečné titulky', about: 'Dátum, miesto, dron a hudba pod sebou, na konci poďakovanie.', text: 'Ďakujem za pozretie', day: 'rows', note: false, style: 'elegant', font: '', color: 'white', spot: MIDDLE },
];

/** Where plain titles are held, in ten-thousandths of the picture. The same as
 * in `crates/aero-render/src/titles.rs`. */
export const PLACE_SPOTS: Record<TitlePlace, Spot> = {
  center: { x: 5000, y: 4907 },
  lower_center: { x: 5000, y: 8241 },
  lower_left: { x: 677, y: 8241 },
  upper_left: { x: 677, y: 1667 },
};

/** Every font a title needs. */
export const fontsOf = ({ decor, face }: { decor: TitleDecor; face: { font: string } }) =>
  // The day of a calendar is always in tall letters.
  decor === 'calendar' ? [face.font, 'Bebas Neue'] : [face.font];

/** Where a title is when nobody moved it. */
export const usualSpot = ({ decor, place }: Pick<Title, 'decor' | 'place'>): Spot =>
  DECORS.find((d) => d.id === decor)?.spot ?? PLACE_SPOTS[place];

/** What the film itself knows for closing credits. What it does not know is
 * left empty for the person; empty rows are not shown. */
export function creditRows(film: Film, videos: Video[]): TitleRow[] {
  const used = new Set(film.clips.map((c) => c.video));
  const drones = videos.filter((v) => used.has(v.id) && v.drone).map((v) => v.drone!);
  return [
    { name: 'Natočené', value: filmedTexts(film, videos)[0] ?? '' },
    { name: 'Miesto', value: '' },
    { name: 'Dron', value: [...new Set(drones)].join(', ') },
    { name: 'Hudba', value: film.music && !film.music.file.startsWith('aero-') ? trackName(film.music.file).slice(0, 60) : '' },
  ];
}

/** Everything a title gets with a decoration. */
export function decorated(decor: Decor, film: Film, videos: Video[]): Partial<Title> {
  const day = filmedTexts(film, videos)[0] ?? '';
  return {
    text: decor.text,
    subtitle: decor.day === 'subtitle' ? day : '',
    note: decor.day === 'note' ? day : '',
    rows: decor.day === 'rows' ? creditRows(film, videos) : [],
    decor: decor.id,
    font: decor.font,
    color: decor.color,
  };
}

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

const isDay = (text: string) => /\d{4}$/.test(text) && [...MONTHS, ...OF_MONTH].some((month) => text.includes(`${month} `));

/** A saved title in this film. The day of filming, the drone and the music are
 * those of this film, everything else is as the person saved it. */
export function inThisFilm(own: OwnTitle, film: Film, videos: Video[]): OwnTitle {
  const day = filmedTexts(film, videos)[0];
  const fresh = (text: string) => (day && isDay(text) ? day : text);
  const now = creditRows(film, videos);
  return {
    ...own,
    subtitle: fresh(own.subtitle),
    note: fresh(own.note),
    rows: own.rows.map((row) => now.find((r) => r.name === row.name) ?? row),
  };
}

/** Everything of a title that another film can use. The order of the parts is
 * always the same, so two of them can be compared. */
export const ownTitle = (t: Title, rate: Rate): OwnTitle => ({
  text: t.text,
  ms: Math.round((t.frames * 1000 * rate.den) / rate.num),
  subtitle: t.subtitle,
  style: t.style,
  place: t.place,
  spot: t.spot,
  decor: t.decor,
  note: t.note,
  rows: t.rows,
  animation: t.animation,
  keys: t.keys,
  font: t.font,
  size: t.size,
  color: t.color,
});
