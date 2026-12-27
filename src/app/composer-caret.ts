/** The document range used for Transcript copy temporarily replaces the native
 * textarea range in WebKit. Paint the saved insertion point, not a second input. */
export function showComposerCaret(prompt: HTMLTextAreaElement, offset: number): () => void {
  const document = prompt.ownerDocument;
  const window = document.defaultView;
  const layer = document.createElement('div');
  layer.className = 'composer-retained-caret';
  layer.inert = true;
  layer.setAttribute('aria-hidden', 'true');
  const mirror = document.createElement('div');
  mirror.className = 'composer-inline-mirror';
  const caret = document.createElement('span');
  caret.hidden = true;
  // Keep the suffix in layout so wrapping is the same on either side of the
  // caret. A zero-width final character gives an empty last line a rect.
  const value = prompt.value;
  const text = document.createTextNode(value && !value.endsWith('\n') ? value : `${value}\u200b`);
  mirror.append(text);
  layer.append(mirror, caret);
  prompt.after(layer);
  const range = document.createRange();
  range.setStart(text, Math.min(offset, value.length));
  range.collapse(true);

  function position(): void {
    mirror.style.transform = `translate(${-prompt.scrollLeft}px, ${-prompt.scrollTop}px)`;
    const box = layer.getBoundingClientRect();
    const rect = range.getClientRects()[0];
    caret.hidden = !rect?.height || !box.width || !box.height;
    if (caret.hidden) return;
    // Both rectangles use the same (possibly zoomed) viewport coordinates.
    caret.style.left = `${100 * (rect.left - box.left) / box.width}%`;
    caret.style.top = `${100 * (rect.top - box.top) / box.height}%`;
    caret.style.height = `${100 * rect.height / box.height}%`;
  }

  const Observer = window?.ResizeObserver;
  const observer = Observer && new Observer(([entry]) => {
    if (entry) mirror.style.width = `${entry.contentRect.width}px`;
    position();
  });
  observer?.observe(prompt);
  const hide = () => { layer.hidden = true; };
  const show = () => { layer.hidden = false; position(); };
  window?.addEventListener('blur', hide);
  window?.addEventListener('focus', show);
  prompt.addEventListener('scroll', position, { passive: true });
  if (document.hasFocus()) show(); else hide();
  return () => {
    observer?.disconnect();
    window?.removeEventListener('blur', hide);
    window?.removeEventListener('focus', show);
    prompt.removeEventListener('scroll', position);
    layer.remove();
  };
}
