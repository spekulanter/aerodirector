import { useEffect, useMemo, useRef, useState } from 'react';
import type { Mix } from '../film/engine.ts';
import { clipAt, milliseconds, musicSpan, seconds, sourceFrame, speedAt, toFrames } from '../film/model.ts';
import { beatFrames, levelAt, playingAt } from '../film/sounds.ts';
import type { Clip, Film, Placed, Span, Track, Video } from '../film/model.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { isHeard, usePlaying } from './clock.ts';
import type { Clock } from './clock.ts';
import { CloserHandle } from './CloserHandle.tsx';
import { closerOf, effectNow, hits } from './effects.ts';
import { NO_ADJUST } from './grade.ts';
import { needsOf } from './shaders.ts';
import { Stage } from './stage.ts';
import type { Layer } from './stage.ts';
import { LENS_FLIGHT } from './transitions.ts';
import { barHeight, GraphicHandles, GraphicLayer, lightAt } from './GraphicLayer.tsx';
import { CardLayer, TitleHandle } from './TitleCards.tsx';
import { TitleLayer } from './TitleLayer.tsx';
import { Trying } from './TrialBar.tsx';

/** Videos kept open: the clips around the playhead. */
const OPEN = 5;

interface Source {
  element: HTMLVideoElement;
  used: number;
}

type Shown = Omit<Layer, 'picture' | 'width' | 'height'>;

/** What the film does to the picture of a clip at that moment. */
function shownAs(film: Film, clip: Clip, local: number, video: Video, beats: number[]): Shown {
  // Ready-made parts have their colours already.
  const { adjust, look, strength } =
    video.role === 'footage' ? film.style : { adjust: NO_ADJUST, look: 'none' as const, strength: 100 };
  const at = film.clips.indexOf(clip);
  const next = film.clips[at + 1];
  // A clip plays on under the transition into the next one.
  const frames = clip.frames + (next ? Math.min(next.transitionFrames, next.frames) : 0);
  let last: number | undefined;
  if (clip.effect === 'pulse' || clip.effect === 'shake') {
    const first = film.clips.slice(0, at).reduce((sum, c) => sum + c.frames, 0);
    last = hits(beats, first, frames, film.rate).findLast((hit) => hit <= local);
  }
  return {
    grade: {
      clip: clip.adjust,
      clipLook: clip.look,
      film: adjust,
      filmLook: look,
      strength,
    },
    motion: clip.motion,
    effect: clip.effect,
    effectNow: effectNow(clip.effectPart, local, clip.frames, frames, film.rate),
    part: frames > 1 ? local / (frames - 1) : 0,
    seconds: seconds(local, film.rate),
    length: seconds(Math.max(1, frames - 1), film.rate),
    beat: last === undefined ? null : seconds(local - last, film.rate),
  };
}

