import { createRetainedDecision, type RetainedDecisionUi } from './retained-decision';

export interface PermissionPickerUi extends RetainedDecisionUi { last?: string; }
export interface PermissionChoice<T> { id: string; label: string; detail?: string; value: T; validate?(): boolean; }

/** Retain FIFO decisions independently of active page or selected session.
 * The adapter supplies the preview and maps choices to native outcomes. */
export class PermissionPicker<T> {
  private picker: ReturnType<typeof createRetainedDecision<T>>;
  constructor(ui: PermissionPickerUi) { this.picker = createRetainedDecision<T>(ui, ui.last ?? 'Last request'); }

  request(preview: HTMLElement, choices: readonly PermissionChoice<T>[], signal: AbortSignal): Promise<T | undefined> {
    return this.picker.request(signal, control => ({ preview, choices: () => ({
      items: choices.map(choice => ({ ...choice, run: () => {
        if (control.current() && (!choice.validate || choice.validate())) control.finish(choice.value);
      } })),
    }) }));
  }
  setActive(active: boolean): void { this.picker.setActive(active); }
  review(): void { this.picker.review(); }
  dispose(): void { this.picker.dispose(); }
}
