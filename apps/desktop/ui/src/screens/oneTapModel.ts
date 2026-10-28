// Pure One Tap UI decisions, kept framework-free so they can be unit tested
// with `node --test` (same convention as ../project/jobReducer.ts). The backend
// stays the authority on eligibility and results; this only decides what the
// screen may submit and how to read a job against the session that submitted it.
import type { JobStatus } from '../bindings';

const MAX_TARGET_SECONDS = 4_294_967_295; // backend takes a u32

export type TargetParse = { ok: true; seconds: number } | { ok: false; message: string };

export const SUPPORTED_AUDIO_EXTENSIONS = ['wav', 'mp3'] as const;

export type SoundtrackValidation = { ok: true; fileName: string } | { ok: false; message: string };

// Soundtrack mix level presets: control the gain applied to the optional
// soundtrack clip relative to source clip audio. Default is Balanced.
export type SoundtrackMix = 'Subtle' | 'Balanced' | 'Prominent';

// Maps mix level to actual gain in dB. Subtle ducks the soundtrack significantly,
// Balanced is a moderate duck, Prominent keeps soundtrack at original level.
export function soundtrackMixToGainDb(mix: SoundtrackMix): number {
  switch (mix) {
    case 'Subtle': return -12.0;
    case 'Balanced': return -6.0;
    case 'Prominent': return 0.0;
  }
}

// Clamps gain to the backend's valid range [-60, +12] dB. The mix presets are
// already in range, but this guards against future changes or custom values.
export function clampSoundtrackGain(gainDb: number): number {
  if (!Number.isFinite(gainDb)) return -6.0;
  return Math.max(-60.0, Math.min(12.0, gainDb));
}

// Pure validation of a soundtrack file path: checks extension only (the backend
// re-validates existence and decodability). Null/empty means no soundtrack.
export function validateSoundtrackPath(path: string | null): SoundtrackValidation | null {
  if (path === null || path.trim() === '') return null;
  const dot = path.lastIndexOf('.');
  if (dot === -1) return { ok: false, message: 'Soundtrack file must have a .wav or .mp3 extension.' };
  const ext = path.slice(dot + 1).toLowerCase();
  if (!SUPPORTED_AUDIO_EXTENSIONS.includes(ext as (typeof SUPPORTED_AUDIO_EXTENSIONS)[number])) {
    return { ok: false, message: `Unsupported audio format .${ext}. Use WAV or MP3.` };
  }
  const sep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const fileName = sep >= 0 ? path.slice(sep + 1) : path;
  return { ok: true, fileName };
}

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
