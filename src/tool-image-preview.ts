import { invoke } from '@tauri-apps/api/core';
import { writeImage } from '@tauri-apps/plugin-clipboard-manager';
import { MAX_IMAGE_PIXELS } from './image-attachments';
import type { CardPluginContext, CardPresentation } from './card-plugin-api';
import { closeModal, showModal } from './modal-motion';
import { setCodeIcon } from './pi/code-actions';

const mimeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export async function readLocalImagePreview(path: string, artifactSession?: string): Promise<Blob> {
  return imageBlob(await invoke<ArrayBuffer>('read_tool_image_preview', { path, artifactSession }));
}

export async function readTranscriptImagePreview(href: string, remote: boolean): Promise<Blob> {
  return imageBlob(await invoke<ArrayBuffer>('read_transcript_image_preview', { href, remote }));
}

function imageBlob(buffer: ArrayBuffer): Blob {
  const bytes = new Uint8Array(buffer);
  const type = mimeTypes[bytes[0]];
  if (!type || bytes.byteLength < 2) throw new Error('Image unavailable');
  return new Blob([bytes.subarray(1)], { type });
}

/** A shared mounted card component; harness adapters alone recognize native image results. */
export function toolImagePreview(context: CardPluginContext, load = readLocalImagePreview) {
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
  const disclosure = summary.closest('summary') ?? summary;
  disclosure.classList.add('tool-image-summary');
  const label = `Image viewed: ${name}`;
  summary.setAttribute('aria-label', label);
  const preview = createImagePreview(document, name, () => load(path), (_node, change) => context.mutate(change),
    (button, click) => context.on(button, 'click', click), { width: 220, height: 144 });
  disclosure.append(preview.node);
  return () => {
    preview.dispose();
    disclosure.classList.remove('tool-image-summary');
    if (summary.getAttribute('aria-label') === label) summary.removeAttribute('aria-label');
  };
}

export function createImagePreview(document: Document, name: string, load: () => Promise<Blob>,
  mutate: (node: HTMLElement, change: () => void) => void,
  listen: (button: HTMLButtonElement, click: (event: Event) => void) => () => void,
  bounds: { width: number; height: number; inline?: boolean },
) {
  const slot = document.createElement('span'); slot.className = 'tool-image-thumbnail';
  const status = document.createElement('span'); status.textContent = 'Loading preview…';
  if (bounds.inline) { slot.classList.add('image-link-preview'); status.hidden = true; }
  const button = document.createElement('button'); button.type = 'button'; button.hidden = true;
  button.className = 'image-thumbnail-open';
  button.setAttribute('aria-label', `Open image preview: ${name}`);
  const image = document.createElement('img'); image.alt = ''; image.decoding = 'async';
  const frame = document.createElement('span'); frame.className = 'image-thumbnail-frame';
  const copy = document.createElement('button'); copy.type = 'button'; copy.hidden = true;
  copy.className = 'image-thumbnail-copy'; copy.textContent = 'Copy';
  copy.setAttribute('aria-label', `Copy image: ${name}`);
  const copyStatus = document.createElement('span'); copyStatus.className = 'image-preview-copy-status';
  copyStatus.setAttribute('role', 'status');
  button.append(image); frame.append(button, copy, copyStatus); slot.append(status, frame);
  let url: string | undefined, dismiss: (() => void) | undefined, disposed = false, started = false;
  const releaseUrl = () => { if (url) { URL.revokeObjectURL(url); url = undefined; } };
  const fail = () => {
    releaseUrl();
    if (disposed) return;
    mutate(slot, () => {
      if (bounds.inline) slot.hidden = true;
      else { status.textContent = 'Image unavailable'; status.dataset.broken = ''; }
    });
  };
  const start = async () => {
    if (started || disposed) return;
    started = true;
    try {
      const blob = await load();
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
    const scale = Math.min(1, bounds.width / naturalWidth, bounds.height / naturalHeight);
    mutate(slot, () => {
      // Scale both axes together; CSS can shrink it further in narrow panes.
      button.style.width = `${naturalWidth * scale}px`;
      status.hidden = true; button.hidden = false; copy.hidden = false;
    });
  }, { once: true });
  const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer?.disconnect(); void start();
  }) : undefined;
  if (observer) observer.observe(slot); else void start();
  const unlisten = listen(button, event => {
    event.preventDefault(); event.stopPropagation();
    if (url && !dismiss) dismiss = openPreview(document, name, url, () => { dismiss = undefined; });
  });
  const unlistenCopy = listen(copy, event => {
    event.preventDefault(); event.stopPropagation();
    void copyPreviewImage(image, copy, () => !disposed && !!url && !copy.hidden, state => {
      copy.textContent = state === 'pending' ? 'Copying…' : state === 'copied' ? 'Copied' : 'Copy failed';
      copyStatus.textContent = copyFeedback[state];
    });
  });
  frame.addEventListener('pointerenter', () => {
    if (!copy.hasAttribute('aria-disabled')) { copy.textContent = 'Copy'; copyStatus.textContent = ''; }
  });
  return { node: slot, dispose() {
    disposed = true; observer?.disconnect(); unlisten(); unlistenCopy(); dismiss?.(); releaseUrl(); slot.remove();
  } };
}

