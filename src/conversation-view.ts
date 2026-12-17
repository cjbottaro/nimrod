import { showModalOverlay, closeModalOverlay } from "./modal-motion";
import { navigateDialogActions } from "./dialog-actions";
import { ConfigurationTranscript } from './configuration-transcript';
import { batch, createMemo, createRenderEffect, createRoot, createSignal, mapArray, on, onCleanup, untrack } from 'solid-js';
import { bindConversationStatus } from './conversation-status';
import { installSlashCompletion } from "./pi/slash-completion";
import { commandSuggestions, findCommand, parseCommand, type SkillPreviewOutcome } from './session-commands';

import { reconcileContentBlock } from "./pi/content-dom";
import { renderMermaidFences } from './mermaid-diagrams';
import { createImagePreview, createRemoteImagePreview, readTranscriptImagePreview } from './tool-image-preview';
import { imageLinkKind, isStandaloneImageLink } from './image-link';
import { clearDraft, ComposerState, recoverClearedQueue, restoreRecoveredQueueItem, SubmissionMode, updateDraft } from "./pi/composer-state";
import { renderPrimaryAction, resizeComposer } from "./pi/composer-dom";
import { installComposerHints, newlineHint } from "./composer-hints";
import { codeBlockSource, createSafeMarkdownRenderer, isSafeLink } from "./pi/safe-markdown";
import { showCopyResult, setCodeIcon } from './pi/code-actions';
import { persistWebviewState, restoreComposerState } from "./pi/webview-state";
import { captureStreamingOutput, createToolDetails, renderToolCard as renderToolCardDom, restoreStreamingOutput, updateToolCard, toolCardIsBusy, disposeToolCard } from "./pi/tool-card";
import { createCardSummary } from './pi/card-shell';
import { ToolDisclosureController } from "./pi/tool-disclosure";
import { toolMessageBlock } from "./pi/tool-call";
import { CodemodeGroups } from "./pi/codemode-groups";
import { TranscriptActivity, transcriptActivityRowKind, type TranscriptActivityGroup } from './transcript-activity';
import { DEFAULT_SEND_AUTO_FOLLOW, TranscriptScroll } from "./pi/transcript-scroll";
import { disposeParallelCard } from './pi/parallel-card';
import { createCustomMessageCard } from './custom-message-card';
import { renderReasoningCard, updateReasoningCard, disposeReasoningCard } from "./pi/reasoning-card";
import { isEmptyAssistantMessage, transcriptRolePresentation } from "./pi/transcript-presentation";
import { SteeringTranscript } from "./pi/steering-transcript";
import { renderOperationCard } from './operation-card';
import { clipboardImages, fitPastedImage, imageContent, validImageContent, validateAttachments } from './image-attachments';
import { pastedImageBudget, validateImageSelection, validateMessageImages } from './session-message-input';
import { renderParallelToolCard } from "./pi/tool-progress";
import { customizationUserText } from './customization-message';

import type { PreparedSubmission, ConversationViewHost, ConversationView, ConversationViewState as State, RenderMessage as DisplayMessage, RenderBlock as ContentBlock, ConversationViewMessage } from './conversation-view-host';
export type { ConversationView, ConversationViewHost, ConversationViewMessage } from './conversation-view-host';

export function mountConversationView(host: ConversationViewHost, root: HTMLElement | Document = document): ConversationView {
  return createRoot(dispose => {
    try { return createConversationView(host, root, dispose); }
    catch (error) { dispose(); throw error; }
  }, null);
}

