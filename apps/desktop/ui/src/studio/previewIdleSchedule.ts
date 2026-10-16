// Short idle window used to coalesce rapid revision-triggered preview renders.
export const PREVIEW_IDLE_MS = 250;

export type PreviewIdleState = Readonly<{
  // Revision waiting for the idle window to elapse; null when nothing is pending.
  pending: string | null;
  // True once the pending revision has been handed out for rendering, so a
  // duplicate or late timer fire cannot trigger a second render.
  rendered: boolean;
}>;

export const PREVIEW_IDLE_INITIAL: PreviewIdleState = { pending: null, rendered: false };

export type PreviewIdleEvent =
  | Readonly<{ type: 'revision'; revision: string }>
  | Readonly<{ type: 'idle' }>
  | Readonly<{ type: 'reset' }>;

export type PreviewIdleDecision =
  | Readonly<{ type: 'arm'; revision: string }>
  | Readonly<{ type: 'render'; revision: string }>
  | Readonly<{ type: 'none' }>;

export type PreviewIdleResult = Readonly<{
  state: PreviewIdleState;
  decision: PreviewIdleDecision;
}>;

export function reducePreviewIdle(state: PreviewIdleState, event: PreviewIdleEvent): PreviewIdleResult {
  switch (event.type) {
    case 'revision':
      // Latest revision wins: re-arm and restart the idle window.
      return {
        state: { pending: event.revision, rendered: false },
        decision: { type: 'arm', revision: event.revision },
      };
    case 'idle':
      if (state.pending === null || state.rendered) {
        return { state, decision: { type: 'none' } };
      }
      return {
        state: { pending: state.pending, rendered: true },
        decision: { type: 'render', revision: state.pending },
      };
    case 'reset':
      return { state: PREVIEW_IDLE_INITIAL, decision: { type: 'none' } };
  }
}
