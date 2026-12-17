/** Filter/reorder retained Settings rows without detaching surviving focus targets. */
export function reconcileSettingsList(list: HTMLElement, rows: readonly Node[]) {
  const keep = new Set(rows);
  for (const child of [...list.childNodes]) if (!keep.has(child)) child.remove();
  let next = list.firstChild;
  for (const row of rows) {
    if (next && row === next) next = next.nextSibling;
    else list.insertBefore(row, next);
  }
}
