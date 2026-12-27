import type { installCommandPalette } from './command-palette';
import { actionDefinition, type ActionId } from './keybindings';
import { abbreviateHome, projectPathParts } from './project-path';
import { sidebarRowText } from './session-row';
import { captureSidebarScroll } from './session-recency';
import { installSidebarResize } from './sidebar-resize';
import type { Navigation, ProjectView, ProjectFilter } from './project-frame';

const filters = ['all', 'unread', 'working'] as const;
export const projectActions = ['switch-project', 'previous-project', 'next-project', 'project-sidebar', 'close-project', 'close-other-projects', 'close-projects-below'] as const;
export const isProjectAction = (id: ActionId) => projectActions.some(action => action === id);
const name = (path: string) => projectPathParts(path).name || path;
export function targets(view: ProjectView, action: string, id: string) {
  const index = view.entries.findIndex(entry => entry.id === id);
  if (index < 0) return [];
  if (action === 'close-project') return [id];
  if (view.sidebar.filter !== 'all') return [];
  return view.entries.filter((_, i) => action === 'close-other-projects' ? i !== index : i > index).map(e => e.id);
}
export function cycleProject(view: ProjectView, step: number) {
  const entries = view.entries.filter(e => !e.closing && !e.unavailable);
  const index = entries.findIndex(e => e.id === view.selected);
  return entries[(index + step + entries.length) % entries.length]?.id;
}
export function installProjectSidebar(port: Navigation, palette: ReturnType<typeof installCommandPalette>, open: () => Promise<void>, home?: string) {
  const sidebar = document.createElement('aside'); sidebar.id = 'project-sidebar'; sidebar.className = 'layout-sidebar';
  sidebar.setAttribute('aria-label', 'Open projects'); sidebar.hidden = true;
  const add = document.createElement('button'); add.id = 'project-open'; add.textContent = '+ Open project'; add.onclick = open;
  const tabs = document.createElement('div'); tabs.id = 'project-views'; tabs.role = 'tablist'; tabs.setAttribute('aria-label', 'Project views');
  const list = document.createElement('div'); list.id = 'open-projects'; list.role = 'tabpanel';
  const empty = document.createElement('p'); empty.className = 'fine-print';
  const handle = document.createElement('div'); handle.className = 'sidebar-resizer'; handle.id = 'project-resizer'; handle.tabIndex = 0;
  handle.setAttribute('role', 'separator'); handle.setAttribute('aria-label', 'Resize project sidebar'); handle.setAttribute('aria-controls', sidebar.id); handle.setAttribute('aria-orientation','vertical');
  sidebar.append(add, tabs, list, empty); document.body.append(sidebar, handle);
  const choose = (filter: ProjectFilter) => port.sidebar({ ...port.view().sidebar, filter });
  const buttons = filters.map((filter, i) => {
    const tab = document.createElement('button'); tab.id = 'project-' + filter; tab.role = 'tab'; tab.setAttribute('aria-controls', list.id);
    tab.onclick = () => choose(filter);
    tab.onkeydown = event => {
      const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!offset) return;
      event.preventDefault(); buttons[(i + offset + filters.length) % filters.length].click();
      buttons[(i + offset + filters.length) % filters.length].focus();
    };
    tabs.append(tab); return tab;
  });
  const resize = installSidebarResize(window, { layout: document.body, sidebar, handle, toggle: add }, {
    read: () => port.view().sidebar.width, save: width => port.sidebar({ ...port.view().sidebar, width: width ?? 220 }),
  }, { widthProperty: '--project-width', defaultWidth: () => 220, minWidth: 160, maxWidth: 600, maxAvailableWidth: w => w * .4 });
  function geometry(top: number, height: number, layer: 'workspace' | 'modal' | 'settings') {
    for (const el of [sidebar, handle]) {
      el.style.top = top + 'px'; el.style.height = height + 'px';
      el.inert = layer !== 'workspace';
      el.style.visibility = layer === 'settings' ? 'hidden' : '';
    }
    if (layer !== 'workspace') dismiss();
  }
  const rows = new Map<string, ReturnType<typeof createRow>>();
  let drag: string | undefined;
  const menu = document.createElement('div'); menu.id = 'project-menu'; menu.hidden = true; document.body.append(menu);
  const events = new AbortController();
  const dismiss = () => { menu.hidden = true; };
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target as Node)) dismiss(); }, { capture: true, signal: events.signal });
  window.addEventListener('blur', dismiss, { signal: events.signal });
  menu.addEventListener('focusout', event => {
    if (!(event.relatedTarget instanceof Node && menu.contains(event.relatedTarget))) dismiss();
  }, { signal: events.signal });
  function context(id: string, x: number, y: number) {
    menu.replaceChildren();
    menu.onkeydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault(); dismiss(); rows.get(id)?.button.focus();
      }
    };
    function item(label: string, run: () => void) {
      const button = document.createElement('button'); button.textContent = label;
      button.onclick = () => { dismiss(); run(); }; menu.append(button);
    }
    item('Open project…', open); item('Project settings…', () => port.select(id, true));
    for (const action of projectActions.filter(a => a.startsWith('close-'))) {
      if (targets(port.view(), action, id).length) item(actionDefinition(action).label, () => port.close(targets(port.view(), action, id)));
    }
    menu.hidden = false; menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth)}px`;
    menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight)}px`; menu.querySelector('button')?.focus();
  }
  function indicator(state: 'working' | 'unread') {
    const badge = document.createElement('span'); badge.className = 'session-indicator'; badge.dataset.state = state;
    badge.setAttribute('aria-label', state === 'working' ? 'Working' : 'Needs attention');
    if (state === 'unread') badge.textContent = '●';
    return badge;
  }
  function createRow(id: string, cwd: string) {
    const row = document.createElement('div'); row.className = 'open-session';
    const select = document.createElement('button'); select.className = 'session-row'; select.onclick = () => port.select(id);
    select.title = cwd;
    const badges = document.createElement('span'); badges.className = 'project-badges';
    const working = indicator('working'), unread = indicator('unread');
    badges.append(working, unread);
    const label = document.createElement('span'); label.className = 'session-row-label';
    const detail = document.createElement('small');
    const path = document.createElement('bdi'); path.dir = 'ltr'; path.textContent = abbreviateHome(cwd, home);
    detail.append(path);
    select.append(badges, sidebarRowText(document, label, detail)); row.append(select);
    row.oncontextmenu = event => { event.preventDefault(); context(id, event.clientX, event.clientY); };
    select.onkeydown = event => {
      if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
        event.preventDefault(); const rect = select.getBoundingClientRect(); context(id, rect.left, rect.bottom);
      }
    };
    row.ondragstart = event => { drag = id; event.dataTransfer?.setData('text/x-nimrod-project', id); };
    row.ondragend = () => { drag = undefined; list.querySelectorAll('[data-drop]').forEach(el => el.removeAttribute('data-drop')); };
    row.ondragover = event => {
      if (!drag || drag === id) return;
      event.preventDefault(); const rect = row.getBoundingClientRect(); row.dataset.drop = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    };
    row.ondragleave = event => { if (!row.contains(event.relatedTarget as Node)) delete row.dataset.drop; };
    row.ondrop = event => {
      if (!drag || drag === id) return;
      event.preventDefault(); const ids = port.view().entries.map(e => e.id);
      const before = row.dataset.drop === 'after' ? ids[ids.indexOf(id) + 1] ?? null : id;
      delete row.dataset.drop; port.move(drag, before); drag = undefined;
    };
    return { row, button: select, label, working, unread };
  }
  let lastWidth: number | undefined;
  let previousFilter: ProjectFilter | undefined;
  let retained: string | undefined;
  function render(view: ProjectView) {
    const { entries, activity, selected, sidebar: state } = view;
    const recovery = entries.some(e => e.unavailable || e.failed);
    sidebar.hidden = handle.hidden = !recovery && (entries.length < 2 || state.collapsed);
    if (retained !== selected || previousFilter !== state.filter) retained = undefined;
    document.body.classList.toggle('with-projects', !sidebar.hidden);
    if (sidebar.hidden) return;
    const restore = list.scrollTop && previousFilter === state.filter ? captureSidebarScroll(list, [...list.children] as HTMLElement[]) : undefined;
    previousFilter = state.filter;
    if (lastWidth !== state.width) { resize.reload(); lastWidth = state.width; } else resize.refresh();

    const matches = (id: string, filter: ProjectFilter) => filter === 'all' || !!activity.get(id)?.[filter];
    buttons.forEach((button,i) => {
      const key = filters[i], active = state.filter === key, count = entries.filter(e => matches(e.id,key)).length;
      button.textContent = key[0].toUpperCase()+key.slice(1)+(key !== 'all' && count ? ` ${count}` : '');
      button.setAttribute('aria-selected',String(active)); button.tabIndex = active ? 0 : -1;
      if (active) list.setAttribute('aria-labelledby',button.id);
    });
    for (const [id, fields] of rows) if (!entries.some(e => e.id === id)) { fields.row.remove(); rows.delete(id); }
    let visible = 0;
    entries.forEach(({ id, cwd, unavailable, failed, closing },i) => {
      let fields = rows.get(id);
      if (!fields) { fields = createRow(id, cwd); rows.set(id, fields); }
      const { row, button, label, working, unread } = fields;
      const current = selected === id;
      if (current && matches(id,state.filter)) retained = id;
      row.hidden = !unavailable && !failed && !matches(id,state.filter) && retained !== id;
      if (!row.hidden) visible++;
      row.draggable = state.filter === 'all'; button.setAttribute('aria-current', String(current));
      button.disabled = closing;
      const title = name(cwd) + (failed ? ' · Retry close' : unavailable ? ' · Retry' : closing ? ' · Closing…' : '');
      if (label.textContent !== title) label.textContent = title;
      working.hidden = !activity.get(id)?.working;
      unread.hidden = !activity.get(id)?.unread;
      if (list.children[i] !== row) list.insertBefore(row, list.children[i] ?? null);
    });
    restore?.();
    empty.hidden = visible > 0; empty.textContent = state.filter === 'working' ? 'No projects working.' : 'No unread projects.';
  }
  function enabled(id: ActionId) {
    const view = port.view();
    return id.startsWith('close-') ? !!targets(view,id,view.selected ?? '').length : view.entries.length > 1;
  }
  async function run(id: ActionId) {
    const view = port.view();
    if (id === 'switch-project') {
      const picker = palette.startSelection('Switch project', () => {}, undefined, true);
      if (!picker) return;
      const ids = [...new Set([...view.mru, ...view.entries.map(e => e.id)])];
      const items = ids.map(id => {
        const entry = view.entries.find(e => e.id === id)!, a = view.activity.get(id);
        return { id, label: name(entry.cwd), detail: entry.cwd, keywords: entry.cwd, projectActivity: a };
      });
      const chosen = await picker.chooseItems(items, ids[1], undefined, 'selection');
      if (chosen) port.select(chosen);
    } else if (id === 'project-sidebar') port.sidebar({ ...view.sidebar, collapsed: !view.sidebar.collapsed });
    else if (id.startsWith('close-')) port.close(targets(view,id,view.selected ?? ''));
    else { const next = cycleProject(view,id === 'next-project' ? 1 : -1); if (next) port.select(next); }
  }
  return { render, geometry, enabled, run,
    dispose() { events.abort(); resize.dispose(); menu.remove(); sidebar.remove(); handle.remove(); } };
}
