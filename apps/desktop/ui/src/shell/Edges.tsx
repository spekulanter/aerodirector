// The edges between the parts of the screen. A person pulls them to give one
// part more room; each mode remembers its own sizes.

import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as Press } from 'react';
import { follow } from '../ui/drag.tsx';
import type { Mode } from './TopBar.tsx';

type Part = 'left' | 'right' | 'bottom';
type Sizes = Record<Mode, Partial<Record<Part, number | undefined>>>;

/** `undefined` is the size it has without anybody's wish. */
const sized = (all: Sizes, mode: Mode, part: Part, size: number | undefined): Sizes => ({ ...all, [mode]: { ...all[mode], [part]: size } });

const PARTS: { part: Part; name: string; more: string; less: string }[] = [
  { part: 'left', name: 'Šírka ľavej časti', more: 'ArrowRight', less: 'ArrowLeft' },
  { part: 'right', name: 'Šírka pravej časti', more: 'ArrowLeft', less: 'ArrowRight' },
  { part: 'bottom', name: 'Výška spodnej časti', more: 'ArrowUp', less: 'ArrowDown' },
];
const KEY = 'aerodirector.sizes';
const STEP = 16;

function kept(): Sizes {
  const usual: Sizes = { quick: {}, studio: {} };
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Sizes> | null;
    const clean = (sizes: Sizes[Mode] | undefined) =>
      Object.fromEntries(PARTS.map(({ part }) => [part, sizes?.[part]]).filter(([, size]) => Number.isFinite(size)));
    return { quick: clean(found?.quick), studio: clean(found?.studio) };
  } catch {
    return usual;
  }
}

/** How large a part really is; the look keeps it within what fits. */
function sizeOf(room: Element, part: Part): number {
  const { gridTemplateColumns, gridTemplateRows } = getComputedStyle(room);
  const tracks = (part === 'bottom' ? gridTemplateRows : gridTemplateColumns).split(' ').map(parseFloat);
  return Math.round((part === 'left' ? tracks[0] : tracks.at(-1)) || 0);
}

export function Edges({ mode }: { mode: Mode }) {
  const [sizes, setSizes] = useState(kept);
  const [held, setHeld] = useState<Part | null>(null);
  const first = useRef<HTMLDivElement>(null);
  const room = () => first.current!.parentElement!;

  useLayoutEffect(() => {
    for (const { part } of PARTS) {
      const size = sizes[mode][part];
      if (size === undefined) room().style.removeProperty(`--${part}`);
      else room().style.setProperty(`--${part}`, `${size}px`);
    }
  }, [sizes, mode]);

  const set = (part: Part, size: number | undefined) => setSizes((all) => sized(all, mode, part, size));
  const keep = (part: Part, size: number | undefined) => {
    set(part, size);
    try {
      localStorage.setItem(KEY, JSON.stringify(sized(kept(), mode, part, size)));
    } catch {
      // It stays until the app is closed.
    }
  };

  const pull = (e: Press, part: Part) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const from = sizeOf(room(), part);
    const { clientX, clientY } = e;
    const wanted = (m: PointerEvent) =>
      from + (part === 'left' ? m.clientX - clientX : part === 'right' ? clientX - m.clientX : clientY - m.clientY);
    let moved = false;
    setHeld(part);
    follow(
      (m) => {
        moved ||= Math.abs(wanted(m) - from) > 2;
        if (moved) set(part, wanted(m));
      },
      () => {
        setHeld(null);
        // What it came to, so that the next pull starts at once.
        if (moved) keep(part, sizeOf(room(), part));
      },
    );
  };
  const press = (e: KeyboardEvent, part: Part, more: string, less: string) => {
    if (e.key !== more && e.key !== less) return;
    e.preventDefault();
    e.stopPropagation();
    keep(part, sizeOf(room(), part) + (e.key === more ? STEP : -STEP));
  };

  return PARTS.map(({ part, name, more, less }, i) => (
    <div
      key={part}
      ref={i === 0 ? first : undefined}
      role="separator"
      aria-orientation={part === 'bottom' ? 'horizontal' : 'vertical'}
      aria-label={name}
      aria-valuenow={sizes[mode][part]}
      tabIndex={0}
      title="Potiahni a zmeň veľkosť. Dvojklik vráti pôvodnú."
      className={`sizer ${part} ${held === part ? 'held' : ''}`}
      data-help={part === 'bottom' ? 'edges' : undefined}
      onPointerDown={(e) => pull(e, part)}
      onDoubleClick={() => keep(part, undefined)}
      onKeyDown={(e) => press(e, part, more, less)}
    />
  ));
}
