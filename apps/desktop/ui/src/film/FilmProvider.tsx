import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { JobStatus, SoundIdea } from '../bindings.ts';
import { Clock } from '../player/clock.ts';
import { matchText, soundsText, troubleText } from '../i18n/sk.ts';
import { Desk } from './desk.ts';
import type { Change } from './desk.ts';
import { copyOf, keepTitlesInside, paste, split } from './edit.ts';
import type { Copied } from './edit.ts';
import { copiedGraphic, isSamePlace, needsHold, putGraphic, withoutWaiting } from './graphics.ts';
import { codeOf } from './engine.ts';
import type { Engine, Ideas, Mix, Screen, Shelf } from './engine.ts';
import { useFetching } from './fetching.ts';
import type { Fetching } from './fetching.ts';
import { linkShots } from './fromEngine.ts';
import { heroAt, matchCuts, offBeat } from './match.ts';
import { clipAt, filmFrames, milliseconds, musicSpan } from './model.ts';
import { cutMusicAt, followCuts, needsMix, pasteSounds, putPart, stretches } from './sounds.ts';
import type { AccentItem, SoundItem } from './sounds.ts';
import { withTrack } from './tracks.ts';
import type { Thing, Trial } from './trial.ts';
import type { ClipPart, Film, Genre, Graphic, LibraryPart, OwnTitle, Ready, Shot, Span, Template, Track, Video } from './model.ts';

/** Something the person should know, shown for a moment. */
export interface Notice {
  text: string;
  tone?: 'warn';
  action?: { text: string; run: () => void };
}

/** How a click chooses: this one, this one too, or everything up to it. */
export type Choose = 'only' | 'also' | 'upto';

export interface FilmTools {
  engine: Engine;
  film: Film;
  videos: Video[];
  /** Videos that are not where they used to be. */
  missing: number[];
  shots: Shot[];
  /** Videos still being looked at. */
  analysing: number;
  tracks: Track[];
  templates: Template[];
  genres: Genre[];
  /** Ready-made openings and closings. */
  ready: Ready[];
  hiddenReady: number;
  /** Videos of them on their way to this computer. */
  fetching: Fetching;
  /** The opening or closing on its way into the film; a busy computer needs a while for it. */
  preparing: string | null;
  prepare: (id: string | null) => void;
  shelfReady: boolean;
  clock: Clock;
  length: number;
  /** Something of the library that the player shows instead of the film. */
  trial: Trial | null;
  /** Show it; the one that is shown already stops or goes on. Null goes back
   * to the film. */
  tryOut: (thing: Thing | null) => Promise<void>;
  video: (id: number) => Video | undefined;
  shot: (id: string | null) => Shot | undefined;
  /** The clip, title, sound or stretch of music the panel shows, and all that
   * are marked. */
  selected: string | null;
  marked: string[];
  select: (id: string | null, how?: Choose) => void;
  mark: (ids: string[]) => void;
  /** Which settings of the chosen clip are open. */
  part: ClipPart;
  openPart: (part: ClipPart) => void;
  /** What the library shows; null until somebody chose. */
  library: LibraryPart | null;
  openLibrary: (part: LibraryPart) => void;
  copy: () => void;
  pasteCopied: () => void;
  duplicate: () => void;
  /** Cut the chosen music, or else the clip, where the player stands. */
  cut: () => void;
  canPaste: boolean;
  apply: (label: string, change: Change, options?: { join?: boolean; whole?: boolean }) => void;
  /** Show a graphic that is still being dragged. */
  draftGraphic: (graphic: Graphic) => void;
  /** Put a graphic into the film. Its place is followed in the video first. */
  keepGraphic: (label: string, graphic: Graphic) => Promise<void>;
  /** Whether a place is being followed right now. */
  following: boolean;
  /** The graphic whose place the next click in the picture chooses, or the
   * clip whose place to zoom to is being marked. */
  aim: string | null;
  setAim: (id: string | null) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Changes with everything that happens to the film. */
  revision: string;
  saved: boolean;
  desk: Desk;
  /** Clips the AI made or changed in its last work. */
  touchedByAi: Set<string>;
  rate: (shot: string, stars: number) => void;
  jobs: JobStatus[];
  refreshShelf: () => Promise<void>;
  /** Use a finished track in the film as soon as it is there, all through it
   * or between two milliseconds of the music. */
  useWhenMade: (job: number, part: Span | null) => void;
  /** Milliseconds from where the music begins to the best shot of the film. */
  hero: number | undefined;
  /** Move the cuts onto the beats of the music; `all` those of the person's
   * own clips, too. */
  cutToBeats: (all?: boolean) => void;
  /** Told the new track, or null when nothing came of it. */
  whenMade: (job: number, then: (file: string | null) => void) => void;
  /** The library of sounds. */
  sounds: SoundItem[];
  /** The sounds of the edit itself. */
  accents: AccentItem[];
  refreshSounds: () => Promise<void>;
  /** Titles saved for every film, the last one first. */
  ownTitles: OwnTitle[];
  /** Save this title for other films, or with only a text forget that one. */
  keepTitle: (title: OwnTitle | string) => Promise<boolean>;
  /** What the AI suggested and nobody decided about. */
  ideas: Ideas;
  dropIdeas: (edit: number | null) => void;
  takeIdea: (edit: number) => Promise<void>;
  makeSounds: (wanted: SoundIdea[]) => Promise<boolean>;
  /** Everything under the film as one file, when it is more than one track. */
  mix: Mix | null;
  notice: Notice | null;
  say: (notice: Notice | null) => void;
}

