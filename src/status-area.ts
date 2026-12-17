import { batch, createMemo, createRenderEffect, createRoot, createSignal, mapArray, onCleanup, type Accessor } from 'solid-js';
import { reconcileRetainedChildren } from './solid-retained-dom';

/** Internal consumer contract, not a harness protocol or public plugin API. */
export interface StatusAreaControl {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly disabled: boolean;
}
export interface StatusAreaMetricPart {
  readonly text: string;
  readonly title?: string;
  readonly actionId?: string;
}
export interface StatusAreaInformation { readonly label: string; readonly text: string; }
export interface StatusAreaCapabilities {
  /** Missing means unsupported; supported metrics may still have no reported value. */
  readonly metrics?: { readonly label: string };
  readonly information?: boolean;
  readonly subagents?: boolean;
  readonly queue?: boolean;
}
/**
 * Immutable-by-convention publication through the owning conversation's ordered
 * snapshot channel. Producers retain this object on content-only updates.
 * Controls themselves advertise support: absent = unsupported, disabled =
 * temporarily unavailable. IDs are opaque, session-bound action contributions.
 */
export interface StatusAreaSnapshot {
  readonly capabilities: StatusAreaCapabilities;
  readonly controlsLabel: string;
  readonly controls: readonly StatusAreaControl[];
  readonly subagents?: string;
  readonly information?: readonly StatusAreaInformation[];
  readonly metrics?: string;
  /** Account quota, not session consumption. Omitted when unreported. */
  readonly quota?: { readonly text: string; readonly title: string };
  /** Optional structured form used when one integration-owned segment is actionable. */
  readonly metricParts?: readonly StatusAreaMetricPart[];
  /** Integration-owned metric detail/units; shared rendering never interprets billing. */
  readonly metricsTitle?: string;
}

interface StatusAreaNodes {
  controls: HTMLElement;
  /** Stable element hooks supplied by the existing conversation shell. */
  initialControls: ReadonlyMap<string, HTMLButtonElement>;
  metrics: HTMLElement;
  information: HTMLElement;
  queue: HTMLElement;
}
interface QueuePresentation {
  readonly steering?: readonly string[];
  readonly followUp?: readonly string[];
  readonly authoritative?: boolean;
  readonly pendingCount?: number;
  readonly unavailableLabel?: string;
}
interface RecoveryPresentation {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
}

/** Paint-side component: the caller keeps ordered snapshot publication, gating and action dispatch. */
export function createStatusAreaDom(nodes: StatusAreaNodes, signal: AbortSignal) {
  let disposed = signal.aborted;
  return createRoot(dispose => {
    const [controls, setControls] = createSignal<readonly StatusAreaControl[]>();
    const [controlsLabel, setControlsLabel] = createSignal('Session configuration');
    const [unavailable, setUnavailable] = createSignal(false);
    mountControls(nodes.controls, nodes.initialControls, controls, controlsLabel, unavailable);

    const [status, setStatus] = createSignal<StatusAreaSnapshot>();
    const [queue, setQueue] = createSignal<QueuePresentation>();
    const [recovered, setRecovered] = createSignal<readonly RecoveryPresentation[]>();
    const [harness, setHarness] = createSignal('');
    mountUsage(nodes.metrics, status);
    const information = createMemo(() => status()?.capabilities.information ? status()?.information : undefined);
    mountActivityRows(nodes.information, () => information()?.map((row, i) => [String(i), row] as const) ?? []);
    const activeQueue = createMemo(() => status()?.capabilities.queue ? queue() : undefined);
    const queueRows = createMemo(() => {
      const current = activeQueue();
      const rows: ActivityRowEntry[] = [];
      if (current?.authoritative) {
        if (current.steering?.length) rows.push(['steering', { label: 'steering', text: `${current.steering.length} pending` }]);
        if (current.followUp?.length) rows.push(['queued', { label: 'queued', text: `${current.followUp.length} pending` }]);
      } else if (typeof current?.pendingCount === 'number' && current.pendingCount > 0) {
        const count = current.pendingCount;
        rows.push(['unreported', { label: current.unavailableLabel || 'Queue',
          text: `${count} message${count === 1 ? '' : 's'} pending; text unavailable until ${harness()} sends a queue update.` }]);
      }
      return rows;
    });
    mountActivityRows(nodes.queue, () => [...queueRows(), ...(recovered()?.map(item => [
      `recovery:${item.id}`, { label: `Recovered ${item.kind}`, text: item.text, recoveryId: item.id },
    ] as const) ?? [])]);

    const abort = () => { disposed = true; dispose(); };
    if (disposed) dispose();
    else {
      signal.addEventListener('abort', abort, { once: true });
      onCleanup(() => { signal.removeEventListener('abort', abort); });
    }
    return {
      renderControls(snapshot: StatusAreaSnapshot | undefined, sessionUnavailable?: boolean) {
        if (disposed) return;
        batch(() => {
          setControls(snapshot?.controls);
          setControlsLabel(snapshot?.controlsLabel || 'Session configuration');
          setUnavailable(sessionUnavailable === true);
        });
      },
      renderActivity(snapshot: StatusAreaSnapshot | undefined, queuePresentation: QueuePresentation | undefined,
        recovery: readonly RecoveryPresentation[], harnessLabel: string) {
        if (disposed) return;
        batch(() => { setStatus(snapshot); setQueue(queuePresentation); setRecovered(recovery); setHarness(harnessLabel); });
      },
    };
  }, null);
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key, index) => key === b[index]);

