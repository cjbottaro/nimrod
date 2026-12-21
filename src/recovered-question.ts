import { createRetainedDecision } from './retained-decision';
import type { HarnessSessionHost } from './harness-host';

export interface RecoverableQuestion {
  question: string;
  choices: string[];
  freeform: boolean;
}

/** Only presentation data. Never retain a callback ID, prefill, or user answer. */
export function recoverableQuestion(question: unknown, choices: unknown, freeform: unknown): RecoverableQuestion | undefined {
  if (typeof question !== 'string' || !question.trim() || question.length > 16_384 || !Array.isArray(choices) || choices.length > 100 ||
    choices.some(choice => typeof choice !== 'string' || !choice.trim() || choice.length > 2048) ||
    typeof freeform !== 'boolean' || !freeform && !choices.length) return;
  return { question, choices: [...choices], freeform };
}

export function recoveredReply(question: string, answer: string): string {
  return `Reply to your earlier question:\n${question}\n\nMy answer:\n${answer}`;
}

/** Recovery is a normal new message, not a harness decision or an input lock. */
export function recoveredQuestionPicker(host: HarnessSessionHost) {
  const { ui, effects } = host;
  const id = 'recovered-question';
  const picker = createRetainedDecision<string>({
    canPresent: ui.canPresent,
    start: dismiss => ui.palette.startRetainedSelection('Unanswered question', dismiss, 'form'),
    changed() {},
    banner(count, review) {
      if (!count) { effects.resolve(id); return; }
      effects.notice({ id, operation: 'Unanswered question', message: 'Unanswered question from your previous turn',
        presentation: 'pending-action', severity: 'info', dismissible: false,
        actions: [{ label: 'Review question', enabled: ui.canPresent, run: review }] });
    },
  }, '');
  return {
    setActive: picker.setActive,
    dispose: picker.dispose,
    request(question: RecoverableQuestion, signal: AbortSignal) {
      return picker.request(signal, control => {
        const doc = ui.document;
        const preview = doc.createElement('section'); preview.className = 'acp-form';
        const prompt = doc.createElement('p'); prompt.textContent = question.question;
        const guidance = doc.createElement('p'); guidance.className = 'modal-description'; guidance.textContent = 'This reply will be sent as a new message.';
        preview.append(prompt, guidance);
        const select = doc.createElement('select');
        if (question.choices.length) {
          select.setAttribute('aria-label', 'Suggested answers');
          for (const [index, label] of ['Choose an answer…', ...question.choices].entries()) {
            const option = doc.createElement('option'); option.value = String(index); option.textContent = label; select.append(option);
          }
        }
        const input = doc.createElement('textarea'); input.className = 'question-answer-input'; input.rows = 2;
        input.setAttribute('aria-label', 'Your answer'); input.placeholder = 'Type your answer…'; input.maxLength = 65_536;
        if (question.freeform) preview.append(input);
        if (question.choices.length) preview.append(select);
        const submit = () => {
          if (!control.current()) return;
          const answer = input.value.trim() ? input.value : question.choices[Number(select.value) - 1];
          const field = question.freeform ? input : select;
          field.setCustomValidity(answer ? '' : 'Enter or choose an answer.');
          if (field.reportValidity() && answer) control.finish(answer);
        };
        input.addEventListener('input', () => { input.setCustomValidity(''); if (input.value.trim()) select.selectedIndex = 0; });
        select.addEventListener('change', () => { select.setCustomValidity(''); input.setCustomValidity(''); if (select.selectedIndex > 0) input.value = ''; });
        input.addEventListener('keydown', event => {
          if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
          event.preventDefault(); if (!event.repeat) submit();
        });
        return { preview, choices: () => ({ items: [
          { id: 'dismiss', label: 'Discard question', run: () => { if (control.current()) control.finish(''); } },
          { id: 'reply', label: 'Send reply', run: submit },
        ] }) };
      });
    },
  };
}
