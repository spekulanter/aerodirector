export type GuardDecision = 'ask' | 'proceed';

export type LifecycleAction = 'new' | 'open' | 'close';

export function decideUnsavedChanges(dirty: boolean, hasProject: boolean): GuardDecision {
  if (hasProject && dirty) return 'ask';
  return 'proceed';
}

export function shouldBlockNativeClose(dirty: boolean, hasProject: boolean): boolean {
  return decideUnsavedChanges(dirty, hasProject) === 'ask';
}
