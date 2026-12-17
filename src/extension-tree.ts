import type { SidebarItem } from './extension-api';
import type { SessionListEntry } from './session-list';
import { allSessionOrder } from './session-navigation';

/** Host-only projection. Neither session identity nor history is sent to the extension. */
export interface LinkedSession {
  id: string;
  item: string;
  lastUsed: number;
  pinned?: boolean;
  entry: SessionListEntry;
}

export function collectionTree(items: readonly SidebarItem[], links: readonly LinkedSession[]) {
  const nodes = new Map(items.map(item => [item.id, { item, children: [] as LinkedSession[] }]));
  const linked = [];
  // First occurrence in All order ranks the parent. Subsequent children never move it.
  for (const session of allSessionOrder(links)) {
    const node = nodes.get(session.item);
    if (!node) continue;
    if (!node.children.length) linked.push(node);
    node.children.push(session);
  }
  const unlinked = [...nodes.values()].filter(node => !node.children.length);
  unlinked.sort((a, b) => (b.item.createdAt ?? 0) - (a.item.createdAt ?? 0));
  return [...linked, ...unlinked];
}
