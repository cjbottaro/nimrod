import { batch, createEffect, createMemo, createRenderEffect, createRoot, createSelector, createSignal, onCleanup, untrack } from 'solid-js';
import { mountPaletteRow, type PaletteMode } from './solid-palette-row';
import { navigateDialogActions } from './dialog-actions';
import { showModal, closeModal } from './modal-motion';
import { vscodeMruRanking, type CommandRanking } from './command-ranking';
import type { PaletteItemMarker } from './palette-item-marker';
import { sessionStatusPresentation } from './session-sidebar';
import type { SessionListEntry } from './session-list';
import { captureSidebarScroll } from './session-recency';

interface InspectionAction {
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
export interface PalettePage { items: PaletteItem[]; notice?: string; }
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
/** Explicitly retained interaction: selection updates its page instead of closing the shell. */
export interface RetainedSelectionRequest {
  show(page: PalettePage, context: HTMLElement): void;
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
  const input = dialog.querySelector<HTMLInputElement>('#palette-input')!;
  const list = dialog.querySelector<HTMLElement>('#palette-list')!;
  const title = dialog.querySelector<HTMLElement>('#palette-title')!;
  const status = dialog.querySelector<HTMLElement>('#palette-status')!;
  const back = dialog.querySelector<HTMLButtonElement>('#palette-back')!;
  const retry = dialog.querySelector<HTMLButtonElement>('#palette-refresh')!;
  const create = dialog.querySelector<HTMLButtonElement>('#palette-create')!;
  const remove = doc.createElement('button'); remove.id = 'palette-remove'; remove.type = 'button'; remove.className = 'secondary'; remove.hidden = true;
  const openItem = doc.createElement('button'); openItem.id = 'palette-open-item'; openItem.type = 'button'; openItem.className = 'secondary'; openItem.textContent = 'Open note'; openItem.hidden = true;
  retry.after(openItem, remove);
  const hint = dialog.querySelector<HTMLElement>('#palette-hint')!;
  const nameHarnessLabel = doc.createElement('span');
  nameHarnessLabel.id = 'palette-name-harness-label'; nameHarnessLabel.hidden = true;
  nameHarnessLabel.textContent = 'Harness'; list.before(nameHarnessLabel);
  const nameActions = doc.createElement('div'); nameActions.className = 'modal-actions'; nameActions.hidden = true;
  const cancelName = doc.createElement('button'); cancelName.type = 'button'; cancelName.className = 'secondary utility-button'; cancelName.textContent = 'Cancel';
  nameActions.append(cancelName, create); dialog.append(nameActions);
  const inspection = doc.createElement('section');
  inspection.id = 'palette-inspection'; inspection.hidden = true;
  inspection.setAttribute('aria-label', 'Selected item details');
  list.after(inspection);
  const context = doc.createElement('section'); context.id = 'palette-context'; context.hidden = true;
  context.setAttribute('role', 'region'); context.setAttribute('aria-label', 'Choice context');
  const inputRow = input.parentElement!;
  inputRow.before(context);
  const formActions = doc.createElement('div'); formActions.className = 'modal-actions'; formActions.hidden = true;
  dialog.append(formActions);
  const remaining = doc.createElement('span'); remaining.id = 'palette-remaining'; remaining.hidden = true;
  hint.before(remaining);
  const controller = new realm.AbortController();
  const signal = controller.signal;
  let mode: PaletteMode = 'commands';
  let items: PaletteItem[] = [];
  const [selected, setSelected] = createSignal(0);
  const isSelected = createSelector(selected);
  let selectionMarker: 'current' | 'selection' = 'current';
  const markerTracksSelection = () => mode === 'name' || (mode === 'selection' && selectionMarker === 'selection');
  let generation = 0;
  let historyRequest: AbortController | undefined;
  let bufferedHistory: PalettePage | undefined;
  let sessionRowSequence = 0;
  let commandQuery = '';
  let notice = '';
  let loading = false;
  let opener: HTMLElement | undefined;
  let parentDialog: HTMLDialogElement | undefined;
  const anotherDialog = () => [...doc.querySelectorAll('dialog[open]')].some(node => node !== dialog && node !== parentDialog);
  let interactionOpen = false;
  let resolveChoice: ((value: string | undefined) => void) | undefined;
  let retryAction: (() => void) | undefined;
  let createNamed: ((name: string, harness: string) => void | Promise<void>) | undefined;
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
  function failure(message: string): void {
    if (options.error) { options.error(message, title.textContent || 'Command palette'); notice = ''; }
    else notice = message;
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
    const request = ++generation;
    const dismiss = dismissInspection; dismissInspection = undefined;
    dismiss?.();
    return request;
  }
  function invalidateInteraction(accepted: boolean): void {
    bufferedHistory = undefined;
    endRetained(); endPreview(accepted);
    cancelChoice(); createNamed = undefined; retryAction = undefined; invalidatePage();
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
    const keepMarkup = !!action && markerTracksSelection();
    invalidateInteraction(!!action);
    closeModal(dialog);
    finishInteraction(keepMarkup);
    if (!action || disposed) return;
    const closedGeneration = generation;
    const report = (error: unknown) => {
      if (disposed) return;
      if (options.error) options.error(String(error), 'Command action');
      else if (generation === closedGeneration && open()) { notice = String(error); draw(); }
    };
    // Dispatch this explicit action once, after focus restoration, before a
    // later interaction can change its context. Never replay a failed action.
    try { void Promise.resolve(action()).catch(report); } catch (error) { report(error); }
  }
  interface ViewPage { mode: PaletteMode; generation: number; items: PaletteItem[]; query: string; preview: boolean; tracksSelection: boolean; }
  // The controller owns requests/generations and native modality. Solid owns
  // the retained DOM projection; no input value is written back during editing.
  const [page, setPage] = createSignal<ViewPage>();
  const [selectionStatus, setSelectionStatus] = createSignal({ loading: false, notice: '' });
  const [nameText, setNameText] = createSignal('');
  const [remainingText, setRemainingText] = createSignal('');
  const [retainedBody, setRetainedBody] = createSignal<{ details: HTMLElement; formItems?: PaletteItem[]; current(): boolean; focus(): void }>();
  const hasPage = createMemo(() => page() !== undefined);
  const viewMode = createMemo(() => page()?.mode ?? 'commands');
  const naming = createMemo(() => viewMode() === 'name');
  const isForm = createMemo(() => retainedBody()?.formItems !== undefined);
  const matches = createMemo(() => {
    const current = page();
    if (!current) return [];
    if (current.mode === 'name') return current.items;
    const filtered = filterItems(current.items, current.query);
    return current.mode === 'commands' ? untrack(() => (options.ranking?.strategy ?? vscodeMruRanking)
      .rank(filtered, { query: current.query, usage: options.ranking?.usage() ?? [] })) : filtered;
  });
  const active = createMemo(() => matches()[selected()]);
  const nameIsValid = createMemo(() => !!nameText().trim() && !/[\r\n\0]/.test(nameText()) && !!active());
  function validName(): boolean { return !!input.value.trim() && !/[\r\n\0]/.test(input.value) && !!active(); }

