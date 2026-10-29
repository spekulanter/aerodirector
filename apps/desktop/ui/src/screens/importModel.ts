import type { Screen } from '../screens/types.ts';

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
