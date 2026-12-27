import { batch, createRoot } from 'solid-js';
import { createPaletteView } from './solid-palette-view';
import { navigateDialogActions } from './dialog-actions';
import { showModal, closeModal } from './modal-motion';
import type { CommandRanking } from './command-ranking';
import type { PaletteItemMarker } from './palette-item-marker';
import type { SessionListEntry } from './session-list';

export interface InspectionAction {
  label: string;
  disabledReason?: string;
  /** Temporary serialization guard; keep a focused action focusable while busy. */
  busy?: boolean;
  run(): void;
}

export interface PaletteItem {
  id: string;
  label: string;
  detail?: string;
  badge?: string;
  projectActivity?: { working: number; unread: number };
  marker?: PaletteItemMarker;
  /** Adjacent visible groups get spacing, not an extra focusable/listbox entry. */
  group?: string;
  current?: boolean;
  projectOpen?: boolean;
  projectParent?: string;
  sessionRow?: SessionListEntry;
  inspection?: { fields: [string, string][]; text?: string; feedback?: string;
    actions?: readonly InspectionAction[] };
  shortcut?: string;
  keywords?: string;
  /** Keep an alternative action available even when the query matches no choices. */
  alwaysVisible?: boolean;
  run(): void | Promise<void>;
  remove?(): void | Promise<void>;
  next?: boolean;
}
export interface PalettePage {
  items: PaletteItem[];
  notice?: string;
  inspectionControls?: { description: string; feedback?: string; actions: readonly InspectionAction[] };
}
export interface PaletteOptions {
  commands(): (PaletteItem & { detail: string })[];
  sessions(signal: AbortSignal, publish: (page: PalettePage) => void): Promise<PalettePage>;
  openSessions(): PalettePage;
  deleteSessions?: (signal: AbortSignal, publish: (page: PalettePage) => void) => Promise<PalettePage>;
  sessionDeleted?: (id: string) => boolean;
  projects?: () => Promise<PalettePage>;
  canOpen(): boolean;
  shortcuts?: boolean;
  error?(message: string, operation: string): void;
  ranking?: CommandRanking;
}
export interface PreviewSelectionRequest {
  show(page: PalettePage, currentId?: string): void;
  error(message: string): void;
  isCurrent(): boolean;
  cancel(): void;
}
export interface InspectionRequest {
  show(page: PalettePage): void;
  isCurrent(): boolean;
  cancel(): void;
}
export interface RetainedPalettePage extends PalettePage { presentation?: 'form'; }
/** Explicitly retained interaction: selection updates its page instead of closing the shell. */
export interface RetainedSelectionRequest {
  show(page: RetainedPalettePage, context: HTMLElement): void;
  query(): string;
  remaining(text: string): void;
  focus(): void;
  isCurrent(): boolean;
  cancel(): void;
}
export interface SelectionRequest {
  choose(options: string[], current?: string): Promise<string | undefined>;
  /** Current marks an applied value; selection marks the highlighted candidate (creation pickers). */
  chooseItems(options: readonly { id: string; label: string; detail?: string; keywords?: string }[], current?: string, notice?: string, marker?: 'current' | 'selection'): Promise<string | undefined>;
  error(message: string): void;
  finish(): void;
  cancel(): void;
}

/** Window-local command interaction, not a harness command dispatcher.
 * Pages own their content; this controller owns dismissal, cancellation and focus.
 * Escape always dismisses the interaction. Only explicit Back navigates to commands.
 */
export function installCommandPalette(win: Window, dialog: HTMLDialogElement, options: PaletteOptions) {
  return createRoot(dispose => createPalette(win, dialog, options, dispose));
}

