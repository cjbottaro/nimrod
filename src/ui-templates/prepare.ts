import { children, createComponent, createRoot, type Component } from 'solid-js';
import { insert } from 'solid-js/web';
import type { ActionName, PartName, SlotName, TextKey, VisibilityKey } from '../extension-layout-api';

export type ProjectBarValues = Record<TextKey, string> & Record<VisibilityKey, boolean>;
export const initialValues: ProjectBarValues = {
  'project.name': 'Choose a project', 'project.parent': '', 'project.path': '',
  'session.present': false, 'session.title': '', 'session.badge': '', 'session.badgeTitle': '', 'session.harness': '',
};
const actionIds = { sidebar: 'toggle-sidebar', reload: 'reload-session', delete: 'delete-session', settings: 'open-settings' } as const satisfies Record<ActionName, string>;
export type ProjectBarAction = ActionName;
const parts = new Set<string>(['project-identity', 'project-name', 'workspace-label', 'project-session', 'project-session-separator', 'project-session-name', 'mode-badge'] satisfies PartName[]);
const tags = new Set(['DIV', 'HEADER', 'FOOTER', 'MAIN', 'SECTION', 'NAV', 'ASIDE', 'SPAN', 'P', 'SMALL', 'STRONG', 'EM', 'B', 'I', 'BR', 'BUTTON', 'SVG', 'PATH', 'CIRCLE', 'LINE', 'POLYLINE', 'RECT', 'G', 'NIMROD-SLOT']);
const attributes = new Set(['class', 'role', 'title', 'hidden', 'type', 'name', 'tabindex', 'disabled', 'viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'rx', 'points', 'transform',
  'data-nimrod-action', 'data-nimrod-part', 'data-nimrod-text', 'data-nimrod-title', 'data-nimrod-visible', 'data-nimrod-sidebar-layout', 'data-nimrod-sidebar-side']);

function parse(document: Document, html: string, region: 'layout' | 'project-bar'): DocumentFragment {
  if (html.length > 256 * 1024) throw new Error('Template exceeds 256 KiB');
  const template = document.createElement('template');
  template.innerHTML = html;
  validateElements(template.content, region);
  return template.content;
}

function validateElements(root: ParentNode, region: 'layout' | 'project-bar') {
  for (const element of root.querySelectorAll('*')) {
    if (!tags.has(element.tagName.toUpperCase())) throw new Error(`Unsupported template element: ${element.tagName}`);
    for (const attribute of element.attributes) {
      if (!attributes.has(attribute.name.toLowerCase()) && !/^aria-[a-z-]+$/.test(attribute.name)) throw new Error(`Unsupported template attribute: ${attribute.name}`);
      if (['fill', 'stroke'].includes(attribute.name) && /url\s*\(|\\/i.test(attribute.value)) throw new Error('SVG external paint resources are not supported');
    }
    if (region === 'layout' && [...element.attributes].some(a => a.name.startsWith('data-nimrod-') && !['data-nimrod-sidebar-layout', 'data-nimrod-sidebar-side'].includes(a.name))) throw new Error('Bindings and actions belong in the Project bar template');
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' &&
        (element.localName === 'nimrod-slot' || element.hasAttribute('data-nimrod-sidebar-layout'))) throw new Error('Layout slots and containers require HTML elements');
    if (region === 'project-bar' && (element.tagName === 'NIMROD-SLOT' || element.hasAttribute('data-nimrod-sidebar-layout') || element.hasAttribute('data-nimrod-sidebar-side'))) throw new Error('Layout slots belong in the layout template');
    if (element.tagName === 'BUTTON' && !element.hasAttribute('data-nimrod-action')) throw new Error('Template buttons require a named action');
    if (element.tagName === 'BUTTON' && element.parentElement?.closest('button')) throw new Error('Project bar actions cannot be nested');
  }
}

