/** A horizontally scrollable tab strip, with direct access to offscreen groups
 * even on narrow sidebars and systems with overlay scrollbars. */
export function collectionSubtabs(doc: Document, panel: HTMLElement, choose: (group: string) => void) {
  const bar = doc.createElement('div'); bar.className = 'extension-filters';
  const strip = doc.createElement('div'); strip.setAttribute('role', 'tablist');
  strip.setAttribute('aria-label', 'Collection groups');
  const jump = doc.createElement('select'); jump.setAttribute('aria-label', 'Choose collection group');
  jump.title = 'Choose collection group';
  jump.onchange = () => { choose(jump.value); buttons.get(jump.value)?.focus({ preventScroll: true }); };
  const menu = doc.createElement('label'); menu.append('⌄', jump);
  bar.append(strip, menu);
  const buttons = new Map<string, HTMLButtonElement>();
  let serial = 0;
  strip.onkeydown = event => {
    if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.isComposing) return;
    const keys = [...buttons.keys()];
    const index = keys.findIndex(key => buttons.get(key) === event.target);
    if (index < 0) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 :
      event.key === 'ArrowRight' ? (index + 1) % keys.length :
      event.key === 'ArrowLeft' ? (index + keys.length - 1) % keys.length : -1;
    if (next < 0) return;
    event.preventDefault();
    choose(keys[next]); buttons.get(keys[next])?.focus({ preventScroll: true });
  };
  function reveal(button: HTMLButtonElement) {
    const left = button.offsetLeft, right = left + button.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
  }
  function update(groups: Map<string, number>, selected: string) {
    const focused = strip.contains(doc.activeElement) ? doc.activeElement as HTMLElement : undefined;
    const old = new Map(buttons);
    buttons.clear();
    const options: HTMLOptionElement[] = [];
    for (const [group, count] of groups) {
      const button = old.get(group) ?? doc.createElement('button');
      if (!button.id) {
        button.id = 'collection-group-' + ++serial;
        button.type = 'button'; button.setAttribute('role', 'tab');
        button.setAttribute('aria-controls', panel.id);
        button.onclick = () => choose(group);
      }
      button.textContent = (group || 'All') + ' (' + count + ')';
      button.title = button.textContent;
      button.tabIndex = selected === group ? 0 : -1;
      button.setAttribute('aria-selected', String(selected === group));
      buttons.set(group, button);
      const option = doc.createElement('option'); option.value = group; option.textContent = button.textContent;
      options.push(option);
    }
    strip.replaceChildren(...buttons.values()); jump.replaceChildren(...options); jump.value = selected;
    const active = buttons.get(selected)!;
    panel.setAttribute('aria-labelledby', active.id);
    if (focused) (focused.isConnected ? focused : active).focus({ preventScroll: true });
    reveal(active);
  }
  return { bar, update, focus() { buttons.get(jump.value)?.focus({ preventScroll: true }); } };
}
