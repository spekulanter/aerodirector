// Pure One Tap UI decisions, kept framework-free so they can be unit tested
// with `node --test` (same convention as ../project/jobReducer.ts). The backend
// stays the authority on eligibility and results; this only decides what the
// screen may submit and how to read a job against the session that submitted it.
import type { JobStatus } from '../bindings';

const MAX_TARGET_SECONDS = 4_294_967_295; // backend takes a u32

export type TargetParse = { ok: true; seconds: number } | { ok: false; message: string };

// Strict whole-number parsing: parseInt would silently accept "15abc" or "1.5".
export function parseTargetSeconds(text: string): TargetParse {
  const trimmed = text.trim();
  if (!/^[0-9]+$/.test(trimmed)) return { ok: false, message: 'Duration must be a whole number of seconds.' };
  const seconds = Number(trimmed);
  if (seconds <= 0) return { ok: false, message: 'Duration must be at least 1 second.' };
  if (seconds > MAX_TARGET_SECONDS) return { ok: false, message: 'Duration is too large.' };
  return { ok: true, seconds };
}

export interface EligibilityInput {
  mode: 'native' | 'demo';
  project: { mediaCount: number; clipCount: number } | null;
}

// Advisory only: the backend re-validates (no proxies, protection, pins, ...).
// An empty timeline gets the initial One Tap plan; a non-empty one gets tail
// regeneration (see generationKind), so a clip count never blocks by itself.
export function eligibilityMessage({ mode, project }: EligibilityInput): string | null {
  if (mode !== 'native' || project === null) return 'One Tap requires a real native project.';
  if (project.mediaCount === 0) return 'Please import media into the project before running One Tap.';
  return null;
}

// Which native command a submit uses. Decided from the timeline the screen
// shows at click time; the backend re-checks it against the expected revision.
export function generationKind(clipCount: number): 'OneTap' | 'Regenerate' {
  return clipCount === 0 ? 'OneTap' : 'Regenerate';
}

export const REGENERATE_EXPLAINER =
  'Regenerate replans only the end of the timeline. Protected clips, clips touched by a pinned range, and everything before them stay exactly as they are. Only the unprotected clips after that point are replaced; gaps inside the kept part are never filled.';

export interface SubmitGateInput {
  eligibility: string | null;
  submitting: boolean; // a submission is already in flight in this session
  generationActive: boolean; // an owned generation is queued/running/unacknowledged
  otherJobActive: boolean; // any import/preview/export/generation still running
}

// Why a generation cannot be submitted right now; null when it can.
export function submitBlockReason({ eligibility, submitting, generationActive, otherJobActive }: SubmitGateInput): string | null {
  if (eligibility !== null) return eligibility;
  if (submitting) return 'A request is already being submitted.';
  if (generationActive) return 'Finish or dismiss the current result first.';
  if (otherJobActive) return 'Wait for the running import, preview, export or generation to finish.';
  return null;
}

export type JobDisposition =
  | 'pending' // submitted, no status observed yet
  | 'running'
  | 'applied' // timeline changed and was saved
  | 'applied_unsaved' // timeline changed in memory, autosave failed
  | 'failed'
  | 'cancelled';

// Human-readable summary of what a submission will do, shown in the form
// before the user clicks Generate/Regenerate. Gives the user confidence about
// the plan without requiring a backend round-trip.
export function planContextSummary(
  kind: 'OneTap' | 'Regenerate',
  style: 'Highlight' | 'Cinematic',
  pacing: 'Relaxed' | 'Balanced' | 'Fast',
  durationSeconds: number,
  mediaCount: number,
  clipCount: number,
  transitionLabel?: string,
): string {
  const transitionSuffix = transitionLabel && transitionLabel !== 'None' ? ` with ${transitionLabel} transition` : '';
  if (kind === 'OneTap') {
    const noun = mediaCount === 1 ? 'media item' : 'media items';
    return `Create a ${durationSeconds}s ${style} (${pacing}) from ${mediaCount} ${noun}${transitionSuffix}`;
  }
  const clipNoun = clipCount === 1 ? 'clip' : 'clips';
  return `Regenerate tail (${clipCount} ${clipNoun} on timeline) — ${durationSeconds}s ${style} (${pacing})${transitionSuffix}`;
}

// Structured preflight data for the compact summary shown above the Generate
// button. Pure on purpose — OneTap.tsx feeds live form state in, the UI renders
// the returned fields, and tests can assert each line independently.
export interface PreflightSummary {
  templateLabel: string;
  settingsLine: string;
  sourceLine: string;
  durationLabel: string;
}

export function formatPreflightDuration(seconds: number): string {
  if (seconds < 60) return `~${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0 ? `~${m}m` : `~${m}m ${s}s`;
}

export function preflightSummary(opts: {
  templateName: string | null;
  style: string;
  pacing: string;
  transitionLabel: string;
  mediaCount: number;
  targetSeconds: number;
}): PreflightSummary {
  const templateLabel = opts.templateName ?? 'Custom';
  const transitionPart = opts.transitionLabel !== 'None' ? ` · Transition: ${opts.transitionLabel}` : '';
  const settingsLine = `${opts.style} · ${opts.pacing}${transitionPart}`;
  const noun = opts.mediaCount === 1 ? 'media item' : 'media items';
  const sourceLine = `${opts.mediaCount} ${noun}`;
  const durationLabel = formatPreflightDuration(opts.targetSeconds);
  return { templateLabel, settingsLine, sourceLine, durationLabel };
}

export function classifyJob(job: JobStatus | undefined): JobDisposition {
  if (job === undefined) return 'pending';
  switch (job.state) {
    case 'Queued':
    case 'Running':
      return 'running';
    case 'Done':
      return 'applied';
    case 'Cancelled':
      return 'cancelled';
    case 'Failed':
      // The backend applies the plan and then autosaves; a failed autosave
      // reports Failed with the completion still attached.
      return job.completion !== null && job.error?.code === 'autosave_failed' ? 'applied_unsaved' : 'failed';
  }
}