const Context = createContext<FilmTools | null>(null);

export function useFilm(): FilmTools {
  const tools = useContext(Context);
  if (!tools) throw new Error('useFilm needs a FilmProvider');
  return tools;
}

const running = (job: JobStatus) => job.state === 'Queued' || job.state === 'Running';
export const runningJobs = (jobs: JobStatus[]) => jobs.filter(running);

/** The shots, asked for again and again until every video was looked at. */
function useFootage(engine: Engine, videos: number, news: string) {
  const [found, setFound] = useState<{ shots: Shot[]; pending: number }>({ shots: [], pending: videos });
  useEffect(() => {
    let gone = false;
    const look = async () => {
      while (!gone && videos > 0) {
        const footage = await engine.footage();
        if (gone) return;
        setFound({ shots: footage.shots, pending: footage.pending });
        if (footage.pending === 0 && footage.unpictured === 0) return;
      }
    };
    look().catch(() => setFound((f) => ({ ...f, pending: 0 })));
    return () => {
      gone = true;
    };
  }, [engine, videos, news]);
  return [found, setFound] as const;
}

/** The finished sound of the film as it is stored now. The old one stays until
 * the new one is there. */
function useMix(engine: Engine, wanted: boolean, revision: string, say: (notice: Notice) => void): Mix | null {
  const [mix, setMix] = useState<Mix | null>(null);
  const told = useRef(0);
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    engine.mix().then(
      (made) => {
        if (gone) return;
        setMix(made);
        const missing = made?.missing ?? 0;
        if (missing > told.current) say({ text: `Vo filme chýba ${soundsText(missing)}, súbor už nie je v knižnici.`, tone: 'warn' });
        told.current = missing;
      },
      () => {
        if (gone) return;
        setMix(null);
        say({ text: troubleText('sound_failed'), tone: 'warn' });
      },
    );
    return () => {
      gone = true;
    };
  }, [engine, wanted, revision, say]);
  return wanted ? mix : null;
}

/** What the player shows instead of the film. It ends as soon as somebody goes
 * on with the film. */
