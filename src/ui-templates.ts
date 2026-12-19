import { createRenderEffect, createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { scopeExtensionCss } from './extension-styles';
import { activate as activateDefaults } from './ui-templates/defaults';
import { initialValues, prepareExtensionLayout, prepareLayout, prepareProjectBar, type ProjectBarAction, type ProjectBarValues } from './ui-templates/prepare';
import defaultLayoutCss from './ui-templates/layout.css?raw';
import defaultProjectBarCss from './ui-templates/project-bar.css?raw';

export { prepareExtensionLayout, type ProjectBarAction, type ProjectBarValues } from './ui-templates/prepare';

// Precompiled bundled components use exactly the installed extension contract.
// Legacy files enter only as inert markup/CSS at the same validation boundary.
const defaults = activateDefaults();
const defaultLayout = prepareExtensionLayout('layout', defaults.layout);
const defaultProjectBar = prepareExtensionLayout('projectBar', defaults.projectBar);

export interface UiTemplateFiles {
  // Native Option<String> fields serialize missing files as null.
  layout?: string | null;
  layoutCss?: string | null;
  projectBar?: string | null;
  projectBarCss?: string | null;
}
export const bundledUiTemplates = { layout: defaultLayout, layoutCss: defaultLayoutCss, projectBar: defaultProjectBar, projectBarCss: defaultProjectBarCss };
const bundledLayoutStyles = scopeExtensionCss(defaultLayoutCss, 'workspace');
const bundledBarStyles = scopeExtensionCss(defaultProjectBarCss, 'workspace');

/** CSSOM scopes each selector (including comma lists), preserving media/supports rules.
 * CSS is trusted local presentation, not a sandbox. No imports, resources or global rules.
 */
function scopedCss(document: Document, css: string, scope: string): string {
  if (css.length > 256 * 1024) throw new Error('Stylesheet exceeds 256 KiB');
  // Comments cannot disguise resource loading; escapes are outside the initial API.
  const checked = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/\\|url\s*\(|image-set\s*\(|@import/i.test(checked)) throw new Error('Template CSS does not support escapes or external resources');
  const style = document.createElement('style'); style.textContent = css; style.media = 'not all';
  // A non-matching media sheet is parseable in WebKit and jsdom without applying it.
  document.head.append(style);
  const sheet = style.sheet;
  if (!sheet) { style.remove(); throw new Error('Could not parse template CSS'); }
  const serialize = (rules: CSSRuleList): string => [...rules].map(rule => {
    if (rule.type === 1) {
      const value = rule as CSSStyleRule;
      if ('cssRules' in value && (value as CSSStyleRule & { cssRules: CSSRuleList }).cssRules.length) throw new Error('Nested style rules are not supported');
      return `:where(${scope}):is(${value.selectorText}), :where(${scope}) :is(${value.selectorText}) { ${value.style.cssText} }`;
    }
    if (rule.type === 4 || rule.type === 12) {
      const group = rule as CSSGroupingRule;
      return `${rule.cssText.slice(0, rule.cssText.indexOf('{'))}{${serialize(group.cssRules)}}`;
    }
    throw new Error('Template CSS supports only style, @media and @supports rules');
  }).join('\n');
  try { return serialize(sheet.cssRules); } finally { style.remove(); }
}

/** Mounted session/behavior nodes stay owned and stable across explicit template reloads. */
export function installUiTemplates(document: Document, files: UiTemplateFiles = {}, report: (message: string) => void = () => {}) {
  const choose = <T>(name: string, custom: () => T, fallback: () => T): T => {
    try { return custom(); } catch (error) { report(`${name}: ${String(error)}. Using the bundled default. Fix the files and run Reload customizations.`); return fallback(); }
  };
  const layout = choose('Layout template', () => ({ ...prepareLayout(document, files.layout ?? defaultLayout), css: files.layoutCss == null ? bundledLayoutStyles : scopedCss(document, files.layoutCss, '#workspace-shell') }),
    () => ({ ...prepareLayout(document, defaultLayout), css: bundledLayoutStyles }));
  const bar = choose('Project bar template', () => ({ ...prepareProjectBar(document, files.projectBar ?? defaultProjectBar), css: files.projectBarCss == null ? bundledBarStyles : scopedCss(document, files.projectBarCss, '#workspace-bar') }),
    () => ({ ...prepareProjectBar(document, defaultProjectBar), css: bundledBarStyles }));
  const host = document.getElementById('workspace-shell');
  const sidebar = document.getElementById('session-sidebar'), resizer = document.getElementById('sidebar-resizer'), content = document.getElementById('workspace-content');
  if (!host || !sidebar || !resizer || !content) throw new Error('Missing Nimrod workspace mount points');
  host.dataset.extensionScope = 'workspace';
  const projectBar = document.createElement('header'); projectBar.id = 'workspace-bar'; projectBar.append(bar.fragment);
  for (const [name, node] of Object.entries({ 'project-bar': projectBar, 'session-sidebar': sidebar, 'sidebar-resizer': resizer, content })) layout.slots.get(name)!.replaceWith(node);
  // Validation is complete before existing owned components are moved into the new shell.
  const storageError = document.getElementById('storage-error');
  host.replaceChildren(layout.fragment);
  if (storageError) document.body.append(storageError);
  const style = document.createElement('style'); style.dataset.nimrodUiTemplates = ''; style.textContent = `${layout.css}\n${bar.css}`; document.head.append(style);
  // One subscription per public binding for both bundled and local templates.
  // Reload replaces these child effects, not the model or preserved actions.
  const bindings = createRoot(dispose => {
    const [values, update] = createStore<ProjectBarValues>({ ...initialValues });
    const [targets, bind] = createSignal(bar.bindings);
    createRenderEffect(() => {
      for (const { element, key, kind } of targets()) {
        createRenderEffect(() => {
          const value = values[key];
          if (kind === 'visible') element.hidden = !value;
          else if (kind === 'title') element.title = String(value);
          else element.textContent = String(value);
        });
      }
    });
    return { update, bind, dispose };
  });
  let composing = false, disposed = false;
  const compositionStart = () => { composing = true; }, compositionEnd = () => { composing = false; };
  document.addEventListener('compositionstart', compositionStart, true);
  document.addEventListener('compositionend', compositionEnd, true);
  return { actions: bar.actions, update(patch: Partial<ProjectBarValues>) { if (!disposed) bindings.update(patch); }, sidebarSide: () => layout.group.dataset.nimrodSidebarSide === 'right' ? 'right' as const : 'left' as const,
    reload(next: UiTemplateFiles): void {
      if (disposed) return;
      if (composing) throw new Error('Finish composing text, then reload UI templates again.');
      if (document.querySelector('dialog[open], #dialog.open')) throw new Error('Close the open dialog, then reload UI templates again.');
      // Unlike cold start, a failed reload retains the complete last usable UI.
      const nextLayout = prepareLayout(document, next.layout ?? defaultLayout);
      const nextBar = prepareProjectBar(document, next.projectBar ?? defaultProjectBar);
      const layoutCss = next.layoutCss == null ? bundledLayoutStyles : scopedCss(document, next.layoutCss, '#workspace-shell');
      const barCss = next.projectBarCss == null ? bundledBarStyles : scopedCss(document, next.projectBarCss, '#workspace-bar');
      const css = `${layoutCss}\n${barCss}`;
      const focused = document.activeElement as HTMLElement | null;
      const input = focused && (focused.tagName === 'TEXTAREA' || focused.tagName === 'INPUT') ? focused as HTMLInputElement | HTMLTextAreaElement : undefined;
      const selection = input ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection } : undefined;
      const scroll = [...host.querySelectorAll<HTMLElement>('*')].filter(node => node.scrollTop || node.scrollLeft || node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth).map(node => ({ node, top: node.scrollTop, left: node.scrollLeft }));
      // moveBefore preserves connected DOM state on supporting webviews. Older
      // webviews use the same nodes with explicit focus/selection/scroll recovery.
      const move = (parent: Element, node: Node, before: Node | null = null) => {
        const movable = parent as Element & { moveBefore?: (node: Node, before: Node | null) => void };
        if (movable.moveBefore && parent.isConnected && node.isConnected) movable.moveBefore(node, before);
        else parent.insertBefore(node, before);
      };
      const copyAttributes = (target: Element, source: Element, preserve: (name: string) => boolean) => {
        for (const attribute of [...target.attributes]) if (!preserve(attribute.name)) target.removeAttribute(attribute.name);
        for (const attribute of source.attributes) if (!preserve(attribute.name)) target.setAttribute(attribute.name, attribute.value);
      };
      for (const name of Object.keys(bar.actions) as ProjectBarAction[]) {
        const current = bar.actions[name], replacement = nextBar.actions[name];
        const error = current.classList.contains('error');
        copyAttributes(current, replacement, name => ['id', 'type', 'title', 'disabled', 'hidden'].includes(name) || name.startsWith('aria-'));
        if (error) current.classList.add('error');
        current.replaceChildren(...replacement.childNodes);
        for (const binding of nextBar.bindings) if (binding.element === replacement) binding.element = current;
        if (replacement.parentNode) replacement.replaceWith(current);
        else current.remove();
      }
      projectBar.replaceChildren(nextBar.fragment);
      // Attach new wrappers before relocating owned nodes. Keep the actual resize
      // container: the existing observer, width and handlers refer to that node.
      host.append(nextLayout.fragment);
      const desiredChildren = [...nextLayout.group.childNodes].map(node => {
        const entry = [...nextLayout.slots].find(([, slot]) => slot === node);
        return entry ? ({ 'session-sidebar': sidebar, 'sidebar-resizer': resizer, content } as Record<string, HTMLElement>)[entry[0]] : node;
      });
      copyAttributes(layout.group, nextLayout.group, name => name === 'id' || name === 'style');
      move(nextLayout.group.parentElement!, layout.group, nextLayout.group);
      nextLayout.group.remove();
      for (const child of desiredChildren) move(layout.group, child);
      for (const child of [...layout.group.childNodes]) if (!desiredChildren.includes(child as ChildNode)) child.remove();
      const projectSlot = nextLayout.slots.get('project-bar')!;
      move(projectSlot.parentElement!, projectBar, projectSlot); projectSlot.remove();
      // Only new outer wrappers remain; owned content was moved, never rebuilt.
      for (const child of [...host.childNodes]) if (!child.contains(layout.group) && !child.contains(projectBar) && child !== layout.group && child !== projectBar) child.remove();
      style.textContent = css;
      bindings.bind(nextBar.bindings);
      if (focused && focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
      else if (focused && !focused.isConnected) {
        const fallback = host.querySelector<HTMLElement>('.session-view:not([hidden]) [data-pi-id="prompt"]') ?? Object.values(bar.actions).find(button => button.isConnected && !button.hidden && !button.disabled);
        fallback?.focus({ preventScroll: true });
      }
      if (input?.isConnected && selection?.start !== null && selection?.start !== undefined) input.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
      for (const { node, top, left } of scroll) { node.scrollTop = top; node.scrollLeft = left; }
    },
    dispose() { disposed = true; bindings.dispose(); style.remove(); document.removeEventListener('compositionstart', compositionStart, true); document.removeEventListener('compositionend', compositionEnd, true); } };
}
