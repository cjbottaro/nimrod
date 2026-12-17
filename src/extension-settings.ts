import { settingsFor, type ExtensionHost } from './extension-activation';
import type { Discovery } from './extension-activation';

export interface SettingsEntry {
  found: Discovery;
  runtime?: { readonly ready: boolean };
  error?: string;
  busy?: 'Activating' | 'Approving' | 'Disabling';
}

export const extensionDirectory = (slot: string) => '.nimrod/extensions/' + slot;

export function renderExtensionSettings<Entry extends SettingsEntry>(container: HTMLElement, host: ExtensionHost, entries: Entry[],
  loading: boolean, blocked: boolean, toggle: (entry: Entry) => void,
  configure: (entry: Entry, field: string, value: string) => Promise<void>) {
  const document = container.ownerDocument;
  if (!entries.length) { container.textContent = loading ? 'Discovering extensions…' : 'No project extension found.'; return; }
  container.replaceChildren(...entries.map(entry => {
    const { found, busy, error } = entry, { manifest } = found;
    const section = document.createElement('section');
    const heading = document.createElement('h3'); heading.textContent = manifest.name;
    const state = document.createElement('p'); state.className = 'settings-hint';
    state.textContent = extensionDirectory(found.slot) + '/extension.js · ' + (busy ?? (entry.runtime?.ready ? 'Active' : found.trusted ? 'Activation failed: ' + (error ?? 'Reload customizations') : 'Not approved'));
    const toggleButton = document.createElement('button'); toggleButton.type = 'button';
    toggleButton.textContent = found.trusted ? 'Disable extension' : 'Enable extension…';
    toggleButton.disabled = !!busy || blocked;
    toggleButton.onclick = () => { void toggle(entry); };
    section.append(heading, state, toggleButton);
    const group = document.createElement('div'); group.className = 'settings-group';
    const values = settingsFor(host, found);
    for (const field of manifest.settings ?? []) {
      const row = document.createElement('div'); row.className = 'settings-row';
      const label = document.createElement('label'), hint = document.createElement('p');
      const input = field.choices?.length ? document.createElement('select') : document.createElement('input');
      if (input instanceof document.defaultView!.HTMLSelectElement) {
        for (const value of field.choices!) input.add(new document.defaultView!.Option(value, value));
      } else { input.maxLength = 1024; input.spellcheck = false; }
      input.id = 'project-extension-setting-' + manifest.id + ':' + field.id;
      label.htmlFor = input.id; label.textContent = field.label;
      input.value = values[field.id] ?? '';
      hint.className = 'settings-hint settings-row-note'; hint.id = input.id + '-hint'; hint.textContent = field.description;
      input.setAttribute('aria-describedby', hint.id);
      const slot = document.createElement('div'); slot.className = 'settings-field'; slot.append(input);
      input.onchange = () => {
        const notify = (error?: unknown) => host.feedback(input.id, 'Save extension setting', undefined, error ? String(error) : undefined);
        void configure(entry, field.id, input.value).then(() => notify(), notify);
      };
      if (input.tagName === 'INPUT') input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); input.blur(); } };
      row.append(label, slot, hint); group.append(row);
    }
    section.append(group);
    return section;
  }));
}
