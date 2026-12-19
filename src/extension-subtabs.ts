import { batch, createRenderEffect, createRoot, createSelector, createSignal, onCleanup, type Accessor } from 'solid-js';
import { keyedRows, orderRows } from './extension-rows';

/** The strip and native jump menu share one keyed component per group. */
export function collectionSubtabs(doc: Document, panel: HTMLElement, choose: (group: string) => void) {
  return createRoot(dispose => {
    const bar = doc.createElement('div'); bar.className = 'extension-filters';
    const strip = doc.createElement('div'); strip.setAttribute('role', 'tablist');
    strip.setAttribute('aria-label', 'Collection groups');
    const jump = doc.createElement('select'); jump.setAttribute('aria-label', 'Choose collection group');
    jump.title = 'Choose collection group';
    const menu = doc.createElement('label'); menu.append('⌄', jump);
    bar.append(strip, menu);

    const [groups, setGroups] = createSignal<ReadonlyMap<string, number>>(new Map());
    const [selected, setSelected] = createSignal('');
    const active = createSelector(selected);
    let serial = 0;
    function mount(group: string, count: Accessor<number>) {
      const button = doc.createElement('button');
      button.id = 'collection-group-' + ++serial;
      button.type = 'button'; button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panel.id);
      button.onclick = () => choose(group);
      const option = doc.createElement('option'); option.value = group;
      createRenderEffect(() => {
        const label = (group || 'All') + ' (' + count() + ')';
        button.textContent = button.title = option.textContent = label;
      });
      createRenderEffect(() => {
        const current = active(group);
        button.tabIndex = current ? 0 : -1;
        button.setAttribute('aria-selected', String(current));
      });
      onCleanup(() => { button.onclick = null; button.remove(); option.remove(); });
      return { button, option };
    }

    const reconcile = keyedRows(mount);
    const [rows, setRows] = createSignal(new Map<string, ReturnType<typeof mount>>());
    createRenderEffect(() => {
      const focused = strip.contains(doc.activeElement) ? doc.activeElement as HTMLElement : undefined;
      const next = reconcile(groups());
      const ordered = [...next.values()];
      orderRows(strip, ordered.map(row => row.button));
      orderRows(jump, ordered.map(row => row.option));
      setRows(next);
      if (focused && focused !== doc.activeElement) {
        (focused.isConnected ? focused : next.get(selected())?.button)?.focus({ preventScroll: true });
      }
    });
    createRenderEffect(() => {
      const button = rows().get(selected())?.button;
      if (!button) return;
      if (jump.value !== selected()) jump.value = selected();
      panel.setAttribute('aria-labelledby', button.id);
      const left = button.offsetLeft, right = left + button.offsetWidth;
      if (left < strip.scrollLeft) strip.scrollLeft = left;
      else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
    });
    function jumpTo(group: string) {
      choose(group);
      rows().get(group)?.button.focus({ preventScroll: true });
    }
    jump.onchange = () => jumpTo(jump.value);
    strip.onkeydown = event => {
      if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.isComposing) return;
      const keys = [...rows().keys()];
      const index = keys.findIndex(key => rows().get(key)?.button === event.target);
      if (index < 0) return;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 :
        event.key === 'ArrowRight' ? (index + 1) % keys.length :
        event.key === 'ArrowLeft' ? (index + keys.length - 1) % keys.length : -1;
      if (next < 0) return;
      event.preventDefault(); jumpTo(keys[next]);
    };
    onCleanup(() => { jump.onchange = strip.onkeydown = null; bar.remove(); });
    return {
      bar, dispose,
      update(counts: ReadonlyMap<string, number>, group: string) {
        batch(() => { setGroups(counts); setSelected(group); });
      },
      focus() { rows().get(selected())?.button.focus({ preventScroll: true }); },
    };
  });
}
