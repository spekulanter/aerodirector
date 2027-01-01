// Turns what the engine sends into the film the interface works with. The same
// shape comes from the app and from the demo folder.

import type {
  AccentCard,
  Arrangement,
  CreativeLook,
  ExactTime,
  FilmLibrary,
  FilmScreen,
  FootageCards,
  Graphic as EngineGraphic,
  Key,
  MusicShape as EngineShape,
  OwnTitle as EngineTitle,
  Sound,
  SoundCard,
  SoundPlace as EnginePlace,
  SpeedCurve,
  TimelineView,
  TitleDesign,
  TransitionKind,
} from '../bindings.ts';
import { isOwnRamp } from './model.ts';
import { NO_ADJUST } from '../player/grade.ts';
import type { Transition } from '../player/stage.ts';
import { TRANSITIONS } from '../player/transitions.ts';
import type { Clip, Film, FilmSound, Genre, Graphic, GraphicKey, Move, MusicShape, OwnTitle, Rate, Ready, Shot, SoundPlace, Template, Track, Video } from './model.ts';
import type { AccentItem, SoundItem } from './sounds.ts';

/** The parts of what the engine sends that a film is made of. It leaves out
 * what has its usual value. */
export type EngineScreen = Pick<FilmScreen, 'media' | 'sequence' | 'music'> & {
  timeline: Pick<TimelineView, 'clips' | 'titles' | 'style'> & Partial<Pick<TimelineView, 'sounds' | 'graphics'>>;
};

/** One file of the demo folder: the screen, the footage and the shelf. */
export type DemoFile = EngineScreen & { footage: FootageCards } & FilmLibrary;

export interface Loaded {
  film: Film;
  videos: Video[];
  shots: Shot[];
  tracks: Track[];
  templates: Template[];
}

const FLICKS = 705_600_000n;

/** Whole frames in a length given in flicks. */
export function framesOf(flicks: number, rate: Rate): number {
  const top = BigInt(flicks) * BigInt(rate.num);
  const bottom = BigInt(rate.den) * FLICKS;
  return Number((top + bottom / 2n) / bottom);
}

function sourceFrameOf(at: ExactTime, rate: Rate): number {
  const top = BigInt(at.num) * BigInt(rate.num);
  const bottom = BigInt(at.den) * BigInt(rate.den);
  return Number((top + bottom / 2n) / bottom);
}

/** `med_000000000000000b` is video 11, `clp_…01` is clip 1. */
const number = (id: string) => Number.parseInt(id.slice(id.indexOf('_') + 1), 16);
export const engineId = (kind: 'clp' | 'med', n: number) => `${kind}_${n.toString(16).padStart(16, '0')}`;
/** `…/nalet-30-1.mp4` is the opening `nalet`. */
const readyId = (path: string) => fileName(path).replace(/\.\w+$/, '').split('-')[0]!;
export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** `fadeblack` of the engine is `fade_black` here. */
const kindOf = (transition: Transition) => transition.replaceAll('_', '') as TransitionKind;
const FROM_KIND = new Map(TRANSITIONS.map((t) => [kindOf(t), t]));

type Url = (path: string) => string;

/** Frames that lie inside the video for their whole time, as the engine counts
 * them: some recorders write a length that ends a little before the last one. */
export function wholeFrames(m: Pick<FilmScreen['media'][number], 'duration' | 'frame_rate' | 'frame_count'>): number {
  const { ticks, time_base: base } = m.duration;
  const time = BigInt(ticks) * BigInt(base.num) * BigInt(m.frame_rate.num);
  return Math.min(m.frame_count, Number(time / (BigInt(base.den) * BigInt(m.frame_rate.den))));
}

/** The name of the drone in what its video says about itself. */
function droneOf(summary: unknown): string | null {
  const model = (summary as { model?: { value?: unknown } } | null)?.model?.value;
  if (typeof model !== 'string' || !model) return null;
  return /^(DJI|Fimi)/i.test(model) ? model : `DJI ${model}`;
}

export function videosOf(media: FilmScreen['media'], url: Url): Video[] {
  return media.map((m) => ({
    id: number(m.id),
    name: (m.role ?? 'footage') === 'footage' ? fileName(m.original_path) : readyId(m.original_path),
    role: m.role ?? 'footage',
    rate: m.frame_rate,
    frames: wholeFrames(m),
    width: m.resolution.width,
    height: m.resolution.height,
    url: url(m.proxy_path ?? m.original_path),
    filmed: m.filmed_on ?? null,
    drone: droneOf(m.dji_summary),
  }));
}

