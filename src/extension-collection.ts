import type { SidebarItem } from './extension-api';
import { lastUsed } from './session-recency';
import { resultRows } from './extension-indicators';

export interface ExtensionCollection {
  id: string;
  label: string;
  items: readonly SidebarItem[];
  loading: boolean;
  refreshAction?: { label: string; enabled: boolean; run(): Promise<void> };
  error?: string;
}

function validate(items: readonly SidebarItem[]): SidebarItem[] {
  if (!Array.isArray(items) || items.length > 2000) throw new Error('Expected at most 2,000 sidebar items');
  const ids = new Set<string>();
  return items.map(item => {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 512 || ids.has(item.id)
        || [item.title, item.group, item.sessionName].some(value => typeof value !== 'string' || !value.trim() || value.length > 256)
        || item.sessionLabel !== undefined && (typeof item.sessionLabel !== 'string' || !item.sessionLabel.trim() || item.sessionLabel.length > 256)
        || typeof item.detail !== 'string' || item.detail.length > 512) throw new Error('Invalid or duplicate sidebar item');
    ids.add(item.id);
    return { id: item.id, title: item.title, detail: item.detail, group: item.group, createdAt: lastUsed(item.createdAt) || undefined, sessionName: item.sessionName,
      sessionLabel: item.sessionLabel, attention: item.attention === true, indicators: resultRows([item])[0]?.indicators ?? [] };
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
