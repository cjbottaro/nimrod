import { measureWork } from './performance-diagnostics';
import { renderMermaidFences } from './mermaid-diagrams';
import { createImagePreview, createRemoteImagePreview, readTranscriptImagePreview } from './tool-image-preview';
import { imageLinkKind, isStandaloneImageLink } from './image-link';
import { audioLinkKind } from './audio-link';
import { createTranscriptAudio } from './transcript-audio';
import { codeBlockSource, createSafeMarkdownRenderer, isSafeLink } from "./pi/safe-markdown";
import { showCopyResult, setCodeIcon } from './pi/code-actions';
import { validImageContent } from './image-attachments';
import type { ConversationViewHost, RenderBlock as ContentBlock, RenderMessage as DisplayMessage } from './conversation-view-host';
import type { TranscriptScroll } from './pi/transcript-scroll';

export interface MediaSurface {
  messages: HTMLElement;
  transcriptScroll: TranscriptScroll;
  signal: AbortSignal;
  readonly active: boolean;
  readonly deletionLocked: boolean;
  reportRenderError(error: unknown): void;
}

export type MediaHost = Pick<ConversationViewHost, 'cardActions' | 'showLinkMenu' | 'performance' | 'projectDirectory' | 'reportNotice' | 'postMessage'>;

/** Media, rich text and code actions have the lifetime of the mounted Transcript.
 * A hidden session defers geometry changes until its own activation. */
