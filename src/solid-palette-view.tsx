import { batch, createEffect, createMemo, createRenderEffect, createSelector, createSignal, For, on, onCleanup, untrack } from 'solid-js';
import type { InspectionAction, PaletteItem, PalettePage } from './command-palette';
import { vscodeMruRanking, type CommandRanking } from './command-ranking';
import { mountPaletteRows, type PaletteMode } from './solid-palette-row';
import { sessionStatusPresentation } from './session-sidebar';
import { captureSidebarScroll } from './session-recency';

interface Page extends PalettePage {
  mode: PaletteMode;
  generation: number;
  loading?: boolean;
  preview?: boolean;
  tracksSelection?: boolean;
  unnamedHarnesses?: ReadonlySet<string>;
}

export function createPaletteView(dialog: HTMLDialogElement, ranking: CommandRanking | undefined,
  anotherDialog: () => boolean, isCurrent: (generation: number) => boolean) {
  const doc = dialog.ownerDocument;
  const input = dialog.querySelector<HTMLInputElement>('#palette-input')!;
  const list = dialog.querySelector<HTMLElement>('#palette-list')!;
  const title = dialog.querySelector<HTMLElement>('#palette-title')!;
  const status = dialog.querySelector<HTMLElement>('#palette-status')!;
  const back = dialog.querySelector<HTMLButtonElement>('#palette-back')!;
  const retry = dialog.querySelector<HTMLButtonElement>('#palette-refresh')!;
  const create = dialog.querySelector<HTMLButtonElement>('#palette-create')!;
  const hint = dialog.querySelector<HTMLElement>('#palette-hint')!;
  const remove = <button id="palette-remove" type="button" class="secondary" hidden>Delete note…</button> as HTMLButtonElement;
  const openItem = <button id="palette-open-item" type="button" class="secondary" hidden>Open note</button> as HTMLButtonElement;
  retry.after(openItem, remove);
  const nameHarnessLabel = <span id="palette-name-harness-label" hidden>Harness</span> as HTMLElement;
  list.before(nameHarnessLabel);
  const nameActions = <div class="modal-actions" hidden/> as HTMLDivElement;
  const cancelName = <button type="button" class="secondary utility-button">Cancel</button> as HTMLButtonElement;
  dialog.append(nameActions);
  nameActions.append(cancelName, create);
  const inspection = <section id="palette-inspection" aria-label="Selected item details" hidden/> as HTMLElement;
  list.after(inspection);
  const context = <section id="palette-context" role="region" aria-label="Choice context" hidden/> as HTMLElement;
  const inputRow = input.parentElement!;
  inputRow.before(context);
  const inspectionControls = <section id="palette-inspection-controls" aria-label="MCP configuration controls" hidden/> as HTMLElement;
  inputRow.after(inspectionControls);
  const formActions = <div class="modal-actions" hidden/> as HTMLDivElement;
  dialog.append(formActions);
  const remaining = <span id="palette-remaining" hidden/> as HTMLElement;
  hint.before(remaining);

  // The native field owns editing/IME. Read its value on input and page entry;
  // no reactive binding ever writes a query back into the field.
  const [page, setPage] = createSignal<Page>();
  const [query, setQuery] = createSignal('');
  const [selected, setSelected] = createSignal(0);
  const isSelected = createSelector(selected);
  const [remainingText, setRemainingText] = createSignal('');
  const [retainedBody, setRetainedBody] = createSignal<{ details: HTMLElement; formItems?: PaletteItem[]; current(): boolean; focus(): void }>();
  const hasPage = createMemo(() => page() !== undefined);
  const mode = createMemo(() => page()?.mode ?? 'commands');
  const naming = createMemo(() => mode() === 'name');
  const isForm = createMemo(() => retainedBody()?.formItems !== undefined);
  const tracksSelection = createMemo(() => !!page()?.tracksSelection);
  const preview = createMemo(() => !!page()?.preview);
  const matches = createMemo(() => {
    const current = page();
    if (!current) return [];
    if (current.mode === 'name') return current.items;
    const text = query();
    const filtered = filterItems(current.items, text);
    return current.mode === 'commands' ? untrack(() => (ranking?.strategy ?? vscodeMruRanking)
      .rank(filtered, { query: text, usage: ranking?.usage() ?? [] })) : filtered;
  });
  const active = createMemo(() => matches()[selected()]);
  const unnamed = createMemo(() => {
    const harness = active();
    return !!harness && page()?.unnamedHarnesses?.has(harness.id) === true;
  });
  function validName(value: string): boolean { return !!active() && (unnamed() || !!value.trim() && !/[\r\n\0]/.test(value)); }

  function filterItems(values: PaletteItem[], query = input.value): PaletteItem[] {
    const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return values.filter(item => item.alwaysVisible || words.every(word => `${item.label} ${item.badge || ''} ${item.detail || ''} ${item.sessionRow ? sessionStatusPresentation(item.sessionRow.status).label : ''} ${item.sessionRow?.harnessLabel || ''} ${item.sessionRow?.open ? 'Open' : ''} ${item.projectOpen ? 'Open' : ''} ${item.keywords || ''}`.toLocaleLowerCase().includes(word)));
  }

  let sessionRowSequence = 0;
  let keepMarkup = false;
  let committedGeneration: number | undefined;
  let pendingLayout: { restoreScroll?: () => void } | undefined;
  const pageGeneration = createMemo(() => page()?.generation);
  createRenderEffect(on(pageGeneration, generation => {
    if (!keepMarkup || generation !== undefined) list.replaceChildren();
    if (generation !== undefined) mountPaletteRows(list, mode(), matches, tracksSelection, preview, isSelected,
      () => `palette-session-option-${++sessionRowSequence}`);
    // A retained decision can publish inside a render effect. Subscribe to
    // layout only after the page's keyed list has established its bindings.
    createEffect(on(page, current => {
      const layout = pendingLayout;
      pendingLayout = undefined;
      if (!current || !layout || !isCurrent(current.generation)) return;
      committedGeneration = current.generation;
      if (layout.restoreScroll) layout.restoreScroll();
      else revealSelection();
    }));
    createEffect(() => {
      const current = page();
      const index = selected(), row = current && list.children[index];
      const target = naming() ? list : input;
      (naming() ? input : list).removeAttribute('aria-activedescendant');
      if (row) target.setAttribute('aria-activedescendant', row.id);
      else target.removeAttribute('aria-activedescendant');
    });
  }));
  onCleanup(() => { list.replaceChildren(); context.replaceChildren(); formActions.replaceChildren(); });

  function retirePageView(keepCandidate = false) {
    // Acceptance leaves only the final painted creation marker in the closed
    // dialog. Disposing the page releases all live row owners and callbacks.
    keepMarkup = keepCandidate;
    pendingLayout = undefined;
    committedGeneration = undefined;
    setPage(undefined);
  }
  function draw(next: Page, preserveScroll = false, preferredId: string | null = active()?.id ?? null) {
    // A coalesced first publication has no anchor on this page yet.
    if (preserveScroll && committedGeneration === next.generation) {
      const oldRows = [...list.children] as HTMLElement[];
      const preferredRow = oldRows.find(row => row.dataset.key === preferredId);
      const anchors = preferredRow ? [preferredRow, ...oldRows.filter(row => row !== preferredRow)] : oldRows;
      pendingLayout = { restoreScroll: captureSidebarScroll(list, anchors) };
    } else pendingLayout = {};
    batch(() => {
      setPage(next);
      setQuery(input.value);
      setSelected(Math.max(0, matches().findIndex(item => item.id === preferredId)));
    });
  }
  function editQuery() {
    const current = page();
    if (!current) return;
    if (current.mode === 'name') setQuery(input.value);
    else draw({ ...current }, false, null);
  }
  function revealSelection() {
    const row = list.children[selected()] as HTMLElement | undefined;
    if (!row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }

  createRenderEffect(() => {
    if (!hasPage()) return;
    const named = naming(), form = isForm(), currentMode = mode();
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
    const current = page();
    if (!current) return;
    const { loading, notice } = current;
    const count = matches().length;
    status.hidden = isForm() || current.mode === 'inspection' && !loading && count > 0;
    input.setAttribute('aria-busy', String(current.mode !== 'name' && !!loading));
    let message: string;
    if (current.mode === 'name') {
      const harness = active();
      message = [notice, harness ? `Harness: ${harness.label}${unnamed() ? ' (creates without a name)' : ''} · ↑/↓ to choose · Enter to create · Esc to cancel` : 'No harnesses support named sessions.'].filter(Boolean).join('\n');
    } else {
      const noun = current.mode === 'commands' ? 'commands' : current.mode === 'sessions' ? 'sessions' : current.mode === 'projects' ? 'projects' : current.mode === 'inspection' ? 'servers' : current.mode === 'browse' ? 'notes' : 'options';
      message = loading ? `Loading ${noun}…` : notice || (count ? `${count} ${noun}` : current.items.length || current.mode === 'commands' ? `No matching ${noun}.` : current.mode === 'sessions' ? 'No sessions yet.' : current.mode === 'projects' ? 'No recent projects. Use Open project… (Cmd/Ctrl+O by default) to open a folder.' : 'No options available.');
    }
    if (status.textContent !== message) status.textContent = message;
  });
  createRenderEffect(() => {
    input.readOnly = naming() && unnamed();
    if (naming()) create.disabled = !validName(query());
    if (mode() === 'browse') {
      const loading = page()?.loading, item = active();
      openItem.disabled = loading || !item; remove.disabled = loading || !item?.remove;
    }
  });
  createRenderEffect(() => {
    const body = retainedBody();
    context.hidden = !body;
    context.classList.toggle('modal-body', body?.formItems !== undefined);
    context.replaceChildren(...(body ? [body.details] : []));
    formActions.hidden = !body?.formItems;
    formActions.replaceChildren(...(body?.formItems ?? []).map((item, index, all) =>
      <button type="button" class={index !== all.length - 1 ? 'secondary utility-button' : undefined}
        on:click={event => {
          if (body?.current() && !anotherDialog() && formActions.contains(event.currentTarget)) void item.run();
        }}>{item.label}</button> as HTMLButtonElement));
    if (body?.formItems) context.scrollTop = 0;
    // Retained decisions can publish from inside a Solid batch. Focus the
    // form after the committed DOM is mounted, not from its publisher.
    untrack(() => body?.focus());
  });
  createRenderEffect(() => {
    const value = remainingText(); remaining.textContent = value; remaining.hidden = !value;
  });
  const inspected = createMemo(() => mode() === 'inspection' ? active() : undefined);
  const inspectionKey = createMemo(() => {
    const row = inspected();
    return row?.inspection ? JSON.stringify([page()?.generation, row.id]) : undefined;
  });
  const canActOnInspection = () => mode() === 'inspection' && !anotherDialog() && isCurrent(pageGeneration()!);
  const focusInspectionFilter = () => { if (canActOnInspection()) input.focus({ preventScroll: true }); };
  const controls = createMemo(() => mode() === 'inspection' ? page()?.inspectionControls : undefined);
  const controlsDescription = <p class="palette-inspection-feedback" hidden={!controls()}>{controls()?.description ?? ''}</p> as HTMLElement;
  const controlsFeedback = inspectionFeedback(() => controls()?.feedback);
  inspectionControls.append(controlsDescription, controlsFeedback);
  createRenderEffect(() => { inspectionControls.hidden = !controls(); });
  mountInspectionActions(inspectionControls, controlsDescription, () => controls()?.actions, canActOnInspection, focusInspectionFilter);
  let lostInspectionFocus = false;
  createRenderEffect(() => {
    const key = inspectionKey();
    inspection.hidden = key === undefined;
    if (key !== undefined) {
      mountInspectionDetails(inspection, inspected,
        () => canActOnInspection() && inspectionKey() === key, focusInspectionFilter);
      onCleanup(() => {
        lostInspectionFocus = inspection.contains(doc.activeElement);
        inspection.replaceChildren();
      });
    }
    if (lostInspectionFocus) { lostInspectionFocus = false; focusInspectionFilter(); }
  });
  return {
    input, list, title, back, retry, create, cancelName, openItem, remove, hint, context, formActions,
    page, mode, matches, active, selected, setSelected, tracksSelection, validName, filterItems,
    setRetainedBody, setRemainingText, editQuery, draw, retirePageView, revealSelection,
    showError(notice: string) { setPage(current => current && { ...current, loading: false, notice }); },
  };
}

/** One retained detail view per selected server. Updating feedback must not
 * replace its text selection, scroll container, live region or action targets. */
function mountInspectionDetails(section: HTMLElement, item: () => PaletteItem | undefined, canAct: () => boolean, focusFilter: () => void): void {
  const detail = () => item()?.inspection;
  const fields = createMemo(() => {
    const seen = new Map<string, number>();
    return new Map(detail()?.fields.map(pair => [occurrenceKey(seen, pair[0]), pair]));
  });
  const feedback = inspectionFeedback(() => detail()?.feedback);
  const title = <h3>{item()?.label}</h3> as HTMLElement;
  const values = <dl><For each={[...fields().keys()]}>{key => {
    const pair = () => fields().get(key);
    return <><dt>{pair()?.[0]}</dt><dd>{pair()?.[1]}</dd></>;
  }}</For></dl> as HTMLElement;
  const text = <pre hidden={!detail()?.text} tabIndex={0}>{detail()?.text}</pre> as HTMLElement;
  section.append(title, values, feedback, text);
  mountInspectionActions(section, feedback, () => detail()?.actions, canAct, focusFilter);
}

function inspectionFeedback(message: () => string | undefined): HTMLElement {
  return <p class="palette-inspection-feedback" role="status" hidden={!message()}>{message() ?? ''}</p> as HTMLElement;
}

function mountInspectionActions(section: HTMLElement, before: HTMLElement, actionValues: () => readonly InspectionAction[] | undefined,
  canAct: () => boolean, focusFilter: () => void): void {
  const doc = section.ownerDocument;
  const actions = <div class="palette-inspection-actions"/> as HTMLDivElement;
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
    else if (!actions.parentNode) section.insertBefore(actions, before);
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
