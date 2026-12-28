import { TranscriptWindow } from './transcript-window';
import { measureWork } from './performance-diagnostics';
import { retiredCard } from './extension-card-registry';
import { reconcileContentBlock } from "./pi/content-dom";
import { createToolDetails, renderToolCard as renderToolCardDom, updateToolCard, toolCardIsBusy } from "./pi/tool-card";
import { defaultToolRenderer } from './pi/card-plugins/tool';
import { createCardSummary } from './pi/card-shell';
import { ToolDisclosureController } from "./pi/tool-disclosure";
import { toolMessageBlock } from "./pi/tool-call";
import { TranscriptMaterialization, type RenderPlan } from './transcript-materialization';
import { mountCodemode } from "./pi/codemode-groups";
import { mountActivity } from './transcript-activity';
import { contentSignature } from './transcript-paint';
import { TranscriptIndex, type Activity, type Root, type Row } from './transcript-index';
import { materializationStats } from './transcript-card-stats';
import { TranscriptMounts } from './transcript-mounts';
import { CardViewports, inspecting } from './pi/card-inspection';
import { disposeParallelCard } from './pi/parallel-card';
import { createCustomMessageCard } from './custom-message-card';
import { renderReasoningCard, updateReasoningCard, disposeReasoningCard } from "./pi/reasoning-card";
import { isEmptyAssistantMessage, transcriptRolePresentation } from "./pi/transcript-presentation";
import { renderOperationCard } from './operation-card';
import { renderParallelToolCard } from "./pi/tool-progress";
import { customizationUserText } from './customization-message';
import { createTranscriptMedia, type MediaHost, type MediaSurface } from './transcript-media';
import type { ConversationViewHost, ConversationViewState as State, RenderMessage as DisplayMessage, RenderBlock as ContentBlock } from './conversation-view-host';

