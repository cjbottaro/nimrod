import { batch, createMemo, createRenderEffect, createRoot, createSignal, indexArray, mapArray, onCleanup, untrack, type Accessor } from 'solid-js';

export interface NoticeAction {
  label: string;
  run(): void | Promise<void>;
  enabled?(): boolean;
}
export interface ApplicationNotice {
  id: string;
  operation: string;
  message: string;
  /** Optional diagnostics, kept out of the primary summary. */
  details?: string;
  /** Session runtime ID; absent for window/application operations. */
  owner?: string;
  cause?: string;
  priority?: number;
  severity?: 'error' | 'warning' | 'info';
  dismissible?: boolean;
  /** Unresolved interaction state, not an error or a severity classification. */
  presentation?: 'pending-action';
  actions?: NoticeAction[];
}

/** Window-local UI state. No harness protocol, persistence or automatic retry. */
export class NoticeStore {
  private entries = new Map<string, ApplicationNotice>();
  private subscribers = new Set<() => void>();
  private ownerSubscribers = new Map<string | undefined, Set<(kind: 'notices' | 'eligibility') => void>>();
  private signatures = new Map<string, string>();
  private dismissed = new Map<string, { signature: string; cause?: string; owner?: string }>();
  get notices(): readonly ApplicationNotice[] {
    const result: ApplicationNotice[] = [];
    for (const notice of this.entries.values()) {
      const index = notice.cause ? result.findIndex(entry => entry.cause === notice.cause && entry.owner === notice.owner) : -1;
      if (index < 0) result.push(notice);
      else if ((notice.priority ?? 0) >= (result[index].priority ?? 0)) result[index] = notice;
    }
    return result;
  }
  subscribe(callback: () => void): () => void { this.subscribers.add(callback); return () => { this.subscribers.delete(callback); }; }
  subscribeOwner(owner: string | undefined, callback: (kind: 'notices' | 'eligibility') => void): () => void {
    const listeners = this.ownerSubscribers.get(owner) ?? new Set<typeof callback>();
    this.ownerSubscribers.set(owner, listeners);
    listeners.add(callback);
    return () => { if (listeners.delete(callback) && !listeners.size) this.ownerSubscribers.delete(owner); };
  }
  getOwned(id: string, owner: string | undefined): ApplicationNotice | undefined {
    const notice = this.entries.get(id);
    return notice?.owner === owner ? notice : undefined;
  }
  private publish(owner: string | undefined, previous?: ApplicationNotice): void {
    for (const listener of this.ownerSubscribers.get(owner) ?? []) listener('notices');
    if (previous && previous.owner !== owner)
      for (const listener of this.ownerSubscribers.get(previous.owner) ?? []) listener('notices');
    for (const listener of this.subscribers) listener();
  }
  report(notice: ApplicationNotice): void {
    const signature = untrack(() => JSON.stringify([notice.operation, notice.message, notice.details, notice.owner, notice.cause, notice.priority, notice.severity, notice.dismissible, notice.presentation, notice.actions?.map(action => [action.label, action.enabled?.() !== false])]));
    if (this.dismissed.get(notice.id)?.signature === signature) return;
    const previous = this.entries.get(notice.id);
    this.dismissed.delete(notice.id);
    this.entries.set(notice.id, notice); // Always refresh guarded action closures.
    if (this.signatures.get(notice.id) === signature) {
      if (notice.actions?.some(action => action.enabled) || previous?.actions?.some(action => action.enabled))
        for (const listener of this.ownerSubscribers.get(notice.owner) ?? []) listener('eligibility');
      return;
    }
    this.signatures.set(notice.id, signature);
    this.publish(notice.owner, previous);
  }
  resolve(id: string): void {
    this.dismissed.delete(id);
    const notice = this.entries.get(id);
    if (!notice) return;
    this.entries.delete(id);
    this.signatures.delete(id);
    this.publish(notice.owner);
  }
  resolveOwner(owner: string): void {
    for (const [id, entry] of this.entries) if (entry.owner === owner) this.resolve(id);
    for (const [id, entry] of this.dismissed) if (entry.owner === owner) this.dismissed.delete(id);
  }
  resolveCause(cause: string, owner?: string): void {
    for (const [id, entry] of this.entries) if (entry.cause === cause && entry.owner === owner) this.resolve(id);
    for (const [id, entry] of this.dismissed) if (entry.cause === cause && entry.owner === owner) this.dismissed.delete(id);
  }
  dismiss(id: string): void {
    const notice = this.entries.get(id);
    if (!notice || notice.dismissible === false) return;
    for (const [key, entry] of this.entries) {
      if (key !== id && (!notice.cause || entry.cause !== notice.cause || entry.owner !== notice.owner)) continue;
      this.dismissed.set(key, { signature: this.signatures.get(key)!, cause: entry.cause, owner: entry.owner });
      this.entries.delete(key); this.signatures.delete(key);
    }
    this.publish(notice.owner);
  }
}

