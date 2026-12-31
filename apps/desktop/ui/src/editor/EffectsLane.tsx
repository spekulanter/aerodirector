// The effects of clips on the timeline: each lies over the part of its clip in
// which it is seen, and can be made shorter, longer or moved inside it.

import { useState } from 'react';
import type { KeyboardEvent, PointerEvent as Press } from 'react';
import { change, effectSpan, SHORTEST_EFFECT, stretchEffect } from '../film/edit.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Clip } from '../film/model.ts';
import { effects } from '../i18n/sk.ts';
import { secondsText } from '../player/clock.ts';
import { hasPart, softFrames } from '../player/effects.ts';
import { follow } from '../ui/drag.tsx';
import type { Ruler } from './SoundLanes.tsx';

type Grip = 'all' | 'start' | 'end';

/** `clips` are placed as they are drawn now, also while one is being trimmed. */
export function EffectsLane({ ruler, clips }: { ruler: Ruler; clips: { clip: Clip; at: number }[] }) {
  const { film, clock, marked, select, apply, openPart, touchedByAi } = useFilm();
  const [drag, setDrag] = useState<{ id: string; span: [number, number] } | null>(null);
  const { scale, pulled } = ruler;

  const press = (e: Press, clip: Clip, at: number, grip: Grip) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    select(clip.id);
    openPart('clip');
    const [from, to] = effectSpan(clip);
    const x = e.clientX;
    let span: [number, number] = [from, to];
    follow(
      (m) => {
        if (span[0] === from && span[1] === to && Math.abs(m.clientX - x) < 4) return;
        const edge = grip === 'end' ? to : from;
        const wanted = pulled(at + edge + (m.clientX - x) / scale) - at;
        if (grip === 'start') span = [Math.max(0, Math.min(to - SHORTEST_EFFECT, wanted)), to];
        else if (grip === 'end') span = [from, Math.min(clip.frames, Math.max(from + SHORTEST_EFFECT, wanted))];
        else {
          const start = Math.max(0, Math.min(clip.frames - (to - from), wanted));
          span = [start, start + to - from];
        }
        setDrag({ id: clip.id, span });
        clock.pause();
        clock.seek(at + (grip === 'end' ? span[1] - 1 : span[0]));
      },
      () => {
        setDrag(null);
        const [start, end] = span;
        if (start !== from || end !== to) {
          apply(grip === 'all' ? 'Posunúť efekt' : 'Trvanie efektu', (f) => stretchEffect(f, clip.id, start, end));
        }
        // Show the effect with all of its strength.
        if (clock.frame < at + start + softFrames(end - start, film.rate) || clock.frame >= at + end - softFrames(end - start, film.rate)) {
          clock.pause();
          clock.seek(at + Math.floor((start + end) / 2));
        }
      },
    );
  };
  const keys = (e: KeyboardEvent, clip: Clip, at: number) => {
    if (e.key === 'Enter') {
      select(clip.id);
      openPart('clip');
      clock.seek(at + Math.floor((effectSpan(clip)[0] + effectSpan(clip)[1]) / 2));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      // The effect goes, its clip stays.
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      apply('Odstrániť efekt', (f) => change(f, clip.id, { effect: 'none' }));
    }
  };

  return (
    <div className="lane effects-lane">
      {clips
        .filter(({ clip }) => hasPart(clip.effect))
        .map(({ clip, at }) => {
          const held = drag?.id === clip.id;
          const [from, to] = held ? drag.span : effectSpan(clip);
          const name = effects[clip.effect];
          const long = secondsText(to - from, film.rate);
          return (
            <div
              key={clip.id}
              role="button"
              tabIndex={0}
              aria-label={`Efekt: ${name}, ${long}`}
              className={`effect-block ${marked.includes(clip.id) ? 'chosen' : ''} ${touchedByAi.has(clip.id) ? 'by-ai' : ''}`}
              style={{ left: (at + from) * scale, width: Math.max(6, (to - from) * scale - 2) }}
              title={`${name}, ${long}. Ťahaním za kraj zmeníš, ako dlho trvá.`}
              onPointerDown={(e) => press(e, clip, at, 'all')}
              onKeyDown={(e) => keys(e, clip, at)}
            >
              <i className="edge start" onPointerDown={(e) => press(e, clip, at, 'start')} />
              {name}
              {(held || clip.effectPart) && <small>{long}</small>}
              <i className="edge end" onPointerDown={(e) => press(e, clip, at, 'end')} />
            </div>
          );
        })}
    </div>
  );
}
