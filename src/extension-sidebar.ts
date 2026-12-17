import type { SidebarItem } from './extension-api';
import type { ExtensionCollection } from './extension-collection';
import { paintExtensionIndicators } from './extension-indicators';
import { captureSidebarScroll } from './session-recency';

/** A collection replaces the list, never the selected conversation. */
export function installExtensionSidebar(tablist: HTMLElement, sessions: HTMLElement, host: {
  nativeTab(): HTMLElement;
  currentItem(extension: string): unknown;
  open(extension: string, item: SidebarItem, current: () => boolean): Promise<void>;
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
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const list = doc.createElement('div'); scroller.append(status, list); panel.append(refresh, scroller);
  const controls = new Map<string, HTMLButtonElement>();
  const rows = new Map<string, HTMLElement>();
  const scroll = new Map<string, number>();
  let collections: readonly ExtensionCollection[] = [], selected: string | undefined;
  let request = 0;
  let pending: string | undefined, previous: readonly SidebarItem[] | undefined;
  const view = () => collections.find(value => value.id === selected);
  function mark() {
    const current = selected && host.currentItem(selected);
    for (const [id, row] of rows) {
      const button = row.querySelector('button')!;
      if (current === id) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
      if (id === pending) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
    }
  }
  async function choose(id: string) {
    const extension = selected, item = view()?.items.find(entry => entry.id === id);
    if (!extension || !item || pending === id) return;
    const token = ++request;
    pending = id; mark();
    const current = () => token === request && selected === extension && pending === id && !!view()?.items.some(entry => entry.id === id);
    try { await host.open(extension, item, current); }
    catch (error) { if (current()) host.error(String(error)); }
    finally { if (request === token && extension === selected && pending === id) { pending = undefined; mark(); } }
  }
  function render() {
    const data = view();
    if (!data) return;
    const action = data.refreshAction;
    refresh.hidden = !action;
    if (action) {
      // Keep keyboard focus when a timer begins refreshing under the user.
      const busy = data.loading || !action.enabled;
      refresh.setAttribute('aria-disabled', String(busy));
      refresh.textContent = busy ? 'Refreshing…' : action.label;
      refresh.setAttribute('aria-label', action.label);
      refresh.title = action.label;
    }
    status.textContent = data.error ? (data.items.length ? 'Showing previous results. ' : '') + data.error
      : data.loading && !data.items.length ? 'Loading…' : !data.items.length ? 'No items.' : '';
    status.hidden = !status.textContent;
    panel.setAttribute('aria-busy', String(data.loading));
    if (previous === data.items) return;
    previous = data.items;
    const restore = captureSidebarScroll(scroller, [...rows.values()]);
    const focus = list.contains(doc.activeElement) ? doc.activeElement as HTMLElement : undefined;
    const groups = new Map<string, SidebarItem[]>();
    for (const item of data.items) {
      if (!groups.has(item.group)) groups.set(item.group, []);
      groups.get(item.group)!.push(item);
    }
    const fragment = doc.createDocumentFragment(), live = new Set<string>();
    for (const [name, items] of groups) {
      const heading = doc.createElement('h3');
      heading.textContent = name + ' (' + items.length + ')';
      fragment.append(heading);
      for (const item of items) {
        live.add(item.id);
        let row = rows.get(item.id);
        if (!row) {
          row = doc.createElement('div'); row.className = 'extension-item';
          const button = doc.createElement('button'); button.type = 'button';
          button.append(doc.createElement('span'), doc.createElement('small'));
          button.onclick = () => { void choose(item.id); };
          const badges = doc.createElement('span'); badges.className = 'session-extension-indicators';
          row.append(button, badges); rows.set(item.id, row);
        }
        const button = row.querySelector('button')!;
        button.title = item.title + ' · ' + item.detail;
        button.firstElementChild!.textContent = item.title;
        button.lastElementChild!.textContent = item.detail;
        paintExtensionIndicators(row.lastElementChild as HTMLElement, { indicators: item.indicators ?? [] }, host.link);
        fragment.append(row);
      }
    }
    for (const id of rows.keys()) if (!live.has(id)) rows.delete(id);
    list.replaceChildren(fragment); mark(); restore();
    if (focus) (focus.isConnected ? focus : controls.get(data.id))?.focus({ preventScroll: true });
  }
  function select(id?: string) {
    if (selected === id) return;
    if (selected) scroll.set(selected, scroller.scrollTop);
    host.navigation();
    request++; selected = id; pending = undefined; previous = undefined;
    rows.clear(); list.replaceChildren();
    sessions.hidden = !!id; panel.hidden = !id;
    for (const tab of tablist.querySelectorAll<HTMLElement>('[role=tab]')) {
      const active = id ? tab === controls.get(id) : tab === host.nativeTab();
      tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
    }
    if (id) {
      panel.setAttribute('aria-labelledby', controls.get(id)!.id);
      render(); scroller.scrollTop = scroll.get(id) ?? 0;
    }
  }
  panel.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    const buttons = [...list.querySelectorAll('button')], index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1;
    if (next >= 0) { event.preventDefault(); buttons[next].focus(); }
  });
  return {
    get active() { return !!selected; },
    get activeTab() { return selected ? controls.get(selected) : undefined; },
    leave: () => select(), mark,
    sync(next: readonly ExtensionCollection[]) {
      collections = next;
      if (selected && !view()) {
        const focus = panel.contains(doc.activeElement) || doc.activeElement === controls.get(selected);
        select();
        if (focus) host.nativeTab().focus({ preventScroll: true });
      }
      for (const [id, button] of controls) if (!next.some(item => item.id === id)) {
        button.remove(); controls.delete(id); scroll.delete(id);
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
