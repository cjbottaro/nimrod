import type { PaletteItem } from './command-palette';
import { createRetainedDecision, type DecisionControls, type RetainedDecisionUi } from './retained-decision';

export interface QuestionAnswer { answer: string; wasFreeform: boolean; }
export interface QuestionUi extends RetainedDecisionUi {
  document: Document;
  input(question: string, value?: string): Promise<string | undefined>;
  cancelInput(): void;
  error(message: string): void;
}
/** Consumer-facing question presentation, not a harness request/response protocol. */
export interface QuestionPrompt {
  question: string;
  header?: string;
  choices: readonly { label: string; detail?: string }[];
  freeform: boolean;
  maxAnswerLength?: number;
  /** Concrete adapter opt-in: settle locally without supplying an answer. Escape still only dismisses. */
  allowIgnore?: boolean;
}

/** Retained question presentation shared by concrete adapters; payload meaning stays with them. */
export class QuestionInteraction {
  private picker: ReturnType<typeof createRetainedDecision<QuestionAnswer>>;
  private inputGeneration = 0;
  private inputActive = false;
  constructor(private ui: QuestionUi) {
    this.picker = createRetainedDecision<QuestionAnswer>(ui, 'Last question', () => {
      this.inputGeneration++;
      this.inputActive = false;
      ui.cancelInput();
    });
  }
  get pendingCount(): number { return this.picker.pendingCount(); }

  request(request: QuestionPrompt, signal: AbortSignal): Promise<QuestionAnswer | undefined> {
    return this.picker.request(signal, control => {
      const { question, header, choices, freeform, maxAnswerLength, allowIgnore } = request;
      const preview = this.ui.document.createElement('div');
      preview.textContent = question;
      if (header) { const heading = this.ui.document.createElement('h3'); heading.textContent = header; preview.prepend(heading); }
      const canChoose = () => !this.inputActive && control.current();
      return { preview, choices: () => ({ items: [
        ...choices.map((choice, index): PaletteItem => ({ id: String(index), label: choice.label, marker: 'bullet', group: 'answers',
          ...(choice.detail === undefined ? {} : { detail: choice.detail }),
          run: () => { if (canChoose()) control.finish({ answer: choice.label, wasFreeform: false }); } })),
        ...(freeform ? [{ id: 'freeform', label: 'Enter your own answer…', marker: 'pencil' as const, group: 'actions', alwaysVisible: true,
          run: () => this.enterAnswer(control, question, maxAnswerLength) }] : []),
        ...(allowIgnore ? [{ id: 'ignore', label: 'Ignore question', marker: 'circle-slash' as const, group: 'actions',
          run: () => { if (canChoose()) control.finish(); } }] : []),
      ] }) };
    });
  }
  setActive(active: boolean): void { this.picker.setActive(active); }
  review(): void { this.picker.review(); }

  private async enterAnswer(control: DecisionControls<QuestionAnswer>, question: string, maxAnswerLength?: number): Promise<void> {
    if (this.inputActive || !control.current()) return;
    this.inputActive = true;
    const generation = ++this.inputGeneration;
    try {
      const answer = await this.ui.input(question, control.page()?.query());
      if (generation !== this.inputGeneration) return;
      this.inputActive = false;
      if (!control.current()) return;
      if (answer === undefined) { control.page()?.focus(); return; }
      if (!answer.trim() || maxAnswerLength !== undefined && answer.length > maxAnswerLength) {
        this.ui.error(!answer.trim() ? 'Enter a non-empty answer. The question is still waiting.' : `Use at most ${maxAnswerLength} characters. The question is still waiting.`);
        control.page()?.focus(); return;
      }
      control.finish({ answer, wasFreeform: true });
    } catch (error) {
      if (generation === this.inputGeneration) {
        this.inputActive = false; this.ui.error(String(error)); control.page()?.focus();
      }
    }
  }
  dispose(): void { this.picker.dispose(); }
}
