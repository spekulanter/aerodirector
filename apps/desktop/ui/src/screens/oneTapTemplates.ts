// One Tap templates: a named bundle of the choices a person would otherwise
// make by hand (style, length, audio fade, look and transitions). Choosing one
// fills the form; every value stays editable and the result is an ordinary
// editable timeline, never a black-box video.
import type { CreativeLook, OneTapBookendFade, OneTapStyle, TransitionKind } from '../bindings.ts';

export interface OneTapTemplate {
  id: string;
  name: string;
  blurb: string;
  style: OneTapStyle;
  seconds: number;
  bookendFade: OneTapBookendFade;
  look: CreativeLook;
  /** Transition between clips, or null for hard cuts. */
  transition: { kind: TransitionKind; frames: number } | null;
}

export const ONE_TAP_TEMPLATES: readonly OneTapTemplate[] = [
  {
    id: 'cinematic-reveal',
    name: 'Cinematic reveal',
    blurb: 'Long, calm shots, warm grade, soft dissolves.',
    style: 'Cinematic',
    seconds: 60,
    bookendFade: 'Normal',
    look: 'warm_cinematic',
    transition: { kind: 'fade', frames: 30 },
  },
  {
    id: 'highlight-reel',
    name: 'Highlight reel',
    blurb: 'Quick best moments with punchy colour and zooms.',
    style: 'Highlight',
    seconds: 30,
    bookendFade: 'Short',
    look: 'vivid',
    transition: { kind: 'zoomin', frames: 12 },
  },
  {
    id: 'golden-hour',
    name: 'Golden hour',
    blurb: 'Warm evening light, slow dip transitions.',
    style: 'Cinematic',
    seconds: 60,
    bookendFade: 'Long',
    look: 'golden_hour',
    transition: { kind: 'fadeblack', frames: 24 },
  },
  {
    id: 'moody-short',
    name: 'Moody short',
    blurb: 'Dark, desaturated, dramatic.',
    style: 'Cinematic',
    seconds: 30,
    bookendFade: 'Normal',
    look: 'moody',
    transition: { kind: 'fade', frames: 24 },
  },
  {
    id: 'social-quick',
    name: 'Quick social clip',
    blurb: 'Short and bright, fast cuts.',
    style: 'Highlight',
    seconds: 15,
    bookendFade: 'None',
    look: 'natural_pop',
    transition: null,
  },
  {
    id: 'mono-film',
    name: 'Mono film',
    blurb: 'Black and white with dips to black.',
    style: 'Cinematic',
    // Cinematic uses at most 24 clips of about 3 s, so 70 s is what it can fill.
    seconds: 70,
    bookendFade: 'Long',
    look: 'black_white',
    transition: { kind: 'fadeblack', frames: 30 },
  },
];
