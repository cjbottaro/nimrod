import type { CustomMessageCardData, CustomMessageCardPlugin } from './card-plugin-api';
import { createCardSummary, createCardSummaryRow, updateCardIndicator } from './pi/card-shell';
import { DomCardController, type CardDomHost } from './pi/dom-card-renderer';

export function createCustomMessageCard(document: Document, renderer: CustomMessageCardPlugin, host: CardDomHost, key?: string) {
  const node = document.createElement('details');
  node.className = 'custom-message-card';
  const { summary, row, content } = createCardSummaryRow(document);
  updateCardIndicator(row, 'neutral');
  const body = document.createElement('div');
  body.className = 'card-plugin-body';
  const raw = document.createElement('details');
  raw.className = 'tool-raw-inputs';
  const output = document.createElement('pre');
  output.tabIndex = 0;
  output.setAttribute('aria-label', 'Raw message');
  raw.append(createCardSummary(document, 'Raw message'), output);
  node.append(summary, body, raw);

  let current: Readonly<CustomMessageCardData> | undefined;
  let rendered: Readonly<CustomMessageCardData> | undefined;
  let release: (() => void) | undefined;
  function refreshRaw() {
    if (!raw.open || host.lazy && !node.open) { release?.(); release = undefined; rendered = undefined; output.textContent = ''; return; }
    if (rendered === current || !current) return;
    rendered = current;
    output.textContent = JSON.stringify({ customType: current.customType, content: current.content, details: current.details }, null, 2);
    release ??= host.ports?.bind(output, key, 'raw-message', () => false);
  }
  const toggle = () => host.disclose ? host.disclose(refreshRaw, 'raw-disclosure') : refreshRaw();
  raw.addEventListener('toggle', toggle);
  node.addEventListener('toggle', toggle);
  const controller = new DomCardController(renderer, content, body, data => ({
    title: data.customType, sections: [],
  }), {
    ...host,
    onPresentation({ title, preview, status }) {
      updateCardIndicator(row, status?.kind ?? 'neutral');
      if (status) {
        const description = [title, status.label, preview].filter(Boolean).join(' · ');
        summary.setAttribute('aria-label', description);
        summary.title = description;
      } else {
        summary.removeAttribute('aria-label');
        summary.removeAttribute('title');
      }
    },
  });
  return {
    node, update(data: Readonly<CustomMessageCardData>, streaming: boolean) {
      current = data;
      controller.update(data, { streaming });
      refreshRaw();
    },
    dispose() {
      release?.(); current = rendered = undefined;
      raw.removeEventListener('toggle', toggle);
      node.removeEventListener('toggle', toggle);
      controller.dispose();
    },
  };
}
