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

// Advisory only: the backend re-validates (timeline_not_empty, no proxies, ...).
export function eligibilityMessage({ mode, project }: EligibilityInput): string | null {
  if (mode !== 'native' || project === null) return 'One Tap requires a real native project.';
  if (project.mediaCount === 0) return 'Please import media into the project before running One Tap.';
  if (project.clipCount > 0) {
    return 'The timeline is not empty. Manual material is preserved, and regeneration is not available yet. Use an empty timeline.';
  }
  return null;
}

export type JobDisposition =
  | 'pending' // submitted, no status observed yet
  | 'running'
  | 'applied' // timeline changed and was saved
  | 'applied_unsaved' // timeline changed in memory, autosave failed
  | 'failed'
  | 'cancelled';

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
