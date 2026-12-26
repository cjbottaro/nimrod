import { TranscriptWindow } from './transcript-window';
import { measureWork } from './performance-diagnostics';
import { retiredCard } from './extension-card-registry';
import { reconcileContentBlock } from "./pi/content-dom";
import { createToolDetails, renderToolCard as renderToolCardDom, updateToolCard, toolCardIsBusy, disposeToolCard } from "./pi/tool-card";
import { defaultToolRenderer } from './pi/card-plugins/tool';
import { captureRetainedOutput, createCardSummary } from './pi/card-shell';
import { ToolDisclosureController } from "./pi/tool-disclosure";
import { toolMessageBlock } from "./pi/tool-call";
import { TranscriptMaterialization, type DisclosureChange, type DisclosureTarget } from './transcript-materialization';
import { CodemodeGroups } from "./pi/codemode-groups";
import { TranscriptActivity } from './transcript-activity';
import { messageKey, planTranscriptPaint } from './transcript-paint';
import { disposeParallelCard } from './pi/parallel-card';
import { createCustomMessageCard } from './custom-message-card';
import { renderReasoningCard, updateReasoningCard, disposeReasoningCard } from "./pi/reasoning-card";
import { isEmptyAssistantMessage, transcriptRolePresentation } from "./pi/transcript-presentation";
import { renderOperationCard } from './operation-card';
import { renderParallelToolCard } from "./pi/tool-progress";
import { customizationUserText } from './customization-message';
import { createTranscriptMedia, type MediaHost, type MediaSurface } from './transcript-media';
import type { ConversationViewHost, ConversationViewState as State, RenderMessage as DisplayMessage, RenderBlock as ContentBlock } from './conversation-view-host';

type RendererHost = MediaHost & Pick<ConversationViewHost, 'performance' | 'transcriptTurns' | 'cardSource' | 'cardRenderers' | 'cardRenderer' | 'customMessageRenderer'>;
interface TranscriptSurface extends MediaSurface {
  transcriptViewport: HTMLElement;
  queuedTurns: HTMLElement;
  readonly epoch: number;
  repaint(): void;
  guardRender(work: () => void): void;
  focusComposer(): void;
  projectHistory(state: State): DisplayMessage[];
  commitSnapshot(state: State, full: boolean): boolean;
}

/** Own retained message/card DOM and per-output inspection. The caller owns
 * ordered delivery, coalescing, local submissions and the painted snapshot. */