export function createTranscriptMedia(host: MediaHost, view: MediaSurface) {
  const { messages, transcriptScroll, signal, reportRenderError } = view;
  const document = messages.ownerDocument;
  const window = document.defaultView!;
  const { Element, HTMLElement, navigator } = window;
  const markdown = createSafeMarkdownRenderer(window, host.performance);
  const pendingMediaLayout = new Map<HTMLElement, () => void>();
  type LinkControl = { node: HTMLElement; dispose(): void };
  const assistantPreviews = new WeakMap<HTMLElement, Map<string, LinkControl>>();
  const imagePreviewLinks = new WeakMap<Element, string>();
  let audioErrorSequence = 0;
  const audio = createTranscriptAudio(document, listenMediaControl, name => {
    host.reportNotice?.({ id: `audio:${++audioErrorSequence}`, operation: 'Play audio',
      message: `Could not play “${name}”. Check the original link or try opening it outside Nimrod.` });
  });
  const pendingCopies = new Map<string, { button: HTMLButtonElement; status: HTMLElement }>();
  let nextCopyRequest = 0;
  function post(type: string, extra: Record<string, unknown> = {}): void { host.postMessage({ type, ...extra }); }
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  function safeText(value: unknown): string { return typeof value === "string" ? value : ""; }

  function renderMarkdown(value: unknown, detectUnlabeledCode = false): HTMLElement {
    const root = element("div", "markdown");
    const html = markdown.render(safeText(value), { detectUnlabeledCode });
    measureWork(host.performance, 'markdown-insert', () => { root.innerHTML = html; });
    return root;
  }

  function renderAssistantMarkdown(value: unknown, previous?: HTMLElement): HTMLElement {
    const root = element('div', 'markdown');
    const html = markdown.render(safeText(value), { mermaidFences: true, markMediaLinks: true });
    measureWork(host.performance, 'markdown-insert', () => { root.innerHTML = html; });
    if (root.querySelector('[data-mermaid-fence]')) renderMermaidFences(root, previous, mutateMediaLayout, ownsBlock, host.performance);
    const retained = previous && assistantPreviews.get(previous);
    const previews = new Map<string, LinkControl>();
    const occurrences = new Map<string, number>();
    const links = root.querySelectorAll<HTMLAnchorElement>('a[data-markdown-media-link][href]');
    const embeddedTargets = new Set<string>();
    for (const link of links) {
      if (link.dataset.markdownMediaLink === 'embed') embeddedTargets.add(link.getAttribute('href')!);
    }
    for (const link of links) {
      const href = link.getAttribute('href')!;
      const audioKind = audioLinkKind(href);
      // A separately linked original stays clickable instead of repeating its embed.
      const kind = link.dataset.markdownMediaLink === 'embed' || !embeddedTargets.has(href)
        ? imageLinkKind(href) : undefined;
      if (!kind && !audioKind) continue;
      const count = (occurrences.get(href) ?? 0) + 1;
      occurrences.set(href, count);
      const label = link.textContent?.trim();
      const standalone = kind === 'local' && isStandaloneImageLink(link);
      let insertionPoint: Element = link;
      function attach(key: string, control: LinkControl): void {
        retained?.delete(key);
        previews.set(key, control);
        const focused = document.activeElement;
        insertionPoint.after(control.node);
        insertionPoint = control.node;
        if (focused instanceof HTMLElement && control.node.contains(focused)) queueMicrotask(() => {
          if (view.active && focused.isConnected && document.activeElement === document.body)
            focused.focus({ preventScroll: true });
        });
      }
      if (kind) {
        const key = JSON.stringify([href, count, 'image', standalone]);
        const load = () => readTranscriptImagePreview(href, kind === 'remote');
        const name = label || 'linked image';
        const preview = retained?.get(key) ?? (kind === 'remote'
          ? createRemoteImagePreview(document, name, load, listenMediaControl)
          : createImagePreview(document, name, load, mutateMediaLayout, listenMediaControl,
            standalone ? { width: 560, height: 360, inline: true } : { width: 128, height: 80, inline: true }));
        if (kind === 'local') imagePreviewLinks.set(preview.node, href);
        if (standalone) {
          preview.node.classList.add('image-link-standalone');
          const item = link.closest('li');
          const list = item?.parentElement;
          if (list?.tagName === 'UL' && list.parentElement === root && list.childElementCount === 1)
            list.classList.add('image-link-only-list');
        }
        attach(key, preview);
      }
      if (audioKind) {
        const key = JSON.stringify([href, count, 'audio']);
        attach(key, retained?.get(key) ?? audio.create(href, audioKind === 'remote', label || 'linked audio'));
      }
    }
    if (previous) disposeAssistantPreviews(previous);
    if (previews.size) assistantPreviews.set(root, previews);
    return root;
  }

  function listenMediaControl(button: HTMLButtonElement, click: (event: Event) => void): () => void {
    const handler = (event: Event) => { if (view.active && !document.querySelector('dialog[open]')) click(event); };
    button.addEventListener('click', handler);
    return () => button.removeEventListener('click', handler);
  }

  // A parked transcript still owns async completions; replaced rows do not.
  function ownsBlock(block: HTMLElement): boolean {
    return !signal.aborted && messages.contains(block);
  }

  function mutateMediaLayout(block: HTMLElement, change: () => void): void {
    if (!ownsBlock(block)) return;
    if (!view.active) { pendingMediaLayout.set(block, change); return; }
    measureWork(host.performance, 'media-layout', () => {
      const follow = transcriptScroll.capture();
      change();
      transcriptScroll.request(follow); transcriptScroll.resize();
    }, true);
  }

  function disposeAssistantPreviews(block: HTMLElement): void {
    const previews = assistantPreviews.get(block);
    if (!previews) return;
    assistantPreviews.delete(block);
    for (const preview of previews.values()) {
      pendingMediaLayout.delete(preview.node);
      preview.dispose();
    }
  }

  function cardDomHost(): import('./pi/dom-card-renderer').CardDomHost {
    return {
      projectDirectory: host.projectDirectory,
      markdown: renderMarkdown,
      code: (source, language) => { const node = element('div', 'markdown'); node.innerHTML = markdown.renderCode(source, language); return node; },
      copy: host.cardActions?.copy,
      openLink: host.cardActions ? async href => { if (!isSafeLink(href)) throw new Error('Unsupported card link'); await host.cardActions!.openLink(href); } : undefined,
      popOutCode: host.cardActions?.popOutCode,
      beforeChange: () => transcriptScroll.request(transcriptScroll.capture()),
      afterChange: () => transcriptScroll.resize(),
      canInteract: () => view.active && !document.querySelector('dialog[open]'),
      report: reportRenderError,
    };
  }

  function renderImage(block: ContentBlock, previous?: HTMLElement): HTMLElement {
    if (validImageContent(block) && previous?.querySelector('img')?.getAttribute('src') === `data:${block.mimeType};base64,${block.data}`) return previous;
    const container = element('div', 'transcript-image');
    if (!validImageContent(block)) { container.textContent = '[Unsupported or invalid image]'; return container; }
    const loaded = host.performance?.start?.();
    const image = element('img'); image.alt = 'Attached image'; image.src = `data:${block.mimeType};base64,${block.data}`;
    image.addEventListener('load', () => {
      loaded?.('image-load', undefined, view.active);
      if (!signal.aborted) transcriptScroll.resize();
    }, { once: true });
    image.addEventListener('error', () => {
      loaded?.('image-load', undefined, view.active);
      if (signal.aborted) return;
      container.textContent = '[Image could not be decoded]'; transcriptScroll.resize();
    }, { once: true });
    container.append(image); return container;
  }

  const responseActions = new WeakMap<HTMLElement, HTMLButtonElement>();
  const responseSources = new WeakMap<HTMLButtonElement, DisplayMessage['content']>();
  function renderResponseAction(node: HTMLElement, message: DisplayMessage): void {
    if (message.role !== 'assistant') return;
    const source = message.content;
    const hasText = Array.isArray(source)
      ? source.some(block => block.type === 'text' && !!safeText(block.text).trim())
      : !!safeText(source).trim();
    let button = responseActions.get(node);
    if (!hasText) {
      if (button) { button.remove(); responseActions.delete(node); node.classList.remove('has-response-popout'); }
      return;
    }
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'response-popout code-action';
      button.title = 'Pop out response';
      button.setAttribute('aria-label', button.title);
      setCodeIcon(button, 'popout');
      node.prepend(button);
      node.classList.add('has-response-popout');
      responseActions.set(node, button);
    }
    responseSources.set(button, source);
  }

  async function copyCode(button: HTMLButtonElement): Promise<void> {
    const block = button.closest(".code-block");
    const source = block ? codeBlockSource(block) : undefined;
    const status = button.parentElement?.querySelector<HTMLElement>(".code-copy-status");
    if (source === undefined || !status) return;

    button.disabled = true;
    status.textContent = "Copying…";
    try {
      if (host.cardActions) await host.cardActions.copy(source);
      else {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
        await navigator.clipboard.writeText(source);
      }
      setCopyStatus(button, status, true);
    } catch (error) {
      if (host.cardActions) { setCopyStatus(button, status, false, String(error)); return; }
      const id = `copy-${++nextCopyRequest}`;
      pendingCopies.set(id, { button, status });
      post("copyCode", { id, text: source });
    }
  }

  function setCopyStatus(button: HTMLButtonElement, status: HTMLElement, success: boolean, detail?: string): void {
    if (!success && host.reportNotice) {
      button.disabled = false; status.textContent = ''; setCodeIcon(button, 'copy');
      host.reportNotice({ id: `clipboard:${++nextCopyRequest}`, operation: 'Copy code', message: detail || 'Could not copy code to the clipboard.' });
    } else showCopyResult(button, status, success);
  }

  function receiveCopyResult(id: string | undefined, success: boolean): void {
    if (!id) return;
    const pending = pendingCopies.get(id);
    if (!pending) return;
    pendingCopies.delete(id);
    setCopyStatus(pending.button, pending.status, success);
  }

  function showLinkMenu(event: MouseEvent | KeyboardEvent): void {
    if (!host.showLinkMenu || !view.active || view.deletionLocked || ('repeat' in event && event.repeat)) return;
    const target = event.target instanceof Element ? event.target : null;
    const link = target?.closest('a[href], .image-link-preview');
    const href = link && (imagePreviewLinks.get(link) ?? link.getAttribute('href'));
    if (!link || !href || !isSafeLink(href)) return;
    event.preventDefault();
    event.stopPropagation();
    const position = 'clientX' in event && (event.clientX || event.clientY)
      ? { x: event.clientX, y: event.clientY }
      : { x: link.getBoundingClientRect().left, y: link.getBoundingClientRect().bottom };
    host.showLinkMenu(href, { x: position.x * window.devicePixelRatio, y: position.y * window.devicePixelRatio });
  }

  messages.addEventListener('contextmenu', showLinkMenu, { signal });
  messages.addEventListener('keydown', event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) showLinkMenu(event);
  }, { signal });

  messages.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const copy = target?.closest<HTMLButtonElement>("button.code-copy");
    if (copy) {
      void copyCode(copy);
      return;
    }
    const response = target?.closest<HTMLButtonElement>('button.response-popout');
    if (response) {
      if (!view.active || view.deletionLocked) return;
      const source = responseSources.get(response);
      const text = Array.isArray(source)
        ? source.flatMap(block => block.type === 'text' && safeText(block.text).trim() ? [safeText(block.text)] : []).join('\n\n')
        : safeText(source);
      if (text) post('popOutResponse', { text });
      return;
    }
    const popout = target?.closest<HTMLButtonElement>('button.code-popout');
    if (popout) {
      const block = popout.closest('.code-block');
      const source = block ? codeBlockSource(block) : undefined;
      if (block && source !== undefined) {
        const language = block.querySelector('pre > code')?.className.match(/(?:^|\s)language-([^\s]+)/)?.[1]
          || block.querySelector('.code-language')?.textContent?.replace(/ \(detected\)$/, '') || '';
        post('popOutCode', { text: source, language });
      }
      return;
    }
    const link = target?.closest("a");
    if (!link) return;
    event.preventDefault();
    // Native host handles validated links; never navigate the application webview.
    event.stopPropagation();
    const href = link.getAttribute("href");
    if (href) {
      if (host.cardActions) { if (isSafeLink(href)) void host.cardActions.openLink(href).catch(reportRenderError); }
      else post('openLink', { href });
    }
  }, { signal: signal });

  return {
    renderMarkdown, renderAssistantMarkdown, disposeAssistantPreviews, renderImage, renderResponseAction,
    cardDomHost, receiveCopyResult,
    suspend() { audio.stop(); },
    resume() {
      for (const [block, change] of pendingMediaLayout) if (block.isConnected) measureWork(host.performance, 'media-layout', change, true);
      pendingMediaLayout.clear();
    },
    clear() { audio.stop(); pendingMediaLayout.clear(); pendingCopies.clear(); },
  };
}
