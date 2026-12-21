import { batch, createMemo, createRenderEffect, createRoot, createSelector, createSignal, on, onCleanup, type Accessor, type Setter } from 'solid-js';
import { keyedRows, orderRows } from './extension-rows';
import type { SidebarItem } from './extension-api';
import { showCollectionProgress, type ExtensionCollection } from './extension-collection';
import { disposeExtensionIndicators, paintExtensionIndicators } from './extension-indicators';
import { mountSlot, ui } from './extension-ui';
import { collectionSubtabs } from './extension-subtabs';
import { collectionTree, type LinkedSession } from './extension-tree';
import { captureSidebarScroll, revealSidebarRow } from './session-recency';
import { mountSessionRow, updateSessionRowTime } from './session-sidebar';
import type { SessionListEntry } from './session-list';
import { collectionIcon } from './collection-icons';
import { mountCollectionView } from './extension-collection-view';

interface SidebarHost {
  nativeTab(): HTMLElement;
  links(extension: string): LinkedSession[];
  currentSession(): string | undefined;
  open(extension: string, item: SidebarItem, target: LinkedSession | undefined, current: () => boolean): Promise<void>;
  link(href: string): void;
  navigation(): void;
  presentationChanged?(intent: 'navigation' | 'inventory'): void;
  inspection?(extension: string): import('./extension-ui-api').CollectionProps['inspection'];
  inspect?(extension: string, itemId: string): void;
  linksUpdated?(): void;
  sessionUpdated?(id: string, entry: SessionListEntry): void;
  timesUpdated?(): void;
  error(message: string): void;
}

// Keep placement and identity independent of live title/status updates. The
// target is the host's current object, not the detached comparison snapshot.
function linkPlacement(link: LinkedSession) {
  const { id, item, lastUsed, pinned, entry: { key, open, reference } } = link;
  return { id, item, lastUsed, pinned, key, open, reference: reference && { ...reference }, target: link };
}
type LinkPlacement = ReturnType<typeof linkPlacement>;

type SidebarCollection = ExtensionCollection & { reloading?: boolean };

interface LinkedRow {
  item: SidebarItem;
  placement: LinkPlacement;
  entry: SessionListEntry;
}

function sameReference(a: SessionListEntry['reference'], b: SessionListEntry['reference']): boolean {
  if (!a || !b) return a === b;
  return a.sessionId === b.sessionId && ('path' in a
    ? 'path' in b && a.path === b.path
    : 'kind' in b && a.kind === b.kind);
}

function samePlacement(last: LinkPlacement, link: LinkedSession): boolean {
  return last.id === link.id && last.item === link.item && Object.is(last.lastUsed, link.lastUsed)
    && last.pinned === link.pinned && last.key === link.entry.key && last.open === link.entry.open
    && sameReference(last.reference, link.entry.reference);
}

function samePresentation(a: SessionListEntry, b: SessionListEntry): boolean {
  return a.title === b.title && a.harnessLabel === b.harnessLabel && a.model === b.model && a.modelCached === b.modelCached && a.open === b.open
    && Object.is(a.timestamp, b.timestamp) && a.status === b.status && a.keywords === b.keywords;
}

/** The collection owns browsing state, never agent/session lifetime. */
export function installExtensionSidebar(tablist: HTMLElement, sessions: HTMLElement, host: SidebarHost) {
  return createRoot(dispose => mountSidebar(tablist, sessions, host, dispose));
}

