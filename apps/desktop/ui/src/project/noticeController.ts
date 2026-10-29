// Notice lifetime policy for the project store, kept free of React so the
// production behaviour is directly testable.
//   show()      transient: auto-dismissed after delayMs (success notices)
//   persist()   stays until the next clear() (run() clears at every action)
//   cancelled() persistent, for Open / Save As cancellation
// A newer notice always cancels the pending dismiss timer of an older one.

export type CancelKind = 'open' | 'saveAs';

export function cancelNoticeText(kind: CancelKind): string {
  return kind === 'saveAs' ? 'Save As cancelled.' : 'Open cancelled.';
}

export interface NoticeScheduler {
  set(fn: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

const defaultScheduler: NoticeScheduler = {
  set: (fn, delayMs) => setTimeout(fn, delayMs),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface NoticeController {
  show(text: string, delayMs?: number): void;
  persist(text: string): void;
  cancelled(kind: CancelKind): void;
  clear(): void;
}

export function createNoticeController(
  setNotice: (text: string | null) => void,
  scheduler: NoticeScheduler = defaultScheduler,
): NoticeController {
  let timer: unknown = null;
  const cancelTimer = () => {
    if (timer !== null) scheduler.clear(timer);
    timer = null;
  };
  return {
    show(text, delayMs = 2000) {
      cancelTimer();
      setNotice(text);
      timer = scheduler.set(() => {
        timer = null;
        setNotice(null);
      }, delayMs);
    },
    persist(text) {
      cancelTimer();
      setNotice(text);
    },
    cancelled(kind) {
      this.persist(cancelNoticeText(kind));
    },
    clear() {
      cancelTimer();
      setNotice(null);
    },
  };
}
