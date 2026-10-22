import type { Screen } from './types.ts';

/**
 * Pure decision: given whether a project is currently open and the active
 * screen, return the screen the UI should navigate to, or `null` when no
 * transition is needed.
 *
 * - Close (no project) while on Studio → Home.
 * - Close while on any other screen → stay (Import/OneTap/QuickAdjust preserved).
 * - Open (project present) while not on Studio → Studio.
 * - Open while already on Studio → stay.
 */
export function resolveProjectScreenTransition(
  hasProject: boolean,
  screen: Screen,
): Screen | null {
  if (!hasProject && screen === 'Studio') return 'Home';
  if (hasProject && screen !== 'Studio') return 'Studio';
  return null;
}