function createConversationView(host: ConversationViewHost, root: HTMLElement | Document, disposeRoot: () => void): ConversationView {
  const document = root.ownerDocument ?? (root as Document);
  const window = document.defaultView!;
  const { AbortController, Element, HTMLElement, HTMLDetailsElement, navigator } = window;
  let active = true;
  let disposed = false;
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    disposeRoot();
  }
  let userTextLifetime: object = {};
  const listeners = new AbortController();
  onCleanup(() => listeners.abort());
  const markdown = createSafeMarkdownRenderer(window);
  const messages = required("messages");
  const transcriptViewport = required("transcript-viewport");
  // One sticky stack keeps multiple queued turns from covering one another.
  const queuedTurns = document.createElement('div');
  queuedTurns.className = 'queued-turns';
  queuedTurns.hidden = true;
  messages.append(queuedTurns);
  const prompt = required<HTMLTextAreaElement>("prompt");
  const send = required<HTMLButtonElement>("send");
  const attachmentTray = document.createElement('div'); attachmentTray.className = 'composer-attachments'; attachmentTray.setAttribute('aria-label', 'Image attachments');
  required('composer').prepend(attachmentTray);
  let composerGeneration = 0;
  let recoveryNoticeText: string | undefined;
  let errorNoticeSequence = 0;
  const keyboardHints = installComposerHints(prompt, required("keyboard-hint"), {
    enabled: () => active && !disposed && !prompt.readOnly,
    signal: listeners.signal,
  });
  const submissionNotice = required("submission-notice");
  const dialog = required("dialog");
  const dialogTitle = required("dialog-title");
  const dialogText = required<HTMLTextAreaElement>("dialog-text");
  let editorRequest: string | undefined;
  let deletionLocked = false;
  let pendingState: State | undefined;
  let displayedState: State = {};
  let receivedRevision: number | undefined;
  let pendingFull = true;
  const pendingRows = new Map<string, DisplayMessage>();
  const pendingMediaLayout = new Map<HTMLElement, () => void>();
  const assistantPreviews = new WeakMap<HTMLElement, Map<string, ReturnType<typeof createImagePreview> | ReturnType<typeof createRemoteImagePreview>>>();
  let lastCommands: unknown;
  let presentationEpoch = 0;
  const [paintRequested, requestPaint] = createSignal(false);
  const outputFrames = new Set<number>();
  const pendingOutputPositions = new Map<string, ReturnType<typeof captureStreamingOutput>>();
  let suspendedOutputPositions: Map<string, ReturnType<typeof captureStreamingOutput>> | undefined;
  let composerResizeFrame: number | undefined;
  const rendered = new Map<string, { node: HTMLElement; signature?: string; message?: DisplayMessage }>();
  let steeringTranscript = new SteeringTranscript();
  let configurationTranscript = new ConfigurationTranscript();
  const expanded = new Map<string, boolean>();
  const toolCards = new Map<string, HTMLDetailsElement>();
  const codemodeGroups = new CodemodeGroups(block => renderToolCard(block, `tool:${safeText(block.id)}`, true));
  const transcriptScroll = new TranscriptScroll(window, transcriptViewport);
  const transcriptActivity = new TranscriptActivity(transcriptViewport, expanded, () => {
    transcriptScroll.cancel();
    transcriptScroll.resize();
  });
  const updateMotion = () => messages.classList.toggle('transcript-motion-paused', !active || document.hidden);
  document.addEventListener('visibilitychange', updateMotion, { signal: listeners.signal });
  updateMotion();
  const toolDisclosure = new ToolDisclosureController(expanded, undefined, () => {
    transcriptScroll.request(transcriptScroll.capture());
  });
  const resizeTranscript = () => transcriptScroll.resize();
  const transcriptResizeObserver = "ResizeObserver" in window ? new window.ResizeObserver(entries => {
    const height = entries[0]?.contentRect.height;
    // Bound to the actual pane, not the window (composer growth and zoom matter).
    if (height && height > 0) {
      const maxHeight = `${height * 0.4}px`;
      if (queuedTurns.style.maxHeight !== maxHeight) queuedTurns.style.maxHeight = maxHeight;
    }
    resizeTranscript();
  }) : undefined;
  transcriptResizeObserver?.observe(transcriptViewport);
  window.addEventListener("resize", resizeTranscript, { passive: true, signal: listeners.signal });
  let typographyFollow = false;
  const typographyOutputs = new Map<HTMLElement, { top: number; left: number; follow: boolean }>();
  document.addEventListener('nimrod-typography-will-change', () => {
    if (!active || disposed) return;
    typographyFollow = transcriptScroll.capture();
    typographyOutputs.clear();
    for (const output of messages.querySelectorAll<HTMLElement>('.tool-output')) {
      typographyOutputs.set(output, {
        top: output.scrollTop, left: output.scrollLeft,
        follow: output.clientHeight > 0 && output.classList.contains('tool-output-streaming') && output.scrollTop + output.clientHeight >= output.scrollHeight - 2,
      });
    }
  }, { signal: listeners.signal });
  document.addEventListener('nimrod-typography-changed', () => {
    if (!active || disposed) return;
    resizePrompt();
    for (const [output, position] of typographyOutputs) if (output.isConnected) {
      output.scrollTop = position.follow ? output.scrollHeight : position.top;
      output.scrollLeft = position.left;
    }
    typographyOutputs.clear();
    transcriptScroll.request(typographyFollow);
    transcriptScroll.resize();
  }, { signal: listeners.signal });
  document.fonts?.addEventListener('loadingdone', () => {
    if (!active || disposed) return;
    resizePrompt(); transcriptScroll.resize();
  }, { signal: listeners.signal });
  function cancelPresentationFrames(): void {
    presentationEpoch++;
    requestPaint(false);
    for (const frame of outputFrames) window.cancelAnimationFrame(frame);
    outputFrames.clear();
    pendingOutputPositions.clear();
  }
  function releaseResources(): void {
    cancelPresentationFrames();
    pendingState = undefined; pendingRows.clear(); pendingMediaLayout.clear(); pendingCopies.clear();
    suspendedOutputPositions = undefined;
    typographyOutputs.clear();
    if (composerResizeFrame !== undefined) window.cancelAnimationFrame(composerResizeFrame);
    composerGeneration++;
    slashCompletion.dispose();
    toolDisclosure.dispose();
    for (const entry of rendered.values()) disposeMessageCards(entry.node);
    rendered.clear();
    for (const card of toolCards.values()) disposeToolCard(card);
    toolCards.clear(); codemodeGroups.clear(); transcriptActivity.clear();
    transcriptScroll.dispose();
    transcriptResizeObserver?.disconnect();
  }
  window.addEventListener("unload", dispose, { once: true, signal: listeners.signal });
  const pendingCopies = new Map<string, { button: HTMLButtonElement; status: HTMLElement }>();
  let nextCopyRequest = 0;
  let nextSubmissionId = 0;
  const savedState = host.getState();
  const bootstrapRestore = (window as Window & { __PI_GUI_RESTORE__?: unknown }).__PI_GUI_RESTORE__;
  let persistedState: unknown = savedState && typeof savedState === "object" && !Array.isArray(savedState)
    ? { ...(savedState as Record<string, unknown>), ...(bootstrapRestore ? { restore: bootstrapRestore } : {}) }
    : (bootstrapRestore ? { restore: bootstrapRestore } : {});
  let composer = restoreComposerState(persistedState);
  // A temporary process is deliberately not restarted, so queue/history recovery
  // would describe a conversation that no longer exists. The draft remains intact.
  if (isTemporaryRestore(bootstrapRestore)) composer = { ...composer, recovered: [], queue: { steering: [], followUp: [], authoritative: false } };
  prompt.value = composer.draft;
  sizeComposer();
  const slashCompletion = installSlashCompletion(prompt, required("slash-suggestions"), text => updateComposer(updateDraft(composer, text)), host.commands ? () => commandSuggestions(host.commands!.catalog().commands) : host.interaction.commands, host.autocompleteAccept);
  slashCompletion.setActive(active);
  onCleanup(releaseResources);

  // The native textarea remains the IME/selection owner. Draft keystrokes do
  // not publish a snapshot or invalidate any of the presentation bindings.
  const [snapshot, setSnapshot] = createSignal<State | undefined>(undefined, { equals: false });
  const [recovered, setRecovered] = createSignal(composer.recovered);
  const [attachments, setAttachments] = createSignal(composer.attachments);
  const [lastError, setLastError] = createSignal(composer.lastError);
  const [preparing, setPreparing] = createSignal(0);
  const preparingImages = createMemo(() => preparing() > 0);
  const [deletionLock, setDeletionLock] = createSignal(false);
  const { busy, unavailable, controlsNode, queueActivity, sessionMetrics } =
    bindConversationStatus(required, snapshot, recovered, host.interaction.label, listeners.signal);
  const inputLocked = createMemo(() => snapshot()?.inputLocked === true);
  const readOnly = createMemo(() => inputLocked() || deletionLock());
  const recoveryNotice = createMemo(() => snapshot()?.recoveryNotice);
  // A full publication can change harness-local policy (e.g. Claude's active
  // skill). Continuous content updates do not consult that policy.
  const [policyRevision, refreshPolicy] = createSignal(undefined, { equals: false });
  const controls = createMemo(() => snapshot()?.statusArea?.controls);
  const controlsLabel = createMemo(() => snapshot()?.statusArea?.controlsLabel);
  const policy = createMemo(on(
    [policyRevision, busy, inputLocked, unavailable, recoveryNotice, controls, controlsLabel],
    () => host.interaction.composer(displayedState),
  ));
  const stopLabel = createMemo(() => policy().stopLabel);

  createRenderEffect(() => {
    const locked = readOnly();
    if (prompt.readOnly === locked) return;
    prompt.readOnly = locked;
    keyboardHints.reset();
    untrack(() => slashCompletion.refresh());
  });
  createRenderEffect(() => { prompt.setAttribute('aria-busy', String(inputLocked())); });
  createRenderEffect(() => {
    renderPrimaryAction(send, {
      mainBusy: busy(), stopLabel: stopLabel(), preparing: preparingImages(), sessionUnavailable: unavailable(),
    });
    if (busy() || inputLocked()) { send.title = stopLabel(); send.setAttribute('aria-label', send.title); }
  });
  createRenderEffect(() => {
    const presentation = policy();
    const waitingWithImages = busy() && !readOnly() && !unavailable()
      && attachments()?.length && untrack(() => host.messageInput.capabilities().imageSteering === false);
    keyboardHints.render(waitingWithImages
      ? [{ text: 'Send images when idle' }, { text: 'Stop to cancel' }, newlineHint]
      : presentation.hint);
  });
  if (host.reportNotice) {
    submissionNotice.hidden = true;
    submissionNotice.replaceChildren();
    createRenderEffect(() => {
      const message = lastError();
      if (message) untrack(() => host.reportNotice!({ id: `composer:${++errorNoticeSequence}`, operation: 'Send message', message }));
    });
  } else {
    createRenderEffect(() => {
      const message = recoveryNotice() || lastError() || '';
      submissionNotice.hidden = !message;
      submissionNotice.textContent = message;
    });
  }

  // mapArray owns one lifetime per retained attachment. Preparing/locking the
  // composer must not restart blob reads, replace buttons or drop focus.
  const preparingLabel = element('span');
  preparingLabel.textContent = 'Preparing images…';
  const previews = mapArray(attachments, image => {
    const card = element('div', 'composer-attachment'); card.dataset.imageId = image.id;
    const preview = element('img'); preview.alt = image.name; preview.width = 72; preview.height = 72;
    const remove = element('button'); remove.type = 'button'; remove.textContent = '×';
    remove.title = `Remove ${image.name}`; remove.setAttribute('aria-label', remove.title);
    createRenderEffect(() => { remove.disabled = readOnly(); });
    const removeImage = () => {
      updateComposer({ ...composer, attachments: composer.attachments?.filter(item => item.id !== image.id) });
      if (active && !document.querySelector('dialog[open]')) prompt.focus({ preventScroll: true });
    };
    remove.addEventListener('click', removeImage);
    card.append(preview, remove);
    let retired = false;
    let url: string | undefined;
    onCleanup(() => {
      retired = true;
      remove.removeEventListener('click', removeImage);
      if (url) window.URL.revokeObjectURL(url);
      if (!disposed) host.resolveNotice?.(`image-preview:${image.id}`);
      card.remove();
    });
    if (host.attachments) void host.attachments.get(image).then(blob => {
      if (retired || disposed) return;
      preview.src = url = window.URL.createObjectURL(blob);
    }).catch(error => {
      if (retired || disposed) return;
      card.classList.add('error'); preview.alt = 'Image unavailable';
      host.reportNotice?.({ id: `image-preview:${image.id}`, cause: `image:${image.id}`, operation: `Read image: ${image.name}`, message: String(error) });
    });
    return card;
  });
  createRenderEffect(() => {
    const cards = previews();
    for (const [index, card] of cards.entries()) {
      const current = attachmentTray.children.item(index);
      if (current !== card) attachmentTray.insertBefore(card, current);
    }
  });
  createRenderEffect(() => {
    if (preparingImages()) attachmentTray.append(preparingLabel);
    else preparingLabel.remove();
  });
  createRenderEffect(() => { attachmentTray.hidden = !attachments()?.length && !preparingImages(); });

  function post(type: string, extra: Record<string, unknown> = {}): void { host.postMessage({ type, ...extra }); }
  function required<T extends HTMLElement = HTMLElement>(id: string): T {
    const node = root.querySelector(`[data-pi-id="${id}"], #${id}`);
    if (!node) throw new Error(`Missing #${id}`);
    return node as T;
  }
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  function safeText(value: unknown): string { return typeof value === "string" ? value : ""; }
  function isTemporaryRestore(value: unknown): boolean {
    return !!value && typeof value === "object" && !Array.isArray(value) && (value as { temporary?: unknown }).temporary === true;
  }

  function persistComposer(): void {
    persistedState = persistWebviewState(persistedState, composer);
    host.setState(persistedState);
  }

  function sizeComposer(): void {
    if (host.performance) host.performance.measure('composer-layout', () => resizeComposer(prompt), active);
    else resizeComposer(prompt);
  }

  function resizePrompt(): void {
    if (composerResizeFrame !== undefined) window.cancelAnimationFrame(composerResizeFrame);
    composerResizeFrame = undefined;
    if (active && !disposed) sizeComposer();
  }

  function schedulePromptResize(): void {
    if (!active || composerResizeFrame !== undefined || window.CSS?.supports('field-sizing', 'content')) return;
    // Keep forced geometry measurement out of the native input handler and
    // coalesce rapid edits. TranscriptScroll still owns follow/reading intent.
    composerResizeFrame = window.requestAnimationFrame(() => {
      composerResizeFrame = undefined;
      if (active && !disposed) sizeComposer();
    });
  }

  function updateComposer(next: ComposerState): void {
    const draftOnly = next.attachments === composer.attachments
      && next.lastError === composer.lastError
      && next.recovered === composer.recovered && next.queue === composer.queue;
    composer = next;
    if (prompt.value !== composer.draft) prompt.value = composer.draft;
    if (draftOnly) schedulePromptResize();
    else resizePrompt();
    // Only editable drafts and authoritative queue recovery are persisted.
    persistComposer();
    if (!draftOnly) batch(() => {
      setRecovered(composer.recovered);
      setAttachments(composer.attachments);
      setLastError(composer.lastError);
    });
    slashCompletion.refresh();
  }

  function renderMarkdown(value: unknown, detectUnlabeledCode = false): HTMLElement {
    const root = element("div", "markdown");
    root.innerHTML = markdown.render(safeText(value), { detectUnlabeledCode });
    return root;
  }

  function renderAssistantMarkdown(value: unknown, previous?: HTMLElement): HTMLElement {
    const root = element('div', 'markdown');
    root.innerHTML = markdown.render(safeText(value), { mermaidFences: true, markImageLinks: true });
    if (root.querySelector('[data-mermaid-fence]')) renderMermaidFences(root, previous, mutateMediaLayout);
    const retained = previous && assistantPreviews.get(previous);
    const previews = new Map<string, ReturnType<typeof createImagePreview> | ReturnType<typeof createRemoteImagePreview>>();
    const occurrences = new Map<string, number>();
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[data-markdown-image-link][href]')) {
      const href = link.getAttribute('href')!;
      const kind = imageLinkKind(href);
      if (!kind) continue;
      const standalone = kind === 'local' && isStandaloneImageLink(link);
      const artifact = kind === 'local' ? host.interaction.assistantImage?.(href) : undefined;
      const name = artifact?.name || link.textContent?.trim() || 'linked image';
      const count = (occurrences.get(href) ?? 0) + 1;
      occurrences.set(href, count);
      const key = JSON.stringify([href, count, artifact?.key, standalone]);
      const load = artifact?.load ?? (() => readTranscriptImagePreview(href, kind === 'remote'));
      const preview = retained?.get(key) ?? (kind === 'remote'
        ? createRemoteImagePreview(document, name, load, listenImagePreview)
        : createImagePreview(document, name, load, mutateMediaLayout, listenImagePreview,
          standalone ? { width: 560, height: 360, inline: true } : { width: 128, height: 80, inline: true }));
      if (standalone) {
        preview.node.classList.add('image-link-standalone');
        const item = link.closest('li');
        const list = item?.parentElement;
        if (list?.tagName === 'UL' && list.parentElement === root && list.childElementCount === 1)
          list.classList.add('image-link-only-list');
      }
      retained?.delete(key);
      previews.set(key, preview);
      const focused = document.activeElement;
      link.after(preview.node);
      if (focused instanceof HTMLElement && preview.node.contains(focused)) queueMicrotask(() => {
        if (active && !disposed && focused.isConnected && document.activeElement === document.body)
          focused.focus({ preventScroll: true });
      });
    }
    if (previous) disposeAssistantPreviews(previous);
    if (previews.size) assistantPreviews.set(root, previews);
    return root;
  }

  function listenImagePreview(button: HTMLButtonElement, click: (event: Event) => void): () => void {
    const handler = (event: Event) => { if (active && !disposed && !document.querySelector('dialog[open]')) click(event); };
    button.addEventListener('click', handler);
    return () => button.removeEventListener('click', handler);
  }

  function mutateMediaLayout(block: HTMLElement, change: () => void): void {
    if (disposed || !block.isConnected) return;
    if (!active) { pendingMediaLayout.set(block, change); return; }
    const follow = transcriptScroll.capture();
    change();
    transcriptScroll.request(follow); transcriptScroll.resize();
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
      canInteract: () => active && !disposed && !document.querySelector('dialog[open]'),
      report: reportRenderError,
    };
  }

  function owningToolSource(block: ContentBlock): ContentBlock {
    return !block.source && host.cardSource ? { ...block, source: host.cardSource } : block;
  }
  function renderToolCard(block: ContentBlock, detailKey: string, recorded = false): HTMLDetailsElement {
    block = owningToolSource(block);
    // Identity belongs to the invocation, not its current message/placement.
    const key = safeText(block.id) ? `tool:${safeText(block.id)}` : detailKey;
    let details = toolCards.get(key);
    if (details) updateToolCard(document, details, block);
    else {
      details = renderToolCardDom(document, block, toolDetail(key), host.cardRenderer?.(block), reportRenderError, cardDomHost());
      toolCards.set(key, details);
    }
    details.classList.toggle('codemode-recorded-call', recorded);
    applyToolDetailsLifecycle(details, block);
    if (!recorded) codemodeGroups.update(block, details);
    return details;
  }

  const toolGroups = new WeakMap<HTMLDetailsElement, {
    reports: HTMLElement; activity: HTMLElement; status: HTMLElement; summary: HTMLElement; source?: string;
  }>();
  function updateToolGroup(card: HTMLDetailsElement, message: DisplayMessage): void {
    const model = message.toolGroup;
    if (!model) return;
    let group = toolGroups.get(card);
    const header = card.querySelector<HTMLElement>(':scope > summary')!;
    if (!group) {
      const reports = element('div', 'tool-group-rows');
      const activity = element('div', 'tool-group-rows');
      const status = element('span', 'tool-group-status');
      const summary = element('div', 'tool-group-summary');
      header.querySelector('.tool-card-summary')!.append(status);
      header.after(reports, summary, activity);
      if (message.toolCallId) {
        const raw = element('details', 'tool-raw-inputs');
        const id = element('pre');
        id.textContent = message.toolCallId;
        raw.append(createCardSummary(document, 'Tool call ID'), id);
        const metadata = element('div', 'tool-group-metadata');
        metadata.append(raw);
        card.append(metadata);
      }
      card.classList.add('tool-group');
      group = { reports, activity, status, summary };
      toolGroups.set(card, group);
    }
    const status = model.status ?? (message.isError ? 'Failed' : message.uiPhase === 'stopped' ? 'Stopped'
      : message.toolStatus === 'running' ? 'Running' : 'Completed');
    const text = model.failure ? `${status} · ${model.failure}` : status;
    const visibleText = status === 'Completed' || status === 'Failed' || status === 'Stopped'
      ? model.failure ?? '' : text;
    if (group.status.textContent !== visibleText) group.status.textContent = visibleText;
    group.status.hidden = !visibleText;
    header.setAttribute('aria-label', `${message.toolTitle ?? message.toolName ?? 'Tool'} · ${text}`);
    if (group.source !== model.summary) {
      group.source = model.summary;
      group.summary.replaceChildren(...(model.summary ? [renderMarkdown(model.summary)] : []));
    }
    group.summary.hidden = !model.summary;
  }

  function contentBlockKey(block: ContentBlock, index: number): string {
    const type = safeText(block.type);
    return type === "toolCall" ? `tool:${safeText(block.id) || index}` : `${type}:${index}`;
  }

  function renderUserText(text: unknown, key: string, previous?: HTMLElement, skillCommand?: string, skillBodyPending?: boolean): HTMLElement {
    const renderUserMarkdown = (value: string) => renderMarkdown(value, true);
    return customizationUserText(document, safeText(text), key, expanded, renderUserMarkdown, previous)
      ?? host.interaction.userText?.(document, safeText(text), key, expanded, renderUserMarkdown, previous, skillCommand, skillBodyPending) ?? renderMarkdown(text, true);
  }

  function renderBlock(block: ContentBlock, messageKey: string, index: number, role?: string, previous?: HTMLElement, skillCommand?: string, skillBodyPending?: boolean): HTMLElement | undefined {
    const type = safeText(block.type);
    const node = type === 'raw' ? renderRaw(block.text, previous) : type === 'image' ? renderImage(block, previous) : type === "text" ? (role === 'user' ? renderUserText(block.text, `${messageKey}:skill:${index}`, previous, index === 0 ? skillCommand : undefined, skillBodyPending) : role === 'assistant' ? renderAssistantMarkdown(block.text, previous) : renderMarkdown(block.text))
      : type === "thinking" ? renderReasoningCard(document, expanded, `${messageKey}:thinking:${index}`, block.thinking, renderMarkdown, block.thinkingComplete === false, cardDomHost())
        : type === "toolCall" ? renderToolCard(block, `${messageKey}:tool:${safeText(block.id) || index}`)
          : renderMarkdown(`[${type}]`);
    if (!node) return undefined;
    node.dataset.blockKey = contentBlockKey(block, index);
    return node;
  }

  function renderRaw(value: unknown, previous?: HTMLElement): HTMLElement {
    const node = previous?.tagName === 'PRE' ? previous : element('pre');
    const text = safeText(value);
    if (node.textContent !== text) node.textContent = text;
    return node;
  }

  function renderImage(block: ContentBlock, previous?: HTMLElement): HTMLElement {
    if (validImageContent(block) && previous?.querySelector('img')?.getAttribute('src') === `data:${block.mimeType};base64,${block.data}`) return previous;
    const container = element('div', 'transcript-image');
    if (!validImageContent(block)) { container.textContent = '[Unsupported or invalid image]'; return container; }
    const image = element('img'); image.alt = 'Attached image'; image.src = `data:${block.mimeType};base64,${block.data}`;
    image.addEventListener('load', () => { if (!disposed) transcriptScroll.resize(); }, { once: true });
    image.addEventListener('error', () => {
      if (disposed) return;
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

  const messageOrigins = new WeakMap<HTMLElement, HTMLElement>();
  function renderMessageOrigin(node: HTMLElement, message: DisplayMessage): void {
    let label = messageOrigins.get(node);
    if (!message.originLabel) { label?.remove(); messageOrigins.delete(node); return; }
    if (!label) { label = element('div', 'message-origin'); messageOrigins.set(node, label); node.prepend(label); }
    if (label.textContent !== message.originLabel) label.textContent = message.originLabel;
  }
  messages.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-cancel-operation]') : null;
    if (button && active && !disposed && !deletionLocked) {
      // WebKit doesn't necessarily focus a clicked button. Capture the
      // target before dispatch so removal restores the composer only if the
      // user hasn't subsequently moved focus elsewhere.
      button.focus({ preventScroll: true });
      post('cancelOperation', { id: button.dataset.cancelOperation });
    }
  }, { signal: listeners.signal });
  function restoreOperationFocus(): void {
    if (active && !disposed) prompt.focus({ preventScroll: true });
  }
  function renderOperation(node: HTMLElement, message: DisplayMessage): void {
    node.classList.toggle('queued-turn', message.queued === true);
    node.classList.toggle('sticky-turn', message.sticky === true);
    renderOperationCard(node, message.operation, restoreOperationFocus);
  }
  function renderMessage(message: DisplayMessage): HTMLElement {
    const node = renderMessageContent(message);
    renderOperation(node, message);
    return node;
  }
  const customCards = new WeakMap<HTMLElement, { type: string; card: ReturnType<typeof createCustomMessageCard> }>();
  function renderMessageContent(message: DisplayMessage): HTMLElement {
    const role = safeText(message.role);
    const article = element("article", `message ${role}`);
    article.hidden = isEmptyAssistantMessage(message);
    renderResponseAction(article, message);
    renderMessageOrigin(article, message);
    article.dataset.key = safeText(message.key);
    const presentation = transcriptRolePresentation(role, safeText(message.toolName));
    if (presentation.ariaLabel) article.setAttribute("aria-label", message.originLabel ? `${message.originLabel} · ${presentation.ariaLabel}` : presentation.ariaLabel);
    if (message.role === 'custom' && message.customMessage) {
      const data = message.customMessage;
      const renderer = host.customMessageRenderer?.(data);
      if (renderer) {
        const card = createCustomMessageCard(document, renderer, cardDomHost());
        customCards.set(article, { type: data.customType, card });
        article.append(card.node);
        card.update(data, message.streaming === true);
        return article;
      }
    }
    if (presentation.visibleLabel) {
      const label = element("div", "label");
      label.textContent = presentation.visibleLabel;
      article.append(label);
    }
    if (message.configurationOperation) { renderConfigurationOperation(article, message.configurationOperation); return article; }
    if (message.isError) article.classList.add("error");
    if (message.role === "parallel" && message.parallelCluster) {
      article.append(renderParallelToolCard(document, message.parallelCluster, undefined, cardDomHost()));
      return article;
    }
    if (message.role === "tool") {
      const tool = renderToolCard(toolMessageBlock(message), `${message.key}:tool:${message.toolCallId || "unknown"}`);
      tool.dataset.blockKey = "tool:message";
      updateToolGroup(tool, message);
      article.append(tool);
      return article;
    }
    if (message.role === "bashExecution") {
      const pre = element("pre");
      pre.textContent = `${safeText(message.content)}\n${safeText(message.output)}`;
      article.append(pre);
      return article;
    }
    if (Array.isArray(message.content)) message.content.forEach((block, index) => {
      const node = renderBlock(block, safeText(message.key), index, role, undefined, message.skillCommand, message.skillBodyPending);
      if (node) article.append(node);
    });
    else {
      const text = role === 'user' ? renderUserText(message.content, `${message.key}:skill:0`, undefined, message.skillCommand, message.skillBodyPending) : role === 'assistant' ? renderAssistantMarkdown(message.content) : renderMarkdown(message.content);
      text.dataset.blockKey = "text:0";
      article.append(text);
    }
    return article;
  }

  const commandOutputSources = new WeakMap<HTMLElement, import('./session-configuration').ConfigurationOperation['commandOutput']>();
  function renderConfigurationOperation(node: HTMLElement, operation: import('./session-configuration').ConfigurationOperation): void {
    let text = node.querySelector<HTMLElement>('.configuration-text');
    if (!text) { text = element('div', 'configuration-text'); node.append(text); }
    if (text.textContent !== operation.text) text.textContent = operation.text;
    const previous = commandOutputSources.get(node), parts = operation.commandOutput;
    if (previous === parts) return;
    commandOutputSources.set(node, parts);
    let output = node.querySelector<HTMLElement>('.command-output');
    if (parts?.length && !output) { output = element('div', 'command-output'); node.append(output); }
    if (!output) return;
    for (const [index, part] of (parts ?? []).entries()) {
      if (previous?.[index]?.text === part.text && previous[index].markdown === part.markdown) continue;
      const body = part.markdown ? renderMarkdown(part.text) : element('pre', 'command-output-text');
      if (!part.markdown) body.textContent = part.text;
      const existing = output.children[index];
      if (existing) existing.replaceWith(body); else output.append(body);
    }
    while (output.children.length > (parts?.length ?? 0)) output.lastElementChild!.remove();
  }

  function disposeMessageCards(node: HTMLElement): void {
    renderOperationCard(node, undefined, () => {});
    customCards.get(node)?.card.dispose();
    customCards.delete(node);
    for (const block of node.children) {
      if (block instanceof HTMLElement) disposeAssistantPreviews(block);
      if (block instanceof HTMLDetailsElement && block.classList.contains('reasoning-card')) disposeReasoningCard(block);
      if (block instanceof HTMLDetailsElement && block.classList.contains('parallel-tool-card')) disposeParallelCard(block);
    }
  }

  /** Patches tool cards in their existing article so active spinner nodes never disconnect. */
  function patchMessage(node: HTMLElement, message: DisplayMessage): boolean {
    if (!patchMessageContent(node, message)) return false;
    renderOperation(node, message);
    return true;
  }
  function patchMessageContent(node: HTMLElement, message: DisplayMessage): boolean {
    if (node.dataset.key !== safeText(message.key) || node.classList.contains(safeText(message.role)) === false) return false;
    node.hidden = isEmptyAssistantMessage(message);
    renderResponseAction(node, message);
    renderMessageOrigin(node, message);
    node.classList.toggle("error", message.isError === true);
    if (message.role === "user") node.setAttribute("aria-label", message.originLabel ? `${message.originLabel} · User message` : "User message");
    const custom = customCards.get(node);
    if (custom) {
      if (!message.customMessage || message.customMessage.customType !== custom.type) return false;
      custom.card.update(message.customMessage, message.streaming === true);
      return true;
    }
    if (message.configurationOperation) { renderConfigurationOperation(node, message.configurationOperation); return true; }
    if (message.role === "parallel" && message.parallelCluster) {
      const details = node.querySelector<HTMLDetailsElement>(".parallel-tool-card");
      if (!details) return false;
      renderParallelToolCard(document, message.parallelCluster, details);
      return true;
    }
    if (message.role === "tool") {
      const tool = Array.from(node.children).find((child): child is HTMLDetailsElement => child instanceof HTMLDetailsElement && child.classList.contains("tool-card"));
      if (!tool) return false;
      const label = transcriptRolePresentation("tool", safeText(message.toolName)).ariaLabel!;
      node.setAttribute("aria-label", message.originLabel ? `${message.originLabel} · ${label}` : label);
      const block = owningToolSource(toolMessageBlock(message));
      updateToolCard(document, tool, block);
      tool.classList.remove('codemode-recorded-call');
      applyToolDetailsLifecycle(tool, block);
      codemodeGroups.update(block, tool);
      updateToolGroup(tool, message);
      return true;
    }
    if (!Array.isArray(message.content)) {
      if ((message.role !== 'user' && message.role !== 'assistant') || node.querySelectorAll('[data-block-key]').length !== 1) return false;
      const previous = node.querySelector<HTMLElement>('[data-block-key="text:0"]') ?? undefined;
      if (!previous) return false;
      const text = message.role === 'user' ? renderUserText(message.content, `${message.key}:skill:0`, previous, message.skillCommand, message.skillBodyPending) : renderAssistantMarkdown(message.content, previous);
      text.dataset.blockKey = 'text:0';
      reconcileContentBlock(node, previous, text, previous);
      return true;
    }

    const blockChildren = (): HTMLElement[] => Array.from(node.children)
      .filter((child): child is HTMLElement => child instanceof HTMLElement && !!child.dataset.blockKey);
    const existing = new Map(blockChildren().map((child) => [child.dataset.blockKey!, child]));
    let visibleIndex = 0;
    message.content.forEach((block, index) => {
      if (safeText(block.type) === 'toolCall') block = owningToolSource(block);
      const key = contentBlockKey(block, index);
      const previous = existing.get(key);
      const blockNode = safeText(block.type) === "toolCall" && previous instanceof HTMLDetailsElement
        ? (updateToolCard(document, previous, block), previous.classList.remove('codemode-recorded-call'), applyToolDetailsLifecycle(previous, block), codemodeGroups.update(block, previous), previous)
        : safeText(block.type) === "thinking" && previous instanceof HTMLDetailsElement && typeof block.thinking === "string" && block.thinking.trim()
          ? (updateReasoningCard(previous, block.thinking, renderMarkdown, block.thinkingComplete === false), previous)
          : renderBlock(block, safeText(message.key), index, safeText(message.role), previous, message.skillCommand, message.skillBodyPending);
      if (previous && previous !== blockNode) {
        if (previous.classList.contains('reasoning-card')) disposeReasoningCard(previous as HTMLDetailsElement);
        disposeAssistantPreviews(previous);
      }
      reconcileContentBlock(node, previous, blockNode, blockChildren()[visibleIndex]);
      if (blockNode) visibleIndex++;
      existing.delete(key);
    });
    for (const stale of existing.values()) {
      if (stale.classList.contains('reasoning-card')) disposeReasoningCard(stale as HTMLDetailsElement);
      disposeAssistantPreviews(stale);
      stale.remove();
    }
    return true;
  }

  /** Only a real execution-update stream—not a final result or model thinking—qualifies a card. */
  function applyToolDetailsLifecycle(details: HTMLDetailsElement, block: ContentBlock): void {
    toolDisclosure.update(details, toolCardIsBusy(block), block.toolStatus === "running", block.hasStreamingOutput === true);
  }

  function toolDetail(key: string): HTMLDetailsElement {
    let details: HTMLDetailsElement;
    details = createToolDetails(document, expanded, key, false, manualKey => {
      toolDisclosure.manualToggle(manualKey);
      transcriptScroll.cancel();
      if (details.open) revealExpandedCard(details);
    });
    return details;
  }

  /** Manual disclosure is a local reveal, never an automatic bottom-follow request. */
  function revealExpandedCard(details: HTMLDetailsElement): void {
    const epoch = presentationEpoch;
    window.requestAnimationFrame(() => {
      if (epoch !== presentationEpoch || disposed || !active || !details.isConnected || !details.open) return;
      const viewport = transcriptViewport.getBoundingClientRect();
      const bounds = details.getBoundingClientRect();
      const margin = 12;
      if (bounds.bottom > viewport.bottom - margin) transcriptViewport.scrollTop += bounds.bottom - viewport.bottom + margin;
      else if (bounds.top < viewport.top + margin) transcriptViewport.scrollTop += bounds.top - viewport.top - margin;
    });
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

  let lastRenderError = "";
  let activeBuild = "unknown";
  function reportRenderError(error: unknown): void {
    const text = error instanceof Error ? error.stack || error.message : String(error);
    if (text !== lastRenderError) {
      post("renderError", { error: `[Build ${activeBuild}] ${text}`.slice(0, 8000) });
      lastRenderError = text;
    }
  }
  window.addEventListener("error", event => { if (active) reportRenderError(event.error || event.message); }, { signal: listeners.signal });
  window.addEventListener("unhandledrejection", event => { if (active) reportRenderError(event.reason); }, { signal: listeners.signal });

  // The render effect owns one coalescing frame, not the incoming snapshots:
  // receipts, queue consumption and revisions stay synchronous even while hidden.
  createRenderEffect(() => {
    if (!paintRequested()) return;
    const epoch = presentationEpoch;
    const frame = window.requestAnimationFrame(() => {
      if (epoch !== presentationEpoch || disposed) return;
      requestPaint(false);
      flushRender();
    });
    onCleanup(() => window.cancelAnimationFrame(frame));
  });

  // A continuous delta doesn't depend on the authoritative message getter.
  // Only structural frames (including failed eligibility checks) project it.
  // Use an explicit publication rather than snapshot identity: local operations
  // can change the display without changing the host's snapshot at all.
  type Paint = { state: State; rows?: readonly DisplayMessage[] };
  const [paint, setPaint] = createSignal<Paint>();
  const noRows = { full: false, display: [] as readonly DisplayMessage[] };
  const projection = createMemo(on(paint, frame => {
    if (!frame || frame.rows?.length === 0) return noRows;
    const rows = frame.rows;
    if (rows && !rows.some(row => {
      const entry = rendered.get(safeText(row.key));
      if (!entry) return true;
      const before = entry.message;
      return !!before && (before.role !== row.role || before.parentToolCallId !== row.parentToolCallId
        || before.sticky !== row.sticky || transcriptActivityRowKind(before) !== transcriptActivityRowKind(row));
    })) return { full: false, display: rows };
    const history = frame.state.messages;
    return { full: true, display: configurationTranscript.project(steeringTranscript.project(Array.isArray(history) ? history : [])) };
  }));
  const patches = createMemo(on(projection, projected => {
    const updates: Array<{ key: string; message: DisplayMessage; signature?: string }> = [];
    projected.display.forEach((message, index) => {
      const key = safeText(message.key) || `message-${index}`;
      const entry = rendered.get(key);
      if (entry?.message === message) return;
      // Serialization is a compatibility/recovery fallback, never streaming change detection.
      const signature = projected.full ? JSON.stringify(message) : undefined;
      if (!projected.full || !entry || entry.signature !== signature) updates.push({ key, message, signature });
    });
    return updates;
  }));
  const affectedOutputs = createMemo(on(patches, updates => {
    const affectedTools = new Set<string>();
    for (const { message } of updates) {
      if (message.role === 'tool' && message.toolCallId) affectedTools.add(`tool:${message.toolCallId}`);
      if (Array.isArray(message.content)) for (const block of message.content) {
        if (block.type === 'toolCall') affectedTools.add(safeText(block.id) ? `tool:${safeText(block.id)}` : `${message.key}:tool:${safeText(block.id) || message.content.indexOf(block)}`);
      }
    }
    return affectedTools;
  }));

  function queueRender(state: State, rows?: readonly DisplayMessage[]): void {
    const operations = configurationTranscript.sync(state.configurationOperations, () => steeringTranscript.project(state.messages || []));
    if (operations.structural) rows = undefined;
    else if (rows && operations.rows.length) rows = [...rows, ...operations.rows];
    pendingState = state;
    if (!rows) { pendingFull = true; pendingRows.clear(); }
    else if (!pendingFull) for (const row of rows) pendingRows.set(safeText(row.key), row);
    // Session-owned notices remain live even when presentation is suspended.
    if (host.reportNotice && recoveryNoticeText !== state.recoveryNotice) {
      recoveryNoticeText = state.recoveryNotice;
      if (state.recoveryNotice) host.reportNotice({ id: 'session-recovery', operation: 'Session unavailable', message: state.recoveryNotice });
      else host.resolveNotice?.('session-recovery');
    }
    if (active && !disposed) requestPaint(true);
  }

  function flushRender(): void {
    if (!active || disposed || !pendingState) return;
    const snapshot = pendingState;
    const rows = pendingFull ? undefined : [...pendingRows.values()];
    pendingState = undefined; pendingRows.clear(); pendingFull = false;
    try {
      untrack(() => render(snapshot, rows));
    } catch (error) {
      reportRenderError(error);
      pendingFull = true;
      // Recover from a broken incremental patch using the authoritative snapshot.
      for (const entry of rendered.values()) disposeMessageCards(entry.node);
      rendered.clear(); transcriptActivity.clear();
      queuedTurns.replaceChildren();
      messages.replaceChildren(queuedTurns);
      const display = configurationTranscript.project(steeringTranscript.project(Array.isArray(snapshot.messages) ? snapshot.messages : []));
      for (const [index, message] of display.entries()) {
        const key = safeText(message.key) || `message-${index}`;
        try {
          const node = renderMessage(message);
          if (message.sticky) queuedTurns.append(node);
          else messages.insertBefore(node, queuedTurns);
          rendered.set(key, { node, signature: JSON.stringify(message) });
        }
        catch (messageError) {
          reportRenderError(messageError);
          const fallback = element("pre", "message error");
          fallback.textContent = `Unable to render this message. Raw content:\n${JSON.stringify(message.content, null, 2)}`;
          messages.insertBefore(fallback, queuedTurns);
          rendered.set(key, { node: fallback, signature: JSON.stringify(message) });
        }
      }
      placeTranscriptRows(display, snapshot.busy === true, transcriptScroll.capture());
      queuedTurns.hidden = queuedTurns.childElementCount === 0;
    }
  }

  function placeTranscriptRows(display: readonly DisplayMessage[], busy: boolean, following: boolean): void {
    const placements = codemodeGroups.placements(display, rendered);
    const groupIds = new Set<string>();
    for (const row of display) if (row.toolGroup && row.toolCallId) groupIds.add(row.toolCallId);
    const rows = display.map((message, rowIndex) => {
      const key = safeText(message.key) || `message-${rowIndex}`;
      const entry = rendered.get(key)!;
      const parentId = message.parentToolCallId;
      const owner = parentId && groupIds.has(parentId) && toolCards.get(`tool:${parentId}`);
      const group = owner && toolGroups.get(owner);
      const report = message.role === 'assistant' && Array.isArray(message.content) && message.content.some(block => block.type === 'text');
      const groupedParent = group && (report ? group.reports : group.activity);
      const parent = placements.get(key) ?? (groupedParent && !entry.node.contains(groupedParent) ? groupedParent : undefined);
      return { key, message, node: entry.node, parent, nested: !!parent || !entry.node.matches('article.message') };
    });
    const activity = transcriptActivity.plan(rows);
    // Set disclosure state while old placement/focus/geometry are still available.
    transcriptActivity.refresh(busy, true, following);
    const positions = new Map<HTMLElement, number>();
    const placed = new Set<TranscriptActivityGroup>();
    function place(node: HTMLElement, parent: HTMLElement): void {
      const at = positions.get(parent) ?? 0; positions.set(parent, at + 1);
      const current = parent.children.item(at);
      if (current === node) return;
      const focused = node.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
      const before = current || (parent === messages && queuedTurns.parentElement === messages ? queuedTurns : null);
      // Use a state-preserving move when the WebView supports it. The fallback
      // retains the same node and restores any keyboard focus without scrolling.
      const move = (parent as HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void }).moveBefore;
      if (move && node.isConnected && parent.isConnected) move.call(parent, node, before);
      else parent.insertBefore(node, before);
      if (focused?.isConnected && document.activeElement !== focused && active && !disposed) focused.focus({ preventScroll: true });
    }
    for (const { key, node, parent, message } of rows) {
      const group = activity.get(key);
      if (group && !placed.has(group)) { placed.add(group); place(group.details, messages); }
      place(node, parent ?? group?.body ?? (message.sticky ? queuedTurns : messages));
    }
    const retained = new Set([...placed].map(group => group.details));
    for (const node of messages.querySelectorAll<HTMLDetailsElement>(':scope > .transcript-activity')) {
      if (!retained.has(node)) node.remove();
    }
  }

  function render(state: State, rows?: readonly DisplayMessage[]): void {
    if (host.performance) host.performance.measure('transcript-render', () => renderState(state, rows), active);
    else renderState(state, rows);
  }

  function renderState(state: State, rows?: readonly DisplayMessage[]): void {
    // Pull the plan synchronously, including during a batched shell activation.
    // Capture geometry before any status, composer or imperative card writes.
    const wasAtBottom = transcriptScroll.capture();
    setPaint({ state, rows });
    const { full, display } = untrack(projection);
    const updates = untrack(patches);
    const affectedTools = untrack(affectedOutputs);
    const outputPositions = suspendedOutputPositions ?? new Map<string, ReturnType<typeof captureStreamingOutput>>();
    for (const key of affectedTools) {
      const card = toolCards.get(key);
      if (card && !outputPositions.has(key)) outputPositions.set(key,
        pendingOutputPositions.has(key) ? pendingOutputPositions.get(key) : captureStreamingOutput(card));
    }
    suspendedOutputPositions = undefined;
    const wasBusy = untrack(busy);
    displayedState = state;
    batch(() => {
      setSnapshot(state);
      setDeletionLock(deletionLocked);
      if (full) refreshPolicy();
    });

    for (const { key, message, signature } of updates) {
      let entry = rendered.get(key);
      if (entry && patchMessage(entry.node, message)) {
        entry.signature = signature; entry.message = message;
      } else {
        const node = renderMessage(message);
        if (entry) { disposeMessageCards(entry.node); entry.node.replaceWith(node); }
        entry = { node, signature, message }; rendered.set(key, entry);
      }
      if (!full) transcriptActivity.patch(key, message, entry.node);
    }
    if (full) {
      const nextKeys = new Set(display.map((message, index) => safeText(message.key) || `message-${index}`));
      placeTranscriptRows(display, state.busy === true, wasAtBottom);
      for (const [key, entry] of rendered) if (!nextKeys.has(key)) {
        if (entry.node.querySelector('.operation-cancel') === document.activeElement) restoreOperationFocus();
        disposeMessageCards(entry.node); entry.node.remove(); rendered.delete(key);
      }
      queuedTurns.hidden = queuedTurns.childElementCount === 0;
      if (queuedTurns.hidden) queuedTurns.remove();
      else if (messages.lastElementChild !== queuedTurns) messages.append(queuedTurns);
      for (const [key, card] of toolCards) if (!card.isConnected) {
        disposeToolCard(card); toolDisclosure.remove(key); toolCards.delete(key);
      }
    }
    if (!full) transcriptActivity.refresh(state.busy === true, wasBusy !== (state.busy === true), wasAtBottom);
    // One deferred batch for affected live outputs, not one callback per registry entry.
    const restore = new Map<string, ReturnType<typeof captureStreamingOutput>>();
    for (const key of new Set([...affectedTools, ...outputPositions.keys()])) {
      const card = toolCards.get(key);
      if (!card?.isConnected || !card.querySelector('.tool-output-streaming')) continue;
      const position = outputPositions.get(key);
      pendingOutputPositions.set(key, position); restore.set(key, position);
    }
    if (restore.size) {
      const epoch = presentationEpoch;
      const frame = window.requestAnimationFrame(() => {
        outputFrames.delete(frame);
        if (epoch !== presentationEpoch || disposed || !active) return;
        for (const [key, position] of restore) {
          const card = toolCards.get(key);
          if (card?.isConnected) restoreStreamingOutput(card, position);
          pendingOutputPositions.delete(key);
        }
      });
      outputFrames.add(frame);
    }
    transcriptScroll.request(wasAtBottom);
  }

  function previewSubmission(id: string, text: string, mode: SubmissionMode): void {
    steeringTranscript.begin(id, text, 'sending', undefined, mode);
    queueRender(pendingState || displayedState);
  }
  function submissionEffects(navigate: boolean): void {
    if (!navigate) return;
    host.promptSubmitted?.();
    const follow = host.sendAutoFollow?.() ?? DEFAULT_SEND_AUTO_FOLLOW;
    if (follow === 'always' || (follow === 'whenIdle' && !(pendingState || displayedState).busy)) transcriptScroll.scrollToBottom();
  }
  function dispatchPrompt(message: Parameters<typeof host.messageInput.submit>[0]): void {
    const failed = (error: unknown) => {
      if (disposed) return;
      const owned = steeringTranscript.receipt(message.id, 'unknown', String(error));
      queueRender(pendingState || displayedState);
      if (!owned) host.reportNotice?.({ id: `send:${message.id}`, operation: 'Message delivery unknown', message: String(error) });
    };
    try { void host.messageInput.submit(message).catch(failed); } catch (error) { failed(error); }
  }
  function prepareUserText(text: string): { error: string } | { mode: SubmissionMode; submission: Extract<PreparedSubmission, { kind: 'request' }> } {
    const state = pendingState || displayedState;
    if (disposed || !active || deletionLocked || preparing() || state.sessionUnavailable || state.inputLocked) return { error: 'This session cannot accept a message right now.' } as const;
    if (!text.trim()) return { error: 'A message is required.' } as const;
    const mode = host.interaction.keyboardMode({ key: 'Enter', shiftKey: false, altKey: false, isComposing: false, keyCode: 13 }, state.busy === true);
    if (!mode) return { error: 'This session cannot accept an ordinary message right now.' } as const;
    const submission = host.interaction.prepare(text, state);
    if (submission.kind === 'reject') return { error: submission.error } as const;
    if (submission.kind !== 'request' || submission.message.type !== 'prompt') return { error: 'This action requires an ordinary text message, not a harness command.' } as const;
    return { mode, submission };
  }
  function submitUserText(text: string): void {
    const prepared = prepareUserText(text);
    if ('error' in prepared) throw new Error(prepared.error);
    const id = `submission-${Date.now()}-${++nextSubmissionId}`;
    if (prepared.submission.preview) previewSubmission(id, text, prepared.mode);
    submissionEffects(prepared.submission.navigate);
    dispatchPrompt({ id, text, mode: prepared.mode });
  }

  function blocksImageDelivery(mode: SubmissionMode, busy: boolean | undefined): boolean {
    return mode !== 'followUp' && (mode === 'steer' || busy === true)
      && host.messageInput.capabilities().imageSteering === false;
  }

  function submit(mode: SubmissionMode = "normal"): void {
    if (deletionLocked || preparing()) return;
    if (composer.attachments?.length && blocksImageDelivery(mode, (pendingState || displayedState).busy)) return;
    const text = composer.draft.trim();
    if (composer.attachments?.length && text.startsWith('/')) { updateComposer({ ...composer, lastError: 'Send images with a message, not a slash command. Your draft was kept.' }); return; }
    try { validateImageSelection(composer.attachments ?? [], host.messageInput.capabilities()); }
    catch (error) { updateComposer({ ...composer, lastError: String(error) }); return; }
    if (text.startsWith('/') && host.commands) {
      const submittedText = composer.draft.trimStart();
      const error = host.commands.validate(submittedText);
      if (error) { updateComposer({ ...composer, lastError: error }); return; }
      if (displayedState.sessionUnavailable || displayedState.inputLocked) return;
      const id = `submission-${Date.now()}-${++nextSubmissionId}`;
      updateComposer(clearDraft(composer));
      const invocation = parseCommand(submittedText);
      const isSkill = invocation && findCommand(host.commands.catalog().commands, invocation.name)?.source === 'Skill';
      const onSkillOutcome = (outcome: SkillPreviewOutcome, details?: string, connection?: boolean) => {
        if (disposed || !steeringTranscript.skillOutcome(id, outcome, details, connection)) return false;
        queueRender(pendingState || displayedState);
        return true;
      };
      if (isSkill) {
        const state = pendingState || displayedState;
        steeringTranscript.beginSkill(id, submittedText, state.messages?.at(-1)?.key);
        queueRender(state);
      }
      // Skills show the invocation, but slash submissions do not trigger Send recency or navigation.
      void host.commands.invoke({ id, text: submittedText, ...(isSkill ? { onSkillOutcome } : {}) }).catch(error => {
        if (!disposed && (!isSkill || !onSkillOutcome('failed', String(error))))
          updateComposer({ ...composer, lastError: String(error) });
      });
      return;
    }
    const submission = host.interaction.prepare(text, displayedState);
    if (submission.kind === 'reject') { updateComposer({ ...composer, lastError: submission.error }); return; }
    if (displayedState.sessionUnavailable || displayedState.inputLocked || (!text && !composer.attachments?.length)) return;
    const id = `submission-${Date.now()}-${++nextSubmissionId}`;
    const submittedText = composer.draft;
    const generation = composerGeneration;
    // Start every image read before clearing the draft releases temporary storage.
    // These promises own the bytes locally; no submission state survives dispatch.
    const imagesReady = composer.attachments?.length ? Promise.all(composer.attachments.map(async image => {
      if (!host.attachments) throw new Error('Image storage is unavailable.');
      return imageContent(await host.attachments.get(image));
    })) : undefined;
    // Slash commands may be controls or expand into different content.
    if (!imagesReady && submission.preview) {
      previewSubmission(id, submittedText, mode);
    }
    updateComposer(clearDraft(composer));
    // Local interaction effects belong to Send, never to a late RPC result.
    submissionEffects(submission.navigate);
    if (imagesReady) {
      setPreparing(count => count + 1);
      void (async () => {
        try {
          const images = await imagesReady;
          if (disposed || generation !== composerGeneration) return;
          const state = pendingState || displayedState;
          if (deletionLocked || state.inputLocked || state.sessionUnavailable) throw new Error('Session became unavailable while preparing images. Nothing was sent.');
          if (blocksImageDelivery(mode, state.busy)) throw new Error('The session started working while preparing images. Nothing was sent.');
          validateMessageImages(images, host.messageInput.capabilities());
          steeringTranscript.begin(id, submittedText, 'sending', images, mode); queueRender(state);
          dispatchPrompt({ id, text: submittedText, mode, images });
        } catch (error) { if (!disposed && generation === composerGeneration) updateComposer({ ...composer, lastError: String(error) }); }
        finally { if (!disposed && generation === composerGeneration) setPreparing(count => count - 1); }
      })();
    } else if (submission.message.type === 'prompt') dispatchPrompt({ id, text: submittedText, mode });
    else host.postMessage({ id, text: submittedText, mode, ...submission.message });
  }

  const updateTopScrollEdge = (): void => {
    (root instanceof HTMLElement ? root : document.body).classList.toggle("transcript-scrolled", transcriptViewport.scrollTop > 0);
  };
  transcriptViewport.addEventListener("scroll", updateTopScrollEdge, { passive: true, signal: listeners.signal });
  updateTopScrollEdge();

  send.addEventListener("click", () => {
    if (send.dataset.action === "stop") {
      composerGeneration++; setPreparing(0);
      post('stop');
    }
    else submit();
  }, { signal: listeners.signal });
  controlsNode.addEventListener('click', event => {
    const node = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-control-id]') : undefined;
    if (node && !node.disabled && !node.hidden && active && !disposed) post('selectControl', { id: node.dataset.controlId });
  }, { signal: listeners.signal });
  sessionMetrics.addEventListener('click', event => {
    const node = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-control-id]') : undefined;
    if (node && !node.disabled && active && !disposed) post('selectControl', { id: node.dataset.controlId });
  }, { signal: listeners.signal });
  function reportImagePasteError(message: string): void {
    if (host.reportNotice) host.reportNotice({ id: `paste-image:${++errorNoticeSequence}`, operation: 'Paste image', message });
    else updateComposer({ ...composer, lastError: message });
  }
  prompt.addEventListener('paste', event => {
    if (!active || disposed || prompt.readOnly || document.querySelector('dialog[open]')) return;
    const files = clipboardImages(event.clipboardData);
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const capabilities = host.messageInput.capabilities();
    if (!capabilities.images && files.length) {
      event.preventDefault();
      if (text) { prompt.setRangeText(text, prompt.selectionStart, prompt.selectionEnd, 'end'); updateComposer(updateDraft(composer, prompt.value)); }
      reportImagePasteError(capabilities.imageUnavailableReason || 'Images are not supported by this session. No image was attached.');
      return;
    }
    if (!files.length && (text || event.clipboardData?.types.includes('text/html') || event.clipboardData?.files.length)) return;
    if (!capabilities.images || !files.length && !host.attachments?.readClipboard) return;
    if (files.length) {
      event.preventDefault();
      if (text) { prompt.setRangeText(text, prompt.selectionStart, prompt.selectionEnd, 'end'); updateComposer(updateDraft(composer, prompt.value)); }
    }
    const generation = composerGeneration;
    setPreparing(count => count + 1);
    void (async () => {
      try {
        if (!host.attachments) throw new Error('Image storage is unavailable.');
        const blobs: { blob: Blob; name: string }[] = files.map(file => ({ blob: file, name: file.name }));
        if (!blobs.length) { const blob = await host.attachments.readClipboard?.(); if (blob) blobs.push({ blob, name: 'Pasted image' }); }
        for (const { blob, name } of blobs) {
          if (disposed || generation !== composerGeneration || deletionLocked || prompt.readOnly) return;
          const imageCapabilities = host.messageInput.capabilities();
          const budget = pastedImageBudget(blob.type, composer.attachments ?? [], imageCapabilities);
          const fitted = await fitPastedImage(blob, budget, imageCapabilities.images?.mimeTypes.includes('image/png'));
          if (disposed || generation !== composerGeneration || deletionLocked || prompt.readOnly) return;
          validateImageSelection([...(composer.attachments ?? []), { mimeType: fitted.type, size: fitted.size }], host.messageInput.capabilities());
          const image = await host.attachments.put(fitted, name);
          if (disposed || generation !== composerGeneration || deletionLocked || prompt.readOnly) return;
          const attachments = [...(composer.attachments ?? []), image]; validateAttachments(attachments);
          validateImageSelection(attachments, host.messageInput.capabilities());
          updateComposer({ ...composer, attachments, lastError: undefined });
        }
      } catch (error) {
        if (!disposed && generation === composerGeneration && !deletionLocked && !prompt.readOnly)
          reportImagePasteError(error instanceof Error ? error.message : String(error));
      } finally { if (!disposed && generation === composerGeneration) { setPreparing(count => count - 1); transcriptScroll.resize(); } }
    })();
  }, { signal: listeners.signal });
  prompt.addEventListener("input", () => {
    const update = () => updateComposer(updateDraft(composer, prompt.value));
    if (host.performance) host.performance.measure('input-handler', update, active);
    else update();
  }, { signal: listeners.signal });
  queueActivity.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-recovery-id]") : undefined;
    const id = target?.dataset.recoveryId;
    if (id) updateComposer(restoreRecoveredQueueItem(composer, id));
  }, { signal: listeners.signal });
  prompt.addEventListener("keydown", (event) => {
    const state = composer.attachments?.length && host.messageInput.capabilities().imageSteering === false
      ? pendingState || displayedState : displayedState;
    const mode = host.interaction.keyboardMode(event, state.busy === true);
    if (!mode) return;
    event.preventDefault();
    submit(mode);
  }, { signal: listeners.signal });
  messages.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const copy = target?.closest<HTMLButtonElement>("button.code-copy");
    if (copy) {
      void copyCode(copy);
      return;
    }
    const response = target?.closest<HTMLButtonElement>('button.response-popout');
    if (response) {
      if (!active || disposed || deletionLocked) return;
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
  }, { signal: listeners.signal });
  dialog.addEventListener("keydown", event => {
    if (active && !disposed && dialog.classList.contains("open") && !document.querySelector('dialog[open]')) {
      navigateDialogActions(event, required<HTMLButtonElement>("dialog-cancel"), required<HTMLButtonElement>("dialog-save"));
    }
  }, { signal: listeners.signal });
  required("dialog-save").addEventListener("click", () => {
    if (editorRequest) post("uiResponse", { id: editorRequest, value: dialogText.value });
    editorRequest = undefined;
    closeModalOverlay(dialog);
  }, { signal: listeners.signal });
  required("dialog-cancel").addEventListener("click", () => {
    if (editorRequest) post("uiResponse", { id: editorRequest, cancelled: true });
    editorRequest = undefined;
    closeModalOverlay(dialog);
  }, { signal: listeners.signal });
  host.onMessage((data: ConversationViewMessage) => {
    if (disposed) return;
    if (data.type === "sessionReset") {
      userTextLifetime = {};
      cancelPresentationFrames();
      pendingRows.clear(); pendingMediaLayout.clear(); pendingFull = true; receivedRevision = undefined; lastCommands = undefined;
      setPaint(undefined);
      suspendedOutputPositions = undefined;
      composerGeneration++;
      // An explicit launch boundary only; ordinary snapshots retain all live UI state.
      toolDisclosure.dispose();
      for (const card of toolCards.values()) disposeToolCard(card);
      toolCards.clear(); codemodeGroups.clear(); transcriptActivity.clear();
      expanded.clear();
      for (const entry of rendered.values()) disposeMessageCards(entry.node);
      rendered.clear();
      steeringTranscript = new SteeringTranscript();
      configurationTranscript = new ConfigurationTranscript();
      queuedTurns.replaceChildren();
      queuedTurns.hidden = true;
      messages.replaceChildren();
      pendingState = undefined;
      displayedState = { sessionUnavailable: true };
      persistedState = data.composerState;
      slashCompletion.setCommands([]);
      batch(() => {
        setPreparing(0);
        setSnapshot(displayedState);
        setDeletionLock(deletionLocked);
        refreshPolicy();
        updateComposer(restoreComposerState(persistedState));
      });
      queueRender(displayedState);
    }
    if (data.type === "sessionDisconnected") {
      userTextLifetime = {};
      steeringTranscript.disconnect();
      composerGeneration++; setPreparing(0);
      queueRender(pendingState || displayedState);
    }
    if (data.type === "deletionLock") {
      deletionLocked = data.locked === true;
      setDeletionLock(deletionLocked);
      if (deletionLocked) { persistComposer(); post("deletionState", { id: data.id, hasDraft: !!(composer.draft.trim() || composer.attachments?.length || preparing() || composer.recovered.length) }); }
    }
    if (data.type === "snapshot") {
      host.performance?.record('snapshot', active);
      if (typeof data.state?.deletionLocked === "boolean") deletionLocked = data.state.deletionLocked;
      if (typeof data.build === "string") activeBuild = data.build;
      if (data.restore && typeof data.restore === "object" && !Array.isArray(data.restore)) {
        const retained = persistedState && typeof persistedState === "object" && !Array.isArray(persistedState) ? persistedState as Record<string, unknown> : {};
        persistedState = { ...retained, restore: data.restore };
        persistComposer();
      }
      if (host.commands) slashCompletion.setCommands(host.commands.catalog().commands);
      else if (data.commands !== undefined && data.commands !== lastCommands) { lastCommands = data.commands; slashCompletion.setCommands(data.commands); }
      const state = data.state || {};
      const incremental = data.transcript?.rows !== undefined && data.transcript.base === receivedRevision;
      receivedRevision = data.transcript?.revision;
      if (!incremental) steeringTranscript.snapshot(state.messages || [], state.queue?.authoritative ? state.queue.steering || [] : undefined, state.queue?.authoritative ? state.queue.followUp || [] : undefined);
      if (state.sessionUnavailable) steeringTranscript.disconnect();
      queueRender(state, incremental ? data.transcript!.rows : undefined);
    }
    if (data.type === "setEditorText") updateComposer(updateDraft(composer, safeText(data.text)));
    if (data.type === 'submissionMessage' && typeof data.id === 'string' && typeof data.key === 'string' && data.key) {
      // The following ordered snapshot must project the new alias even when only dirty rows arrived.
      if (steeringTranscript.reconcile(data.id, data.key, data.exact === true)) pendingFull = true;
    }
    if (data.type === 'queuedImageMessage' && data.key && data.queueDequeue) {
      if (steeringTranscript.reconcileQueuedImage(data.key, data.queueDequeue)) pendingFull = true;
    }
    if (data.type === "submissionReceipt" && typeof data.id === "string" && (data.outcome === "accepted" || data.outcome === "rejected" || data.outcome === "cancelled" || data.outcome === "unknown")) {
      const cardOwnsOutcome = steeringTranscript.receipt(data.id, data.outcome, safeText(data.error));
      queueRender(pendingState || displayedState);
      if (data.outcome === 'accepted') {
        if (typeof data.noticeCause === 'string') host.resolveNoticeCause?.(data.noticeCause);
      } else if (data.outcome !== 'cancelled' && !cardOwnsOutcome) {
        const unknown = data.outcome === 'unknown';
        const error = safeText(data.error);
        const harness = host.interaction.label;
        const message = unknown ? `${harness} did not confirm whether this message was received. Nothing was retried automatically.${error ? ` ${error}` : ""}` : error || `${harness} rejected this message.`;
        if (host.reportNotice) host.reportNotice({ id: `send:${data.id}`, operation: unknown ? 'Message delivery unknown' : safeText(data.operation) || 'Send message', message,
          cause: unknown ? 'connection' : safeText(data.noticeCause) || undefined, priority: unknown ? 100 : undefined });
        else updateComposer({ ...composer, lastError: message });
      }
    }
    if (data.type === "queueRecovery") {
      steeringTranscript.recover(stringArray(data.steering));
      steeringTranscript.recover(stringArray(data.followUp), 'followUp');
      queueRender(pendingState || displayedState);
      updateComposer(recoverClearedQueue(composer, stringArray(data.steering), stringArray(data.followUp)));
    }
    if (data.type === "copyResult") receiveCopyResult(data.id, data.success === true);
    if (data.type === "editorDialog") {
      editorRequest = data.id;
      dialogTitle.textContent = safeText(data.title) || "Edit text";
      dialogText.value = safeText(data.prefill);
      showModalOverlay(dialog);
      if (active && !document.querySelector('dialog[open]')) dialogText.focus();
    }
  });
  persistComposer();
  if (active && window.__PI_GUI_INITIAL_FOCUS__) prompt.focus({ preventScroll: true });
  // Tab re-entry can focus the document's BODY instead of restoring a control.
  // Fill only that empty focus slot, synchronously; never override another input.
  window.addEventListener("focus", () => {
    if (active && !disposed && document.hasFocus() && document.activeElement === document.body && !editorRequest && !document.querySelector('dialog[open]') && !prompt.readOnly) {
      prompt.focus({ preventScroll: true });
    }
  }, { signal: listeners.signal });
  post("ready");
  return {
    dispose,
    get userTextLifetime() { return userTextLifetime; },
    validateUserText: text => { const prepared = prepareUserText(text); return 'error' in prepared ? prepared.error : undefined; },
    submitUserText,
    stageSlashCommand(command) {
      if (disposed || !active || deletionLocked || prompt.readOnly || document.querySelector('dialog[open]'))
        return 'The composer is not available. Your draft was kept.';
      if (preparing() || composer.attachments?.length) return 'Remove the images from your draft before inserting a skill.';
      if (composer.draft.trimStart().startsWith('/')) return 'Finish or clear the slash command in your draft before inserting a skill.';
      updateComposer(updateDraft(composer, `${command} ${composer.draft}`));
      prompt.setSelectionRange(prompt.value.length, prompt.value.length);
      prompt.focus({ preventScroll: true });
    },
    scrollToBottom: () => { if (!disposed) transcriptScroll.scrollToBottom(); },
    hasConnectionOutcome: () => steeringTranscript.hasConnectionOutcome || configurationTranscript.hasConnectionOutcome,
    setActive(value) {
      if (disposed || active === value) return;
      if (!value) {
        keyboardHints.reset();
        // Capture inspection with real geometry, before the shell hides the root.
        suspendedOutputPositions = new Map(Array.from(toolCards, ([key, card]) => [key,
          pendingOutputPositions.has(key) ? pendingOutputPositions.get(key) : captureStreamingOutput(card)]));
        cancelPresentationFrames();
        transcriptScroll.setActive(false);
        toolDisclosure.setActive(false);
      }
      active = value;
      slashCompletion.setActive(value);
      updateMotion();
      if (value) {
        // The shell has revealed the root. Reconcile once while scroll/disclosure
        // intent is still suspended, before restoring focus or accepting input.
        // A hide between a paint and its output-follow frame can need restoration
        // even when no newer snapshot arrived.
        if (!pendingState && suspendedOutputPositions) for (const [key, position] of suspendedOutputPositions) {
          const card = toolCards.get(key);
          if (card?.isConnected) restoreStreamingOutput(card, position);
        }
        flushRender();
        for (const [block, change] of pendingMediaLayout) if (block.isConnected) change();
        pendingMediaLayout.clear();
        suspendedOutputPositions = undefined;
        transcriptScroll.setActive(true);
        toolDisclosure.setActive(true);
        resizePrompt();
      } else if (composerResizeFrame !== undefined) {
        window.cancelAnimationFrame(composerResizeFrame);
        composerResizeFrame = undefined;
      }
    },
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

declare global {
  interface Window { __PI_GUI_RESTORE__?: unknown; __PI_GUI_INITIAL_FOCUS__?: boolean; }
}
