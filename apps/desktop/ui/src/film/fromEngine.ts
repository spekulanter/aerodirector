// Turns what the engine sends into the film the interface works with. The same
// shape comes from the app and from the demo folder.

import { NO_ADJUST } from '../player/grade.ts';
import type { ColorAdjust, Look } from '../player/grade.ts';
import type { Motion, Transition } from '../player/stage.ts';
import type {
  Bars,
  Film,
  Move,
  Ramp,
  Rate,
  Role,
  Shot,
  Template,
  TitlePlace,
  TitleStyle,
  Track,
  Video,
} from './model.ts';

interface Exact {
  num: string;
  den: string;
}

export interface EngineClip {
  clip_id: string;
  media_id: string;
  sequence_start: number;
  duration: number;
  source_in: Exact;
  speed_pct: number;
  ramp: Ramp;
  motion: Motion;
  look: Look;
  adjust: Partial<ColorAdjust>;
  transition_in_frames: number;
  transition_kind: Transition;
  protected: boolean;
}

/** The engine leaves out what has its usual value. */
export interface EngineTitle {
  clip_id: string;
  text: string;
  design: { subtitle?: string; style?: TitleStyle; position?: TitlePlace };
  sequence_start: number;
  duration: number;
}

export interface EngineScreen {
  timeline: {
    clips: EngineClip[];
    titles: EngineTitle[];
    style: {
      look?: Look;
      look_strength?: number;
      adjust?: Partial<ColorAdjust>;
      finish?: {
        grain?: number;
        vignette?: number;
        bars?: Bars;
        fade_in_frames?: number;
        fade_out_frames?: number;
      };
    };
  };
  media: {
    id: string;
    original_path: string;
    proxy_path: string | null;
    frame_rate: Rate;
    frame_count: number;
    resolution: { width: number; height: number };
  }[];
  sequence: [string, { width: number; height: number }];
  music: { file_path: string; volume_db: number; start: number } | null;
  footage: {
    shots: {
      id: string;
      media_id: string;
      from: number;
      frames: number;
      kind: Move;
      quality: number;
      problems: string[];
      rating: number;
      role: Role | null;
      subject: string;
      pictures: string[];
    }[];
    pending: string[];
    failed: string[];
  };
  tracks: {
    file: string;
    path: string;
    bpm_x100: number;
    length_ms: number;
    beats_ms: number[];
    first_bar: number;
    peak_ms: number;
    wave: number[];
  }[];
  templates: {
    id: string;
    name: string;
    about: string;
    look: Look;
    look_strength: number;
    bars: Bars;
    tempo: [number, number];
    acts: { name: string; share: number; beats: number[]; peak: boolean }[];
  }[];
}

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

function sourceFrameOf(at: Exact, rate: Rate): number {
  const top = BigInt(at.num) * BigInt(rate.num);
  const bottom = BigInt(at.den) * BigInt(rate.den);
  return Number((top + bottom / 2n) / bottom);
}

/** `med_000000000000000b` is video 11, `clp_…01` is clip 1. */
const number = (id: string) => Number.parseInt(id.slice(id.indexOf('_') + 1), 16);
const fileName = (path: string) => decodeURIComponent(path.split(/[\\/]/).pop() ?? path);

export function fromEngine(screen: EngineScreen, name: string, url: (path: string) => string): Loaded {
  const [num, den] = screen.sequence[0].split('/').map(Number);
  const rate: Rate = { num: num ?? 30, den: den ?? 1 };
  const videos: Video[] = screen.media.map((m) => ({
    id: number(m.id),
    name: fileName(m.original_path),
    rate: m.frame_rate,
    frames: m.frame_count,
    width: m.resolution.width,
    height: m.resolution.height,
    url: url(m.proxy_path ?? m.original_path),
  }));
  const shots: Shot[] = screen.footage.shots.map((s) => ({
    id: s.id,
    video: number(s.media_id),
    from: s.from,
    frames: s.frames,
    move: s.kind,
    quality: s.quality,
    problems: s.problems,
    rating: s.rating,
    role: s.role,
    subject: s.subject,
    pictures: s.pictures.map(url),
  }));
  const clips = screen.timeline.clips.map((c) => {
    const video = videos.find((v) => v.id === number(c.media_id));
    const from = sourceFrameOf(c.source_in, video?.rate ?? rate);
    const shot = shots.find((s) => s.video === video?.id && from >= s.from && from < s.from + s.frames);
    return {
      id: `c${number(c.clip_id)}`,
      video: video?.id ?? 0,
      shot: shot?.id ?? null,
      from,
      frames: framesOf(c.duration, rate),
      percent: c.speed_pct,
      ramp: c.ramp,
      motion: c.motion,
      transition: c.transition_in_frames > 0 ? c.transition_kind : ('none' as const),
      transitionFrames: c.transition_in_frames,
      look: c.look,
      adjust: { ...NO_ADJUST, ...c.adjust },
      protected: c.protected,
    };
  });
  const { style } = screen.timeline;
  const finish = style.finish ?? {};
  return {
    videos,
    shots,
    tracks: screen.tracks.map((t) => ({
      file: t.file,
      url: url(t.path),
      bpm: t.bpm_x100 / 100,
      milliseconds: t.length_ms,
      beats: t.beats_ms,
      firstBar: t.first_bar,
      peak: t.peak_ms,
      wave: t.wave,
    })),
    templates: screen.templates.map((t) => ({
      id: t.id,
      name: t.name,
      about: t.about,
      look: t.look,
      strength: t.look_strength,
      bars: t.bars,
      tempo: t.tempo,
      acts: t.acts,
    })),
    film: {
      name,
      rate,
      template: null,
      clips,
      titles: screen.timeline.titles.map((t) => ({
        id: `c${number(t.clip_id)}`,
        text: t.text,
        subtitle: t.design.subtitle ?? '',
        style: t.design.style ?? 'cinematic',
        place: t.design.position ?? 'center',
        at: framesOf(t.sequence_start, rate),
        frames: framesOf(t.duration, rate),
      })),
      music: screen.music && {
        file: fileName(screen.music.file_path),
        start: Number(BigInt(screen.music.start) / 705_600n),
        volume: screen.music.volume_db,
      },
      style: {
        look: style.look ?? 'none',
        strength: style.look_strength ?? 100,
        adjust: { ...NO_ADJUST, ...style.adjust },
        grain: finish.grain ?? 0,
        vignette: finish.vignette ?? 0,
        bars: finish.bars ?? 'none',
        fadeIn: finish.fade_in_frames ?? 0,
        fadeOut: finish.fade_out_frames ?? 0,
      },
    },
  };
}
