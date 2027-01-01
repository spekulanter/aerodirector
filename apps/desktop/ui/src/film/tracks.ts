// Tracks of the library: what they are called, whose they are, and how one
// takes the place of another.

import { startIn } from './edit.ts';
import type { Film, FilmMusic, Genre, Track } from './model.ts';
import { PLAIN } from './sounds.ts';

const MOODS: Record<string, string> = { epic: 'veľkolepá', calm: 'pokojná', warm: 'hrejivá', dark: 'temná', bright: 'veselá' };

/** What people call it: without the ending and without who made it. */
export function trackName(file: string): string {
  const plain = file.replace(/\.\w+$/, '');
  const [, mood = '', bpm] = /^aero-(\w+)-(\d+)bpm-/.exec(plain) ?? [];
  if (bpm) return `Od appky, ${MOODS[mood] ?? mood}, ${bpm} bpm`;
  return plain.replace(/ \((?:GPT|ElevenLabs|appka)\)(?:-(\d+))?$/, (_, n?: string) => (n ? ` ${n}` : ''));
}

/** The same among the music of a film, whose name then only takes room. */
export function nameIn(film: string, file: string): string {
  const name = trackName(file);
  const words = film.match(/[\p{L}\p{N}]+/gu);
  if (!words) return name;
  const rest = name.replace(new RegExp(`^${words.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'u'), '').trim();
  return /\p{L}/u.test(rest) ? rest : name;
}

/** Who made it; nothing for a song of the person. */
export const makerOf = (file: string): string | null =>
  /\((GPT|ElevenLabs)\)/.exec(file)?.[1] ?? (/\(appka\)|^aero-/.test(file) ? 'Appka' : null);

/** What the film has heard least, so that new music is really new. Films begin
 * at different places of the list. */
export function leastHeard<T extends { text: string }>(from: readonly T[], files: string[], film: string): T | undefined {
  const turn = [...film].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7) % Math.max(1, from.length);
  const heard = (one: T) => files.filter((file) => file.includes(one.text)).length;
  return [...from.slice(turn), ...from.slice(0, turn)].reduce<T | undefined>((best, one) => (best && heard(best) <= heard(one) ? best : one), undefined);
}

/** Kinds of music that suit a style of films; without one all of them do. */
export function suited(genres: Genre[], template: string | null): (Genre & { text: string })[] {
  const suits = genres.filter((g) => template && g.templates.includes(template));
  return (suits.length > 0 ? suits : genres).map((g) => ({ ...g, text: g.name }));
}

/** Files that play in the film. */
export const playingIn = (music: FilmMusic | null): string[] =>
  music ? [music.file, ...music.shape.parts.flatMap((p) => p.file ?? [])] : [];

export interface Shelves {
  /** Made for this film, the newest first. */
  made: Track[];
  /** Brought by the person. */
  own: Track[];
  /** Made for other films. */
  others: Track[];
}

/** Something of another film that plays here belongs to this one, too. */
export function shelvesOf<T extends Pick<Track, 'file' | 'origin' | 'came'>>(items: T[], playing: string[]): { made: T[]; own: T[]; others: T[] } {
  const isOurs = (t: T) => t.origin === 'this_film' || (t.origin === 'other_film' && playing.includes(t.file));
  return {
    made: items.filter(isOurs).sort((a, b) => b.came - a.came),
    own: items.filter((t) => t.origin === 'own'),
    others: items.filter((t) => t.origin === 'other_film' && !isOurs(t)),
  };
}

/** Another track all through the film, as loud as the one before. `high` is
 * where the film has its best shot. */
export const withTrack = (film: Film, track: Pick<Track, 'file'> & Partial<Track>, long: number, high?: number): Film => ({
  ...film,
  music: {
    file: track.file,
    start: track.beats ? startIn(track as Track, long, high) : 0,
    volume: film.music?.volume ?? 0,
    shape: PLAIN,
  },
});
