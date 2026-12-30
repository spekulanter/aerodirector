// Fetching the videos of ready-made openings: one at a time, while the person
// goes on working.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { codeOf, EngineError } from './engine.ts';
import type { Engine, ReadyFetch } from './engine.ts';

const LOOK_EVERY = 400;
const QUIET: ReadyFetch = { now: null, done: 0, bytes: 0, waiting: [], trouble: null };

const atWork = (f: ReadyFetch) => f.now !== null || (f.waiting.length > 0 && f.trouble === null);
const isIn = (f: ReadyFetch, key: string) => f.now === key || f.waiting.includes(key);

export interface Fetching extends ReadyFetch {
  /** Fetch these after those that wait already; with none, go on. */
  more: (keys: string[]) => Promise<void>;
  /** Fetch one and wait for it. Fails with the reason when it does not come. */
  wait: (key: string) => Promise<void>;
  stop: () => void;
}

export function useFetching(engine: Engine, came: () => Promise<void>, onTrouble: (code: string) => void): Fetching {
  const [state, setState] = useState(QUIET);
  const now = useRef(state);
  const latest = useRef({ came, onTrouble });
  latest.current = { came, onTrouble };

  const see = useCallback((next: ReadyFetch) => {
    const before = now.current;
    now.current = next;
    setState(next);
    const ended = [before.now, ...before.waiting].some((key) => key !== null && !isIn(next, key));
    return ended ? latest.current.came() : Promise.resolve();
  }, []);

  useEffect(() => {
    engine.readyFetching().then(see, () => undefined);
  }, [engine, see]);

  const busy = atWork(state);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void engine.readyFetching().then(see, () => undefined), LOOK_EVERY);
    return () => window.clearInterval(timer);
  }, [busy, engine, see]);

  const more = useCallback(
    async (keys: string[]) => {
      try {
        await see(await engine.fetchReady(keys));
      } catch (error) {
        latest.current.onTrouble(codeOf(error));
      }
    },
    [engine, see],
  );
  const wait = useCallback(
    async (key: string) => {
      await see(await engine.fetchReady([key]));
      while (isIn(now.current, key)) {
        if (now.current.trouble) throw new EngineError(now.current.trouble, key);
        await new Promise((then) => window.setTimeout(then, LOOK_EVERY));
        await see(await engine.readyFetching());
      }
    },
    [engine, see],
  );
  const stop = useCallback(() => void engine.stopFetching().then(see, () => undefined), [engine, see]);
  return useMemo(() => ({ ...state, more, wait, stop }), [state, more, wait, stop]);
}
