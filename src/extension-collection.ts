import type { ExtensionViews } from './extension-ui-api';
import type { SidebarItem } from './extension-api';
import { lastUsed } from './session-recency';
import { resultRows } from './extension-indicators';

export interface ExtensionCollection {
  id: string;
  label: string;
  items: readonly SidebarItem[];
  loading: boolean;
  views?: ExtensionViews;
  scope?: string;
  projectActions?: ReadonlyMap<string, CollectionAction>;
  refreshAction?: CollectionAction;
  error?: string;
}

interface CollectionAction { label: string; enabled: boolean; run(): Promise<void> }

function validate(items: readonly SidebarItem[]): SidebarItem[] {
  if (!Array.isArray(items) || items.length > 2000) throw new Error('Expected at most 2,000 sidebar items');
  const ids = new Set<string>();
  let payloadSize = 0;
  return items.map(item => {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 512 || ids.has(item.id)
        || [item.title, item.group, item.sessionName].some(value => typeof value !== 'string' || !value.trim() || value.length > 256)
        || item.sessionLabel !== undefined && (typeof item.sessionLabel !== 'string' || !item.sessionLabel.trim() || item.sessionLabel.length > 256)
        || typeof item.detail !== 'string' || item.detail.length > 512) throw new Error('Invalid or duplicate sidebar item');
    ids.add(item.id);
    let data: SidebarItem['data'];
    if (item.data !== undefined) {
      const encoded = JSON.stringify(item.data);
      if (!encoded || encoded.length > 8192 || (payloadSize += encoded.length) > 1048576)
        throw new Error('Sidebar item data too large');
      const value = JSON.parse(encoded);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a sidebar data object');
      data = Object.freeze(value);
    }
    return Object.freeze({ id: item.id, title: item.title, detail: item.detail, group: item.group, createdAt: lastUsed(item.createdAt) || undefined, sessionName: item.sessionName,
      data, sessionLabel: item.sessionLabel, attention: item.attention === true, indicators: resultRows([item])[0]?.indicators ?? [] });
  });
}

/** Independent of session membership: even an empty project can discover work. */
export function extensionCollection(id: string, label: string, list: () => Promise<readonly SidebarItem[]>, changed: () => void) {
  let state: ExtensionCollection = { id, label, items: [], loading: false };
  let running = false, queued = false, disposed = false, revision = 0;
  async function refresh() {
    if (disposed) return;
    if (running) { queued = true; return; }
    running = true;
    try {
      do {
        queued = false;
        const current = revision;
        state = { ...state, loading: true };
        changed();
        try {
          const items = validate(await list());
          if (current === revision) state = { id, label, items, loading: false };
        } catch (error) {
          if (current === revision) state = { ...state, error: String(error).slice(0, 300), loading: false };
        }
        if (!disposed && current === revision) changed();
      } while (queued && !disposed);
    } finally { running = false; }
  }
  return {
    get state() { return state; },
    refresh,
    invalidate() { revision++; state = { id, label, items: [], loading: true }; changed(); },
    dispose() { revision++; disposed = true; },
  };
}
