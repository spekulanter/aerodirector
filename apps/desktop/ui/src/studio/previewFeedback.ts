// Pure model for PreviewPane's double-click play/pause feedback.
export type FeedbackIcon = 'play' | 'pause';

export const FEEDBACK_DURATION_MS = 600;

export function feedbackForToggle(wasPaused: boolean): FeedbackIcon {
  return wasPaused ? 'play' : 'pause';
}