/** Shows the film on a canvas: opens, seeks and plays the videos it needs. */
class Projector {
  private readonly sources = new Map<string, Source>();
  private readonly stills = new Map<string, HTMLImageElement>();
  private readonly stage: Stage;
  private uses = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private clock: Clock,
    private video: (id: number) => Video | undefined,
    private readonly still: (clip: Clip) => string | undefined,
    private readonly beats: () => number[],
    private readonly shown: () => void,
  ) {
    this.stage = new Stage(canvas);
    this.stage.listen(this.redraw);
  }

  /** Go on with another film: the open videos stay, none of them plays on. */
  follow(clock: Clock, video: (id: number) => Video | undefined) {
    this.clock = clock;
    this.video = video;
    this.sources.forEach(({ element }) => element.pause());
  }

  private source(clip: Clip): HTMLVideoElement | null {
    const video = this.video(clip.video);
    if (!video?.url) return null;
    const key = `${clip.id}:${video.url}`;
    let source = this.sources.get(key);
    if (!source) {
      const element = document.createElement('video');
      element.crossOrigin = 'anonymous';
      element.muted = true;
      element.playsInline = true;
      element.preload = 'auto';
      element.src = video.url;
      element.addEventListener('seeked', this.redraw);
      element.addEventListener('loadeddata', this.redraw);
      source = { element, used: 0 };
      this.sources.set(key, source);
    }
    this.uses += 1;
    source.used = this.uses;
    return source.element;
  }

  private film: Film | null = null;

  private waiting = 0;

  /** Draw once more soon, however many videos report at the same time. */
  private redraw = () => {
    if (this.waiting || this.clock.playing) return;
    this.waiting = requestAnimationFrame(() => {
      this.waiting = 0;
      if (this.film && !this.clock.playing) this.draw(this.film);
    });
  };

  /** Bring a clip's video to the wanted moment and hand it over when it has a
   * picture. */
  private layer(film: Film, clip: Clip, local: number, plays: boolean): Layer | null {
    const video = this.video(clip.video);
    const element = this.source(clip);
    if (!video) return null;
    if (!element) return this.stillLayer(film, clip, local, video);
    // Never past the last picture: a video cannot be brought there, and asking
    // again on every try would keep it busy for ever.
    const picture = Math.min(video.frames - 1, sourceFrame(clip, local, film.rate, video.rate));
    const exact = ((picture + 0.5) * video.rate.den) / video.rate.num;
    const wanted = Math.min(exact, (Number.isFinite(element.duration) ? element.duration : exact) - 0.001);
    const off = Math.abs(element.currentTime - wanted);
    const half = video.rate.den / video.rate.num / 2;
    const pace = speedAt(clip, local);
    const { speed: rush } = this.clock;
    // Only a ready-made opening or closing is heard.
    element.muted = video.role === 'footage' || !isHeard(rush);
    // A frozen picture stands still while the film plays.
    if (plays && pace > 0) {
      // Browsers play at most sixteen times faster.
      const speed = Math.min(rush > 1 ? 16 : 4, Math.max(0.1, pace * rush));
      if (Math.abs(element.playbackRate - speed) > 0.02) element.playbackRate = speed;
      if (element.paused) {
        if (off > half) element.currentTime = wanted;
        void element.play().catch(() => undefined);
      } else if (off > 0.2 * rush && !element.seeking) {
        element.currentTime = wanted;
      }
    } else {
      if (!element.paused) element.pause();
      if (off > half && !element.seeking) element.currentTime = wanted;
    }
    if (element.readyState < 2) return null;
    return { picture: element, width: element.videoWidth, height: element.videoHeight, ...shownAs(film, clip, local, video, this.beats()) };
  }

  /** Without a video a picture of the shot stands in. */
  private stillLayer(film: Film, clip: Clip, local: number, video: Video): Layer | null {
    const src = this.still(clip);
    if (!src) return null;
    let picture = this.stills.get(src);
    if (!picture) {
      picture = new Image();
      picture.onload = this.redraw;
      picture.src = src;
      this.stills.set(src, picture);
    }
    if (!picture.complete || picture.naturalWidth === 0) return null;
    return { picture, width: picture.naturalWidth, height: picture.naturalHeight, ...shownAs(film, clip, local, video, this.beats()) };
  }

  draw(film: Film) {
    if (this.film !== film) this.stage.expect(needsOf(film.clips));
    this.film = film;
    const { frame, playing } = this.clock;
    const here = clipAt(film, frame);
    if (!here) return;
    const local = frame - here.at;
    const now = this.layer(film, here.clip, local, playing);
    const previous = film.clips[here.index - 1];
    const blending = previous !== undefined && local < here.clip.transitionFrames;
    const before = blending ? this.layer(film, previous, previous.frames + local, playing) : null;
    this.prepare(film, here, local);
    this.tidy(here, blending);
    if (!now) return;
    const { style } = film;
    this.stage.draw({
      now,
      before,
      transition: here.clip.transition,
      blend: here.clip.transitionFrames > 0 ? local / here.clip.transitionFrames : 1,
      frames: here.clip.transitionFrames,
      begun: Math.max(0, 1 - here.clip.transitionFrames / toFrames(LENS_FLIGHT, film.rate)),
      vignette: style.vignette,
      grain: style.grain,
      light: lightAt(film, frame, playing),
      bar: barHeight(style.bars),
    });
    this.shown();
  }

  /** Open the next clip early, so the cut does not wait for it. */
  private prepare(film: Film, here: Placed, local: number) {
    const next = film.clips[here.index + 1];
    if (!next || here.clip.frames - local > 75 * this.clock.speed) return;
    const video = this.video(next.video);
    const element = this.source(next);
    if (!element || !video || !element.paused || element.seeking) return;
    const start = ((next.from + 0.5) * video.rate.den) / video.rate.num;
    if (Math.abs(element.currentTime - start) > 0.02) element.currentTime = start;
  }

  private tidy(here: Placed, blending: boolean) {
    const playing = new Set([here.clip.id]);
    const before = this.film?.clips[here.index - 1];
    if (blending && before) playing.add(before.id);
    for (const [key, source] of this.sources) {
      if (!playing.has(key.split(':')[0]!) && !source.element.paused) source.element.pause();
    }
    while (this.sources.size > OPEN) {
      const [key, oldest] = [...this.sources].reduce((a, b) => (a[1].used <= b[1].used ? a : b));
      this.close(oldest.element);
      this.sources.delete(key);
    }
  }

  private close(element: HTMLVideoElement) {
    element.removeEventListener('seeked', this.redraw);
    element.removeEventListener('loadeddata', this.redraw);
    element.pause();
    element.removeAttribute('src');
    element.load();
  }

  resize(width: number) {
    const scale = Math.min(1920, Math.round(width * window.devicePixelRatio));
    const height = Math.round((scale * 9) / 16);
    if (this.canvas.width !== scale || this.canvas.height !== height) {
      this.canvas.width = scale;
      this.canvas.height = height;
      this.redraw();
    }
  }

  dispose() {
    cancelAnimationFrame(this.waiting);
    this.sources.forEach((s) => this.close(s.element));
    this.sources.clear();
    this.stage.dispose();
  }
}