/** Fixed SVG geometry avoids font-dependent symbol baselines in session rows. */
function sessionNoticeIcon(document: Document, kind: 'warning' | 'info' | 'dismiss'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  const paths = {
    warning: '<path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5m0 3h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
    dismiss: '<path d="m6 6 12 12M6 18 18 6"/>',
  };
  svg.innerHTML = paths[kind];
  return svg;
}

function setText(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

// Pi's fallback producer label adds no context; retain actual operation names.
const hasOperationContext = (session: boolean, notice: ApplicationNotice) => !session || notice.operation !== 'Pi operation';

function createNoticeRow(
  document: Document, id: string, notice: Accessor<ApplicationNotice>, session: boolean,
  eligible: (index: number) => boolean, run: (button: HTMLButtonElement, index: number) => Promise<void>, dismissNotice: () => void,
) {
  const node = document.createElement('div'); node.className = 'application-notice'; node.dataset.noticeId = id;
  const icon = document.createElement('span'); icon.className = 'notice-icon'; icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('div'); text.className = 'application-notice-text';
  const title = document.createElement('strong');
  const body = document.createElement('span'); body.className = 'notice-message';
  const detail = document.createElement('details'); detail.className = 'notice-details';
  const label = document.createElement('summary'); label.textContent = 'Details';
  const description = document.createElement('div');
  detail.append(label, description);
  text.append(title);
  const actions = document.createElement('div'); actions.className = 'application-notice-actions';
  const dismiss = document.createElement('button'); dismiss.type = 'button'; dismiss.dataset.dismiss = 'true';
  if (session) dismiss.append(sessionNoticeIcon(document, 'dismiss')); else dismiss.textContent = '×';
  node.append(icon, text, actions);
  onCleanup(() => node.remove());

  const operation = createMemo(() => notice().operation);
  const hasContext = createMemo(() => hasOperationContext(session, notice()));
  const compact = createMemo(() => {
    const firstLine = notice().message.split('\n')[0];
    return firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine;
  });
  const severity = createMemo(() => notice().severity ?? 'error');
  const info = createMemo(() => severity() === 'info');
  const presentation = createMemo(() => notice().presentation ?? 'notice');
  createRenderEffect(() => { node.dataset.severity = severity(); });
  createRenderEffect(() => { node.dataset.presentation = presentation(); });
  createRenderEffect(() => {
    if (session) icon.replaceChildren(sessionNoticeIcon(document, info() ? 'info' : 'warning'));
    else icon.textContent = info() ? 'ⓘ' : '⚠';
  });
  createRenderEffect(() => setText(title, session ? compact() : operation()));
  createRenderEffect(() => setText(body, session ? operation() : compact()));
  createRenderEffect(() => {
    if (hasContext()) title.after(body); else body.remove();
  });
  // Keep the complete message when shortened, even with explicit diagnostics.
  const diagnostics = createMemo(() => {
    const { message, details } = notice();
    return [compact() !== message ? message : undefined, details].filter(Boolean).join('\n\n');
  });
  const hasDetails = createMemo(() => !!diagnostics());
  createRenderEffect(() => setText(description, diagnostics()));
  createRenderEffect(() => {
    if (hasDetails()) text.append(detail);
    else { detail.remove(); detail.open = false; }
  });
  const dismissible = createMemo(() => notice().dismissible !== false);
  createRenderEffect(() => {
    if (dismissible()) actions.append(dismiss); else dismiss.remove();
  });
  createRenderEffect(() => dismiss.setAttribute('aria-label', hasContext() ? `Dismiss ${operation()}` : 'Dismiss notice'));
  dismiss.onclick = event => { event.stopPropagation(); dismissNotice(); };
  onCleanup(() => { dismiss.onclick = null; });

  // An action's slot is its index; execution also checks the latest label and
  // guard. A label, severity or Details update need not replace focused controls.
  const actionButtons = indexArray(() => notice().actions ?? [], (action, index) => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'utility-button'; button.dataset.actionIndex = String(index);
    const [busy, setBusy] = createSignal(false);
    createRenderEffect(() => setText(button, action().label));
    createRenderEffect(() => {
      button.disabled = busy() || !eligible(index);
    });
    button.onclick = event => {
      event.stopPropagation();
      if (button.disabled) return;
      setBusy(true);
      void run(button, index).finally(() => setBusy(false));
    };
    actions.insertBefore(button, dismiss.parentNode ? dismiss : null);
    onCleanup(() => { button.onclick = null; button.remove(); });
    return button;
  });
  createRenderEffect(() => { actionButtons(); });

  return { node, presentation };
}

