// Creative looks offered in the UI. Mirrors aero_core::model::CreativeLook; the
// renderer maps each name to a fixed filter, so only these values are sent.
import type { CreativeLook } from '../bindings.ts';

export const LOOKS: ReadonlyArray<{ value: CreativeLook; label: string }> = [
  { value: 'none', label: 'None (as shot)' },
  { value: 'warm_cinematic', label: 'Warm cinematic' },
  { value: 'natural_pop', label: 'Natural pop' },
  { value: 'vivid', label: 'Vivid' },
  { value: 'cool_teal', label: 'Cool teal' },
  { value: 'orange_teal', label: 'Orange and teal' },
  { value: 'golden_hour', label: 'Golden hour' },
  { value: 'moody', label: 'Moody' },
  { value: 'faded', label: 'Faded film' },
  { value: 'black_white', label: 'Black and white' },
];