interface Playing {
  url: string;
  seconds: number;
  volume: number;
}

/** What is heard at a frame: the finished mix, or until it is there the music
 * alone. */
function heardAt(film: Film, tracks: Track[], mix: Mix | null, { from, to }: Span, frame: number): Playing | null {
  if (mix) return { url: mix.url, seconds: seconds(frame, film.rate), volume: 1 };
  const { music, rate, style } = film;
  if (!music || frame < from || frame >= to) return null;
  const at = milliseconds(frame - from, rate);
  const { file, start } = playingAt(music, at);
  const url = tracks.find((t) => t.file === file)?.url;
  if (!url) return null;
  const left = milliseconds(to - frame, rate);
  const closing = Math.max(400, music.shape.fadeOut ?? milliseconds(style.fadeOut, rate));
  const loud = 10 ** ((music.volume + levelAt(music.shape, at) / 10) / 20);
  return { url, seconds: start / 1000, volume: Math.min(1, loud) * Math.min(1, left / closing) };
}

/** Plays one file at a time and keeps the last few open. */
class Speaker {
  private readonly open = new Map<string, HTMLAudioElement>();

  play({ url, seconds: wanted, volume }: Playing, speed: number) {
    this.rest(url);
    let element = this.open.get(url);
    if (!element) {
      element = new Audio(url);
      element.preload = 'auto';
    }
    // The one used last goes to the end.
    this.open.delete(url);
    this.open.set(url, element);
    if (this.open.size > 3) this.close(this.open.keys().next().value!);
    element.volume = volume;
    if (element.playbackRate !== speed) element.playbackRate = speed;
    if (Math.abs(element.currentTime - wanted) > 0.12 * speed) element.currentTime = wanted;
    if (element.paused) void element.play().catch(() => undefined);
  }

  rest(but?: string) {
    for (const [url, element] of this.open) if (url !== but && !element.paused) element.pause();
  }

  close(url: string) {
    const element = this.open.get(url);
    element?.pause();
    element?.removeAttribute('src');
    this.open.delete(url);
  }

