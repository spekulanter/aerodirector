// Focused checks for revertProject pure decision helpers.
// Tests the notice-text helper and the confirm/cancel decision logic
// extracted from store.tsx's revertProject callback.
//
// Run: node --experimental-strip-types --test src/project/revertProject.test.ts

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- revertNoticeText ---
// Pure helper: maps revert outcome to user-visible notice string.
function revertNoticeText(outcome: 'no_path' | 'cancelled' | 'success' | 'demo_unavailable'): string {
  switch (outcome) {
    case 'no_path':
      return 'Nothing to revert — project has not been saved yet.';
    case 'cancelled':
      return 'Revert cancelled.';
    case 'success':
      return 'Reverted to saved.';
    case 'demo_unavailable':
      return 'Revert is not available in demo mode.';
  }
}

{
  assert(
    revertNoticeText('no_path') === 'Nothing to revert — project has not been saved yet.',
    'no_path notice text',
  );
  assert(revertNoticeText('cancelled') === 'Revert cancelled.', 'cancelled notice text');
  assert(revertNoticeText('success') === 'Reverted to saved.', 'success notice text');
  assert(
    revertNoticeText('demo_unavailable') === 'Revert is not available in demo mode.',
    'demo_unavailable notice text',
  );
}

// --- shouldPromptRevert ---
// Pure helper: dirty project needs confirmation, clean project proceeds silently.
function shouldPromptRevert(state: { dirty: boolean | undefined }): boolean {
  return state.dirty === true;
}

{
  assert(shouldPromptRevert({ dirty: true }) === true, 'dirty project should prompt');
  assert(shouldPromptRevert({ dirty: false }) === false, 'clean project should not prompt');
  assert(shouldPromptRevert({ dirty: undefined }) === false, 'undefined dirty should not prompt');
}

// --- revertGuard ---
// Pure helper: decides whether revert is blocked or needs confirmation.
function revertGuard(state: { project_path: string | null; dirty: boolean }): {
  blocked: boolean;
  reason?: string;
  needsConfirm: boolean;
} {
  if (!state.project_path) return { blocked: true, reason: 'no_path', needsConfirm: false };
  return { blocked: false, needsConfirm: state.dirty };
}

{
  const noPath = revertGuard({ project_path: null, dirty: false });
  assert(noPath.blocked === true, 'no path blocks revert');
  assert(noPath.reason === 'no_path', 'reason is no_path');

  const clean = revertGuard({ project_path: '/projects/test.json', dirty: false });
  assert(clean.blocked === false, 'clean project with path proceeds');
  assert(clean.needsConfirm === false, 'clean project does not need confirm');

  const dirty = revertGuard({ project_path: '/projects/test.json', dirty: true });
  assert(dirty.blocked === false, 'dirty project with path proceeds to confirm');
  assert(dirty.needsConfirm === true, 'dirty project needs confirm');
}

export {};
