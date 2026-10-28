// Pure model for the PreviewPane double-click play/pause feedback overlay.
// Extracted so the toggle mapping and duration are deterministic and testable
// without a DOM or React harness.

export type FeedbackIcon = 'play' | 'pause';

export const FEEDBACK_DURATION_MS = 600;

export function feedbackForToggle(wasPaused: boolean): FeedbackIcon {
  return wasPaused ? 'play' : 'pause';
}
