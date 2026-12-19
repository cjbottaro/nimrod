import { permissionOptions, type PermissionDecision } from '../../copilot/permissions.mjs';
import { createRetainedDecision, type DecisionControls, type RetainedDecisionUi } from '../retained-decision';
import { copilotPermissionPreview } from './permission-presentation';

export interface CopilotPermissionUi extends RetainedDecisionUi {
  document: Document;
  project?: string;
  feedback(): Promise<string | undefined>;
  cancelFeedback(): void;
  error(message: string): void;
}
/** A shared palette page owns modality/keys; this concrete owner retains SDK meaning. */
export class CopilotPermissionInteraction {
  private picker: ReturnType<typeof createRetainedDecision<PermissionDecision>>;
  private feedbackGeneration = 0;
  private feedbackActive = false;
  constructor(private ui: CopilotPermissionUi) {
    this.picker = createRetainedDecision<PermissionDecision>(ui, 'Last request', () => {
      this.feedbackGeneration++;
      this.feedbackActive = false;
      ui.cancelFeedback();
    });
  }
  get pendingCount(): number { return this.picker.pendingCount(); }

  request(request: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<PermissionDecision | undefined> {
    return this.picker.request(signal, control => {
      const preview = copilotPermissionPreview(this.ui.document, request, this.ui.project);
      const options = permissionOptions(request);
      const canChoose = () => !this.feedbackActive && control.current();
      return { preview, choices: () => ({ items: [
        ...options.map(option => ({ id: option.id, label: option.label, detail: option.detail,
          run: () => { if (canChoose()) control.finish(option.decision); } })),
        { id: 'deny', label: 'Deny', run: () => { if (canChoose()) control.finish({ kind: 'reject' }); } },
        { id: 'feedback', label: 'Deny with feedback…', detail: 'Give a reason or suggest what to do instead',
          run: () => this.denyWithFeedback(control) },
      ] }) };
    });
  }
  /** Explicit navigation may reveal undismissed work; routine streaming never calls this. */
  setActive(active: boolean): void { this.picker.setActive(active); }
  review(): void { this.picker.review(); }

  private async denyWithFeedback(control: DecisionControls<PermissionDecision>): Promise<void> {
    if (this.feedbackActive || !control.current()) return;
    this.feedbackActive = true;
    const generation = ++this.feedbackGeneration;
    try {
      const feedback = await this.ui.feedback();
      if (generation !== this.feedbackGeneration) return;
      this.feedbackActive = false;
      if (!control.current()) return;
      if (feedback === undefined) { control.page()?.focus(); return; }
      control.finish({ kind: 'reject', ...(feedback.trim() ? { feedback: feedback.trim() } : {}) });
    } catch (error) {
      if (generation === this.feedbackGeneration) {
        this.feedbackActive = false; this.ui.error(String(error));
      }
    }
  }
  dispose(): void { this.picker.dispose(); }
}
