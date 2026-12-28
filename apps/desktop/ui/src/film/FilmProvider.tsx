import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useState } from 'react';
import type { ReactNode } from 'react';
import { Clock } from '../player/clock.ts';
import { filmFrames } from './model.ts';
import type { Film, Shot, Template, Track, Video } from './model.ts';
import type { Loaded } from './fromEngine.ts';

/** Who made a change: the person or the AI director. */
export type By = 'person' | 'ai';

interface Step {
  /** Grows with every change, never used twice. */
  id: number;
  film: Film;
  label: string;
  by: By;
}

interface History {
  past: Step[];
  now: Step;
  future: Step[];
  last: number;
}

type Action =
  | { do: 'apply'; label: string; by: By; change: (film: Film) => Film | null; join?: string }
  | { do: 'undo' }
  | { do: 'redo' }
  | { do: 'back'; to: number };

function reduce(state: History, action: Action): History {
  if (action.do === 'undo') {
    const before = state.past.at(-1);
    return before ? { ...state, past: state.past.slice(0, -1), now: before, future: [state.now, ...state.future] } : state;
  }
  if (action.do === 'redo') {
    const [next, ...future] = state.future;
    return next ? { ...state, past: [...state.past, state.now], now: next, future } : state;
  }
  if (action.do === 'back') {
    let at = state;
    while (at.now.id !== action.to && at.past.length > 0) at = reduce(at, { do: 'undo' });
    return at;
  }
  const film = action.change(state.now.film);
  if (!film || film === state.now.film) return state;
  const step = { id: state.last + 1, film, label: action.label, by: action.by };
  // One drag of a slider or an edge is one step to take back.
  if (action.join && state.now.label === action.join) return { ...state, now: step, future: [], last: step.id };
  return { past: [...state.past.slice(-199), state.now], now: step, future: [], last: step.id };
}

export interface FilmTools {
  film: Film;
  videos: Video[];
  shots: Shot[];
  tracks: Track[];
  templates: Template[];
  clock: Clock;
  length: number;
  video: (id: number) => Video | undefined;
  shot: (id: string | null) => Shot | undefined;
  selected: string | null;
  select: (id: string | null) => void;
  apply: (label: string, change: (film: Film) => Film | null, options?: { by?: By; join?: boolean }) => void;
  undo: () => void;
  redo: () => void;
  /** Take back everything after this step. */
  backTo: (step: number) => void;
  /** The step the film is at. */
  step: number;
  canUndo: boolean;
  canRedo: boolean;
  /** Clips the AI made or changed in its last step. */
  touchedByAi: Set<string>;
  rate: (shot: string, stars: number) => void;
  note: (notes: Pick<Shot, 'id' | 'rating' | 'role' | 'subject'>[]) => void;
}

const Context = createContext<FilmTools | null>(null);

export function useFilm(): FilmTools {
  const tools = useContext(Context);
  if (!tools) throw new Error('useFilm needs a FilmProvider');
  return tools;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function FilmProvider({ loaded, children }: { loaded: Loaded; children: ReactNode }) {
  const [history, send] = useReducer(reduce, {
    past: [],
    now: { id: 0, film: loaded.film, label: '', by: 'ai' as const },
    future: [],
    last: 0,
  });
  const [shots, setShots] = useState(loaded.shots);
  const [selected, select] = useState<string | null>(null);
  const [clock] = useState(() => new Clock());
  const { film } = history.now;
  const length = filmFrames(film);

  useEffect(() => {
    clock.setFilm(film.rate, length);
  }, [clock, film.rate, length]);
  useEffect(() => () => clock.pause(), [clock]);

  const touchedByAi = useMemo(() => {
    if (history.now.by !== 'ai') return new Set<string>();
    const before = history.past.at(-1)?.film;
    const old = new Map([...(before?.clips ?? []), ...(before?.titles ?? [])].map((c) => [c.id, c]));
    return new Set(
      [...film.clips, ...film.titles].filter((c) => before && !same(old.get(c.id), c)).map((c) => c.id),
    );
  }, [history, film]);

  const apply = useCallback<FilmTools['apply']>((label, change, options = {}) => {
    send({
      do: 'apply',
      label,
      by: options.by ?? 'person',
      change,
      ...(options.join ? { join: label } : {}),
    });
  }, []);

  // The player keeps its open videos for as long as this function lives.
  const video = useCallback((id: number) => loaded.videos.find((v) => v.id === id), [loaded]);

  const note = useCallback<FilmTools['note']>((notes) => {
    setShots((all) =>
      all.map((s) => {
        const found = notes.find((n) => n.id === s.id);
        return found ? { ...s, ...found } : s;
      }),
    );
  }, []);

  const tools = useMemo<FilmTools>(
    () => ({
      film,
      videos: loaded.videos,
      shots,
      tracks: loaded.tracks,
      templates: loaded.templates,
      clock,
      length,
      video,
      shot: (id) => shots.find((s) => s.id === id),
      selected: [...film.clips, ...film.titles].some((c) => c.id === selected) ? selected : null,
      select,
      apply,
      undo: () => send({ do: 'undo' }),
      redo: () => send({ do: 'redo' }),
      backTo: (to) => send({ do: 'back', to }),
      step: history.now.id,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      touchedByAi,
      rate: (id, rating) => setShots((all) => all.map((s) => (s.id === id ? { ...s, rating } : s))),
      note,
    }),
    [film, loaded, shots, clock, length, selected, apply, history, touchedByAi, note, video],
  );
  return <Context.Provider value={tools}>{children}</Context.Provider>;
}
