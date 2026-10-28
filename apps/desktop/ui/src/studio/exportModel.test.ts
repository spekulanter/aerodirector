// Focused checks for export destination decisions: picker adoption, picker
// cancellation and the path Start Export actually uses.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/exportModel.test.ts
import {
  defaultExportName,
  applyPickerResult,
  resolveStartExport,
  canRetryExport,
  resolutionPresetToBackend,
  isVerticalPreset,
  formatResolutionDimensions,
  RESOLUTION_PRESETS,
  DELIVERY_PRESETS,
  applyDeliveryPreset,
} from './exportModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Default save-dialog names follow the preset.
assert(defaultExportName('Export720p') === 'export-720p.mp4', '720p default name');
assert(defaultExportName('Export1080p') === 'export-1080p.mp4', '1080p default name');
assert(defaultExportName('Export4K30') === 'export-4k.mp4', '4K default name');
assert(defaultExportName('Export1080pVertical') === 'export-1080p-vertical.mp4', '1080p vertical default name');
assert(defaultExportName('Export4KVertical') === 'export-4k-vertical.mp4', '4K vertical default name');

// Choose Output: a picked path becomes the visible destination.
assert(applyPickerResult(null, '/videos/out.mp4') === '/videos/out.mp4', 'first pick adopts the path');
assert(applyPickerResult('/videos/old.mp4', '/videos/new.mp4') === '/videos/new.mp4', 're-pick replaces the destination');

// Choose Output cancelled: the previous destination (or none) is kept —
// cancellation never clears or fabricates a path.
assert(applyPickerResult(null, null) === null, 'cancel with nothing chosen stays unchosen');
assert(applyPickerResult('/videos/old.mp4', null) === '/videos/old.mp4', 'cancel keeps the previous destination');

// Start Export with a chosen destination uses it directly (no picker needed).
const chosen = resolveStartExport('/videos/chosen.mp4', null);
assert(chosen.kind === 'export' && chosen.path === '/videos/chosen.mp4', 'chosen destination is exported to');

// Start Export without a chosen destination falls back to the inline picker.
const fallback = resolveStartExport(null, '/videos/picked.mp4');
assert(fallback.kind === 'export' && fallback.path === '/videos/picked.mp4', 'inline picker result is exported to');

// Inline picker cancelled with nothing chosen: no export (current semantics).
const cancelled = resolveStartExport(null, null);
assert(cancelled.kind === 'cancelled', 'cancelled inline picker aborts the export');

// The chosen destination wins over a stale picker result (defensive: the
// dialog only opens the picker when nothing is chosen).
const both = resolveStartExport('/videos/chosen.mp4', '/videos/stale.mp4');
assert(both.kind === 'export' && both.path === '/videos/chosen.mp4', 'chosen destination outranks a picker result');

// Retry after failure: only Failed and Cancelled are retryable.
assert(canRetryExport('Failed') === true, 'Failed is retryable');
assert(canRetryExport('Cancelled') === true, 'Cancelled is retryable');
assert(canRetryExport('Done') === false, 'Done is not retryable (completed export)');
assert(canRetryExport('Running') === false, 'Running is not retryable');
assert(canRetryExport('Queued') === false, 'Queued is not retryable');
assert(canRetryExport(null) === false, 'null state is not retryable');
assert(canRetryExport(undefined) === false, 'undefined state is not retryable');

// --- Resolution preset helpers ---

// RESOLUTION_PRESETS has all expected keys with correct dimensions.
assert(RESOLUTION_PRESETS.Source.width === 0, 'Source preset has 0 width (project resolution)');
assert(RESOLUTION_PRESETS['720p'].width === 1280, '720p preset width is 1280');
assert(RESOLUTION_PRESETS['720p'].height === 720, '720p preset height is 720');
assert(RESOLUTION_PRESETS['1080p'].width === 1920, '1080p preset width is 1920');
assert(RESOLUTION_PRESETS['4K'].width === 3840, '4K preset width is 3840');
assert(RESOLUTION_PRESETS['1080pVertical'].width === 1080, '1080pVertical preset width is 1080');
assert(RESOLUTION_PRESETS['1080pVertical'].height === 1920, '1080pVertical preset height is 1920');
assert(RESOLUTION_PRESETS['4KVertical'].width === 2160, '4KVertical preset width is 2160');
assert(RESOLUTION_PRESETS['4KVertical'].height === 3840, '4KVertical preset height is 3840');

// Aspect ratios are correct for each preset.
assert(RESOLUTION_PRESETS['720p'].aspectRatio === '16:9', '720p aspect ratio is 16:9');
assert(RESOLUTION_PRESETS['1080p'].aspectRatio === '16:9', '1080p aspect ratio is 16:9');
assert(RESOLUTION_PRESETS['4K'].aspectRatio === '16:9', '4K aspect ratio is 16:9');
assert(RESOLUTION_PRESETS['1080pVertical'].aspectRatio === '9:16', '1080pVertical aspect ratio is 9:16');
assert(RESOLUTION_PRESETS['4KVertical'].aspectRatio === '9:16', '4KVertical aspect ratio is 9:16');