function useTrial(film: Clock, length: number, mix: Mix | null, say: (notice: Notice) => void) {
  const [trial, setTrial] = useState<Trial | null>(null);
  const latest = useRef({ trial, length, mix });
  latest.current = { trial, length, mix };
  /** Grows with every wish: only the last one is shown. */
  const wishes = useRef(0);
  const tryOut = useCallback<FilmTools['tryOut']>(
    async (thing) => {
      const mine = (wishes.current += 1);
      const { trial: now } = latest.current;
      if (thing === null) return now ? setTrial(null) : undefined;
      if (now?.thing.key === thing.key) return now.clock.toggle();
      film.pause();
      now?.clock.pause();
      const look = await Promise.resolve(thing.look()).catch(() => null);
      if (mine !== wishes.current) return;
      if (!look) return say({ text: 'Ukážku sa nepodarilo prehrať.', tone: 'warn' });
      const { from = 0, to = filmFrames(look.film), start = from, video, sound } = look;
      const clock = new Clock(start, from);
      clock.setFilm(look.film.rate, to);
      // The finished sound of the film suits only what is as long as the film.
      const same = look.film.music !== null || look.film.sounds.length > 0 ? filmFrames(look.film) === latest.current.length : false;
      const heard = sound?.url ? { url: sound.url, missing: 0 } : same ? latest.current.mix : null;
      setTrial({ thing, film: look.film, clock, from, to, mix: heard, wave: sound?.wave ?? null, ...(video ? { video } : {}) });
      clock.play();
    },
    [film, say],
  );
  useEffect(() => {
    if (!trial) return;
    const off = film.listen(() => setTrial(null));
    return () => {
      off();
      trial.clock.pause();
    };
  }, [film, trial]);
  return [trial, tryOut] as const;
}

/** Around the player: what it shows is the film, or the trial instead. */
export function OnStage({ children }: { children: ReactNode }) {
  const tools = useFilm();
  const { trial, video } = tools;
  // The player opens everything again when this one changes.
  const find = useCallback((id: number) => (trial?.video?.id === id ? trial.video : video(id)), [trial, video]);
  const shown = useMemo<FilmTools>(
    () =>
      trial
        ? { ...tools, film: trial.film, clock: trial.clock, length: trial.to, video: find, mix: trial.mix, selected: null, marked: [], aim: null }
        : tools,
    [tools, trial, find],
  );
  return <Context.Provider value={shown}>{children}</Context.Provider>;
}

const NO_IDEAS: Ideas = { sounds: [], edits: [] };

