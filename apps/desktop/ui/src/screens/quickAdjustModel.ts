import type { RegenScope, OneTapStyle } from '../bindings.ts';

// Pure Quick Adjust UI decisions, kept framework-free so they can be unit tested
// with `node --test`. Quick Adjust always submits 'Regenerate' and blocks on
// an empty timeline (unlike OneTap, which uses 'OneTap' for 0 clips).

// Human-readable duration label: "30s", "1m", "1m 30s".
export function formatDurationLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

// Suggest the duration preset closest to the current timeline duration.
// If the timeline exceeds all presets, returns 'custom' with the current value.
export function suggestDurationPreset(
  currentSec: number,
  presets: readonly number[],
): { preset: number | 'custom'; customValue: string } {
  if (currentSec <= 0 || presets.length === 0) {
    return { preset: presets[0] ?? 30, customValue: String(presets[0] ?? 30) };
  }
  const maxPreset = Math.max(...presets);
  if (currentSec > maxPreset) {
    return { preset: 'custom', customValue: String(Math.round(currentSec)) };
  }
  let closest = presets[0];
  let closestDist = Math.abs(currentSec - closest);
  for (let i = 1; i < presets.length; i++) {
    const dist = Math.abs(currentSec - presets[i]);
    if (dist < closestDist) {
      closest = presets[i];
      closestDist = dist;
    }
  }
  return { preset: closest, customValue: String(closest) };
}

// Quick Adjust is a regeneration: the timeline must have at least one clip.
// An empty timeline should use One Tap for the initial plan instead.
export function quickAdjustEligibilityMessage({
  mode,
  project,
}: {
  mode: 'native' | 'demo';
  project: { mediaCount: number; clipCount: number } | null;
}): string | null {
  if (mode !== 'native' || project === null) return 'Quick Adjust requires a real native project.';
  if (project.mediaCount === 0) return 'Please import media into the project before running Quick Adjust.';
  if (project.clipCount === 0) return 'Quick Adjust requires at least one clip on the timeline. Use One Tap to generate an initial timeline.';
  return null;
}

export const DEFAULT_QUICK_ADJUST_SCOPE: RegenScope = 'EndOfTimeline';
export const DEFAULT_QUICK_ADJUST_STYLE: OneTapStyle = 'Highlight';
export const DEFAULT_QUICK_ADJUST_DURATION_PRESET: number | 'custom' = 30;
export const DEFAULT_QUICK_ADJUST_CUSTOM_DURATION = '30';

export interface QuickAdjustScopeOption {
  scope: RegenScope;
  label: string;
  explainer: string;
}

export const QUICK_ADJUST_SCOPE_OPTIONS: QuickAdjustScopeOption[] = [
  {
    scope: 'EndOfTimeline',
    label: 'End of timeline',
    explainer:
      'Regenerate replans only the end of the timeline. Protected clips, clips touched by a pinned range, and everything before them stay exactly as they are.',
  },
  {
    scope: 'AllUnprotectedParts',
    label: 'All unprotected parts',
    explainer:
      'Regenerate replans all unprotected sections between protected clips and pins, plus the tail. Protected and pinned clips stay exactly as they are.',
  },
];

// The explainer text for Quick Adjust - reused from oneTapModel but with
// Quick Adjust-specific framing.
export const QUICK_ADJUST_EXPLAINER =
  'Regenerate replans only the end of the timeline. Protected clips, clips touched by a pinned range, and everything before them stay exactly as they are.';

export function quickAdjustExplainer(scope: RegenScope = DEFAULT_QUICK_ADJUST_SCOPE): string {
  const opt = QUICK_ADJUST_SCOPE_OPTIONS.find((o) => o.scope === scope);
  return opt ? opt.explainer : QUICK_ADJUST_EXPLAINER;
}

// Quick Adjust always submits 'Regenerate' kind, never 'OneTap'.
// This is the key difference from OneTap's generationKind(clipCount) logic.
export type QuickAdjustBlockReason = ReturnType<typeof quickAdjustSubmitBlockReason>;

export function quickAdjustSubmitBlockReason({
  eligibility,
  submitting,
  generationActive,
  otherJobActive,
}: {
  eligibility: string | null;
  submitting: boolean;
  generationActive: boolean;
  otherJobActive: boolean;
}): string | null {
  if (eligibility !== null) return eligibility;
  if (submitting) return 'A request is already being submitted.';
  if (generationActive) return 'Finish or dismiss the current result first.';
  if (otherJobActive) return 'Wait for the running import, preview, export or generation to finish.';
  return null;
}

