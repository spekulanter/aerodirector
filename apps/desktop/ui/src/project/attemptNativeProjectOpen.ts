// Shared native open-with-recording flow used by both store.tsx (production)
// and store.openProject.test.ts (regression test). Extracted so the test
// exercises the exact production function — reverting the fix in either
// location breaks the contract this module encodes.
//
// Contract: recordRecentProject is called only after nativeOpen resolves;
// on rejection the error propagates and the recent entry is removed only
// when shouldRemoveRecentOnOpenFailure confirms the project is stale
// (matching openProjectByPath semantics).
import {
  recordRecentProject,
  removeRecentProject,
  shouldRemoveRecentOnOpenFailure,
} from './recentProjects.ts';

export async function attemptNativeProjectOpen(
  path: string,
  nativeOpen: (path: string) => Promise<unknown>,
): Promise<void> {
  try {
    await nativeOpen(path);
    recordRecentProject(path);
  } catch (error) {
    if (shouldRemoveRecentOnOpenFailure(error)) removeRecentProject(path);
    throw error;
  }
}
