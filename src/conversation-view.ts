import { measureWork } from './performance-diagnostics';
import { hasTranscriptSelection } from './app/composer-focus';
import { showModalOverlay, closeModalOverlay } from "./modal-motion";
import { navigateDialogActions } from "./dialog-actions";
import { ConfigurationTranscript } from './configuration-transcript';
import { batch, createMemo, createRenderEffect, createRoot, createSignal, on, onCleanup, untrack } from 'solid-js';
import { mountAttachments } from './composer-attachments';
import { bindConversationStatus } from './conversation-status';
import { installSlashCompletion } from "./pi/slash-completion";
import { findCommand, invocableSkillCommands, parseCommand, type CommandCatalog, type SkillPreviewOutcome } from './session-commands';
import { nimrodExtensionMessage } from './customization-message';
import { NIMROD_EXTENSION_COMMAND, nimrodExtensionAvailable, nimrodExtensionRequest, withNimrodExtensionSkill } from './nimrod-extension-skill';

import { createTranscriptRenderer } from './transcript-renderer';
import { clearDraft, ComposerState, recoverClearedQueue, restoreRecoveredQueueItem, SubmissionMode, updateDraft } from "./pi/composer-state";
import { renderPrimaryAction, resizeComposer } from "./pi/composer-dom";
import { installComposerHints, newlineHint } from "./composer-hints";
import { persistWebviewState, restoreComposerState } from "./pi/webview-state";
import { DEFAULT_SEND_AUTO_FOLLOW, TranscriptScroll } from "./pi/transcript-scroll";
import { SteeringTranscript } from "./pi/steering-transcript";
import { clipboardImages, droppedImage, fitPastedImage, imageContent, validateAttachments, type ImageContent } from './image-attachments';
import { pastedImageBudget, validateImageSelection, validateMessageImages } from './session-message-input';

