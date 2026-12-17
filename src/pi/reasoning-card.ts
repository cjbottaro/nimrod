import { DomCardController, type CardDomHost } from './dom-card-renderer';
import { reasoningDomRenderer } from './card-plugins/reasoning';
import { createCardSummaryRow, mountCardIndicator } from './card-shell';
const instances = new WeakMap<HTMLDetailsElement, {
  chrome: ReturnType<typeof mountCardIndicator>;
  controller: DomCardController<string>;
}>();
export function disposeReasoningCard(details: HTMLDetailsElement): void {
  instances.get(details)?.chrome.dispose();
  instances.delete(details);
}
export type ReasoningRenderer = (thinking: string) => HTMLElement;

export function renderReasoningCard(document: Document, expanded: Map<string, boolean>, key: string, thinking: unknown,
  render: ReasoningRenderer, streaming = false, host: CardDomHost = {}): HTMLDetailsElement | undefined {
  if (typeof thinking !== 'string' || !thinking.trim()) return undefined;
  const details = document.createElement('details'); details.className = 'tool-card reasoning-card'; details.dataset.detailKey = key;
  details.open = expanded.get(key) ?? false;
  const toggle = () => expanded.set(key, details.open);
  details.addEventListener('toggle', toggle);
  const { summary, row, content } = createCardSummaryRow(document);
  const indicator = document.createElement('span'); indicator.setAttribute('aria-hidden', 'true');
  row.prepend(indicator);
  const body = document.createElement('div'); body.className = 'reasoning-body';
  details.append(summary, body);
  const controller = new DomCardController(reasoningDomRenderer, content, body,
    text => ({ title: 'Reasoning', sections: [{ key: 'reasoning', label: 'Reasoning', text }] }), { ...host, markdown: render });
  const chrome = mountCardIndicator(summary, indicator, 'reasoning-indicator',
    running => `Reasoning (${running ? 'streaming' : 'complete'})`, () => {
      details.removeEventListener('toggle', toggle);
      controller.dispose();
    });
  instances.set(details, { chrome, controller });
  updateReasoningCard(details, thinking, render, streaming); return details;
}
export function updateReasoningCard(details: HTMLDetailsElement, thinking: string, _render: ReasoningRenderer, streaming: boolean): void {
  const instance = instances.get(details);
  instance?.chrome.update(Number(streaming));
  instance?.controller.update(thinking, { streaming });
}
