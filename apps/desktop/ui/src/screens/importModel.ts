import type { Screen } from '../screens/types.ts';
import type { JobState } from '../bindings.ts';
import { isTerminal } from '../project/jobReducer.ts';

/**
 * Pure predicate for the Choose Files disabled state.
 * Disabled when any project-level busy flag is set, a generation job is
 * running, or an import job exists in a non-terminal state (Queued/Running).
 */
export function chooseFilesDisabled(
  busy: boolean,
  generationBusy: boolean,
  importJobState: JobState | null,
): boolean {
  if (busy || generationBusy) return true;
  if (importJobState !== null && !isTerminal(importJobState)) return true;
  return false;
}

export interface ImportAction {
  readonly label: string;
  readonly target: Screen;
  readonly disabled: boolean;
}

/**
 * Returns the ordered list of navigation actions for the Import screen.
 * Back/Home is always first (before Done in tab order) and never disabled,
 * so it remains available while an import job is active.
 * Done→Studio is never disabled — existing behavior preserved.
 */
export function importActions(): readonly ImportAction[] {
  return [
    { label: 'Back', target: 'Home', disabled: false },
    { label: 'Done', target: 'Studio', disabled: false },
  ];
}
