import { settingsFor, type Discovery, type ExtensionHost } from './extension-activation';
import { mountExtensionSettingsList, type ExtensionSettingsSection } from './settings-list';

export interface SettingsEntry {
  found: Discovery;
  runtime?: { readonly ready: boolean };
  error?: string;
  busy?: 'Activating' | 'Approving' | 'Disabling';
}

export const extensionDirectory = (slot: string) => slot.startsWith('global:')
  ? 'extensions/' + slot.slice('global:'.length) + ' beside global settings'
  : '.nimrod/extensions/' + slot;

const mounted = new WeakMap<HTMLElement, ReturnType<typeof mountExtensionSettingsList>>();

export function disposeExtensionSettings(container: HTMLElement) {
  mounted.get(container)?.dispose();
  mounted.delete(container);
}

export function renderExtensionSettings<Entry extends SettingsEntry>(container: HTMLElement, host: ExtensionHost, entries: Entry[],
  loading: boolean, blocked: boolean, toggle: (entry: Entry) => void,
  configure: (entry: Entry, field: string, value: string) => Promise<void>) {
  const sections = new Map<string, ExtensionSettingsSection>();
  for (const entry of entries) {
    const { found, busy, error } = entry;
    const status = busy ?? (entry.runtime?.ready ? 'Active' : found.trusted ? 'Activation failed: ' + (error ?? 'Reload customizations') : found.denied ? 'Denied' : 'Not approved');
    sections.set(found.slot + ':' + found.fingerprint, {
      manifest: found.manifest, trusted: found.trusted, blocked: !!busy || blocked,
      status: extensionDirectory(found.slot) + ' · ' + status,
      values: settingsFor(host, found),
      toggle: () => toggle(entry),
      configure: (field, value) => configure(entry, field, value),
      feedback: (id, failure) => host.feedback(id, 'Save extension setting', undefined, failure ? String(failure) : undefined),
    });
  }
  const inventory = { sections, loading };
  const view = mounted.get(container);
  if (view) view.update(inventory);
  else mounted.set(container, mountExtensionSettingsList(container, inventory));
}
