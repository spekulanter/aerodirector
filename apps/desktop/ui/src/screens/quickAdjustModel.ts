import type { RegenScope, OneTapStyle } from '../bindings.ts';

// Pure Quick Adjust UI decisions, kept framework-free so they can be unit tested
// with `node --test`. Quick Adjust always submits 'Regenerate' and blocks on
// an empty timeline (unlike OneTap, which uses 'OneTap' for 0 clips).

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

// Re-export classifyJob from oneTapModel since the dispositions are the same.
// Quick Adjust uses the same job states: pending, running, applied, applied_unsaved, failed, cancelled.
export { classifyJob } from './oneTapModel.ts';
export type { JobDisposition } from './oneTapModel.ts';