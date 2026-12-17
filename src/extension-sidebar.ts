import type { SidebarItem } from './extension-api';
import type { ExtensionCollection } from './extension-collection';
import { paintExtensionIndicators } from './extension-indicators';
import { collectionSubtabs } from './extension-subtabs';
import { collectionTree, type LinkedSession } from './extension-tree';
import { captureSidebarScroll, revealSidebarRow } from './session-recency';
import { createSessionRowContent, updateSessionRowContent, updateSessionRowTime, type SessionRowContent } from './session-sidebar';
import type { SessionListEntry } from './session-list';

type LinkedRow = SessionRowContent & { item: SidebarItem };

function updateLinkedRow(row: LinkedRow, entry: SessionListEntry) {
  const label = entry.title === row.item.sessionName ? row.item.sessionLabel : undefined;
  updateSessionRowContent(row, entry, false, label);
  const title = (entry.open ? 'Switch to ' : 'Resume ') + entry.title + ' · ' + entry.harnessLabel;
  if (row.row.title !== title) row.row.title = title;
}

/** The collection owns browsing state, never agent/session lifetime. */
export function installExtensionSidebar(tablist: HTMLElement, sessions: HTMLElement, host: {
  nativeTab(): HTMLElement;
  links(extension: string): LinkedSession[];
  currentSession(): string | undefined;
  open(extension: string, item: SidebarItem, target: LinkedSession | undefined, current: () => boolean): Promise<void>;
  link(href: string): void;
  navigation(): void;
  error(message: string): void;
}) {
  const doc = tablist.ownerDocument;
  const panel = doc.createElement('div');
  panel.className = 'extension-collection';
  panel.setAttribute('role', 'tabpanel'); panel.id = 'extension-collection'; panel.hidden = true;
  sessions.after(panel);
  const refresh = doc.createElement('button');
  refresh.type = 'button'; refresh.className = 'utility-button extension-collection-refresh'; refresh.hidden = true;
  refresh.addEventListener('click', () => {
    const data = view();
    if (!data?.loading && data?.refreshAction?.enabled) void data.refreshAction.run().catch(error => host.error(String(error)));
  });
  const scroller = doc.createElement('div'); scroller.className = 'extension-collection-scroll';
  scroller.id = 'extension-collection-items'; scroller.setAttribute('role', 'tabpanel');
  const filters = collectionSubtabs(doc, scroller, selectGroup);
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const list = doc.createElement('div'); scroller.append(status, list); panel.append(refresh, filters.bar, scroller);
  const controls = new Map<string, HTMLButtonElement>();
  const rows = new Map<string, ReturnType<typeof createRow>>();
  const children = new Map<string, LinkedRow>();
  const browsing = new Map<string, { group: string; scroll: Map<string, number>; collapsed: Set<string> }>();
  let collections: readonly ExtensionCollection[] = [], selected: string | undefined;
  let request = 0, serial = 0, scheduled = false;
  let reveal: string | undefined;
  let pending: HTMLButtonElement | undefined, previous: readonly SidebarItem[] | undefined;
  const view = () => collections.find(value => value.id === selected);
  const state = () => browsing.get(selected!)!;
  function mark() {
    const current = host.currentSession();
    for (const [key, child] of children) {
      if (key === current) child.row.setAttribute('aria-current', 'true');
      else child.row.removeAttribute('aria-current');
    }
  }
  function cancel() {
    request++; reveal = undefined; pending?.removeAttribute('aria-busy'); pending = undefined;
  }
  async function choose(button: HTMLButtonElement, item: SidebarItem, target?: LinkedSession) {
    const extension = selected;
    if (!extension || pending === button) return;
    cancel();
    const token = request;
    pending = button; button.setAttribute('aria-busy', 'true');
    const current = () => token === request && selected === extension && button.isConnected && rows.has(item.id);
    try { await host.open(extension, item, target, current); }
    catch (error) { if (current()) host.error(String(error)); }
    finally { if (request === token) cancel(); }
  }
  function createRow(id: string) {
    const root = doc.createElement('div'); root.className = 'extension-item';
    const heading = doc.createElement('div'); heading.className = 'extension-item-heading';
    const parent = doc.createElement('button'); parent.type = 'button'; parent.className = 'extension-parent';
    const title = doc.createElement('span'), detail = doc.createElement('small');
    parent.append(title, detail);
    const add = doc.createElement('button'); add.type = 'button'; add.className = 'extension-add ghost-button'; add.textContent = '+';
    const badges = doc.createElement('span'); badges.className = 'session-extension-indicators';
    const branch = doc.createElement('div'); branch.className = 'extension-children';
    branch.id = 'linked-sessions-' + ++serial; branch.setAttribute('role', 'group');
    heading.append(parent, add, badges); root.append(heading, branch);
    const expand = (expanded: boolean) => {
      if (expanded) state().collapsed.delete(id);
      else { state().collapsed.add(id); if (pending && branch.contains(pending)) cancel(); }
      parent.setAttribute('aria-expanded', String(expanded));
      branch.hidden = !expanded;
    };
    parent.onclick = () => {
      if (parent.hasAttribute('aria-expanded')) expand(branch.hidden);
      else add.click();
    };
    return { root, parent, title, detail, badges, add, branch, expand };
  }
  function renderTree(data: ExtensionCollection, reset = false) {
    const { group, collapsed, scroll } = state();
    const items = group ? data.items.filter(item => item.group === group) : data.items;
    const tree = collectionTree(items, host.links(data.id));
    const restore = captureSidebarScroll(scroller, [...rows.values()].map(row => row.root));
    const focus = list.contains(doc.activeElement) ? doc.activeElement as HTMLElement : undefined;
    const live = new Set<string>(), linked = new Set<string>();
    let cursor = list.firstElementChild;
    for (const { item, children: links } of tree) {
      live.add(item.id);
      const row = rows.get(item.id) ?? createRow(item.id);
      rows.set(item.id, row);
      const { root, parent, title, detail, badges, add, branch } = row;
      title.textContent = item.title;
      detail.textContent = [item.detail, !group && item.group].filter(Boolean).join(' · ');
      parent.title = item.title + ' · ' + detail.textContent;
      add.title = 'New linked session… · ' + item.title; add.setAttribute('aria-label', add.title);
      add.onclick = () => { void choose(add, item); };
      paintExtensionIndicators(badges, { indicators: item.indicators ?? [] }, host.link);
      if (links.length) {
        parent.setAttribute('aria-controls', branch.id);
        branch.setAttribute('aria-label', 'Sessions for ' + item.title);
        row.expand(!collapsed.has(item.id));
      } else {
        parent.removeAttribute('aria-controls'); parent.removeAttribute('aria-expanded');
        parent.title += ' · Choose a harness…';
        collapsed.delete(item.id); branch.hidden = true;
      }
      let next = branch.firstElementChild;
      for (const link of links) {
        linked.add(link.id);
        let content = children.get(link.id);
        if (!content) {
          const button = doc.createElement('button'); button.type = 'button';
          content = { ...createSessionRowContent(button, 'linked-time-' + ++serial, 'compact'), item };
          children.set(link.id, content);
        }
        const button = content.row as HTMLButtonElement;
        content.item = item;
        updateLinkedRow(content, link.entry);
        button.onclick = () => { void choose(button, item, link); };
        if (button !== next) branch.insertBefore(button, next);
        next = button.nextElementSibling;
      }
      if (root !== cursor) list.insertBefore(root, cursor);
      cursor = root.nextElementSibling;
    }
    for (const [id, row] of rows) if (!live.has(id)) { row.root.remove(); rows.delete(id); }
    for (const [key, child] of children) if (!linked.has(key)) { child.row.remove(); children.delete(key); }
    if (pending && !pending.isConnected) cancel();
    mark();
    if (reset) scroller.scrollTop = scroll.get(group) ?? 0;
    else restore();
    if (focus && doc.activeElement !== focus) {
      if (focus.isConnected) focus.focus({ preventScroll: true });
      else filters.focus();
    }
  }
  function render(reset = false) {
    const data = view();
    if (!data) return;
    const action = data.refreshAction;
    refresh.hidden = !action;
    if (action) {
      const busy = data.loading || !action.enabled;
      refresh.setAttribute('aria-disabled', String(busy));
      refresh.textContent = busy ? 'Refreshing…' : action.label;
      refresh.setAttribute('aria-label', action.label);
      refresh.title = action.label;
    }
    const { group } = state();
    const empty = group ? !data.items.some(item => item.group === group) : !data.items.length;
    status.textContent = data.error ? (data.items.length ? 'Showing previous results. ' : '') + data.error
      : data.loading && !data.items.length ? 'Loading…' : empty ? 'No items.' : '';
    status.hidden = !status.textContent;
    scroller.setAttribute('aria-busy', String(data.loading));
    if (!reset && previous === data.items) return;
    previous = data.items;
    const groups = new Map([['', data.items.length]]);
    for (const item of data.items) groups.set(item.group, (groups.get(item.group) ?? 0) + 1);
    if (!groups.has(group)) groups.set(group, 0);
    filters.update(groups, group);
    renderTree(data, reset);
  }
  function selectGroup(group: string) {
    if (!selected || group === state().group) return;
    cancel(); host.navigation();
    state().scroll.set(state().group, scroller.scrollTop);
    state().group = group;
    render(true);
  }
  function select(id?: string) {
    if (selected === id) return;
    if (selected) state().scroll.set(state().group, scroller.scrollTop);
    host.navigation(); cancel();
    selected = id; previous = undefined;
    rows.clear(); children.clear(); list.replaceChildren();
    sessions.hidden = !!id; panel.hidden = !id;
    for (const tab of tablist.querySelectorAll<HTMLElement>('[role=tab]')) {
      const active = id ? tab === controls.get(id) : tab === host.nativeTab();
      tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
    }
    if (id) {
      if (!browsing.has(id)) browsing.set(id, { group: '', scroll: new Map(), collapsed: new Set() });
      panel.setAttribute('aria-labelledby', controls.get(id)!.id);
      render(true);
    }
  }
  list.addEventListener('keydown', event => {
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
  });
  return {
    get active() { return !!selected; },
    get activeTab() { return selected ? controls.get(selected) : undefined; },
    leave: () => select(), mark,
    linksChanged(created?: { extension: string; item: string; session: string }) {
      if (!selected) return;
      if (created?.extension === selected) {
        state().collapsed.delete(created.item);
        reveal = created.session;
      }
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        const data = view();
        if (data) renderTree(data);
        const target = reveal && children.get(reveal);
        if (target && reveal === host.currentSession()) revealSidebarRow(scroller, target.row);
        reveal = undefined;
      });
    },
    update(id: string, entry: SessionListEntry) {
      const row = children.get(id);
      if (row) updateLinkedRow(row, entry);
    },
    refreshTimes() {
      for (const row of children.values()) updateSessionRowTime(row.rowTime, Date.parse(row.rowTime.dateTime));
    },
    sync(next: readonly ExtensionCollection[]) {
      collections = next;
      if (selected && !view()) {
        const focus = panel.contains(doc.activeElement) || doc.activeElement === controls.get(selected);
        select();
        if (focus) host.nativeTab().focus({ preventScroll: true });
      }
      for (const [id, button] of controls) if (!next.some(item => item.id === id)) {
        button.remove(); controls.delete(id); browsing.delete(id);
      }
      for (const data of next) {
        let tab = controls.get(data.id);
        if (!tab) {
          tab = doc.createElement('button'); tab.type = 'button';
          tab.id = 'sidebar-extension-' + data.id;
          tab.setAttribute('role', 'tab'); tab.tabIndex = -1;
          tab.setAttribute('aria-selected', 'false'); tab.setAttribute('aria-controls', panel.id);
          tab.onclick = () => select(data.id);
          controls.set(data.id, tab); tablist.append(tab);
        }
        const count = data.items.filter(item => item.attention).length;
        const text = data.label + ' (' + (data.error && !data.items.length ? '!' : data.loading && !data.items.length ? '…' : count) + ')';
        if (tab.textContent !== text) tab.textContent = text;
        tab.title = data.error || data.label;
        tab.classList.toggle('has-attention', !!count);
      }
      render();
    },
  };
}