type DialogActivity = {
  revision: Accessor<number>;
  top(): HTMLDialogElement | undefined;
  release(): void;
};
const dialogActivity = new WeakMap<Document, { activity: DialogActivity; retain(): void }>();

// One observer for both the shell portal and active notice guards, regardless
// of mounted session count. Notice guards don't need transcript DOM mutations.
function retainDialogActivity(win: Window & typeof globalThis): DialogActivity {
  const { document } = win;
  const shared = dialogActivity.get(document);
  if (shared) { shared.retain(); return shared.activity; }
  const dialogs = new Set(document.querySelectorAll<HTMLDialogElement>('dialog[open]'));
  const [revision, setRevision] = createSignal(0);
  let references = 1;
  const observer = new win.MutationObserver(records => {
    let changed = false;
    for (const record of records) {
      if (record.type === 'attributes' && record.target instanceof win.HTMLDialogElement) {
        const dialog = record.target;
        // A report may arrive between a same-turn open and close, before
        // either record is delivered. Invalidate even if it ended closed.
        changed = true;
        dialogs.delete(dialog);
        if (dialog.open && dialog.isConnected) dialogs.add(dialog);
      } else if (record.type === 'childList') {
        for (const node of record.addedNodes) {
          if (node instanceof win.HTMLDialogElement && node.open && node.isConnected && !dialogs.has(node)) {
            dialogs.add(node); changed = true;
          }
        }
      }
    }
    for (const dialog of dialogs) if (!dialog.isConnected) { dialogs.delete(dialog); changed = true; }
    if (changed) setRevision(value => value + 1);
  });
  observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });
  // Dynamic dialogs are attached to body; also handle removing a body-level
  // container with open dialogs without watching child lists inside sessions.
  observer.observe(document.body, { childList: true });
  const activity: DialogActivity = {
    revision,
    top() {
      let current: HTMLDialogElement | undefined;
      for (const dialog of dialogs) if (dialog.open && dialog.isConnected) current = dialog;
      return current;
    },
    release() {
      if (--references) return;
      observer.disconnect();
      dialogActivity.delete(document);
    },
  };
  dialogActivity.set(document, { activity, retain() { references++; } });
  return activity;
}

/** Shared presentation and store, scoped by operation ownership.
 * Only window notices portal into dialogs. Session notices stay with their pane.
 */
