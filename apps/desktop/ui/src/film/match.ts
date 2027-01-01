// Cuts of a film that is there already, and music that came later: the cuts
// move a little, so that they fall on its beats.

import { slip, trim, SHORTEST, usedFrames } from './edit.ts';
import { bodyOf, milliseconds, musicSpan, placed } from './model.ts';
import type { Clip, Film, Shot, Track, Video } from './model.ts';
import { beatsUnder } from './sounds.ts';

type Find = (id: number) => Video | undefined;

/** How far a cut may move, in milliseconds: nobody misses so little of a shot. */
const MOST = 350;
/** A bar is worth being so much farther than a beat. */
const BAR = 90;
/** Closer than this nobody hears a difference. */
const SAME = 45;

/** Milliseconds from where the music begins to the best shot of the film. */
export function heroAt(film: Film, video: Find, shot: (id: string | null) => Shot | undefined): number | undefined {
  const { from, to } = musicSpan(film, video);
  const hero = placed(film).find((p) => p.at >= from && p.at < to && shot(p.clip.shot)?.role === 'hero');
  return hero && milliseconds(hero.at - from, film.rate);
}

/** Put the cut between two clips `by` frames later. What follows stays where it
 * is. Null when the videos have no more pictures there. */
function shiftCut(film: Film, before: Clip, after: Clip, by: number, video: Find): Film | null {
  const [first, second] = [video(before.video), video(after.video)];
  if (!first || !second) return null;
  const wanted = { before: before.frames + by, after: after.frames - by };
  const short = (now: number, then: number) => now < Math.max(SHORTEST, then / 2);
  if (short(wanted.before, before.frames) || short(wanted.after, after.frames)) return null;
  const fits = (f: Film) => f.clips.find((c) => c.id === before.id)?.frames === wanted.before && f.clips.find((c) => c.id === after.id)?.frames === wanted.after;
  // The pictures stay; only if there are none, the shot starts a little sooner or ends later.
  const missing = before.from + usedFrames(film, first, wanted.before, before.percent) - first.frames;
  const room = missing > 0 ? slip(film, before.id, -missing, first) : film;
  const longer = trim(room, before.id, 'end', by, first);
  const exact = trim(longer, after.id, 'start', by, second);
  if (fits(exact)) return exact;
  const other = trim(longer, after.id, 'end', -by, second);
  return fits(other) ? other : null;
}

export interface Matched {
  film: Film;
  /** Cuts that moved onto a beat. */
  moved: number;
  /** Cuts that fall on a beat now, with those that did before. */
  onBeat: number;
  /** Cuts beside the person's own work, which were left alone. */
  own: number;
  cuts: number;
  /** Beats of the music; without any it has no clear rhythm. */
  beats: number;
}

/** Whether cuts that stood on beats are beside them now, because the music was
 * fitted to another length of the film. */
export function offBeat(before: Film, after: Film, tracks: Track[], video: Find): boolean {
  const joins = (f: Film) => JSON.stringify(f.music?.shape.parts.filter((p) => p.joined));
  if (before.music?.file !== after.music?.file || joins(before) === joins(after)) return false;
  const [was, now] = [matchCuts(before, tracks, video, true), matchCuts(after, tracks, video)];
  return was.cuts > 0 && (was.onBeat - was.moved) * 2 > was.cuts && now.moved > 0;
}

/** Move the cuts onto the nearest beats of the music. The film stays as long
 * as it is, its opening and closing stay as they are. `all` moves the cuts of
 * clips the person made, too. */
export function matchCuts(film: Film, tracks: Track[], video: Find, all = false): Matched {
  const { from, to } = musicSpan(film, video);
  const beats = beatsUnder(film.music, tracks, milliseconds(to - from, film.rate));
  const frame = (ms: number) => Math.floor((ms * film.rate.num) / (1000 * film.rate.den) + 0.5) + from;
  const clips = bodyOf(film, video).slice(1);
  const sum: Matched = { film, moved: 0, onBeat: 0, own: 0, cuts: clips.length, beats: beats.length };
  for (const { id } of clips) {
    const here = placed(sum.film).find((p) => p.clip.id === id)!;
    const before = sum.film.clips[here.index - 1]!;
    const at = milliseconds(here.at - from, film.rate);
    const far = (ms: number) => Math.abs(ms - at);
    const near = beats.filter((b) => far(b.ms) <= MOST).sort((a, b) => far(a.ms) - (a.bar ? BAR : 0) - far(b.ms) + (b.bar ? BAR : 0));
    if (beats.some((b) => far(b.ms) <= SAME)) {
      sum.onBeat += 1;
      continue;
    }
    if (near.length > 0 && !all && (before.protected || here.clip.protected)) {
      sum.own += 1;
      continue;
    }
    const next = near.map((b) => shiftCut(sum.film, before, here.clip, frame(b.ms) - here.at, video)).find((f) => f !== null);
    if (!next) continue;
    sum.film = next;
    sum.moved += 1;
    sum.onBeat += 1;
  }
  return sum;
}
