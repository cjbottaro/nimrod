import { createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import { PermissionPicker } from './permission-picker';
import type { HarnessSessionHost } from './harness-host';
type FormRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is FormRecord => !!v && typeof v === 'object' && !Array.isArray(v);
interface FormReply { action: 'accept' | 'decline' | 'cancel'; content?: FormRecord }

const invalid = (): never => { throw new Error('Unsupported or invalid question schema'); };
const string = (x: unknown) => typeof x === 'string' ? x : undefined;
function options(items: FormRecord): { value: string; label: string; detail?: string }[] {
  const values = items.enum ?? items.oneOf ?? items.anyOf;
  if (!Array.isArray(values) || !values.length || values.length > 256) return invalid();
  const choices = values.map((v, i) => typeof v === 'string' ? { value: v, label: Array.isArray(items.enumNames) ? string(items.enumNames[i]) ?? v : v }
    : isRecord(v) && typeof v.const === 'string' ? { value: v.const, label: string(v.title) ?? v.const, detail: string(v.description) } : invalid());
  if (new Set(choices.map(c => c.value)).size !== choices.length) return invalid();
  return choices;
}

// The controls stay with the pending request across dismissal/navigation. Only
// explicit Submit reads them for a wire response; no draft or history storage.
export function formFields(doc: Document, params: FormRecord, requireAnswer = false) {
  return createRoot(dispose => {
    try { return { ...createFields(doc, params, requireAnswer), dispose }; }
    catch (error) { dispose(); throw error; }
  });
}

function createFields(doc: Document, params: FormRecord, requireAnswer: boolean) {
  const schema = params.requestedSchema;
  if (!isRecord(schema) || schema.type !== 'object' || !isRecord(schema.properties)) return invalid();
  const known = (obj: FormRecord, keys: string[]) => Object.keys(obj).every(k => k === '_meta' || keys.includes(k));
  if (!known(schema, ['type', 'title', 'description', 'properties', 'required', 'additionalProperties'])) return invalid();
  const properties = schema.properties;
  const required = schema.required ?? [];
  if (!Array.isArray(required) || !required.every(k => typeof k === 'string' && Object.hasOwn(properties, k))) return invalid();
  const entries = Object.entries(schema.properties);
  if (!entries.length || entries.length > 48) return invalid();
  const root = doc.createElement('section'); root.className = 'acp-form';
  const listen = (node: HTMLElement, type: 'input' | 'change', listener: () => void) => {
    node.addEventListener(type, listener);
    onCleanup(() => node.removeEventListener(type, listener));
  };
  const [feedbackText, setFeedbackText] = createSignal('');
  const heading = doc.createElement('p'); heading.textContent = string(params.message) ?? ''; root.append(heading);
  heading.hidden = !heading.textContent;
  const guidance = doc.createElement('p'); guidance.className = 'modal-description'; guidance.textContent = 'Do not enter credentials.'; root.append(guidance);
  const fields: (() => [string, unknown] | undefined)[] = [];
  for (const [index, [key, spec]] of entries.entries()) {
    if (!isRecord(spec) || !key || key.length > 256 ||
      !known(spec, ['type', 'title', 'description', 'default', 'enum', 'enumNames', 'oneOf', 'items',
        'minLength', 'maxLength', 'format', 'minimum', 'maximum', 'minItems', 'maxItems'])) return invalid();
    const needed = required.includes(key);
    const isChoice = spec.type === 'boolean' || spec.type === 'array' || !!(spec.enum || spec.oneOf);
    const field = doc.createElement(isChoice ? 'fieldset' : 'label');
    const title = doc.createElement(isChoice ? 'legend' : 'strong');
    title.textContent = (string(spec.title) || key) + (needed ? ' (required)' : ''); field.append(title);
    if (typeof spec.description === 'string') { const hint = doc.createElement('span'); hint.textContent = spec.description; field.append(hint); }
    let control: HTMLInputElement, read: () => unknown;
    const [fieldError, setFieldError] = createSignal('');
    if (isChoice) {
      const multi = spec.type === 'array';
      if (multi && (!isRecord(spec.items) || spec.items.type !== 'string')) return invalid();
      const choices: ReturnType<typeof options> = spec.type === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
        : multi || spec.type === 'string' ? options(multi ? spec.items as FormRecord : spec) : invalid();
      function choice(label: string, checked: boolean, detail?: string) {
        const row = doc.createElement('label'); row.className = 'acp-form-choice';
        const input = doc.createElement('input'); input.type = multi ? 'checkbox' : 'radio';
        input.name = `elicitation-choice-${index}`; input.checked = checked;
        const text = doc.createElement('div'); text.textContent = label;
        if (detail) { const description = doc.createElement('small'); description.textContent = detail; text.append(description); }
        row.append(input, text); field.append(row);
        listen(input, 'change', () => setFieldError(''));
        return input;
      }
      const controls = choices.map(({ value, label, detail }) => choice(label,
        multi ? Array.isArray(spec.default) && spec.default.includes(value) : spec.default !== undefined && String(spec.default) === value, detail));
      control = controls[0];
      if (!multi && !needed) choice('Not answered', !controls.some(input => input.checked));
      read = () => {
        const selected = choices.filter((_, i) => controls[i].checked).map(choice => choice.value);
        if (multi) {
          if (!needed && !selected.length) return undefined;
          if (selected.length < Number(spec.minItems ?? 0) || selected.length > Number(spec.maxItems ?? Infinity)) throw new Error('Check the number of selected choices.');
          return selected.length || needed ? selected : undefined;
        }
        return selected.length && spec.type === 'boolean' ? selected[0] === 'true' : selected[0];
      };
    } else {
      const input = doc.createElement('input'); control = input;
      if (spec.type === 'number' || spec.type === 'integer') {
        input.type = 'number'; input.step = 'any';
        if (typeof spec.minimum === 'number') input.min = String(spec.minimum);
        if (typeof spec.maximum === 'number') input.max = String(spec.maximum);
        read = () => {
          if (!input.value) return undefined;
          const n = input.valueAsNumber;
          if (!Number.isFinite(n) || spec.type === 'integer' && !Number.isSafeInteger(n)) throw new Error('Enter a valid number.');
          return n;
        };
      } else if (spec.type === 'string') {
        // Do not execute agent-supplied regexes or open URLs from a question.
        if (spec.pattern !== undefined || spec.format !== undefined && !['email', 'uri', 'date', 'date-time'].includes(String(spec.format))) return invalid();
        input.type = spec.format === 'email' ? 'email' : spec.format === 'uri' ? 'url' : spec.format === 'date' ? 'date' : 'text';
        read = () => {
          if (input.value && spec.format === 'date-time' && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(input.value) || !Number.isFinite(Date.parse(input.value)))) throw new Error('Enter a date and time with a time zone.');
          const length = [...input.value].length;
          if (length && (length < Number(spec.minLength ?? 0) || length > Number(spec.maxLength ?? Infinity))) throw new Error('Check the answer length.');
          return input.value || undefined;
        };
      } else return invalid();
      if (typeof spec.default === 'string' || typeof spec.default === 'number') input.value = String(spec.default);
      input.required = needed;
      field.append(input);
    }
    createRenderEffect(() => { control.setCustomValidity(fieldError()); });
    listen(control, 'input', () => setFieldError(''));
    fields.push(() => {
      // Read exact native values on explicit Submit, including changes made
      // without input events. Do not write to the control or sync a wire draft.
      let value: unknown, message = '';
      try {
        value = read();
        if (needed && value === undefined) message = 'Answer this required question.';
      } catch (error) { message = (error as Error).message; }
      setFieldError(message);
      // reportValidity is an imperative native widget and must see the
      // current error even if our caller is already inside a Solid batch.
      if ((control.validity.customError ? control.validationMessage : '') !== message) control.setCustomValidity(message);
      if (control.reportValidity()) return value === undefined ? undefined : [key, value];
      throw new Error('Incomplete answer');
    });
    root.append(field);
  }
  const feedback = doc.createElement('p'); feedback.setAttribute('role', 'status'); root.append(feedback);
  createRenderEffect(() => { feedback.textContent = feedbackText(); });
  listen(root, 'input', () => setFeedbackText(''));
  return { root, answers: () => {
    const answers = fields.flatMap(field => { const entry = field(); return entry ? [entry] : []; });
    if (requireAnswer && !answers.some(([, value]) => typeof value === 'string' ? value.trim() : value !== undefined)) {
      setFeedbackText('Choose an option or enter your own answer.');
      root.querySelector('input')?.focus();
      throw new Error('Incomplete answer');
    }
    return Object.fromEntries(answers);
  } };
}

