import { activation, nativeBackend, settingsFor, type ExtensionHost, type Discovery } from './extension-activation';
import type { LifecycleEvent } from './extension-api';
import type { CustomizationReloadResult } from './customization-reload';
export { paintExtensionIndicators } from './extension-indicators';

import { renderExtensionSettings, type SettingsEntry } from './extension-settings';
interface Entry extends SettingsEntry {
  runtime?: ReturnType<typeof activation>;
}
export { extensionDirectory } from './extension-settings';

export function installProjectExtensions(window: Window, host: ExtensionHost, backend = nativeBackend) {
  let entries: Entry[] = [], disposed = false, generation = 0;
  let writes = Promise.resolve();
  let management: Promise<unknown> | undefined;
  let loading: Promise<CustomizationReloadResult['projectExtensions']> | undefined;
  const presentations = () => entries.flatMap(entry => entry.runtime?.presentation ?? []);
  const publish = () => host.presentationChanged?.(presentations());
  function clear() {
    generation++;
    const previous = entries;
    entries = [];
    host.revokeCards?.([]);
    for (const entry of previous) entry.runtime?.dispose();
  }
  async function start(entry: Entry) {
    const runtime = entry.runtime = activation(window, host, backend, entry.found);
    entry.error = undefined;
    entry.busy = 'Activating';
    try { await runtime.start(); }
    catch (error) {
      runtime.dispose();
      entry.runtime = undefined;
      entry.error = String(error);
    } finally { entry.busy = undefined; }
  }
  async function reload(): Promise<CustomizationReloadResult['projectExtensions']> {
    if (management) await management;
    await writes;
    if (disposed) return { discovered: 0, active: 0, error: 'Window closed' };
    clear();
    const epoch = generation, errors: string[] = [];
    host.changed();
    try {
      const catalog = await backend.discover();
      if (epoch !== generation) throw new Error('Extension reload cancelled');
      errors.push(...catalog.errors);
      entries = catalog.entries.map(found => ({ found }));
      const activations = entries.filter(entry => entry.found.trusted).map(start);
      host.changed();
      await Promise.all(activations);
      for (const entry of entries) if (entry.error) errors.push(entry.found.manifest.name + ': ' + entry.error);
    } catch (error) { errors.push(String(error)); }
    if (epoch !== generation) return { discovered: 0, active: 0, error: 'Extension reload cancelled' };
    const error = errors.length ? errors.join('; ') : undefined;
    host.feedback('extension-load', 'Load project extensions', undefined, error);
    return { discovered: entries.length, active: entries.filter(entry => entry.runtime?.ready).length, error };
  }
  function load() {
    return loading ??= reload().finally(() => {
      loading = undefined;
      if (!disposed) { publish(); host.changed(); }
    });
  }
  async function change(entry: Entry, enable: boolean, confirm: boolean): Promise<boolean> {
    const { found } = entry;
    entry.busy = enable ? 'Approving' : 'Disabling';
    host.changed();
    try {
      if (enable && confirm && !await host.confirm(found) || disposed) return false;
      if (!enable && found.trusted) {
        const runtime = entry.runtime;
        entry.runtime = undefined;
        host.revokeCards?.(presentations().flatMap(item => item.cards ?? []));
        runtime?.dispose();
        publish(); host.changed();
      }
      try { await backend.trust(found, enable); }
      catch (error) {
        if (!enable && found.trusted && !disposed) await start(entry);
        throw error;
      }
      if (disposed) return true;
      found.trusted = enable;
      found.denied = !enable;
      entry.error = undefined;
      if (enable) {
        const fresh = (await backend.discover()).entries.find(item => item.slot === found.slot && item.trusted);
        if (disposed) return true;
        if (!fresh) entry.error = 'Approved, but the package could not be loaded. Reload customizations.';
        else { entry.found = fresh; await start(entry); }
      }
      host.feedback('extension:' + found.manifest.id, found.manifest.name, undefined, entry.error);
      return true;
    } catch (error) {
      if (!disposed) host.feedback('extension:' + found.manifest.id, found.manifest.name, undefined, String(error));
      return found.trusted === enable && (enable || !!found.denied);
    } finally {
      entry.busy = undefined;
      if (!disposed) { publish(); host.changed(); }
    }
  }
  function manage<T>(work: () => T | Promise<T>): Promise<T> {
    const pending = Promise.resolve(management).then(work).finally(() => {
      if (management === pending) { management = undefined; if (!disposed) host.changed(); }
    });
    management = pending;
    return pending;
  }
  function toggle(entry: Entry) {
    if (disposed || management || loading || !entries.includes(entry)) return;
    return manage(async () => { await change(entry, !entry.found.trusted, true); });
  }
  function decide(candidate: Discovery, approve: boolean): Promise<boolean> {
    if (disposed || loading) return Promise.resolve(false);
    return manage(() => {
      const entry = entries.find(({ found }) => found.slot === candidate.slot && found.fingerprint === candidate.fingerprint);
      return !!entry && !entry.found.trusted && !entry.found.denied && !disposed && change(entry, approve, false);
    });
  }
  async function configure(entry: Entry, field: string, value: string) {
    const { found } = entry, { manifest } = found;
    const setting = manifest.settings?.find(item => item.id === field);
    if (!setting || !entries.includes(entry)) return;
    if (value.length > 1024 || value.includes('\0') || setting.choices?.length && !setting.choices.includes(value)) throw new Error('Invalid extension setting');
    if (Object.values(manifest.processes ?? {}).some(process => process?.pathSetting === field)) {
      value = value.trim();
      if (value && !/^(?:\/|[a-z]:[\\/])/i.test(value)) throw new Error('Enter an absolute executable path or leave blank to auto-detect');
    }
    const write = writes.then(async () => {
      if (disposed || !entries.includes(entry)) return;
      await host.saveSettings(found.slot, { ...settingsFor(host, found), [field]: value });
      if (!disposed) entries.find(item => item.found.manifest.id === manifest.id)?.runtime?.invalidate();
    });
    writes = write.catch(() => {});
    return write;
  }
  return {
    load, decide,
    get reloading() { return !!loading; },
    undecided: () => entries.flatMap(({ found }) => found.trusted || found.denied ? [] : [found]),
    get active() { return entries.some(entry => entry.runtime?.ready); },
    available(enable: boolean) { return loading || management ? [] : entries.filter(entry => entry.found.trusted !== enable && !entry.busy); },
    toggle, actions(id?: string, menu = false) { return entries.flatMap(entry => entry.runtime?.actions(id, menu) ?? []); },
    event(event: LifecycleEvent, id: string) { for (const entry of entries) entry.runtime?.event(event, id); },
    collections() { return entries.flatMap(entry => entry.runtime?.collection ?? []); },
    row(id: string) {
      const indicators = entries.flatMap(entry => entry.runtime?.indicators(id) ?? []);
      return indicators.length ? { indicators } : undefined;
    },
    render(container: HTMLElement) {
      renderExtensionSettings(container, host, entries, !!loading, !!loading || !!management, toggle, configure);
    },
    presentation: presentations,
    dispose() { disposed = true; clear(); },
  };
}
