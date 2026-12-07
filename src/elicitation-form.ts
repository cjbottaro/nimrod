import { PermissionPicker } from './permission-picker';
import type { HarnessSessionHost } from './harness-host';
type FormRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is FormRecord => !!v && typeof v === 'object' && !Array.isArray(v);
interface FormReply { action: 'accept' | 'decline' | 'cancel'; content?: FormRecord }

const invalid = (): never => { throw new Error('Unsupported or invalid question schema'); };
const string = (x: unknown) => typeof x === 'string' ? x : undefined;
function options(items: FormRecord): { value: string; label: string }[] {
  const values = items.enum ?? items.oneOf ?? items.anyOf;
  if (!Array.isArray(values) || !values.length || values.length > 256) return invalid();
  const choices = values.map((v, i) => typeof v === 'string' ? { value: v, label: Array.isArray(items.enumNames) ? string(items.enumNames[i]) ?? v : v }
    : isRecord(v) && typeof v.const === 'string' ? { value: v.const, label: string(v.title) ?? v.const } : invalid());
  if (new Set(choices.map(c => c.value)).size !== choices.length) return invalid();
  return choices;
}

// The controls stay with the pending request across dismissal/navigation. Only
// explicit Submit reads them for a wire response; no draft or history storage.
export function formFields(doc: Document, params: FormRecord) {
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
  const heading = doc.createElement('p'); heading.textContent = string(params.message) ?? ''; root.append(heading);
  const guidance = doc.createElement('p'); guidance.textContent = 'Review your answers before submitting. Do not enter credentials.'; root.append(guidance);
  const fields: (() => [string, unknown] | undefined)[] = [];
  for (const [key, spec] of entries) {
    if (!isRecord(spec) || !key || key.length > 256 ||
      !known(spec, ['type', 'title', 'description', 'default', 'enum', 'enumNames', 'oneOf', 'items',
        'minLength', 'maxLength', 'format', 'minimum', 'maximum', 'minItems', 'maxItems'])) return invalid();
    const label = doc.createElement('label'), title = doc.createElement('strong');
    const needed = required.includes(key);
    title.textContent = (string(spec.title) || key) + (needed ? ' (required)' : ''); label.append(title);
    if (typeof spec.description === 'string') { const hint = doc.createElement('span'); hint.textContent = spec.description; label.append(hint); }
    let control: HTMLSelectElement | HTMLInputElement, read: () => unknown;
    if (spec.type === 'boolean' || spec.type === 'array' || spec.enum || spec.oneOf) {
      const multi = spec.type === 'array';
      if (multi && (!isRecord(spec.items) || spec.items.type !== 'string')) return invalid();
      const choices = spec.type === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
        : multi || spec.type === 'string' ? options(multi ? spec.items as FormRecord : spec) : invalid();
      const select = doc.createElement('select'); control = select; select.multiple = multi;
      if (!multi) { const empty = doc.createElement('option'); empty.value = ''; empty.textContent = 'Not answered'; select.append(empty); }
      choices.forEach(({ value, label }, i) => {
        const option = doc.createElement('option'); option.value = String(i); option.textContent = label;
        option.selected = multi ? Array.isArray(spec.default) && spec.default.includes(value) : spec.default !== undefined && String(spec.default) === value;
        select.append(option);
      });
      read = () => {
        if (multi) {
          const selected = [...select.selectedOptions].map(o => choices[Number(o.value)].value);
          if (!needed && !selected.length) return undefined;
          if (selected.length < Number(spec.minItems ?? 0) || selected.length > Number(spec.maxItems ?? Infinity)) throw new Error('Check the number of selected choices.');
          return selected.length || needed ? selected : undefined;
        }
        if (!select.value) return undefined;
        const value = choices[Number(select.value)].value;
        return spec.type === 'boolean' ? value === 'true' : value;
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
    }
    control.required = needed;
    control.addEventListener('input', () => control.setCustomValidity(''));
    control.addEventListener('keydown', e => { const event = e as KeyboardEvent;
      if (event.key !== 'Escape') { event.stopPropagation(); if (event.key === 'Enter' && control.tagName === 'INPUT') event.preventDefault(); }
    });
    fields.push(() => {
      control.setCustomValidity('');
      try {
        const value = read();
        if (needed && value === undefined) control.setCustomValidity('Answer this required question.');
        if (control.reportValidity()) return value === undefined ? undefined : [key, value];
      } catch (error) { control.setCustomValidity((error as Error).message); control.reportValidity(); }
      throw new Error('Incomplete answer');
    });
    label.append(control); root.append(label);
  }
  return { root, answers: () => Object.fromEntries(fields.flatMap(field => { const entry = field(); return entry ? [entry] : []; })) };
}

export function elicitationForms(host: HarnessSessionHost, label: string) {
  const { ui, effects } = host;
  const picker = new PermissionPicker<FormReply['action']>({
    canPresent: ui.canPresent, changed: effects.input,
    start: dismiss => ui.palette.startRetainedSelection(`${label} question`, dismiss),
    banner(count, review) {
      if (!count) { effects.resolve('elicitation-questions'); return; }
      effects.notice({ id: 'elicitation-questions', operation: `${label} questions`, presentation: 'pending-action', severity: 'info', dismissible: false,
        message: `Waiting for input · ${count} ${count === 1 ? 'question' : 'questions'}`,
        actions: [{ label: 'Answer question', enabled: ui.canPresent, run: review }] });
    },
  });
  const request = async (params: FormRecord, signal: AbortSignal): Promise<FormReply> => {
    if (signal.aborted) return { action: 'cancel' };
    let form: ReturnType<typeof formFields>;
    try { form = formFields(ui.document, params); } catch {
      effects.notice({ id: 'elicitation-format', operation: `${label} question`, message: 'This question format is unsupported. No answer was supplied.' });
      return { action: 'decline' };
    }
    let content: Record<string, unknown> | undefined;
    const result = picker.request(form.root, [
      { id: 'submit', label: 'Submit answers', value: 'accept', validate() { try { content = form.answers(); return true; } catch { return false; } } },
      { id: 'decline', label: 'Decline question', value: 'decline' }, { id: 'cancel', label: 'Cancel question', value: 'cancel' },
    ], signal);
    if (host.ownership.token) effects.attention('input', host.ownership.token, label, undefined, signal);
    const action = await result;
    return action === 'accept' && !signal.aborted ? { action, content } : { action: action === 'decline' ? action : 'cancel' };
  };
  return { request, setActive: (active: boolean) => picker.setActive(active), dispose: () => picker.dispose() };
}
