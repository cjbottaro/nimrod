import { createMemo, createRenderEffect, type Accessor } from 'solid-js';
import { lastUsed } from './session-recency';
import type { SessionListEntry, SessionStatus } from './session-list';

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
}
/** Shared lifecycle and identity presentation for sidebar rows and session pickers. */
function createSessionRowContent(row: HTMLElement, timeId: string, { compact, compose }: RowOptions): SessionRowContent {
  const doc = row.ownerDocument;
  row.classList.add('session-row');
  const rowLabel = doc.createElement('span'); rowLabel.className = 'session-row-label';
  const rowTime = doc.createElement('time'), rowHarness = doc.createElement('span');
  rowTime.id = timeId; rowHarness.id = `${timeId}-harness`; rowHarness.className = 'session-row-harness';
  row.setAttribute('aria-describedby', `${timeId} ${rowHarness.id}`);
  if (compact) rowTime.dataset.relative = 'true';
  const rowIndicator = doc.createElement('span'); rowIndicator.className = 'session-indicator'; rowIndicator.setAttribute('aria-hidden', 'true');
  const content = { row, rowLabel, rowIndicator, rowTime, rowHarness };
  const arrange = (status: HTMLElement, name: HTMLElement, harness: HTMLElement, age: HTMLElement) => {
    const text = doc.createElement('span'); text.className = 'session-row-text';
    const heading = doc.createElement('span'); heading.className = 'session-row-heading';
    heading.append(name);
    const secondary = doc.createElement('small');
    if (compact) secondary.append(harness, age);
    else secondary.append(age, ' · ', harness);
    text.append(heading, secondary);
    return [status, text];
  };
  if (compose) compose(content, arrange);
  else row.append(...arrange(rowIndicator, rowLabel, rowHarness, rowTime));
  return content;
}

export function updateSessionRowTime(time: HTMLTimeElement, timestamp: unknown, now = Date.now()): void {
  const used = lastUsed(timestamp);
  const label = time.dataset.relative ? (used ? relativeAge(used, now) : '—') : sessionTime(used, now);
  if (time.textContent !== label) time.textContent = label;
  const datetime = used ? new Date(used).toISOString() : '';
  if (datetime && time.getAttribute('datetime') !== datetime) time.setAttribute('datetime', datetime);
  else if (!datetime) time.removeAttribute('datetime');
}

type RowSnapshot = Pick<SessionListEntry, 'title' | 'harnessLabel' | 'status' | 'timestamp'>;
interface RowOptions {
  compact?: boolean;
  compose?(content: SessionRowContent, arrange: (status: HTMLElement, name: HTMLElement, harness: HTMLElement, age: HTMLElement) => HTMLElement[]): void;
  label?: Accessor<string | undefined>;
  pinned?: Accessor<boolean>;
  membership?: Accessor<boolean>;
}

/** Shared Solid row content. The caller's keyed owner owns these effects and
 * the surrounding button/listbox semantics; focus and keyboard policy stay there.
 * A new immutable snapshot is not a reason to format the date or rebuild labels. */
export function mountSessionRow(row: HTMLElement, timeId: string, read: Accessor<RowSnapshot>, options: RowOptions = {}) {
  const content = createSessionRowContent(row, timeId, options);
  const title = createMemo(() => read().title);
  const display = createMemo(() => options.label?.() ?? title());
  const harness = createMemo(() => read().harnessLabel);
  const status = createMemo(() => statusPresentation[read().status]);
  const timestamp = createMemo(() => read().timestamp);
  const accessible = createMemo(() => {
    const actual = sessionListLabel({ title: title(), harnessLabel: harness() });
    const name = display() === title() ? actual : display() + ' · ' + actual;
    return `${name} — ${status().label}${options.membership?.() ? ' — Open' : ''}${options.pinned?.() ? ' — Pinned' : ''}`;
  });
  createRenderEffect(() => { content.rowLabel.textContent = display(); });
  createRenderEffect(() => { content.rowHarness.textContent = harness(); });
  createRenderEffect(() => updateSessionRowTime(content.rowTime, timestamp()));
  createRenderEffect(() => {
    const phase = read().status;
    if (content.rowIndicator.dataset.state !== phase) content.rowIndicator.dataset.state = phase;
  });
  createRenderEffect(() => { content.rowIndicator.textContent = status().mark; });
  createRenderEffect(() => row.setAttribute('aria-label', accessible()));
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