// Count clips the user has marked as protected. Both scope options preserve
// protected clips, so showing this count helps the user understand how much
// of the timeline is anchored before submitting a regeneration.
export function countProtectedClips(clips: readonly { protected: boolean }[]): number {
  let n = 0;
  for (let i = 0; i < clips.length; i++) {
    if (clips[i].protected) n++;
  }
  return n;
}

// Human-readable label for the protected clip context line.
// "3 of 8 clips protected" or "No clips protected" when none are.
export function formatProtectedClipLabel(protectedCount: number, totalClips: number): string {
  if (protectedCount === 0) return 'No clips protected';
  return `${protectedCount} of ${totalClips} clips protected`;
}

// Adjustment summary: shows the user how the target duration compares to the
// current timeline duration and how much time will be added or removed.
// Returns null when the summary cannot be computed (no clips, invalid target).
export interface AdjustmentSummary {
  currentSec: number;
  targetSec: number;
  deltaSec: number;
}

export function computeAdjustmentSummary({
  clips,
  targetSeconds,
}: {
  clips: readonly { sequence_start: number; duration: number }[];
  targetSeconds: number | null;
}): AdjustmentSummary | null {
  if (clips.length === 0 || targetSeconds === null || targetSeconds <= 0) return null;
  let maxEnd = 0;
  for (let i = 0; i < clips.length; i++) {
    const end = clips[i].sequence_start + clips[i].duration;
    if (end > maxEnd) maxEnd = end;
  }
  if (maxEnd <= 0) return null;
  return { currentSec: maxEnd, targetSec: targetSeconds, deltaSec: targetSeconds - maxEnd };
}

// Format the adjustment summary into human-readable labels.
// deltaLabel: "Add 30s", "Remove 1m", "No change".
export function formatAdjustmentSummary(summary: AdjustmentSummary): {
  currentLabel: string;
  targetLabel: string;
  deltaLabel: string;
} {
  const currentLabel = `Current: ${formatDurationLabel(summary.currentSec)}`;
  const targetLabel = `Target: ${formatDurationLabel(summary.targetSec)}`;
  let deltaLabel: string;
  if (summary.deltaSec > 0) {
    deltaLabel = `Add ${formatDurationLabel(summary.deltaSec)}`;
  } else if (summary.deltaSec < 0) {
    deltaLabel = `Remove ${formatDurationLabel(-summary.deltaSec)}`;
  } else {
    deltaLabel = 'No change';
  }
  return { currentLabel, targetLabel, deltaLabel };
}

// Starter presets: curated parameter combinations that set style, duration,
// and scope in one click. Each preset maps to real planner parameters — not
// decorative labels. The user can still edit individual controls after choosing.
export interface QuickAdjustPresetDef {
  id: string;
  label: string;
  style: OneTapStyle;
  durationPreset: number | 'custom';
  customDuration: string;
  scope: RegenScope;
}

export const QUICK_ADJUST_STARTER_PRESETS: QuickAdjustPresetDef[] = [
  {
    id: 'cinematic',
    label: 'Cinematic',
    style: 'Cinematic',
    durationPreset: 90,
    customDuration: '90',
    scope: 'EndOfTimeline',
  },
  {
    id: 'highlight',
    label: 'Highlight',
    style: 'Highlight',
    durationPreset: 30,
    customDuration: '30',
    scope: 'EndOfTimeline',
  },
  {
    id: 'full-review',
    label: 'Full review',
    style: 'Cinematic',
    durationPreset: 60,
    customDuration: '60',
    scope: 'AllUnprotectedParts',
  },
  {
    id: 'quick-trim',
    label: 'Quick trim',
    style: 'Highlight',
    durationPreset: 30,
    customDuration: '30',
    scope: 'AllUnprotectedParts',
  },
];

// Format a one-line summary of what a preset will produce, e.g.
// "Cinematic · 1m 30s · End of timeline".
export function formatPresetTargetSummary(preset: QuickAdjustPresetDef): string {
  const dur = preset.durationPreset === 'custom'
    ? `${preset.customDuration}s`
    : formatDurationLabel(preset.durationPreset);
  const scopeLabel = preset.scope === 'EndOfTimeline' ? 'End of timeline' : 'All unprotected parts';
  return `${preset.label} · ${preset.style} · ${dur} · ${scopeLabel}`;
}

// Re-export classifyJob from oneTapModel since the dispositions are the same.
// Quick Adjust uses the same job states: pending, running, applied, applied_unsaved, failed, cancelled.
export { classifyJob } from './oneTapModel.ts';
export type { JobDisposition } from './oneTapModel.ts';