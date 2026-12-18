import type { ExtensionViews } from './extension-ui-api';
import type { Indicator, Json, SidebarItem } from './extension-api';
import { lastUsed } from './session-recency';
import { resultRows } from './extension-indicators';

export interface ExtensionCollection {
  id: string;
  label: string;
  items: readonly SidebarItem[];
  loading: boolean;
  manualRefreshing?: boolean;
  /** Successful list publication, even when the validated inventory is unchanged. */
  listRevision?: number;
  views?: ExtensionViews;
  scope?: string;
  projectActions?: ReadonlyMap<string, CollectionAction>;
  refreshAction?: CollectionAction;
  error?: string;
}

/** A completed (even empty) inventory stays visible during automatic refresh. */
export function showCollectionProgress(collection?: ExtensionCollection): boolean {
  return !!collection?.loading && (collection.listRevision === undefined || !!collection.manualRefreshing);
}

interface CollectionAction { label: string; enabled: boolean; run(): Promise<void> }

// Compare the already bounded, normalized JSON without encoding it again.
// Key order is observable in custom views, just like array order.
function sameData(a: SidebarItem['data'], b: SidebarItem['data']): boolean {
  if (!a || !b) return a === b;
  const pending: [Json, Json][] = [[a, b]];
  while (pending.length) {
    const [left, right] = pending.pop()!;
    if (Object.is(left, right)) continue;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
      || Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(right), previousKeys = Object.keys(left);
    if (keys.length !== previousKeys.length) return false;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key !== previousKeys[i]) return false;
      pending.push([(left as Readonly<Record<string, Json>>)[key], (right as Readonly<Record<string, Json>>)[key]]);
    }
  }
  return true;
}

const indicatorFields = new Set<PropertyKey>(['icon', 'tone', 'label', 'path', 'href']);
function plainIndicator(indicator: Indicator): boolean {
  return Object.getPrototypeOf(indicator) === Object.prototype && Reflect.ownKeys(indicator).every(key => {
    if (!indicatorFields.has(key)) return false;
    const field = Object.getOwnPropertyDescriptor(indicator, key)!;
    return field.enumerable && 'value' in field && (field.value == null || typeof field.value === 'string');
  });
}

function sameIndicators(a: Indicator[], b: Indicator[]): boolean {
  return a.length === b.length && b.every((indicator, index) => {
    const previous = a[index];
    if (!previous || !plainIndicator(indicator) || !plainIndicator(previous)) return false;
    const keys = Object.keys(indicator) as (keyof Indicator)[], previousKeys = Object.keys(previous);
    return keys.length === previousKeys.length && keys.every((key, i) =>
      key === previousKeys[i] && Object.is(indicator[key], previous[key]));
  });
}

function validate(items: readonly SidebarItem[], previous: readonly SidebarItem[]): readonly SidebarItem[] {
  if (!Array.isArray(items) || items.length > 2000) throw new Error('Expected at most 2,000 sidebar items');
  const ids = new Set<string>();
  const byId = new Map(previous.map(item => [item.id, item]));
  let payloadSize = 0;
  const next: SidebarItem[] = [];
  for (let index = 0, length = items.length; index < length; index++) {
    const item = items[index];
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
    const createdAt = lastUsed(item.createdAt) || undefined, attention = item.attention === true;
    const indicators = resultRows([item])[0]?.indicators ?? [];
    const last = byId.get(item.id);
    if (last && last.title === item.title && last.detail === item.detail && last.group === item.group
      && last.createdAt === createdAt && last.sessionName === item.sessionName && last.sessionLabel === item.sessionLabel
      && last.attention === attention && sameIndicators(last.indicators!, indicators) && sameData(last.data, data)) {
      next.push(last);
    } else {
      next.push(Object.freeze({ id: item.id, title: item.title, detail: item.detail, group: item.group, createdAt, sessionName: item.sessionName,
        data, sessionLabel: item.sessionLabel, attention,
        // Detach SDK-shaped entries from list results. Preserve unusual objects,
        // but never use them as evidence that a later inventory is unchanged.
        indicators: indicators.map(indicator => plainIndicator(indicator) ? { ...indicator } : indicator) }));
    }
  }
  return next.length === previous.length && next.every((item, index) => item === previous[index]) ? previous : next;
}

/** Independent of session membership: even an empty project can discover work. */
export function extensionCollection(id: string, label: string, list: () => Promise<readonly SidebarItem[]>, changed: () => void) {
  let state: ExtensionCollection = { id, label, items: [], loading: false };
  let running = false, queued = false, queuedManual = false, disposed = false, revision = 0, listRevision = 0;
  async function refresh(manual = false) {
    if (disposed) return;
    if (running) {
      queued = true;
      queuedManual ||= manual;
      if (manual && !state.manualRefreshing) {
        state = { ...state, manualRefreshing: true };
        changed();
      }
      return;
    }
    running = true;
    queuedManual = manual;
    try {
      do {
        queued = false;
        const current = revision;
        state = { ...state, loading: true, manualRefreshing: queuedManual };
        queuedManual = false;
        changed();
        try {
          const result = await list();
          if (current === revision) {
            const items = validate(result, state.items);
            if (current === revision) state = { id, label, items, loading: queued, manualRefreshing: queuedManual, listRevision: ++listRevision };
          }
        } catch (error) {
          if (current === revision) state = { ...state, error: String(error).slice(0, 300), loading: queued, manualRefreshing: queuedManual };
        }
        if (!disposed && current === revision) changed();
      } while (queued && !disposed);
    } finally { running = false; }
  }
  return {
    get state() { return state; },
    refresh,
    invalidate() { revision++; queuedManual = false; state = { id, label, items: [], loading: true }; changed(); },
    dispose() { revision++; disposed = true; },
  };
}