function mountSidebar(tablist: HTMLElement, sessions: HTMLElement, host: SidebarHost, dispose: () => void) {
  const doc = tablist.ownerDocument;
  const panel = doc.createElement('div');
  panel.className = 'extension-collection';
  panel.setAttribute('role', 'tabpanel'); panel.id = 'extension-collection'; panel.hidden = true;
  sessions.after(panel);
  const defaultBody = doc.createElement('div'); defaultBody.className = 'extension-collection-body';
  const customBody = doc.createElement('div'); customBody.className = 'extension-collection-body'; customBody.hidden = true;
  const reloadingBody = doc.createElement('p'); reloadingBody.setAttribute('role', 'status');
  reloadingBody.textContent = 'Reloading collection…'; reloadingBody.hidden = true;
  panel.append(defaultBody, customBody, reloadingBody);
  const toolbarLine = doc.createElement('div'); toolbarLine.className = 'extension-toolbar-line';
  const toolbar = doc.createElement('div'); toolbar.className = 'extension-toolbar';
  const search = doc.createElement('input'); search.type = 'search'; search.className = 'extension-search'; search.hidden = true;
  search.autocomplete = 'off'; search.spellcheck = false;
  search.setAttribute('autocorrect', 'off'); search.setAttribute('autocapitalize', 'none');
  toolbarLine.append(search, toolbar);
  const scroller = doc.createElement('div'); scroller.className = 'extension-collection-scroll';
  scroller.id = 'extension-collection-items'; scroller.setAttribute('role', 'tabpanel');
  const filters = collectionSubtabs(doc, scroller, selectGroup);
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const list = doc.createElement('div'); scroller.append(status, list); defaultBody.append(toolbarLine, filters.bar, scroller);

  const [collections, setCollections] = createSignal(new Map<string, SidebarCollection>());
  const [selected, setSelected] = createSignal<string>();
  const [group, setGroup] = createSignal('');
  const [query, setQuery] = createSignal('');
  const [session, setSession] = createSignal<string>();
  const [linksRevision, invalidateLinks] = createSignal(0);
  const activeTab = createSelector(selected), currentSession = createSelector(session);
  const view = createMemo(() => collections().get(selected()!));
  const items = createMemo(() => view()?.items);
  const itemIds = createMemo(() => new Set(items()?.map(item => item.id)));
  const reloading = createMemo(() => !!view()?.reloading);
  // Membership survives the gap between retiring a package and its first successful list.
  const retainedItems = new Map<string, readonly SidebarItem[]>();
  const listRevision = createMemo(() => view()?.listRevision);
  const counts = createMemo(() => {
    const data = items() ?? [];
    const groups = new Map([['', data.length]]);
    for (const item of data) groups.set(item.group, (groups.get(item.group) ?? 0) + 1);
    return groups;
  });
  const browsing = new Map<string, { group: string; query: string; scroll: Map<string, number>; collapsed: Set<string> }>();
  const state = () => browsing.get(selected()!)!;
  function mark() { if (!disposed) setSession(host.currentSession()); }
  let request = 0, serial = 0, scheduled = false, disposed = false;
  let reveal: string | undefined, pending: HTMLButtonElement | undefined;
  let disclosureChanged = false;
  let wholeReveal: { extension: string; item: string; session: string } | undefined;

  function mountTab(id: string, data: Accessor<ExtensionCollection>) {
    const tab = doc.createElement('button'); tab.type = 'button';
    tab.id = 'sidebar-extension-' + id;
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', panel.id);
    tab.onclick = () => select(id);
    tablist.append(tab);
    browsing.set(id, { group: '', query: '', scroll: new Map(), collapsed: new Set() });
    const inventory = createMemo(() => data().items);
    const count = createMemo(() => inventory().filter(item => item.attention).length);
    createRenderEffect(() => {
      const collection = data();
      const { label, error } = collection;
      const suffix = !inventory().length && error ? '!' : !inventory().length && showCollectionProgress(collection) ? '…' : count();
      const text = label + ' (' + suffix + ')';
      if (tab.textContent !== text) tab.textContent = text;
      if (tab.title !== (error || label)) tab.title = error || label;
      tab.classList.toggle('has-attention', !!count());
    });
    createRenderEffect(() => {
      const active = activeTab(id);
      tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
    });
    onCleanup(() => { tab.onclick = null; tab.remove(); browsing.delete(id); });
    return tab;
  }
  const reconcileTabs = keyedRows(mountTab);
  let controls = new Map<string, HTMLButtonElement>();
  createRenderEffect(() => { controls = reconcileTabs(collections()); });
  createRenderEffect(on(selected, id => {
    sessions.hidden = !!id; panel.hidden = !id;
    const native = host.nativeTab();
    for (const tab of tablist.querySelectorAll<HTMLElement>('[role=tab]')) {
      if (tab.getAttribute('aria-controls') === panel.id) continue;
      const active = !id && tab === native;
      tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
    }
    if (id) panel.setAttribute('aria-labelledby', controls.get(id)!.id);
    else panel.removeAttribute('aria-labelledby');
  }, { defer: true }));

  // Loading and action eligibility can change many times for the same inventory.
  // These bindings never invalidate the tree or re-read saved session metadata.
  const loading = createMemo(() => !!view()?.loading);
  // Actions and loading can change without remounting toolbar-local state.
  const toolbarOwner = createMemo(() => view()?.scope ?? view()?.id);
  const failed = new Set<string>();
  const [failedOwner, setFailedOwner] = createSignal<string>();
  const custom = createMemo(() => {
    const owner = toolbarOwner(); failedOwner();
    return owner && !failed.has(owner) ? view()?.views?.Collection : undefined;
  });
  let whole: ReturnType<typeof mountCollectionView> | undefined;
  createRenderEffect(on([toolbarOwner, custom, reloading], ([owner, component, pending]) => {
    defaultBody.hidden = !!component || pending; customBody.hidden = !component || pending;
    reloadingBody.hidden = !pending;
    if (!component || !owner || pending) return;
    const id = selected()!;
    let mounted = true;
    onCleanup(() => { mounted = false; whole = undefined; customBody.replaceChildren(); });
    const current = () => mounted && !disposed && selected() === id && toolbarOwner() === owner && !failed.has(owner) && !reloading();
    whole = mountCollectionView(customBody, view()?.scope, component, {
      collection: () => current() ? view() : undefined, linksRevision, selectedSession: session,
      current,
      links: () => host.links(id),
      open: (item, target, current) => host.open(id, item, target, current),
      link: host.link, error: host.error,
      inspection: () => host.inspection?.(id), inspect: itemId => host.inspect?.(id, itemId),
      fallback() {
        if (!mounted || failed.has(owner)) return;
        failed.add(owner);
        if (customBody.contains(doc.activeElement)) controls.get(id)?.focus({ preventScroll: true });
        setFailedOwner(owner);
      },
    });
  }));
  const searchable = createMemo(() => view()?.search ? view()?.label : undefined);
  createRenderEffect(() => {
    const label = searchable();
    search.hidden = !label;
    if (label) {
      toolbarLine.dataset.search = '';
      if (toolbarLine.previousSibling !== filters.bar) filters.bar.after(toolbarLine);
      search.placeholder = 'Search ' + label + '…';
      search.setAttribute('aria-label', 'Search ' + label);
    } else {
      delete toolbarLine.dataset.search;
      if (toolbarLine.nextSibling !== filters.bar) filters.bar.before(toolbarLine);
    }
  });
  search.oninput = () => {
    if (!selected()) return;
    state().query = search.value;
    setQuery(search.value);
  };
  const visible = createMemo(() => {
    const terms = query().toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const filter = group(), entries = items() ?? [];
    if (!terms.length && !filter) return entries;
    return entries.filter(item => {
      if (filter && item.group !== filter) return false;
      if (!terms.length) return true;
      const haystack = `${item.title} ${item.detail}`.toLocaleLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  });
  // A broken Item can throw once for every row in a large inventory.
  let lastViewError: string | undefined;
  function reportViewError(message: string) {
    if (lastViewError !== message) { lastViewError = message; host.error(message); }
  }
  createRenderEffect(on([toolbarOwner, custom, reloading], ([owner, component, pending]) => {
    lastViewError = undefined;
    toolbar.replaceChildren();
    if (!owner || component || pending) return;
    const data = view()!;
    mountSlot(toolbar, data.scope, { toolbar: view, error: host.error }, data.views?.Toolbar, {
      get loading() { return loading(); },
      get count() { return items()?.length ?? 0; },
      get error() { return view()?.error; },
      get attention() { return items()?.filter(item => item.attention).length ?? 0; },
    }, () => ui.RefreshButton({}));
  }));
  createRenderEffect(() => { scroller.setAttribute('aria-busy', String(showCollectionProgress(view()))); });
  const message = createMemo(() => {
    const data = view();
    if (!data) return '';
    if (data.error) return (data.items.length ? 'Showing previous results. ' : '') + data.error;
    if (showCollectionProgress(data) && !data.items.length) return 'Loading…';
    return visible().length ? '' : query().trim() ? 'No matching items.' : 'No items.';
  });
  createRenderEffect(() => {
    status.textContent = message();
    status.hidden = !message();
  });
  createRenderEffect(() => {
    const groups = counts(), current = group();
    filters.update(groups.has(current) ? groups : new Map(groups).set(current, 0), current);
  });

  function cancel() {
    request++; reveal = undefined; wholeReveal = undefined; pending?.removeAttribute('aria-busy'); pending = undefined;
  }
  async function choose(button: HTMLButtonElement, item: SidebarItem, target?: LinkedSession) {
    const extension = selected();
    if (!extension || pending === button) return;
    cancel();
    const token = request;
    pending = button; button.setAttribute('aria-busy', 'true');
    const current = () => token === request && selected() === extension && button.isConnected && rows.get(item.id)?.root.contains(button) === true;
    try { await host.open(extension, item, target, current); }
    catch (error) { if (current()) host.error(String(error)); }
    finally { if (request === token) cancel(); }
  }

  function mountItem(id: string, item: Accessor<SidebarItem>) {
    const root = doc.createElement('div'); root.className = 'extension-item';
    const heading = doc.createElement('div'); heading.className = 'extension-item-heading';
    const parent = doc.createElement('button'); parent.type = 'button'; parent.className = 'extension-parent';
    const title = doc.createElement('span'), detail = doc.createElement('small');
    title.className = 'extension-item-title'; detail.className = 'extension-item-detail';
    const add = doc.createElement('button'); add.type = 'button'; add.className = 'extension-add ghost-button'; add.textContent = '+';
    const badges = doc.createElement('span'); badges.className = 'session-extension-indicators';
    const branch = doc.createElement('div'); branch.className = 'extension-children';
    branch.id = 'linked-sessions-' + ++serial; branch.setAttribute('role', 'group');
    const edit = doc.createElement('button'); edit.type = 'button'; edit.className = 'extension-title-edit ghost-button';
    edit.append(collectionIcon(doc, 'edit'));
    heading.append(parent, edit, add, badges); root.append(heading, branch);
    const [expanded, setExpanded] = createSignal<boolean>();
    const linked = createMemo(() => expanded() !== undefined);
    // A retained row must not keep its mount-time inventory alive.
    const { scope, views } = view()!;
    const Item = views?.Item;
    mountSlot(parent, scope, { item: { title, detail }, error: reportViewError }, Item, {
      get item() { return item(); },
      get group() { return group(); },
      get expanded() { return expanded(); },
    }, () => [ui.ItemTitle(), ui.ItemDetail()]);
    const editable = createMemo(() => !!item().titleEdit && !!view()?.titleEditor);
    const editing = createMemo(() => view()?.titleEditor?.busy(id) === true);
    createRenderEffect(() => {
      edit.hidden = !editable();
      if (!editable()) return;
      const data = item();
      const label = data.titleEdit?.label ?? 'Edit item title';
      edit.title = label;
      edit.setAttribute('aria-label', label + ' · ' + data.title);
      edit.setAttribute('aria-disabled', String(editing()));
    });
    createRenderEffect(() => {
      const data = item();
      const description = [data.detail, !group() && data.group].filter(Boolean).join(' · ');
      if (title.textContent !== data.title) title.textContent = data.title;
      if (detail.textContent !== description) detail.textContent = description;
      const label = data.title + (description ? ' · ' + description : '');
      const tooltip = label + (linked() ? '' : ' · Choose a harness…');
      if (parent.title !== tooltip) parent.title = tooltip;
      if (Item && parent.getAttribute('aria-label') !== label) parent.setAttribute('aria-label', label);
      const addLabel = 'New linked session… · ' + data.title;
      if (add.title !== addLabel) {
        add.title = addLabel;
        add.setAttribute('aria-label', addLabel);
        branch.setAttribute('aria-label', 'Sessions for ' + data.title);
      }
    });
    createRenderEffect(() => {
      paintExtensionIndicators(badges, { indicators: item().indicators ?? [] }, host.link);
    });
    createRenderEffect(() => {
      const open = expanded();
      branch.hidden = !open;
      if (open === undefined) {
        parent.removeAttribute('aria-controls'); parent.removeAttribute('aria-expanded');
      } else {
        parent.setAttribute('aria-controls', branch.id);
        parent.setAttribute('aria-expanded', String(open));
      }
    });
    edit.onclick = () => { const editor = view()?.titleEditor; if (!edit.hidden && editor && !editor.busy(id)) void editor.open(id); };
    add.onclick = () => { void choose(add, item()); };
    parent.onclick = () => {
      if (!linked()) { add.click(); return; }
      if (expanded()) {
        state().collapsed.add(id);
        if (pending && branch.contains(pending)) cancel();
      } else state().collapsed.delete(id);
      setExpanded(!expanded());
    };
    onCleanup(() => {
      parent.onclick = add.onclick = edit.onclick = null;
      disposeExtensionIndicators(badges);
      root.remove();
    });
    return { root, branch, setExpanded };
  }

  function mountChild(id: string, data: Accessor<LinkedRow>, setData: Setter<LinkedRow>) {
    // Status writes replace the host snapshot without changing these view props.
    const item = createMemo(() => data().item);
    const open = createMemo(() => data().entry.open);
    const model = createMemo(() => data().entry.model);
    const modelCached = createMemo(() => !!data().entry.modelCached);
    const button = doc.createElement('button'); button.type = 'button';
    const content = mountSessionRow(button, 'linked-time-' + ++serial, () => data().entry, {
      compact: true,
      label: () => data().entry.title === data().item.sessionName ? data().item.sessionLabel : undefined,
      compose(content, arrange) {
        const collection = view()!;
        mountSlot(button, collection.scope, { session: content, error: reportViewError }, collection.views?.Session, {
          get item() { return item(); },
          get selected() { return currentSession(id); },
          get open() { return open(); },
          get model() { return model(); },
          get modelCached() { return modelCached(); },
        }, () => arrange(ui.SessionStatus(), ui.SessionName(), ui.SessionHarness(), ui.SessionAge()));
      },
    });
    createRenderEffect(() => {
      const { entry } = data();
      const title = (entry.open ? 'Switch to ' : 'Resume ') + entry.title + ' · ' + entry.harnessLabel + (entry.model ? ' · ' + entry.model + (entry.modelCached ? ' (last known)' : '') : '');
      if (button.title !== title) button.title = title;
    });
    createRenderEffect(() => {
      if (currentSession(id)) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
    button.onclick = () => { void choose(button, data().item, data().placement.target); };
    onCleanup(() => { button.onclick = null; button.remove(); });
    return {
      row: button, rowTime: content.rowTime,
      get entry() { return data().entry; },
      update(entry: SessionListEntry) { setData(value => ({ ...value, entry: { ...entry } })); },
    };
  }

  const reconcileItems = keyedRows(mountItem), reconcileChildren = keyedRows(mountChild);
  let rows = new Map<string, ReturnType<typeof mountItem>>();
  let children = new Map<string, ReturnType<typeof mountChild>>();
  let previousLinks: LinkPlacement[] = [];
  const [layout, setLayout] = createSignal<() => void>();
  createRenderEffect(on([selected, group, items, linksRevision, toolbarOwner, listRevision, query, custom, reloading], ([id, filter, inventory, , owner, , text, component, loadingView], previous) => {
    const switched = id !== previous?.[0] || owner !== previous?.[4] || component !== previous?.[7] || loadingView !== previous?.[8];
    if (switched) {
      // Item and session IDs are scoped to one collection. Group changes keep
      // overlapping rows mounted, but switching extensions must retire them.
      children = reconcileChildren(new Map());
      rows = reconcileItems(new Map());
      previousLinks = [];
    }
    if (!id || !inventory || component || loadingView) { setLayout(undefined); return; }
    const searchChanged = text !== previous?.[6];
    const reset = switched || filter !== previous?.[1] || searchChanged;
    const { collapsed, scroll } = state();
    const currentLinks = host.links(id);
    if (!reset && inventory === previous?.[2] && !disclosureChanged) {
      // A successful list call can coincide with independently changed links.
      // Compare only links for this group, in source order (ties are stable).
      const relevant = currentLinks.filter(link => rows.has(link.item));
      if (relevant.length === previousLinks.length && relevant.every((link, index) => {
        const row = children.get(link.id);
        return row && samePlacement(previousLinks[index], link) && samePresentation(row.entry, link.entry);
      })) {
        // Refresh click targets without republishing equivalent presentation.
        relevant.forEach((link, index) => { previousLinks[index].target = link; });
        mark();
        return;
      }
    }
    disclosureChanged = false;
    const shown = visible();
    const byId = new Map(shown.map(item => [item.id, item]));
    const relevant = currentLinks.filter(link => byId.has(link.item));
    previousLinks = relevant.map(linkPlacement);
    const tree = collectionTree(shown, relevant);
    const restore = reset ? undefined : captureSidebarScroll(scroller, [...rows.values()].map(row => row.root));
    const focus = list.contains(doc.activeElement) ? doc.activeElement as HTMLElement : undefined;
    const links = new Map<string, LinkedRow>();
    for (const placement of previousLinks) {
      links.set(placement.id, { item: byId.get(placement.item)!, placement, entry: { ...placement.target.entry } });
    }
    rows = reconcileItems(new Map(tree.map(({ item }) => [item.id, item])));
    // Key children independently of parents so reassociation moves the native
    // session row instead of destroying and recreating its status/time controls.
    children = reconcileChildren(links);
    for (const { item, children: linked } of tree) {
      const row = rows.get(item.id)!;
      if (!linked.length) collapsed.delete(item.id);
      row.setExpanded(linked.length ? !collapsed.has(item.id) : undefined);
      orderRows(row.branch, linked.map(link => children.get(link.id)!.row));
    }
    orderRows(list, [...rows.values()].map(row => row.root));
    if (pending && !pending.isConnected) cancel();
    mark();
    // Run the layout read after the retained rows' bindings have flushed.
    setLayout(() => () => {
      if (restore) restore();
      else scroller.scrollTop = searchChanged ? 0 : scroll.get(filter) ?? 0;
      if (focus && doc.activeElement !== focus) {
        if (focus.isConnected) focus.focus({ preventScroll: true });
        else if (query().trim() && !search.hidden) search.focus({ preventScroll: true });
        else filters.focus();
      }
    });
  }));
  createRenderEffect(on(layout, finish => {
    if (!finish) return;
    setLayout(undefined);
    finish();
  }));

  function selectGroup(next: string) {
    if (!selected() || next === group()) return;
    cancel(); host.navigation();
    state().scroll.set(group(), scroller.scrollTop);
    state().group = next;
    setGroup(next);
  }
  function select(id?: string, notify = true) {
    if (disposed || selected() === id) return;
    if (selected()) state().scroll.set(group(), scroller.scrollTop);
    host.navigation(); cancel();
    batch(() => {
      // Publish selection before mounting linked views, not as a second
      // status change after their initial computations.
      if (id) mark();
      setSelected(id);
      setGroup(id ? state().group : '');
      search.value = id ? state().query : '';
      setQuery(search.value);
    });
    if (notify) host.presentationChanged?.('navigation');
  }
  list.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const buttons = [...list.querySelectorAll<HTMLButtonElement>('.extension-parent, .extension-children:not([hidden]) button')];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const button = buttons[index], parent = button.closest('.extension-item')!.querySelector<HTMLButtonElement>('.extension-parent')!;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (button !== parent) { if (event.key === 'ArrowLeft') parent.focus(); return; }
      if (!parent.hasAttribute('aria-expanded')) return;
      const open = parent.getAttribute('aria-expanded') === 'true';
      if (open !== (event.key === 'ArrowRight')) parent.click();
      else if (open) buttons[index + 1]?.focus();
      return;
    }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1;
    if (next >= 0) { event.preventDefault(); buttons[next].focus(); }
  };
  onCleanup(() => {
    disposed = true;
    cancel();
    list.onkeydown = search.oninput = null;
    filters.dispose();
    panel.remove();
    if (selected()) {
      sessions.hidden = false;
      const native = host.nativeTab();
      native.setAttribute('aria-selected', 'true'); native.tabIndex = 0;
    }
    rows.clear(); children.clear(); controls.clear(); retainedItems.clear();
  });
  return {
    dispose,
    get active() { return !disposed && !!selected(); },
    get activeTab() { return disposed ? undefined : controls.get(selected()!); },
    get activeId() { return disposed ? undefined : selected(); },
    includes(itemId: string) {
      const data = view();
      return !disposed && !!data && (itemIds().has(itemId) ||
        data.listRevision === undefined && retainedItems.get(data.id)?.some(item => item.id === itemId) === true);
    },
    show(extension: string) { if (collections().has(extension)) select(extension, false); },
    leave: () => select(undefined, false), mark,
    linksChanged(created?: { extension: string; item: string; session: string }) {
      if (disposed || !selected()) return;
      if (created && created.extension === selected()) {
        if (whole) wholeReveal = created;
        else {
          if (state().collapsed.delete(created.item)) disclosureChanged = true;
          reveal = created.session;
        }
      }
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (disposed || !selected()) return;
        host.presentationChanged?.('inventory');
        invalidateLinks(n => n + 1);
        host.linksUpdated?.();
        const linked = wholeReveal; wholeReveal = undefined;
        if (linked && selected() === linked.extension && host.currentSession() === linked.session) whole?.reveal(linked.item, linked.session);
        const target = reveal && children.get(reveal);
        if (target && reveal === host.currentSession()) revealSidebarRow(scroller, target.row);
        reveal = undefined;
      });
    },
    update(id: string, entry: SessionListEntry) {
      whole?.update(id, entry);
      host.sessionUpdated?.(id, entry);
      const child = children.get(id);
      if (child && !samePresentation(child.entry, entry)) child.update(entry);
    },
    refreshTimes() {
      whole?.refreshTimes();
      host.timesUpdated?.();
      for (const row of children.values()) updateSessionRowTime(row.rowTime, Date.parse(row.rowTime.dateTime));
    },
    sync(next: readonly ExtensionCollection[], reload = false) {
      if (disposed) return;
      const tabs = new Map<string, SidebarCollection>(next.map(data => [data.id, { ...data }]));
      const id = selected();
      if (reload) for (const [key, previous] of collections()) {
        if (tabs.has(key)) continue;
        if (previous.listRevision !== undefined) retainedItems.set(key, previous.items);
        if (key === id && !previous.reloading) {
          state().scroll.set(group(), scroller.scrollTop);
          if (panel.contains(doc.activeElement) && !doc.querySelector('dialog[open]')) controls.get(key)?.focus({ preventScroll: true });
        }
        // Never keep a retired renderer or callable action alive during reload.
        tabs.set(key, { id: key, label: previous.label, items: previous.items, loading: true, reloading: true });
      }
      for (const [key] of retainedItems) {
        if (!tabs.has(key) || tabs.get(key)?.listRevision !== undefined) retainedItems.delete(key);
      }
      if (id && !tabs.has(id)) {
        const focus = panel.contains(doc.activeElement) || doc.activeElement === controls.get(id);
        select(undefined, false);
        if (focus) host.nativeTab().focus({ preventScroll: true });
      }
      for (const owner of failed) if (!next.some(data => (data.scope ?? data.id) === owner)) failed.delete(owner);
      setCollections(tabs);
      if (id) host.presentationChanged?.('inventory');
    },
  };
}
