// Pure export file-size estimation, kept framework-free so it can be unit
// tested with `node --experimental-strip-types` (same convention as
// ./exportDuration.ts). The backend stays the authority on actual output size;
// this estimates based on bitrate × duration for UI guidance only.
import type { ExportPreset, ExportQuality } from '../bindings';

// Base bitrates in bits per second (bps) for each export preset.
// These match the backend's RenderSettings bitrate table.
const BASE_BITRATE_BPS: Record<ExportPreset, number> = {
  Export1080p: 16_000_000, // 16 Mbps
  Export4K30: 60_000_000,  // 60 Mbps
};

// Quality preset multipliers applied to the base bitrate.
// These match the backend's ExportQuality bitrate scaling.
const QUALITY_MULTIPLIER: Record<ExportQuality, number> = {
  SmallerFile: 0.5,
  Balanced: 1.0,
  HigherQuality: 1.5,
};

// Estimated audio bitrate in bits per second (stereo AAC at 192 kbps).
// Added when audio is included in the export.
const AUDIO_BITRATE_BPS = 192_000;

// Estimate exported file size in bytes.
// Returns null if duration is missing or invalid (≤0, NaN, Infinity).
// The estimate is approximate — actual size depends on codec efficiency,
// content complexity, and container overhead.
export function estimateExportFileSize(
  preset: ExportPreset,
  quality: ExportQuality,
  durationSeconds: number,
  includeAudio: boolean,
): number | null {
  // Guard against missing or invalid duration.
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }

  const baseBitrate = BASE_BITRATE_BPS[preset];
  const multiplier = QUALITY_MULTIPLIER[quality];
  const videoBitrate = baseBitrate * multiplier;
  const totalBitrate = includeAudio ? videoBitrate + AUDIO_BITRATE_BPS : videoBitrate;

  // bits per second → bytes per second → total bytes
  const bytesPerSecond = totalBitrate / 8;
  return bytesPerSecond * durationSeconds;
}
