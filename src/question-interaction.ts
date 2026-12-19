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
      if (freeform && !choices.length && !allowIgnore) {
        return this.directAnswer(control, preview, question, maxAnswerLength);
      }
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

  private directAnswer(control: DecisionControls<QuestionAnswer>, preview: HTMLElement, question: string, maxAnswerLength?: number) {
    const field = this.ui.document.createElement('textarea');
    field.className = 'question-answer-input';
    field.rows = 2;
    field.setAttribute('aria-label', question);
    field.placeholder = 'Type your answer…';
    preview.append(field);
    const submit = () => {
      if (!field.isConnected || !control.current()) return;
      const answer = field.value;
      field.setCustomValidity(answerError(answer, maxAnswerLength) ?? '');
      if (!field.reportValidity()) { field.focus(); return; }
      control.finish({ answer, wasFreeform: true });
    };
    field.addEventListener('input', () => field.setCustomValidity(''));
    field.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat) submit();
    });
    return { preview, choices: () => ({ presentation: 'form' as const, items: [{ id: 'submit', label: 'Submit answer', run: submit }] }) };
  }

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
      const error = answerError(answer, maxAnswerLength);
      if (error) {
        this.ui.error(error);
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

function answerError(answer: string, maxAnswerLength?: number): string | undefined {
  if (!answer.trim()) return 'Enter a non-empty answer. The question is still waiting.';
  if (maxAnswerLength !== undefined && answer.length > maxAnswerLength) return `Use at most ${maxAnswerLength} characters. The question is still waiting.`;
}
