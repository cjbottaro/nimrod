import { batch, createMemo, createRenderEffect, createRoot, createSignal, on, onCleanup, untrack } from 'solid-js';
import type { RetainedPalettePage, RetainedSelectionRequest } from './command-palette';

export interface RetainedDecisionUi {
  canPresent(): boolean;
  start(dismiss: () => void): RetainedSelectionRequest | undefined;
  changed(delta: number): void;
  banner(count: number, review: () => void): void;
}
export interface DecisionControls<T> {
  current(): boolean;
  page(): RetainedSelectionRequest | undefined;
  finish(value?: T): void;
}
interface DecisionView {
  preview: HTMLElement;
  /** Reactive content for this entry only; changes may replace its displayed choices. */
  choices(): RetainedPalettePage;
}

/** Retained picker presentation, independent of the adapter's native decision semantics. */
export function createRetainedDecision<T>(ui: RetainedDecisionUi, last: string, cancelChild?: () => void) {
  interface Entry extends DecisionView { finish(value?: T): void; }
  return createRoot(disposeRoot => {
    const [entries, setEntries] = createSignal<readonly Entry[]>([]);
    const [page, setPage] = createSignal<RetainedSelectionRequest>();
    const count = createMemo(() => entries().length);
    const head = createMemo(() => entries()[0]);
    let dismissed = false, disposed = false;

    function suspend(): void {
      cancelChild?.();
      const previous = page();
      setPage(undefined);
      previous?.cancel();
    }
    function open(): void {
      if (disposed || dismissed || !entries().length || page()?.isCurrent() || !ui.canPresent()) return;
      const next: RetainedSelectionRequest | undefined = ui.start(() => {
        if (!next || page() !== next) return;
        dismissed = true;
        setPage(undefined);
        cancelChild?.();
      });
      if (next) setPage(next);
    }
    function review(): void {
      untrack(() => {
        if (disposed || !entries().length || !ui.canPresent()) return;
        dismissed = false;
        open();
      });
    }

    createRenderEffect(on(count, length => {
      if (!length) {
        // Close before retiring the Review opener so focus restoration stays in sequence.
        suspend();
        dismissed = false;
      }
      ui.banner(length, review);
      if (length) open();
    }, { defer: true }));
    createRenderEffect(on([count, page], ([length, shown]) => {
      if (length && shown?.isCurrent()) shown.remaining(length > 1 ? `${length - 1} more` : last);
    }));
    // Queue-length changes alone never touch the context, query, options or nested input.
    const content = createMemo(() => {
      const entry = head(), shown = page();
      return entry && shown ? { entry, shown, choices: entry.choices() } : undefined;
    });
    createRenderEffect(on(content, value => {
      if (!value?.shown.isCurrent()) return;
      const { entry, shown, choices } = value;
      shown.show({ ...choices, items: choices.items.map(item => ({ ...item, run: () => {
        if (shown.isCurrent() && page() === shown && entries()[0] === entry) return item.run();
      } })) }, entry.preview);
    }));

    function request(signal: AbortSignal, build: (control: DecisionControls<T>) => DecisionView): Promise<T | undefined> {
      if (disposed || signal.aborted) return Promise.resolve(undefined);
      return new Promise(resolve => {
        let settled = false;
        let disposeEntry: (() => void) | undefined;
        const finish: Entry['finish'] = value => {
          if (settled) return;
          settled = true;
          batch(() => {
            disposeEntry?.();
            if (entries()[0] === entry && page()?.isCurrent()) cancelChild?.();
            setEntries(current => current.filter(item => item !== entry));
            ui.changed(-1);
            resolve(value);
          });
        };
        const abort = () => finish();
        const entry = createRoot<Entry>(dispose => {
          disposeEntry = dispose;
          try {
            const view = build({ page, finish, current: (): boolean => !disposed && !settled && !signal.aborted && ui.canPresent()
              && page()?.isCurrent() === true && entries()[0] === entry });
            onCleanup(() => signal.removeEventListener('abort', abort));
            return { ...view, finish };
          } catch (error) {
            dispose();
            throw error;
          }
        }, null);
        if (disposed || signal.aborted) { disposeEntry?.(); resolve(undefined); return; }
        signal.addEventListener('abort', abort, { once: true });
        batch(() => {
          if (!entries().length) dismissed = false;
          setEntries(current => [...current, entry]);
          ui.changed(1);
        });
      });
    }
    return {
      request,
      pendingCount: () => untrack(() => entries().length),
      review,
      setActive(active: boolean) { if (!disposed) untrack(active ? open : suspend); },
      dispose() {
        if (disposed) return;
        disposed = true;
        // Disposal may run inside another Solid update. Retire the banner here
        // rather than relying on a queued render effect that is being destroyed.
        batch(() => {
          suspend();
          const pending = entries();
          disposeRoot();
          for (const entry of pending) entry.finish();
          if (pending.length) ui.banner(0, review);
        });
      },
    };
  }, null);
}