/** `at` is the frame the player begins at. */
export function FilmProvider({
  engine,
  first,
  at = 0,
  taught = 0,
  children,
}: {
  engine: Engine;
  first: Screen;
  at?: number;
  /** Grows when the person's own style may have changed. */
  taught?: number;
  children: ReactNode;
}) {
  const [notice, say] = useState<Notice | null>(null);
  const [preparing, prepare] = useState<string | null>(null);
  const [desk] = useState(() => new Desk(engine, first, (code) => say({ text: troubleText(code), tone: 'warn' })));
  useSyncExternalStore(desk.listen, () => desk.version);
  const [marked, mark] = useState<string[]>([]);
  const [copied, setCopied] = useState<Copied | null>(null);
  const [clock] = useState(() => new Clock(at));
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [jobs, setJobs] = useState<JobStatus[]>([]);
  const [notes, setNotes] = useState(0);
  const [part, openPart] = useState<ClipPart>('clip');
  const [library, openLibrary] = useState<LibraryPart | null>(null);
  const wanted = useRef(new Map<number, Span | null>());
  const waiting = useRef(new Map<number, (file: string | null) => void>());
  const [sounds, setSounds] = useState<SoundItem[]>([]);
  const [accents, setAccents] = useState<AccentItem[]>([]);
  const [ideas, setIdeas] = useState<Ideas>(NO_IDEAS);
  const { videos, missing, revision, canUndo, canRedo } = desk.truth;
  const [footage, setFootage] = useFootage(engine, videos.length, `${notes}`);
  const { shots } = footage;

  const bare = desk.film;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Graphic>>(new Map());
  const [aim, setAim] = useState<string | null>(null);
  const film = useMemo(
    () => [...drafts.values()].reduce(putGraphic, linkShots(bare, shots, videos)),
    [bare, shots, videos, drafts],
  );
  const length = filmFrames(film);
  const mix = useMix(engine, needsMix(desk.truth.film), revision, say);
  const [trial, tryOut] = useTrial(clock, length, mix, say);

  useEffect(() => {
    clock.setFilm(film.rate, length);
  }, [clock, film.rate, length]);
  useEffect(() => () => clock.pause(), [clock]);
  // Nothing may be lost when the window is left or closed.
  useEffect(() => {
    const flush = () => void desk.flush();
    window.addEventListener('blur', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('blur', flush);
      document.removeEventListener('visibilitychange', flush);
      flush();
    };
  }, [desk]);

  // The program ends when the last change is saved. Work that would be lost is
  // asked about first, elsewhere.
  useEffect(
    () =>
      engine.listen((news) => {
        if (news.what !== 'closing') return;
        void desk.flush().finally(() => (news.work ? undefined : engine.close(true)));
      }),
    [engine, desk],
  );

  const refreshShelf = useCallback(() => engine.shelf().then(setShelf), [engine]);
  useEffect(() => {
    refreshShelf().catch(() => say({ text: 'Hudbu a štýly sa nepodarilo načítať.', tone: 'warn' }));
  }, [refreshShelf, taught]);

  const fetching = useFetching(
    engine,
    () => refreshShelf().catch(() => undefined),
    (code) => say({ text: troubleText(code), tone: 'warn' }),
  );

  const [ownTitles, setOwnTitles] = useState<OwnTitle[]>([]);
  const refreshSounds = useCallback(() => engine.sounds().then(setSounds), [engine]);
  const refreshIdeas = useCallback(() => engine.ideas().then(setIdeas), [engine]);
  useEffect(() => {
    void refreshSounds().catch(() => undefined);
    void engine.ownTitles().then(setOwnTitles, () => undefined);
    void engine.accents().then(setAccents).catch(() => undefined);
    void refreshIdeas().catch(() => undefined);
  }, [engine, refreshSounds, refreshIdeas]);

  // The player keeps its open videos for as long as this function lives.
  const latestVideos = useRef(videos);
  latestVideos.current = videos;
  const video = useCallback((id: number) => latestVideos.current.find((v) => v.id === id), []);

  const draftGraphic = useCallback((graphic: Graphic) => setDrafts((all) => new Map(all).set(graphic.id, graphic)), []);
  const forgetDraft = useCallback(
    (id: string) =>
      setDrafts((all) => {
        const left = new Map(all);
        left.delete(id);
        return left;
      }),
    [],
  );
  /** The newest version of every graphic that is on its way into the film. */
  const newest = useRef(new Map<string, Graphic>());

  const apply = useCallback<FilmTools['apply']>(
    (label, change, options = {}) => {
      void tryOut(null);
      // One that is taken away while it waits comes into the film first, so
      // that a step back brings it again.
      const waits = [...newest.current.values()];
      const after = waits.length > 0 ? change(waits.reduce(putGraphic, desk.film)) : null;
      for (const graphic of after ? waits : []) {
        if (after?.graphics.some((g) => g.id === graphic.id)) continue;
        newest.current.delete(graphic.id);
        forgetDraft(graphic.id);
        desk.apply('Grafika', (f) => putGraphic(f, graphic));
      }
      desk.apply(
        label,
        (f) => {
          // An edit sees the graphics that still wait for their place, too.
          const onTheWay = [...newest.current.values()];
          const seen = onTheWay.reduce(putGraphic, f);
          const next = change(seen);
          if (!next) return null;
          const { film: settled, changed } = withoutWaiting(f, seen, next, onTheWay);
          for (const { id } of onTheWay) {
            const now = changed.get(id);
            if (now) {
              newest.current.set(id, now);
              draftGraphic(now);
            }
          }
          return settled && followCuts(f, keepTitlesInside(settled), video);
        },
        options.join ?? false,
        options.whole ?? false,
      );
    },
    [desk, video, draftGraphic, forgetDraft, tryOut],
  );

  const [holds, setHolds] = useState(0);
  const keepGraphic = useCallback(
    async (label: string, graphic: Graphic) => {
      draftGraphic(graphic);
      newest.current.set(graphic.id, graphic);
      const { place } = graphic;
      let keys = place.kind === 'shot' ? place.keys : [];
      if (place.kind === 'shot' && needsHold(graphic, video(place.video))) {
        setHolds((n) => n + 1);
        try {
          const held = await engine.hold(graphic);
          if (held.keys.length > 0) keys = held.keys;
          if (!held.sure) say({ text: 'V obraze je tam málo detailov, grafika sa nemusí držať presne.', tone: 'warn' });
        } catch {
          say({ text: 'Miesto sa nepodarilo sledovať, grafika sa v zábere nepohne.', tone: 'warn' });
        } finally {
          setHolds((n) => n - 1);
        }
      }
      // It may have been dragged on or taken away, and its words changed.
      const now = newest.current.get(graphic.id);
      if (!now) {
        // Taken away and brought back meanwhile, it still needs its place.
        const back = desk.film.graphics.find((g) => g.id === graphic.id);
        if (back && place.kind === 'shot' && isSamePlace(back, graphic) && needsHold(back, video(place.video)))
          apply(label, (f) => putGraphic(f, { ...back, place: { ...place, keys } }), { join: true });
        return;
      }
      if (now.place !== place || now.spots !== graphic.spots) return;
      newest.current.delete(graphic.id);
      apply(label, (f) => putGraphic(f, place.kind === 'shot' ? { ...now, place: { ...place, keys } } : now), { join: true });
      forgetDraft(graphic.id);
    },
    [engine, video, apply, draftGraphic, forgetDraft],
  );

  const shelfNow = useRef<Track[]>([]);
  const shotsNow = useRef<Shot[]>([]);
  useEffect(() => {
    shelfNow.current = shelf?.tracks ?? [];
    shotsNow.current = shots;
  }, [shelf, shots]);
  const heroOf = useCallback(
    (f: Film) => heroAt(linkShots(f, shotsNow.current, desk.truth.videos), video, (id) => shotsNow.current.find((s) => s.id === id)),
    [desk, video],
  );
  const cutToBeats = useCallback(
    (all = false) => {
      const sum = matchCuts(desk.film, shelfNow.current, video, all);
      if (sum.moved > 0) apply('Zladiť strihy s hudbou', () => sum.film, { whole: true });
      say({ text: matchText(sum), action: sum.own > 0 ? { text: 'Zladiť aj tie', run: () => cutToBeats(true) } : undefined });
    },
    [desk, video, apply],
  );

  // The music goes on under a new shot in whole bars; the cuts behind it may
  // stand beside its beats then.
  const heardLast = useRef(desk.truth.film);
  const { film: truth } = desk.truth;
  useEffect(() => {
    const before = heardLast.current;
    heardLast.current = truth;
    if (before === truth || !offBeat(before, truth, shelfNow.current, video)) return;
    say({ text: 'Hudba sa prispôsobila filmu. Strihy môžu znova sadnúť na jej údery.', action: { text: 'Zladiť strihy', run: cutToBeats } });
  }, [truth, video, cutToBeats]);

  // What the app tells, as long as this film is open.
  useEffect(() => {
    let videosDone = 0;
    const useTrack = async (file: string, part: Span | null) => {
      await refreshShelf();
      const track = (await engine.shelf()).tracks.find((t) => t.file === file);
      apply('Hudba', (f) => {
        const span = musicSpan(f, video);
        const long = milliseconds(span.to - span.from, f.rate);
        if (part && f.music) return { ...f, music: putPart(f.music, part.from, part.to, long, file, 0) };
        return withTrack(f, track ?? { file }, long, heroOf(f));
      });
      // The cuts were made before this music was there.
      if (part || !track || matchCuts(desk.film, [track], video).moved === 0) say({ text: 'Nová hudba je vo filme.' });
      else say({ text: 'Nová hudba je vo filme. Strihy môžu sadnúť na jej údery.', action: { text: 'Zladiť strihy', run: cutToBeats } });
    };
    return engine.listen((news) => {
      if (news.what === 'changed') {
        void desk.reload(true).catch(() => undefined);
        setNotes((n) => n + 1);
      }
      if (news.what === 'ideas') void refreshIdeas().catch(() => undefined);
      if (news.what !== 'job') return;
      const { job } = news;
      setJobs((all) => [...all.filter((j) => j.id !== job.id), job]);
      if (job.kind === 'Import') {
        const done = job.frames_done ?? 0;
        if (done > videosDone || !running(job)) void desk.reload(false).catch(() => undefined);
        videosDone = running(job) ? done : 0;
        const skipped = Number(job.completion?.warning ?? 0);
        if (skipped > 0) say({ text: `Videá, ktoré sa nedali prečítať: ${skipped}. Ostatné sú vo filme.`, tone: 'warn' });
      }
      if (job.kind === 'Music' && job.state === 'Done') {
        const file = job.completion?.path;
        const part = wanted.current.get(job.id);
        const then = waiting.current.get(job.id);
        if (file && part !== undefined) {
          wanted.current.delete(job.id);
          void useTrack(file, part);
          return;
        }
        if (file && then) {
          waiting.current.delete(job.id);
          void refreshShelf().finally(() => then(file));
        } else void refreshShelf();
        say({ text: 'Nová hudba je hotová.' });
      }
      if (job.kind === 'Music' && !running(job)) {
        waiting.current.get(job.id)?.(null);
        waiting.current.delete(job.id);
      }
      if (job.kind === 'Sounds' && !running(job)) void refreshSounds().catch(() => undefined);
      if (job.kind === 'Sounds' && job.state === 'Done') {
        const some = job.completion?.warning ? ' Niektoré sa nepodarili, skús ich znova.' : '';
        say({ text: `Zvuky sú vo filme na svojom mieste.${some}` });
      }
      if (job.state === 'Failed') say({ text: troubleText(job.error?.code ?? 'internal'), tone: 'warn' });
    });
  }, [engine, desk, refreshShelf, refreshSounds, refreshIdeas, apply, video, heroOf, cutToBeats]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => say(null), notice.action ? 14_000 : 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  const select = useCallback<FilmTools['select']>(
    (id, how = 'only') => {
      setAim(null);
      void tryOut(null);
      if (id === null) mark([]);
      else if (how === 'only') mark([id]);
      else {
        mark((now) => {
          if (how === 'also') return now.includes(id) ? now.filter((m) => m !== id) : [...now, id];
          const order = desk.film.clips.map((c) => c.id);
          const [from, to] = [order.indexOf(now.at(-1) ?? id), order.indexOf(id)];
          if (from < 0 || to < 0) return [...now.filter((m) => m !== id), id];
          const span = order.slice(Math.min(from, to), Math.max(from, to) + 1);
          return [...now.filter((m) => !span.includes(m) && m !== id), ...span.filter((m) => m !== id), id];
        });
      }
    },
    [desk, tryOut],
  );

  const tools = useMemo<FilmTools>(() => {
    const here = [...film.clips, ...film.titles, ...film.sounds, ...film.graphics].map((c) => c.id);
    if (film.music) here.push(...stretches(film.music, Infinity).map((s) => `m${s.index}`));
    const alive = marked.filter((id) => here.includes(id));
    const put = (what: Copied, gap: number, at: number) => {
      let ids: string[] = [];
      apply('Vložiť', (f) => {
        const made = paste(f, what, gap, at);
        const heard = pasteSounds(made.film, video, what.sounds, milliseconds(clock.frame, f.rate));
        ids = [...made.ids, ...heard.ids];
        return ids.length > 0 ? heard.film : null;
      });
      let next = desk.film;
      for (const graphic of what.graphics) {
        const made = copiedGraphic(next, video, graphic, film, clock.frame);
        next = putGraphic(next, made);
        ids.push(made.id);
        void keepGraphic('Vložiť', made);
      }
      if (ids.length > 0) mark(ids);
    };
    const step = (n: number) => {
      void tryOut(null);
      void desk.history(n).catch((error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' }));
    };
    return {
      engine,
      film,
      videos,
      missing,
      shots,
      analysing: footage.pending,
      tracks: shelf?.tracks ?? [],
      templates: shelf?.templates ?? [],
      genres: shelf?.genres ?? [],
      ready: shelf?.ready ?? [],
      hiddenReady: shelf?.hidden ?? 0,
      fetching,
      preparing,
      prepare,
      shelfReady: shelf !== null,
      clock,
      length,
      trial,
      tryOut,
      video,
      shot: (id) => shots.find((s) => s.id === id),
      selected: alive.at(-1) ?? null,
      marked: alive,
      select,
      mark,
      copy: () => setCopied(copyOf(film, alive)),
      pasteCopied: () => {
        if (!copied) return;
        const under = clipAt(film, clock.frame);
        put(copied, under ? under.index + 1 : 0, clock.frame);
      },
      duplicate: () => {
        const what = copyOf(film, alive);
        if (!what) return;
        const last = film.clips.findLastIndex((c) => alive.includes(c.id));
        const after = Math.max(...what.titles.map((t) => t.at + t.frames), 0);
        put(what, last + 1, after);
      },
      canPaste: copied !== null,
      cut: () => {
        if (!alive.at(-1)?.startsWith('m')) {
          apply('Rozdeliť záber', (f) => split(f, clock.frame, video));
          return;
        }
        apply('Rozdeliť hudbu', (f) => {
          const made = cutMusicAt(f, video, clock.frame);
          if (made) mark([made.id]);
          return made?.film ?? null;
        });
      },
      apply,
      draftGraphic,
      keepGraphic,
      following: holds > 0,
      aim,
      setAim,
      undo: () => step(-1),
      redo: () => step(1),
      canUndo: canUndo || !desk.saved,
      canRedo,
      revision,
      saved: desk.saved,
      desk,
      part,
      openPart,
      library,
      openLibrary,
      touchedByAi: desk.touched,
      rate: (id, rating) => {
        setFootage((f) => ({ ...f, shots: f.shots.map((s) => (s.id === id ? { ...s, rating } : s)) }));
        engine.rateShot(id, rating).catch((error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' }));
      },
      jobs,
      refreshShelf,
      hero: heroAt(film, video, (id) => shots.find((s) => s.id === id)),
      cutToBeats,
      useWhenMade: (job, part) => {
        wanted.current.set(job, part);
      },
      whenMade: (job, then) => {
        waiting.current.set(job, then);
      },
      sounds,
      accents,
      refreshSounds,
      ownTitles,
      keepTitle: async (title) => {
        try {
          setOwnTitles(await (typeof title === 'string' ? engine.forgetTitle(title) : engine.keepTitle(title)));
          return true;
        } catch (error) {
          say({ text: troubleText(codeOf(error)), tone: 'warn' });
          return false;
        }
      },
      ideas,
      dropIdeas: (edit) => {
        setIdeas((now) => (edit === null ? { ...now, sounds: [] } : { ...now, edits: now.edits.filter((e) => e.id !== edit) }));
        void engine.dropIdeas(edit).catch(() => undefined);
      },
      takeIdea: async (edit) => {
        try {
          await desk.take(() => engine.useIdea(edit));
        } catch (error) {
          say({ text: troubleText(codeOf(error)), tone: 'warn' });
        }
        await refreshIdeas().catch(() => undefined);
      },
      makeSounds: async (list) => {
        try {
          await desk.flush();
          await engine.makeSounds(list);
          say({ text: 'GPT vyrába zvuky. Trvá to asi minútu, zatiaľ môžeš strihať ďalej.' });
          return true;
        } catch (error) {
          say({ text: troubleText(codeOf(error)), tone: 'warn' });
          return false;
        }
      },
      mix,
      notice,
      say,
    };
    // `desk.version` stands for everything the desk holds.
  }, [
    engine, film, videos, missing, shots, part, library, footage.pending, shelf, fetching, preparing, clock, length, trial, tryOut, video, marked, select, copied, apply,
    canUndo, canRedo, revision, desk, desk.version, setFootage, jobs, refreshShelf, notice, sounds, accents, refreshSounds, ownTitles, ideas, refreshIdeas, mix,
    draftGraphic, keepGraphic, holds, aim,
  ]);
  return <Context.Provider value={tools}>{children}</Context.Provider>;
}