  function filterItems(values: PaletteItem[], query = input.value): PaletteItem[] {
    const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return values.filter(item => item.alwaysVisible || words.every(word => `${item.label} ${item.badge || ''} ${item.detail || ''} ${item.sessionRow ? sessionStatusPresentation(item.sessionRow.status).label : ''} ${item.sessionRow?.harnessLabel || ''} ${item.sessionRow?.open ? 'Open' : ''} ${item.projectOpen ? 'Open' : ''} ${item.keywords || ''}`.toLocaleLowerCase().includes(word)));
  }

  type MountedRow = ReturnType<typeof mountPaletteRow> & { session: boolean };
  let mountedPage: ViewPage | undefined;
  let pendingLayout: { page: ViewPage; restoreScroll?: () => void } | undefined;
  let rowCache = new Map<string, MountedRow>();
  const [visibleRows, setVisibleRows] = createSignal<HTMLElement[]>([]);
  function retireRows(keepMarkup = false): void {
    for (const mounted of rowCache.values()) mounted.dispose();
    rowCache.clear();
    if (!keepMarkup) list.replaceChildren();
  }
  function retirePageView(keepMarkup = false): void {
    items = [];
    // Accepted creation keeps its final painted candidate until the next open,
    // but no live row owners or item records survive the close.
    pendingLayout = undefined;
    retireRows(keepMarkup); mountedPage = undefined;
    setPage(undefined);
  }
  onCleanup(retireRows);
  createRenderEffect(() => {
    const current = page();
    if (!current) { setVisibleRows([]); return; }
    if (!mountedPage || mountedPage.generation !== current.generation || mountedPage.mode !== current.mode || mountedPage.preview !== current.preview) retireRows();
    mountedPage = current;
    const next = new Map<string, MountedRow>();
    const occurrences = new Map<string, number>();
    const filtered = matches();
    const rows = filtered.map((item, index) => {
      const key = occurrenceKey(occurrences, item.id);
      const state = { item, index, tracksSelection: current.tracksSelection,
        startsGroup: index > 0 && item.group !== undefined && item.group !== filtered[index - 1].group };
      let mounted = rowCache.get(key);
      const session = !!item.sessionRow;
      if (mounted && mounted.session !== session) { mounted.dispose(); mounted.row.remove(); rowCache.delete(key); mounted = undefined; }
      if (!mounted) {
        const sessionId = current.mode === 'sessions' ? `palette-session-option-${++sessionRowSequence}` : undefined;
        mounted = { session, ...mountPaletteRow(doc, state, current.mode, current.preview, sessionId, isSelected) };
      } else mounted.update(state);
      next.set(key, mounted);
      return mounted.row;
    });
    for (const [key, mounted] of rowCache) if (!next.has(key)) { mounted.dispose(); mounted.row.remove(); }
    rowCache = next;
    for (const [index, row] of rows.entries()) if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
    setVisibleRows(rows);
    // Schedule layout from this reconciliation, after the row bindings have
    // run, even when draw() published inside a batch or another render effect.
    if (pendingLayout?.page === current) createEffect(() => untrack(() => applyLayout(current, rows)));
  });