function createPalette(win: Window, dialog: HTMLDialogElement, options: PaletteOptions, disposeView: () => void) {
  const realm = win as Window & typeof globalThis;
  const doc = dialog.ownerDocument;
  const controller = new realm.AbortController();
  const signal = controller.signal;
  let generation = 0;
  let historyRequest: AbortController | undefined;
  let bufferedHistory: PalettePage | undefined;
  let commandQuery = '';
  let opener: HTMLElement | undefined;
  let parentDialog: HTMLDialogElement | undefined;
  const anotherDialog = () => [...doc.querySelectorAll('dialog[open]')].some(node => node !== dialog && node !== parentDialog);
  let interactionOpen = false;
  let resolveChoice: ((value: string | undefined) => void) | undefined;
  let retryAction: (() => void) | undefined;
  let createNamed: { run(name: string, harness: string): Promise<void>; cancel(): void } | undefined;
  let composing = false;
  let closing = false;
  let closeFinished: Promise<void> | undefined;
  let resolveClose: (() => void) | undefined;
  let disposed = false;
  let sessionKind: 'resume' | 'open' | 'delete' = 'resume';
  let deleting = false;
  let preview: ((item?: PaletteItem) => void) | undefined;
  let cancelPreview: (() => void) | undefined;
  let dismissRetained: (() => void) | undefined;
  let dismissInspection: (() => void) | undefined;
  let previewed: string | undefined;
  const isCurrent = (request: number) => !disposed && !closing && dialog.open && generation === request;
  const view = createPaletteView(dialog, options.ranking, anotherDialog, isCurrent);
  const { input, list, title, back, retry, create, cancelName, openItem, remove, hint, context, formActions,
    page: currentPage, mode, matches, active, selected, setSelected, tracksSelection, validName, filterItems,
    setRetainedBody, setRemainingText, retirePageView } = view;

  function failure(message: string): string {
    if (!options.error) return message;
    options.error(message, title.textContent || 'Command palette');
    return '';
  }
  function reportPageError(request: number, message: string): void {
    if (!isCurrent(request)) return;
    const notice = failure(message);
    if (isCurrent(request)) view.showError(notice);
  }
  function endPreview(accepted = false): void {
    const cancel = cancelPreview;
    preview = undefined; cancelPreview = undefined; previewed = undefined;
    delete dialog.dataset.preview;
    hint.textContent = 'Esc to close';
    if (!accepted) cancel?.();
  }

  function endRetained(): void {
    const dismiss = dismissRetained; dismissRetained = undefined;
    batch(() => { setRetainedBody(undefined); setRemainingText(''); });
    delete dialog.dataset.retained;
    dismiss?.();
  }

  function deletionControls(pending: boolean): void {
    deleting = pending;
    if (!pending) bufferedHistory = undefined;
    input.readOnly = pending; back.disabled = pending; retry.disabled = pending;
    list.setAttribute('aria-busy', String(pending));
  }

  function cancelChoice(): void { const resolve = resolveChoice; resolveChoice = undefined; resolve?.(undefined); }
  function invalidatePage(): number {
    const naming = createNamed; createNamed = undefined; naming?.cancel();
    const request = ++generation;
    const dismiss = dismissInspection; dismissInspection = undefined;
    dismiss?.();
    return request;
  }
  function invalidateInteraction(accepted: boolean): void {
    bufferedHistory = undefined;
    endRetained(); endPreview(accepted);
    cancelChoice(); retryAction = undefined; invalidatePage();
    historyRequest?.abort(); historyRequest = undefined;
  }
  function finishInteraction(keepMarkup = false): void {
    interactionOpen = false;
    retirePageView(keepMarkup);
    const restore = opener;
    opener = undefined;
    if (!anotherDialog() && restore?.isConnected && !restore.closest('[hidden], [inert]')) restore.focus({ preventScroll: true });
    parentDialog = undefined;
    closing = false;
    resolveClose?.(); resolveClose = undefined; closeFinished = undefined;
  }
  // Native close restores modality synchronously but dispatches `close` later.
  // Retire this interaction now so a new shortcut can open immediately. The
  // queued notification must not retire a newer interaction on the same dialog.
  function closeInteraction(action?: () => void | Promise<void>): void {
    if (!dialog.open || closing) return;
    closing = true;
    closeFinished = new Promise(resolve => { resolveClose = resolve; });
    const keepMarkup = !!action && tracksSelection();
    invalidateInteraction(!!action);
    closeModal(dialog);
    finishInteraction(keepMarkup);
    if (!action || disposed) return;
    const closedGeneration = generation;
    const report = (error: unknown) => {
      if (disposed) return;
      if (options.error) options.error(String(error), 'Command action');
      else if (generation === closedGeneration && open()) view.showError(String(error));
    };
    // Dispatch this explicit action once, after focus restoration, before a
    // later interaction can change its context. Never replay a failed action.
    try { void Promise.resolve(action()).catch(report); } catch (error) { report(error); }
  }
  function showPage(content: PalettePage, preserveScroll = false, preferredId?: string | null, tracksSelection = false) {
    view.draw({ ...content, mode: mode(), generation, preview: !!preview, tracksSelection }, preserveScroll, preferredId);
    previewSelection();
  }
  function previewSelection(): void {
    const item = active();
    if (preview && item?.id !== previewed) { previewed = item?.id; preview(item); }
  }
  function select(index: number, reveal = true): void {
    setSelected(index);
    if (reveal) view.revealSelection();
    previewSelection();
  }
  function commands(): void {
    historyRequest?.abort(); historyRequest = undefined;
    endRetained(); endPreview();
    deletionControls(false);
    cancelChoice(); invalidatePage();
    title.textContent = 'Commands'; input.placeholder = 'Type a command…'; input.setAttribute('aria-label', 'Search commands');
    input.value = commandQuery; back.hidden = true; retry.hidden = true; retryAction = undefined;
    view.draw({ mode: 'commands', generation, items: options.commands() }, false, null);
    input.focus();
  }
  function beginPage(kind: 'sessions' | 'projects' | 'selection' | 'inspection' | 'browse', heading: string, placeholder: string, onRetry?: () => void, keepQuery = false): number | undefined {
    if (!dialog.open && !openShell()) return;
    historyRequest?.abort(); historyRequest = undefined;
    endRetained(); endPreview();
    deletionControls(false);
    if (mode() === 'commands') commandQuery = input.value;
    cancelChoice(); title.textContent = heading; input.placeholder = placeholder;
    input.setAttribute('aria-label', kind === 'sessions' ? 'Search project sessions' : heading);
    back.hidden = false; retry.hidden = !onRetry; retryAction = onRetry;
    retry.textContent = kind === 'sessions' ? 'Refresh' : 'Retry';
    if (!keepQuery) input.value = '';
    const request = invalidatePage();
    view.draw({ mode: kind, generation: request, loading: true, items: [] }, false, null);
    input.focus(); return request;
  }
  async function sessions(kind: 'resume' | 'open' | 'delete' = 'resume', refresh = false): Promise<void> {
    if (kind === 'delete' && !options.deleteSessions) return;
    sessionKind = kind;
    const request = beginPage('sessions', kind === 'delete' ? 'Delete sessions' : kind === 'resume' ? 'Resume session' : 'Switch session', kind === 'open' ? 'Type to filter open sessions…' : 'Type to filter project sessions…', () => { void sessions(kind, true); }, refresh);
    if (request === undefined) return;
    const history = historyRequest = new realm.AbortController();
    const publish = (page: PalettePage) => {
      if (history.signal.aborted || !isCurrent(request)) return;
      if (deleting) { bufferedHistory = page; return; }
      const items = page.items.filter(item => kind !== 'delete' || !options.sessionDeleted?.(item.id));
      showPage({ items, notice: page.notice }, true);
    };
    try {
      const page = kind === 'delete' ? await options.deleteSessions!(history.signal, publish) : kind === 'resume' ? await options.sessions(history.signal, publish) : options.openSessions();
      publish(page);
    } catch (error) {
      if (history.signal.aborted || !isCurrent(request)) return;
      const notice = failure(`Could not load sessions: ${error}. Use Refresh to retry.`);
      if (!isCurrent(request)) return;
      if (deleting) bufferedHistory = { items: bufferedHistory?.items ?? currentPage()!.items, notice };
      else showPage({ items: currentPage()!.items, notice }, true);
    }
  }
  async function projects(refresh = false): Promise<void> {
    if (!options.projects || anotherDialog()) return;
    const request = beginPage('projects', 'Open recent project', 'Search recent projects…', () => { void projects(true); }, refresh);
    if (request === undefined) return;
    input.setAttribute('aria-label', 'Search recent projects'); retry.textContent = 'Refresh';
    try {
      const page = await options.projects();
      if (isCurrent(request)) showPage(page);
    } catch (error) {
      if (!isCurrent(request)) return;
      const notice = failure(`Could not load projects: ${error}. Use Refresh to retry.`);
      if (isCurrent(request)) showPage({ items: [], notice });
    }
  }
  function startInspection(heading: string, onDismiss?: () => void): InspectionRequest | undefined {
    const request = beginPage('inspection', heading, 'Search servers…');
    if (request === undefined || !isCurrent(request)) return;
    dismissInspection = onDismiss;
    const current = () => isCurrent(request);
    return {
      isCurrent: current,
      show(page) { if (current()) showPage(page, true); },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startBrowse(heading: string, onRefresh: () => void, refresh = false) {
    const request = beginPage('browse', heading, 'Search notes…', onRefresh, refresh);
    if (request === undefined) return;
    input.setAttribute('aria-label', 'Search notes');
    retry.textContent = 'Refresh';
    const current = () => isCurrent(request);
    return {
      isCurrent: current,
      show(page: PalettePage) { if (current()) showPage(page); },
      error(message: string) { reportPageError(request, message); },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startSelection(heading: string, onRetry: () => void, onError?: (message: string) => void, standalone = false, parent?: HTMLDialogElement): SelectionRequest | undefined {
    if (parent && (dialog.open || !parent.open || !openShell(parent))) return;
    const request = beginPage('selection', heading, 'Type to filter…', onRetry);
    if (request === undefined) return;
    if (standalone) { back.hidden = true; retry.hidden = true; }
    const current = () => isCurrent(request);
    let accepted = false;
    const selectionFailure = (message: string) => {
      if (onError) { closeInteraction(); onError(message); }
      else reportPageError(request, message);
    };
    const chooseItems: SelectionRequest['chooseItems'] = (values, selectedValue, guidance, marker = 'current') => {
      if (!current()) return Promise.resolve(undefined);
      return new Promise(resolve => {
        cancelChoice(); resolveChoice = resolve;
        const items = values.map(value => ({ ...value, current: marker === 'current' && value.id === selectedValue,
          keywords: [value.keywords, marker === 'current' && value.id === selectedValue ? 'Current' : undefined].filter(Boolean).join(' ') || undefined,
          run: () => { accepted = true; resolve(value.id); } }));
        showPage({ items, notice: guidance }, false, selectedValue ?? null, marker === 'selection');
      });
    };
    return {
      choose: (values, selectedValue) => chooseItems(values.map(value => ({ id: value, label: value })), selectedValue),
      chooseItems,
      error(message) {
        if (current()) selectionFailure(message);
        // Applying an explicitly chosen value happens after the picker closes.
        // Report to its owner, without closing any newer interaction.
        else if (accepted) onError?.(message);
      },
      finish() { if (current() && currentPage()?.loading) selectionFailure('No choices were provided. Retry when the session is ready.'); },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startRetainedSelection(heading: string, onDismiss: () => void, presentation: 'choices' | 'form' = 'choices'): RetainedSelectionRequest | undefined {
    // A request must not replace an unrelated interaction already using the palette.
    if (doc.querySelector('dialog[open]')) return;
    const request = beginPage('selection', heading, 'Type to filter choices…', () => {});
    if (request === undefined) return;
    back.hidden = true; retry.hidden = true;
    dismissRetained = onDismiss; dialog.dataset.retained = presentation === 'form' ? 'form' : 'true';
    const current = () => isCurrent(request);
    let isForm = presentation === 'form';
    const focus = () => {
      if (!current() || anotherDialog()) return;
      const target = isForm
        ? context.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') || formActions.querySelector('button')
        : input;
      target?.focus({ preventScroll: true });
    };
    return {
      isCurrent: current,
      show(page, details) {
        if (!current()) return;
        isForm = presentation === 'form' || page.presentation === 'form';
        dialog.dataset.retained = isForm ? 'form' : 'true';
        setRetainedBody({ details, current, focus, formItems: isForm ? page.items : undefined });
        if (!isForm) {
          const items = page.items.map(item => ({ ...item, next: true, run: () => { if (current()) return item.run(); } }));
          input.value = '';
          showPage({ items, notice: page.notice }, false, null);
        }
      },
      query() { return current() ? input.value : ''; },
      remaining(text) { if (current()) setRemainingText(text); },
      focus,
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startPreviewSelection(heading: string, onRetry: (() => void) | undefined, onPreview: (item?: PaletteItem) => void, onCancel: () => void, parent?: HTMLDialogElement): PreviewSelectionRequest | undefined {
    if (!dialog.open && !openShell(parent?.open ? parent : undefined)) return;
    const request = beginPage('selection', heading, 'Type to filter themes…', onRetry || (() => {}));
    if (request === undefined) return;
    preview = onPreview; cancelPreview = onCancel;
    dialog.dataset.preview = 'theme'; hint.textContent = 'Esc to restore';
    const current = () => isCurrent(request);
    retry.textContent = 'Refresh'; retry.hidden = !onRetry;
    return {
      isCurrent: current,
      show(page, currentId) {
        if (!current()) return;
        showPage(page, false, matches().length ? active()?.id ?? null : currentId ?? null);
      },
      error(message) { reportPageError(request, message); },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function namedSession(onCreate: (name: string, harness: string) => void | Promise<void>, choices: { harnesses: readonly { id: string; label: string }[]; current: string; notice?: string; title?: string; initialName?: string; unnamedHarnesses?: ReadonlySet<string> }): Promise<void> | undefined {
    if (anotherDialog()) return;
    if (!dialog.open && !openShell()) return;
    historyRequest?.abort(); historyRequest = undefined;
    deletionControls(false);
    if (mode() === 'commands') commandQuery = input.value;
    endRetained(); endPreview(); cancelChoice(); invalidatePage(); composing = false;
    const settled = new Promise<void>(resolve => {
      createNamed = {
        async run(name, harness) { try { await onCreate(name, harness); } finally { resolve(); } },
        cancel: () => resolve(),
      };
    });
    title.textContent = choices.title ?? 'New named session'; input.placeholder = 'Session name…'; input.setAttribute('aria-label', 'Session name');
    input.value = choices.initialName ?? ''; back.hidden = true; retry.hidden = true; retryAction = undefined;
    const items = choices.harnesses.map(harness => ({ ...harness, run() {} }));
    view.draw({ mode: 'name', generation, items, notice: choices.notice, tracksSelection: true, unnamedHarnesses: choices.unnamedHarnesses }, false, choices.current);
    input.focus();
    if (choices.initialName) input.select();
    return settled;
  }
  function submitName(): void {
    if (!dialog.open || mode() !== 'name' || !createNamed || composing || !validName(input.value) || anotherDialog()) return;
    const action = createNamed, name = input.value.trim(), harness = active()!.id;
    // Acceptance owns settlement through creation; invalidation only cancels an unaccepted form.
    createNamed = undefined;
    closeInteraction(() => action.run(name, harness));
  }
  function openShell(parent?: HTMLDialogElement): boolean {
    if (disposed || closing || !options.canOpen() || [...doc.querySelectorAll('dialog[open]')].some(node => node !== parent)) return false;
    parentDialog = parent;
    opener = doc.activeElement instanceof realm.HTMLElement ? doc.activeElement : undefined;
    // Direct picker entry must not build, rank, lay out and immediately
    // discard the Commands page. Back can materialize it on demand.
    commandQuery = ''; input.value = '';
    showModal(dialog); interactionOpen = true; return true;
  }
  function open(): boolean {
    if (!openShell()) return false;
    commands(); return true;
  }
  function choose(index = selected()): void {
    const item = matches()[index];
    if (!dialog.open || !item || currentPage()?.loading || deleting || anotherDialog()) return;
    if (mode() === 'inspection' || mode() === 'name') { select(index); return; }
    if (tracksSelection()) select(index, false);
    if (mode() === 'commands') options.ranking?.record(item.id);
    if (item.next) {
      if (dismissRetained) select(index);
      void item.run(); return;
    }
    if (mode() === 'sessions' && sessionKind === 'delete') {
      if (selected() !== index) select(index);
      const request = generation, selectedId = active()?.id;
      const neighbors = [...matches().slice(index + 1), ...matches().slice(0, index).reverse()].map(item => item.id);
      deletionControls(true);
      // Discovery continues while review owns focus. Buffer the latest complete
      // snapshot, then reconcile once using pre-review selection/neighbors.
      void (async () => {
        let failure = '';
        try { await item.run(); } catch (error) { failure = String(error); }
        if (disposed || !dialog.open || generation !== request) return;
        const buffered = bufferedHistory;
        deletionControls(false);
        const latest = buffered ?? currentPage()!;
        const items = latest.items.filter(item => !options.sessionDeleted?.(item.id));
        let notice = latest.notice;
        const survivors = new Set(filterItems(items).map(item => item.id));
        const preferred = selectedId && survivors.has(selectedId) ? selectedId : neighbors.find(id => survivors.has(id));
        if (failure) { if (options.error) options.error(failure, 'Delete sessions'); else notice = [failure, notice].filter(Boolean).join(' '); }
        if (!isCurrent(request)) return;
        showPage({ items, notice }, true, preferred);
        if (!anotherDialog()) input.focus({ preventScroll: true });
      })();
      return;
    }
    // The action owns resolution after native focus restoration. Dismissal alone cancels.
    resolveChoice = undefined;
    closeInteraction(item.run);
  }
  function moveSelection(key: string): void {
    const count = matches().length;
    if (count) select((selected() + (key === 'ArrowDown' ? 1 : -1) + count) % count);
  }
  input.addEventListener('compositionstart', () => { composing = true; }, { signal });
  input.addEventListener('compositionend', () => { composing = false; }, { signal });
  input.addEventListener('input', () => {
    view.editQuery();
    previewSelection();
  }, { signal });
  dialog.addEventListener('keydown', event => {
    if (!dialog.open || event.isComposing || event.keyCode === 229 || mode() === 'name' && composing || anotherDialog()) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeInteraction(); }
    else if (mode() === 'name' && navigateDialogActions(event, cancelName, create)) return;
    else if (mode() === 'name' && (event.target === input || event.target === list) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        moveSelection(event.key);
      } else if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) submitName(); }
    } else if (!deleting && event.target === input && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); moveSelection(event.key);
      } else if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) choose(); }
    } else if (event.target === create && event.key === 'Enter' && event.repeat) {
      event.preventDefault();
    }
  }, { signal });
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (!anotherDialog()) closeInteraction(); }, { signal });
  dialog.addEventListener('close', () => {
    // Fallback for an out-of-band native close. Ignore queued notifications
    // from controlled closes, including after the dialog has been reopened.
    if (dialog.open || closing || !interactionOpen) return;
    closing = true;
    invalidateInteraction(false);
    finishInteraction();
  }, { signal });
  list.addEventListener('mousedown', event => event.preventDefault(), { signal });
  list.addEventListener('click', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (!row) return;
    if (mode() === 'browse') select(Number(row.dataset.index));
    else choose(Number(row.dataset.index));
  }, { signal });
  list.addEventListener('dblclick', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (mode() === 'browse' && row) choose(Number(row.dataset.index));
  }, { signal });
  list.addEventListener('mousemove', event => {
    if ((!preview && mode() !== 'inspection' && !tracksSelection()) || !dialog.open || anotherDialog()) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (row && selected() !== Number(row.dataset.index)) select(Number(row.dataset.index), !tracksSelection());
  }, { signal });
  create.addEventListener('click', submitName, { signal });
  cancelName.addEventListener('click', () => closeInteraction(), { signal });
  back.addEventListener('click', () => { if (parentDialog) closeInteraction(); else commands(); }, { signal });
  retry.addEventListener('click', () => retryAction?.(), { signal });
  openItem.addEventListener('click', () => { if (mode() === 'browse') choose(); }, { signal });
  remove.addEventListener('click', () => {
    const action = active()?.remove;
    if (action && dialog.open && mode() === 'browse' && !currentPage()?.loading && !anotherDialog()) closeInteraction(action);
  }, { signal });
  win.addEventListener('keydown', event => {
    if (options.shortcuts === false || event.defaultPrevented) return;
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'p' || event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (dialog.open) { event.preventDefault(); return; }
    if (open()) event.preventDefault();
  }, { signal });
  return { get isDeleting() { return dialog.open && mode() === 'sessions' && sessionKind === 'delete' && deleting; }, open, projects, close: () => closeInteraction(), sessions: () => sessions('resume'), openSessions: () => sessions('open'), deleteSessions: () => sessions('delete'), namedSession, startSelection, startRetainedSelection, startInspection, startBrowse, startPreviewSelection, whenCloseSettles: () => closeFinished, dispose: () => {
    if (disposed) return;
    disposed = true; resolveClose?.(); resolveClose = undefined; closeFinished = undefined;
    historyRequest?.abort(); bufferedHistory = undefined; endRetained(); endPreview();
    cancelChoice(); invalidatePage(); retirePageView();
    controller.abort(); disposeView();
  } };
}
