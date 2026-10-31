// Instant CSS versions of the transitions, used by the live preview while two
// clips overlap. `p` runs from 0 (only the outgoing clip) to 1 (only the
// incoming clip). The export always uses the exact FFmpeg xfade of the same
// name; these are close approximations so changes show up immediately.
import type { TransitionKind } from '../bindings.ts';

export interface TransitionFrame {
  /** Style for the outgoing (earlier) clip. */
  out: Record<string, string | number>;
  /** Style for the incoming (later) clip, drawn on top. */
  incoming: Record<string, string | number>;
  /** Backdrop colour shown behind both clips, if the transition needs one. */
  backdrop: string | null;
}

const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function transitionFrame(kind: TransitionKind, progress: number): TransitionFrame {
  const p = clamp01(progress);
  const q = 1 - p;
  const none = {};
  switch (kind) {
    case 'wipeleft':
      return { out: none, incoming: { clipPath: `inset(0 0 0 ${pct(q)})` }, backdrop: null };
    case 'wiperight':
      return { out: none, incoming: { clipPath: `inset(0 ${pct(q)} 0 0)` }, backdrop: null };
    case 'wipeup':
      return { out: none, incoming: { clipPath: `inset(${pct(q)} 0 0 0)` }, backdrop: null };
    case 'wipedown':
      return { out: none, incoming: { clipPath: `inset(0 0 ${pct(q)} 0)` }, backdrop: null };
    case 'slideleft':
      return { out: { transform: `translateX(${pct(-p)})` }, incoming: { transform: `translateX(${pct(q)})` }, backdrop: null };
    case 'slideright':
      return { out: { transform: `translateX(${pct(p)})` }, incoming: { transform: `translateX(${pct(-q)})` }, backdrop: null };
    case 'slideup':
      return { out: { transform: `translateY(${pct(-p)})` }, incoming: { transform: `translateY(${pct(q)})` }, backdrop: null };
    case 'slidedown':
      return { out: { transform: `translateY(${pct(p)})` }, incoming: { transform: `translateY(${pct(-q)})` }, backdrop: null };
    case 'fadeblack':
    case 'fadewhite':
      return {
        out: { opacity: clamp01(1 - 2 * p) },
        incoming: { opacity: clamp01(2 * p - 1) },
        backdrop: kind === 'fadeblack' ? '#000' : '#fff',
      };
    case 'circleopen':
      return { out: none, incoming: { clipPath: `circle(${(p * 75).toFixed(2)}% at 50% 50%)` }, backdrop: null };
    case 'circleclose':
      return { out: { clipPath: `circle(${(q * 75).toFixed(2)}% at 50% 50%)`, zIndex: 2 }, incoming: { zIndex: 1 }, backdrop: null };
    case 'radial': {
      const mask = `conic-gradient(from 0deg at 50% 50%, #000 ${(p * 360).toFixed(1)}deg, transparent 0)`;
      return { out: none, incoming: { maskImage: mask, WebkitMaskImage: mask }, backdrop: null };
    }
    case 'zoomin':
      return { out: { transform: `scale(${(1 + p * 0.6).toFixed(3)})`, opacity: clamp01(1 - p) }, incoming: none, backdrop: null };
    case 'pixelize':
      return {
        out: { opacity: clamp01(1 - p), filter: `blur(${(Math.sin(p * Math.PI) * 8).toFixed(1)}px)` },
        incoming: { filter: `blur(${(Math.sin(p * Math.PI) * 8).toFixed(1)}px)` },
        backdrop: null,
      };
    case 'smoothleft':
    case 'smoothright': {
      const dir = kind === 'smoothleft' ? 'to left' : 'to right';
      const edge = p * 130;
      const mask = `linear-gradient(${dir}, #000 ${Math.max(0, edge - 30).toFixed(1)}%, transparent ${edge.toFixed(1)}%)`;
      return { out: none, incoming: { maskImage: mask, WebkitMaskImage: mask }, backdrop: null };
    }
    case 'fade':
    case 'dissolve':
    default:
      return { out: none, incoming: { opacity: p }, backdrop: null };
  }
}