  createRenderEffect(() => {
    if (!hasPage()) return;
    const named = naming(), form = isForm(), currentMode = viewMode();
    dialog.dataset.mode = currentMode;
    inputRow.hidden = list.hidden = form;
    create.hidden = nameActions.hidden = nameHarnessLabel.hidden = !named;
    hint.hidden = named;
    remove.hidden = openItem.hidden = currentMode !== 'browse';
    list.setAttribute('aria-label', named ? 'Harness' : 'Navigation results');
    if (named) list.tabIndex = 0;
    else list.removeAttribute('tabindex');
    input.setAttribute('role', named ? 'textbox' : 'combobox');
    if (named) for (const attr of ['aria-expanded', 'aria-controls', 'aria-autocomplete']) input.removeAttribute(attr);
    else {
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-controls', 'palette-list');
      input.setAttribute('aria-autocomplete', 'list');
    }
  });
  createRenderEffect(() => {
    const index = selected(), row = visibleRows()[index];
    const target = naming() ? list : input;
    (naming() ? input : list).removeAttribute('aria-activedescendant');
    if (row) target.setAttribute('aria-activedescendant', viewMode() === 'sessions' ? row.id : `palette-option-${index}`);
    else target.removeAttribute('aria-activedescendant');
  });
  createRenderEffect(() => {
    const current = page();
    if (!current) return;
    const { loading, notice } = selectionStatus();
    const count = matches().length;
    status.hidden = isForm() || current.mode === 'inspection' && !loading && count > 0;
    input.setAttribute('aria-busy', String(current.mode !== 'name' && loading));
    let message: string;
    if (current.mode === 'name') {
      const harness = active();
      message = [notice, harness ? `Harness: ${harness.label} · ↑/↓ to choose · Enter to create · Esc to cancel` : 'No harnesses support named sessions.'].filter(Boolean).join('\n');
    } else {
      const noun = current.mode === 'commands' ? 'commands' : current.mode === 'sessions' ? 'sessions' : current.mode === 'projects' ? 'projects' : current.mode === 'inspection' ? 'servers' : current.mode === 'browse' ? 'notes' : 'options';
      message = loading ? `Loading ${noun}…` : notice || (count ? `${count} ${noun}` : current.items.length || current.mode === 'commands' ? `No matching ${noun}.` : current.mode === 'sessions' ? 'No sessions yet.' : current.mode === 'projects' ? 'No recent projects. Use Open project… (Cmd/Ctrl+O by default) to open a folder.' : 'No options available.');
    }
    if (status.textContent !== message) status.textContent = message;
  });
  createRenderEffect(() => {
    if (naming()) create.disabled = !nameIsValid();
    if (viewMode() === 'browse') {
      const { loading } = selectionStatus(), item = active();
      openItem.disabled = loading || !item; remove.disabled = loading || !item?.remove;
    }
  });
  createRenderEffect(() => {
    const body = retainedBody();
    context.hidden = !body;
    context.classList.toggle('modal-body', body?.formItems !== undefined);
    context.replaceChildren(...(body ? [body.details] : []));
    formActions.hidden = !body?.formItems;
    formActions.replaceChildren(...(body?.formItems ?? []).map((item, index, all) => {
      const button = doc.createElement('button'); button.type = 'button'; button.textContent = item.label;
      if (index !== all.length - 1) button.className = 'secondary utility-button';
      button.onclick = () => { if (body?.current() && !anotherDialog() && formActions.contains(button)) void item.run(); };
      onCleanup(() => { button.onclick = null; });
      return button;
    }));
    if (body?.formItems) context.scrollTop = 0;
    // Retained decisions can publish from inside a Solid batch. Focus the
    // form after the committed DOM is mounted, not from its publisher.
    untrack(() => body?.focus());
  });
  createRenderEffect(() => {
    const value = remainingText(); remaining.textContent = value; remaining.hidden = !value;
  });
  const inspected = createMemo(() => viewMode() === 'inspection' ? active() : undefined);
  const inspectionKey = createMemo(() => {
    const row = inspected();
    return row?.inspection ? JSON.stringify([page()?.generation, row.id]) : undefined;
  });
  const canActOnInspection = () => !disposed && !closing && dialog.open && mode === 'inspection' && !anotherDialog();
  const focusInspectionFilter = () => { if (canActOnInspection()) input.focus({ preventScroll: true }); };
  let lostInspectionFocus = false;
  createRenderEffect(() => {
    const key = inspectionKey();
    inspection.hidden = key === undefined;
    if (key !== undefined) {
      const request = generation;
      mountInspectionDetails(inspection, inspected,
        () => canActOnInspection() && request === generation && inspectionKey() === key, focusInspectionFilter);
      onCleanup(() => {
        lostInspectionFocus = inspection.contains(doc.activeElement);
        inspection.replaceChildren();
      });
    }
    if (lostInspectionFocus) { lostInspectionFocus = false; focusInspectionFilter(); }
  });
  function applyLayout(current: ViewPage, rows: HTMLElement[]): void {
    const layout = pendingLayout;
    if (!layout || layout.page !== current || mountedPage !== current) return;
    pendingLayout = undefined;
    if (disposed || closing || !dialog.open || current.generation !== generation) return;
    if (layout.restoreScroll) layout.restoreScroll();
    else revealRow(rows[selected()]);
  }
  function updateStatus(): void { setSelectionStatus({ loading, notice }); }
  function draw(preserveScroll = false, preferredId: string | null = active()?.id ?? null): void {
    const next: ViewPage = { mode, generation, items, query: input.value, preview: !!preview, tracksSelection: markerTracksSelection() };
    // A coalesced first publication has no anchor on this page yet.
    if (preserveScroll && mountedPage?.generation === generation) {
      const oldRows = [...list.children] as HTMLElement[];
      const preferredRow = oldRows.find(row => row.dataset.key === preferredId);
      const restoreScroll = captureSidebarScroll(list, preferredRow ? [preferredRow, ...oldRows.filter(row => row !== preferredRow)] : oldRows);
      pendingLayout = { page: next, restoreScroll };
    } else pendingLayout = { page: next };
    batch(() => {
      setPage(next);
      setNameText(input.value);
      setSelected(Math.max(0, matches().findIndex(item => item.id === preferredId)));
      updateStatus();
    });
    previewSelection();
  }
  function revealRow(row: HTMLElement | undefined): void {
    if (!row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }
  function previewSelection(): void {
    const item = active();
    if (preview && item?.id !== previewed) { previewed = item?.id; preview(item); }
  }
  function selection(reveal = true): void {
    if (reveal) revealRow(visibleRows()[selected()]);
    previewSelection();
  }
  function commands(): void {
    historyRequest?.abort(); historyRequest = undefined;
    endRetained(); endPreview();
    deletionControls(false);
    cancelChoice(); createNamed = undefined; selectionMarker = 'current'; invalidatePage(); mode = 'commands'; loading = false; notice = ''; items = options.commands();
    title.textContent = 'Commands'; input.placeholder = 'Type a command…'; input.setAttribute('aria-label', 'Search commands');
    input.value = commandQuery; back.hidden = true; retry.hidden = true; retryAction = undefined; draw(false, null); input.focus();
  }
  function beginPage(kind: 'sessions' | 'projects' | 'selection' | 'inspection' | 'browse', heading: string, placeholder: string, onRetry?: () => void, keepQuery = false): number | undefined {
    if (!dialog.open && !open()) return;
    historyRequest?.abort(); historyRequest = undefined;
    endRetained(); endPreview();
    deletionControls(false);
    if (mode === 'commands') commandQuery = input.value;
    cancelChoice(); createNamed = undefined; selectionMarker = 'current'; mode = kind; title.textContent = heading; input.placeholder = placeholder;
    input.setAttribute('aria-label', kind === 'sessions' ? 'Search project sessions' : heading);
    back.hidden = false; retry.hidden = !onRetry; retryAction = onRetry;
    retry.textContent = kind === 'sessions' ? 'Refresh' : 'Retry';
    loading = true; notice = ''; items = [];
    if (!keepQuery) input.value = '';
    const request = invalidatePage();
    draw(false, null); input.focus(); return request;
  }
  async function sessions(kind: 'resume' | 'open' | 'delete' = 'resume', refresh = false): Promise<void> {
    if (kind === 'delete' && !options.deleteSessions) return;
    sessionKind = kind;
    const request = beginPage('sessions', kind === 'delete' ? 'Delete sessions' : kind === 'resume' ? 'Resume session' : 'Switch session', kind === 'open' ? 'Type to filter open sessions…' : 'Type to filter project sessions…', () => { void sessions(kind, true); }, refresh);
    if (request === undefined) return;
    const history = historyRequest = new realm.AbortController();
    const publish = (page: PalettePage) => {
      if (history.signal.aborted || !dialog.open || generation !== request) return;
      if (deleting) { bufferedHistory = page; return; }
      items = page.items.filter(item => kind !== 'delete' || !options.sessionDeleted?.(item.id));
      notice = page.notice || ''; loading = false; draw(true);
    };
    try {
      const page = kind === 'delete' ? await options.deleteSessions!(history.signal, publish) : kind === 'resume' ? await options.sessions(history.signal, publish) : options.openSessions();
      if (history.signal.aborted || !dialog.open || generation !== request) return;
      publish(page);
    } catch (error) {
      if (history.signal.aborted || !dialog.open || generation !== request) return;
      failure(`Could not load sessions: ${error}. Use Refresh to retry.`);
      if (deleting) bufferedHistory = { items: bufferedHistory?.items || items, notice };
      else { loading = false; draw(true); }
    }
  }
  async function projects(refresh = false): Promise<void> {
    if (!options.projects || anotherDialog()) return;
    const request = beginPage('projects', 'Open recent project', 'Search recent projects…', () => { void projects(true); }, refresh);
    if (request === undefined) return;
    input.setAttribute('aria-label', 'Search recent projects'); retry.textContent = 'Refresh';
    try {
      const page = await options.projects();
      if (!dialog.open || generation !== request) return;
      items = page.items; notice = page.notice || '';
    } catch (error) {
      if (!dialog.open || generation !== request) return;
      failure(`Could not load projects: ${error}. Use Refresh to retry.`);
    }
    if (dialog.open && generation === request) { loading = false; draw(); }
  }
  function startInspection(heading: string, onDismiss?: () => void): InspectionRequest | undefined {
    const request = beginPage('inspection', heading, 'Search servers…');
    if (request === undefined || !dialog.open || request !== generation) return;
    dismissInspection = onDismiss;
    const current = () => !disposed && !closing && dialog.open && generation === request && mode === 'inspection';
    return {
      isCurrent: current,
      show(page) { if (current()) { items = page.items; notice = page.notice || ''; loading = false; draw(true); } },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startBrowse(heading: string, onRefresh: () => void, refresh = false) {
    const request = beginPage('browse', heading, 'Search notes…', onRefresh, refresh);
    if (request === undefined) return;
    input.setAttribute('aria-label', 'Search notes');
    retry.textContent = 'Refresh'; remove.textContent = 'Delete note…';
    const current = () => !disposed && dialog.open && generation === request && mode === 'browse';
    return {
      isCurrent: current,
      show(page: PalettePage) { if (current()) { items = page.items; notice = page.notice || ''; loading = false; draw(); } },
      error(message: string) { if (current()) { loading = false; failure(message); draw(); } },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startSelection(heading: string, onRetry: () => void, onError?: (message: string) => void, standalone = false, parent?: HTMLDialogElement): SelectionRequest | undefined {
    if (parent && (dialog.open || !parent.open || !open(parent))) return;
    const request = beginPage('selection', heading, 'Type to filter…', onRetry);
    if (request === undefined) return;
    if (standalone) { back.hidden = true; retry.hidden = true; }
    const current = () => !disposed && dialog.open && generation === request && mode === 'selection';
    let accepted = false;
    const selectionFailure = (message: string) => {
      loading = false;
      if (onError) { closeInteraction(); onError(message); }
      else { failure(message); draw(); }
    };
    const chooseItems: SelectionRequest['chooseItems'] = (values, selectedValue, guidance, marker = 'current') => {
      if (!current()) return Promise.resolve(undefined);
      return new Promise(resolve => {
        cancelChoice(); resolveChoice = resolve; selectionMarker = marker;
        items = values.map(value => ({ ...value, current: marker === 'current' && value.id === selectedValue,
          keywords: [value.keywords, marker === 'current' && value.id === selectedValue ? 'Current' : undefined].filter(Boolean).join(' ') || undefined,
          run: () => { accepted = true; resolve(value.id); } }));
        loading = false; notice = guidance || ''; draw(false, selectedValue ?? null);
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
      finish() { if (current() && loading) selectionFailure('No choices were provided. Retry when the session is ready.'); },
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
    const current = () => !disposed && !closing && dialog.open && generation === request && mode === 'selection';
    const focus = () => {
      if (!current() || anotherDialog()) return;
      const target = presentation === 'form'
        ? context.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') || formActions.querySelector('button')
        : input;
      target?.focus({ preventScroll: true });
    };
    return {
      isCurrent: current,
      show(page, details) {
        if (!current()) return;
        setRetainedBody({ details, current, focus, formItems: presentation === 'form' ? page.items : undefined });
        if (presentation !== 'form') {
          items = page.items.map(item => ({ ...item, next: true, run: () => { if (current()) return item.run(); } }));
          input.value = ''; notice = page.notice || ''; loading = false;
          draw(false, null);
        }
      },
      query() { return current() ? input.value : ''; },
      remaining(text) { if (current()) setRemainingText(text); },
      focus,
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function startPreviewSelection(heading: string, onRetry: (() => void) | undefined, onPreview: (item?: PaletteItem) => void, onCancel: () => void, parent?: HTMLDialogElement): PreviewSelectionRequest | undefined {
    if (!dialog.open && !open(parent?.open ? parent : undefined)) return;
    const request = beginPage('selection', heading, 'Type to filter themes…', onRetry || (() => {}));
    if (request === undefined) return;
    preview = onPreview; cancelPreview = onCancel;
    dialog.dataset.preview = 'theme'; hint.textContent = 'Esc to restore';
    const current = () => !disposed && dialog.open && generation === request && mode === 'selection';
    retry.textContent = 'Refresh'; retry.hidden = !onRetry;
    return {
      isCurrent: current,
      show(page, currentId) {
        if (!current()) return;
        items = page.items; notice = page.notice || ''; loading = false;
        draw(false, matches().length ? active()?.id ?? null : currentId ?? null);
      },
      error(message) { if (current()) { loading = false; failure(message); updateStatus(); } },
      cancel() { if (current()) closeInteraction(); },
    };
  }
  function namedSession(onCreate: (name: string, harness: string) => void | Promise<void>, choices: { harnesses: readonly { id: string; label: string }[]; current: string; notice?: string }): void {
    if (anotherDialog()) return;
    if (!dialog.open && !open()) return;
    historyRequest?.abort(); historyRequest = undefined;
    deletionControls(false);
    if (mode === 'commands') commandQuery = input.value;
    endRetained(); endPreview(); cancelChoice(); invalidatePage(); mode = 'name'; createNamed = onCreate; composing = false;
    title.textContent = 'New named session'; input.placeholder = 'Session name…'; input.setAttribute('aria-label', 'Session name');
    input.value = ''; back.hidden = true; retry.hidden = true; retryAction = undefined;
    loading = false; notice = choices.notice || '';
    items = choices.harnesses.map(harness => ({ ...harness, run() {} }));
    draw(false, choices.current); input.focus();
  }
  function submitName(): void {
    if (!dialog.open || mode !== 'name' || !createNamed || composing || !validName() || anotherDialog()) return;
    const action = createNamed, name = input.value.trim(), harness = active()!.id;
    // Use the same post-close action boundary as selection, not a prompt.
    closeInteraction(() => action(name, harness));
  }
  function open(parent?: HTMLDialogElement): boolean {
    if (disposed || closing || !options.canOpen() || [...doc.querySelectorAll('dialog[open]')].some(node => node !== parent)) return false;
    parentDialog = parent;
    opener = doc.activeElement instanceof realm.HTMLElement ? doc.activeElement : undefined;
    commandQuery = '';
    showModal(dialog); interactionOpen = true; commands(); return true;
  }
  function choose(index = selected()): void {
    const item = matches()[index];
    if (!dialog.open || !item || loading || deleting || anotherDialog()) return;
    if (mode === 'inspection' || mode === 'name') { setSelected(index); selection(); return; }
    if (markerTracksSelection()) { setSelected(index); selection(false); }
    if (mode === 'commands') options.ranking?.record(item.id);
    if (item.next) {
      if (dismissRetained) { setSelected(index); selection(); }
      void item.run(); return;
    }
    if (mode === 'sessions' && sessionKind === 'delete') {
      if (selected() !== index) { setSelected(index); selection(); }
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
        items = (buffered?.items || items).filter(item => !options.sessionDeleted?.(item.id));
        if (buffered) { notice = buffered.notice || ''; loading = false; }
        const survivors = new Set(filterItems(items).map(item => item.id));
        const preferred = selectedId && survivors.has(selectedId) ? selectedId : neighbors.find(id => survivors.has(id));
        if (failure) { if (options.error) options.error(failure, 'Delete sessions'); else notice = [failure, notice].filter(Boolean).join(' '); }
        draw(true, preferred);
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
    if (count) setSelected(index => (index + (key === 'ArrowDown' ? 1 : -1) + count) % count);
    selection();
  }
  input.addEventListener('compositionstart', () => { composing = true; }, { signal });
  input.addEventListener('compositionend', () => { composing = false; }, { signal });
  input.addEventListener('input', () => {
    if (mode === 'name') { setNameText(input.value); return; }
    draw(false, null);
  }, { signal });
  dialog.addEventListener('keydown', event => {
    if (!dialog.open || event.isComposing || event.keyCode === 229 || mode === 'name' && composing || anotherDialog()) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeInteraction(); }
    else if (mode === 'name' && navigateDialogActions(event, cancelName, create)) return;
    else if (mode === 'name' && (event.target === input || event.target === list) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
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
    if (mode === 'browse') { setSelected(Number(row.dataset.index)); selection(); }
    else choose(Number(row.dataset.index));
  }, { signal });
  list.addEventListener('dblclick', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (mode === 'browse' && row) choose(Number(row.dataset.index));
  }, { signal });
  list.addEventListener('mousemove', event => {
    if ((!preview && mode !== 'inspection' && !markerTracksSelection()) || !dialog.open || anotherDialog()) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (row && selected() !== Number(row.dataset.index)) { setSelected(Number(row.dataset.index)); selection(!markerTracksSelection()); }
  }, { signal });
  create.addEventListener('click', submitName, { signal });
  cancelName.addEventListener('click', () => closeInteraction(), { signal });
  back.addEventListener('click', () => { if (parentDialog) closeInteraction(); else commands(); }, { signal });
  retry.addEventListener('click', () => retryAction?.(), { signal });
  openItem.addEventListener('click', () => { if (mode === 'browse') choose(); }, { signal });
  remove.addEventListener('click', () => {
    const action = active()?.remove;
    if (action && dialog.open && mode === 'browse' && !loading && !anotherDialog()) closeInteraction(action);
  }, { signal });
  win.addEventListener('keydown', event => {
    if (options.shortcuts === false || event.defaultPrevented) return;
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'p' || event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (dialog.open) { event.preventDefault(); return; }
    if (open()) event.preventDefault();
  }, { signal });
  return { get isDeleting() { return dialog.open && mode === 'sessions' && sessionKind === 'delete' && deleting; }, open, projects, close: () => closeInteraction(), sessions: () => sessions('resume'), openSessions: () => sessions('open'), deleteSessions: () => sessions('delete'), namedSession, startSelection, startRetainedSelection, startInspection, startBrowse, startPreviewSelection, whenCloseSettles: () => closeFinished, dispose: () => {
    if (disposed) return;
    disposed = true; resolveClose?.(); resolveClose = undefined; closeFinished = undefined;
    historyRequest?.abort(); bufferedHistory = undefined; endRetained(); endPreview();
    cancelChoice(); createNamed = undefined; invalidatePage(); retirePageView();
    controller.abort(); disposeView();
  } };
}

/** One retained detail view per selected server. Updating feedback must not
 * replace its text selection, scroll container, live region or action targets. */
function mountInspectionDetails(section: HTMLElement, item: () => PaletteItem | undefined, canAct: () => boolean, focusFilter: () => void): void {
  const doc = section.ownerDocument;
  const title = doc.createElement('h3'), fields = doc.createElement('dl'), text = doc.createElement('pre');
  const actions = doc.createElement('div'); actions.className = 'palette-inspection-actions';
  const feedback = doc.createElement('p'); feedback.className = 'palette-inspection-feedback'; feedback.setAttribute('role', 'status');
  section.append(title, fields, feedback);
  const detail = () => item()?.inspection;
  const label = createMemo(() => item()?.label ?? '');
  const fieldValues = createMemo(() => detail()?.fields);
  const actionValues = createMemo(() => detail()?.actions);
  const description = createMemo(() => detail()?.text);
  const message = createMemo(() => detail()?.feedback);
  createRenderEffect(() => { title.textContent = label(); });
  createRenderEffect(() => {
    const value = description();
    if (value) {
      text.textContent = value;
      if (!text.parentNode) fields.after(text);
    } else text.remove();
  });
  createRenderEffect(() => {
    const value = message();
    feedback.textContent = value ?? '';
    feedback.hidden = !value;
  });

  const mountedFields = new Map<string, { term: HTMLElement; description: HTMLElement }>();
  createRenderEffect(() => {
    const keys = new Map<string, number>(), keep = new Set<string>();
    for (const [index, [label, value]] of (fieldValues() ?? []).entries()) {
      const key = occurrenceKey(keys, label); keep.add(key);
      let field = mountedFields.get(key);
      if (!field) {
        const term = doc.createElement('dt'); term.textContent = label;
        field = { term, description: doc.createElement('dd') }; mountedFields.set(key, field);
      }
      if (field.description.textContent !== value) field.description.textContent = value;
      if (fields.children[index * 2] !== field.term) fields.insertBefore(field.term, fields.children[index * 2] ?? null);
      if (fields.children[index * 2 + 1] !== field.description) fields.insertBefore(field.description, fields.children[index * 2 + 1] ?? null);
    }
    for (const [key, field] of mountedFields) if (!keep.has(key)) {
      field.term.remove(); field.description.remove(); mountedFields.delete(key);
    }
  });

  interface MountedAction { button: HTMLButtonElement; action: InspectionAction; }
  const mountedActions = new Map<string, MountedAction>();
  const retireAction = (mounted: MountedAction) => { mounted.button.onclick = null; mounted.button.remove(); };
  createRenderEffect(() => {
    const keys = new Map<string, number>(), keep = new Set<string>();
    const focused = actions.contains(doc.activeElement) ? doc.activeElement as HTMLButtonElement : undefined;
    const values = actionValues() ?? [];
    for (const [index, action] of values.entries()) {
      const key = occurrenceKey(keys, action.label); keep.add(key);
      let mounted = mountedActions.get(key);
      if (!mounted) {
        const button = doc.createElement('button'); button.type = 'button'; button.className = 'secondary'; button.textContent = action.label;
        const entry = { button, action }; mountedActions.set(key, entry); mounted = entry;
        button.onclick = () => {
          const current = entry.action;
          if (canAct() && !current.busy && !current.disabledReason && section.contains(button)) current.run();
        };
      }
      mounted.action = action;
      const { button } = mounted;
      // A native disabled transition blurs the focused control. Keep only
      // that pending button focusable, with an execution guard and aria state.
      const retainFocus = action.busy && button === focused;
      button.disabled = !!(action.busy || action.disabledReason) && !retainFocus;
      if (retainFocus) {
        button.setAttribute('aria-disabled', 'true');
        button.style.opacity = '.55'; button.style.cursor = 'default';
      } else {
        button.removeAttribute('aria-disabled');
        button.style.removeProperty('opacity'); button.style.removeProperty('cursor');
      }
      if (action.disabledReason) button.title = action.disabledReason;
      else button.removeAttribute('title');
      if (actions.children[index] !== button) actions.insertBefore(button, actions.children[index] ?? null);
    }
    for (const [key, mounted] of mountedActions) if (!keep.has(key)) { retireAction(mounted); mountedActions.delete(key); }
    if (!values.length) actions.remove();
    else if (!actions.parentNode) section.insertBefore(actions, feedback);
    if (focused && canAct()) {
      if (focused.disabled || !actions.contains(focused)) focusFilter();
      else if (doc.activeElement !== focused) focused.focus({ preventScroll: true });
    }
  });
  onCleanup(() => { for (const { button } of mountedActions.values()) button.onclick = null; });
}

function occurrenceKey(seen: Map<string, number>, id: string): string {
  const occurrence = seen.get(id) ?? 0;
  seen.set(id, occurrence + 1);
  return JSON.stringify([id, occurrence]);
}
