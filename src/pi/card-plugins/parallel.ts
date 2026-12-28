import type { CardPresentation, ParallelCardData, ParallelCardPlugin } from '@nimrod/cards';
import { toolInputPreview } from './input-preview';

export const defaultParallelRenderer = {
  id: 'nimrod.parallel', supports: () => true,
  mount: () => ({
    update: (cluster: ParallelCardData): CardPresentation => ({ title: 'Parallel tools', sections: [],
      members: [...cluster.tools].sort((a, b) => (a.status === 'running' ? 1 : 0) - (b.status === 'running' ? 1 : 0))
        .map(tool => ({ key: tool.id, title: tool.name, preview: toolInputPreview(tool.name, tool.arguments) || '' })),
    }),
    dispose() {},
  }),
};

export const parallelDomRenderer: ParallelCardPlugin = {
  kind: 'parallel', targets: ['pi', 'copilot-sdk', 'claude-code', 'codex', 'antigravity', 'acp'].map(backend => ({ backend })),
  apiVersion: 2, lazyBody: true, id: 'nimrod.parallel', supports: () => true,
  mount(context) {
    const doc = context.document;
    const title = doc.createElement('span'); title.className = 'parallel-title'; title.textContent = 'Parallel tools'; context.summary.append(title);
    return { update(cluster, state) {
      if (state.summaryOnly) { context.body.replaceChildren(); return; }
      const ordered = [...cluster.tools].sort((a, b) => (a.status === 'running' ? 1 : 0) - (b.status === 'running' ? 1 : 0));
      const existing = new Map(Array.from(context.body.children).map(node => [(node as HTMLElement).dataset.toolId!, node as HTMLElement]));
      ordered.forEach((tool, index) => {
        let row = existing.get(tool.id);
        if (!row) {
          row = doc.createElement('li'); row.dataset.toolId = tool.id; row.className = 'parallel-tool-row';
          const indicator = doc.createElement('span'); indicator.className = 'member-indicator'; indicator.setAttribute('aria-hidden', 'true');
          const name = doc.createElement('span'); name.className = 'tool-card-title';
          const preview = doc.createElement('span'); preview.className = 'tool-card-preview';
          row.append(indicator, name, preview);
        }
        const indicator = row.querySelector<HTMLElement>('.member-indicator')!;
        indicator.className = 'member-indicator ' + (tool.status === 'running' ? 'tool-card-spinner' : tool.status === 'done' ? 'tool-card-dot tool-card-succeeded' : tool.status === 'failed' ? 'tool-card-dot tool-card-failed' : 'tool-card-dot');
        row.querySelector('.tool-card-title')!.textContent = tool.name;
        row.querySelector('.tool-card-preview')!.textContent = tool.preview || '';
        if (context.body.children[index] !== row) context.body.insertBefore(row, context.body.children[index] || null);
        existing.delete(tool.id);
      });
      for (const stale of existing.values()) stale.remove();
    }, dispose() {} };
  },
};