export function createRemoteImagePreview(document: Document, name: string, load: () => Promise<Blob>,
  listen: (button: HTMLButtonElement, click: (event: Event) => void) => () => void,
) {
  const node = document.createElement('button');
  node.type = 'button'; node.className = 'image-link-remote'; node.textContent = 'Preview';
  node.setAttribute('aria-label', `Preview remote image: ${name}`);
  node.title = 'Load the image from its original host';
  let dismiss: (() => void) | undefined;
  const unlisten = listen(node, event => {
    event.stopPropagation();
    if (!dismiss) dismiss = openPreview(document, name, load, () => { dismiss = undefined; });
  });
  return { node, dispose() { unlisten(); dismiss?.(); node.remove(); } };
}

function openPreview(document: Document, name: string, source: string | (() => Promise<Blob>), closed: () => void): () => void {
  const dialog = document.createElement('dialog'); dialog.className = 'nimrod-modal tool-image-dialog';
  dialog.setAttribute('aria-label', `Image preview: ${name}`);
  const layout = document.createElement('div'); layout.className = 'image-preview-layout';
  layout.tabIndex = -1; layout.autofocus = true;
  const image = document.createElement('img'); image.alt = name; image.hidden = true;
  const status = document.createElement('span'); status.className = 'image-preview-load-status';
  status.setAttribute('role', 'status'); status.textContent = 'Loading preview…';
  const actions = document.createElement('form'); actions.method = 'dialog'; actions.className = 'modal-actions image-preview-actions';
  const copyStatus = document.createElement('span'); copyStatus.className = 'image-preview-copy-status';
  copyStatus.setAttribute('role', 'status');
  const copy = document.createElement('button'); copy.type = 'button'; copy.disabled = true;
  copy.setAttribute('aria-label', 'Copy image'); copy.title = 'Copy image'; setCodeIcon(copy, 'copy');
  const close = document.createElement('button'); close.type = 'submit';
  close.setAttribute('aria-label', 'Close image preview'); close.title = 'Close'; setCodeIcon(close, 'close');
  actions.append(copy, close); layout.append(image, status, actions, copyStatus);
  dialog.append(layout); document.body.append(dialog);
  let ownedUrl: string | undefined, removed = false;
  const remove = () => {
    if (removed) return;
    removed = true; dialog.remove();
    if (ownedUrl) URL.revokeObjectURL(ownedUrl);
    closed();
  };
  const fail = () => { image.hidden = true; copy.disabled = true; status.hidden = false; status.textContent = 'Image unavailable'; };
  image.addEventListener('error', fail, { once: true });
  image.addEventListener('load', () => {
    if (removed) return;
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) { fail(); return; }
    layout.style.setProperty('--image-preview-natural-width', `${naturalWidth}px`);
    layout.style.setProperty('--image-preview-ratio', String(naturalWidth / naturalHeight));
    status.hidden = true; image.hidden = false; copy.disabled = false;
  }, { once: true });
  copy.addEventListener('click', () => {
    void copyPreviewImage(image, copy, () => dialog.open && !removed, state => {
      copy.title = copyStatus.textContent = copyFeedback[state];
      setCodeIcon(copy, state === 'pending' ? 'copy' : state === 'copied' ? 'check' : 'error');
    });
  });
  dialog.addEventListener('pointerenter', () => {
    if (copy.hasAttribute('aria-disabled')) return;
    copyStatus.textContent = ''; copy.title = 'Copy image'; setCodeIcon(copy, 'copy');
  });
  dialog.addEventListener('close', remove, { once: true });
  try { showModal(dialog); } catch (error) { remove(); throw error; }
  if (typeof source === 'string') image.src = source;
  else {
    void Promise.resolve().then(() => removed ? undefined : source()).then(blob => {
      if (removed || !blob) return;
      ownedUrl = URL.createObjectURL(blob); image.src = ownedUrl;
    }).catch(() => { if (!removed) fail(); });
  }
  return () => { closeModal(dialog); remove(); };
}

const copyFeedback = { pending: 'Copying…', copied: 'Copied to clipboard', failed: 'Could not copy image' };

async function copyPreviewImage(image: HTMLImageElement, button: HTMLButtonElement, alive: () => boolean,
  feedback: (state: keyof typeof copyFeedback) => void,
): Promise<void> {
  if (button.disabled || button.hasAttribute('aria-disabled') || !alive()) return;
  button.setAttribute('aria-disabled', 'true'); feedback('pending');
  try {
    const bytes = await previewPng(image);
    if (!alive()) return;
    await writeImage(Array.from(new Uint8Array(bytes)));
    if (alive()) feedback('copied');
  } catch {
    if (alive()) feedback('failed');
  } finally {
    button.removeAttribute('aria-disabled');
  }
}

/** Clipboard gets full-resolution pixels, not the fitted CSS size or the URL. */
async function previewPng(image: HTMLImageElement): Promise<ArrayBuffer> {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > MAX_IMAGE_PIXELS) throw new Error('Image exceeds clipboard dimensions');
  const canvas = image.ownerDocument.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not encode image');
  context.drawImage(image, 0, 0);
  return (await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode image')), 'image/png');
  })).arrayBuffer();
}
