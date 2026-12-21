import { createMemo, createRenderEffect, createSelector, createSignal, on, onCleanup, type Accessor, type Component } from 'solid-js';
import type { SidebarItem } from './extension-api';
import { showCollectionProgress, type ExtensionCollection } from './extension-collection';
import type { CollectionProps, CollectionRow, CollectionSession } from './extension-ui-api';
import { keyedRows } from './extension-rows';
import { collectionTree, type LinkedSession } from './extension-tree';
import { webIndicatorLink } from './extension-indicators';
import { mountSlot } from './extension-ui';
import { sessionStatusPresentation } from './session-sidebar';
import type { SessionListEntry } from './session-list';

interface CollectionViewHost {
  collection: Accessor<ExtensionCollection | undefined>;
  linksRevision: Accessor<number>;
  selectedSession: Accessor<string | undefined>;
  current(): boolean;
  links(): LinkedSession[];
  open(item: SidebarItem, session: LinkedSession | undefined, current: () => boolean): Promise<void>;
  link(href: string): void;
  error(message: string): void;
  fallback(): void;
  inspection(): CollectionProps['inspection'];
  inspect(itemId: string): void;
}

const sameOrder = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((value, i) => value === b[i]);
function sameEntry(a: SessionListEntry, b: SessionListEntry) {
  return a.title === b.title && a.harnessLabel === b.harnessLabel && a.model === b.model && a.modelCached === b.modelCached && a.timestamp === b.timestamp
    && a.open === b.open && a.status === b.status;
}

