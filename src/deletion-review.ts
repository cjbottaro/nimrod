import { batch, createMemo, createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';
import { showModal, closeModal } from './modal-motion';
import { confirmationKey, labelDialogAction } from './dialog-actions';

export interface DeletionReviewNode { key: string; title: string; parentKey?: string | null; cwd?: string; }
export interface DeletionReviewData { id: string; sessions: DeletionReviewNode[]; title?: string; description?: string; noteCount?: number | null; kind?: 'local-entry'; }

function sessionIcon(doc: Document): SVGSVGElement {
  const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.classList.add('deletion-tree-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true'); icon.setAttribute('focusable', 'false');
  icon.setAttribute('fill', 'none'); icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '1.6'); icon.setAttribute('stroke-linecap', 'round'); icon.setAttribute('stroke-linejoin', 'round');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M21 15a3 3 0 0 1-3 3H7l-4 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z M7 8h10 M7 12h6');
  icon.append(path); return icon;
}

/** App-owned HTML dialog; no native alert, prompts, or filesystem operations. */
export function installDeletionReview(dialog: HTMLDialogElement, options: { canCover?: (other: HTMLDialogElement) => boolean } = {}) {
  return createRoot(dispose => createDeletionReview(dialog, options, dispose));
}

function createDeletionReview(dialog: HTMLDialogElement, options: { canCover?: (other: HTMLDialogElement) => boolean }, disposeView: () => void) {
  const doc = dialog.ownerDocument;
  const win = doc.defaultView!;
  const tree = dialog.querySelector<HTMLElement>('#deletion-tree')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('#deletion-cancel')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('#deletion-confirm')!;
  const form = confirm.form!;
  const description = dialog.querySelector<HTMLElement>('#deletion-description')!;
  const reviewDescription = description.textContent || '';
  const title = dialog.querySelector<HTMLElement>('#deletion-title');
  const reviewTitle = title?.textContent || 'Delete session tree';
  labelDialogAction(cancel, 'Cancel', 'Escape');
  labelDialogAction(confirm, 'Delete sessions', 'Enter');
  let pending: { resolve(answer: boolean): void } | undefined;
  let disposed = false;
  let preview: 'idle' | 'loading' | 'cancelled' = 'idle';
  let loadingTimer: number | undefined;
  let loadingInteracted = false;
  type ReviewBody = { kind: 'loading' } | { kind: 'review'; list: HTMLUListElement; title: string; description: string; count: number; localEntry: boolean };
  type Phase = 'stopping' | 'deleting';
  const [body, setBody] = createSignal<ReviewBody>();
  const [executing, setExecuting] = createSignal(false);
  const [phase, setPhase] = createSignal<Phase>();
  const showingProgress = createMemo(() => phase() !== undefined);
  const makeSpinner = () => {
    const spinner = doc.createElement('span');
    spinner.className = 'activity-spinner deletion-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    return spinner;
  };
  const loadingBody = doc.createElement('div'); loadingBody.className = 'deletion-loading'; loadingBody.setAttribute('role', 'status');
  loadingBody.append(makeSpinner(), 'Loading session tree…');
  const executionBody = doc.createElement('div'); executionBody.className = 'deletion-execution';
  // The description's live status announces the phase once.
  executionBody.setAttribute('aria-hidden', 'true');
  const bodyProgressText = doc.createElement('span'); executionBody.append(makeSpinner(), bodyProgressText);
  const reservedDescription = doc.createElement('span'); reservedDescription.className = 'deletion-description-reserved';
  reservedDescription.setAttribute('aria-hidden', 'true');
  const progressText = doc.createElement('span'); progressText.className = 'deletion-progress';

  createRenderEffect(() => {
    const current = body();
    if (!current) return;
    if (title) title.textContent = current.kind === 'review' ? current.title : reviewTitle;
    const rendered = current.kind === 'review' ? current.list : loadingBody;
    tree.replaceChildren(rendered);
    if (current.kind === 'review') tree.scrollTop = 0;
  });
  createRenderEffect(() => {
    const current = body(), running = showingProgress();
    if (!current) return;
    const copy = current.kind === 'review' ? current.description : reviewDescription;
    if (running && current.kind === 'review') {
      // Preserve responsive geometry while progress is the visible body.
      current.list.classList.add('deletion-tree-reserved');
      current.list.setAttribute('aria-hidden', 'true');
      tree.dataset.executing = 'true';
      tree.append(executionBody); tree.scrollTop = 0;
      reservedDescription.textContent = copy;
      description.replaceChildren(reservedDescription, progressText);
      description.setAttribute('role', 'status');
    } else {
      delete tree.dataset.executing;
      description.textContent = copy;
      description.removeAttribute('role');
    }
    tree.setAttribute('aria-busy', String(current.kind === 'loading' || running));
  });
  createRenderEffect(() => {
    const current = body();
    if (!current) return;
    confirm.disabled = current.kind === 'loading' || showingProgress();
    const label = current.kind === 'loading' ? 'Delete sessions'
      : current.localEntry ? 'Remove local entry' : `Delete ${current.count} ${current.count === 1 ? 'session' : 'sessions'}`;
    labelDialogAction(confirm, label, confirm.disabled ? undefined : 'Enter');
  });
  createRenderEffect(() => {
    cancel.disabled = executing();
    labelDialogAction(cancel, 'Cancel', cancel.disabled ? undefined : 'Escape');
  });
  createRenderEffect(() => {
    const value = phase();
    const current = body();
    const local = current?.kind === 'review' && current.localEntry;
    const text = value === 'stopping' ? 'Stopping sessions…' : value === 'deleting'
      ? local ? 'Removing local entry…' : 'Deleting sessions…' : '';
    progressText.textContent = bodyProgressText.textContent = text;
  });

  function clearLoadingTimer(): void {
    if (loadingTimer !== undefined) win.clearTimeout(loadingTimer);
    loadingTimer = undefined;
  }
  function tryShow(): void {
    if (loadingTimer !== undefined || (!pending && preview !== 'loading') || disposed || dialog.open ||
      [...doc.querySelectorAll<HTMLDialogElement>('dialog[open]')].some(other => !options.canCover?.(other))) return;
    dialog.returnValue = '';
    showModal(dialog); (confirm.disabled ? cancel : confirm).focus();
  }
  function onOtherClose(event: Event): void { if (event.target !== dialog) tryShow(); }
  function finish(answer = false): void {
    clearLoadingTimer();
    const request = pending; pending = undefined;
    doc.removeEventListener('close', onOtherClose, true);
    request?.resolve(answer);
  }
  function close(): void {
    setExecuting(false);
    preview = 'idle';
    if (dialog.open) closeModal(dialog, 'cancel'); else finish();
  }
  function progress(phase: Phase): void {
    if (executing() && !disposed) setPhase(phase);
  }
  function activate(button: HTMLButtonElement): void {
    if (!dialog.open || executing() || button.disabled) return;
    if (button === cancel) { closeModal(dialog, 'cancel'); return; }
    if (!pending) return;
    // Render feedback before resolving the answer; keep native modality/focus.
    batch(() => { setExecuting(true); setPhase('stopping'); });
    tree.focus({ preventScroll: true });
    finish(true);
  }
  const onClose = () => {
    if (preview === 'loading') preview = 'cancelled';
    finish(false);
  };
  const onLoadingInteraction = () => { if (preview === 'loading' && dialog.open) loadingInteracted = true; };
  const onKey = (event: KeyboardEvent) => {
    onLoadingInteraction();
    confirmationKey(event, dialog, cancel, confirm, activate);
  };
  const onCancel = (event: Event) => { event.preventDefault(); if (!executing()) activate(cancel); };
  const onClick = (event: Event) => { event.preventDefault(); activate(event.currentTarget as HTMLButtonElement); };
  const onSubmit = (event: SubmitEvent) => { event.preventDefault(); activate(event.submitter === cancel ? cancel : confirm); };
  dialog.addEventListener('close', onClose);
  dialog.addEventListener('cancel', onCancel);
  dialog.addEventListener('keydown', onKey);
  dialog.addEventListener('pointerdown', onLoadingInteraction, true);
  cancel.addEventListener('click', onClick); confirm.addEventListener('click', onClick);
  form.addEventListener('submit', onSubmit);
  onCleanup(() => {
    dialog.removeEventListener('close', onClose); dialog.removeEventListener('cancel', onCancel); dialog.removeEventListener('keydown', onKey);
    dialog.removeEventListener('pointerdown', onLoadingInteraction, true);
    cancel.removeEventListener('click', onClick); confirm.removeEventListener('click', onClick); form.removeEventListener('submit', onSubmit);
  });
  return {
    loading(): void {
      if (disposed || pending || executing() || preview === 'loading') return;
      preview = 'loading'; loadingInteracted = false;
      batch(() => { setPhase(undefined); setBody({ kind: 'loading' }); });
      doc.addEventListener('close', onOtherClose, true);
      // Local previews normally finish before this: show a populated review
      // directly instead of flashing an intermediate loading modal.
      loadingTimer = win.setTimeout(() => { loadingTimer = undefined; tryShow(); }, 150);
    },
    review(data: DeletionReviewData): Promise<boolean> {
      if (disposed || pending || executing() || preview === 'cancelled') return Promise.resolve(false);
      clearLoadingTimer();
      if (!data.sessions.length) { close(); return Promise.resolve(false); }
      const projects = new Set(data.sessions.map(session => session.cwd).filter(Boolean));
      const titles = new Map<string, number>();
      const children = new Map<string | null, DeletionReviewNode[]>();
      const keys = new Set(data.sessions.map(session => session.key));
      if (keys.size !== data.sessions.length || [...keys].some(key => typeof key !== 'string' || !key)) { close(); return Promise.resolve(false); }
      for (const session of data.sessions) {
        titles.set(session.title, (titles.get(session.title) || 0) + 1);
        const parent = session.parentKey && keys.has(session.parentKey) ? session.parentKey : null;
        const siblings = children.get(parent);
        if (siblings) siblings.push(session); else children.set(parent, [session]);
      }
      // Iterative rendering avoids recursive stack limits on deeply forked trees.
      const list = doc.createElement('ul'); list.setAttribute('role', 'list');
      const stack = [...children.get(null) || []].reverse().map(session => ({ session, list }));
      const seen = new Set<string>();
      while (stack.length) {
        const { session, list: target } = stack.pop()!;
        if (seen.has(session.key)) continue;
        seen.add(session.key);
        const item = doc.createElement('li'), row = doc.createElement('div'), text = doc.createElement('div'), name = doc.createElement('span');
        row.className = 'deletion-tree-row'; text.className = 'deletion-tree-text'; name.className = 'deletion-tree-name';
        if (target === list) row.classList.add('deletion-tree-root');
        name.textContent = session.title || 'Untitled session'; text.append(name);
        if ((titles.get(session.title) || 0) > 1) {
          const detail = doc.createElement('small'); detail.textContent = session.key; text.append(detail);
        }
        if (projects.size > 1 && session.cwd) {
          const project = doc.createElement('small'); project.textContent = `Project: ${session.cwd}`; text.append(project);
        }
        row.append(sessionIcon(doc), text); item.append(row); target.append(item);
        const descendants = children.get(session.key) || [];
        if (descendants.length) {
          const nested = doc.createElement('ul'); nested.setAttribute('role', 'list'); item.append(nested);
          for (const child of [...descendants].reverse()) stack.push({ session: child, list: nested });
        }
      }
      if (seen.size !== keys.size) { close(); return Promise.resolve(false); }
      const focusReadyAction = preview === 'loading' && dialog.open && !loadingInteracted && doc.activeElement === cancel;
      preview = 'idle';
      const localEntry = data.kind === 'local-entry';
      const notes = localEntry ? '' : data.noteCount === null ? 'Session notes will also be deleted.'
        : data.noteCount ? `${data.noteCount} session ${data.noteCount === 1 ? 'note' : 'notes'} will also be deleted.` : '';
      batch(() => {
        setPhase(undefined);
        setBody({ kind: 'review', list, count: data.sessions.length, localEntry, title: data.title || reviewTitle,
          description: [data.description || reviewDescription, notes].filter(Boolean).join(' ') });
      });
      // Loading's automatic Cancel focus is not a user choice. Give untouched
      // reviews the same default as fast previews, but preserve active interaction.
      // Fresh populated reviews focus Delete in tryShow().
      return new Promise(resolve => {
        pending = { resolve }; doc.addEventListener('close', onOtherClose, true); tryShow();
        if (focusReadyAction) confirm.focus({ preventScroll: true });
      });
    },
    progress,
    cancel: close,
    dispose() {
      if (disposed) return;
      disposed = true;
      close();
      // Native close can be queued; settle before removing listeners.
      finish();
      disposeView();
    },
  };
}