interface Binding { element: HTMLElement; key: keyof ProjectBarValues; kind: 'text' | 'title' | 'visible'; }
export function prepareProjectBar(document: Document, html: string) {
  const fragment = parse(document, html, 'project-bar'), bindings: Binding[] = [];
  const actions = Object.fromEntries(Object.keys(actionIds).map(name => [name, document.createElement('button')])) as Record<ProjectBarAction, HTMLButtonElement>;
  const seenActions = new Set<string>(), seenParts = new Set<string>();
  for (const element of fragment.querySelectorAll<HTMLElement>('*')) {
    const part = element.dataset.nimrodPart;
    if (part !== undefined) {
      if (!parts.has(part) || seenParts.has(part)) throw new Error(`Unknown or duplicate Project bar part: ${part}`);
      seenParts.add(part); element.id = part;
    }
    const action = element.dataset.nimrodAction;
    if (action !== undefined) {
      if (!Object.hasOwn(actionIds, action) || seenActions.has(action) || element.tagName !== 'BUTTON') throw new Error(`Unknown, duplicate or non-button Project bar action: ${action}`);
      seenActions.add(action); actions[action as ProjectBarAction] = element as HTMLButtonElement;
    }
    for (const kind of ['text', 'title', 'visible'] as const) {
      const key = element.getAttribute(`data-nimrod-${kind}`);
      if (key === null) continue;
      if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') throw new Error('Bindings require HTML elements; SVG is static presentation');
      if (!Object.hasOwn(initialValues, key) || (kind === 'visible') !== (key === 'session.present')) throw new Error(`Invalid ${kind} binding: ${key}`);
      if (kind === 'text' && element.childElementCount) throw new Error('Text bindings must be leaf elements');
      bindings.push({ element, key: key as keyof ProjectBarValues, kind });
    }
  }
  for (const name of Object.keys(actions) as ProjectBarAction[]) {
    const button = actions[name]; button.id = actionIds[name]; button.type = 'button';
    // These are behavior components; authors customize their contents, not their semantics.
    button.setAttribute('aria-label', { sidebar: 'Toggle session sidebar', reload: 'Reload session', delete: 'Delete session', settings: 'Project settings' }[name]);
    if (!button.title) button.title = {
      sidebar: 'Toggle sidebar · ⌘/Ctrl B', reload: 'Reload session — available after the first save',
      delete: 'Delete session… — no open session', settings: 'Project settings · ⌘/Ctrl ⇧ ,',
    }[name];
    if (name === 'reload' || name === 'delete') button.disabled = true;
  }
  actions.settings.setAttribute('aria-haspopup', 'dialog');
  actions.settings.setAttribute('aria-controls', 'settings-page');
  actions.sidebar.setAttribute('aria-controls', 'session-sidebar');
  actions.sidebar.setAttribute('aria-expanded', 'false');
  return { fragment, actions, bindings };
}

export function prepareLayout(document: Document, html: string) {
  const fragment = parse(document, html, 'layout');
  const required: SlotName[] = ['project-bar', 'session-sidebar', 'sidebar-resizer', 'content'];
  const slots = new Map<string, Element>();
  for (const element of fragment.querySelectorAll('nimrod-slot')) {
    const name = element.getAttribute('name') ?? '';
    if (!required.includes(name as SlotName) || slots.has(name) || element.childNodes.length) throw new Error(`Invalid or duplicate layout slot: ${name}`);
    slots.set(name, element);
  }
  if (slots.size !== required.length) throw new Error('Layout requires project-bar, session-sidebar, sidebar-resizer and content slots exactly once');
  const groups = fragment.querySelectorAll<HTMLElement>('[data-nimrod-sidebar-layout]');
  if (groups.length !== 1) throw new Error('Layout requires one data-nimrod-sidebar-layout container');
  const group = groups[0];
  if (!['left', 'right'].includes(group.dataset.nimrodSidebarSide ?? 'left')) throw new Error('Sidebar side must be left or right');
  for (const name of ['session-sidebar', 'sidebar-resizer', 'content']) if (slots.get(name)!.parentElement !== group) throw new Error(`${name} must be a direct child of the sidebar layout container`);
  if (group.contains(slots.get('project-bar')!)) throw new Error('Project bar must be outside the sidebar layout container');
  group.id = 'workspace-layout'; group.classList.add('sidebar-layout');
  return { fragment, slots, group };
}

/** Snapshot a contribution without mounting it or retaining its Solid owner.
 * Reparse the exact serialized representation the eventual commit will use.
 * Listeners, refs and arbitrary DOM properties never transfer to the live shell.
 */
export function prepareExtensionLayout(kind: 'layout' | 'projectBar', component: Component): string {
  return createRoot(dispose => {
    try {
      const container = document.createElement('div');
      const nodes = children(() => createComponent(component, {})).toArray();
      for (const node of nodes) {
        if (node && typeof node === 'object' && (!('nodeType' in node) || node.isConnected)) {
          throw new Error('Layout components must return synchronous, detached markup');
        }
      }
      insert(container, nodes);
      // HTML parsing can silently drop elements (e.g. <body>) or repair nested
      // buttons. Check the authored DOM as well as the reparsed commit input.
      validateElements(container, kind === 'layout' ? 'layout' : 'project-bar');
      const html = container.innerHTML;
      if (kind === 'layout') prepareLayout(document, html);
      else prepareProjectBar(document, html);
      return html;
    } finally {
      dispose();
    }
  }, null);
}
