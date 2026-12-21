import { createComponent, createContext, createRenderEffect, ErrorBoundary, onCleanup, untrack, useContext, type Accessor, type Component, type JSX } from 'solid-js';
import { insert } from 'solid-js/web';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { showCollectionProgress, type ExtensionCollection } from './extension-collection';
import type { LayoutProps } from './extension-ui-api';
import type { SessionRowContent } from './session-sidebar';
import { collectionIcon } from './collection-icons';
import { updateIndicatorGlyph, webIndicatorLink } from './extension-indicators';
import { createSafeMarkdownRenderer } from './pi/safe-markdown';
import { setCodeIcon } from './pi/code-actions';

// No window-global "current session". Every slot belongs to one keyed Solid
// owner, even while another extension or a hidden session receives updates.
interface Slot {
  doc: Document;
  fields?: Set<string>;
  toolbar?: Accessor<ExtensionCollection | undefined>;
  item?: { title: HTMLElement; detail: HTMLElement };
  session?: SessionRowContent;
  error(message: string): void;
  link?(href: string): void;
}
const SlotContext = createContext<Slot>();
function context() {
  const slot = useContext(SlotContext);
  if (!slot) throw new Error('Nimrod components must be rendered inside a sidebar view');
  return slot;
}
function field(kind: 'session' | 'item', key: 'rowLabel' | 'rowIndicator' | 'rowHarness' | 'rowTime' | 'title' | 'detail') {
  return () => {
    const owner = context();
    const slot = owner[kind];
    if (!slot || !Object.hasOwn(slot, key)) throw new Error(`This component requires a ${kind} slot`);
    // Fields are live host nodes, not clones. A second insertion would silently
    // steal the first node (or duplicate the IDs used by aria-describedby).
    const fields = owner.fields ??= new Set<string>();
    if (fields.has(key)) throw new Error('Use each live field only once per slot: ' + key);
    fields.add(key);
    onCleanup(() => fields.delete(key));
    return slot[key as keyof typeof slot] as HTMLElement;
  };
}
function layout(name: string) {
  return (props: LayoutProps) => {
    const node = context().doc.createElement('span');
    createRenderEffect(() => { node.className = (name + ' ' + (props.class ?? '')).trim(); });
    insert(node, () => props.children);
    return node;
  };
}

function actionButton(action: Accessor<ExtensionCollection['refreshAction']>, refresh: boolean, props: LayoutProps & { iconOnly?: boolean }) {
  const slot = context();
  if (!slot.toolbar) throw new Error('Action buttons require a toolbar');
  const node = slot.doc.createElement('button');
  node.type = 'button';
  const busy = () => !action()?.enabled || refresh && showCollectionProgress(slot.toolbar?.());
  createRenderEffect(() => {
    node.className = ['utility-button', refresh ? 'extension-collection-refresh' : '', props.iconOnly ? 'extension-refresh-icon' : '', props.class].filter(Boolean).join(' ');
  });
  createRenderEffect(() => {
    const descriptor = action();
    node.hidden = !descriptor;
    node.title = descriptor?.label ?? '';
    node.setAttribute('aria-label', node.title);
    node.setAttribute('aria-disabled', String(busy()));
  });
  const icon = refresh ? collectionIcon(slot.doc, 'refresh') : undefined;
  insert(node, () => props.iconOnly ? icon : refresh && busy() ? 'Refreshing…' : props.children ?? action()?.label);
  node.onclick = () => {
    const descriptor = action();
    if (descriptor && !busy()) void descriptor.run().catch(error => slot.error(String(error)));
  };
  onCleanup(() => { node.onclick = null; });
  return node;
}

