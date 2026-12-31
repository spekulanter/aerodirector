// Dragging things of the library into the film. Windows gives the window
// either files from outside or its own drag and drop, never both, so they
// follow the pointer.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { PointerEvent as Press, RefObject } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Thing } from '../film/trial.ts';

interface Dragged {
  thing: Thing;
  x: number;
  y: number;
  /** It can be let go here. */
  over: boolean;
}

interface Zone {
  element: RefObject<HTMLElement | null>;
  over: (x: number, thing: Thing) => void;
  leave: () => void;
  drop: (x: number, thing: Thing) => void;
}

let dragged: Dragged | null = null;
const listeners = new Set<() => void>();
const zones = new Set<Zone>();
const tell = () => listeners.forEach((l) => l());

const zoneAt = (x: number, y: number) =>
  [...zones].find((zone) => {
    const box = zone.element.current?.getBoundingClientRect();
    return box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  });

/** The button a drag began on is not clicked when it ends there again. */
function swallowClick() {
  const swallow = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, true));
}

function carry(e: Press, thing: Thing) {
  if (e.button !== 0) return;
  const { clientX, clientY } = e;
  let over: Zone | undefined;
  const go = (m: PointerEvent) => {
    if (!dragged && Math.hypot(m.clientX - clientX, m.clientY - clientY) < 6) return;
    const zone = zoneAt(m.clientX, m.clientY);
    dragged = { thing, x: m.clientX, y: m.clientY, over: zone !== undefined };
    if (over !== zone) over?.leave();
    over = zone;
    over?.over(m.clientX, thing);
    tell();
  };
  const stop = (m: PointerEvent) => {
    window.removeEventListener('pointermove', go);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    if (!dragged) return;
    dragged = null;
    swallowClick();
    over?.leave();
    if (m.type === 'pointerup') over?.drop(m.clientX, thing);
    tell();
  };
  window.addEventListener('pointermove', go);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

/** What makes a button of the library one of its things: a click shows it in
 * the big player and changes nothing, a drag puts it into the film. */
export function useThing() {
  const { trial, tryOut } = useFilm();
  return (thing: Thing) => ({
    'data-thing': trial?.thing.key === thing.key ? 'shown' : '',
    onPointerDown: (e: Press) => carry(e, thing),
    onClick: () => void tryOut(thing),
  });
}

/** The element takes things; `x` is where the pointer is in the window. */
export function useDropZone(element: RefObject<HTMLElement | null>, zone: Omit<Zone, 'element'>) {
  const latest = useRef(zone);
  latest.current = zone;
  useEffect(() => {
    const own: Zone = {
      element,
      over: (x, thing) => latest.current.over(x, thing),
      leave: () => latest.current.leave(),
      drop: (x, thing) => latest.current.drop(x, thing),
    };
    zones.add(own);
    return () => {
      zones.delete(own);
    };
  }, [element]);
}

/** What travels with the pointer. */
export function DraggedThing() {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => dragged,
  );
  if (!now) return null;
  const { thing, x, y, over } = now;
  return (
    <div className={`dragged ${thing.picture ? '' : 'words'} ${over ? 'over' : ''}`} style={{ transform: `translate(${x + 10}px, ${y + 10}px)` }}>
      {thing.picture ? <img src={thing.picture} alt="" /> : thing.name}
    </div>
  );
}

/** Follow the pointer until it is let go. */
export function follow(go: (e: PointerEvent) => void, stop: (e: PointerEvent) => void) {
  const end = (e: PointerEvent) => {
    window.removeEventListener('pointermove', go);
    window.removeEventListener('pointerup', end);
    stop(e);
  };
  window.addEventListener('pointermove', go);
  window.addEventListener('pointerup', end);
}
