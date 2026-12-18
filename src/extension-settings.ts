import { batch, createMemo, createRenderEffect, createRoot, createSignal, onCleanup, type Accessor } from 'solid-js';
import { keyedRows, orderRows } from './extension-rows';
import { settingsFor, type ExtensionHost } from './extension-activation';
import type { Discovery } from './extension-activation';

export interface SettingsEntry {
  found: Discovery;
  runtime?: { readonly ready: boolean };
  error?: string;
  busy?: 'Activating' | 'Approving' | 'Disabling';
}

export const extensionDirectory = (slot: string) => '.nimrod/extensions/' + slot;

interface Section {
  found: Discovery;
  status: string;
  blocked: boolean;
  values: Record<string, string>;
  toggle(): void;
  configure(field: string, value: string): Promise<void>;
  feedback(id: string, error?: unknown): void;
}

function mountSettings(container: HTMLElement) {
  return createRoot(dispose => {
    const doc = container.ownerDocument;
    const [sections, setSections] = createSignal(new Map<string, Section>());
    const [empty, setEmpty] = createSignal('');
    const message = doc.createTextNode('');
    container.replaceChildren();
    createRenderEffect(() => {
      if (!empty()) { message.remove(); return; }
      message.data = empty();
      if (!message.parentNode) container.append(message);
    });

    // A section lives for one manifest fingerprint. Its field schema is fixed,
    // but approval, activation, callbacks and saved values are live snapshots.
    function mount(_key: string, data: Accessor<Section>) {
      const { manifest } = data().found;
      const section = doc.createElement('section');
      const heading = doc.createElement('h3'); heading.textContent = manifest.name;
      const state = doc.createElement('p'); state.className = 'settings-hint';
      const toggle = doc.createElement('button'); toggle.type = 'button';
      toggle.onclick = () => data().toggle();
      const status = createMemo(() => data().status);
      const trusted = createMemo(() => data().found.trusted);
      const disabled = createMemo(() => data().blocked);
      createRenderEffect(() => { state.textContent = status(); });
      createRenderEffect(() => { toggle.textContent = trusted() ? 'Disable extension' : 'Enable extension…'; });
      createRenderEffect(() => { toggle.disabled = disabled(); });
      const group = doc.createElement('div'); group.className = 'settings-group';
      section.append(heading, state, toggle, group);
      onCleanup(() => { toggle.onclick = null; section.remove(); });

      for (const field of manifest.settings ?? []) {
        const row = doc.createElement('div'); row.className = 'settings-row';
        const label = doc.createElement('label'), hint = doc.createElement('p');
        const input = field.choices?.length ? doc.createElement('select') : doc.createElement('input');
        if (input instanceof doc.defaultView!.HTMLSelectElement) {
          for (const value of field.choices!) input.add(new doc.defaultView!.Option(value, value));
        } else {
          input.maxLength = 1024; input.spellcheck = false;
          input.onkeydown = event => {
            if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); input.blur(); }
          };
        }
        input.id = 'project-extension-setting-' + manifest.id + ':' + field.id;
        label.htmlFor = input.id; label.textContent = field.label;
        hint.className = 'settings-hint settings-row-note'; hint.id = input.id + '-hint'; hint.textContent = field.description;
        input.setAttribute('aria-describedby', hint.id);
        const slot = doc.createElement('div'); slot.className = 'settings-field'; slot.append(input);
        row.append(label, slot, hint); group.append(row);

        // Native editing, including composition and commit-on-change, stays
        // local. A management update must not write through a newer draft.
        const saved = createMemo(() => data().values[field.id] ?? '');
        createRenderEffect(() => {
          const value = saved();
          if (doc.activeElement !== input && input.value !== value) input.value = value;
        });
        input.onchange = () => {
          const action = data();
          const notify = (error?: unknown) => action.feedback(input.id, error);
          void action.configure(field.id, input.value).then(() => notify(), notify);
        };
        onCleanup(() => { input.onchange = input.onkeydown = null; });
      }
      return section;
    }

    const reconcile = keyedRows(mount);
    createRenderEffect(() => { orderRows(container, reconcile(sections()).values()); });
    onCleanup(() => { message.remove(); mounted.delete(container); });
    return {
      dispose,
      update(next: Map<string, Section>, loading: boolean) {
        batch(() => {
          setSections(next);
          setEmpty(next.size ? '' : loading ? 'Discovering extensions…' : 'No project extension found.');
        });
      },
    };
  }, null);
}

const mounted = new WeakMap<HTMLElement, ReturnType<typeof mountSettings>>();

export function disposeExtensionSettings(container: HTMLElement) {
  mounted.get(container)?.dispose();
}

export function renderExtensionSettings<Entry extends SettingsEntry>(container: HTMLElement, host: ExtensionHost, entries: Entry[],
  loading: boolean, blocked: boolean, toggle: (entry: Entry) => void,
  configure: (entry: Entry, field: string, value: string) => Promise<void>) {
  let view = mounted.get(container);
  if (!view) {
    view = mountSettings(container);
    mounted.set(container, view);
  }
  const sections = new Map<string, Section>();
  for (const entry of entries) {
    const { found, busy, error } = entry;
    const status = busy ?? (entry.runtime?.ready ? 'Active' : found.trusted ? 'Activation failed: ' + (error ?? 'Reload customizations') : 'Not approved');
    sections.set(found.slot + ':' + found.fingerprint, {
      found, blocked: !!busy || blocked,
      status: extensionDirectory(found.slot) + '/' + (found.manifest.entry ?? 'extension.js') + ' · ' + status,
      values: settingsFor(host, found),
      toggle: () => toggle(entry),
      configure: (field, value) => configure(entry, field, value),
      feedback: (id, failure) => host.feedback(id, 'Save extension setting', undefined, failure ? String(failure) : undefined),
    });
  }
  view.update(sections, loading);
}
