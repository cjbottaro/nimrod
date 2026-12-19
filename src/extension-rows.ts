import { createSignal, mapArray, type Accessor, type Setter } from 'solid-js';

/** The host replaces snapshot objects; only their opaque IDs identify mounted
 * components. mapArray owns each row's effects and cleanups until its ID leaves.
 * Call reconcile from the owning render effect, before placing the returned DOM. */
export function keyedRows<T, Row>(mount: (id: string, value: Accessor<T>, setValue: Setter<T>) => Row) {
  let snapshot: ReadonlyMap<string, T>;
  const components = mapArray(() => Array.from(snapshot.keys()), id => {
    const [value, setValue] = createSignal<T>(snapshot.get(id)!);
    return { id, row: mount(id, value, setValue), setValue };
  });
  return (next: ReadonlyMap<string, T>) => {
    snapshot = next;
    const rows = new Map<string, Row>();
    for (const { id, row, setValue } of components()) {
      setValue(() => next.get(id)!);
      rows.set(id, row);
    }
    return rows;
  };
}

/** Removed rows are detached by their own cleanup. Don't reinsert stable
 * siblings: native focus, menus and scroll anchors stay attached. */
export function orderRows(parent: HTMLElement, rows: Iterable<HTMLElement>) {
  let cursor = parent.firstElementChild;
  for (const row of rows) {
    if (row !== cursor) parent.insertBefore(row, cursor);
    cursor = row.nextElementSibling;
  }
}