function mountControls(root: HTMLElement, initial: ReadonlyMap<string, HTMLButtonElement>,
  controls: Accessor<readonly StatusAreaControl[] | undefined>, label: Accessor<string>, unavailable: Accessor<boolean>): void {
  const document = root.ownerDocument;
  const buttons = new Map(initial);
  for (const [id, button] of buttons) { button.dataset.controlId = id; button.hidden = true; }
  const separators = new Map<string, HTMLElement>();
  const initialSeparator = root.querySelector<HTMLElement>('.status-separator');
  if (initialSeparator) { initialSeparator.hidden = true; separators.set('thinking', initialSeparator); }
  const descriptors = createMemo(() => new Map(controls()?.map(control => [control.id, control] as const)));
  const keys = createMemo(() => [...descriptors().keys()], [], { equals: sameKeys });
  const visible = mapArray(keys, id => {
    let button = buttons.get(id);
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.dataset.controlId = id;
      buttons.set(id, button);
    }
    const node = button;
    node.classList.add('ghost-button'); node.hidden = false;
    onCleanup(() => { node.hidden = true; });
    const text = createMemo(() => descriptors().get(id)?.label ?? '');
    const title = createMemo(() => descriptors().get(id)?.title ?? '');
    const disabled = createMemo(() => unavailable() || !!descriptors().get(id)?.disabled);
    createRenderEffect(() => { node.textContent = text(); });
    createRenderEffect(() => { const name = title(); node.title = name; node.setAttribute('aria-label', name); });
    createRenderEffect(() => { node.disabled = disabled(); });
    return { id, node };
  });
  createRenderEffect(() => { root.setAttribute('aria-label', label()); });
  createRenderEffect(() => {
    const entries = visible();
    const wanted = new Set<string>();
    let position = 0;
    for (const [i, {id, node}] of entries.entries()) {
      if (i) {
        wanted.add(id);
        let separator = separators.get(id);
        if (!separator) {
          separator = document.createElement('span'); separator.className = 'status-separator'; separator.textContent = '•';
          separator.setAttribute('aria-hidden', 'true'); separators.set(id, separator);
        }
        if (separator.hidden) separator.hidden = false;
        if (root.children.item(position) !== separator) root.insertBefore(separator, root.children.item(position));
        position++;
      }
      if (root.children.item(position) !== node) root.insertBefore(node, root.children.item(position));
      position++;
    }
    for (const [id, separator] of separators) if (!wanted.has(id) && !separator.hidden) separator.hidden = true;
    root.hidden = !entries.length;
  });
}

