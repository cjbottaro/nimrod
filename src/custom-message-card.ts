import type { CustomMessageCardData, CustomMessageCardPlugin } from './card-plugin-api';
import { createCardSummary } from './pi/card-shell';
import { DomCardController, type CardDomHost } from './pi/dom-card-renderer';

export function createCustomMessageCard(document: Document, renderer: CustomMessageCardPlugin, host: CardDomHost) {
  const node = document.createElement('details');
  node.className = 'custom-message-card';
  const summary = createCardSummary(document);
  const slot = document.createElement('span');
  slot.className = 'custom-message-summary';
  summary.append(slot);
  const body = document.createElement('div');
  const raw = document.createElement('details');
  raw.className = 'tool-raw-inputs';
  const output = document.createElement('pre');
  output.tabIndex = 0;
  output.setAttribute('aria-label', 'Raw message');
  raw.append(createCardSummary(document, 'Raw message'), output);
  node.append(summary, body, raw);

  let current: Readonly<CustomMessageCardData> | undefined;
  let rendered: Readonly<CustomMessageCardData> | undefined;
  function refreshRaw() {
    if (!raw.open || rendered === current || !current) return;
    rendered = current;
    output.textContent = JSON.stringify({ customType: current.customType, content: current.content, details: current.details }, null, 2);
  }
  raw.addEventListener('toggle', refreshRaw);
  const controller = new DomCardController(renderer, slot, body, data => ({
    title: data.customType, sections: [],
  }), host);
  return {
    node, update(data: Readonly<CustomMessageCardData>, streaming: boolean) {
      current = data;
      controller.update(data, { streaming });
      refreshRaw();
    },
    dispose() {
      raw.removeEventListener('toggle', refreshRaw);
      controller.dispose();
    },
  };
}
