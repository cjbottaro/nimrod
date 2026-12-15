import type { RetainedSelectionRequest } from './command-palette';

export interface PermissionPickerUi {
  canPresent(): boolean;
  start(dismiss: () => void): RetainedSelectionRequest | undefined;
  changed(delta: number): void;
  last?: string;
  banner(count: number, review: () => void): void;
}
export interface PermissionChoice<T> { id: string; label: string; detail?: string; value: T; validate?(): boolean; }
interface Pending<T> {
  preview: HTMLElement;
  choices: readonly PermissionChoice<T>[];
  signal: AbortSignal;
  finish(value: T | undefined): void;
}

/** Retain FIFO decisions independently of active page or selected session.
 * The adapter supplies the preview and maps choices to native outcomes. */
export class PermissionPicker<T> {
  private pending: Pending<T>[] = [];
  private page?: RetainedSelectionRequest;
  private shown?: Pending<T>;
  private dismissed = false;
  private disposed = false;
  constructor(private ui: PermissionPickerUi) {}
  request(preview: HTMLElement, choices: readonly PermissionChoice<T>[], signal: AbortSignal): Promise<T | undefined> {
    if (signal.aborted || this.disposed) return Promise.resolve(undefined);
    return new Promise(resolve => {
      let settled = false;
      const entry: Pending<T> = { preview, choices, signal, finish: value => {
        if (settled) return; settled = true; signal.removeEventListener('abort', abort);
        this.pending.splice(this.pending.indexOf(entry), 1); this.ui.changed(-1); resolve(value); this.sync();
      } };
      const abort = () => entry.finish(undefined);
      signal.addEventListener('abort', abort, { once: true });
      if (!this.pending.length) this.dismissed = false;
      this.pending.push(entry); this.ui.changed(1); this.sync();
    });
  }
  setActive(active: boolean): void { if (!active) this.suspend(); else if (!this.dismissed) this.open(); }
  review(): void { if (this.disposed || !this.ui.canPresent()) return; this.dismissed = false; this.open(); }
  private open(): void {
    if (this.disposed || this.dismissed || !this.pending.length || !this.ui.canPresent()) return;
    if (!this.page?.isCurrent()) this.page = this.ui.start(() => { this.page = undefined; this.shown = undefined; this.dismissed = true; });
    this.show();
  }
  private show(): void {
    const entry = this.pending[0], page = this.page; if (!entry || !page?.isCurrent()) return;
    page.remaining(this.pending.length > 1 ? `${this.pending.length - 1} more` : this.ui.last ?? 'Last request');
    if (this.shown === entry) return; this.shown = entry;
    page.show({ items: entry.choices.map(choice => ({ ...choice, run: () => {
      if (!this.disposed && !entry.signal.aborted && this.ui.canPresent() && page.isCurrent() && this.pending[0] === entry && (!choice.validate || choice.validate())) entry.finish(choice.value);
    } })) }, entry.preview);
  }
  private suspend(): void { const dismissed = this.dismissed; this.page?.cancel(); this.page = undefined; this.shown = undefined; this.dismissed = dismissed; }
  private sync(): void {
    if (!this.pending.length) { this.suspend(); this.ui.banner(0, () => this.review()); this.dismissed = false; return; }
    this.ui.banner(this.pending.length, () => this.review());
    if (this.page?.isCurrent()) this.show(); else if (!this.dismissed) this.open();
  }
  dispose(): void { if (this.disposed) return; this.disposed = true; this.suspend(); for (const entry of [...this.pending]) entry.finish(undefined); }
}
