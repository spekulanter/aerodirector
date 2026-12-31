/** Ways from one shot to the next, the same as in the export. */
export const TRANSITIONS = [
  'none',
  'zoom_punch',
  'beat_zoom',
  'portal',
  'lens',
  'lens_close',
  'zoom_through',
  'whip_left',
  'whip_right',
  'whip_up',
  'whip_down',
  'spin',
  'slices',
  'snapshot',
  'negative',
  'glitch',
  'zoom_blend',
  'fade',
  'dissolve',
  'blur',
  'light_leak',
  'mist',
  'torn_paper',
  'fade_black',
  'fade_white',
  'wipe_left',
  'wipe_right',
  'wipe_up',
  'wipe_down',
  'slide_left',
  'slide_right',
  'slide_up',
  'slide_down',
  'smooth_left',
  'smooth_right',
  'circle_open',
  'circle_close',
  'radial',
  'zoom_in',
  'pixelize',
] as const;

/** Seconds a flight through the lens of a ready-made opening lasts. */
export const LENS_FLIGHT = 1.4;

export type Transition = (typeof TRANSITIONS)[number];

export type TransitionGroup = 'lively' | 'soft' | 'classic';

const from = TRANSITIONS.indexOf('zoom_blend');
const to = TRANSITIONS.indexOf('wipe_left');
/** The same ways, sorted by how they feel. */
export const TRANSITION_GROUPS: { id: TransitionGroup; items: readonly Transition[] }[] = [
  { id: 'lively', items: TRANSITIONS.slice(0, from) },
  { id: 'soft', items: TRANSITIONS.slice(from, to) },
  { id: 'classic', items: TRANSITIONS.slice(to) },
];
