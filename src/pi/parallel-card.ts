import type { ParallelToolCluster } from './tool-progress';
import { DomCardController, type CardDomHost } from './dom-card-renderer';
import { parallelDomRenderer } from './card-plugins/parallel';
import { createCardSummaryRow, mountCardIndicator } from './card-shell';
const instances = new WeakMap<HTMLDetailsElement, {
  chrome: ReturnType<typeof mountCardIndicator>;
  controller: DomCardController<ParallelToolCluster>;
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
  details = document.createElement('details'), host: CardDomHost = {}): HTMLDetailsElement {
  let instance = instances.get(details);
  if (!instance || instance.summary.parentNode !== details || instance.row.parentNode !== instance.summary
    || instance.content.parentNode !== instance.row || instance.list.parentNode !== details) {
    const open = instance ? details.open : true;
    disposeParallelCard(details);
    details.replaceChildren(); details.className = 'tool-card parallel-tool-card'; details.open = open;
    const { summary, row, content } = createCardSummaryRow(document);
    const indicator = document.createElement('span'); indicator.setAttribute('aria-hidden', 'true');
    row.prepend(indicator);
    const list = document.createElement('ul'); list.className = 'parallel-tool-list'; details.append(summary, list);
    const controller = new DomCardController(parallelDomRenderer, content, list,
      data => ({ title: 'Parallel tools', sections: [{ key: 'raw', label: 'Tool activity', text: JSON.stringify(data.tools, null, 2) }] }), host);
    const chrome = mountCardIndicator(summary, indicator, 'parallel-indicator',
      running => `Parallel tools — ${running} running`, () => controller.dispose());
    instance = { chrome, controller, summary, row, content, indicator, list };
    instances.set(details, instance);
  }
  // Repair a detached indicator without remounting the plugin or moving its rows.
  if (instance.indicator.parentNode !== instance.row) instance.row.prepend(instance.indicator);
  const running = cluster.tools.filter(tool => tool.status === 'running').length;
  instance.chrome.update(running);
  instance.controller.update(cluster, { streaming: running > 0 });
  return details;
}