  dispose() {
    for (const url of [...this.open.keys()]) this.close(url);
  }
}

/** The sound of the film, following the clock. */
function useSound(film: Film, tracks: Track[], mix: Mix | null, clock: Clock, { from, to }: Span) {
  const speaker = useRef<Speaker | null>(null);
  useEffect(() => {
    const made = new Speaker();
    speaker.current = made;
    return () => {
      made.dispose();
      speaker.current = null;
    };
  }, []);
  useEffect(() => {
    const follow = () => {
      const now = clock.playing && isHeard(clock.speed) ? heardAt(film, tracks, mix, { from, to }, clock.frame) : null;
      if (now) speaker.current?.play(now, clock.speed);
      else speaker.current?.rest();
    };
    follow();
    return clock.listen(follow);
  }, [film, tracks, mix, clock, from, to]);
}

/** The film with one clip shown whole, while a place in it is being chosen. */
function useAimed(film: Film, aim: string | null, clock: Clock): Film {
  const playing = usePlaying(clock);
  return useMemo(() => {
    if (playing || !film.clips.some((c) => c.id === aim && closerOf(c.motion))) return film;
    return {
      ...film,
      style: { ...film.style, fadeIn: 0, fadeOut: 0 },
      clips: film.clips.map((c) => (c.id === aim ? { ...c, motion: 'none' as const, transition: 'none' as const, transitionFrames: 0 } : c)),
    };
  }, [film, aim, playing]);
}

export function Player() {
  const { film, clock, video, tracks, shot, mix, aim, trial } = useFilm();
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const projector = useRef<Projector | null>(null);
  const [shown, setShown] = useState(false);
  const [broken, setBroken] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(film);
  const still = useRef<(clip: Clip) => string | undefined>(() => undefined);
  still.current = (clip) => shot(clip.shot)?.pictures[1];
  const span = musicSpan(film, video);
  const beats = useRef<number[]>([]);
  beats.current = useMemo(() => beatFrames(film, tracks, { from: span.from, to: span.to }), [film, tracks, span.from, span.to]);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !frame.current) return;
    let made: Projector;
    try {
      made = new Projector(surface, clock, video, (clip) => still.current(clip), () => beats.current, () => setShown(true));
    } catch {
      setBroken(true);
      return;
    }
    projector.current = made;
    const watch = new ResizeObserver(([entry]) => entry && made.resize(entry.contentRect.width));
    watch.observe(frame.current);
    // A driver update or sleep can take the graphics away; start on a new canvas.
    const lost = () => setAttempt((n) => n + 1);
    surface.addEventListener('webglcontextlost', lost);
    return () => {
      watch.disconnect();
      surface.removeEventListener('webglcontextlost', lost);
      made.dispose();
      projector.current = null;
    };
  }, [attempt]);
  useEffect(() => {
    const made = projector.current;
    if (!made) return;
    made.follow(clock, video);
    const draw = () => made.draw(latest.current);
    draw();
    return clock.listen(draw);
  }, [clock, video, attempt]);

  const whole = useAimed(film, aim, clock);
  latest.current = whole;
  useEffect(() => {
    projector.current?.draw(whole);
  }, [whole]);
  useSound(film, tracks, mix, clock, span);

  const first = shot(film.clips[0]?.shot ?? null)?.pictures[0];
  return (
    <div className="player">
      <div className="player-picture" ref={frame} onClick={() => clock.toggle()}>
        <canvas ref={canvas} key={attempt} />
        {!shown && first && <img src={first} alt="" />}
        {broken && <p className="player-note">Grafická karta nevie ukázať živý náhľad.</p>}
        {film.graphics.length > 0 && <GraphicLayer bar={barHeight(film.style.bars)} />}
        <TitleLayer />
        {film.titles.some((title) => title.decor !== 'none') && <CardLayer />}
        <GraphicHandles />
        <TitleHandle />
        <CloserHandle />
        {trial && <Trying trial={trial} />}
      </div>
    </div>
  );
}
