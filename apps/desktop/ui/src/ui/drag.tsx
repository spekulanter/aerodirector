// Dragging a shot into the film. Windows gives the window either files from
// outside or its own drag and drop, never both, so shots follow the pointer.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { PointerEvent as Press, RefObject } from 'react';

interface Dragged {
  shot: string;
  picture: string | undefined;
  x: number;
  y: number;
}

interface Zone {
  element: RefObject<HTMLElement | null>;
  over: (x: number) => void;
  leave: () => void;
  drop: (shot: string, x: number) => void;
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

export function dragShot(e: Press, shot: string, picture: string | undefined) {
  if (e.button !== 0) return;
  const { clientX, clientY } = e;
  let over: Zone | undefined;
  const go = (m: PointerEvent) => {
    if (!dragged && Math.hypot(m.clientX - clientX, m.clientY - clientY) < 6) return;
    dragged = { shot, picture, x: m.clientX, y: m.clientY };
    const zone = zoneAt(m.clientX, m.clientY);
    if (over !== zone) over?.leave();
    over = zone;
    over?.over(m.clientX);
    tell();
  };
  const stop = (m: PointerEvent) => {
    window.removeEventListener('pointermove', go);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    if (!dragged) return;
    dragged = null;
    over?.leave();
    if (m.type === 'pointerup') over?.drop(shot, m.clientX);
    tell();
  };
  window.addEventListener('pointermove', go);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

/** The element takes shots; `x` is where the pointer is in the window. */
export function useShotZone(element: RefObject<HTMLElement | null>, zone: Omit<Zone, 'element'>) {
  const latest = useRef(zone);
  latest.current = zone;
  useEffect(() => {
    const own: Zone = {
      element,
      over: (x) => latest.current.over(x),
      leave: () => latest.current.leave(),
      drop: (shot, x) => latest.current.drop(shot, x),
    };
    zones.add(own);
    return () => {
      zones.delete(own);
    };
  }, [element]);
}

/** The picture that travels with the pointer. */
export function DraggedShot() {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => dragged,
  );
  if (!now) return null;
  return (
    <div className="dragged" style={{ transform: `translate(${now.x + 10}px, ${now.y + 10}px)` }}>
      {now.picture && <img src={now.picture} alt="" />}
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
