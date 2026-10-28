// One Tap title-card integration: builds add_title + set_title_style
// EditRequests for the optional video title (intro) and closing text (outro)
// entered in the One Tap form. Intro title is placed at position 0; closing
// title is placed after the last committed timeline clip. Both are added on
// the T1 track after a successful generation commit.
//
// Uses the same edit API (applyBatch with add_title request) so the result is
// editable and undoable, and visible in Studio via TitleCardEditor.
//
// Title theme: a small set of preset TitleStyle choices (PR #462) applied to
// both intro and closing cards so they share a consistent look.
import type { EditRequest, TimelineClip, TitleStyle } from '../bindings';

/** Default title-card duration in flicks (5 seconds at 705600000 ticks/s). */
const TITLE_DURATION_FLICKS = 5 * 705_600_000;

/**
 * Title theme presets for One Tap title cards. Each maps to a TitleStyle
 * (PR #462) applied to both intro and closing cards for visual consistency.
 * 'Centered' matches the PR #460 default (white, 48px, center/center).
 */
export type OneTapTitleTheme = 'centered' | 'lower_third' | 'bold';

/**
 * Convert a title theme to its TitleStyle. Pure — no side effects.
 */
export function titleThemeToStyle(theme: OneTapTitleTheme): TitleStyle {
  switch (theme) {
    case 'centered':
      return { font_size: 48, color: 'ffffff', align_x: 'center', align_y: 'center' };
    case 'lower_third':
      return { font_size: 36, color: 'ffffff', align_x: 'center', align_y: 'bottom' };
    case 'bold':
      return { font_size: 72, color: 'ffffff', align_x: 'center', align_y: 'center' };
  }
}

/**
 * Human-readable label for a title theme. Used in preflight summary and radio
 * group labels.
 */
export function titleThemeLabel(theme: OneTapTitleTheme): string {
  switch (theme) {
    case 'centered': return 'Centered';
    case 'lower_third': return 'Lower Third';
    case 'bold': return 'Bold';
  }
}

/**
 * Build EditRequests for the intro title card: an add_title followed by a
 * set_title_style that applies the chosen theme. Returns an empty array if
 * the title is empty or whitespace-only.
 *
 * The title card is placed at sequence_start=0 (intro position) with a 5s
 * duration. The clip_id is generated from the timestamp to ensure uniqueness.
 *
 * @param title - The video title text (may be empty)
 * @param theme - The title theme preset (defaults to 'centered')
 * @returns EditRequest[] — [add_title, set_title_style] or empty
 */
export function buildTitleEditRequests(
  title: string,
  theme: OneTapTitleTheme = 'centered',
): EditRequest[] {
  const trimmed = title.trim();
  if (trimmed.length === 0) return [];
  const clipId = `clp_${Date.now().toString(16).padStart(16, '0')}`;
  return [
    {
      type: 'add_title' as const,
      clip_id: clipId,
      text: trimmed,
      at: 0,
      duration: TITLE_DURATION_FLICKS,
    },
    {
      type: 'set_title_style' as const,
      clip_id: clipId,
      style: titleThemeToStyle(theme),
    },
  ];
}

/**
 * Build EditRequests for the closing title card: an add_title placed after
 * the last committed clip, followed by a set_title_style with the chosen
 * theme. Returns an empty array if text is empty/whitespace or if there are
 * no clips to derive the end position from.
 *
 * The end position is computed as max(sequence_start + duration) across all
 * clips — the trailing edge of the timeline content.
 *
 * @param clips - The committed timeline clips (from state.timeline.clips)
 * @param closingText - The closing text (may be empty)
 * @param theme - The title theme preset (defaults to 'centered')
 * @returns EditRequest[] — [add_title, set_title_style] or empty
 */
export function buildClosingTitleEditRequests(
  clips: readonly TimelineClip[],
  closingText: string,
  theme: OneTapTitleTheme = 'centered',
): EditRequest[] {
  const trimmed = closingText.trim();
  if (trimmed.length === 0) return [];
  if (clips.length === 0) return [];
  const endFlicks = clips.reduce(
    (max, c) => Math.max(max, c.sequence_start + c.duration),
    0,
  );
  const clipId = `clp_${Date.now().toString(16).padStart(16, '0')}`;
  return [
    {
      type: 'add_title' as const,
      clip_id: clipId,
      text: trimmed,
      at: endFlicks,
      duration: TITLE_DURATION_FLICKS,
    },
    {
      type: 'set_title_style' as const,
      clip_id: clipId,
      style: titleThemeToStyle(theme),
    },
  ];
}

/**
 * Check whether a title string has meaningful content (non-empty after trim).
 * Pure helper for conditional UI (e.g. showing the title in preflight).
 */
export function hasVideoTitle(title: string): boolean {
  return title.trim().length > 0;
}
