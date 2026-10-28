// One Tap title-card integration: builds an add_title EditRequest for the
// optional video title entered in the One Tap form. The title is added as an
// intro title card on the T1 track after a successful generation commit.
//
// Uses the same edit API (applyBatch with add_title request) so the result is
// editable and undoable, and visible in Studio via TitleCardEditor.
import type { EditRequest } from '../bindings';

/** Default title-card duration in flicks (5 seconds at 705600000 ticks/s). */
const TITLE_DURATION_FLICKS = 5 * 705_600_000;

/**
 * Build an add_title EditRequest for the given video title.
 * Returns null if the title is empty or whitespace-only.
 *
 * The title card is placed at sequence_start=0 (intro position) with a 5s
 * duration. The clip_id is generated from the timestamp to ensure uniqueness.
 *
 * @param title - The video title text (may be empty)
 * @returns An add_title EditRequest, or null if no title was provided
 */
export function buildTitleEditRequest(title: string): EditRequest | null {
  const trimmed = title.trim();
  if (trimmed.length === 0) return null;
  const clipId = `clp_${Date.now().toString(16).padStart(16, '0')}`;
  return {
    type: 'add_title' as const,
    clip_id: clipId,
    text: trimmed,
    at: 0,
    duration: TITLE_DURATION_FLICKS,
  };
}

/**
 * Check whether a title string has meaningful content (non-empty after trim).
 * Pure helper for conditional UI (e.g. showing the title in preflight).
 */
export function hasVideoTitle(title: string): boolean {
  return title.trim().length > 0;
}