export const videoNumber = number;

export function shotsOf(footage: FootageCards, url: Url): Shot[] {
  return footage.shots.map((s) => ({
    id: s.id,
    video: number(s.media_id),
    from: s.from,
    frames: s.frames,
    move: s.kind as Move,
    quality: s.quality,
    problems: s.problems,
    rating: s.rating,
    role: s.role,
    subject: s.subject,
    pictures: s.pictures.map(url),
  }));
}

export function shelfOf(
  library: FilmLibrary,
  url: Url,
): { tracks: Track[]; templates: Template[]; genres: Genre[]; ready: Ready[]; hidden: number } {
  return {
    // The demo folder is older than the openings.
    ready: (library.intros ?? []).flatMap(({ id, name, about, role, drone, sizes, own, file }) =>
      role === 'footage'
        ? []
        : [{ id, name, about, role, drone, sizes, own: own && { ...own, pictures: own.pictures.map(url), preview: url(own.preview) }, file: file ? url(file) : null }],
    ),
    hidden: library.hidden_intros ?? 0,
    genres: library.genres ?? [],
    tracks: library.tracks.map((t) => ({
      file: t.file,
      url: url(t.path),
      bpm: t.bpm_x100 / 100,
      milliseconds: t.length_ms,
      beats: t.beats_ms,
      firstBar: t.first_bar,
      peak: t.peak_ms,
      wave: t.wave,
      // The demo folder is older than this, too.
      origin: t.origin ?? 'own',
      came: t.came ?? 0,
    })),
    templates: library.templates.map((t) => ({
      id: t.id,
      name: t.name,
      about: t.about,
      look: t.look,
      strength: t.look_strength,
      bars: t.bars,
      tempo: t.tempo,
      acts: t.acts,
    })),
  };
}

function shapeOf(shape: EngineShape | undefined): MusicShape {
  return {
    parts: (shape?.parts ?? []).map((p) => ({
      at: p.at_ms,
      file: p.file_path === null ? null : fileName(p.file_path),
      start: p.start_ms ?? 0,
      blend: p.blend_ms ?? 0,
      ...(p.joined ? { joined: true } : {}),
    })),
    volume: (shape?.volume ?? []).map((p) => ({ at: p.at_ms, tenths: p.db_tenths })),
    muffled: (shape?.muffled ?? []).map((m) => ({ from: m.from_ms, to: m.to_ms })),
    fadeIn: shape?.fade_in_ms ?? null,
    fadeOut: shape?.fade_out_ms ?? null,
    fixed: shape?.fixed ?? false,
    follow: shape?.follow ?? null,
  };
}

export function placeOf(place: EnginePlace): SoundPlace {
  if (place.kind === 'film') return { kind: 'film', at: place.at_ms, length: place.length_ms };
  if (place.kind === 'cut') return { kind: 'cut', clip: `c${number(place.clip_id)}`, offset: place.offset_ms ?? 0 };
  const video = number(place.media_id);
  return place.kind === 'moment'
    ? { kind: 'moment', video, frame: place.frame }
    : { kind: 'shot', video, from: place.from, to: place.to };
}

export function placeTo(place: SoundPlace): EnginePlace {
  if (place.kind === 'film') return { kind: 'film', at_ms: place.at, length_ms: place.length };
  if (place.kind === 'cut') return { kind: 'cut', clip_id: engineId('clp', Number(place.clip.slice(1))), offset_ms: place.offset };
  const media_id = engineId('med', place.video);
  return place.kind === 'moment'
    ? { kind: 'moment', media_id, frame: place.frame }
    : { kind: 'shot', media_id, from: place.from, to: place.to };
}

const soundOf = (s: Sound): FilmSound => ({
  id: `s${s.id}`,
  name: s.name,
  file: fileName(s.file_path),
  whole: s.file_ms,
  start: s.start_ms,
  length: s.length_ms,
  cue: s.cue_ms ?? 0,
  place: placeOf(s.place),
  tenths: s.db_tenths ?? 0,
  side: s.side ?? 0,
  fadeIn: s.fade_in_ms ?? 0,
  fadeOut: s.fade_out_ms ?? 0,
  duck: s.duck_tenths ?? 0,
  protected: s.protected ?? false,
});

const soundTo = (s: FilmSound): Sound => ({
  id: Number(s.id.slice(1)),
  name: s.name,
  file_path: s.file,
  file_ms: s.whole,
  start_ms: s.start,
  length_ms: s.length,
  cue_ms: s.cue,
  place: placeTo(s.place),
  db_tenths: s.tenths,
  side: s.side,
  fade_in_ms: s.fadeIn,
  fade_out_ms: s.fadeOut,
  duck_tenths: s.duck,
  protected: s.protected,
});

