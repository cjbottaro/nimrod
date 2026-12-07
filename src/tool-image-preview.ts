import { invoke } from '@tauri-apps/api/core';
import type { CardPluginContext, CardPresentation } from './card-plugin-api';
import { closeModal, showModal } from './modal-motion';

const mimeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

async function readImage(path: string): Promise<Blob> {
  const bytes = new Uint8Array(await invoke<ArrayBuffer>('read_tool_image_preview', { path }));
  const type = mimeTypes[bytes[0]];
  if (!type || bytes.byteLength < 2) throw new Error('Image unavailable');
  return new Blob([bytes.subarray(1)], { type });
}

/** A shared mounted card component; harness adapters alone recognize native image results. */
export function toolImagePreview(context: CardPluginContext, load = readImage) {
  let current: { path: string; dispose(): void } | undefined;
  return {
    update(path: string | undefined): CardPresentation | undefined {
      if (current && current.path !== path) { current.dispose(); current = undefined; }
      if (!path) return;
      const name = path.split(/[\\/]/).pop() || path;
      if (!current) current = { path, dispose: mountThumbnail(context, path, name, load) };
      return { title: 'Image viewed', preview: name, sections: [], rawOutputDisclosure: true };
    },
    dispose() { current?.dispose(); current = undefined; },
  };
}

function mountThumbnail(context: CardPluginContext, path: string, name: string, load: (path: string) => Promise<Blob>): () => void {
  const { document, summary } = context;
  const slot = document.createElement('span'); slot.className = 'tool-image-thumbnail';
  const status = document.createElement('span'); status.textContent = 'Loading preview…';
  const button = document.createElement('button'); button.type = 'button'; button.hidden = true;
  button.setAttribute('aria-label', `Open image preview: ${name}`);
  const image = document.createElement('img'); image.alt = ''; image.decoding = 'async';
  // A second row within <summary> stays visible while native <details> is collapsed.
  const disclosure = summary.closest('summary') ?? summary;
  disclosure.classList.add('tool-image-summary');
  button.append(image); slot.append(status, button); disclosure.append(slot);
  const label = `Image viewed: ${name}`;
  summary.setAttribute('aria-label', label);
  let url: string | undefined, dismiss: (() => void) | undefined, disposed = false, started = false;
  const releaseUrl = () => { if (url) { URL.revokeObjectURL(url); url = undefined; } };
  const fail = () => {
    releaseUrl();
    if (disposed) return;
    context.mutate(() => { status.textContent = 'Image unavailable'; status.dataset.broken = ''; });
  };
  const start = async () => {
    if (started || disposed) return;
    started = true;
    try {
      const blob = await load(path);
      if (disposed) return;
      url = URL.createObjectURL(blob);
      image.src = url;
    } catch { if (!disposed) fail(); }
  };
  image.addEventListener('error', fail, { once: true });
  image.addEventListener('load', () => {
    if (disposed || !url) return;
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) { fail(); return; }
    const scale = Math.min(1, 220 / naturalWidth, 144 / naturalHeight);
    context.mutate(() => {
      // Scale both axes together; CSS can shrink it further in narrow panes.
      button.style.width = `${naturalWidth * scale}px`;
      status.hidden = true; button.hidden = false;
    });
  }, { once: true });
  const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer?.disconnect(); void start();
  }) : undefined;
  if (observer) observer.observe(slot); else void start();
  const unlisten = context.on(button, 'click', event => {
    event.preventDefault(); event.stopPropagation();
    if (url && !dismiss) dismiss = openPreview(document, name, url, () => { dismiss = undefined; });
  });
  return () => {
    disposed = true; observer?.disconnect(); unlisten(); dismiss?.(); releaseUrl(); slot.remove();
    disclosure.classList.remove('tool-image-summary');
    if (summary.getAttribute('aria-label') === label) summary.removeAttribute('aria-label');
  };
}

function openPreview(document: Document, name: string, url: string, closed: () => void): () => void {
  const dialog = document.createElement('dialog'); dialog.className = 'nimrod-modal tool-image-dialog';
  dialog.setAttribute('aria-label', `Image preview: ${name}`);
  const stack = document.createElement('div'); stack.className = 'modal-stack';
  const header = document.createElement('header'); header.className = 'modal-header';
  const title = document.createElement('h2'); title.className = 'modal-title'; title.textContent = name; header.append(title);
  const body = document.createElement('div'); body.className = 'modal-body'; body.tabIndex = 0; body.setAttribute('aria-label', 'Image');
  const image = document.createElement('img'); image.src = url; image.alt = name; body.append(image);
  const actions = document.createElement('form'); actions.className = 'modal-actions'; actions.method = 'dialog';
  const size = document.createElement('button'); size.type = 'button'; size.textContent = '100%'; size.setAttribute('aria-pressed', 'false');
  size.onclick = () => {
    const actual = body.toggleAttribute('data-actual-size'); size.setAttribute('aria-pressed', String(actual));
    body.scrollTop = 0; body.scrollLeft = 0;
  };
  const close = document.createElement('button'); close.textContent = 'Close'; close.autofocus = true;
  actions.append(size, close); stack.append(header, body, actions); dialog.append(stack); document.body.append(dialog);
  const remove = () => { dialog.remove(); closed(); };
  dialog.addEventListener('close', remove, { once: true });
  try { showModal(dialog); } catch (error) { remove(); throw error; }
  return () => { closeModal(dialog); remove(); };
}
