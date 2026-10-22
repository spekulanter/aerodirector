import type { Screen } from './types.ts';

/**
 * Pure transition decision: given the previous and current project-open state
 * together with the active screen, return the screen the UI should navigate
 * to, or `null` when no transition is needed.
 *
 * Navigation fires only on actual state *transitions*, not on every render:
 * - null→non-null (project just opened): navigate to Studio from any screen.
 * - non-null→null (project just closed) while on Studio: navigate Home.
 * - non-null→null while on any other screen: stay (Import preserved).
 * - non-null→non-null (project still open, object replaced): no navigation.
 */
export function resolveProjectScreenTransition(
  prevHasProject: boolean,
  hasProject: boolean,
  screen: Screen,
): Screen | null {
  const opened = !prevHasProject && hasProject;
  const closed = prevHasProject && !hasProject;

  if (opened && screen !== 'Studio') return 'Studio';
  if (closed && screen === 'Studio') return 'Home';
  return null;
}