const graphicOf = (g: EngineGraphic): Graphic => ({
  id: `g${g.id}`,
  kind: g.kind,
  text: g.text ?? '',
  subtitle: g.subtitle ?? '',
  style: g.style ?? 'caption',
  font: g.font ?? '',
  size: g.size ?? 100,
  color: g.color ?? 'white',
  reach: g.reach ?? 600,
  spots: g.spots ?? [],
  place:
    g.place.kind === 'film'
      ? { kind: 'film', at: g.place.at_ms, length: g.place.length_ms }
      : { kind: 'shot', video: number(g.place.media_id), from: g.place.from, to: g.place.to, keys: keysOf(g.place.keys ?? []) },
  protected: g.protected ?? false,
});

/** A key says how much bigger things look only when they do. */
export const keysOf = (keys: Key[]): GraphicKey[] => keys.map((k) => ({ ...k, zoom: k.zoom ?? 1000 }));

export const graphicTo = ({ place, ...g }: Graphic): EngineGraphic => ({
  ...g,
  id: Number(g.id.slice(1)),
  place:
    place.kind === 'film'
      ? { kind: 'film', at_ms: place.at, length_ms: place.length }
      : { kind: 'shot', media_id: engineId('med', place.video), from: place.from, to: place.to, keys: place.keys },
});

export const accentItem = (a: AccentCard, url: Url): AccentItem => ({ ...soundItem(a.sound, url), accent: a.accent, name: a.name });

export const soundItem = (s: SoundCard, url: Url): SoundItem => ({
  file: s.file,
  url: url(s.path),
  milliseconds: s.length_ms,
  from: s.from_ms,
  to: s.to_ms,
  cue: s.cue_ms,
  rise: s.rise_ms,
  fall: s.fall_ms,
  wave: s.wave,
  origin: s.origin,
});

type Design = Omit<OwnTitle, 'text' | 'ms'>;

/** What has its usual value is left out by the engine. */
const designOf = (d: TitleDesign): Design => ({
  subtitle: d.subtitle ?? '',
  style: d.style ?? 'cinematic',
  place: d.position ?? 'center',
  spot: d.spot ?? null,
  decor: d.decor ?? 'none',
  note: d.note ?? '',
  rows: (d.rows ?? []).map((r) => ({ name: r.name ?? '', value: r.value ?? '' })),
  animation: d.animation ?? 'own',
  keys: d.keys ?? false,
  font: d.font ?? '',
  size: d.size ?? 100,
  color: d.color ?? 'white',
});

const designTo = (t: Design): TitleDesign => ({
  subtitle: t.subtitle,
  style: t.style,
  position: t.place,
  animation: t.animation,
  keys: t.keys,
  font: t.font,
  size: t.size,
  color: t.color,
  decor: t.decor,
  note: t.note,
  rows: t.rows,
  spot: t.spot,
});

export const ownTitleOf = (t: EngineTitle): OwnTitle => ({ text: t.text, ms: t.ms, ...designOf(t.design) });
export const ownTitleTo = (t: OwnTitle): EngineTitle => ({ text: t.text, ms: t.ms, design: designTo(t) });

function partOf(range: { start: number; end: number } | null | undefined, rate: Rate) {
  if (!range) return null;
  const from = framesOf(range.start, rate);
  return { from, frames: framesOf(range.end, rate) - from };
}