export function createTranscriptRenderer(host: RendererHost, view: TranscriptSurface) {
  const { messages, transcriptViewport, queuedTurns, transcriptScroll, signal, projectHistory, reportRenderError } = view;
  const document = messages.ownerDocument;
  const window = document.defaultView!;
  const { Element, HTMLElement, HTMLDetailsElement } = window;
  const windowed = new TranscriptWindow(transcriptViewport, messages, signal, () => view.active, view.repaint);
  const project = (state: State, following: boolean) =>
    windowed.project(projectHistory(state), host.transcriptTurns?.() ?? 100, following, state.busy === true);
  const media = createTranscriptMedia(host, view);
  const { renderMarkdown, renderAssistantMarkdown, disposeAssistantPreviews, renderImage, renderResponseAction } = media;
  function reportCardError(error: unknown) { if (error !== retiredCard) reportRenderError(error); }
  const inspection = new Map<string, import('./pi/card-inspection').CardInspection>();
  type DisclosureKind = 'activity-disclosure' | 'nested-disclosure' | 'card-disclosure' | 'raw-disclosure' | 'output-disclosure';
  const parked = new Map<() => void, DisclosureKind>();
  function disclose(work: () => void, kind: DisclosureKind = 'card-disclosure') {
    if (signal.aborted) return;
    if (!view.active) { parked.set(work, kind); return; }
    view.guardRender(() => measureWork(host.performance, kind, work, true));
  }
  function cardDomHost() {
    return { ...media.cardDomHost(), lazy: true, report: reportCardError, disclose,
      inspection(key: string, create = false) {
        let memory = inspection.get(key);
        if (!memory && create) inspection.set(key, memory = {});
        return memory;
      } };
  }
  const outputFrames = new Set<number>();
  type RestoreOutput = ReturnType<typeof captureRetainedOutput>;
  const pendingOutputPositions = new Map<string, RestoreOutput>();
  let suspendedOutputPositions: Map<string, RestoreOutput> | undefined;
  const rendered = new Map<string, { node: HTMLElement; signature?: string; message?: DisplayMessage }>();
  const expanded = new Map<string, boolean>();
  const toolCards = new Map<string, HTMLDetailsElement>();
  const codemodeGroups = new CodemodeGroups(block => renderToolCard(block, `tool:${safeText(block.id)}`, true), true);
  const transcriptActivity = new TranscriptActivity(transcriptViewport, expanded, group => {
    disclose(() => {
      if (!group.details.isConnected) return;
      transcriptScroll.cancel();
      reconcileDisclosure(group);
      transcriptScroll.resize();
    }, 'activity-disclosure');
  }, key => rendered.get(key)?.node);
  const materialization = new TranscriptMaterialization(transcriptViewport, transcriptActivity,
    id => toolCards.get(`tool:${id}`)?.open ?? expanded.get(`tool:${id}`) ?? false);
  const toolDisclosure = new ToolDisclosureController(expanded, undefined, () => {
    transcriptScroll.request(transcriptScroll.capture());
  });
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  function safeText(value: unknown): string { return typeof value === "string" ? value : ""; }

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
      let renderer;
      try { renderer = host.cardRenderer?.(block); }
      catch (error) { reportCardError(error); renderer = defaultToolRenderer; }
      details = renderToolCardDom(document, block, toolDetail(key), renderer, reportCardError, cardDomHost());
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
    const source = card.open ? model.summary : undefined;
    if (group.source !== source) {
      group.source = source;
      group.summary.replaceChildren(...(source ? [renderMarkdown(source)] : []));
    }
    group.summary.hidden = !source;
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
      : type === "thinking" ? renderReasoningCard(document, expanded, `${messageKey}:thinking:${index}`, block.thinking, renderMarkdown, block.thinkingComplete === false, cardDomHost(), host.cardRenderers, block.source ?? host.cardSource)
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

  const messageOrigins = new WeakMap<HTMLElement, HTMLElement>();
  function renderMessageOrigin(node: HTMLElement, message: DisplayMessage): void {
    let label = messageOrigins.get(node);
    if (!message.originLabel) { label?.remove(); messageOrigins.delete(node); return; }
    if (!label) { label = element('div', 'message-origin'); messageOrigins.set(node, label); node.prepend(label); }
    if (label.textContent !== message.originLabel) label.textContent = message.originLabel;
  }
  messages.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-cancel-operation]') : null;
    if (button && view.active && !view.deletionLocked) {
      // WebKit doesn't necessarily focus a clicked button. Capture the
      // target before dispatch so removal restores the composer only if the
      // user hasn't subsequently moved focus elsewhere.
      button.focus({ preventScroll: true });
      host.postMessage({ type: 'cancelOperation', id: button.dataset.cancelOperation });
    }
  }, { signal: signal });
  function restoreOperationFocus(): void {
    if (view.active) view.focusComposer();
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
      article.append(renderParallelToolCard(document, message.parallelCluster, undefined, cardDomHost(), host.cardRenderers, host.cardSource));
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
      renderParallelToolCard(document, message.parallelCluster, details, cardDomHost(), host.cardRenderers, host.cardSource);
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
      if (toolCards.get(manualKey) !== details) return;
      toolDisclosure.manualToggle(manualKey);
      if (!view.active) return;
      transcriptScroll.cancel();
      if (details.open) revealExpandedCard(details);
    });
    const refreshChildren = () => {
      const id = key.slice(5);
      if (toolCards.get(key) !== details || !materialization.ownsTools(id)) return;
      const message = materialization.ownerMessage(id);
      if (message?.toolGroup) updateToolGroup(details, message);
      reconcileDisclosure(id);
    };
    details.addEventListener('toggle', () => {
      if (materialization.ownsTools(key.slice(5))) disclose(refreshChildren, 'nested-disclosure');
    });
    return details;
  }

  /** Manual disclosure is a local reveal, never an automatic bottom-follow request. */
  function revealExpandedCard(details: HTMLDetailsElement): void {
    const epoch = view.epoch;
    window.requestAnimationFrame(() => {
      if (epoch !== view.epoch || !view.active || !details.isConnected || !details.open) return;
      const viewport = transcriptViewport.getBoundingClientRect();
      const bounds = details.getBoundingClientRect();
      const margin = 12;
      if (bounds.bottom > viewport.bottom - margin) transcriptViewport.scrollTop += bounds.bottom - viewport.bottom + margin;
      else if (bounds.top < viewport.top + margin) transcriptViewport.scrollTop += bounds.top - viewport.top - margin;
    });
  }

  function recover(snapshot: State): void {
    // Recover from a broken incremental patch using the authoritative snapshot.
    for (const entry of rendered.values()) disposeMessageCards(entry.node);
    rendered.clear(); materialization.clear(); windowed.clear();
    queuedTurns.replaceChildren();
    messages.replaceChildren(queuedTurns);
    const follow = transcriptScroll.capture();
    const display = materialization.project(project(snapshot, follow), !!snapshot.busy, follow);
    for (const [index, message] of display.entries()) {
      const key = messageKey(message, index);
      try {
        const node = renderMessage(message);
        if (message.sticky) queuedTurns.append(node);
        else messages.insertBefore(node, queuedTurns);
        rendered.set(key, { node, message, signature: JSON.stringify(message) });
      }
      catch (messageError) {
        reportRenderError(messageError);
        const fallback = element("pre", "message error");
        fallback.textContent = `Unable to render this message. Raw content:\n${JSON.stringify(message.content, null, 2)}`;
        messages.insertBefore(fallback, queuedTurns);
        rendered.set(key, { node: fallback, message, signature: JSON.stringify(message) });
      }
    }
    placeTranscriptRows(display);
    windowed.settle(rendered);
    queuedTurns.hidden = queuedTurns.childElementCount === 0;
  }

  function placeTranscriptRows(display: readonly DisplayMessage[], change?: DisclosureChange): void {
    const hiddenChildren = change?.hiddenChildren ?? materialization.nestedTools.filter(row => !materialization.visible(row.key!));
    const placements = codemodeGroups.placements(display, rendered, hiddenChildren, change);
    const retained = new Set<HTMLDetailsElement>();
    const positions = new Map<HTMLElement, number>();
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
      if (focused?.isConnected && document.activeElement !== focused && view.active) focused.focus({ preventScroll: true });
    }
    const order = change ? change.entering.map(message => message.key!) : materialization.order;
    for (const item of order) {
      if (typeof item !== 'string') {
        retained.add(item.details); place(item.details, messages); continue;
      }
      const entry = rendered.get(item)!;
      const { node, message } = entry;
      const spacer = windowed.spacerBefore(item);
      if (spacer) place(spacer, messages);
      const parentId = message?.parentToolCallId;
      const owner = parentId && materialization.ownsTools(parentId) && toolCards.get(`tool:${parentId}`);
      const group = owner && toolGroups.get(owner);
      const report = message?.role === 'assistant' && Array.isArray(message.content) && message.content.some(block => block.type === 'text');
      const parent = group && (report ? group.reports : group.activity);
      place(node, placements.get(item) ?? (parent && !node.contains(parent) ? parent : undefined)
        ?? materialization.group(item)?.body ?? (message?.sticky ? queuedTurns : messages));
    }
    if (change) return;
    const trailing = windowed.spacerBefore();
    if (trailing) place(trailing, messages);
    for (const node of messages.querySelectorAll<HTMLDetailsElement>(':scope > .transcript-activity')) {
      if (!retained.has(node)) node.remove();
    }
  }

  function paint(state: State, rows?: readonly DisplayMessage[]): void {
    // Pull the plan synchronously, including during a batched shell activation.
    // Capture geometry before any status, composer or imperative card writes.
    const wasAtBottom = transcriptScroll.capture();
    if (materialization.structural(rows)) {
      const display = materialization.project(project(state, wasAtBottom), !!state.busy, wasAtBottom);
      reconcile(planTranscriptPaint(rendered, undefined, () => display), wasAtBottom, true, state);
      return;
    }
    const changes = materialization.patch(rows!, !!state.busy, wasAtBottom);
    const change = changes.length ? materialization.disclose(changes) : undefined;
    const dirty = rows!.filter(message => {
      if (materialization.visible(message.key!)) return true;
      codemodeGroups.childStatus(message);
      return false;
    });
    if (change) reconcileChange(change, wasAtBottom, dirty, state);
    else {
      // If a mounted entry unexpectedly disappeared, only authoritative
      // history can supply the replacement order. Never prune against a delta.
      const plan = planTranscriptPaint(rendered, dirty,
        () => materialization.project(project(state, wasAtBottom), !!state.busy, wasAtBottom));
      reconcile(plan, wasAtBottom, plan.full, state);
    }
  }

  function reconcileDisclosure(target: DisclosureTarget) {
    codemodeGroups.batch(() => reconcileChange(materialization.disclose([target]), transcriptScroll.capture()));
  }

  function reconcileChange(change: DisclosureChange, following: boolean, dirty: readonly DisplayMessage[] = [], state?: State) {
    const changed = new Map(change.entering.map(row => [row.key, row]));
    for (const row of dirty) changed.set(row.key, row);
    const plan = planTranscriptPaint(rendered, undefined, () => [...changed.values()], false);
    reconcile(plan, following, false, state, change);
  }

  function reconcile(plan: ReturnType<typeof planTranscriptPaint>, wasAtBottom: boolean, structural: boolean, state?: State,
    change?: DisclosureChange) {
    const { full, display, updates, affectedTools } = plan;
    const outputPositions = suspendedOutputPositions ?? new Map<string, RestoreOutput>();
    for (const key of affectedTools) {
      const card = toolCards.get(key);
      if (card && !outputPositions.has(key)) outputPositions.set(key,
        pendingOutputPositions.get(key) ?? captureRetainedOutput(card));
    }
    suspendedOutputPositions = undefined;
    if (state) view.commitSnapshot(state, structural);

    const removed = new Set<string>();
    function collectTools(root?: HTMLElement) {
      for (const card of root?.querySelectorAll<HTMLElement>('.tool-card[data-detail-key]') ?? []) {
        const key = card.dataset.detailKey!;
        if (toolCards.get(key) === card) removed.add(key);
      }
    }
    if (change) {
      for (const key of change.leaving) collectTools(rendered.get(key)?.node);
      for (const id of change.parents) {
        const parent = toolCards.get(`tool:${id}`);
        if (parent && !parent.open) collectTools(parent);
      }
    }
    for (const { key, message, signature } of updates) {
      let entry = rendered.get(key);
      if (entry && patchMessage(entry.node, message)) {
        entry.signature = signature; entry.message = message;
      } else {
        const node = measureWork(host.performance, 'transcript-mount', () => renderMessage(message));
        if (entry) { disposeMessageCards(entry.node); entry.node.replaceWith(node); }
        entry = { node, signature, message }; rendered.set(key, entry);
      }
    }
    if (full) {
      placeTranscriptRows(change?.entering ?? display, change);
      const nextKeys = change ? undefined : new Set(display.map(messageKey));
      for (const key of change?.leaving ?? rendered.keys()) {
        if (nextKeys?.has(key)) continue;
        const entry = rendered.get(key);
        if (!entry) continue;
        if (entry.node.querySelector('.operation-cancel') === document.activeElement) restoreOperationFocus();
        measureWork(host.performance, 'transcript-evict', () => {
          disposeMessageCards(entry.node); entry.node.remove(); rendered.delete(key);
        });
      }
      if (!change) {
        queuedTurns.hidden = queuedTurns.childElementCount === 0;
        if (queuedTurns.hidden) queuedTurns.remove();
        else if (messages.lastElementChild !== queuedTurns) messages.append(queuedTurns);
      }
      for (const key of change ? removed : toolCards.keys()) {
        const card = toolCards.get(key);
        if (!card || card.isConnected) continue;
        measureWork(host.performance, 'transcript-evict', () => {
          disposeToolCard(card); toolDisclosure.remove(key); toolCards.delete(key);
          pendingOutputPositions.delete(key);
        });
      }
      if (structural && windowed.settle(rendered)) transcriptScroll.preserveAnchor();
    }
    // One deferred batch for affected live outputs, not one callback per registry entry.
    const restore = new Map<string, () => void>();
    // New outputs are aligned once by revealOutput, including an explicitly
    // remembered zero. Only carry existing viewports across a live patch.
    for (const [key, position] of outputPositions) {
      const card = toolCards.get(key);
      if (!position || !card?.isConnected || !card.querySelector('.tool-output-streaming')) continue;
      pendingOutputPositions.set(key, position); restore.set(key, position);
    }
    if (restore.size) {
      const epoch = view.epoch;
      const frame = window.requestAnimationFrame(() => {
        outputFrames.delete(frame);
        if (epoch !== view.epoch || !view.active) return;
        for (const [key, position] of restore) {
          if (pendingOutputPositions.get(key) !== position) continue;
          position();
          pendingOutputPositions.delete(key);
        }
      });
      outputFrames.add(frame);
    }
    transcriptScroll.request(wasAtBottom);
    // Settle a changed virtual extent before paint and before the next gap
    // check. Ordinary streaming still coalesces through the deferred owner.
    if (structural && wasAtBottom && windowed.spacersChanged) transcriptScroll.flush();
  }

  function cancelFrames() {
    for (const frame of outputFrames) window.cancelAnimationFrame(frame);
    outputFrames.clear();
    pendingOutputPositions.clear();
  }

  function clear() {
    cancelFrames();
    suspendedOutputPositions = undefined;
    windowed.clear();
    media.clear();
    toolDisclosure.dispose();
    for (const entry of rendered.values()) disposeMessageCards(entry.node);
    rendered.clear();
    for (const card of toolCards.values()) disposeToolCard(card);
    toolCards.clear(); codemodeGroups.clear(); materialization.clear();
    expanded.clear(); inspection.clear(); parked.clear();
  }

  return {
    paint: (state: State, rows?: readonly DisplayMessage[]) => codemodeGroups.batch(() => paint(state, rows)),
    recover: (state: State) => codemodeGroups.batch(() => recover(state)), receiveCopyResult: media.receiveCopyResult, dispose: clear,
    reset() {
      clear();
      queuedTurns.replaceChildren();
      queuedTurns.hidden = true;
      messages.replaceChildren();
    },
    suspend() {
      windowed.suspend();
      media.suspend();
      // Capture inspection with real geometry, before the shell hides the root.
      suspendedOutputPositions = new Map(Array.from(toolCards, ([key, card]) => [key,
        pendingOutputPositions.get(key) ?? captureRetainedOutput(card)]));
      cancelFrames();
      transcriptScroll.setActive(false);
      toolDisclosure.setActive(false);
    },
    resume(hasPendingPaint: boolean, flush: () => void) {
      // A hide can interrupt an output-follow frame even without a newer snapshot.
      if (!hasPendingPaint && suspendedOutputPositions) for (const restore of suspendedOutputPositions.values()) restore?.();
      transcriptScroll.prepareReveal();
      flush();
      // Replay only intent, after the latest snapshot has replaced stale data.
      const deferred = [...parked]; parked.clear();
      for (const [work, kind] of deferred) disclose(work, kind);
      media.resume();
      suspendedOutputPositions = undefined;
      transcriptScroll.setActive(true);
      toolDisclosure.setActive(true);
    },
  };
}
