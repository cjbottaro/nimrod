import { createMemo, createRenderEffect, mapArray, type Accessor } from 'solid-js';
import type { ConversationViewState } from './conversation-view-host';
import type { ComposerState } from './pi/composer-state';
import { reconcileRetainedChildren } from './solid-retained-dom';
import type { StatusAreaInformation, StatusAreaMetricPart, StatusAreaSnapshot } from './status-area';

interface StatusAreaNodes {
  controls: HTMLElement;
  initialControls: ReadonlyMap<string, HTMLButtonElement>;
  metrics: HTMLElement;
  information: HTMLElement;
  queue: HTMLElement;
}

interface StatusAreaInputs {
  area: Accessor<StatusAreaSnapshot | undefined>;
  unavailable: Accessor<boolean>;
  queue: Accessor<ConversationViewState['queue']>;
  recovered: Accessor<ComposerState['recovered']>;
  harnessLabel: string;
}

/** These slots share the caller's status owner and its painted snapshot. */
export function mountStatusArea(nodes: StatusAreaNodes, inputs: StatusAreaInputs): void {
  const { area, unavailable, queue, recovered, harnessLabel } = inputs;
  mountControls(nodes.controls, nodes.initialControls, area, unavailable);
  mountMetrics(nodes.metrics, area);
  mountQuota(nodes.controls, area);

  const information = createMemo(() => area()?.capabilities.information ? area()?.information : undefined);
  mountRows(nodes.information, () => information()?.map((row, i) => [String(i), row] as const) ?? []);

  const activeQueue = createMemo(() => area()?.capabilities.queue ? queue() : undefined);
  const queueRows = createMemo<readonly ActivityRowEntry[]>(() => {
    const current = activeQueue();
    const rows: ActivityRowEntry[] = [];
    if (current?.authoritative) {
      if (current.steering?.length) rows.push(['steering', { label: 'steering', text: `${current.steering.length} pending` }]);
      if (current.followUp?.length) rows.push(['queued', { label: 'queued', text: `${current.followUp.length} pending` }]);
    } else if (typeof current?.pendingCount === 'number' && current.pendingCount > 0) {
      const count = current.pendingCount;
      rows.push(['unreported', { label: current.unavailableLabel || 'Queue',
        text: `${count} message${count === 1 ? '' : 's'} pending; text unavailable until ${harnessLabel} sends a queue update.` }]);
    }
    return rows;
  });
  const recoveryRows = createMemo(() => recovered().map(item => [
    `recovery:${item.id}`, { label: `Recovered ${item.kind}`, text: item.text, recoveryId: item.id },
  ] as const));
  mountRows(nodes.queue, () => [...queueRows(), ...recoveryRows()]);
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key, index) => key === b[index]);

/** Retain keyed Solid children, including an already focused child when reordering.
 * Moving other siblings around it avoids a blur/refocus cycle. */
function placeChildren(root: HTMLElement, children: readonly Node[]): void {
  const active = root.ownerDocument.activeElement;
  const anchor = active && root.contains(active) ? children.findIndex(node => node.contains(active)) : -1;
  if (anchor < 0) {
    reconcileRetainedChildren(root, children);
    return;
  }
  const wanted = new Set(children);
  for (const child of Array.from(root.childNodes)) if (!wanted.has(child)) child.remove();
  let next = children[anchor];
  for (let i = anchor - 1; i >= 0; i--) {
    const child = children[i];
    if (child.nextSibling !== next) root.insertBefore(child, next);
    next = child;
  }
  let current = children[anchor].nextSibling;
  for (let i = anchor + 1; i < children.length; i++) {
    const child = children[i];
    if (child === current) current = current.nextSibling;
    else root.insertBefore(child, current);
  }
}

function keyedNodes<T>(byKey: Accessor<ReadonlyMap<string, T>>, make: (key: string, value: Accessor<T | undefined>) => Node) {
  const keys = createMemo(() => [...byKey().keys()], [], { equals: sameKeys });
  return mapArray(keys, key => make(key, createMemo(() => byKey().get(key))));
}

