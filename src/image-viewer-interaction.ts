/** Move this in-window dialog from its title bar; no position survives dismissal. */
export function installImageViewerInteraction(dialog: HTMLDialogElement, titleBar: HTMLElement): () => void {
  const { ownerDocument: document } = dialog;
  const window = document.defaultView!;
  const controller = new window.AbortController();
  const { signal } = controller;
  let x = 0, y = 0;
  let drag: { id: number; startX: number; startY: number; x: number; y: number } | undefined;
  const move = (nextX: number, nextY: number) => {
    const root = document.documentElement;
    const maxX = Math.max(0, (root.clientWidth - dialog.offsetWidth) / 2 - 4);
    const maxY = Math.max(0, (root.clientHeight - dialog.offsetHeight) / 2 - 4);
    x = Math.min(maxX, Math.max(-maxX, nextX)); y = Math.min(maxY, Math.max(-maxY, nextY));
    dialog.style.setProperty('--image-viewer-x', `${x}px`);
    dialog.style.setProperty('--image-viewer-y', `${y}px`);
  };
  const stop = () => {
    const id = drag?.id;
    drag = undefined; titleBar.removeAttribute('data-dragging');
    if (id !== undefined && titleBar.hasPointerCapture?.(id)) titleBar.releasePointerCapture(id);
  };
  const hide = () => { delete dialog.dataset.pointerInside; };
  const updatePointer = (event: PointerEvent) => {
    if (!dialog.open || event.pointerType === 'touch') return;
    delete dialog.dataset.keyboardActions;
    // The native modal can be the event target even over its backdrop.
    const { left, top, right, bottom } = dialog.getBoundingClientRect();
    dialog.toggleAttribute('data-pointer-inside', event.clientX >= left && event.clientX < right &&
      event.clientY >= top && event.clientY < bottom);
  };
  titleBar.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || drag) return;
    event.preventDefault();
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x, y };
    titleBar.dataset.dragging = '';
    try { titleBar.setPointerCapture(event.pointerId); } catch { /* Document listeners still end the drag. */ }
  }, { signal });
  document.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) {
      move(drag.x + event.clientX - drag.startX, drag.y + event.clientY - drag.startY);
    }
    updatePointer(event);
  }, { capture: true, signal });
  document.addEventListener('pointerover', updatePointer, { capture: true, signal });
  document.addEventListener('pointerdown', updatePointer, { capture: true, signal });
  document.addEventListener('pointerout', event => { if (!event.relatedTarget) hide(); }, { capture: true, signal });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    document.addEventListener(type, event => { if (drag?.id === event.pointerId) stop(); }, { capture: true, signal });
  }
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Tab') dialog.dataset.keyboardActions = '';
  }, { signal });
  window.addEventListener('blur', () => { stop(); hide(); delete dialog.dataset.keyboardActions; }, { signal });
  window.addEventListener('resize', () => { stop(); hide(); move(x, y); }, { signal });
  return () => { controller.abort(); stop(); };
}