export function installApplicationNotices(win: Window, store = new NoticeStore(), session?: { owner: string; container: HTMLElement }) {
  return createRoot(dispose => {
    const document = win.document;
    if (!session) document.body.classList.add('application-notice-shell');
    const strip = document.createElement('section');
    if (session) { strip.className = 'session-notices'; strip.dataset.piId = 'session-notices'; strip.dataset.noticeOwner = session.owner; }
    else strip.id = 'application-notices';
    strip.setAttribute('role', 'region'); strip.setAttribute('aria-label', session ? 'Session notices' : 'Application notices'); strip.hidden = true;
    const announcement = document.createElement('span'); announcement.className = 'notice-announcement';
    announcement.setAttribute('role', 'status'); announcement.setAttribute('aria-live', 'polite'); announcement.setAttribute('aria-atomic', 'true');
    const pending = document.createElement('div'); pending.className = 'notice-pending';
    const list = document.createElement('div'); list.className = 'notice-list';
    strip.append(announcement, pending, list);

    const slot = document.createElement('div'); slot.id = 'application-notice-slot'; slot.setAttribute('aria-hidden', 'true');
    const bar = document.getElementById('workspace-bar');
    if (session) session.container.prepend(strip);
    else {
      if (bar) bar.after(slot); else document.body.prepend(slot);
      document.body.append(strip);
    }

    const readNotices = () => store.notices.filter(notice => notice.owner === session?.owner);
    const [notices, setNotices] = createSignal(readNotices());
    const [active, setActive] = createSignal(!session);
    const [eligibilityRevision, setEligibilityRevision] = createSignal(0);
    const byId = createMemo(() => new Map(notices().map(notice => [notice.id, notice] as const)));
    const focus = new WeakMap<Element, HTMLElement>();
    let disposed = false;
    let sequence = 0;
    let measureFrame: number | undefined;
    const realm = win as Window & typeof globalThis;
    const dialogActivity = retainDialogActivity(realm);
    const focused = (event: FocusEvent) => {
      if (!(event.target instanceof realm.HTMLElement) || event.target instanceof realm.HTMLDialogElement || strip.contains(event.target)) return;
      if (session && !session.container.contains(event.target)) return;
      focus.set(session?.container ?? event.target.closest('dialog[open]') ?? document.body, event.target);
    };
    (session?.container ?? document).addEventListener('focusin', focused as EventListener);
    const owner = () => session?.container ?? dialogActivity.top() ?? document.body;
    const scheduleMeasure = () => {
      if (session || disposed || measureFrame !== undefined) return;
      measureFrame = win.requestAnimationFrame(() => {
        measureFrame = undefined;
        if (disposed) return;
        const next = `${strip.hidden ? 0 : Math.ceil(strip.offsetHeight)}px`;
        const style = document.documentElement.style;
        if (style.getPropertyValue('--application-notice-height') !== next) style.setProperty('--application-notice-height', next);
      });
    };
    const restoreFocus = (wasInStrip: boolean) => {
      if (session && !active()) return;
      const parent = owner();
      if (!wasInStrip || strip.contains(document.activeElement) || (document.activeElement !== document.body && document.activeElement !== parent)) return;
      const previous = focus.get(parent);
      if (previous?.isConnected && (parent === document.body || parent.contains(previous))) previous.focus({ preventScroll: true });
    };
    const appendRetainingFocus = (parent: Element, node: HTMLElement) => {
      if (node.parentElement === parent) return;
      const selected = document.activeElement;
      parent.append(node);
      // Reparenting can blur the exact control. Do not steal focus from the
      // dialog's normal opening/restoration target.
      if (selected instanceof realm.HTMLElement && node.contains(selected) && document.activeElement === document.body) selected.focus({ preventScroll: true });
    };
    const position = () => appendRetainingFocus(owner(), strip);
    if (!session) createRenderEffect(() => {
      dialogActivity.revision();
      position(); scheduleMeasure();
    });
    const resize = !session && 'ResizeObserver' in win ? new realm.ResizeObserver(scheduleMeasure) : undefined;
    resize?.observe(strip);

    const refreshActionEligibility = () => {
      if (!disposed) setEligibilityRevision(value => value + 1);
    };
    const refresh = () => {
      if (disposed) return;
      const wasInStrip = strip.contains(document.activeElement);
      batch(() => {
        setNotices(readNotices());
        refreshActionEligibility();
      });
      position(); scheduleMeasure(); restoreFocus(wasInStrip);
    };
    const ownedNotice = (id: string) => store.getOwned(id, session?.owner);
    const run = async (id: string, button: HTMLButtonElement, index: number) => {
      const current = () => byId().has(id) ? ownedNotice(id) : undefined;
      const notice = current(), action = notice?.actions?.[index];
      if (!notice || !action || action.enabled?.() === false) return;
      try {
        await Promise.resolve();
        if (disposed || !strip.contains(button)) return;
        const guarded = current()?.actions?.[index];
        if (guarded?.label === action.label && guarded.enabled?.() !== false) await guarded.run();
      } catch (error) {
        if (!disposed) store.report({ id: `notice-action:${session?.owner ?? 'application'}:${++sequence}`, operation: `${notice.operation}: ${action.label}`, message: String(error), owner: notice.owner });
      } finally {
        if (!disposed) { refreshActionEligibility(); restoreFocus(true); }
      }
    };
    const rows = mapArray(() => [...byId().keys()], id => {
      const initial = byId().get(id)!;
      return createNoticeRow(document, id, () => byId().get(id) ?? initial, !!session,
        index => {
          // Track same-signature reports even when the displayed row didn't
          // change: they may have replaced the closure or its dependencies.
          eligibilityRevision();
          const action = ownedNotice(id)?.actions?.[index];
          if (!action?.enabled) return !!action;
          if (!active()) return false;
          dialogActivity.revision();
          return action.enabled() !== false;
        },
        (button, index) => run(id, button, index),
        () => { store.dismiss(id); restoreFocus(true); });
    });
    createRenderEffect(() => {
      for (const row of rows()) appendRetainingFocus(row.presentation() === 'pending-action' ? pending : list, row.node);
    });
    const hidden = createMemo(() => !active() || !notices().length);
    createRenderEffect(() => { strip.hidden = hidden(); });
    const announcementKey = createMemo(() => active() ? JSON.stringify(notices().map(notice => [notice.id, notice.operation, notice.message])) : '');
    createRenderEffect(() => {
      const key = announcementKey();
      announcement.textContent = key ? untrack(() => notices().map(notice =>
        hasOperationContext(!!session, notice) ? `${notice.operation}. ${notice.message}` : notice.message).join(' ')) : '';
    });

    strip.addEventListener('toggle', scheduleMeasure, true);
    const unsubscribe = store.subscribeOwner(session?.owner, kind => {
      if (kind === 'notices') refresh(); else refreshActionEligibility();
    });
    position(); scheduleMeasure();
    onCleanup(() => {
      disposed = true;
      if (measureFrame !== undefined) win.cancelAnimationFrame(measureFrame);
      unsubscribe(); dialogActivity.release(); resize?.disconnect();
      (session?.container ?? document).removeEventListener('focusin', focused as EventListener);
      strip.removeEventListener('toggle', scheduleMeasure, true);
      strip.remove(); slot.remove();
      if (!session) {
        document.body.classList.remove('application-notice-shell');
        document.documentElement.style.removeProperty('--application-notice-height');
      }
    });
    return {
      store, strip,
      setActive(value: boolean) {
        if (disposed) return;
        batch(() => { setActive(value); refreshActionEligibility(); });
        scheduleMeasure();
      },
      /** Re-read guards that close over nonreactive shell lifecycle state. */
      refreshActionEligibility,
      report: (notice: ApplicationNotice) => store.report(notice),
      resolve: (id: string) => store.resolve(id),
      dispose,
    };
  });
}
