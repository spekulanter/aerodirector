export type GuardDecision = 'ask' | 'proceed';

export function decideUnsavedChanges(dirty: boolean, hasProject: boolean): GuardDecision {
  if (hasProject && dirty) return 'ask';
  return 'proceed';
}