/** Only these exports are injected as @nimrod/ui. Keep the provider private. */
export const ui = Object.freeze({
  Row: layout('extension-ui-row'),
  Column: layout('extension-ui-column'),
  Spacer: () => layout('extension-ui-spacer')({}),
  Badge: layout('extension-ui-badge'),
  SessionStatus: field('session', 'rowIndicator'),
  SessionHarness: field('session', 'rowHarness'),
  SessionAge: field('session', 'rowTime'),
  SessionName: field('session', 'rowLabel'),
  ItemTitle: field('item', 'title'),
  ItemDetail: field('item', 'detail'),
  CopyButton(props) {
    const slot = context(), win = slot.doc.defaultView!;
    const root = slot.doc.createElement('span'); root.className = 'extension-copy-control';
    const button = slot.doc.createElement('button'); button.type = 'button';
    const status = slot.doc.createElement('span'); status.className = 'extension-copy-feedback'; status.setAttribute('role', 'status');
    root.append(button, status);
    let pending = false, disposed = false, timer: number | undefined;
    const label = () => props.label ?? 'Copy to clipboard';
    function reset() {
      setCodeIcon(button, 'copy'); button.title = label(); status.textContent = '';
    }
    createRenderEffect(() => {
      button.className = ['utility-button', 'extension-copy-button', props.class].filter(Boolean).join(' ');
      button.setAttribute('aria-label', label());
      button.disabled = !props.text;
      if (!pending && timer === undefined) reset();
    });
    button.onclick = async () => {
      const text = props.text;
      if (!text || pending || disposed) return;
      win.clearTimeout(timer); timer = undefined;
      pending = true;
      button.setAttribute('aria-busy', 'true'); button.title = 'Copying…'; status.textContent = 'Copying…';
      let failure: string | undefined;
      try { await writeText(text); } catch (error) { failure = String(error); }
      if (disposed) return;
      pending = false; button.removeAttribute('aria-busy');
      setCodeIcon(button, failure === undefined ? 'check' : 'error');
      button.title = status.textContent = failure === undefined ? 'Copied to clipboard' : 'Copy failed';
      if (failure !== undefined) slot.error(`Could not copy to clipboard: ${failure}`);
      timer = win.setTimeout(() => { timer = undefined; reset(); }, 1200);
    };
    onCleanup(() => { disposed = true; button.onclick = null; win.clearTimeout(timer); });
    return root;
  },
  Markdown(props) {
    const slot = context();
    const node = slot.doc.createElement('div');
    const markdown = createSafeMarkdownRenderer(slot.doc.defaultView!);
    createRenderEffect(() => { node.className = ['markdown', props.class].filter(Boolean).join(' '); });
    createRenderEffect(() => {
      node.innerHTML = markdown.render(props.text);
      for (const link of node.querySelectorAll('a[href]')) {
        const href = webIndicatorLink(link.getAttribute('href') ?? undefined);
        if (href && slot.link) link.setAttribute('href', href);
        else link.removeAttribute('href');
      }
      for (const field of node.querySelectorAll('input')) {
        if (field.type === 'checkbox') field.disabled = true;
        else field.remove();
      }
      for (const action of node.querySelectorAll('.code-action, .code-copy-status')) action.remove();
    });
    const follow = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof slot.doc.defaultView!.Element)) return;
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      event.preventDefault();
      const href = webIndicatorLink(anchor.getAttribute('href') ?? undefined);
      if (href && event.type === 'click') slot.link?.(href);
    };
    node.addEventListener('click', follow); node.addEventListener('auxclick', follow);
    onCleanup(() => { node.removeEventListener('click', follow); node.removeEventListener('auxclick', follow); });
    return node;
  },
  IndicatorGlyph(props) {
    const { doc } = context();
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg'), path = doc.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '12'); svg.setAttribute('height', '12'); svg.append(path);
    createRenderEffect(() => {
      svg.setAttribute('class', props.class ?? '');
      updateIndicatorGlyph(path, props.indicator);
    });
    return svg;
  },
  ActionButton(props) {
    const slot = context();
    return actionButton(() => slot.toolbar?.()?.projectActions?.get(props.action), false, props);
  },
  RefreshButton(props) {
    const slot = context();
    return actionButton(() => slot.toolbar?.()?.refreshAction, true, props);
  },
} satisfies typeof import('./extension-ui-api'));

/** The host owns the outer control, including focus, accessible names, links
 * and navigation. A render failure must replace just its contents. */
export function mountSlot<P extends object>(node: HTMLElement, scope: string | undefined,
  slot: Omit<Slot, 'doc'>, component: Component<P> | undefined, props: P, fallback: () => JSX.Element) {
  if (scope) node.dataset.extensionScope = scope;
  else delete node.dataset.extensionScope;
  const value: Slot = { ...slot, doc: node.ownerDocument };
  const content = createComponent(SlotContext.Provider, {
    value,
    get children() {
      if (!component) return fallback();
      return createComponent(ErrorBoundary, {
        fallback(error: unknown) {
          untrack(() => slot.error('Extension view failed: ' + String(error).slice(0, 300)));
          value.fields?.clear();
          return fallback();
        },
        get children() { return createComponent(component, props); },
      });
    },
  });
  insert(node, content);
}
