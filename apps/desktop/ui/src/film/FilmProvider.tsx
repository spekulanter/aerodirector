import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { JobStatus, SoundIdea } from '../bindings.ts';
import { Clock } from '../player/clock.ts';
import { soundsText, troubleText } from '../i18n/sk.ts';
import { Desk } from './desk.ts';
import type { Change } from './desk.ts';
import { copyOf, keepTitlesInside, paste, split, startIn } from './edit.ts';
import type { Copied } from './edit.ts';
import { codeOf } from './engine.ts';
import type { Engine, Ideas, Mix, Screen, Shelf } from './engine.ts';
import { linkShots } from './fromEngine.ts';
import { clipAt, filmFrames, milliseconds, musicSpan } from './model.ts';
import { cutMusicAt, followCuts, needsMix, pasteSounds, PLAIN, putPart, stretches } from './sounds.ts';
import type { AccentItem, SoundItem } from './sounds.ts';
import type { ClipPart, Film, Ready, Shot, Span, Template, Track, Video } from './model.ts';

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
  /** Ready-made openings and closings. */
  ready: Ready[];
  hiddenReady: number;
  shelfReady: boolean;
  clock: Clock;
  length: number;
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
  copy: () => void;
  pasteCopied: () => void;
  duplicate: () => void;
  /** Cut the chosen music, or else the clip, where the player stands. */
  cut: () => void;
  canPaste: boolean;
  apply: (label: string, change: Change, options?: { join?: boolean }) => void;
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
  /** The library of sounds. */
  sounds: SoundItem[];
  /** The sounds of the edit itself. */
  accents: AccentItem[];
  refreshSounds: () => Promise<void>;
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
  const [found, setFound] = useState<{ shots: Shot[]; pending: number }>({ shots: [], pending: 0 });
  useEffect(() => {
    let gone = false;
    const look = async () => {
      while (!gone && videos > 0) {
        const footage = await engine.footage();
        if (gone) return;
        setFound({ shots: footage.shots, pending: footage.pending });
        if (footage.pending === 0) return;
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

const NO_IDEAS: Ideas = { sounds: [], edits: [] };

export function FilmProvider({ engine, first, children }: { engine: Engine; first: Screen; children: ReactNode }) {
  const [notice, say] = useState<Notice | null>(null);
  const [desk] = useState(() => new Desk(engine, first, (code) => say({ text: troubleText(code), tone: 'warn' })));
  useSyncExternalStore(desk.listen, () => desk.version);
  const [marked, mark] = useState<string[]>([]);
  const [copied, setCopied] = useState<Copied | null>(null);
  const [clock] = useState(() => new Clock());
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [jobs, setJobs] = useState<JobStatus[]>([]);
  const [notes, setNotes] = useState(0);
  const [part, openPart] = useState<ClipPart>('clip');
  const wanted = useRef(new Map<number, Span | null>());
  const [sounds, setSounds] = useState<SoundItem[]>([]);
  const [accents, setAccents] = useState<AccentItem[]>([]);
  const [ideas, setIdeas] = useState<Ideas>(NO_IDEAS);
  const { videos, missing, revision, canUndo, canRedo } = desk.truth;
  const [footage, setFootage] = useFootage(engine, videos.length, `${notes}`);
  const { shots } = footage;

  const bare = desk.film;
  const film = useMemo(() => linkShots(bare, shots, videos), [bare, shots, videos]);
  const length = filmFrames(film);
  const mix = useMix(engine, needsMix(desk.truth.film), revision, say);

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

  const refreshShelf = useCallback(() => engine.shelf().then(setShelf), [engine]);
  useEffect(() => {
    refreshShelf().catch(() => say({ text: 'Hudbu a štýly sa nepodarilo načítať.', tone: 'warn' }));
  }, [refreshShelf]);

  const refreshSounds = useCallback(() => engine.sounds().then(setSounds), [engine]);
  const refreshIdeas = useCallback(() => engine.ideas().then(setIdeas), [engine]);
  useEffect(() => {
    void refreshSounds().catch(() => undefined);
    void engine.accents().then(setAccents).catch(() => undefined);
    void refreshIdeas().catch(() => undefined);
  }, [refreshSounds, refreshIdeas]);

  // The player keeps its open videos for as long as this function lives.
  const latestVideos = useRef(videos);
  latestVideos.current = videos;
  const video = useCallback((id: number) => latestVideos.current.find((v) => v.id === id), []);

  const apply = useCallback<FilmTools['apply']>(
    (label, change, options = {}) => {
      desk.apply(
        label,
        (f) => {
          const next = change(f);
          return next && followCuts(f, keepTitlesInside(next), video);
        },
        options.join ?? false,
      );
    },
    [desk, video],
  );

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
        const start = track ? startIn(track, long) : 0;
        return { ...f, music: { file, start, volume: f.music?.volume ?? 0, shape: PLAIN } };
      });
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
        if (file && part !== undefined) {
          wanted.current.delete(job.id);
          void useTrack(file, part);
        }
        else void refreshShelf();
        say({ text: 'Nová hudba je hotová.' });
      }
      if (job.kind === 'Sounds' && !running(job)) void refreshSounds().catch(() => undefined);
      if (job.kind === 'Sounds' && job.state === 'Done') {
        const some = job.completion?.warning ? ' Niektoré sa nepodarili, skús ich znova.' : '';
        say({ text: `Zvuky sú vo filme na svojom mieste.${some}` });
      }
      if (job.state === 'Failed') say({ text: troubleText(job.error?.code ?? 'internal'), tone: 'warn' });
    });
  }, [engine, desk, refreshShelf, refreshSounds, refreshIdeas, apply, video]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => say(null), notice.action ? 14_000 : 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  const select = useCallback<FilmTools['select']>(
    (id, how = 'only') => {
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
    [desk],
  );

  const tools = useMemo<FilmTools>(() => {
    const here = [...film.clips, ...film.titles, ...film.sounds].map((c) => c.id);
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
      if (ids.length > 0) mark(ids);
    };
    const step = (n: number) =>
      void desk.history(n).catch((error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' }));
    return {
      engine,
      film,
      videos,
      missing,
      shots,
      analysing: footage.pending,
      tracks: shelf?.tracks ?? [],
      templates: shelf?.templates ?? [],
      ready: shelf?.ready ?? [],
      hiddenReady: shelf?.hidden ?? 0,
      shelfReady: shelf !== null,
      clock,
      length,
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
      undo: () => step(-1),
      redo: () => step(1),
      canUndo: canUndo || !desk.saved,
      canRedo,
      revision,
      saved: desk.saved,
      desk,
      part,
      openPart,
      touchedByAi: desk.touched,
      rate: (id, rating) => {
        setFootage((f) => ({ ...f, shots: f.shots.map((s) => (s.id === id ? { ...s, rating } : s)) }));
        engine.rateShot(id, rating).catch((error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' }));
      },
      jobs,
      refreshShelf,
      useWhenMade: (job, part) => {
        wanted.current.set(job, part);
      },
      sounds,
      accents,
      refreshSounds,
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
    engine, film, videos, missing, shots, part, footage.pending, shelf, clock, length, video, marked, select, copied, apply,
    canUndo, canRedo, revision, desk, desk.version, setFootage, jobs, refreshShelf, notice, sounds, accents, refreshSounds, ideas, refreshIdeas, mix,
  ]);
  return <Context.Provider value={tools}>{children}</Context.Provider>;
}
