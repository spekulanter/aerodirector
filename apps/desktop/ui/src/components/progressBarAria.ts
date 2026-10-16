import { clampProgress } from './clampProgress';

export interface ProgressBarAriaProps {
  role: 'progressbar';
  'aria-valuemin': 0;
  'aria-valuemax': 100;
  'aria-valuenow': number;
  'aria-label'?: string;
}

export function progressBarAria(
  progress: number,
  label?: string,
): ProgressBarAriaProps {
  const clamped = clampProgress(progress);
  const intValue = Math.round(clamped);
  return {
    role: 'progressbar',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': intValue,
    ...(label != null ? { 'aria-label': label } : {}),
  };
}
