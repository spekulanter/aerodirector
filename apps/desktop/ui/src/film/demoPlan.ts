// A small stand-in for the engine's planner, only for the demo mode: it lets
// people try the interface without the app. The app plans films in Rust.

import { PLAIN } from './sounds.ts';
import { clipOf } from './edit.ts';
import { toFrames } from './model.ts';
import type { Clip, Film, Role, Shot, Template, TitleDecor, Track, Video } from './model.ts';
import { DECORS } from './titles.ts';

export interface Order {
  template: Template;
  seconds: number;
  title: string;
  subtitle: string;
  decor?: TitleDecor | null;
  music: Track | null;
  variant: number;
}

const ROLES: Record<string, Role> = { opening: 'opening', peak: 'hero', closing: 'closing' };

export function planDemo(film: Film, order: Order, shots: Shot[], videos: Video[]): Film {
  const { template, music } = order;
  const beat = music && music.bpm > 0 ? 60_000 / music.bpm : 600;
  const pool = shots
    .filter((s) => s.rating !== 1 && s.quality > 60)
    .sort((a, b) => b.rating - a.rating || b.quality - a.quality);
  const kept = film.clips.filter((c) => c.protected);
  const used = new Set(kept.map((c) => c.shot));
  const seen = new Map<number, number>();
  const take = (role: Role | undefined): Shot | undefined => {
    const free = pool.filter((s) => !used.has(s.id));
    // Different videos before a second shot of the same one.
    const fresh = (s: Shot) => seen.get(s.video) ?? 0;
    const best = [...free].sort(
      (a, b) =>
        Number(b.role === role) - Number(a.role === role) ||
        Math.sign(b.rating) - Math.sign(a.rating) ||
        fresh(a) - fresh(b),
    );
    const found = best[order.variant % Math.max(1, Math.min(best.length, role ? 1 : 3))];
    if (found) {
      used.add(found.id);
      seen.set(found.video, fresh(found) + 1);
    }
    return found;
  };
  const total = Math.round((order.seconds * 1000) / beat);
  let made: Film = { ...film, clips: [], titles: [] };
  let at = 0;
  let peakAt = 0;
  template.acts.forEach((act, a) => {
    let left = Math.max(act.beats[0] ?? 4, Math.round((total * act.share) / 100));
    if (act.peak) peakAt = at;
    for (let n = 0; left > 1; n += 1) {
      const beats = Math.min(left, act.beats[n % act.beats.length] ?? 4);
      const found = take(n === 0 ? ROLES[act.name] : undefined);
      const source = found && videos.find((v) => v.id === found.video);
      if (!found || !source) break;
      const end = toFrames(((at + beats) * beat) / 1000, film.rate);
      const start = toFrames((at * beat) / 1000, film.rate);
      const soft = (a > 0 || n > 0) && !act.peak && n % 2 === 0;
      const clip: Clip = {
        ...clipOf(made, found, source, end - start),
        protected: false,
        transition: soft ? 'dissolve' : 'none',
        transitionFrames: soft ? Math.min(18, Math.round((end - start) / 4)) : 0,
        motion: found.move === 'still' ? 'push_in' : 'none',
        effect: 'none',
        effectPart: null,
      };
      made = { ...made, clips: [...made.clips, clip] };
      at += beats;
      left -= beats;
    }
  });
  const bar = music ? music.beats.filter((_, i) => (i - music.firstBar) % 4 === 0) : [];
  const wanted = music ? music.peak - peakAt * beat : 0;
  const start = bar.reduce((best, b) => (Math.abs(b - wanted) < Math.abs(best - wanted) ? b : best), bar[0] ?? 0);
  const id = `c${made.clips.length + 1}`;
  // Only a day: a small line in the corner.
  const name = order.title.trim() || order.subtitle.trim();
  const decor = order.title.trim() ? DECORS.find((d) => d.id === order.decor) : undefined;
  const inNote = decor?.day === 'note';
  return {
    ...made,
    titles: name
      ? [
          {
            id,
            text: name,
            subtitle: order.title.trim() && !inNote ? order.subtitle.trim() : '',
            style: decor ? decor.style : !order.title.trim() ? 'caption' : template.id === 'energia' || template.id === 'mesto-a-stavby' ? 'bold' : 'cinematic',
            place: order.title.trim() ? 'center' : 'lower_left',
            spot: null,
            decor: decor?.id ?? 'none',
            note: inNote ? order.subtitle.trim() : '',
            rows: [],
            animation: 'own',
            keys: false,
            font: decor?.font ?? '',
            size: 100,
            color: decor?.color ?? 'white',
            at: 20,
            frames: toFrames(4, film.rate),
            protected: false,
          },
        ]
      : [],
    music: music ? { file: music.file, start, volume: 0, shape: PLAIN } : null,
    style: {
      ...film.style,
      look: template.look,
      strength: template.strength,
      bars: template.bars,
      fadeIn: toFrames(1, film.rate),
      fadeOut: toFrames(2, film.rate),
    },
  };
}
