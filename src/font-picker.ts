import { batch, createMemo, createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import { reconcileRetainedChildren } from './solid-retained-dom';
import { showModal, closeModal } from './modal-motion';
import { fontStack, validFontFamily } from './typography';

export interface InstalledFont { family: string; monospace: boolean; }

export function installFontPicker(doc: Document, host: {
  fonts(): Promise<InstalledFont[]>;
  report(message?: string): void;
}) {
  return createRoot(dispose => {
    const realm = doc.defaultView as Window & typeof globalThis;
    const controller = new realm.AbortController(), signal = controller.signal;
    const dialog = doc.createElement('dialog');
    dialog.id = 'font-picker'; dialog.className = 'nimrod-modal modal-stack';
    dialog.setAttribute('aria-labelledby', 'font-picker-title');
    dialog.innerHTML = '<header class="modal-header"><h2 id="font-picker-title" class="modal-title"></h2><button type="button" class="secondary utility-button" data-refresh>Refresh</button><button type="button" class="secondary" data-close aria-label="Close font picker">Close</button></header><input id="font-picker-search" type="search" role="combobox" aria-label="Search installed font families" aria-controls="font-picker-list" aria-autocomplete="list" aria-expanded="true" autocomplete="off" spellcheck="false"><div id="font-picker-list" class="modal-body font-picker-list" role="listbox" aria-label="Installed font families"></div><p class="modal-description" role="status"></p>';
    doc.body.append(dialog);
    const input = dialog.querySelector<HTMLInputElement>('input')!;
    const list = dialog.querySelector<HTMLElement>('[role=listbox]')!;
    const status = dialog.querySelector<HTMLElement>('[role=status]')!;
    const refresh = dialog.querySelector<HTMLButtonElement>('[data-refresh]')!;
    type Request = { monospace: boolean; current: string; opener: HTMLElement; select(family: string): void };
    let generation = 0, disposed = false, closing = false;
    const [request, setRequest] = createSignal<Request>();
    const [fonts, setFonts] = createSignal<InstalledFont[]>();
    const [loading, setLoading] = createSignal(false);
    const [query, setQuery] = createSignal('');
    const [selected, setSelected] = createSignal(0);

    // Inventory/order and sample DOM are independent of search and keyboard navigation.
    const options = createMemo(() => {
      const owner = request();
      if (!owner) return [];
      const catalog = fonts();
      const available = [...(catalog ?? [])];
      const missing = owner.current && !available.some(font => font.family === owner.current);
      if (missing) available.push({ family: owner.current, monospace: owner.monospace });
      available.sort((a, b) => (owner.monospace ? Number(b.monospace) - Number(a.monospace) : 0) || a.family.localeCompare(b.family));
      return [{ family: '', monospace: owner.monospace }, ...available].map((font, index) => {
        const row = doc.createElement('div'); row.className = 'font-picker-option'; row.id = `font-picker-option-${index}`;
        row.setAttribute('role', 'option'); row.setAttribute('aria-selected', 'false');
        row.setAttribute('aria-label', font.family || 'System default');
        if (font.family === owner.current) row.setAttribute('aria-current', 'true');
        const name = doc.createElement('span'); name.textContent = font.family || 'System default';
        name.style.fontFamily = fontStack(font.family, owner.monospace);
        const detail = doc.createElement('small');
        detail.textContent = !font.family ? 'System fallback' : !catalog ? 'Saved font' : missing && font.family === owner.current ? 'Unavailable · using fallback' : font.monospace ? 'Monospace' : '';
        row.append(name, detail);
        return { row, family: font.family, search: name.textContent.toLocaleLowerCase() };
      });
    });
    const matches = createMemo(() => {
      const words = query().split(/\s+/).filter(Boolean);
      return options().filter(item => words.every(word => item.search.includes(word)));
    });
    createRenderEffect(() => {
      const rows = matches().map(({ row }, index) => {
        if (row.dataset.index !== String(index)) row.dataset.index = String(index);
        return row;
      });
      reconcileRetainedChildren(list, rows);
    });
    const active = createMemo(() => matches()[selected()]?.row);
    createRenderEffect(() => {
      const row = active();
      if (!row) { input.removeAttribute('aria-activedescendant'); return; }
      input.setAttribute('aria-activedescendant', row.id);
      row.setAttribute('aria-selected', 'true');
      onCleanup(() => row.setAttribute('aria-selected', 'false'));
    });
    const reveal = () => active()?.scrollIntoView?.({ block: 'nearest' });
    createRenderEffect(() => {
      status.textContent = loading() ? 'Reading installed fonts… System default remains available.'
        : matches().length ? `${matches().length} families · Enter to choose · Esc to close` : 'No matching fonts.';
    });
    createRenderEffect(() => {
      input.setAttribute('aria-busy', String(loading()));
      refresh.disabled = loading();
    });
    async function load() {
      const version = ++generation;
      setLoading(true);
      try {
        const result = await host.fonts();
        if (disposed || version !== generation) return;
        if (!Array.isArray(result) || result.some(font => !font || !validFontFamily(font.family) || !font.family || typeof font.monospace !== 'boolean')) throw new Error('Invalid installed-font catalog.');
        const highlighted = matches()[selected()]?.family;
        batch(() => {
          setFonts([...new Map(result.map(font => [font.family, font])).values()]);
          setSelected(Math.max(0, matches().findIndex(font => font.family === highlighted)));
        });
        reveal();
        host.report();
      } catch (error) {
        if (!disposed && version === generation) host.report(`Could not list installed fonts: ${String(error)}. Choose System default or Refresh to try again.`);
      } finally {
        if (!disposed && version === generation) setLoading(false);
      }
    }
    function close(family?: string) {
      const previous = request();
      generation++;
      closing = true;
      try { if (dialog.open) closeModal(dialog); } finally { closing = false; }
      batch(() => { setRequest(undefined); setLoading(false); });
      if (previous?.opener.isConnected && !disposed) previous.opener.focus({ preventScroll: true });
      if (family !== undefined && !disposed) previous?.select(family);
    }
    input.addEventListener('input', () => batch(() => { setSelected(0); setQuery(input.value.trim().toLocaleLowerCase()); }), { signal });
    dialog.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      else if (event.target === input && ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'].includes(event.key)) {
        event.preventDefault();
        const items = matches();
        if (event.key === 'Enter') { if (!event.repeat && items[selected()]) close(items[selected()].family); return; }
        if (event.key === 'Home') setSelected(0);
        else if (event.key === 'End') setSelected(Math.max(0, items.length - 1));
        else if (items.length) setSelected(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
        reveal();
      }
    }, { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal });
    dialog.addEventListener('close', () => { if (!closing && !dialog.open && request()) close(); }, { signal });
    list.addEventListener('click', event => {
      const row = event.target instanceof realm.Element ? event.target.closest<HTMLElement>('[data-index]') : null;
      const font = row ? matches()[Number(row.dataset.index)] : undefined;
      if (font) close(font.family);
    }, { signal });
    refresh.addEventListener('click', () => { void load(); }, { signal });
    dialog.querySelector('[data-close]')!.addEventListener('click', () => close(), { signal });
    onCleanup(() => { disposed = true; controller.abort(); close(); dialog.remove(); });
    return {
      open(options: Request) {
        if (disposed || dialog.open || doc.querySelector('dialog[open]:not(#settings-page)')) return;
        input.value = '';
        dialog.querySelector('h2')!.textContent = options.monospace ? 'Monospace font' : 'Conversation font';
        batch(() => {
          setRequest(options); setQuery('');
          setSelected(Math.max(0, matches().findIndex(font => font.family === options.current)));
        });
        showModal(dialog); reveal(); input.focus({ preventScroll: true });
        if (!fonts()) void load();
      },
      dispose,
    };
  });
}
