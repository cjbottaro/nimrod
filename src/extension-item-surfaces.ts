import { createComponent, createMemo, createRenderEffect, createRoot, createSignal, on, onCleanup } from 'solid-js';
import type { SidebarItem } from './extension-api';
import type { ExtensionCollection } from './extension-collection';
import type { CollectionPickerProps, ItemDetailsProps } from './extension-ui-api';
import { webIndicatorLink } from './extension-indicators';
import { mountSlot } from './extension-ui';
import { closeModal, showModal } from './modal-motion';
import { mountCollectionView } from './extension-collection-view';
import type { LinkedSession } from './extension-tree';
import type { SessionListEntry } from './session-list';

interface Host {
  allowed(): boolean;
  beginNavigation(): () => boolean;
  selectCollection(id: string): void;
  changed(): void;
  error(message: string): void;
  link(href: string): void;
  links(extension: string): LinkedSession[];
  openSession(extension: string, item: SidebarItem, session: LinkedSession, current: () => boolean): Promise<void>;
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
    const [linksRevision, invalidateLinks] = createSignal(0);
    let detailView: ReturnType<typeof mountCollectionView> | undefined;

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
      const selectedItem = createMemo(item);
      const onlyItem = createMemo(() => [selectedItem()]);
      const collectionView = createMemo(() => {
        const view = collections().get(selection.extension);
        return view && view.scope === selection.scope ? { ...view, items: onlyItem() } : undefined;
      });
      const component = collection.views.ItemDetails;
      onCleanup(() => { live = false; detailView = undefined; mount.remove(); });
      detailView = mountCollectionView(mount, collection.scope, view => createComponent(component, {
        get item() { return selectedItem(); },
        get loading() { return loading(); },
        get data() { return data(); },
        get error() { return error(); },
        get sessions() { return view.rows[0]?.sessions ?? []; },
        get now() { return view.now; },
        get canEditTitle() { return view.rows[0]?.canEditTitle ?? false; },
        get editingTitle() { return view.rows[0]?.editingTitle ?? false; },
        close() { if (current()) { host.beginNavigation(); close(); } },
        editTitle: () => view.editTitle(selection.item.id),
        openSession: id => view.openSession(selection.item.id, id),
        openLink(href: string) {
          const url = current() && host.allowed() && webIndicatorLink(href);
          if (url) host.link(url);
        },
        openIndicator(index: number) {
          if (!current() || !Number.isInteger(index) || index < 0) return;
          const href = webIndicatorLink(selectedItem().indicators?.[index]?.href);
          if (href && host.allowed()) host.link(href);
        },
      } satisfies ItemDetailsProps), {
        collection: collectionView, linksRevision, selectedSession: () => undefined, current,
        links: () => host.links(selection.extension).filter(link => link.item === selection.item.id),
        open: (item, session, valid) => session ? host.openSession(selection.extension, item, session, valid) : Promise.resolve(),
        link: href => { if (current() && host.allowed()) host.link(href); },
        error: host.error, fallback: () => queueMicrotask(() => { if (current()) close(); }),
        inspection: () => undefined, inspect() {},
      });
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
      linksChanged() { if (detailView) invalidateLinks(n => n + 1); },
      updateSession(id: string, entry: SessionListEntry) { detailView?.update(id, entry); },
      refreshTimes() { detailView?.refreshTimes(); },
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
