import { invoke } from '@tauri-apps/api/core';
import { documentProbe, measureWork, type FinishInterval } from './performance-diagnostics';
import { writeImage } from '@tauri-apps/plugin-clipboard-manager';
import { MAX_IMAGE_PIXELS } from './image-attachments';
import type { CardPluginContext, CardPresentation } from './card-plugin-api';
import { closeModal, showModal } from './modal-motion';
import { setCodeIcon } from './pi/code-actions';
import { installImageViewerInteraction } from './image-viewer-interaction';

const mimeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export async function readLocalImagePreview(path: string): Promise<Blob> {
  return imageBlob(await invoke<ArrayBuffer>('read_tool_image_preview', { path }));
}

export async function readTranscriptImagePreview(href: string, remote: boolean): Promise<Blob> {
  return imageBlob(await invoke<ArrayBuffer>('read_transcript_image_preview', { href, remote }));
}

export function imageBlob(buffer: ArrayBuffer): Blob {
  const bytes = new Uint8Array(buffer);
  const type = mimeTypes[bytes[0]];
  if (!type || bytes.byteLength < 2) throw new Error('Image unavailable');
  return new Blob([bytes.subarray(1)], { type });
}

/** Host-owned input: a structured local path or inline bytes, never a renderer-supplied URL. */
export type ToolImageSource = string | { base64: string; name: string };

function sameImage(a: ToolImageSource, b: ToolImageSource | undefined): boolean {
  return a === b || typeof a !== 'string' && !!b && typeof b !== 'string' && a.name === b.name && a.base64 === b.base64;
}

