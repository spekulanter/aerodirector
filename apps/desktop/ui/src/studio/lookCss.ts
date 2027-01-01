// Instant, approximate CSS versions of the creative looks, used only for the
// live preview and the effect thumbnails. The export always uses the exact
// FFmpeg filter chain from aero_core::model::CreativeLook::video_filter.
import type { CreativeLook } from '../bindings.ts';

const FILTERS: Record<CreativeLook, string> = {
  none: 'none',
  warm_cinematic: 'contrast(1.06) saturate(1.12) sepia(0.08) hue-rotate(-4deg)',
  natural_pop: 'contrast(1.04) saturate(1.08)',
  vivid: 'contrast(1.1) saturate(1.35)',
  cool_teal: 'contrast(1.08) saturate(1.1) hue-rotate(8deg)',
  orange_teal: 'contrast(1.1) saturate(1.15) sepia(0.08) hue-rotate(4deg)',
  golden_hour: 'contrast(1.05) saturate(1.15) brightness(1.02) sepia(0.2)',
  moody: 'contrast(1.15) saturate(0.8) brightness(0.97)',
  faded: 'contrast(0.92) saturate(0.9) brightness(1.03) sepia(0.06)',
  black_white: 'grayscale(1) contrast(1.12)',
};

export function lookCss(look: CreativeLook | null | undefined): string {
  return FILTERS[look ?? 'none'] ?? 'none';
}