export function filmOf(screen: EngineScreen, name: string, videos: Video[]): Film {
  const [num, den] = screen.sequence[0].split('/').map(Number);
  const rate: Rate = { num: num ?? 30, den: den ?? 1 };
  const { style } = screen.timeline;
  const finish = style?.finish;
  const plain: CreativeLook = 'none';
  return {
    name,
    rate,
    clips: screen.timeline.clips.map((c) => {
      const video = number(c.media_id);
      return {
        id: `c${number(c.clip_id)}`,
        video,
        shot: null,
        from: sourceFrameOf(c.source_in, videos.find((v) => v.id === video)?.rate ?? rate),
        frames: framesOf(c.duration, rate),
        percent: c.speed_pct,
        ramp: c.ramp ?? 'none',
        motion: c.motion ?? 'none',
        effect: c.effect ?? 'none',
        effectPart: partOf(c.effect_range, rate),
        transition: c.transition_in_frames > 0 ? (FROM_KIND.get(c.transition_kind) ?? 'dissolve') : ('none' as const),
        transitionFrames: c.transition_in_frames,
        look: c.look ?? plain,
        adjust: { ...NO_ADJUST, ...c.adjust },
        protected: c.protected,
      };
    }),
    titles: (screen.timeline.titles ?? []).map((t) => ({
      id: `c${number(t.clip_id)}`,
      text: t.text,
      ...designOf(t.design),
      at: framesOf(t.sequence_start, rate),
      frames: framesOf(t.duration, rate),
      protected: t.protected ?? false,
    })),
    music: screen.music && {
      file: fileName(screen.music.file_path),
      start: Number(BigInt(screen.music.start) / 705_600n),
      volume: screen.music.volume_db,
      shape: shapeOf(screen.music.shape),
    },
    sounds: (screen.timeline.sounds ?? []).map(soundOf),
    graphics: (screen.timeline.graphics ?? []).map(graphicOf),
    style: {
      look: style?.look ?? plain,
      strength: finish?.look_strength ?? 100,
      adjust: { ...NO_ADJUST, ...style?.adjust },
      grain: finish?.grain ?? 0,
      vignette: finish?.vignette ?? 0,
      bars: finish?.bars ?? 'none',
      fadeIn: finish?.fade_in_frames ?? 0,
      fadeOut: finish?.fade_out_frames ?? 0,
    },
  };
}

/** The film as the engine takes it. */
export function arrangementOf(film: Film): Arrangement {
  const { style, music } = film;
  return {
    clips: film.clips.map((c) => ({
      clip_id: engineId('clp', Number(c.id.slice(1))),
      media_id: engineId('med', c.video),
      from: c.from,
      frames: c.frames,
      speed_pct: c.percent,
      ramp: isOwnRamp(c.ramp) ? { own: c.ramp.own as SpeedCurve } : c.ramp,
      motion: c.motion,
      effect: c.effect,
      effect_part: c.effectPart,
      look: c.look,
      adjust: c.adjust,
      transition_frames: c.transition === 'none' ? 0 : c.transitionFrames,
      transition_kind: c.transition === 'none' ? 'fade' : kindOf(c.transition),
      protected: c.protected,
    })),
    titles: film.titles.map((t) => ({
      clip_id: engineId('clp', Number(t.id.slice(1))),
      text: t.text,
      design: designTo(t),
      at: t.at,
      frames: t.frames,
      protected: t.protected,
    })),
    look: style.look,
    adjust: style.adjust,
    finish: {
      look_strength: style.strength,
      grain: style.grain,
      vignette: style.vignette,
      bars: style.bars,
      fade_in_frames: style.fadeIn,
      fade_out_frames: style.fadeOut,
    },
    music: music && {
      file_path: music.file,
      volume_db: music.volume,
      start_ms: music.start,
      shape: {
        parts: music.shape.parts.map((p) => ({ at_ms: p.at, file_path: p.file, start_ms: p.start, blend_ms: p.blend, joined: p.joined ?? false })),
        volume: music.shape.volume.map((p) => ({ at_ms: p.at, db_tenths: p.tenths })),
        muffled: music.shape.muffled.map((m) => ({ from_ms: m.from, to_ms: m.to })),
        fade_in_ms: music.shape.fadeIn,
        fade_out_ms: music.shape.fadeOut,
        fixed: music.shape.fixed ?? false,
        follow: music.shape.follow ?? null,
      },
    },
    sounds: film.sounds.map(soundTo),
    graphics: film.graphics.map(graphicTo),
  };
}

/** Say of which shot every clip is a part: the one it shares most with. */
export function linkShots(film: Film, shots: Shot[], videos: Video[]): Film {
  let changed = false;
  const clips = film.clips.map((clip): Clip => {
    const video = videos.find((v) => v.id === clip.video);
    const used = video
      ? (clip.frames * clip.percent * video.rate.num * film.rate.den) / (100 * film.rate.num * video.rate.den)
      : clip.frames;
    let best: { id: string; shared: number } | null = null;
    for (const s of shots) {
      if (s.video !== clip.video) continue;
      const shared = Math.min(s.from + s.frames, clip.from + used) - Math.max(s.from, clip.from);
      if (shared > (best?.shared ?? 0)) best = { id: s.id, shared };
    }
    const shot = best?.id ?? null;
    if (shot === clip.shot) return clip;
    changed = true;
    return { ...clip, shot };
  });
  return changed ? { ...film, clips } : film;
}
