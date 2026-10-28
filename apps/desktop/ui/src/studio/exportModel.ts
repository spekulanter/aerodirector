// Pure Export dialog destination decisions, kept framework-free so they can be
// unit tested with `node --experimental-strip-types` (same convention as
// ./pinModel.ts). The backend stays the authority on overwrite and job outcome;
// this only decides which path the dialog shows and which path Start Export
// hands to the existing export command.
import type { ExportPreset, ExportQuality, JobState } from '../bindings';

// The OS save dialog's suggested file name for a preset.
export function defaultExportName(preset: ExportPreset): string {
  switch (preset) {
    case 'Export720p': return 'export-720p.mp4';
    case 'Export4K30': return 'export-4k.mp4';
    case 'Export1080pVertical': return 'export-1080p-vertical.mp4';
    case 'Export4KVertical': return 'export-4k-vertical.mp4';
    case 'Export1080p':
    default: return 'export-1080p.mp4';
  }
}

// Result of the Choose Output picker: a picked path becomes the visible
// destination; cancelling the picker (null) keeps whatever was chosen before,
// including "nothing chosen yet". Cancellation never clears or fabricates a
// path.
export function applyPickerResult(
  currentPath: string | null,
  pickedPath: string | null,
): string | null {
  return pickedPath ?? currentPath;
}

export type StartExportResolution =
  | { kind: 'export'; path: string }
  | { kind: 'cancelled' };

// The path Start Export uses. A destination chosen via Choose Output is used
// directly; without one the dialog falls back to the pre-existing inline
// picker, whose result then decides export vs cancellation.
export function resolveStartExport(
  chosenPath: string | null,
  pickedPath: string | null,
): StartExportResolution {
  if (chosenPath !== null) return { kind: 'export', path: chosenPath };
  if (pickedPath === null) return { kind: 'cancelled' };
  return { kind: 'export', path: pickedPath };
}

// Whether the ExportDialog should expose the Start Export button for a retry.
// Only Failed and Cancelled jobs are retryable; a Done job is a completed
// export and must not silently re-enter the export flow.
export function canRetryExport(state: JobState | null | undefined): boolean {
  return state === 'Failed' || state === 'Cancelled';
}

// --- Output resolution presets ---
// Each UI preset maps to a dedicated backend ExportPreset variant that
// controls output dimensions, bitrate, and profile. "Source" preserves the
// original behavior: export at project resolution using Export1080p bitrate.

export type ExportResolutionPreset =
  | 'Source'
  | '720p'
  | '1080p'
  | '4K'
  | '1080pVertical'
  | '4KVertical';

export interface ResolutionPresetInfo {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: string;
  readonly backendPreset: ExportPreset;
}

export const RESOLUTION_PRESETS: Readonly<Record<ExportResolutionPreset, ResolutionPresetInfo>> = {
  Source: {
    label: 'Source (Project Resolution)',
    width: 0,
    height: 0,
    aspectRatio: '—',
    backendPreset: 'Export1080p',
  },
  '720p': {
    label: '720p (1280×720)',
    width: 1280,
    height: 720,
    aspectRatio: '16:9',
    backendPreset: 'Export720p',
  },
  '1080p': {
    label: '1080p (1920×1080)',
    width: 1920,
    height: 1080,
    aspectRatio: '16:9',
    backendPreset: 'Export1080p',
  },
  '4K': {
    label: '4K (3840×2160)',
    width: 3840,
    height: 2160,
    aspectRatio: '16:9',
    backendPreset: 'Export4K30',
  },
  '1080pVertical': {
    label: '1080p Vertical (1080×1920)',
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
    backendPreset: 'Export1080pVertical',
  },
  '4KVertical': {
    label: '4K Vertical (2160×3840)',
    width: 2160,
    height: 3840,
    aspectRatio: '9:16',
    backendPreset: 'Export4KVertical',
  },
};

// Map a UI resolution preset to the backend ExportPreset it uses for
// bitrate/profile selection. "Source" defaults to Export1080p.
export function resolutionPresetToBackend(preset: ExportResolutionPreset): ExportPreset {
  return RESOLUTION_PRESETS[preset].backendPreset;
}

// Whether a resolution preset is a vertical (portrait) format.
export function isVerticalPreset(preset: ExportResolutionPreset): boolean {
  return preset === '1080pVertical' || preset === '4KVertical';
}

// Format a resolution preset's dimensions as "W×H" or "Source" for project resolution.
export function formatResolutionDimensions(preset: ExportResolutionPreset): string {
  if (preset === 'Source') return 'Source';
  const info = RESOLUTION_PRESETS[preset];
  return `${info.width}×${info.height}`;
}

// --- Social delivery presets ---
// Each delivery target bundles a resolution preset, quality, and platform
// description into a single choice. Applying a delivery preset sets both
// resolution and quality; once the user manually adjusts either control, that
// setting becomes independent and is no longer overwritten by subsequent
// delivery preset changes.

export type DeliveryTarget =
  | 'YouTubeLandscape'
  | 'YouTubeShorts'
  | 'TikTokVertical'
  | 'InstagramReels';

export interface DeliveryPresetInfo {
  readonly label: string;
  readonly description: string;
  readonly resolution: ExportResolutionPreset;
  readonly quality: ExportQuality;
}

export const DELIVERY_PRESETS: Readonly<Record<DeliveryTarget, DeliveryPresetInfo>> = {
  YouTubeLandscape: {
    label: 'YouTube Landscape',
    description: 'Standard 16:9 landscape for YouTube. 1080p at balanced quality — suitable for most YouTube uploads.',
    resolution: '1080p',
    quality: 'Balanced',
  },
  YouTubeShorts: {
    label: 'YouTube Shorts',
    description: 'Vertical 9:16 for YouTube Shorts. 1080×1920 at balanced quality — fits the Shorts feed without letterboxing.',
    resolution: '1080pVertical',
    quality: 'Balanced',
  },
  TikTokVertical: {
    label: 'TikTok / Reels',
    description: 'Vertical 9:16 for TikTok and Instagram Reels. 720p vertical at smaller file size — optimized for mobile sharing.',
    resolution: '720p',
    quality: 'SmallerFile',
  },
  InstagramReels: {
    label: 'Instagram Reels (High Quality)',
    description: 'Vertical 9:16 for Instagram Reels at higher quality. 1080×1920 at elevated bitrate — best for archival or high-production content.',
    resolution: '1080pVertical',
    quality: 'HigherQuality',
  },
};

// Apply a delivery preset to the current resolution and quality, respecting
// which settings the user has manually adjusted since the last preset.
// A setting that is still "linked" (not independently changed) gets updated;
// a setting the user has already touched stays as-is.
export function applyDeliveryPreset(
  target: DeliveryTarget,
  currentResolution: ExportResolutionPreset,
  currentQuality: ExportQuality,
  linkedResolution: boolean,
  linkedQuality: boolean,
): {
  resolution: ExportResolutionPreset;
  quality: ExportQuality;
  linkedResolution: boolean;
  linkedQuality: boolean;
} {
  const info = DELIVERY_PRESETS[target];
  return {
    resolution: linkedResolution ? info.resolution : currentResolution,
    quality: linkedQuality ? info.quality : currentQuality,
    linkedResolution: true,
    linkedQuality: true,
  };
}
