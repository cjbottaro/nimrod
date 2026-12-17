import { batch, createMemo, createRenderEffect, createRoot, createSignal, mapArray, onCleanup } from 'solid-js';
import { reconcileRetainedChildren } from './solid-retained-dom';
import { showModal, closeModal } from './modal-motion';
import { confirmationKey, labelDialogAction, navigateDialogActions } from './dialog-actions';
import { ACTIONS, actionsForWindow, bindingsFor, bindingConflicts, isMac, recordBinding, shortcutLabel, type ActionId, type KeyOverrides } from './keybindings';

/** Settings-only editor. Host commits against a fresh snapshot, not this UI's stale copy. */
export function installKeybindingEditor(window: Window, content: HTMLElement, host: {
  read(): KeyOverrides;
  save(id: ActionId, bindings: readonly string[] | undefined, reassign: boolean): Promise<void>;
  resetAll?(): Promise<void>;
  error?(message?: string): void;
}, accepts: (action: typeof ACTIONS[number]) => boolean = () => true) {
  return createRoot(dispose => {
    const document = content.ownerDocument, mac = isMac(window);
    const section = document.createElement('section'); section.id = 'keybindings-section'; section.setAttribute('aria-labelledby', 'keybindings-title');
    section.innerHTML = `<h2 id="keybindings-title">Keybindings</h2><p class="settings-description">Search actions or shortcuts. Changes apply immediately after saving.</p><div class="keybinding-toolbar"><input id="keybinding-search" type="search" aria-label="Search keybindings" placeholder="Search actions or shortcuts…"><button id="keybinding-reset-all" type="button" class="secondary utility-button">Reset all…</button></div><p class="settings-hint">Cmd on macOS, Ctrl on Linux. Project shortcuts pause while dialogs are open. Composer text editing and native menu shortcuts are not customizable here.</p><div id="keybinding-list"></div><p id="keybinding-status" role="status"></p>`;
    section.className = 'settings-panel'; section.dataset.category = 'keybindings';
    section.setAttribute('role', 'tabpanel'); section.setAttribute('aria-labelledby', 'settings-category-keybindings'); section.tabIndex = 0; section.hidden = true;
    content.insertBefore(section, content.querySelector('[data-category="runtime"]'));
    const recorder = document.createElement('dialog'); recorder.id = 'keybinding-recorder'; recorder.className = 'nimrod-modal modal-stack'; recorder.setAttribute('aria-labelledby', 'keybinding-recorder-title');
    recorder.innerHTML = `<h2 id="keybinding-recorder-title" class="modal-title"></h2><p id="keybinding-recorder-help" class="modal-description"></p><input id="keybinding-record" readonly aria-label="Record shortcut" placeholder="Press a shortcut…" autocomplete="off"><p id="keybinding-conflicts" class="modal-description modal-body" role="status"></p><label id="keybinding-reassign-label" hidden><input id="keybinding-reassign" type="checkbox"> Reassign: remove these shortcuts from the listed actions</label><div class="modal-actions"><button id="keybinding-cancel" type="button" class="secondary">Cancel</button><button id="keybinding-save" type="button">Save</button></div>`;
    document.body.append(recorder);
    const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const search = get<HTMLInputElement>('keybinding-search'), list = get('keybinding-list'), status = get('keybinding-status');
    const input = get<HTMLInputElement>('keybinding-record'), save = get<HTMLButtonElement>('keybinding-save'), reassign = get<HTMLInputElement>('keybinding-reassign');
    const events = new document.defaultView!.AbortController();
    const { signal } = events;
    let disposed = false;
    type Edit = { id: ActionId; index?: number; reset?: boolean };
    const [draft, setDraft] = createSignal<{ action?: Edit; original: readonly string[] }>();
    const [candidate, setCandidate] = createSignal<string>();
    const [recorderNotice, setRecorderNotice] = createSignal('');
    const [approved, setApproved] = createSignal<string>();
    const notice = (message: string, error = false) => {
      if (error && host.error) { status.textContent = ''; status.classList.remove('error'); host.error(message); }
      else { status.textContent = message; status.classList.toggle('error', error); }
    };
    const [saving, setSaving] = createSignal(false);
    const [query, setQuery] = createSignal('');
    const [actions, setActions] = createSignal(actionsForWindow(window).filter(accepts));
    // The host can mutate its overrides object in place. Own a snapshot for diffing.
    const snapshot = () => Object.fromEntries(Object.entries(host.read()).map(([id, bindings]) => [id, [...bindings]]));
    const [overrides, setOverrides] = createSignal<KeyOverrides>(snapshot(), {
      equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    });
    const reload = (force = false) => {
      if (disposed) return;
      batch(() => {
        if (force) setActions(actionsForWindow(window).filter(accepts));
        setOverrides(snapshot());
      });
    };
    const restore = (focused: Element | null) => {
      if (!focused || document.querySelector('dialog[open]:not(#settings-page)')) return;
      const label = focused.getAttribute('aria-label');
      const replacement = [...list.querySelectorAll<HTMLButtonElement>('button')].find(button => button.getAttribute('aria-label') === label && !button.disabled);
      (replacement ?? search).focus({ preventScroll: true });
    };
    const rows = mapArray(actions, action => {
      const row = document.createElement('div'); row.className = 'keybinding-row'; row.dataset.action = action.id;
      const description = document.createElement('div'); description.className = 'keybinding-description';
      const label = document.createElement('strong'); label.textContent = action.label;
      const scope = document.createElement('small');
      description.append(label, scope);
      const controls = document.createElement('div'); controls.className = 'keybinding-buttons';
      row.append(description, controls);
      const modified = createMemo(() => overrides()[action.id] !== undefined);
      const bindings = createMemo<readonly string[], undefined>(() => {
        // Unregistration can coincide with a preferences broadcast, before row disposal.
        return ACTIONS.includes(action) ? bindingsFor(action.id, overrides()) : [];
      }, undefined, {
        equals: (a, b) => a.length === b.length && a.every((binding, index) => binding === b[index]),
      });
      createRenderEffect(() => {
        scope.textContent = `${action.scope === 'app' ? 'App' : 'Project'}${modified() ? ' · Modified' : ''}`;
      });
      const button = (text: string, aria: string, run: () => void, reset = false) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary utility-button';
        button.textContent = text; button.setAttribute('aria-label', aria);
        button.addEventListener('click', run);
        onCleanup(() => button.removeEventListener('click', run));
        createRenderEffect(() => { button.disabled = saving() || reset && !modified(); });
        return button;
      };
      const shortcuts = mapArray(bindings, (binding, index) => {
        const shortcut = shortcutLabel(binding, mac);
        return [
          button(shortcut, `Change ${action.label} shortcut ${shortcut}`, () => open({ id: action.id, index: index() })),
          button('×', `Remove ${action.label} shortcut ${shortcut}`, () => {
            const remaining = bindingsFor(action.id, host.read()).filter(value => value !== binding);
            void commit(() => host.save(action.id, remaining, false));
          }),
        ];
      });
      const none = document.createElement('span'); none.textContent = 'Unbound';
      const add = button('Add', `Add shortcut for ${action.label}`, () => open({ id: action.id }));
      const reset = button('Reset', `Reset ${action.label}`, () => open({ id: action.id, reset: true }), true);
      createRenderEffect(() => {
        const focused = controls.contains(document.activeElement) ? document.activeElement : null;
        const buttons = shortcuts().flat();
        reconcileRetainedChildren(controls, [...(buttons.length ? buttons : [none]), add, reset]);
        if (focused && !controls.contains(focused)) restore(focused);
      });
      const keywords = createMemo(() => `${action.label} ${action.keywords ?? ''} ${action.id} ${bindings().map(binding => `${binding} ${shortcutLabel(binding, mac)}`).join(' ')} ${modified() ? 'modified' : ''}`.toLowerCase());
      return { row, visible: createMemo(() => keywords().includes(query())) };
    });
    const empty = document.createTextNode('No matching actions.');
    createRenderEffect(() => {
      const focused = list.contains(document.activeElement) ? document.activeElement : null;
      const visible = rows().filter(item => item.visible()).map(item => item.row);
      reconcileRetainedChildren(list, visible.length ? visible : [empty]);
      if (focused && !list.contains(focused)) restore(focused);
    });
    createRenderEffect(() => {
      get<HTMLButtonElement>('keybinding-reset-all').disabled = saving() || !Object.keys(overrides()).length;
    });
    const proposed = createMemo(() => {
      const edit = draft();
      if (!edit?.action || edit.action.reset) return;
      const bindings = [...edit.original], binding = candidate();
      if (binding) {
        if (edit.action.index === undefined) bindings.push(binding);
        else bindings[edit.action.index] = binding;
      }
      return bindings;
    });
    const review = createMemo(() => {
      const edit = draft();
      if (!edit?.action) return;
      const id = edit.action.id;
      const action = actions().find(item => item.id === id);
      if (!action) return;
      const current = overrides();
      const stale = JSON.stringify(edit.original) !== JSON.stringify(bindingsFor(id, current));
      const conflicts = bindingConflicts(id, proposed() ?? action.defaults, current, mac);
      const names = new Set(conflicts.map(conflict => ACTIONS.find(item => item.id === conflict.id)!.label));
      return {
        stale,
        signature: conflicts.length ? JSON.stringify(conflicts) : undefined,
        message: conflicts.length ? `Also assigned to: ${[...names].join(', ')}.` : '',
      };
    });
    createRenderEffect(() => {
      const value = review();
      if (draft()?.action && !value) {
        save.disabled = true;
        if (recorder.open) closeModal(recorder);
        return;
      }
      // Approval belongs to the exact reviewed conflicts. Revocation is permanent
      // even if a later broadcast reintroduces the same conflicting shortcuts.
      if (approved() !== value?.signature) setApproved(undefined);
      reassign.checked = !!approved();
      get('keybinding-reassign-label').hidden = !value?.signature;
      const action = draft()?.action;
      save.disabled = saving() || !!value?.stale || !!action && !action.reset && !candidate() || !!value?.signature && !approved();
    });
    createRenderEffect(() => {
      const value = review();
      get('keybinding-conflicts').textContent = value?.stale
        ? 'This action changed in settings.json. Cancel and reopen to edit its updated shortcuts.'
        : [recorderNotice(), value?.message].filter(Boolean).join(' ');
    });
    createRenderEffect(() => {
      const binding = candidate();
      input.value = binding ? shortcutLabel(binding, mac) : '';
    });
    function open(action?: Edit) {
      if (disposed || saving() || recorder.open || document.querySelector('dialog[open]:not(#settings-page)')) return;
      const resetAll = !action;
      batch(() => {
        reload();
        setDraft({ action, original: action ? [...bindingsFor(action.id, overrides())] : [] });
        setCandidate(undefined); setApproved(undefined); setRecorderNotice('');
      });
      get('keybinding-recorder-title').textContent = action ? `${action.reset ? 'Reset' : 'Edit'} ${ACTIONS.find(item => item.id === action.id)!.label}` : 'Reset all keybindings?';
      get('keybinding-recorder-help').textContent = resetAll ? 'Remove every user override, including disabled bindings, and restore built-in defaults.' : action?.reset ? 'Restore all built-in shortcuts for this action.' : 'Press a shortcut, then Save. Escape cancels. Native editing and menu shortcuts are reserved.';
      input.hidden = resetAll || !!action?.reset;
      labelDialogAction(get<HTMLButtonElement>('keybinding-cancel'), 'Cancel', 'Escape');
      labelDialogAction(save, resetAll ? 'Reset all keybindings' : action?.reset ? 'Reset shortcuts' : 'Save', input.hidden ? 'Enter' : undefined);
      showModal(recorder); (input.hidden && !save.disabled ? save : input.hidden ? get('keybinding-cancel') : input).focus({ preventScroll: true });
    }
    async function commit(operation: () => Promise<void>, close = false) {
      if (saving()) return;
      const focused = list.contains(document.activeElement) ? document.activeElement : null;
      setSaving(true); restore(focused); notice('Saving…');
      try {
        await operation();
        if (disposed) return;
        if (close) closeModal(recorder);
        notice('Saved. Keybindings updated.'); host.error?.();
      } catch (error) {
        if (disposed) return;
        notice(`Not saved: ${String(error)}`, true);
        if (recorder.open && !host.error) setRecorderNotice(`Not saved: ${String(error)}`);
      } finally {
        if (!disposed) batch(() => { reload(); setSaving(false); });
      }
    }
    const record = (event: KeyboardEvent) => {
      if (input.hidden) {
        confirmationKey(event, recorder, get<HTMLButtonElement>('keybinding-cancel'), save);
        return;
      }
      if (recorder.open && navigateDialogActions(event, get<HTMLButtonElement>('keybinding-cancel'), save)) return;
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving()) closeModal(recorder); return; }
      if (event.target !== input) return;
      // Tab navigates to Save/Cancel; shortcuts containing Tab remain reserved.
      if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) return;
      event.preventDefault(); event.stopPropagation();
      if (saving()) return;
      try {
        const binding = recordBinding(event, mac); if (!binding) return;
        batch(() => { setCandidate(binding); setApproved(undefined); setRecorderNotice(''); });
      } catch (error) {
        batch(() => { setCandidate(undefined); setApproved(undefined); setRecorderNotice(host.error ? '' : String(error)); });
        host.error?.(String(error));
      }
    };
    const cancel = (event: Event) => { event.preventDefault(); if (!saving()) closeModal(recorder); };
    recorder.addEventListener('keydown', record, { signal }); recorder.addEventListener('cancel', cancel, { signal });
    recorder.addEventListener('close', () => {
      if (recorder.open) return;
      setDraft(undefined);
      // A saved shortcut may no longer match the active search.
      if (!disposed && !document.querySelector('dialog[open]:not(#settings-page)')) search.focus({ preventScroll: true });
    }, { signal });
    get('keybinding-cancel').addEventListener('click', () => { if (!saving()) closeModal(recorder); }, { signal });
    save.addEventListener('click', () => {
      const edit = draft();
      if (!edit || save.disabled || saving()) return;
      if (!edit.action && host.resetAll) void commit(host.resetAll, true);
      else if (edit.action) {
        const id = edit.action.id, bindings = proposed(), reassigning = !!approved();
        void commit(() => host.save(id, bindings, reassigning), true);
      }
    }, { signal });
    reassign.addEventListener('change', () => setApproved(reassign.checked ? review()?.signature : undefined), { signal });
    search.addEventListener('input', () => setQuery(search.value.trim().toLowerCase()), { signal });
    get('keybinding-reset-all').hidden = !host.resetAll;
    if (!host.resetAll) section.querySelector('.settings-description')!.textContent = 'Extension shortcuts are shared across projects using the same extension. Reset affects only the selected action.';
    if (host.resetAll) get('keybinding-reset-all').addEventListener('click', () => open(), { signal });
    onCleanup(() => { disposed = true; events.abort(); recorder.remove(); section.remove(); });
    return {
      reload,
      focus() { section.scrollIntoView?.({ block: 'start' }); search.focus({ preventScroll: true }); },
      dispose,
    };
  });
}
