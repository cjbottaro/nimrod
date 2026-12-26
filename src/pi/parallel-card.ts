import type { ParallelToolCluster } from './tool-progress';
import { DomCardController, type CardDomHost } from './dom-card-renderer';
import type { CardSource, ParallelCardData } from '../card-plugin-api';
import { defaultCardRenderers, mountRawCardData, type TranscriptCardRenderers } from '../card-renderers';
import { toolInputPreview } from './card-plugins/input-preview';
import { createCardSummaryRow, mountCardIndicator } from './card-shell';
const instances = new WeakMap<HTMLDetailsElement, {
  chrome: ReturnType<typeof mountCardIndicator>;
  controller: DomCardController<ParallelCardData>;
  raw?: ReturnType<typeof mountRawCardData>;
  summary: HTMLElement;
  row: HTMLElement;
  content: HTMLElement;
  indicator: HTMLElement;
  list: HTMLElement;
}>();
export function disposeParallelCard(details: HTMLDetailsElement): void {
  instances.get(details)?.chrome.dispose();
  instances.delete(details);
}

export function renderParallelToolCard(document: Document, cluster: ParallelToolCluster,
  details = document.createElement('details'), host: CardDomHost = {},
  renderers: TranscriptCardRenderers = defaultCardRenderers, source?: Readonly<CardSource>): HTMLDetailsElement {
  const data: ParallelCardData = {
    id: cluster.id,
    tools: cluster.tools.map(tool => ({ ...tool, preview: toolInputPreview(tool.name, tool.arguments) })),
  };
  let instance = instances.get(details);
  if (!instance || instance.summary.parentNode !== details || instance.row.parentNode !== instance.summary
    || instance.content.parentNode !== instance.row || instance.list.parentNode !== details) {
    const key = `parallel:${cluster.id}`;
    const open = instance ? details.open : host.inspection?.(key)?.parallelOpen ?? true;
    disposeParallelCard(details);
    details.replaceChildren(); details.className = 'tool-card parallel-tool-card'; details.open = open;
    const { summary, row, content } = createCardSummaryRow(document);
    const indicator = document.createElement('span'); indicator.setAttribute('aria-hidden', 'true');
    row.prepend(indicator);
    const list = document.createElement('ul'); list.className = 'parallel-tool-list'; details.append(summary, list);
    const renderer = renderers.selectParallel(data, source);
    const raw = renderer === defaultCardRenderers.selectParallel(data, source) ? undefined : mountRawCardData(details, 'Raw tool activity', host.lazy, host.disclose, host.ports, key);
    const controller = new DomCardController<ParallelCardData>(renderer, content, list,
      data => ({ title: 'Parallel tools', sections: [{ key: 'raw', label: 'Tool activity', text: JSON.stringify(data.tools, null, 2) }] }), host);
    const remember = () => {
      if (details.open === open && !host.inspection?.(key)) return;
      const memory = host.inspection?.(key, true);
      if (memory) memory.parallelOpen = details.open;
    };
    details.addEventListener('toggle', remember);
    const chrome = mountCardIndicator(summary, indicator, 'parallel-indicator',
      running => `Parallel tools — ${running} running`, () => { details.removeEventListener('toggle', remember); raw?.dispose(); controller.dispose(); });
    instance = { chrome, controller, raw, summary, row, content, indicator, list };
    instances.set(details, instance);
  }
  // Repair a detached indicator without remounting the plugin or moving its rows.
  if (instance.indicator.parentNode !== instance.row) instance.row.prepend(instance.indicator);
  const running = cluster.tools.filter(tool => tool.status === 'running').length;
  instance.chrome.update(running);
  instance.raw?.update(cluster);
  instance.controller.update(data, { streaming: running > 0 });
  return details;
}
