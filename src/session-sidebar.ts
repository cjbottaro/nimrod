import { createMemo, createRenderEffect, type Accessor } from 'solid-js';
import { lastUsed } from './session-recency';
import type { SessionListEntry, SessionStatus } from './session-list';
import { arrangeSessionRow, sessionRowFields } from './session-row';

const statusPresentation: Record<SessionStatus, { label: string; mark: string }> = {
  closed: { label: 'Closed', mark: '—' },
  inactive: { label: 'Inactive', mark: '○' },
  starting: { label: 'Starting', mark: '' },
  ready: { label: 'Ready', mark: '•' },
  working: { label: 'Working', mark: '' },
  input: { label: 'Input needed', mark: '?' },
  failed: { label: 'Failed', mark: '!' },
  unread: { label: 'Unread', mark: '◉' },
  sending: { label: 'Sending', mark: '' },
  compacting: { label: 'Compacting', mark: '' },
  reloading: { label: 'Reloading', mark: '' },
  closing: { label: 'Closing', mark: '' },
  deleting: { label: 'Deleting', mark: '' },
  recovery: { label: 'Recovery needed', mark: '↻' },
};

export function sessionStatusPresentation(state: SessionStatus): { state: SessionStatus; label: string; mark: string } {
  return { state, ...statusPresentation[state] };
}

function relativeAge(used: number, now: number): string {
  const elapsed = Math.max(0, now - used);
  const minute = 60_000, hour = 60 * minute, day = 24 * hour;
  return elapsed < minute ? 'Just now'
    : elapsed < hour ? `${Math.floor(elapsed / minute)}m`
    : elapsed < day ? `${Math.floor(elapsed / hour)}h`
    : `${Math.floor(elapsed / day)}d`;
}

export function sessionTime(timestamp: unknown, now = Date.now(), locale?: string): string {
  const used = lastUsed(timestamp);
  if (!used) return 'No message time';
  const date = new Date(used), current = new Date(now);
  const relative = relativeAge(used, now);
  const absolute = date.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(date.getFullYear() !== current.getFullYear() ? { year: 'numeric' } : {}) });
  return `${relative} · ${absolute}`;
}

export interface SidebarState {
  deleting?: boolean; blocked?: boolean; reloading?: boolean; closing?: boolean; starting?: boolean;
  inputCount?: number; failed?: boolean; inactive?: boolean; compacting?: boolean; busy?: boolean; pending?: boolean; unread?: boolean;
}
/** Keep lifecycle/error precedence separate from timestamp presentation. */
export function sessionStatus(state: SidebarState): SessionStatus {
  if (state.deleting) return 'deleting';
  if (state.blocked) return 'recovery';
  if (state.reloading) return 'reloading';
  if (state.closing) return 'closing';
  if (state.starting) return 'starting';
  if (state.inputCount) return 'input';
  if (state.failed) return 'failed';
  if (state.inactive) return 'inactive';
  if (state.compacting) return 'compacting';
  if (state.busy) return 'working';
  if (state.unread) return 'unread';
  if (state.pending) return 'sending';
  return 'ready';
}

export function sessionIndicator(state: SidebarState) { return sessionStatusPresentation(sessionStatus(state)); }

export interface SessionRowContent {
  row: HTMLElement;
  rowLabel: HTMLElement;
  rowIndicator: HTMLElement;
  rowTime: HTMLTimeElement;
  rowHarness: HTMLElement;
  rowModel: HTMLElement;
}

export function updateSessionRowTime(time: HTMLTimeElement, timestamp: unknown, now = Date.now()): void {
  const used = lastUsed(timestamp);
  const label = time.dataset.relative ? (used ? relativeAge(used, now) : '—') : sessionTime(used, now);
  if (time.textContent !== label) time.textContent = label;
  const datetime = used ? new Date(used).toISOString() : null;
  if (time.getAttribute('datetime') !== datetime) {
    if (datetime === null) time.removeAttribute('datetime');
    else time.setAttribute('datetime', datetime);
  }
}

type RowSnapshot = Pick<SessionListEntry, 'title' | 'harnessLabel' | 'model' | 'modelCached' | 'status' | 'timestamp'>;
interface RowOptions {
  compact?: boolean;
  compose?(content: SessionRowContent, arrange: (status: HTMLElement, name: HTMLElement, harness: HTMLElement, age: HTMLElement) => HTMLElement[]): void;
  descriptionId?: string;
  label?: Accessor<string | undefined>;
  pinned?: Accessor<boolean>;
  membership?: Accessor<boolean>;
}

/** Keep the caller's native row and keyed owner. Only its shared contents are
 * rendered here; extension slots can arrange the same live nodes themselves. */
export function mountSessionRow(row: HTMLElement, timeId: string, read: Accessor<RowSnapshot>, options: RowOptions = {}): SessionRowContent {
  const doc = row.ownerDocument, compact = options.compact ?? false;
  const display = createMemo(() => options.label?.() ?? read().title);
  const status = createMemo(() => read().status);
  // Formatting age on unrelated snapshots would also advance it ahead of the minute refresh.
  const timestamp = createMemo(() => read().timestamp);
  const content = { row, ...sessionRowFields(doc, timeId, compact, {
    label: display,
    harness: () => read().harnessLabel,
    model: () => read().model,
    modelCached: () => read().modelCached,
    status,
    mark: () => statusPresentation[status()].mark,
  }) };
  if (!row.classList.contains('session-row')) row.classList.add('session-row');
  const arrange = (indicator: HTMLElement, name: HTMLElement, harness: HTMLElement, age: HTMLElement) =>
    arrangeSessionRow(doc, compact, indicator, name, harness, age, content.rowModel);
  if (options.compose) options.compose(content, arrange);
  else row.append(...arrange(content.rowIndicator, content.rowLabel, content.rowHarness, content.rowTime));
  createRenderEffect(() => {
    const description = [timeId, content.rowHarness.id, read().model && row.contains(content.rowModel) ? content.rowModel.id : undefined, options.descriptionId]
      .filter(Boolean).join(' ');
    if (row.getAttribute('aria-describedby') !== description) row.setAttribute('aria-describedby', description);
  });

  createRenderEffect(() => updateSessionRowTime(content.rowTime, timestamp()));
  createRenderEffect(() => {
    const { title, harnessLabel } = read();
    const actual = sessionListLabel({ title, harnessLabel });
    const label = display();
    const name = label === title ? actual : label + ' · ' + actual;
    const accessible = `${name} — ${statusPresentation[status()].label}${options.membership?.() ? ' — Open' : ''}${options.pinned?.() ? ' — Pinned' : ''}`;
    if (row.getAttribute('aria-label') !== accessible) row.setAttribute('aria-label', accessible);
  });
  return content;
}

export function sessionListLabel(entry: Pick<SessionListEntry, 'title' | 'harnessLabel'>): string {
  return entry.harnessLabel === 'Pi' ? entry.title : `${entry.title} · ${entry.harnessLabel}`;
}
/** Text refresh only: callers must not sort, persist, navigate or request history. */
export function installSessionTimeRefresh(win: Window, refresh: () => void): () => void {
  const update = () => { if (win.document.visibilityState !== 'hidden') refresh(); };
  const timer = win.setInterval(update, 60_000);
  win.document.addEventListener('visibilitychange', update);
  win.addEventListener('focus', update);
  return () => {
    win.clearInterval(timer);
    win.document.removeEventListener('visibilitychange', update);
    win.removeEventListener('focus', update);
  };
}
