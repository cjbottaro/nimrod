import { createRenderEffect, createRoot, createSelector, createSignal, onCleanup } from 'solid-js';

export type SettingsCategory = 'appearance' | 'interaction' | 'notifications' | 'performance' | 'diagnostics' | 'keybindings' | 'runtime' | 'extensions';

/** Mounted category panels retain dirty controls, searches and independent scroll offsets. */
export function installSettingsNavigation(page: HTMLDialogElement) {
  return createRoot(dispose => {
    const document = page.ownerDocument;
    const list = page.querySelector<HTMLElement>('#settings-categories')!;
    const allTabs = [...list.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const visibleTabs = () => allTabs.filter(tab => !tab.hidden);
    const panels = [...page.querySelectorAll<HTMLElement>('.settings-panel')];
    const [selected, setSelected] = createSignal<SettingsCategory>('appearance');
    const active = createSelector(selected);
    for (const tab of allTabs) createRenderEffect(() => {
      const current = active(tab.dataset.category as SettingsCategory);
      tab.setAttribute('aria-selected', String(current));
      tab.tabIndex = current ? 0 : -1;
    });
    for (const panel of panels) createRenderEffect(() => {
      panel.hidden = !active(panel.dataset.category as SettingsCategory);
    });
    const blocked = () => !page.open || [...document.querySelectorAll('dialog[open], #dialog.open')].some(dialog => dialog !== page);
    const select = (category: SettingsCategory) => {
      if (blocked()) return false;
      const tab = visibleTabs().find(tab => tab.dataset.category === category);
      if (!tab) return false;
      setSelected(category);
      return true;
    };
    const click = (event: Event) => {
      const tab = (event.target as Element).closest<HTMLButtonElement>('[role=tab]');
      if (tab && visibleTabs().includes(tab)) select(tab.dataset.category as SettingsCategory);
    };
    const key = (event: KeyboardEvent) => {
      if (blocked() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const tabs = visibleTabs();
      const index = tabs.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      const next = event.key === 'ArrowDown' ? (index + 1) % tabs.length : event.key === 'ArrowUp' ? (index + tabs.length - 1) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined;
      if (next === undefined) return;
      event.preventDefault(); select(tabs[next].dataset.category as SettingsCategory); tabs[next].focus({ preventScroll: true });
    };
    list.addEventListener('click', click); list.addEventListener('keydown', key);
    onCleanup(() => { list.removeEventListener('click', click); list.removeEventListener('keydown', key); });
    return { select, get selected() { return selected(); }, dispose };
  });
}