type RendererHost = MediaHost & Pick<ConversationViewHost, 'interaction' | 'performance' | 'transcriptTurns' | 'cardSource' | 'cardRenderers' | 'cardRenderer' | 'customMessageRenderer'>;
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
  let index: TranscriptIndex | undefined;
  let windowDirty = true;
  let populated = false, resuming = false;
  const windowed = new TranscriptWindow(transcriptViewport, messages, signal, () => view.active, invalidateWindow, host.performance);
  function invalidateWindow() { windowDirty = true; view.repaint(); }
  const media = createTranscriptMedia(host, view);
  const { renderMarkdown, renderAssistantMarkdown, disposeAssistantPreviews, renderImage, renderResponseAction } = media;
  function reportCardError(error: unknown) { if (error !== retiredCard) reportRenderError(error); }
  const ports = new CardViewports(window);
  const expanded = new Map<string, boolean>();
  const automatic = new Set<string>();
  const manualGroups = new Map<string, boolean>();
  const held = new Set<string>();
  const mounts = new TranscriptMounts(disposeMessageCards, key => {
    toolDisclosure.remove(key); automatic.delete(key);
  });
  const { rows: rendered, tools: toolCards, groups } = mounts;
  const code = new WeakMap<HTMLDetailsElement, ReturnType<typeof mountCodemode>>();
  const activityOpen = (group: Activity) => manualGroups.get(group.key) ?? (group.live || held.has(group.key));
  const materialization = new TranscriptMaterialization({
    activity: activityOpen,
    tool: id => expanded.get('tool:' + id) ?? automatic.has('tool:' + id),
  });
  materializationStats.set(transcriptViewport, materialization);

  type DisclosureKind = 'activity-disclosure' | 'nested-disclosure' | 'card-disclosure' | 'raw-disclosure' | 'output-disclosure';
  const parked = new Map<() => void, DisclosureKind>();
  function disclose(work: () => void, kind: DisclosureKind = 'card-disclosure') {
    if (signal.aborted) return;
    if (!view.active) { parked.set(work, kind); return; }
    view.guardRender(() => measureWork(host.performance, kind, work, true));
  }
  function cardDomHost() {
    const generation = mounts.generation;
    return { ...media.cardDomHost(), lazy: true, report: reportCardError, ports, inspection: ports.lookup,
      disclose(work: () => void, kind?: DisclosureKind) {
        if (mounts.generation === generation) disclose(work, kind);
      } };
  }
  const toolDisclosure = new ToolDisclosureController(expanded, undefined, () => {
    transcriptScroll.request(transcriptScroll.capture());
  }, details => protectsReader(details));

  function protectsReader(details: HTMLDetailsElement) {
    if (inspecting(details, ports)) return true;
    for (const child of details.querySelectorAll<HTMLDetailsElement>('details[open][data-detail-key]')) {
      if (expanded.get(child.dataset.detailKey!) && !child.parentElement?.closest('details:not([open])')) return true;
    }
    if (!transcriptScroll.capture() && details.isConnected && details.open) {
      const box = details.getBoundingClientRect();
      if (box.height > 0 && box.top < transcriptViewport.getBoundingClientRect().bottom) return true;
    }
    return false;
  }
  function updateHold(group: Activity) {
    const previous = groups.get(group.key)?.details;
    if (group.live || manualGroups.has(group.key)) held.delete(group.key);
    else if (previous?.open && protectsReader(previous)) held.add(group.key);
    else if (!previous && group.children.some(row => {
      const node = rendered.get(row.key)?.node;
      return node && (inspecting(node, ports) || row.shape.id && expanded.get('tool:' + row.shape.id));
    })) held.add(group.key);
    else held.delete(group.key);
  }
  let reconsiderFrame: number | undefined;
  function reconsider() {
    if (!view.active || reconsiderFrame !== undefined || (!held.size && !toolDisclosure.hasHeld)) return;
    reconsiderFrame = window.requestAnimationFrame(() => {
      reconsiderFrame = undefined;
      if (!view.active || signal.aborted) return;
      toolDisclosure.reconsider();
      for (const key of [...held]) {
        const group = index?.groups.get(key);
        if (!group || !groups.has(key)) { held.delete(key); continue; }
        updateHold(group);
        if (!held.has(key)) disclose(() => reconcileDisclosure(group), 'activity-disclosure');
      }
    });
  }
  for (const event of ['focusin', 'focusout', 'scroll', 'toggle']) transcriptViewport.addEventListener(event, reconsider, { capture: true, signal });
  document.addEventListener('selectionchange', reconsider, { signal });

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  function safeText(value: unknown): string { return typeof value === "string" ? value : ""; }

  function owningToolSource(block: ContentBlock): ContentBlock {
    return !block.source && host.cardSource ? { ...block, source: host.cardSource } : block;
  }
  function renderToolCard(block: ContentBlock, detailKey: string): HTMLDetailsElement {
    block = owningToolSource(block);
    // Identity belongs to the invocation, not its current message/placement.
    const key = mounts.toolKey(safeText(block.id), detailKey);
    let details = toolCards.get(key);
    if (details) updateToolCard(document, details, block);
    else {
      let renderer;
      try { renderer = host.cardRenderer?.(block); }
      catch (error) { reportCardError(error); renderer = defaultToolRenderer; }
      details = toolDetail(key);
      toolCards.set(key, details);
      renderToolCardDom(document, block, details, renderer, reportCardError, cardDomHost());
    }
    applyToolDetailsLifecycle(details, block);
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
    mounts.provisional(article);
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
        const card = createCustomMessageCard(document, renderer, cardDomHost(), 'custom:' + message.key);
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
        ? (updateToolCard(document, previous, block), previous.classList.remove('codemode-recorded-call'), applyToolDetailsLifecycle(previous, block), previous)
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
    mounts.claim(details.dataset.detailKey!);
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
    }, () => toolCards.get(key) === details);
    const refreshChildren = () => {
      const id = key.slice(5);
      if (toolCards.get(key) !== details) return;
      if (details.open) automatic.add(key); else automatic.delete(key);
      const row = index?.owners.get(id);
      if (!row) return;
      if (row.message.toolGroup) updateToolGroup(details, row.message);
      reconcileDisclosure(row);
    };
    details.addEventListener('toggle', () => {
      if (index?.owners.has(key.slice(5))) disclose(refreshChildren, 'nested-disclosure');
    });
    return details;
  }

  /** Manual disclosure is a local reveal, never an automatic bottom-follow request. */
  function revealExpandedCard(details: HTMLDetailsElement): void {
    const epoch = view.epoch, generation = mounts.generation;
    window.requestAnimationFrame(() => {
      if (generation !== mounts.generation || epoch !== view.epoch || !view.active || !details.isConnected || !details.open) return;
      const viewport = transcriptViewport.getBoundingClientRect();
      const bounds = details.getBoundingClientRect();
      const margin = 12;
      if (bounds.bottom > viewport.bottom - margin) transcriptViewport.scrollTop += bounds.bottom - viewport.bottom + margin;
      else if (bounds.top < viewport.top + margin) transcriptViewport.scrollTop += bounds.top - viewport.top - margin;
    });
  }

  // Retained callbacks must not close over an old Activity and its turn graph.
  function createActivity(key: string) {
    const created = mountActivity(document, open => {
      if (groups.get(key) !== created) return;
      manualGroups.set(key, open); held.delete(key);
      disclose(() => {
        const current = index?.groups.get(key);
        if (!current || groups.get(key) !== created) return;
        transcriptScroll.cancel(); reconcileDisclosure(current); transcriptScroll.resize();
      }, 'activity-disclosure');
    });
    groups.set(key, created);
    return created;
  }

  const activityAnchors = new WeakMap<HTMLElement, string>();
  function groupView(group: Activity) {
    const mounted = groups.get(group.key) ?? createActivity(group.key);
    if (group.children[0]) activityAnchors.set(mounted.details, group.children[0].key);
    mounted.present(group, activityOpen(group));
  }

  function reconcileDisclosure(target: Root) {
    if (!materialization.has(target)) return;
    commit(materialization.disclose(target), transcriptScroll.capture(), false);
  }

  function toolFor(row: Row) {
    const tool = toolCards.get('tool:' + row.shape.id);
    if (!tool) throw new Error('Missing mounted invocation for transcript owner');
    return tool;
  }

  function destination(row: Row): HTMLElement {
    const dest = row.destination;
    switch (dest.slot) {
      case 'root': return messages;
      case 'queue': return queuedTurns;
      case 'activity': return groups.get(dest.owner.key)!.body;
      case 'calls': return code.get(toolFor(dest.owner))!.children;
      case 'reports': return toolGroups.get(toolFor(dest.owner))!.reports;
      case 'work': return toolGroups.get(toolFor(dest.owner))!.activity;
    }
  }

  function applyRow(row: Row, structural: boolean) {
    const { key, message } = row;
    const prior = rendered.get(key);
    if (prior?.message === message && (!row.toolKey || prior.tools.has(row.toolKey))) return;
    const signature = structural ? contentSignature(message) : undefined;
    if (prior && signature !== undefined && prior.signature === signature) { prior.message = message; return; }
    mounts.begin(row);
    // Capability changes retire the obsolete composition, not the invocation's
    // unrelated siblings. Reparent retained descendants during ordered placement.
    // Standalone and embedded envelopes can represent the same invocation.
    // An envelope swap replaces its article but adopts the existing shell.
    const replace = prior && (prior.owner !== row.shape.owner || row.toolKey && !prior.tools.has(row.toolKey));
    if (replace) for (const tool of prior.tools) mounts.releaseTool(tool);
    const node = prior && !replace && patchMessage(prior.node, message) ? prior.node
      : measureWork(host.performance, 'transcript-mount', () => renderMessage(message));
    mounts.publish(row, node, signature);
    if (row.toolKey) toolCards.get(row.toolKey)?.classList.toggle('codemode-recorded-call', row.recorded);
  }

  function commit(plan: RenderPlan, following: boolean, structural: boolean, state?: State) {
    if (state) measureWork(host.performance, 'transcript-commit', () => view.commitSnapshot(state, structural));
    if (plan.summaries.size) measureWork(host.performance, 'transcript-summaries', () => {
      for (const group of plan.summaries) groupView(group);
    });
    if (plan.enter.length || plan.update.size || plan.progress.size) measureWork(host.performance, 'transcript-build', () => {
      for (const row of plan.enter) applyRow(row, structural);
      for (const row of plan.update) applyRow(row, structural);
      for (const row of plan.progress) {
        const card = toolFor(row);
        let slot = code.get(card);
        if (!slot) { slot = mountCodemode(card); code.set(card, slot); }
        slot.update(row);
      }
    });
    const anchors = new Map<string, HTMLElement>();
    if (plan.place.length || plan.layout) measureWork(host.performance, 'transcript-place', () => {
      const positions = new Map<HTMLElement, number>();
      function place(node: HTMLElement, parent: HTMLElement) {
        const at = positions.get(parent) ?? 0;
        positions.set(parent, at + 1);
        const current = parent.children.item(at);
        if (current === node) return;
        const focused = node.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
        const before = current || (parent === messages && queuedTurns.parentElement === messages ? queuedTurns : null);
        const move = (parent as HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void }).moveBefore;
        if (move && node.isConnected && parent.isConnected) move.call(parent, node, before);
        else parent.insertBefore(node, before);
        if (focused?.isConnected && document.activeElement !== focused && view.active) focused.focus({ preventScroll: true });
      }
      for (const item of plan.place) {
        const node = item.kind === 'activity' ? groups.get(item.key)!.details : rendered.get(item.key)!.node;
        const parent = item.kind === 'activity' ? messages : destination(item);
        if (parent === messages) {
          if (!plan.layout) throw new Error('Local disclosure cannot place a root');
          const turn = item.kind === 'activity' ? item.children[0].turn : item.turn;
          if (turn && !anchors.has(turn.key)) {
            const spacer = windowed.spacerBefore(turn.key);
            if (spacer) place(spacer, messages);
            anchors.set(turn.key, node);
          }
        }
        place(node, parent);
      }
      if (plan.layout) {
        const trailing = windowed.spacerBefore();
        if (trailing) place(trailing, messages);
      }
    });
    for (const item of plan.retire) {
      if (item.kind === 'row' && rendered.get(item.key)?.node.querySelector('.operation-cancel') === document.activeElement) restoreOperationFocus();
      measureWork(host.performance, 'transcript-evict', () => mounts.retire(item));
    }
    mounts.finish();
    measureWork(host.performance, 'transcript-settle', () => {
      if (plan.layout) {
        queuedTurns.hidden = queuedTurns.childElementCount === 0;
        if (queuedTurns.hidden) queuedTurns.remove();
        else if (messages.lastElementChild !== queuedTurns) messages.append(queuedTurns);
        if (windowed.settle(anchors)) transcriptScroll.preserveAnchor();
      }
      transcriptScroll.request(following);
      if (plan.layout && following && windowed.spacersChanged) transcriptScroll.flush();
    });
  }

  function paint(state: State, delta?: readonly DisplayMessage[]) {
    const first = !populated;
    const before = index?.rows.size ?? 0;
    const interval = host.performance?.start?.();
    if (first) host.performance?.flushWork?.();
    measureWork(host.performance, 'transcript-paint', () => paintRows(state, delta), view.active);
    if (!index || index.rows.size <= index.queue.length) return;
    populated = true;
    // First population already runs in the paint frame. If it was following,
    // settle its pending bottom write before pixels can show the top of history.
    if (first) transcriptScroll.flush();
    if (first || index.rows.size - before >= 32) {
      // Keep the population's work separate from subsequent status/stream paints.
      host.performance?.flushWork?.();
      interval?.(first ? resuming ? 'history-reveal' : 'history-populate' : 'history-bulk', index.rows.size);
    }
  }

  let historyPrepend: number | undefined;
  function paintRows(state: State, delta?: readonly DisplayMessage[]) {
    const prepended = state.historyPrepend !== undefined && state.historyPrepend !== historyPrepend;
    const following = measureWork(host.performance, 'transcript-capture', () => transcriptScroll.capture());
    // A partial oldest turn can gain its user row and change turn identity.
    // Keep a retained visible root as a fallback to the normal turn anchor.
    const pane = prepended && !following ? transcriptViewport.getBoundingClientRect() : undefined;
    const savedAnchors: { node: HTMLElement; top: number }[] = [];
    if (pane) for (const child of messages.children) {
      if (!(child instanceof HTMLElement) || child === queuedTurns || child.classList.contains('transcript-spacer')) continue;
      const bounds = child.getBoundingClientRect();
      if (bounds.bottom > pane.top && bounds.top < pane.bottom && bounds.height) savedAnchors.push({ node: child, top: bounds.top });
      if (bounds.top >= pane.bottom && savedAnchors.length) break;
    }
    const existing = index;
    const changed = delta && existing && measureWork(host.performance, 'transcript-patch', () => existing.patch(delta, !!state.busy));
    if (!changed || !index) {
      const prior = index;
      const history = measureWork(host.performance, 'history-project', () => projectHistory(state));
      index = measureWork(host.performance, 'transcript-index', () => new TranscriptIndex(history, !!state.busy, host.cardSource, prior));
      // Prune only on authoritative removal, never on a window cut.
      if (prior) for (const key of prior.invocationKeys) if (!index.invocationKeys.has(key)) {
        expanded.delete(key); ports.records.delete(key);
      }
      for (const key of manualGroups.keys()) if (!index.rows.has(key)) manualGroups.delete(key);
      for (const key of held) if (!index.groups.has(key)) held.delete(key);
      for (const group of index.groups.values()) updateHold(group);
    } else for (const group of changed.summaries) updateHold(group);
    let plan: RenderPlan | undefined;
    const limit = host.transcriptTurns?.() ?? 100;
    if (!changed || windowDirty || changed.window && limit > 0 && index.turns.length > limit) {
      windowDirty = false;
      const current = index;
      const selected = measureWork(host.performance, 'transcript-window', () => windowed.select(current.turns, limit, following, !!state.busy, prepended));
      plan = measureWork(host.performance, 'transcript-plan', () => materialization.project(current, selected));
    }
    if (changed) plan = measureWork(host.performance, 'transcript-plan', () => materialization.patch(changed, plan));
    commit(plan!, following, !changed, state);
    if (pane && transcriptViewport.clientHeight) {
      const settle = (node: HTMLElement | undefined, top: number) => {
        if (!node || !messages.contains(node)) return false;
        const after = node.getBoundingClientRect();
        if (!after.height) return false;
        const scale = pane.height / transcriptViewport.clientHeight || 1;
        transcriptViewport.scrollTop += (after.top - top) / scale;
        transcriptScroll.preserveAnchor();
        return true;
      };
      // Prefer an unchanged visible node. If the entire visible region was a
      // regrouped Activity card, fall back to its surviving logical member.
      if (!savedAnchors.some(({ node, top }) => settle(node, top))) {
        for (const { node, top } of savedAnchors) {
          const member = activityAnchors.get(node);
          const destination = member ? index.rows.get(member)?.destination : undefined;
          if (destination?.slot === 'activity' && settle(groups.get(destination.owner.key)?.details, top)) break;
        }
      }
    }
    historyPrepend = state.historyPrepend;
  }

  /** Exactly one generation teardown for recovery, reset and permanent disposal. */
  function retire(reset: boolean) {
    if (reconsiderFrame !== undefined) window.cancelAnimationFrame(reconsiderFrame);
    reconsiderFrame = undefined;
    parked.clear(); toolDisclosure.dispose(); held.clear(); automatic.clear();
    mounts.clear(); ports.clear(reset); media.clear(); materialization.clear(); windowed.clear();
    queuedTurns.replaceChildren(); queuedTurns.hidden = true; messages.replaceChildren();
    windowDirty = true;
    if (reset) { populated = false; index = undefined; historyPrepend = undefined; expanded.clear(); manualGroups.clear(); }
  }

  function recover(state: State) {
    const follow = transcriptScroll.capture(), top = transcriptViewport.scrollTop;
    retire(false);
    try {
      paint(state);
      if (follow) transcriptScroll.scrollToBottom();
      else { transcriptScroll.cancel(); transcriptViewport.scrollTop = top; }
    } catch (error) {
      retire(false);
      const fallback = element('pre', 'message error');
      fallback.textContent = 'Transcript unavailable. Retry by reloading the session.';
      messages.append(fallback); throw error;
    }
  }

  return {
    paint, recover, receiveCopyResult: media.receiveCopyResult, invalidateWindow,
    reset() { retire(true); },
    dispose() { retire(true); materializationStats.delete(transcriptViewport); },
    suspend() {
      windowed.suspend(); media.suspend(); ports.suspend();
      transcriptScroll.setActive(false); toolDisclosure.setActive(false);
    },
    resume(flush: () => void) {
      const warm = populated ? host.performance?.start?.() : undefined;
      resuming = true;
      try {
        transcriptScroll.prepareReveal(); ports.resume(); flush();
        const deferred = [...parked]; parked.clear();
        for (const [work, kind] of deferred) disclose(work, kind);
        media.resume(); ports.settle();
        transcriptScroll.setActive(true); toolDisclosure.setActive(true); reconsider();
      } finally {
        resuming = false;
        warm?.('warm-reveal', index?.rows.size);
      }
    },
  };
}
