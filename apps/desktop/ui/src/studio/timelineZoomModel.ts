// Pure functions for timeline zoom state. No React, no DOM.
// Contract: default 1.0, clamped to [0.25, 4.0]. Zoom > 1 makes clips wider.

export const ZOOM_DEFAULT = 1.0;
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 4.0;
export const ZOOM_STEP = 0.25;
// Fit-to-view may go below ZOOM_MIN so a whole programme fits on screen; the
// zoom buttons then step back up from there.
export const FIT_ZOOM_MIN = 0.01;
// Base mapping: 1 flick = 1/10_000_000 px at zoom 1.0 (≈70.56 px/s).
const BASE_PX_PER_FLICK = 1 / 10_000_000;
// Minimum rendered clip width. Must exceed 2× the trim handle hit zone (8px each)
// plus a usable reorder drag area so short clips are never entirely trim-hit-zone.
// 2×8 + 8 = 24px guarantees at least 8px of non-trim zone for drag-reorder.
export const MIN_CLIP_PX = 24;

export function clampZoom(z: number): number {
  if (Number.isNaN(z)) return ZOOM_DEFAULT;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}

export function zoomIn(z: number): number {
  return clampZoom(z + ZOOM_STEP);
}

export function zoomOut(z: number): number {
  return clampZoom(z - ZOOM_STEP);
}

export function pixelsPerFlick(zoom: number): number {
  return BASE_PX_PER_FLICK * zoom;
}

export function clipWidthPx(durationFlicks: number, zoom: number): number {
  return Math.max(MIN_CLIP_PX, durationFlicks * pixelsPerFlick(zoom));
}

// Choose a zoom that fits one clip into a viewport after horizontal padding.
// Duration is in sequence flicks; the conversion here is for pixel layout only.
export function zoomToFitDuration(durationFlicks: number, viewportWidth: number, padding = 32): number | null {
  const available = viewportWidth - 2 * padding;
  const widthAtDefaultZoom = durationFlicks * BASE_PX_PER_FLICK;
  if (!Number.isFinite(available) || available <= 0 || !Number.isFinite(widthAtDefaultZoom) || widthAtDefaultZoom <= 0) {
    return null;
  }
  return clampZoom(available / widthAtDefaultZoom);
}

export function formatZoomPercent(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/** Zoom for fitting the whole programme: like clampZoom but allowed below ZOOM_MIN. */
export function clampFitZoom(z: number): number {
  if (Number.isNaN(z)) return ZOOM_DEFAULT;
  return Math.min(ZOOM_MAX, Math.max(FIT_ZOOM_MIN, z));
}
