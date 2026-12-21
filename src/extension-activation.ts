import { createRoot } from 'solid-js';
import { mountExtensionStyles, scopeExtensionCss } from './extension-styles';
import { validateExtensionCards, type ExtensionCardGroup } from './extension-card-registry';
import { prepareExtensionLayout } from './ui-templates/prepare';
import { prepareExtensionThemes } from './themes/extension-themes';
import { invoke } from '@tauri-apps/api/core';
import { registerExtensionAction, type ExtensionActionId } from './keybindings';
import type { ExtensionApi, ExtensionInstance, ExtensionModule, ExtensionManifest, ExtensionSession, Indicator, LifecycleEvent, Metadata, RowResult } from './extension-api';
import { extensionCollection, type ExtensionCollection } from './extension-collection';
import { resultRows } from './extension-indicators';

export interface Discovery { manifest: ExtensionManifest; scope?: 'project' | 'global'; slot: string; fingerprint: string; trusted: boolean; denied?: boolean; source?: string; files?: Record<string, string> }
export interface ExtensionPresentation {
  cards?: ExtensionCardGroup;
  layout?: string;
  projectBar?: string;
  css?: string;
  themes?: ReturnType<typeof prepareExtensionThemes>;
}
export interface ExtensionHost {
  project(): string;
  sessions(found: Discovery): ExtensionSession[];
  session(found: Discovery, id: string, closing?: boolean): ExtensionSession | undefined;
  readSettings(id: string): Record<string, string>;
  saveSettings(id: string, values: Record<string, string>): Promise<void>;
  metadata(found: Discovery, id: string, value: Metadata | null): void;
  input(title: string, value: string, owner: string): Promise<string | undefined>;
  cancel(owner: string): void;
  confirm(found: Discovery): Promise<boolean>;
  paint(): void;
  changed(): void;
  presentationChanged?(presentations: readonly ExtensionPresentation[]): void;
  revokeCards?(groups: readonly ExtensionCardGroup[]): void;
  collectionsChanged?(): void;
  pickCollectionItem?(extension: string, scope: string, title: string, current: () => boolean): Promise<void>;
  feedback(id: string, operation: string, owner?: string, message?: string, pending?: boolean): void;
}
export interface ExtensionBackend {
  discover(): Promise<{ entries: Discovery[]; errors: string[] }>;
  trust(found: Discovery, enable: boolean): Promise<void>;
  load(source: string): Promise<ExtensionModule>;
  loadPackage?: typeof import('./extension-runtime').loadPackage;
  start(activation: string): Promise<void>;
  stop(activation: string): Promise<void>;
  exec(found: Discovery, activation: string, args: string[], name: string): ReturnType<ExtensionApi['exec']>;
}
export const nativeBackend: ExtensionBackend = {
  discover: () => invoke('discover_project_extension'),
  trust: (found, enable) => invoke('trust_project_extension', { slot: found.slot, fingerprint: found.fingerprint, approve: enable }),
  async loadPackage(fingerprint, entry, files, signal) {
    const { loadPackage } = await import('./extension-runtime');
    return loadPackage(fingerprint, entry, files, signal);
  },
  async load(source) {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try { return await import(/* @vite-ignore */ url); }
    finally { URL.revokeObjectURL(url); }
  },
  start: activation => invoke('start_extension_processes', { activation }),
  stop: activation => invoke('stop_extension_processes', { activation }),
  exec: ({ fingerprint, slot }, activation, args, name) => invoke('project_extension_exec', { fingerprint, slot, activation, args, name }),
};

export function settingsFor(host: ExtensionHost, { manifest, slot }: Discovery): Record<string, string> {
  const saved = host.readSettings(slot);
  return Object.fromEntries((manifest.settings ?? []).map(field => {
    const value = saved[field.id];
    return [field.id, typeof value === 'string' && (!field.choices?.length || field.choices.includes(value))
      ? value : field.default ?? field.choices?.[0] ?? ''];
  }));
}

