import { createRenderEffect, createSignal, onCleanup, type Accessor, type Setter } from 'solid-js';
import { createRetainedDecision, type DecisionControls, type RetainedDecisionUi } from '../retained-decision';
import { createSafeMarkdownRenderer, type SafeMarkdownRenderer } from '../pi/safe-markdown';

export interface CopilotPlanDecision { approved: boolean; selectedAction?: string; feedback?: string; }
export interface CopilotPlanUi extends RetainedDecisionUi {
  document: Document;
  feedback(revision: boolean, current: string): Promise<string | undefined>;
  cancelFeedback(): void;
  openLink(href: string): Promise<unknown>;
  error(message: string): void;
}
export function copilotPlanActionLabel(action: string): string {
  return action === 'interactive' ? 'Continue interactively' : action === 'autopilot' ? 'Continue with Autopilot'
    : action === 'exit_only' ? 'Finish planning' : action;
}
/** Retain the SDK plan callback independently of its picker. No continuation prompts or mode mutations. */
export class CopilotPlanInteraction {
  private picker: ReturnType<typeof createRetainedDecision<CopilotPlanDecision>>;
  private feedbackGeneration = 0;
  private feedbackActive = false;
  private markdown: SafeMarkdownRenderer;
  constructor(private ui: CopilotPlanUi) {
    this.markdown = createSafeMarkdownRenderer(ui.document.defaultView!);
    this.picker = createRetainedDecision<CopilotPlanDecision>(ui, 'Plan review', () => {
      this.feedbackGeneration++;
      this.feedbackActive = false;
      ui.cancelFeedback();
    });
  }
  get pendingCount(): number { return this.picker.pendingCount(); }

  request(request: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<CopilotPlanDecision | undefined> {
    return this.picker.request(signal, control => {
      if (!Array.isArray(request.actions) || !request.actions.length
        || !request.actions.every(action => typeof action === 'string' && action.length > 0))
        throw new Error('Copilot did not supply valid plan continuation choices.');
      const actions = [...request.actions] as string[];
      const recommended = typeof request.recommendedAction === 'string' ? request.recommendedAction : undefined;
      // Even saving the same feedback returns to the choices, with the original picker reset.
      const [feedback, setFeedback] = createSignal('', { equals: false });
      const preview = this.ui.document.createElement('div'); preview.className = 'copilot-plan-preview typography-prose';
      preview.tabIndex = 0; preview.setAttribute('aria-label', 'Copilot plan');
      const plan = this.ui.document.createElement('div'); plan.className = 'markdown';
      plan.innerHTML = this.markdown.render(typeof request.planContent === 'string' && request.planContent
        ? request.planContent : typeof request.summary === 'string' ? request.summary : 'Copilot finished planning.');
      // This is a review preview, not a second transcript/code-action owner.
      for (const toolbar of plan.querySelectorAll('.code-block-header')) toolbar.remove();
      const feedbackPreview = this.ui.document.createElement('p');
      preview.append(plan, feedbackPreview);
      createRenderEffect(() => {
        const value = feedback();
        feedbackPreview.textContent = value ? `Feedback: ${value}` : '';
        feedbackPreview.hidden = !value;
      });
      const canChoose = () => !this.feedbackActive && control.current();
      const openLink = (event: MouseEvent) => {
        const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
        if (!link) return;
        event.preventDefault();
        if (canChoose()) void this.ui.openLink(link.getAttribute('href')!).catch(error => this.ui.error(String(error)));
      };
      preview.addEventListener('click', openLink);
      onCleanup(() => preview.removeEventListener('click', openLink));

      return { preview, choices: () => {
        const hasFeedback = !!feedback();
        return { items: [
          ...actions.map((action, index) => ({ id: `action:${index}`, label: copilotPlanActionLabel(action),
            badge: action === recommended ? 'Recommended' : undefined,
            run: () => {
              if (!canChoose()) return;
              const value = feedback();
              control.finish({ approved: true, selectedAction: action, ...(value ? { feedback: value } : {}) });
            } })),
          { id: 'feedback', label: hasFeedback ? 'Edit feedback…' : 'Add feedback…', detail: 'Optional feedback to accompany approval',
            run: () => this.enterFeedback(control, false, feedback, setFeedback) },
          { id: 'revise', label: 'Request changes…', detail: 'Return feedback without approving implementation',
            run: () => this.enterFeedback(control, true, feedback, setFeedback) },
          { id: 'decline', label: 'Decline plan', detail: 'Decline this request without submitting feedback',
            run: () => { if (canChoose()) control.finish({ approved: false }); } },
        ] };
      } };
    });
  }
  setActive(active: boolean): void { this.picker.setActive(active); }
  review(): void { this.picker.review(); }

  private async enterFeedback(control: DecisionControls<CopilotPlanDecision>, revision: boolean,
    currentFeedback: Accessor<string>, saveFeedback: Setter<string>): Promise<void> {
    if (this.feedbackActive || !control.current()) return;
    this.feedbackActive = true;
    const generation = ++this.feedbackGeneration;
    try {
      const value = await this.ui.feedback(revision, currentFeedback());
      if (generation !== this.feedbackGeneration) return;
      this.feedbackActive = false;
      if (!control.current()) return;
      if (value === undefined) { control.page()?.focus(); return; }
      const feedback = value.trim();
      if (revision) {
        if (!feedback) { this.ui.error('Enter the requested changes. The plan is still waiting for review.'); control.page()?.focus(); return; }
        control.finish({ approved: false, feedback });
      } else {
        saveFeedback(feedback);
        control.page()?.focus();
      }
    } catch (error) {
      if (generation === this.feedbackGeneration) {
        this.feedbackActive = false; this.ui.error(String(error)); control.page()?.focus();
      }
    }
  }
  dispose(): void { this.picker.dispose(); }
}
