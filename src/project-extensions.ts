import { invoke } from '@tauri-apps/api/core';
import { registerExtensionAction, type ExtensionActionId } from './keybindings';
import { pullRequestOcticons } from './pull-request-octicons';

export interface ExtensionSession { id: string; title: string; harness: string; metadata?: string }
interface Action { id: string; label: string; detail: string; input?: string; rowMenu: boolean; requiresMetadata: boolean }
interface Manifest { version: 1; id: string; name: string; metadataKey: string; actions: Action[]; refreshSeconds?: number; refreshOnSettlement: boolean }
interface Discovery { manifest: Manifest; fingerprint: string; trusted: boolean; source?: string }
type Request = { version: 1; project?: string } & (
  { event: 'refresh'; sessions: readonly ExtensionSession[] } |
  { event: 'action'; action: string; session: ExtensionSession; input?: string }
);
interface ExtensionApi { githubReviews(urls: string[]): Promise<unknown> }
type Handler = (request: Request, api: ExtensionApi) => unknown;
async function loadModule(source: string): Promise<Handler> {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const module = await import(/* @vite-ignore */ url);
    if (typeof module.handle !== 'function') throw new Error('Extension must export a handle function');
    return module.handle;
  } finally { URL.revokeObjectURL(url); }
}
const tones = ['muted', 'green', 'red', 'purple', 'amber'] as const;
const marks = ['check', 'x', 'sync', 'open', 'draft', 'merged', 'closed'] as const;
interface Indicator { icon: typeof marks[number]; tone: typeof tones[number]; label: string }
interface RowResult { id: string; indicators: Indicator[]; error?: string }

function resultRows(value: unknown): RowResult[] {
  if (!Array.isArray(value)) throw new Error('Extension returned invalid row data');
  return value.flatMap(item => {
    if (!item || typeof item.id !== 'string' || !Array.isArray(item.indicators)) return [];
    const indicators: Indicator[] = item.indicators.slice(0, 3).filter((entry: Indicator) => entry && marks.includes(entry.icon) && tones.includes(entry.tone) && typeof entry.label === 'string' && entry.label.length <= 240);
    return [{ id: item.id, indicators, error: typeof item.error === 'string' ? item.error.slice(0, 240) : undefined }];
  });
}

