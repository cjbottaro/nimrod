/** Reconcile the children owned by a Solid list without replacing retained nodes. */
export function reconcileRetainedChildren(parent: HTMLElement, children: readonly Node[]): void {
  const wanted = new Set(children);
  // Remove stale nodes first, so deleting an earlier sibling doesn't detach a
  // surviving focused control just to move that control to the front.
  for (const child of Array.from(parent.childNodes)) if (!wanted.has(child)) parent.removeChild(child);
  let current = parent.firstChild;
  for (const child of children) {
    if (child === current) current = current.nextSibling;
    else parent.insertBefore(child, current);
  }
}