function mountControls(root: HTMLElement, initial: ReadonlyMap<string, HTMLButtonElement>,
  area: Accessor<StatusAreaSnapshot | undefined>, unavailable: Accessor<boolean>): void {
  const initialSeparator = root.querySelector<HTMLElement>('.status-separator');
  const controls = createMemo(() => area()?.controls);
  const label = createMemo(() => area()?.controlsLabel || 'Session configuration');
  const descriptors = createMemo(() => new Map(controls()?.map(control => [control.id, control] as const)));
  const keys = createMemo(() => [...descriptors().keys()], [], { equals: sameKeys });
  // Configuration nodes (including the template's IDs) are retained even while unsupported.
  const known = createMemo<readonly string[]>(previous => {
    const added = keys().filter(id => !previous.includes(id));
    return added.length ? [...previous, ...added] : previous;
  }, [...initial.keys()]);
  const retained = mapArray(known, id => {
    const template = initial.get(id);
    const control = createMemo(() => descriptors().get(id));
    const readOnly = createMemo(() => control()?.readOnly === true);
    const hidden = createMemo(() => !control() || readOnly());
    const text = createMemo<string>(previous => control()?.label ?? previous, template?.textContent ?? '');
    const title = createMemo<string>(previous => control()?.title ?? previous, template?.title ?? '');
    const disabled = createMemo<boolean>(previous => {
      const value = control();
      return value ? unavailable() || !!value.disabled : previous;
    }, template?.disabled ?? false);
    let button: HTMLButtonElement;
    if (template) {
      button = template;
      button.dataset.controlId = id;
      button.classList.add('ghost-button');
      createRenderEffect(() => { button.hidden = hidden(); });
      createRenderEffect(() => {
        if (hidden()) return;
        if (button.textContent !== text()) button.textContent = text();
        if (button.title !== title()) button.title = title();
        if (button.getAttribute('aria-label') !== title()) button.setAttribute('aria-label', title());
        if (button.disabled !== disabled()) button.disabled = disabled();
      });
    } else {
      button = <button type="button" class="ghost-button" data-control-id={id} hidden={hidden()}
        title={title()} aria-label={title()} disabled={disabled()}>{text()}</button> as HTMLButtonElement;
    }
    const separator = (id === 'thinking' && initialSeparator) ||
      <span class="status-separator" aria-hidden="true" hidden>•</span> as HTMLElement;
    const value = <span role="group" title={title()} aria-label={title()} hidden={!readOnly()}>{text()}</span> as HTMLElement;
    return [id, { button, value, readOnly, separator }] as const;
  });
  const byId = createMemo(() => new Map(retained()));
  createRenderEffect(() => { root.setAttribute('aria-label', label()); });
  createRenderEffect(() => {
    const present = keys();
    const entries = byId();
    const visible: Node[] = [];
    for (const [i, id] of present.entries()) {
      const { button, value, readOnly, separator } = entries.get(id)!;
      if (i) visible.push(separator);
      visible.push(readOnly() ? value : button);
    }
    const shown = new Set(visible);
    for (const { separator } of entries.values()) {
      const hidden = !shown.has(separator);
      if (separator.hidden !== hidden) separator.hidden = hidden;
    }
    // Keep unsupported buttons and their already mounted separators in the template.
    placeChildren(root, [...visible, ...Array.from(root.childNodes).filter(node => !shown.has(node))]);
    if (root.hidden !== !present.length) root.hidden = !present.length;
  });
}

function mountQuota(controls: HTMLElement, area: Accessor<StatusAreaSnapshot | undefined>): void {
  const quotaText = createMemo(() => area()?.quota?.text ?? '');
  const quotaTitle = createMemo(() => area()?.quota?.title ?? '');
  const hasQuota = createMemo(() => !!area()?.quota);
  const quota = <div class="status-quota" hidden={!hasQuota()} title={quotaTitle()}>{quotaText()}</div> as HTMLDivElement;
  controls.after(quota);
}

function mountMetrics(metrics: HTMLElement, area: Accessor<StatusAreaSnapshot | undefined>): void {
  const capability = createMemo(() => area()?.capabilities.metrics);
  const metric = createMemo(() => capability() ? area()?.metrics : undefined);
  const title = createMemo(() => capability() ? area()?.metricsTitle || capability()?.label || '' : '');
  const hasMetrics = createMemo(() => metric() !== undefined);
  createRenderEffect(() => { metrics.hidden = !hasMetrics(); });
  createRenderEffect(() => { const name = title(); metrics.title = name; metrics.setAttribute('aria-label', name); });

  const parts = createMemo(() => capability() ? area()?.metricParts : undefined);
  const byKey = createMemo(() => {
    const entries = new Map<string, StatusAreaMetricPart>();
    const occurrences = new Map<string, number>();
    const structured = parts();
    if (structured?.length) {
      for (const [i, part] of structured.entries()) {
        if (!part.actionId) { entries.set(`text:${i}`, part); continue; }
        const n = occurrences.get(part.actionId) ?? 0;
        entries.set(`${n}:${part.actionId}`, part);
        occurrences.set(part.actionId, n + 1);
      }
    } else if (metric()) entries.set('text:0', { text: metric()! });
    return entries;
  });
  const children = keyedNodes(byKey, (_key, part) => {
    const label = createMemo(() => part()?.text ?? '');
    const id = part()?.actionId;
    if (!id) {
      const text = metrics.ownerDocument.createTextNode('');
      createRenderEffect(() => { text.data = label(); });
      return text;
    }
    const tooltip = createMemo(() => part()?.title || label());
    return <button class="ghost-button" type="button" data-control-id={id} title={tooltip()} aria-label={tooltip()}>
      {label()}
    </button> as HTMLButtonElement;
  });
  createRenderEffect(() => placeChildren(metrics, children()));
}

type ActivityRowEntry = readonly [key: string, value: StatusAreaInformation & { readonly recoveryId?: string }];

function mountRows(root: HTMLElement, entries: Accessor<readonly ActivityRowEntry[]>): void {
  const byKey = createMemo(() => new Map(entries()));
  const children = keyedNodes(byKey, (_key, value) => {
    const heading = createMemo(() => value()?.label ?? '');
    const text = createMemo(() => value()?.text ?? '');
    const recoveryId = value()?.recoveryId; // Encoded in the owning row key.
    return <div class="activity-row"><strong>{heading()}</strong><span>{text()}</span>
      {recoveryId === undefined ? undefined : <button class="ghost-button" type="button" data-recovery-id={recoveryId}>Restore</button>}
    </div> as HTMLDivElement;
  });
  createRenderEffect(() => {
    const items = children();
    placeChildren(root, items);
    if (root.hidden !== !items.length) root.hidden = !items.length;
  });
}