export function elicitationForms(host: HarnessSessionHost, label: string) {
  const { ui, effects } = host;
  const picker = new PermissionPicker<FormReply['action']>({
    canPresent: ui.canPresent, changed: effects.input,
    start: dismiss => ui.palette.startRetainedSelection(`${label} question`, dismiss, 'form'),
    last: 'Last question',
    banner(count, review) {
      if (!count) { effects.resolve('elicitation-questions'); return; }
      effects.notice({ id: 'elicitation-questions', operation: `${label} questions`, presentation: 'pending-action', severity: 'info', dismissible: false,
        message: `Waiting for input · ${count} ${count === 1 ? 'question' : 'questions'}`,
        actions: [{ label: 'Answer question', enabled: ui.canPresent, run: review }] });
    },
  });
  const request = async (params: FormRecord, signal: AbortSignal, requireAnswer = false): Promise<FormReply> => {
    if (signal.aborted) return { action: 'cancel' };
    let form: ReturnType<typeof formFields>;
    try { form = formFields(ui.document, params, requireAnswer); } catch {
      effects.notice({ id: 'elicitation-format', operation: `${label} question`, message: 'This question format is unsupported. No answer was supplied.' });
      return { action: 'decline' };
    }
    let content: Record<string, unknown> | undefined;
    const result = picker.request(form.root, [
      { id: 'decline', label: 'Decline question', value: 'decline' }, { id: 'cancel', label: 'Cancel question', value: 'cancel' },
      { id: 'submit', label: 'Submit answers', value: 'accept', validate() { try { content = form.answers(); return true; } catch { return false; } } },
    ], signal);
    if (host.ownership.token) effects.attention('input', host.ownership.token, label, undefined, signal);
    try {
      const action = await result;
      return action === 'accept' && !signal.aborted ? { action, content } : { action: action === 'decline' ? action : 'cancel' };
    } finally { form.dispose(); }
  };
  return { request, setActive: (active: boolean) => picker.setActive(active), dispose: () => picker.dispose() };
}