export function installProjectExtensions(window: Window, host: {
  context(): { project: string | undefined };
  sessions(key: string): ExtensionSession[];
  metadata(key: string, id: string, value?: string): void;
  input(title: string, value: string, id: string): Promise<string | undefined>;
  confirm(name: string): Promise<boolean>;
  paint(): void;
  changed(): void;
  error(message?: string): void;
}, importModule = loadModule) {
  let discovery: Discovery | undefined, timer: number | undefined, generation = 0, disposed = false, running = false, queued = false;
  let handler: Handler | undefined;
  let releases: (() => void)[] = [];
  const cache = new Map<string, { metadata: string; indicators: Indicator[]; error?: string }>();
  const calls = new Set<string>();
  const active = () => discovery?.trusted && handler ? discovery : undefined;
  const key = () => active()?.manifest.metadataKey;
  const session = (key: string, id: string) => host.sessions(key).find(row => row.id === id);
  const actionId = (manifest: Manifest, action: Action): ExtensionActionId => `extension-${manifest.id}:${action.id}`;
  function clear() {
    generation++; discovery = undefined; handler = undefined; queued = false;
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined; calls.clear(); cache.clear(); releases.forEach(release => release()); releases = [];
  }
  async function load() {
    if (disposed) return;
    clear();
    const epoch = generation;
    try {
      const found = await invoke<Discovery | null>('discover_project_extension');
      if (disposed || epoch !== generation) return;
      if (!found) { host.changed(); host.error(); return; }
      discovery = found;
      if (found.trusted) {
        if (typeof found.source !== 'string') throw new Error('Approved extension source is unavailable');
        const loaded = await importModule(found.source);
        if (disposed || epoch !== generation) return;
        handler = loaded;
      }
      if (found.trusted) for (const action of found.manifest.actions) {
        releases.push(registerExtensionAction({ id: actionId(found.manifest, action), label: action.label, context: 'session', defaults: [] }));
      }
      if (found.trusted && found.manifest.refreshSeconds) timer = window.setInterval(refresh, found.manifest.refreshSeconds * 1000);
      host.error(); host.changed(); refresh();
    } catch (error) { if (!disposed && epoch === generation) { const found = discovery; clear(); discovery = found; host.changed(); host.error(String(error)); } }
  }
  async function run(found: Discovery, payload: Omit<Extract<Request, { event: 'refresh' }>, 'version' | 'project'> | Omit<Extract<Request, { event: 'action' }>, 'version' | 'project'>) {
    const epoch = generation, execute = handler;
    if (!execute || active() !== found || disposed) throw new Error('Extension is inactive');
    const result = await execute({ version: 1, ...host.context(), ...payload }, Object.freeze({
      githubReviews(urls: string[]) {
        if (disposed || epoch !== generation) return Promise.reject(new Error('Extension is inactive'));
        return invoke('project_extension_github_reviews', { fingerprint: found.fingerprint, urls });
      },
    }));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Extension returned invalid data');
    return result as Record<string, unknown>;
  }
  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queued && !disposed) {
        queued = false;
        const found = active(), epoch = generation;
        if (!found) continue;
        const key = found.manifest.metadataKey;
        const snapshot = host.sessions(key).filter(row => row.metadata);
        const live = new Set(snapshot.map(row => row.id));
        for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
        host.paint();
        for (let offset = 0; offset < snapshot.length && epoch === generation; offset += 24) {
          const sessions = snapshot.slice(offset, offset + 24).map(row => Object.freeze({ ...row }));
          let results: RowResult[];
          try {
            const result = await run(found, { event: 'refresh', sessions });
            if (typeof result.error === 'string') throw new Error(result.error.slice(0, 240));
            results = resultRows(result.rows);
          }
          catch (error) { results = sessions.map(row => ({ id: row.id, indicators: [], error: String(error) })); }
          if (disposed || epoch !== generation) break;
          for (const row of sessions) {
            if (session(key, row.id)?.metadata !== row.metadata) continue;
            const result = results.find(item => item.id === row.id);
            const previous = cache.get(row.id);
            const error = result?.error ?? (!result ? 'No status returned' : undefined);
            cache.set(row.id, { metadata: row.metadata!, indicators: error && previous?.metadata === row.metadata ? previous!.indicators : result?.indicators ?? [], error });
          }
          host.paint();
        }
      }
    } finally { running = false; }
  }
  function refresh() {
    if (!active() || disposed) return;
    queued = true; queueMicrotask(() => { void pump(); });
  }
  async function trust(enable: boolean) {
    const found = discovery;
    if (!found || disposed || enable === found.trusted) return;
    if (enable && !await host.confirm(found.manifest.name)) return;
    if (disposed || discovery !== found) return;
    if (!enable) { clear(); host.changed(); }
    try { await invoke('trust_project_extension', { fingerprint: enable ? found.fingerprint : null }); }
    catch (error) { host.error(String(error)); return; }
    await load();
  }
  function actions(id?: string, rowMenu = false) {
    const found = active();
    if (!found || !id) return [];
    const key = found.manifest.metadataKey, epoch = generation;
    const row = session(key, id);
    if (!row) return [];
    return found.manifest.actions.filter(action => (!rowMenu || action.rowMenu) && (!action.requiresMetadata || !!row.metadata)).map(action => ({
      id: actionId(found.manifest, action), label: action.label, detail: action.detail, enabled: true,
      run: async () => {
        const token = `${id}:${action.id}`;
        const valid = () => !disposed && epoch === generation && !!session(key, id) && session(key, id)?.metadata === row.metadata;
        if (calls.has(token) || !valid()) return;
        calls.add(token);
        try {
          const input = action.input ? await host.input(action.input + ' · ' + row.title, row.metadata ?? '', id) : undefined;
          if (!valid() || action.input && input === undefined) return;
          host.error();
          const result = await run(found, { event: 'action', action: action.id, session: Object.freeze({ ...row }), input });
          if (!valid()) return;
          if (typeof result.error === 'string') throw new Error(result.error.slice(0, 240));
          if (result.refresh === true) refresh();
          if (!Object.hasOwn(result, 'metadata')) return;
          if (result.metadata !== null && (typeof result.metadata !== 'string' || !result.metadata || result.metadata.length > 512)) throw new Error('Invalid extension metadata');
          host.metadata(key, id, typeof result.metadata === 'string' ? result.metadata : undefined);
          cache.delete(id); host.error(); host.paint(); refresh();
        } catch (error) { if (valid()) host.error(String(error)); }
        finally { if (epoch === generation) calls.delete(token); }
      },
    }));
  }
  return { load, trust, actions, key, refresh, get discovery() { return discovery; },
    settled(id: string) { const found = active(); if (found?.manifest.refreshOnSettlement && session(found.manifest.metadataKey, id)?.metadata) refresh(); },
    row(id: string, metadata?: string) {
      if (!metadata) return undefined;
      const previous = cache.get(id);
      return previous?.metadata === metadata ? previous : { metadata, indicators: [], error: undefined };
    },
    dispose() { disposed = true; clear(); },
  };
}

const glyphs = { check: '✓', x: '×', sync: '↻' } as const;
export function paintExtensionIndicators(node: HTMLElement, row?: { indicators: Indicator[]; error?: string }): void {
  const items = row?.indicators.length ? row.indicators : row ? [{ icon: 'open' as const, tone: 'muted' as const, label: row.error ? 'Status unavailable' : 'Checking status…' }] : [];
  const stamp = JSON.stringify([items, row?.error]);
  if (node.dataset.contribution === stamp) return;
  node.dataset.contribution = stamp;
  node.hidden = !items.length;
  node.title = [...items.map(item => item.label), row?.error].filter(Boolean).join(' · ');
  node.setAttribute('aria-label', node.title);
  node.replaceChildren(...items.map(item => {
    const badge = node.ownerDocument.createElement('span'); badge.dataset.tone = item.tone; badge.title = [item.label, row?.error].filter(Boolean).join(' · ');
    if (item.icon in glyphs) badge.textContent = glyphs[item.icon as keyof typeof glyphs];
    else {
      const ns = 'http://www.w3.org/2000/svg', svg = node.ownerDocument.createElementNS(ns, 'svg'), path = node.ownerDocument.createElementNS(ns, 'path');
      svg.setAttribute('viewBox', '0 0 16 16'); path.setAttribute('d', pullRequestOcticons[item.icon as keyof typeof pullRequestOcticons]);
      svg.append(path); badge.append(svg);
    }
    return badge;
  }));
}
