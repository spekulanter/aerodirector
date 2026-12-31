import { closerOf } from '../player/effects.ts';
import { Blend, Gauge, Move, Palette, Sparkles, ZoomIn, ZoomOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { speedAt } from '../film/model.ts';
import type { Clip, ClipPart, Rate } from '../film/model.ts';
import { effects, motionName, rampName, transitions } from '../i18n/sk.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { secondsText } from '../player/clock.ts';

interface Mark {
  /** Where it is changed. */
  part: ClipPart;
  what: string;
  text: string;
  icon: ReactNode;
}

const sameColours = (clip: Clip) =>
  clip.look === 'none' && (Object.keys(NO_ADJUST) as (keyof typeof NO_ADJUST)[]).every((key) => clip.adjust[key] === NO_ADJUST[key]);

function motionIcon(clip: Clip) {
  const to = closerOf(clip.motion);
  if (to) return to.way === 'out' ? <ZoomOut /> : <ZoomIn />;
  if (clip.motion === 'push_in' || clip.motion === 'snap_in') return <ZoomIn />;
  return clip.motion === 'pull_out' ? <ZoomOut /> : <Move />;
}

/** Everything done to a clip, in the order it is seen. */
function marksOf(clip: Clip): Mark[] {
  const marks: Mark[] = [];
  if (clip.transitionFrames > 0) {
    marks.push({ part: 'cut', what: 'Prechod', text: transitions[clip.transition], icon: <Blend /> });
  }
  if (clip.percent !== 100 || clip.ramp !== 'none') {
    const parts = [clip.percent !== 100 && `${clip.percent} %`, clip.ramp !== 'none' && rampName(clip.ramp)];
    marks.push({ part: 'clip', what: 'Rýchlosť', text: parts.filter(Boolean).join(', '), icon: <Gauge /> });
  }
  if (clip.motion !== 'none') marks.push({ part: 'clip', what: 'Pohyb obrazu', text: motionName(clip.motion), icon: motionIcon(clip) });
  if (clip.effect !== 'none') marks.push({ part: 'clip', what: 'Efekt', text: effects[clip.effect], icon: <Sparkles /> });
  if (!sameColours(clip)) marks.push({ part: 'colour', what: 'Farby', text: 'Vlastné farby', icon: <Palette /> });
  return marks;
}

/** What a screen reader hears about the clip. */
export const marksText = (clip: Clip) => marksOf(clip).map((m) => `, ${m.what.toLowerCase()} ${m.text}`).join('');

const ICON = 22;
/** Room for the length of the clip and for a letter of a mark, in pixels. */
const TIME = 38;
const LETTER = 6.6;

/** The bottom line of a clip: how long it takes and what is done to it. As
 * many names as there is room for; the others are only icons. */
export function ClipMarks({ clip, frames, wide, rate, onOpen }: { clip: Clip; frames: number; wide: number; rate: Rate; onOpen: (part: ClipPart) => void }) {
  const marks = marksOf(clip);
  let room = wide - 16 - TIME - marks.length * ICON;
  const timed = marks.length === 0 || room >= 0;
  const named = marks.map((m) => {
    const needs = 8 + m.text.length * LETTER;
    if (needs > room) return false;
    room -= needs;
    return true;
  });
  return (
    <span className="clip-about">
      {timed && <span>{secondsText(frames, rate)}</span>}
      {marks.map((m, i) => (
        <span key={m.what} className="clip-mark" title={`${m.what}: ${m.text}`} onClick={() => onOpen(m.part)}>
          {m.icon}
          {named[i] && m.text}
        </span>
      ))}
    </span>
  );
}

const STEPS = 48;

/** How fast the clip runs from its start to its end; the line lies in the
 * middle where it runs at its usual speed. */
export function SpeedCurve({ clip }: { clip: Clip }) {
  if (clip.ramp === 'none') return null;
  const usual = clip.percent / 100;
  const height = (i: number) => {
    const speed = speedAt(clip, (i / STEPS) * clip.frames) / usual;
    return Math.round((1 - Math.min(1, speed / 2)) * 1000) / 10;
  };
  const line = Array.from({ length: STEPS + 1 }, (_, i) => `${((i * 100) / STEPS).toFixed(1)},${height(i)}`).join(' ');
  return (
    <svg className="speed-curve" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`0,100 ${line} 100,100`} />
      <polyline points={line} />
    </svg>
  );
}