function mountUsage(metrics: HTMLElement, status: Accessor<StatusAreaSnapshot | undefined>): void {
  const document = metrics.ownerDocument;
  const row = document.createElement('div'); row.className = 'status-usage-row';
  const quota = document.createElement('div'); quota.className = 'status-quota';
  metrics.before(row); row.append(metrics, quota);
  const capability = createMemo(() => status()?.capabilities.metrics);
  const metric = createMemo(() => capability() ? status()?.metrics : undefined);
  const title = createMemo(() => capability() ? status()?.metricsTitle || capability()?.label || '' : '');
  const quotaValue = createMemo(() => status()?.quota);
  const quotaText = createMemo(() => quotaValue()?.text ?? '');
  const quotaTitle = createMemo(() => quotaValue()?.title ?? '');
  const hasMetrics = createMemo(() => metric() !== undefined);
  const hasQuota = createMemo(() => !!quotaValue());
  createRenderEffect(() => { row.hidden = !hasMetrics() && !hasQuota(); });
  createRenderEffect(() => { metrics.hidden = !hasMetrics(); });
  createRenderEffect(() => { const name = title(); metrics.title = name; metrics.setAttribute('aria-label', name); });
  createRenderEffect(() => { quota.hidden = !hasQuota(); });
  createRenderEffect(() => { quota.textContent = quotaText(); });
  createRenderEffect(() => { quota.title = quotaTitle(); });

  const parts = createMemo(() => capability() ? status()?.metricParts : undefined);
  const byKey = createMemo(() => {
    const entries = new Map<string, StatusAreaMetricPart>();
    const occurrences = new Map<string, number>();
    const structured = parts();
    if (structured?.length) {
      for (const [i, part] of structured.entries()) {
        if (!part.actionId) { entries.set(`text:${i}`, part); continue; }
        const n = occurrences.get(part.actionId) ?? 0;
        entries.set(`${n}:${part.actionId}`, part); occurrences.set(part.actionId, n + 1);
      }
    } else if (metric()) entries.set('text:0', { text: metric()! });
    return entries;
  });
  const keys = createMemo(() => [...byKey().keys()], [], { equals: sameKeys });
  const children = mapArray(keys, key => {
    const part = createMemo(() => byKey().get(key));
    const label = createMemo(() => part()?.text ?? '');
    const text = document.createTextNode('');
    createRenderEffect(() => { text.data = label(); });
    const id = part()?.actionId;
    if (!id) return text;
    const button = document.createElement('button');
    button.className = 'ghost-button'; button.type = 'button'; button.dataset.controlId = id; button.append(text);
    const tooltip = createMemo(() => part()?.title || label());
    createRenderEffect(() => { const name = tooltip(); button.title = name; button.setAttribute('aria-label', name); });
    return button;
  });
  createRenderEffect(() => { reconcileRetainedChildren(metrics, children()); });
}

type ActivityRowEntry = readonly [key: string, value: StatusAreaInformation & { readonly recoveryId?: string }];

function mountActivityRows(root: HTMLElement, entries: Accessor<readonly ActivityRowEntry[]>): void {
  const document = root.ownerDocument;
  const byKey = createMemo(() => new Map(entries()));
  const keys = createMemo(() => [...byKey().keys()], [], { equals: sameKeys });
  const children = mapArray(keys, key => {
    const value = createMemo(() => byKey().get(key));
    const node = document.createElement('div'); node.className = 'activity-row';
    const label = document.createElement('strong');
    const text = document.createElement('span');
    node.append(label, text);
    const heading = createMemo(() => value()?.label ?? '');
    const content = createMemo(() => value()?.text ?? '');
    createRenderEffect(() => { label.textContent = heading(); });
    createRenderEffect(() => { text.textContent = content(); });
    const recoveryId = value()?.recoveryId;
    if (recoveryId !== undefined) {
      const restore = document.createElement('button'); restore.className = 'ghost-button'; restore.type = 'button';
      restore.dataset.recoveryId = recoveryId; restore.textContent = 'Restore'; node.append(restore);
    }
    return node;
  });
  createRenderEffect(() => {
    const items = children();
    reconcileRetainedChildren(root, items);
    root.hidden = items.length === 0;
  });
}
