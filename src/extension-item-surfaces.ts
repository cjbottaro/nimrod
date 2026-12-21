import { createRenderEffect, createRoot, createSignal, on, onCleanup } from 'solid-js';
import type { SidebarItem } from './extension-api';
import type { ExtensionCollection } from './extension-collection';
import type { CollectionPickerProps, ItemDetailsProps } from './extension-ui-api';
import { webIndicatorLink } from './extension-indicators';
import { mountSlot } from './extension-ui';
import { closeModal, showModal } from './modal-motion';

interface Host {
  allowed(): boolean;
  beginNavigation(): () => boolean;
  selectCollection(id: string): void;
  changed(): void;
  error(message: string): void;
  link(href: string): void;
}

export function installExtensionItemSurfaces(panel: HTMLElement, host: Host) {
  return createRoot(dispose => {
    const doc = panel.ownerDocument;
    const [collections, setCollections] = createSignal(new Map<string, ExtensionCollection>());
    type Target = { extension: string; scope: string | undefined; item: SidebarItem };
    const [target, setTarget] = createSignal<Target>();
    const [inspection, setInspection] = createSignal<{ extension: string; itemId: string; reveal: boolean }>();
    let closePicker: (() => void) | undefined, pickerScope: { extension: string; scope: string | undefined } | undefined;
    let disposed = false, detailOpener: HTMLElement | null = null;

    function close(notify = true) {
      if (!target()) return;
      const opener = notify && panel.contains(doc.activeElement) ? detailOpener : null;
      detailOpener = null;
      setTarget(undefined); setInspection(undefined);
      if (notify) host.changed();
      if (opener?.isConnected && !opener.closest('[hidden], [inert]') && !doc.querySelector('dialog[open]')) opener.focus({ preventScroll: true });
    }
    function open(extension: string, id: string, reveal = false) {
      const collection = collections().get(extension), item = collection?.items.find(candidate => candidate.id === id);
      if (disposed || !host.allowed() || !item || !collection?.views?.ItemDetails) return;
      const selection = { extension, scope: collection.scope, item };
      if (!panel.contains(doc.activeElement)) detailOpener = doc.activeElement as HTMLElement | null;
      host.selectCollection(extension);
      host.beginNavigation();
      setTarget(selection);
      setInspection({ extension, itemId: id, reveal });
      host.changed();
      if (!doc.querySelector('dialog[open]')) panel.focus({ preventScroll: true });
    }
    createRenderEffect(on(target, selection => {
      panel.hidden = !selection;
      if (!selection) return;
      const collection = collections().get(selection.extension);
      if (!collection?.views?.ItemDetails) return;
      const mount = doc.createElement('div'); mount.className = 'extension-item-content'; panel.append(mount);
      const [loading, setLoading] = createSignal(!!collection.readDetails);
      const [data, setData] = createSignal<ItemDetailsProps['data']>();
      const [error, setError] = createSignal<string>();
      let live = true;
      const current = () => live && target() === selection;
      const item = () => collections().get(selection.extension)?.items.find(item => item.id === selection.item.id) ?? selection.item;
      onCleanup(() => { live = false; mount.remove(); });
      mountSlot(mount, collection.scope, { error: host.error }, collection.views.ItemDetails, {
        get item() { return item(); },
        get loading() { return loading(); },
        get data() { return data(); },
        get error() { return error(); },
        close() { if (current()) { host.beginNavigation(); close(); } },
        openIndicator(index: number) {
          if (!current() || !Number.isInteger(index) || index < 0) return;
          const href = webIndicatorLink(item().indicators?.[index]?.href);
          if (href) host.link(href);
        },
      } satisfies ItemDetailsProps, () => { queueMicrotask(() => { if (current()) close(); }); return undefined; });
      if (collection.readDetails) void collection.readDetails(selection.item.id).then(value => {
        if (current()) setData(value);
      }, failure => {
        if (current()) setError(String(failure).slice(0, 500));
      }).finally(() => { if (current()) setLoading(false); });
    }));

    function pick(extension: string, scope: string, title: string, actionCurrent: () => boolean): Promise<void> {
      const collection = collections().get(extension);
      if (disposed || !host.allowed() || !actionCurrent() || collection?.scope !== scope || !collection.views?.CollectionPicker
          || closePicker || doc.querySelector('dialog[open]')) return Promise.resolve();
      const component = collection.views.CollectionPicker;
      const navigationCurrent = host.beginNavigation();
      const opener = doc.activeElement as HTMLElement | null;
      const dialog = doc.createElement('dialog'); dialog.className = 'nimrod-modal';
      const stack = doc.createElement('div'); stack.className = 'modal-stack';
      const header = doc.createElement('header'); header.className = 'modal-header';
      const heading = doc.createElement('h2'); heading.className = 'modal-title';
      heading.id = 'extension-collection-picker-title'; heading.textContent = title; heading.tabIndex = -1;
      dialog.setAttribute('aria-labelledby', heading.id);
      const body = doc.createElement('div'); body.className = 'modal-body';
      const footer = doc.createElement('footer'); footer.className = 'modal-actions';
      const cancel = doc.createElement('button'); cancel.type = 'button'; cancel.className = 'secondary utility-button'; cancel.textContent = 'Cancel';
      header.append(heading); footer.append(cancel); stack.append(header, body, footer); dialog.append(stack); doc.body.append(dialog);
      return new Promise<void>(resolve => {
        let finished = false, release: (() => void) | undefined;
        const read = () => collections().get(extension);
        const finish = (picked?: string) => {
          if (finished) return;
          finished = true; closePicker = undefined; pickerScope = undefined;
          dialog.removeEventListener('close', dismissed);
          if (dialog.open) closeModal(dialog);
          release?.(); dialog.remove();
          if (picked && navigationCurrent() && actionCurrent() && read()?.scope === scope) open(extension, picked, true);
          else if (opener?.isConnected && !opener.closest('[hidden], [inert]') && !doc.querySelector('dialog[open]')) opener.focus({ preventScroll: true });
          resolve();
        };
        const dismissed = () => finish();
        dialog.addEventListener('close', dismissed);
        closePicker = dismissed; pickerScope = { extension, scope }; cancel.onclick = dismissed;
        release = createRoot(retire => {
          mountSlot(body, scope, { error: host.error }, component, {
            get items() { return read()?.items ?? []; },
            get loading() { return !!read()?.loading; },
            get error() { return read()?.error; },
            choose(id) {
              if (dialog.open && read()?.items.some(item => item.id === id)) finish(id);
            },
          } satisfies CollectionPickerProps, () => { queueMicrotask(dismissed); return undefined; });
          return retire;
        }, null);
        showModal(dialog);
        (body.querySelector<HTMLElement>('[autofocus], input:not([disabled])') ?? heading).focus({ preventScroll: true });
      });
    }

    return {
      get active() { return !!target(); },
      get extension() { return target()?.extension; },
      inspection(id: string) { const state = inspection(); return state?.extension === id ? state : undefined; },
      open, close, pick,
      sync(next: readonly ExtensionCollection[]) {
        setCollections(new Map(next.map(collection => [collection.id, collection])));
        const selected = target();
        if (selected) {
          const live = collections().get(selected.extension);
          if (!live || live.scope !== selected.scope) close();
        }
        if (pickerScope && collections().get(pickerScope.extension)?.scope !== pickerScope.scope) closePicker?.();
      },
      dispose() { disposed = true; closePicker?.(); dispose(); panel.hidden = true; },
    };
  });
}
