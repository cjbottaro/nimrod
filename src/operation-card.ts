import { createMemo, createRenderEffect, createRoot, createSignal, onCleanup } from 'solid-js';

/** Presentation only. Concrete owners decide acceptance, cancellation and uncertainty. */
export interface OperationCard {
  readonly title: string;
  readonly state: 'pending' | 'succeeded' | 'failed' | 'unknown' | 'not-applied';
  readonly details?: string;
  readonly inlineError?: string;
  /** Opaque, owner-bound cancellation capability; absence means unsupported. */
  readonly cancelId?: string;
}
const outcomes: Record<OperationCard['state'], string> = {
  pending: 'Pending', succeeded: 'Succeeded', failed: 'Failed', unknown: 'Outcome unknown', 'not-applied': 'Not applied',
};

function mountOperationCard(node: HTMLElement, initial: OperationCard) {
  const document = node.ownerDocument;
  const create = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const child = document.createElement(tag); child.className = className; return child;
  };
  // No session callbacks are retained by a card. The weakly keyed graph is
  // collected with a discarded article and explicitly disposed on demotion.
  return createRoot(dispose => {
    const [operation, setOperation] = createSignal(initial);
    const title = createMemo(() => operation().title);
    const state = createMemo(() => operation().state);
    const pending = createMemo(() => state() === 'pending');
    const cancelId = createMemo(() => pending() ? operation().cancelId : undefined);
    const compactError = createMemo(() => state() === 'failed' ? operation().inlineError : undefined);
    const outcome = createMemo(() => pending() || state() === 'succeeded' || compactError() ? '' : outcomes[state()]);
    const diagnostics = createMemo(() => operation().details);
    const header = create('div', 'operation-header');
    const titleRow = create('div', 'steering-status');
    const titleText = create('span', 'delivery-status-text');
    titleRow.append(titleText); header.append(titleRow); node.prepend(header);
    node.classList.add('operation-card');
    onCleanup(() => {
      header.remove(); node.classList.remove('operation-card'); delete node.dataset.operationState;
    });
    createRenderEffect(() => { node.dataset.operationState = state(); });
    createRenderEffect(() => { titleText.textContent = title(); });
    createRenderEffect(() => { titleText.classList.toggle('delivery-status-shimmer', pending()); });

    let cancel: HTMLButtonElement | undefined;
    const hasCancel = createMemo(() => !!cancelId());
    createRenderEffect(() => {
      if (!hasCancel()) return;
      const button = create('button', 'operation-cancel utility-button');
      button.type = 'button'; button.textContent = 'Cancel'; header.append(button); cancel = button;
      onCleanup(() => { button.remove(); cancel = undefined; });
      createRenderEffect(() => {
        const id = cancelId();
        if (id) button.dataset.cancelOperation = id;
      });
      createRenderEffect(() => { button.setAttribute('aria-label', `Cancel ${title().toLowerCase()}`); });
    });

    let footer: HTMLElement | undefined;
    const hasOutcome = createMemo(() => !!outcome());
    const hasError = createMemo(() => !!compactError());
    const hasDetails = createMemo(() => !!diagnostics());
    const hasFooter = createMemo(() => hasOutcome() || hasError() || hasDetails());
    createRenderEffect(() => {
      if (!hasFooter()) return;
      const root = create('div', 'operation-footer');
      node.append(root); footer = root;
      onCleanup(() => { root.remove(); footer = undefined; });
      createRenderEffect(() => {
        if (!hasOutcome()) return;
        const label = create('div', 'operation-outcome'); root.prepend(label);
        onCleanup(() => label.remove());
        createRenderEffect(() => { label.textContent = outcome(); });
      });
      createRenderEffect(() => {
        if (!hasError()) return;
        const label = create('div', 'operation-inline-error'); root.append(label);
        onCleanup(() => label.remove());
        createRenderEffect(() => { label.textContent = compactError() ?? ''; });
      });
      createRenderEffect(() => {
        if (!hasDetails()) return;
        const details = create('details', 'operation-details');
        const summary = create('summary', '');
        const pre = create('pre', 'operation-diagnostics');
        details.append(summary, pre); root.append(details);
        onCleanup(() => details.remove());
        const summaryText = createMemo(() => state() === 'failed' ? 'Error details' : 'Details');
        createRenderEffect(() => { summary.textContent = summaryText(); });
        createRenderEffect(() => { pre.textContent = diagnostics() ?? ''; });
      });
    });

    return {
      remove(restoreFocus: () => void) {
        if (header.contains(document.activeElement)) restoreFocus();
        dispose();
      },
      update(next: OperationCard, restoreFocus: () => void) {
        if (cancel && document.activeElement === cancel && !(next.state === 'pending' && next.cancelId)) restoreFocus();
        setOperation(next);
        // Consumer content reconciliation can append blocks without changing
        // the operation. Diagnostics always follow those content nodes.
        if (footer && node.lastElementChild !== footer) node.append(footer);
      },
    };
  }, null);
}

const cards = new WeakMap<HTMLElement, ReturnType<typeof mountOperationCard>>();

/** Updates a retained header/footer, without touching the consumer's content nodes. */
export function renderOperationCard(node: HTMLElement, operation: OperationCard | undefined, restoreFocus: () => void): void {
  const card = cards.get(node);
  if (operation) {
    // The article's content renderer may have claimed this attribute earlier
    // in the same patch. The operation label takes precedence while mounted.
    const label = `${operation.title}: ${outcomes[operation.state]}`;
    if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
    if (card) card.update(operation, restoreFocus);
    else cards.set(node, mountOperationCard(node, operation));
  } else if (card) {
    cards.delete(node);
    card.remove(restoreFocus);
  }
}