import type { ConversationViewHost, ConversationView, NativeImageDrop, ConversationViewState as State, RenderMessage as DisplayMessage, ConversationViewMessage } from './conversation-view-host';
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
  const { AbortController, HTMLElement } = window;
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
  onCleanup(() => host.attachments?.dispose?.());
  const messages = required("messages");
  const transcriptViewport = required("transcript-viewport");
  const earlierHistory = document.createElement('div');
  earlierHistory.className = 'transcript-history-edge';
  earlierHistory.setAttribute('role', 'status');
  earlierHistory.hidden = true;
  messages.before(earlierHistory);
  // One sticky stack keeps multiple queued turns from covering one another.
  const queuedTurns = document.createElement('div');
  queuedTurns.className = 'queued-turns';
  queuedTurns.hidden = true;
  messages.append(queuedTurns);
  const prompt = required<HTMLTextAreaElement>("prompt");
  const send = required<HTMLButtonElement>("send");
  // The retained session surface moves with custom workspace layouts.
  const dropArea = root.nodeType === 9 ? document.body : root as HTMLElement;
  dropArea.classList.add('conversation-drop-surface');
  onCleanup(() => { clearImageDrop(); dropArea.classList.remove('conversation-drop-surface'); });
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
  let receivedRevision: number | undefined, committedRevision: number | undefined;
  let pendingBase: number | undefined;
  let pendingFull = true;
  const pendingRows = new Map<string, DisplayMessage>();
  let lastCommands: unknown;
  let presentationEpoch = 0;
  const [paintRequested, requestPaint] = createSignal(false);
  let composerResizeFrame: number | undefined;
  let steeringTranscript = new SteeringTranscript();
  let configurationTranscript = new ConfigurationTranscript();
  const transcriptScroll = new TranscriptScroll(window, transcriptViewport, host.performance);
  const transcript = createTranscriptRenderer(host, {
    messages, transcriptViewport, queuedTurns, transcriptScroll, signal: listeners.signal,
    get active() { return active && !disposed; },
    get deletionLocked() { return deletionLocked; },
    get epoch() { return presentationEpoch; },
    focusComposer: () => prompt.focus({ preventScroll: true }),
    reportRenderError, projectHistory, commitSnapshot, guardRender,
    repaint: () => queueRender(latestState(), []),
  });
  const updateMotion = () => messages.classList.toggle('transcript-motion-paused', !active || document.hidden);
  document.addEventListener('visibilitychange', updateMotion, { signal: listeners.signal });
  updateMotion();
  const resizeTranscript = () => transcriptScroll.resize();
  const transcriptResizeObserver = "ResizeObserver" in window ? new window.ResizeObserver(entries => {
    measureWork(host.performance, 'viewport-observer', () => {
      const height = entries[0]?.contentRect.height;
      // Bound to the actual pane, not the window (composer growth and zoom matter).
      if (height && height > 0) {
        const maxHeight = `${height * 0.4}px`;
        if (queuedTurns.style.maxHeight !== maxHeight) queuedTurns.style.maxHeight = maxHeight;
      }
      resizeTranscript();
    }, active);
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
  }
  function releaseResources(): void {
    cancelPresentationFrames();
    cancelHistoryEdge();
    pendingState = undefined; pendingRows.clear();
    typographyOutputs.clear();
    if (composerResizeFrame !== undefined) window.cancelAnimationFrame(composerResizeFrame);
    composerGeneration++;
    slashCompletion.dispose();
    transcript.dispose();
    transcriptScroll.dispose();
    transcriptResizeObserver?.disconnect();
  }
  window.addEventListener("unload", dispose, { once: true, signal: listeners.signal });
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
  const slashCompletion = installSlashCompletion(prompt, required("slash-suggestions"),
    text => updateComposer(updateDraft(composer, text)), host.commands ? () => [] : host.interaction.commands, host.autocompleteAccept);
  let commandSource: CommandCatalog | undefined, skillCatalog: CommandCatalog | undefined;
  const composerSkills = () => {
    const catalog = host.commands?.catalog();
    if (catalog !== commandSource) {
      commandSource = catalog;
      skillCatalog = catalog && { ...catalog, commands: invocableSkillCommands(catalog) };
    }
    return skillCatalog;
  };
  const hasExtensionSkill = () => !!host.extensionSkillBrief && nimrodExtensionAvailable(host.commands?.catalog());
  const composerCatalog = () => {
    const catalog = composerSkills();
    return catalog && hasExtensionSkill() ? withNimrodExtensionSkill(catalog) : catalog;
  };
  if (host.commands) slashCompletion.setCatalog(composerCatalog());
  else slashCompletion.refresh();
  onCleanup(releaseResources);

  // The native textarea remains the IME/selection owner. Draft keystrokes do
  // not publish a snapshot or invalidate any of the presentation bindings.
  const [snapshot, setSnapshot] = createSignal<State | undefined>(undefined, { equals: false });
  // Commands may need either the last committed UI or the newest queued
  // snapshot. Never mirror the painted state in another mutable variable.
  const initial: State = {};
  const paintedState = () => untrack(snapshot) ?? initial;
  const latestState = () => pendingState ?? paintedState();
  let loadingOlder = false;
  let historyEdgeFrame: number | undefined;
  let edgeTop = 0, edgeMax = 0;
  function settleHistoryEdge(): void {
    edgeMax = Math.max(0, transcriptViewport.scrollHeight - transcriptViewport.clientHeight);
    edgeTop = Math.min(edgeMax, Math.max(0, transcriptViewport.scrollTop));
  }
  function cancelHistoryEdge(): void {
    if (historyEdgeFrame !== undefined) window.cancelAnimationFrame(historyEdgeFrame);
    historyEdgeFrame = undefined;
  }
  function showOlderHistory(state: State): void {
    const status = host.loadOlderHistory && state.olderHistory;
    earlierHistory.hidden = !status;
    const label = status && (loadingOlder || status === 'loading') ? 'Loading earlier history…' : '';
    if (earlierHistory.textContent !== label) earlierHistory.textContent = label;
  }
  function queueHistoryEdge(): void {
    if (!active || disposed || deletionLocked || loadingOlder || historyEdgeFrame !== undefined || latestState().sessionUnavailable || latestState().olderHistory !== 'available' || !host.loadOlderHistory) return;
    historyEdgeFrame = window.requestAnimationFrame(() => {
      historyEdgeFrame = undefined;
      const height = transcriptViewport.clientHeight;
      if (!active || disposed || deletionLocked || loadingOlder || latestState().sessionUnavailable || latestState().olderHistory !== 'available' || !height ||
          transcriptViewport.scrollTop > Math.min(240, height / 3) || !host.loadOlderHistory) return;
      const owner = userTextLifetime;
      loadingOlder = true;
      transcriptScroll.cancel();
      showOlderHistory(latestState());
      void host.loadOlderHistory().catch(error => {
        if (!disposed && owner === userTextLifetime) host.reportNotice?.({ id: 'older-transcript-history', operation: 'Load earlier history', message: 'Earlier history could not be loaded. Scroll up again to retry.', details: String(error) });
      }).finally(() => {
        if (disposed || owner !== userTextLifetime) return;
        loadingOlder = false;
        if (active) showOlderHistory(paintedState());
      });
    });
  }
  const edgeListener = { passive: true, signal: listeners.signal } as const;
  transcriptViewport.addEventListener('scroll', () => {
    if (!active || !host.loadOlderHistory || !latestState().olderHistory) return;
    const top = edgeTop, max = edgeMax;
    settleHistoryEdge();
    // Ignore layout clamps, reveals and our own anchor settlement.
    if (edgeMax === max && edgeTop < top - 1) queueHistoryEdge();
  }, edgeListener);
  function nestedOwnsUp(target: EventTarget | null): boolean {
    let node = target instanceof HTMLElement ? target : undefined;
    while (node && node !== transcriptViewport) {
      if (node.scrollTop > 1 && /auto|scroll/.test(window.getComputedStyle(node).overflowY)) return true;
      node = node.parentElement ?? undefined;
    }
    return false;
  }
  transcriptViewport.addEventListener('wheel', event => {
    if (event.deltaY < -Math.abs(event.deltaX) && !nestedOwnsUp(event.target)) queueHistoryEdge();
  }, edgeListener);
  transcriptViewport.addEventListener('keydown', event => {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if ((['ArrowUp', 'PageUp', 'Home'].includes(event.key) || event.key === ' ' && event.shiftKey) && !nestedOwnsUp(target)) queueHistoryEdge();
  }, edgeListener);
  let touch: { x: number; y: number } | undefined;
  function touchPoint(event: TouchEvent) {
    const point = event.touches[0]; return point ? { x: point.clientX, y: point.clientY } : undefined;
  }
  transcriptViewport.addEventListener('touchstart', event => { touch = touchPoint(event); }, edgeListener);
  transcriptViewport.addEventListener('touchmove', event => {
    const previous = touch; touch = touchPoint(event);
    if (previous && touch && touch.y - previous.y > Math.abs(touch.x - previous.x) && !nestedOwnsUp(event.target)) queueHistoryEdge();
  }, edgeListener);
  if (host.onTranscriptTurnsChanged) onCleanup(host.onTranscriptTurnsChanged(transcript.invalidateWindow));
  const [recovered, setRecovered] = createSignal(composer.recovered);
  const [attachments, setAttachments] = createSignal(composer.attachments);
  const [lastError, setLastError] = createSignal(composer.lastError);
  const [preparing, setPreparing] = createSignal(0);
  const preparingImages = createMemo(() => preparing() > 0);
  const [deletionLock, setDeletionLock] = createSignal(false);
  const { busy, unavailable, controlsNode, queueActivity, sessionMetrics } =
    bindConversationStatus(required, snapshot, recovered, host.interaction.label);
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
    () => host.interaction.composer(paintedState()),
  ));
  const stopLabel = createMemo(() => policy().stopLabel);

  createRenderEffect(() => {
    const locked = readOnly();
    if (prompt.readOnly === locked) return;
    prompt.readOnly = locked;
    if (locked) clearImageDrop();
    keyboardHints.reset();
    untrack(() => slashCompletion.refresh());
  });
  createRenderEffect(() => { prompt.setAttribute('aria-busy', String(inputLocked())); });
  createRenderEffect(() => renderPrimaryAction(send, {
    mainBusy: busy(), stopLabel: stopLabel(), preparing: preparingImages(), sessionUnavailable: unavailable(), inputLocked: inputLocked(),
  }));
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

  mountAttachments(required('composer'), host, {
    images: attachments, preparing: preparingImages, readOnly, disposed: () => disposed,
    remove(id) {
      updateComposer({ ...composer, attachments: composer.attachments?.filter(item => item.id !== id) });
      if (active && !document.querySelector('dialog[open]')) prompt.focus({ preventScroll: true });
    },
  });

  function post(type: string, extra: Record<string, unknown> = {}): void { host.postMessage({ type, ...extra }); }
  function required<T extends HTMLElement = HTMLElement>(id: string): T {
    const node = root.querySelector(`[data-pi-id="${id}"], #${id}`);
    if (!node) throw new Error(`Missing #${id}`);
    return node as T;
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
    const scheduled = host.performance?.start?.();
    const frame = window.requestAnimationFrame(() => {
      if (epoch !== presentationEpoch || disposed) return;
      if (pendingFull) scheduled?.('render-wait');
      requestPaint(false);
      flushRender();
    });
    onCleanup(() => window.cancelAnimationFrame(frame));
  });

  function projectHistory(state: State) {
    const history = state.messages;
    return configurationTranscript.project(steeringTranscript.project(Array.isArray(history) ? history : []));
  }

  function queueRender(state: State, rows?: readonly DisplayMessage[]): void {
    const operations = configurationTranscript.sync(state.configurationOperations, () => steeringTranscript.project(state.messages || []));
    if (operations.structural) rows = undefined;
    else if (rows && operations.rows.length) rows = [...rows, ...operations.rows];
    if (!pendingState) pendingBase = committedRevision;
    pendingState = state;
    if (!rows) { pendingFull = true; pendingRows.clear(); }
    else if (!pendingFull) for (const row of rows) {
      const projected = steeringTranscript.projectRow(row);
      pendingRows.set(safeText(projected.key), projected);
    }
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
    const revision = receivedRevision;
    const rows = pendingFull || pendingBase !== committedRevision ? undefined : [...pendingRows.values()];
    pendingState = undefined; pendingRows.clear(); pendingFull = false;
    guardRender(() => {
      render(snapshot, rows);
      committedRevision = revision;
    }, snapshot);
  }

  // Native disclosure callbacks run outside the scheduled paint. They must
  // have the same containment and authoritative recovery as snapshot work.
  function guardRender(work: () => void, snapshot?: State): void {
    if (!active || disposed) return;
    try { untrack(work); }
    catch (error) {
      reportRenderError(error);
      pendingFull = true;
      // Projection aliases and local operations may already belong to a newer
      // publication. Never pair them with the preceding painted snapshot.
      const authoritative = pendingState ?? snapshot ?? paintedState();
      const revision = receivedRevision;
      try { untrack(() => transcript.recover(authoritative)); committedRevision = revision; }
      catch (recoveryError) { reportRenderError(recoveryError); }
    }
  }

  function render(state: State, rows?: readonly DisplayMessage[]): void {
    if (host.performance) host.performance.measure('transcript-render', () => transcript.paint(state, rows), active);
    else transcript.paint(state, rows);
    if (active && state.olderHistory && rows === undefined) settleHistoryEdge();
  }

  // Publish only after capturing pre-paint geometry, before updating any rows.
  function commitSnapshot(state: State, full: boolean): boolean {
    const wasBusy = untrack(busy);
    showOlderHistory(state);
    batch(() => {
      setSnapshot(state);
      setDeletionLock(deletionLocked);
      if (full) refreshPolicy();
    });
    return wasBusy;
  }

  function previewSubmission(id: string, text: string, mode: SubmissionMode): void {
    steeringTranscript.begin(id, text, 'sending', undefined, mode);
    queueRender(latestState());
  }
  function submissionEffects(navigate: boolean): void {
    if (!navigate) return;
    host.promptSubmitted?.();
    const follow = host.sendAutoFollow?.() ?? DEFAULT_SEND_AUTO_FOLLOW;
    if (follow === 'always' || (follow === 'whenIdle' && !latestState().busy)) transcriptScroll.scrollToBottom();
  }
  function dispatchPrompt(message: Parameters<typeof host.messageInput.submit>[0]): void {
    const failed = (error: unknown) => {
      if (disposed) return;
      const owned = steeringTranscript.receipt(message.id, 'unknown', String(error));
      queueRender(latestState());
      if (!owned) host.reportNotice?.({ id: `send:${message.id}`, operation: 'Message delivery unknown', message: String(error) });
    };
    try { void host.messageInput.submit(message).catch(failed); } catch (error) { failed(error); }
  }
  function blocksImageDelivery(mode: SubmissionMode, busy: boolean | undefined): boolean {
    return mode !== 'followUp' && (mode === 'steer' || busy === true)
      && host.messageInput.capabilities().imageSteering === false;
  }

  function readDraftImages(): Promise<ImageContent[]> | undefined {
    // Capture reads before clearing the draft releases temporary storage.
    return composer.attachments?.length ? Promise.all(composer.attachments.map(async image => {
      if (!host.attachments) throw new Error('Image storage is unavailable.');
      return imageContent(await host.attachments.get(image));
    })) : undefined;
  }

  function withPreparedImages(ready: Promise<ImageContent[]>, dispatch: (images: ImageContent[], state: State) => void): void {
    const generation = composerGeneration;
    setPreparing(count => count + 1);
    void (async () => {
      try {
        const images = await ready;
        if (disposed || generation !== composerGeneration) return;
        const state = latestState();
        if (deletionLocked || state.inputLocked || state.sessionUnavailable) throw new Error('Session became unavailable while preparing images. Nothing was sent.');
        validateMessageImages(images, host.messageInput.capabilities());
        dispatch(images, state);
      } catch (error) { if (!disposed && generation === composerGeneration) updateComposer({ ...composer, lastError: String(error) }); }
      finally { if (!disposed && generation === composerGeneration) setPreparing(count => count - 1); }
    })();
  }

  function submit(mode: SubmissionMode = "normal"): void {
    if (deletionLocked || preparing()) return;
    const text = composer.draft.trim();
    const extensionRequest = hasExtensionSkill() ? nimrodExtensionRequest(composer.draft) : undefined;
    if (composer.attachments?.length && text.startsWith('/') && extensionRequest === undefined && !host.commands) { updateComposer({ ...composer, lastError: 'Send images with a message, not a slash command. Your draft was kept.' }); return; }
    try { validateImageSelection(composer.attachments ?? [], host.messageInput.capabilities()); }
    catch (error) { updateComposer({ ...composer, lastError: String(error) }); return; }
    if (text.startsWith('/') && host.commands && extensionRequest === undefined) {
      const commands = host.commands;
      const submittedText = composer.draft.trimStart();
      const invocation = parseCommand(submittedText);
      const skill = invocation && findCommand(composerSkills()?.commands ?? [], invocation.name);
      const catalog = commands.catalog();
      const native = invocation && findCommand(catalog.commands, invocation.name);
      const error = skill && native?.source === 'Skill' ? commands.validate(submittedText)
        : 'The Composer only accepts available skills after /. Nothing was sent; your draft was kept.';
      if (error) { updateComposer({ ...composer, lastError: error }); return; }
      if (paintedState().sessionUnavailable || paintedState().inputLocked) return;
      const id = `submission-${Date.now()}-${++nextSubmissionId}`;
      const imagesReady = readDraftImages();
      updateComposer(clearDraft(composer));
      const onSkillOutcome = (outcome: SkillPreviewOutcome, details?: string, connection?: boolean) => {
        if (disposed || !steeringTranscript.skillOutcome(id, outcome, details, connection)) return false;
        queueRender(latestState());
        return true;
      };
      const anchor = latestState().messages?.at(-1)?.key;
      const dispatch = (images?: ImageContent[]) => {
        steeringTranscript.beginSkill(id, submittedText, anchor, images);
        queueRender(latestState());
        // Slash submissions do not trigger Send recency or navigation.
        void commands.invoke({ id, text: submittedText, ...(images ? { images } : {}), onSkillOutcome }).catch(error => {
          if (!disposed && !onSkillOutcome('failed', String(error)))
            updateComposer({ ...composer, lastError: String(error) });
        });
      };
      if (imagesReady) withPreparedImages(imagesReady, images => {
        const current = commands.catalog();
        if (current.ownerGeneration !== catalog.ownerGeneration
          || findCommand(current.commands, invocation!.name)?.source !== 'Skill')
          throw new Error('The skill became unavailable while preparing images. Nothing was sent.');
        const error = commands.validate(submittedText);
        if (error) throw new Error(error);
        dispatch(images);
      });
      else dispatch();
      return;
    }
    if (composer.attachments?.length && blocksImageDelivery(mode, latestState().busy)) return;
    let submittedText = composer.draft;
    if (extensionRequest !== undefined) {
      if (disposed || !active || paintedState().sessionUnavailable || paintedState().inputLocked) return;
      try { submittedText = nimrodExtensionMessage(host.extensionSkillBrief!(), extensionRequest); }
      catch (error) { updateComposer({ ...composer, lastError: error instanceof Error ? error.message : String(error) }); return; }
    }
    const submission = host.interaction.prepare(extensionRequest !== undefined ? submittedText : text, paintedState());
    if (submission.kind === 'reject') { updateComposer({ ...composer, lastError: submission.error }); return; }
    if (paintedState().sessionUnavailable || paintedState().inputLocked || (!text && !composer.attachments?.length)) return;
    if (extensionRequest !== undefined && (submission.kind !== 'request' || submission.message.type !== 'prompt')) {
      updateComposer({ ...composer, lastError: 'This session cannot accept an ordinary message right now. Your draft was kept.' }); return;
    }
    const id = `submission-${Date.now()}-${++nextSubmissionId}`;
    const imagesReady = readDraftImages();
    // Slash commands may be controls or expand into different content.
    if (!imagesReady && submission.preview) {
      previewSubmission(id, submittedText, mode);
    }
    updateComposer(clearDraft(composer));
    // Local interaction effects belong to Send, never to a late RPC result.
    submissionEffects(submission.navigate);
    if (imagesReady) withPreparedImages(imagesReady, (images, state) => {
      if (blocksImageDelivery(mode, state.busy)) throw new Error('The session started working while preparing images. Nothing was sent.');
      steeringTranscript.begin(id, submittedText, 'sending', images, mode); queueRender(state);
      dispatchPrompt({ id, text: submittedText, mode, images });
    });
    else if (submission.message.type === 'prompt') dispatchPrompt({ id, text: submittedText, mode });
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
  // Adopted Solid nodes retain their original realm, so instanceof can reject a live button.
  function statusButton(event: Event): HTMLButtonElement | undefined {
    if (!active || disposed) return;
    const target = event.target as Element | null;
    const button = target?.closest?.('button');
    if (button && !button.disabled && !button.hidden && (event.currentTarget as HTMLElement).contains(button)) return button;
  }
  function selectControl(event: Event): void {
    const id = statusButton(event)?.dataset.controlId;
    if (id) post('selectControl', { id });
  }
  controlsNode.addEventListener('click', selectControl, { signal: listeners.signal });
  sessionMetrics.addEventListener('click', selectControl, { signal: listeners.signal });
  type ImageOperation = 'Paste image' | 'Drop image';
  function reportImageError(operation: ImageOperation, message: string): void {
    if (host.reportNotice) host.reportNotice({ id: `attach-image:${++errorNoticeSequence}`, operation, message });
    else updateComposer({ ...composer, lastError: message });
  }
  const canAttach = () => active && !disposed && !deletionLocked && !prompt.readOnly &&
    !dialog.classList.contains('open') && !document.querySelector('dialog[open]');
  prompt.addEventListener('paste', event => {
    if (!canAttach()) return;
    const files = clipboardImages(event.clipboardData);
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const capabilities = host.messageInput.capabilities();
    if (!capabilities.images && files.length) {
      event.preventDefault();
      if (text) { prompt.setRangeText(text, prompt.selectionStart, prompt.selectionEnd, 'end'); updateComposer(updateDraft(composer, prompt.value)); }
      reportImageError('Paste image', capabilities.imageUnavailableReason || 'Images are not supported by this session. No image was attached.');
      return;
    }
    if (!files.length && (text || event.clipboardData?.types.includes('text/html') || event.clipboardData?.files.length)) return;
    if (!capabilities.images || !files.length && !host.attachments?.readClipboard) return;
    if (files.length) {
      event.preventDefault();
      if (text) { prompt.setRangeText(text, prompt.selectionStart, prompt.selectionEnd, 'end'); updateComposer(updateDraft(composer, prompt.value)); }
    }
    prepareImages(files.map(file => ({ blob: file, name: file.name })), 'Paste image');
  }, { signal: listeners.signal });
  function clearImageDrop(): void { delete dropArea.dataset.imageDrop; }
  function showImageDrop(): void {
    dropArea.dataset.imageDrop = host.messageInput.capabilities().images ? 'ready' : 'unavailable';
  }
  function supportsImageDrop(): boolean {
    const capabilities = host.messageInput.capabilities();
    if (capabilities.images) return true;
    reportImageError('Drop image', capabilities.imageUnavailableReason || 'Images are not supported by this session. No image was attached.');
    return false;
  }
  function receiveImageDrop(target: Element | null, drop?: NativeImageDrop): void {
    if (!target || !dropArea.contains(target) || !canAttach()) { clearImageDrop(); return; }
    if (!drop) { showImageDrop(); return; }
    clearImageDrop();
    if (!supportsImageDrop()) return;
    if (drop.truncated) reportImageError('Drop image', 'Only the first eight files in this drop were considered.');
    if (drop.files.length) prepareImages([...drop.files], 'Drop image');
  }
  const drag = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    const enabled = canAttach();
    event.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
    if (enabled) showImageDrop();
    else clearImageDrop();
  };
  for (const type of ['dragenter', 'dragover'] as const) dropArea.addEventListener(type, drag, { signal: listeners.signal });
  dropArea.addEventListener('dragleave', event => {
    const target = event.relatedTarget as Node | null;
    if (!target?.nodeType || !dropArea.contains(target)) clearImageDrop();
  }, { signal: listeners.signal });
  dropArea.addEventListener('drop', event => {
    clearImageDrop();
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length) {
      // Only native drop grants or browser Files can authorize reads, not a URI list.
      if (/^file:\/\//im.test(event.dataTransfer?.getData('text/uri-list') ?? '')) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (!canAttach() || !supportsImageDrop()) return;
    const images = files.flatMap(file => {
      const blob = droppedImage(file);
      return blob ? [{ blob, name: file.name }] : [];
    });
    if (images.length !== files.length)
      reportImageError('Drop image', 'Only PNG, JPEG, WebP and GIF files can be attached. Other files were not attached.');
    if (images.length) prepareImages(images, 'Drop image');
  }, { signal: listeners.signal });
  function prepareImages(blobs: { blob: Blob | (() => Promise<Blob>); name: string }[], operation: ImageOperation): void {
    const generation = composerGeneration;
    setPreparing(count => count + 1);
    void (async () => {
      try {
        if (!host.attachments) throw new Error('Image storage is unavailable.');
        if (!blobs.length && operation === 'Paste image') {
          const blob = await host.attachments.readClipboard?.();
          if (blob) blobs.push({ blob, name: 'Pasted image' });
        }
        for (const { blob: source, name } of blobs) {
          if (disposed || generation !== composerGeneration || deletionLocked || prompt.readOnly) return;
          let blob: Blob;
          try { blob = typeof source === 'function' ? await source() : source; }
          catch (error) {
            if (disposed || generation !== composerGeneration || deletionLocked || prompt.readOnly) return;
            reportImageError(operation, `${name}: ${error instanceof Error ? error.message : String(error)}`);
            continue;
          }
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
          reportImageError(operation, error instanceof Error ? error.message : String(error));
      } finally { if (!disposed && generation === composerGeneration) { setPreparing(count => count - 1); transcriptScroll.resize(); } }
    })();
  }
  prompt.addEventListener("input", () => {
    const update = () => updateComposer(updateDraft(composer, prompt.value));
    if (host.performance) host.performance.measure('input-handler', update, active);
    else update();
  }, { signal: listeners.signal });
  queueActivity.addEventListener("click", (event) => {
    const id = statusButton(event)?.dataset.recoveryId;
    if (id) updateComposer(restoreRecoveredQueueItem(composer, id));
  }, { signal: listeners.signal });
  prompt.addEventListener("keydown", (event) => {
    const state = composer.attachments?.length && host.messageInput.capabilities().imageSteering === false
      ? latestState() : paintedState();
    const mode = host.interaction.keyboardMode(event, state.busy === true);
    if (!mode) return;
    event.preventDefault();
    submit(mode);
  }, { signal: listeners.signal });
  dialog.addEventListener("keydown", event => {
    if (active && !disposed && dialog.classList.contains("open") && !document.querySelector('dialog[open]')) {
      navigateDialogActions(event, required<HTMLButtonElement>("dialog-cancel"), required<HTMLButtonElement>("dialog-save"));
    }
  }, { signal: listeners.signal });
  const closeEditor = () => {
    closeModalOverlay(dialog);
    if (active && !disposed && !document.querySelector('dialog[open]')) prompt.focus({ preventScroll: true });
  };
  required("dialog-save").addEventListener("click", () => {
    if (editorRequest) post("uiResponse", { id: editorRequest, value: dialogText.value });
    editorRequest = undefined;
    closeEditor();
  }, { signal: listeners.signal });
  required("dialog-cancel").addEventListener("click", () => {
    if (editorRequest) post("uiResponse", { id: editorRequest, cancelled: true });
    editorRequest = undefined;
    closeEditor();
  }, { signal: listeners.signal });
  host.onMessage((data: ConversationViewMessage) => {
    if (disposed) return;
    if (data.type === "sessionReset") {
      userTextLifetime = {};
      cancelPresentationFrames();
      pendingRows.clear(); pendingFull = true;
      committedRevision = receivedRevision = pendingBase = undefined; lastCommands = undefined;
      composerGeneration++;
      // An explicit launch boundary only; ordinary snapshots retain all live UI state.
      loadingOlder = false;
      cancelHistoryEdge();
      showOlderHistory(initial);
      transcript.reset();
      steeringTranscript = new SteeringTranscript();
      configurationTranscript = new ConfigurationTranscript();
      pendingState = undefined;
      const disconnected = { sessionUnavailable: true };
      persistedState = data.composerState;
      if (host.commands) slashCompletion.setCatalog(undefined);
      else slashCompletion.setCommands([]);
      batch(() => {
        setPreparing(0);
        setSnapshot(disconnected);
        setDeletionLock(deletionLocked);
        refreshPolicy();
        updateComposer(restoreComposerState(persistedState));
      });
      queueRender(disconnected);
    }
    if (data.type === "sessionDisconnected") {
      userTextLifetime = {};
      loadingOlder = false; cancelHistoryEdge();
      if (host.commands) slashCompletion.setCatalog(undefined);
      steeringTranscript.disconnect();
      composerGeneration++; setPreparing(0);
      queueRender(latestState());
    }
    if (data.type === "deletionLock") {
      deletionLocked = data.locked === true;
      setDeletionLock(deletionLocked);
      if (deletionLocked) { persistComposer(); post("deletionState", { id: data.id, hasDraft: !!(composer.draft.trim() || composer.attachments?.length || preparing() || composer.recovered.length) }); }
    }
    if (data.type === "snapshot") {
      host.performance?.record('snapshot', active);
      const received = host.performance?.start?.();
      let rowCount: number | undefined;
      measureWork(host.performance, 'snapshot-receive', () => {
        if (typeof data.state?.deletionLocked === "boolean") deletionLocked = data.state.deletionLocked;
        if (typeof data.build === "string") activeBuild = data.build;
        if (data.restore && typeof data.restore === "object" && !Array.isArray(data.restore)) {
          const retained = persistedState && typeof persistedState === "object" && !Array.isArray(persistedState) ? persistedState as Record<string, unknown> : {};
          persistedState = { ...retained, restore: data.restore };
          persistComposer();
        }
        const state = data.state || {};
        if (host.commands) slashCompletion.setCatalog(state.sessionUnavailable ? undefined : composerCatalog());
        else if (data.commands !== undefined && data.commands !== lastCommands) { lastCommands = data.commands; slashCompletion.setCommands(data.commands); }
        const incremental = data.transcript?.rows !== undefined && data.transcript.base === (pendingState ? receivedRevision : committedRevision);
        receivedRevision = data.transcript?.revision;
        if (!incremental) {
          // Count only what this path already reads. Dirty publications keep lazy history untouched.
          const history = measureWork(host.performance, 'history-read', () => state.messages || [], active);
          rowCount = history.length;
          steeringTranscript.snapshot(history, state.queue?.authoritative ? state.queue.steering || [] : undefined, state.queue?.authoritative ? state.queue.followUp || [] : undefined);
        }
        if (state.sessionUnavailable) steeringTranscript.disconnect();
        queueRender(state, incremental ? data.transcript!.rows : undefined);
      }, active);
      if (rowCount !== undefined) received?.('history-receipt', rowCount, active);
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
      queueRender(latestState());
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
      queueRender(latestState());
      updateComposer(recoverClearedQueue(composer, stringArray(data.steering), stringArray(data.followUp)));
    }
    if (data.type === "copyResult") transcript.receiveCopyResult(data.id, data.success === true);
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
    if (active && !disposed && document.hasFocus() && document.activeElement === document.body && !editorRequest &&
      !document.querySelector('dialog[open]') && !prompt.readOnly && !hasTranscriptSelection(dropArea)) {
      prompt.focus({ preventScroll: true });
    }
  }, { signal: listeners.signal });
  post("ready");
  return {
    dispose,
    get userTextLifetime() { return userTextLifetime; },
    stageSlashCommand(command) {
      if (disposed || !active || deletionLocked || prompt.readOnly || document.querySelector('dialog[open]'))
        return 'The composer is not available. Your draft was kept.';
      const extension = command === `/${NIMROD_EXTENSION_COMMAND}` && hasExtensionSkill();
      if (preparing()) return 'Wait for image preparation to finish before inserting a skill.';
      const alreadyStaged = extension && nimrodExtensionRequest(composer.draft) !== undefined;
      if (!alreadyStaged) {
        if (composer.draft.trimStart().startsWith('/')) return 'Finish or clear the slash command in your draft before inserting a skill.';
        updateComposer(updateDraft(composer, `${command} ${composer.draft}`));
      }
      prompt.setSelectionRange(prompt.value.length, prompt.value.length);
      prompt.focus({ preventScroll: true });
    },
    scrollToBottom: () => { if (!disposed) transcriptScroll.scrollToBottom(); },
    hasConnectionOutcome: () => steeringTranscript.hasConnectionOutcome || configurationTranscript.hasConnectionOutcome,
    receiveImageDrop, preparingImages,
    setActive(value) {
      if (!value) clearImageDrop();
      if (disposed || active === value) return;
      if (!value) {
        keyboardHints.reset();
        cancelHistoryEdge();
        transcript.suspend();
        cancelPresentationFrames();
      }
      active = value;
      slashCompletion.setActive(value);
      updateMotion();
      if (value) {
        // The shell has revealed the root. Reconcile once while scroll/disclosure
        // intent is still suspended, before restoring focus or accepting input.
        transcript.resume(flushRender);
        if (latestState().olderHistory) settleHistoryEdge();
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
