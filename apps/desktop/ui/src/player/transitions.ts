/** Ways from one shot to the next, the same as in the export. */
export const TRANSITIONS = [
  'none',
  'fade',
  'dissolve',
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

export type Transition = (typeof TRANSITIONS)[number];