// Timers bound asynchronous waits, not synchronous code in the trusted webview.
async function bounded<T>(window: Window, signal: AbortSignal, work: Promise<T>, seconds: number): Promise<T> {
  let timer = 0, stop = () => {};
  const deadline = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('Extension stopped'));
    timer = window.setTimeout(() => reject(new Error('Extension timed out')), seconds * 1000);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
  try { return await Promise.race([work, deadline]); }
  finally { window.clearTimeout(timer); signal.removeEventListener('abort', stop); }
}

function metadata(value: unknown): Metadata | null {
  if (value === null) return null;
  const encoded = JSON.stringify(value);
  if (!encoded || encoded.length > 8192) throw new Error('Invalid or oversized extension metadata');
  const copy = JSON.parse(encoded);
  if (typeof copy !== 'string' && (!copy || typeof copy !== 'object' || Array.isArray(copy))) throw new Error('Expected a string or object for session metadata');
  return copy;
}
function snapshot(row: ExtensionSession) {
  return Object.freeze({ ...row, metadata: structuredClone(row.metadata) });
}

export function activation(window: Window, host: ExtensionHost, backend: ExtensionBackend, found: Discovery) {
  const { manifest } = found, controller = new AbortController(), { signal } = controller;
  const token = crypto.randomUUID();
  const declared = manifest.actions ?? [];
  const ids = declared.map(action => `extension-${manifest.id}:${action.id}` as ExtensionActionId);
  const refreshIndex = declared.findIndex(action => action.id === manifest.sidebar?.refreshAction);
  const releases: (() => void)[] = [];
  const cache = new Map<string, RowResult>();
  const calls = new Map<string, string | undefined>();
  const queued = new Set<string>();
  const versions = new Map<string, number>();
  let instance: ExtensionInstance | undefined, interval: number | undefined, processStarted = false;
  const presentation: ExtensionPresentation = {};
  let full = false, running = false, revision = 0, ready = false;
  let operations = new AbortController();
  const collection = manifest.sidebar && extensionCollection(manifest.id, manifest.sidebar.label,
    () => run((instance, api) => instance.list!(api)), () => host.collectionsChanged?.());
  const observes = (row: ExtensionSession) => manifest.observe !== 'linked' || row.metadata !== undefined;
  const report = (message: string) => host.feedback('extension:' + manifest.id, manifest.name, undefined, message);
  function release(instance?: ExtensionInstance) {
    try { void Promise.resolve(instance?.dispose?.()).catch(error => report(String(error))); } catch (error) { report(String(error)); }
  }
  function dispose() {
    if (signal.aborted) return;
    ready = false;
    collection?.dispose(); controller.abort(); operations.abort();
    if (interval !== undefined) window.clearInterval(interval);
    for (const remove of releases.splice(0)) {
      try { remove(); } catch (error) { report(String(error)); }
    }
    for (const [id, owner] of calls) {
      host.cancel(id);
      host.feedback(id, manifest.name, owner);
    }
    calls.clear(); cache.clear(); queued.clear();
    if (processStarted) void backend.stop(token).catch(error => report(String(error)));
    release(instance);
  }
  async function start() {
    if (!found.trusted) throw new Error('Extension is not approved');
    const initialize = async () => {
      let module: ExtensionModule;
      if (manifest.version === 2) {
        if (!found.files) throw new Error('Approved module snapshot unavailable');
        const files = found.files;
        presentation.themes = prepareExtensionThemes(manifest.id, manifest.contributes?.themes ?? [], files);
        presentation.css = (manifest.contributes?.styles ?? []).map(path => {
          if (!Object.hasOwn(files, path)) throw new Error('Missing stylesheet: ' + path);
          return scopeExtensionCss(files[path], 'workspace');
        }).join('\n');
        if (!manifest.entry) return;
        if (!backend.loadPackage) throw new Error('Extension compiler unavailable');
        const compiled = await backend.loadPackage(found.fingerprint, manifest.entry, files, signal);
        if (signal.aborted) return;
        if (compiled.css) releases.push(mountExtensionStyles(window.document, token, compiled.css));
        module = compiled.module;
      } else {
        if (typeof found.source !== 'string') throw new Error('Approved source unavailable');
        module = await backend.load(found.source);
      }
      if (signal.aborted) return;
      if (typeof module.activate !== 'function') throw new Error('Extension must export activate()');
      const loaded = await createRoot(disposeRoot => {
        releases.push(disposeRoot);
        return module.activate({ project: host.project(), signal });
      }, null);
      if (signal.aborted) { release(loaded); return; }
      instance = loaded;
      if (!instance || typeof instance !== 'object') throw new Error('activate() must return an extension instance');
      for (const key of ['cards', 'layout', 'projectBar'] as const) {
        const expected = manifest.contributes?.[key] === true;
        if (expected !== (instance[key] !== undefined)) throw new Error(`Contribution ${key} must match the manifest declaration`);
      }
      if (instance.cards !== undefined) {
        validateExtensionCards(instance.cards);
        presentation.cards = { id: manifest.id, scope: token, cards: [...instance.cards] };
      }
      for (const kind of ['layout', 'projectBar'] as const) {
        const component = instance[kind];
        if (component !== undefined) {
          if (typeof component !== 'function') throw new Error(`Expected a ${kind} component`);
          presentation[kind] = prepareExtensionLayout(kind, component);
        }
      }
      for (const action of declared) {
        if (!instance.actions || !Object.hasOwn(instance.actions, action.id) || typeof instance.actions[action.id] !== 'function')
          throw new Error('Missing action handler: ' + action.id);
      }
      if (instance.ui !== undefined && (manifest.version !== 2 || !collection || !instance.ui || Array.isArray(instance.ui) || typeof instance.ui !== 'object'
        || Object.entries(instance.ui).some(([key, render]) => !['Collection', 'CollectionPicker', 'ItemDetails', 'Item', 'Session', 'Toolbar'].includes(key) || typeof render !== 'function')))
        throw new Error('UI requires a v2 sidebar and valid component slots');
      if (manifest.events?.length && typeof instance.onEvent !== 'function') throw new Error('Missing onEvent handler');
      if (instance.ui?.CollectionPicker && !instance.ui.ItemDetails) throw new Error('CollectionPicker requires ItemDetails');
      if (instance.readItemDetails !== undefined && (!instance.ui?.ItemDetails || typeof instance.readItemDetails !== 'function'))
        throw new Error('readItemDetails requires ItemDetails');
      if (instance.editItemTitle !== undefined && (!collection || typeof instance.editItemTitle !== 'function'))
        throw new Error('Item title editing requires a sidebar and editItemTitle handler');
      if (collection && typeof instance.list !== 'function') throw new Error('Missing sidebar list handler');
      if ((instance.refresh !== undefined || !collection && (manifest.refreshSeconds || manifest.refreshOnSettlement)) && typeof instance.refresh !== 'function') throw new Error('Missing refresh handler');
      if (Object.keys(manifest.processes ?? {}).length) {
        await backend.start(token);
        if (signal.aborted) { await backend.stop(token); return; }
        processStarted = true;
      }
    };
    await bounded(window, signal, initialize(), 15);
    if (signal.aborted) return;
    declared.forEach((action, i) => releases.push(registerExtensionAction({
      id: ids[i], label: action.label, context: action.scope ?? 'session', defaults: [],
    })));
    ready = true;
    if (manifest.refreshSeconds) interval = window.setInterval(() => refresh(), manifest.refreshSeconds * 1000);
    refresh();
  }
  async function run<T>(work: (instance: ExtensionInstance, api: ExtensionApi) => T | Promise<T>): Promise<T> {
    const current = revision;
    if (!instance || !ready) throw new Error('Extension is inactive');
    let expired = false;
    const api: ExtensionApi = {
      signal: operations.signal, settings: Object.freeze(settingsFor(host, found)),
      async exec(name, args) {
        if (expired || signal.aborted || current !== revision) throw new Error('Extension operation expired');
        if (!processStarted || !Object.hasOwn(manifest.processes ?? {}, name)) throw new Error('Undeclared extension process');
        return backend.exec(found, token, args, name);
      },
    };
    try { return await bounded(window, api.signal, Promise.resolve(work(instance, Object.freeze(api))), 90); }
    finally { expired = true; }
  }
  function refresh(id?: string, manual = false) {
    if (!ready) return;
    if (id === undefined) void collection?.refresh(manual);
    if (!instance?.refresh) return;
    if (id === undefined) full = true;
    else queued.add(id);
    if (!running) { running = true; queueMicrotask(() => { void pump(); }); }
  }
  async function pump() {
    try {
      while (ready && (full || queued.size)) {
        const current = revision;
        const rows = full ? host.sessions(found) : [...queued].flatMap(id => host.session(found, id) ?? []);
        full = false; queued.clear();
        const targets = rows.filter(observes);
        const captured = new Map(targets.map(row => [row.id, versions.get(row.id)]));
        for (let i = 0; ready && current === revision && i < targets.length; i += 24) {
          const sessions = Object.freeze(targets.slice(i, i + 24).map(snapshot));
          let results: RowResult[];
          try {
            results = resultRows(await run((instance, api) => instance.refresh!(sessions, api)));
          } catch (error) {
            results = sessions.map(row => ({ id: row.id, indicators: [], error: String(error).slice(0, 240) }));
          }
          if (!ready || current !== revision) break;
          const byId = new Map(results.map(row => [row.id, row]));
          for (const row of sessions) {
            const live = host.session(found, row.id);
            if (!live || versions.get(row.id) !== captured.get(row.id)) continue;
            const result = byId.get(row.id), previous = cache.get(row.id);
            const error = result ? result.error : 'No status returned';
            const indicators = error && previous ? previous.indicators : result?.indicators ?? [];
            cache.set(row.id, { id: row.id, indicators, error });
          }
          host.paint();
        }
      }
    } catch (error) { if (ready) report(String(error)); }
    finally { running = false; }
  }
  function actions(id?: string, menu = false) {
    if (!ready) return [];
    const target = id ? host.session(found, id) : undefined;
    return declared.flatMap((action, i) => {
      const project = action.scope === 'project';
      if (menu && (!action.rowMenu || project) || !project && (!target || action.requiresMetadata && target.metadata === undefined)) return [];
      const row = project ? undefined : target;
      const key = ids[i] + ':' + (row?.id ?? 'project');
      const version = row && versions.get(row.id), current = revision;
      const valid = () => {
        if (!ready || revision !== current) return false;
        if (!row) return true;
        const live = host.session(found, row.id);
        return !!live && version === versions.get(row.id);
      };
      return [{
        id: ids[i], label: action.label, detail: action.detail, enabled: !calls.has(key),
        run: async () => {
          if (!valid() || calls.has(key)) return;
          calls.set(key, row?.id);
          let failure: string | undefined;
          try {
            if (i === refreshIndex || project && instance?.ui?.Toolbar) host.collectionsChanged?.();
            const input = action.input ? await host.input(action.input + (row ? ' · ' + row.title : ''), typeof row?.metadata === 'string' ? row.metadata : '', key) : undefined;
            if (!valid() || action.input && input === undefined) return;
            host.feedback(key, action.label, row?.id, 'Running…', true);
            const result = await run((instance, api) => instance.actions![action.id]({ session: row && snapshot(row), input }, api));
            if (!valid() || !result) return;
            if (Object.hasOwn(result, 'metadata')) {
              if (!row) throw new Error('Project actions cannot set session metadata');
              host.metadata(found, row.id, metadata(result.metadata));
              versions.set(row.id, (version ?? 0) + 1);
              cache.delete(row.id); host.paint(); refresh(row.id);
            } else if (result.pickCollectionItem === true) {
              if (!project || !instance?.ui?.CollectionPicker) throw new Error('A collection picker requires a project action and CollectionPicker view');
              host.feedback(key, action.label);
              await host.pickCollectionItem?.(manifest.id, token, action.label.replace(/…$/, ''), valid);
            } else if (result.refresh === true) refresh(row?.id, i === refreshIndex);
          } catch (error) { if (valid()) failure = String(error); }
          finally {
            if (calls.delete(key)) {
              host.feedback(key, action.label, row?.id, failure);
              if (i === refreshIndex || project && instance?.ui?.Toolbar) host.collectionsChanged?.();
            }
          }
        },
      }];
    });
  }
  async function readDetails(id: string) {
    const item = collection?.state.items.find(item => item.id === id);
    if (!ready || !item || !instance?.readItemDetails) throw new Error('Item details are no longer available');
    const value = await run((active, api) => active.readItemDetails!(item, api));
    const encoded = JSON.stringify(value);
    if (!encoded || encoded.length > 65536) throw new Error('Item details exceed 65,536 characters');
    const parsed: unknown = JSON.parse(encoded);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('Expected item details as a JSON object');
    return Object.freeze(parsed) as Awaited<ReturnType<NonNullable<ExtensionInstance['readItemDetails']>>>;
  }
  const titleCall = (id: string) => `extension:${manifest.id}:item-title:${id}`;
  async function editItemTitle(id: string) {
    const key = titleCall(id), current = revision;
    const item = collection && collection.state.items.find(candidate => candidate.id === id);
    if (!ready || !collection || !instance?.editItemTitle || !item?.titleEdit || calls.has(key)) return;
    const operation = item.titleEdit.label ?? 'Edit item title';
    calls.set(key, undefined);
    host.collectionsChanged?.();
    try {
      const result = await host.input(operation, item.titleEdit.value, key);
      if (!ready || current !== revision || result === undefined) return;
      const title = result.trim();
      if (!title || title.length > 256 || /[\r\n\0]/.test(title)) throw new Error('Enter a single-line title of 1–256 characters.');
      if (title === item.titleEdit.value) return;
      const latest = collection.state.items.find(candidate => candidate.id === id);
      if (!latest?.titleEdit || latest.titleEdit.value !== item.titleEdit.value)
        throw new Error('This item changed while you were editing. Open the editor again.');
      host.feedback(key, operation);
      await collection.editTitle(id, title, () => run((active, api) => active.editItemTitle!(latest, title, api)));
    } catch (error) {
      if (ready && current === revision) host.feedback(key, operation, undefined, String(error).slice(0, 500));
    } finally {
      calls.delete(key);
      if (ready) host.collectionsChanged?.();
    }
  }
  function event(event: LifecycleEvent, id: string) {
    if (!ready) return;
    const row = host.session(found, id, event === 'closed');
    if (event === 'closed') {
      cache.delete(id); versions.delete(id); queued.delete(id);
      for (const [key, owner] of calls) if (owner === id) {
        host.cancel(key); calls.delete(key); host.feedback(key, manifest.name, id);
      }
    }
    if (!row || !observes(row)) return;
    if (event === 'settled' && manifest.refreshOnSettlement) void collection?.refresh();
    if (event === 'opened' || event === 'settled' && manifest.refreshOnSettlement) refresh(id);
    if (manifest.events?.includes(event)) {
      const current = revision;
      void run((instance, api) => instance.onEvent!(event, snapshot(row), api))
        .catch(error => { if (ready && current === revision) report(String(error)); });
    }
  }
  return { start, dispose, actions, event, get ready() { return ready; },
    get presentation() { return ready ? presentation : undefined; },
    get collection(): ExtensionCollection | undefined {
      if (!ready || !collection) return;
      // Resolve against this activation, sharing palette/shortcut eligibility and dispatch.
      const projectActions = new Map(actions().map(action => [action.id.slice(action.id.indexOf(':') + 1), action]));
      const refreshAction = refreshIndex < 0 ? undefined : projectActions.get(declared[refreshIndex].id);
      return { ...collection.state, refreshAction, projectActions, views: instance?.ui, scope: token,
        search: manifest.sidebar?.search,
        readDetails: instance?.readItemDetails ? readDetails : undefined,
        titleEditor: instance?.editItemTitle ? { busy: id => calls.has(titleCall(id)), open: editItemTitle } : undefined };
    },
    invalidate() {
      revision++;
      operations.abort(); operations = new AbortController();
      collection?.invalidate(); cache.clear(); host.paint(); refresh();
    },
    indicators(id: string): Indicator[] {
      const row = cache.get(id);
      if (!row) return [];
      if (!row.error) return row.indicators;
      const labels: Indicator[] = row.indicators.length ? row.indicators : [{ icon: 'status', tone: 'muted', label: 'Status unavailable' }];
      return labels.map(item => ({ ...item, label: item.label + ' · ' + row.error }));
    },
  };
}
