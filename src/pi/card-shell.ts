import { createRoot, createSignal, onCleanup, untrack } from 'solid-js';

export const TOOL_AUTO_DISCLOSURE_MS = 500;

/**
 * A retained binding with a synchronous commit point. DOM plugin updates and
 * scroll snapshots must see the committed nodes immediately, even when called
 * inside a Solid batch. Nothing subscribes to a binding; compare at the point
 * of use rather than allocating another memo per field per mounted card.
 * Pass a memo as read when the projection itself is expensive.
 */
export function bindCardValue<T>(read: () => T, apply: (value: T) => void, equals: (a: T, b: T) => boolean = Object.is) {
  let initialized = false;
  let previous: T;
  return (force = false) => {
    const next = untrack(read);
    if (!force && initialized && equals(previous, next)) return;
    untrack(() => apply(next));
    previous = next;
    initialized = true;
  };
}

/** Host chrome for cards with a permanent, decorative indicator node. */
export function mountCardIndicator(summary: HTMLElement, indicator: HTMLElement, className: string,
  describe: (count: number) => string, release: () => void) {
  return createRoot(dispose => {
    onCleanup(release);
    const [running, setRunning] = createSignal(0);
    const showIndicator = bindCardValue(() => running() > 0, busy => {
      indicator.className = `${className} ${busy ? 'tool-card-spinner' : 'tool-card-dot tool-card-succeeded'}`;
    });
    const showLabel = bindCardValue(() => describe(running()), label => summary.setAttribute('aria-label', label));
    return { dispose, update(count: number) { setRunning(count); showIndicator(); showLabel(); } };
  }, null);
}

/** Paint the triangle directly, avoiding transient clip-path edges in WebKitGTK. */
export function createCardSummary(document: Document, label?: string): HTMLElement {
  const summary = document.createElement('summary');
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arrow.classList.add('card-disclosure-arrow');
  arrow.setAttribute('viewBox', '0 0 100 100');
  arrow.setAttribute('width', '7');
  arrow.setAttribute('height', '7');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.setAttribute('focusable', 'false');
  const triangle = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  triangle.setAttribute('d', 'M15 0 L85 50 L15 100 Z');
  arrow.append(triangle);
  summary.append(arrow);
  if (label !== undefined) setCardSummaryLabel(summary, label);
  return summary;
}

/** Shared summary row for standalone tool and custom-message disclosures. */
export function createCardSummaryRow(document: Document) {
  const summary = createCardSummary(document);
  const row = document.createElement('span'); row.className = 'tool-card-summary';
  const content = document.createElement('span'); content.className = 'card-plugin-summary';
  row.append(content); summary.append(row);
  return { summary, row, content };
}

export function updateCardIndicator(row: HTMLElement, status: 'running' | 'pending' | 'thinking' | 'stopped' | 'failed' | 'succeeded' | 'neutral'): HTMLElement {
  const indicator = Array.from(row.children).find(child => child.classList.contains('tool-card-spinner') || child.classList.contains('tool-card-dot'));
  const className = ['running', 'pending', 'thinking'].includes(status) ? 'tool-card-spinner' : `tool-card-dot tool-card-${status}`;
  if (indicator?.className === className) return indicator as HTMLElement;
  const next = row.ownerDocument.createElement('span');
  next.className = className; next.setAttribute('aria-hidden', 'true');
  if (indicator) indicator.replaceWith(next); else row.prepend(next);
  return next;
}

/** Update disclosure text without replacing its retained decorative arrow. */
export function setCardSummaryLabel(summary: HTMLElement, label: string): void {
  let text = summary.querySelector<HTMLElement>('.card-disclosure-label');
  if (!text) {
    text = summary.ownerDocument.createElement('span');
    text.className = 'card-disclosure-label';
    summary.append(text);
  }
  if (text.textContent !== label) text.textContent = label;
}

export interface ToolOutputScrollState { top: number; atBottom: boolean; }
const outputViewports = new WeakMap<ParentNode, HTMLElement>();
export function associateOutputViewport(root: ParentNode, viewport?: HTMLElement): void {
  if (viewport) outputViewports.set(root, viewport); else outputViewports.delete(root);
}
function liveViewport(root: ParentNode): HTMLElement | null {
  const associated = outputViewports.get(root);
  if (associated) return associated.classList.contains('tool-output-streaming') ? associated : null;
  return Array.from(root.querySelectorAll<HTMLElement>('.tool-output-streaming')).find(output => output.closest('.tool-card') === root) ?? null;
}

/**
 * Keeps the automatic lifecycle default separate from explicit user toggles.
 * Browser details elements emit a deferred toggle event for their initial `open`
 * value, which must not make a running card stay open after it completes.
 */
export function createToolDetails(document: Document, expanded: Map<string, boolean>, key: string, defaultOpen = false, onManualToggle?: (key: string) => void): HTMLDetailsElement {
  const node = document.createElement("details");
  node.dataset.detailKey = key;
  const initialOpen = expanded.get(key) ?? defaultOpen;
  node.open = initialOpen;
  let ignoreInitialToggle = initialOpen;
  node.addEventListener("toggle", () => {
    if (node.dataset.automaticOpenChange === "true") {
      delete node.dataset.automaticOpenChange;
      ignoreInitialToggle = false;
      return;
    }
    if (ignoreInitialToggle && node.open === initialOpen) {
      ignoreInitialToggle = false;
      return;
    }
    ignoreInitialToggle = false;
    expanded.set(key, node.open);
    onManualToggle?.(key);
  });
  return node;
}

/** Changes the automatic running-state disclosure without recording a user toggle. */
export function setToolDetailsAutoOpen(node: HTMLDetailsElement, open: boolean): void {
  if (node.open === open) return;
  node.dataset.automaticOpenChange = "true";
  node.open = open;
}

/** Short-lived render pass only. Never apply the old alignment to a newly
 * disclosed body, even if the invocation ID and outer shell are unchanged. */
export function captureRetainedOutput(root: HTMLDetailsElement): (() => void) | undefined {
  if (!root.open) return;
  const output = liveViewport(root);
  if (!output) return;
  const previous = outputPosition(output);
  return () => {
    if (root.open && output.isConnected && liveViewport(root) === output)
      restoreStreamingOutput(root, previous);
  };
}

/** Captures only the live-output viewport, never the page transcript scroll position. */
export function captureStreamingOutput(root: ParentNode): ToolOutputScrollState | undefined {
  const output = liveViewport(root);
  return output ? outputPosition(output) : undefined;
}

function outputPosition(output: HTMLElement): ToolOutputScrollState {
  return {
    top: output.scrollTop,
    atBottom: output.scrollTop + output.clientHeight >= output.scrollHeight - 2,
  };
}

/** Restores inspection position, or follows new live output when the viewport was at its bottom. */
export function restoreStreamingOutput(root: ParentNode, previous?: ToolOutputScrollState): void {
  const output = liveViewport(root);
  if (!output) return;
  // No pre-paint viewport existed on the first frame. A nonzero position
  // already established since mount takes priority over initial auto-follow.
  if (!previous && output.scrollTop > 0) return;
  output.scrollTop = previous && !previous.atBottom ? previous.top : output.scrollHeight;
}