/** An extension owns markup, never the identity or lifecycle of its linked sessions. */
export function mountCollectionView(node: HTMLElement, scope: string | undefined, component: Component<CollectionProps>, host: CollectionViewHost) {
  const [rows, setRows] = createSignal<readonly CollectionRow[]>([], { equals: sameOrder });
  const [now, setNow] = createSignal(Date.now());
  const [reveal, setReveal] = createSignal<CollectionProps['reveal']>();
  const [pending, setPending] = createSignal<{ item: string; session?: string }>();
  const selected = createSelector(host.selectedSession);
  const creating = createSelector(() => pending()?.session === undefined ? pending()?.item : undefined);
  const opening = createSelector(() => pending()?.session);
  let request = 0, nextHandle = 0, disposed = false;
  const handles = new Map<string, string>();
  let hostIds = new Map<string, string>();
  let targets = new Map<string, LinkedSession>();
  let sessionRows = new Map<string, ReturnType<typeof sessionRow>>();
  let items = new Map<string, SidebarItem>();
  const current = () => !disposed && host.current();
  const cancel = () => { request++; setPending(undefined); };
  onCleanup(() => { disposed = true; request++; });

  function sessionRow(id: string, snapshot: Accessor<{ entry: SessionListEntry; sessionName: string; sessionLabel?: string }>) {
    const [entry, setEntry] = createSignal(snapshot().entry, { equals: sameEntry });
    createRenderEffect(() => { setEntry(snapshot().entry); });
    const session: CollectionSession = {
      id: handles.get(id)!,
      get title() { return entry().title; },
      get label() { return entry().title === snapshot().sessionName ? snapshot().sessionLabel ?? entry().title : entry().title; },
      get harness() { return entry().harnessLabel; },
      get model() { return entry().model; },
      get modelCached() { return !!entry().modelCached; },
      get timestamp() { return entry().timestamp; },
      get open() { return entry().open; },
      get selected() { return selected(id); },
      get opening() { return opening(id); },
      get status() { return sessionStatusPresentation(entry().status); },
    };
    return { session, update: setEntry };
  }
  const reconcileSessions = keyedRows(sessionRow);
  const reconcileItems = keyedRows((id, snapshot: Accessor<{ item: SidebarItem; sessions: readonly CollectionSession[] }>): CollectionRow => {
    const item = createMemo(() => snapshot().item);
    const sessions = createMemo(() => snapshot().sessions, [], { equals: sameOrder });
    return {
      get item() { return item(); },
      get sessions() { return sessions(); },
      get creating() { return creating(id); },
      get canEditTitle() { return !!item().titleEdit && !!host.collection()?.titleEditor; },
      get editingTitle() { return host.collection()?.titleEditor?.busy(id) === true; },
    };
  });
  createRenderEffect(on([() => host.collection()?.items, () => host.collection()?.listRevision, host.linksRevision], ([inventory]) => {
    const tree = collectionTree(inventory ?? [], host.links());
    items = new Map(tree.map(({ item }) => [item.id, item]));
    const sessions = tree.flatMap(({ item, children }) => children.map(target => ({ target, item })));
    targets = new Map(sessions.map(({ target }) => [target.id, target]));
    for (const id of handles.keys()) if (!targets.has(id)) handles.delete(id);
    hostIds = new Map([...targets.keys()].map(id => {
      const handle = handles.get(id) ?? `linked-${++nextHandle}`;
      handles.set(id, handle);
      return [handle, id];
    }));
    sessionRows = reconcileSessions(new Map(sessions.map(({ target, item }) => [target.id, {
      entry: target.entry,
      sessionName: item.sessionName, sessionLabel: item.sessionLabel,
    }])));
    const keyed = reconcileItems(new Map(tree.map(({ item, children }) => [item.id, {
      item, sessions: children.map(child => sessionRows.get(child.id)!.session),
    }])));
    setRows([...keyed.values()]);
  }));

  async function navigate(itemId: string, handle?: string) {
    if (!current()) return;
    const sessionId = handle === undefined ? undefined : hostIds.get(handle);
    if (handle !== undefined && sessionId === undefined) return;
    const item = items.get(itemId), target = sessionId === undefined ? undefined : targets.get(sessionId);
    if (!item || sessionId !== undefined && target?.item !== itemId) return;
    const active = pending();
    if (active?.item === itemId && active.session === sessionId) return;
    const token = ++request;
    setPending({ item: itemId, session: sessionId });
    const valid = () => current() && request === token && items.has(itemId)
      && (sessionId === undefined || targets.get(sessionId)?.item === itemId);
    try { await host.open(item, target, valid); }
    catch (error) { if (valid()) host.error(String(error)); }
    finally { if (request === token && !disposed) cancel(); }
  }
  const props: CollectionProps = {
    get label() { return host.collection()?.label ?? ''; },
    get loading() { return !!host.collection()?.loading; },
    get refreshing() { return showCollectionProgress(host.collection()); },
    get error() { return host.collection()?.error; },
    get count() { return host.collection()?.items.length ?? 0; },
    get attention() { return host.collection()?.items.filter(item => item.attention).length ?? 0; },
    get rows() { return rows(); },
    get now() { return now(); },
    get reveal() { return reveal(); },
    get inspection() { return host.inspection(); },
    inspectItem(id) { if (current() && items.has(id)) host.inspect(id); },
    createSession: id => navigate(id),
    openSession: (itemId, sessionId) => navigate(itemId, sessionId),
    cancelNavigation() { if (current()) cancel(); },
    async editTitle(id) { if (current() && items.get(id)?.titleEdit) await host.collection()?.titleEditor?.open(id); },
    openIndicator(id, index) {
      if (!current() || !Number.isInteger(index) || index < 0) return;
      const href = webIndicatorLink(items.get(id)?.indicators?.[index]?.href);
      if (href) host.link(href);
    },
  };
  mountSlot(node, scope, { toolbar: host.collection, error: host.error, link: host.link }, component, props, () => { host.fallback(); return undefined; });
  return {
    update(id: string, entry: SessionListEntry) { sessionRows.get(id)?.update(entry); },
    refreshTimes() { setNow(Date.now()); },
    reveal(itemId: string, hostId: string) {
      const sessionId = handles.get(hostId);
      if (sessionId && targets.get(hostId)?.item === itemId) setReveal(Object.freeze({ itemId, sessionId }));
    },
  };
}
