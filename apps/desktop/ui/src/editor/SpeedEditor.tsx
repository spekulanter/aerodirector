// How fast a clip runs from its start to its end. A ready-made course, or a
// line drawn by hand.

import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as Press } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { isOwnRamp, placed, RAMPS, speedAt, speedsOf } from '../film/model.ts';
import type { Clip, Ramp, ReadyRamp } from '../film/model.ts';
import { ramps } from '../i18n/sk.ts';
import { useFrame } from '../player/clock.ts';
import { follow } from '../ui/drag.tsx';
import { Button, Field, Pick } from '../ui/parts.tsx';

const POINTS = 9;
const LEAST = 5;
const MOST = 100;

/** Any course as nine heights, to go on from. */
export function drawn(ramp: Ramp): number[] {
  if (isOwnRamp(ramp)) return [...ramp.own];
  const speeds = speedsOf(ramp);
  if (speeds.length < 2) return Array.from({ length: POINTS }, () => 50);
  const top = Math.max(...speeds);
  return Array.from({ length: POINTS }, (_, i) => {
    const at = (i / (POINTS - 1)) * (speeds.length - 1);
    const n = Math.min(speeds.length - 2, Math.floor(at));
    const speed = speeds[n]! + (speeds[n + 1]! - speeds[n]!) * (at - n);
    return Math.round((speed / top) * 90);
  });
}

const percentText = (percent: number) => `${Math.round(percent)} %`;

export function SpeedEditor({ clip, least, onChange }: { clip: Clip; least: number; onChange: (ramp: Ramp) => void }) {
  const { film, clock } = useFilm();
  const frame = useFrame(clock);
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const { ramp } = clip;
  const own = isOwnRamp(ramp);
  const heights = drawn(ramp);
  const at = placed(film).find((p) => p.clip.id === clip.id)?.at ?? 0;
  const here = (frame - at) / Math.max(1, clip.frames);

  const put = (index: number, value: number) => {
    const next = [...heights];
    next[index] = Math.round(Math.min(MOST, Math.max(LEAST, value)));
    onChange({ own: next });
  };
  const press = (e: Press, index: number) => {
    e.preventDefault();
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).focus();
    const { top, height } = box.current!.getBoundingClientRect();
    setHeld(index);
    follow(
      (m) => put(index, (1 - (m.clientY - top) / height) * MOST),
      () => setHeld(null),
    );
  };
  const keys = (e: KeyboardEvent, index: number) => {
    const by = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5 }[e.key];
    if (!by) return;
    e.preventDefault();
    put(index, heights[index]! + by);
  };
  const speed = (index: number) => speedAt(clip, (index / (POINTS - 1)) * clip.frames) * 100;
  const line = heights.map((h, i) => `${(i / (POINTS - 1)) * 100},${100 - h}`).join(' ');
  const slowest = Math.min(...heights.map((_, i) => speed(i)));

  return (
    <>
      <Pick
        label="Priebeh rýchlosti"
        value={own ? 'own' : ramp}
        options={[...RAMPS.map((value) => ({ value: value as ReadyRamp | 'own', text: ramps[value] })), { value: 'own' as const, text: 'Vlastná krivka' }]}
        onChange={(value) => onChange(value === 'own' ? { own: drawn(ramp) } : value)}
      />
      {own ? (
        <Field label="Krivka rýchlosti">
          <div className="speed-editor" ref={box}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polygon points={`0,100 ${line} 100,100`} />
              <polyline points={line} />
            </svg>
            {here >= 0 && here < 1 && <i style={{ left: `${here * 100}%` }} />}
            {heights.map((h, i) => (
              <button
                key={i}
                type="button"
                role="slider"
                aria-label={`Rýchlosť v bode ${i + 1} z ${POINTS}`}
                aria-orientation="vertical"
                aria-valuemin={LEAST}
                aria-valuemax={MOST}
                aria-valuenow={h}
                aria-valuetext={percentText(speed(i))}
                className={held === i ? 'held' : ''}
                style={{ left: `${(i / (POINTS - 1)) * 100}%`, bottom: `${h}%` }}
                onPointerDown={(e) => press(e, i)}
                onKeyDown={(e) => keys(e, i)}
              >
                <b>{percentText(speed(i))}</b>
              </button>
            ))}
          </div>
          <p className="hint">Hore je záber rýchlejší, dole pomalší. Dĺžka záberu sa nemení.</p>
          {slowest < least && <p className="hint warn">V najpomalšom mieste je {percentText(slowest)}. Pod {least} % sa obraz trhá.</p>}
        </Field>
      ) : (
        ramp !== 'freeze' && (
          <Button tone="quiet" onClick={() => onChange({ own: drawn(ramp) })}>
            Nakresliť vlastnú krivku
          </Button>
        )
      )}
    </>
  );
}