async function inlineToolImage(base64: string): Promise<Blob> {
  const limit = 32 * 1024 * 1024;
  if (base64.length > Math.ceil(limit / 3) * 4) throw new Error('Image unavailable');
  const prefix = atob(base64.slice(0, 16));
  const type = prefix.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : prefix.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : prefix.startsWith('GIF87a') || prefix.startsWith('GIF89a') ? 'image/gif'
    : prefix.startsWith('RIFF') && prefix.slice(8) === 'WEBP' ? 'image/webp' : undefined;
  if (!type) throw new Error('Image unavailable');
  const binary = atob(base64);
  if (binary.length > limit) throw new Error('Image unavailable');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** A shared mounted card component; harness adapters alone recognize native image results. */
export function toolImagePreview(context: CardPluginContext, load = readLocalImagePreview) {
  let current: { source: ToolImageSource; dispose(): void } | undefined;
  return {
    update(source: ToolImageSource | undefined): CardPresentation | undefined {
      if (current && !sameImage(current.source, source)) { current.dispose(); current = undefined; }
      if (!source) return;
      const title = typeof source === 'string' ? 'Image viewed' : 'Generate image';
      const name = typeof source === 'string' ? source.split(/[\\/]/).pop() || source : source.name;
      if (!current) {
        const read = typeof source === 'string' ? () => load(source) : () => inlineToolImage(source.base64);
        current = { source, dispose: mountThumbnail(context, title, name, read) };
      }
      return { title, preview: typeof source !== 'string' && name === 'Generated image' ? undefined : name, sections: [], rawOutputDisclosure: true };
    },
    dispose() { current?.dispose(); current = undefined; },
  };
}

function mountThumbnail(context: CardPluginContext, title: string, name: string, load: () => Promise<Blob>): () => void {
  const { document, summary } = context;
  const disclosure = summary.closest('summary') ?? summary;
  disclosure.classList.add('tool-image-summary');
  const label = `${title}: ${name}`;
  summary.setAttribute('aria-label', label);
  const preview = createImagePreview(document, name, load, (_node, change) => context.mutate(change),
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
  const { button: copy, status: copyStatus, feedback, reset } = createPreviewCopyControl(document, `Copy image: ${name}`);
  copy.hidden = true; copy.classList.add('image-thumbnail-copy');
  button.append(image); frame.append(button, copy, copyStatus); slot.append(status, frame);
  let loaded: FinishInterval | undefined;
  let url: string | undefined, dismiss: (() => void) | undefined, disposed = false, started = false;
  const releaseUrl = () => { if (url) { URL.revokeObjectURL(url); url = undefined; } };
  const fail = () => {
    loaded?.('image-load'); loaded = undefined;
    releaseUrl();
    if (disposed) return;
    // Pending inline slots have no footprint. A non-image needs no layout work.
    if (bounds.inline && button.hidden) { slot.hidden = true; return; }
    mutate(slot, () => {
      if (bounds.inline) slot.hidden = true;
      else { status.textContent = 'Image unavailable'; status.dataset.broken = ''; }
    });
  };
  const start = async () => {
    if (started || disposed) return;
    started = true;
    try {
      const read = documentProbe(document)?.start?.();
      let blob: Blob;
      try { blob = await load(); } finally { read?.('image-read'); }
      if (disposed) return;
      url = URL.createObjectURL(blob);
      loaded = documentProbe(document)?.start?.();
      image.src = url;
    } catch { if (!disposed) fail(); }
  };
  image.addEventListener('error', fail, { once: true });
  image.addEventListener('load', () => {
    loaded?.('image-load'); loaded = undefined;
    if (disposed || !url) return;
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) { fail(); return; }
    const scale = Math.min(1, bounds.width / naturalWidth, bounds.height / naturalHeight);
    measureWork(documentProbe(document), 'image-preview-layout', () => mutate(slot, () => {
      // Scale both axes together; CSS can shrink it further in narrow panes.
      button.style.width = `${naturalWidth * scale}px`;
      status.hidden = true; button.hidden = false; copy.hidden = false;
    }));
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
    void copyPreviewImage(image, copy, () => !disposed && !!url && !copy.hidden, feedback);
  });
  frame.addEventListener('pointerenter', reset);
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
  const titleBar = document.createElement('div'); titleBar.className = 'image-preview-title'; titleBar.textContent = name;
  const image = document.createElement('img'); image.alt = name; image.hidden = true; image.draggable = false;
  const status = document.createElement('span'); status.className = 'image-preview-load-status';
  status.setAttribute('role', 'status'); status.textContent = 'Loading preview…';
  const actions = document.createElement('form'); actions.method = 'dialog'; actions.className = 'modal-actions image-preview-actions';
  const { button: copy, status: copyStatus, feedback, reset } = createPreviewCopyControl(document, 'Copy image');
  copy.disabled = true;
  const close = document.createElement('button'); close.type = 'submit'; close.className = 'image-preview-icon';
  close.setAttribute('aria-label', 'Close image preview'); close.title = 'Close'; setCodeIcon(close, 'close');
  actions.append(copy, close); layout.append(titleBar, image, status, actions, copyStatus);
  dialog.append(layout); document.body.append(dialog);
  const disposeInteraction = installImageViewerInteraction(dialog, titleBar);
  let ownedUrl: string | undefined, removed = false;
  const remove = () => {
    if (removed) return;
    removed = true; disposeInteraction(); dialog.remove();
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
    void copyPreviewImage(image, copy, () => dialog.open && !removed, feedback);
  });
  dialog.addEventListener('pointerenter', reset);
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

function createPreviewCopyControl(document: Document, label: string) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'image-preview-icon';
  button.setAttribute('aria-label', label);
  const status = document.createElement('span'); status.className = 'image-preview-copy-status';
  status.setAttribute('role', 'status');
  const reset = () => {
    if (button.hasAttribute('aria-disabled')) return;
    status.textContent = ''; button.title = 'Copy image'; setCodeIcon(button, 'copy');
  };
  reset();
  return { button, status, reset, feedback(state: keyof typeof copyFeedback) {
    button.title = status.textContent = copyFeedback[state];
    setCodeIcon(button, state === 'pending' ? 'copy' : state === 'copied' ? 'check' : 'error');
  } };
}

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