// resolutionPresetToBackend maps to correct backend ExportPreset.
// Each preset maps to its own dedicated backend variant that controls
// output dimensions, bitrate, and profile.
assert(resolutionPresetToBackend('Source') === 'Export1080p', 'Source maps to Export1080p');
assert(resolutionPresetToBackend('720p') === 'Export720p', '720p maps to Export720p');
assert(resolutionPresetToBackend('1080p') === 'Export1080p', '1080p maps to Export1080p');
assert(resolutionPresetToBackend('4K') === 'Export4K30', '4K maps to Export4K30');
assert(resolutionPresetToBackend('1080pVertical') === 'Export1080pVertical', '1080pVertical maps to Export1080pVertical');
assert(resolutionPresetToBackend('4KVertical') === 'Export4KVertical', '4KVertical maps to Export4KVertical');

// isVerticalPreset correctly identifies vertical formats.
assert(isVerticalPreset('Source') === false, 'Source is not vertical');
assert(isVerticalPreset('720p') === false, '720p is not vertical');
assert(isVerticalPreset('1080p') === false, '1080p is not vertical');
assert(isVerticalPreset('4K') === false, '4K is not vertical');
assert(isVerticalPreset('1080pVertical') === true, '1080pVertical is vertical');
assert(isVerticalPreset('4KVertical') === true, '4KVertical is vertical');

// formatResolutionDimensions returns correct strings.
assert(formatResolutionDimensions('Source') === 'Source', 'Source formats as "Source"');
assert(formatResolutionDimensions('720p') === '1280×720', '720p formats as "1280×720"');
assert(formatResolutionDimensions('1080p') === '1920×1080', '1080p formats as "1920×1080"');
assert(formatResolutionDimensions('4K') === '3840×2160', '4K formats as "3840×2160"');
assert(formatResolutionDimensions('1080pVertical') === '1080×1920', '1080pVertical formats as "1080×1920"');
assert(formatResolutionDimensions('4KVertical') === '2160×3840', '4KVertical formats as "2160×3840"');

// --- Delivery preset helpers ---

// DELIVERY_PRESETS has all expected targets with correct resolution/quality.
assert(DELIVERY_PRESETS.YouTubeLandscape.resolution === '1080p', 'YouTube Landscape uses 1080p');
assert(DELIVERY_PRESETS.YouTubeLandscape.quality === 'Balanced', 'YouTube Landscape uses Balanced quality');
assert(DELIVERY_PRESETS.YouTubeShorts.resolution === '1080pVertical', 'YouTube Shorts uses 1080pVertical');
assert(DELIVERY_PRESETS.YouTubeShorts.quality === 'Balanced', 'YouTube Shorts uses Balanced quality');
assert(DELIVERY_PRESETS.TikTokVertical.resolution === '720p', 'TikTok uses 720p');
assert(DELIVERY_PRESETS.TikTokVertical.quality === 'SmallerFile', 'TikTok uses SmallerFile quality');
assert(DELIVERY_PRESETS.InstagramReels.resolution === '1080pVertical', 'Instagram Reels uses 1080pVertical');
assert(DELIVERY_PRESETS.InstagramReels.quality === 'HigherQuality', 'Instagram Reels uses HigherQuality quality');

// Each delivery preset has a non-empty label and description.
for (const [key, info] of Object.entries(DELIVERY_PRESETS)) {
  assert(info.label.length > 0, `${key} has a label`);
  assert(info.description.length > 0, `${key} has a description`);
}

// applyDeliveryPreset: when both settings are linked, both get updated.
{
  const result = applyDeliveryPreset('TikTokVertical', 'Source', 'Balanced', true, true);
  assert(result.resolution === '720p', 'linked: resolution updated to TikTok target');
  assert(result.quality === 'SmallerFile', 'linked: quality updated to TikTok target');
  assert(result.linkedResolution === true, 'linked: resolution stays linked');
  assert(result.linkedQuality === true, 'linked: quality stays linked');
}

// applyDeliveryPreset: when resolution is independent (manually changed), only quality updates.
{
  const result = applyDeliveryPreset('YouTubeLandscape', '4K', 'Balanced', false, true);
  assert(result.resolution === '4K', 'independent resolution: not overwritten');
  assert(result.quality === 'Balanced', 'linked quality: updated to target');
  assert(result.linkedResolution === true, 're-linked after preset apply');
  assert(result.linkedQuality === true, 'quality stays linked');
}

// applyDeliveryPreset: when quality is independent, only resolution updates.
{
  const result = applyDeliveryPreset('TikTokVertical', 'Source', 'HigherQuality', true, false);
  assert(result.resolution === '720p', 'linked resolution: updated to target');
  assert(result.quality === 'HigherQuality', 'independent quality: not overwritten');
}

// applyDeliveryPreset: when both are independent, neither updates.
{
  const result = applyDeliveryPreset('InstagramReels', '4K', 'SmallerFile', false, false);
  assert(result.resolution === '4K', 'both independent: resolution unchanged');
  assert(result.quality === 'SmallerFile', 'both independent: quality unchanged');
  assert(result.linkedResolution === true, 're-linked after preset apply');
  assert(result.linkedQuality === true, 're-linked after preset apply');
}

console.log('exportModel.test.ts: all checks passed');
