import type { CardPresentation, ReasoningCardPlugin } from '@nimrod/cards';

export const defaultReasoningRenderer = {
  id: 'nimrod.reasoning', supports: (data: string) => !!data.trim(),
  mount: () => ({
    update: (thinking: string): CardPresentation => ({ title: 'Reasoning', preview: thinking.split(/\r?\n/).find(line => line.trim())?.trim() || '',
      sections: [{ key: 'reasoning', label: 'Reasoning', text: thinking, format: 'markdown' }] }),
    dispose() {},
  }),
};

/** Actual mounted plugin; the pure presentation helper above supports declaration fixtures. */
export const reasoningDomRenderer: ReasoningCardPlugin = {
  kind: 'reasoning', targets: ['pi', 'copilot-sdk', 'claude-code', 'codex', 'antigravity', 'acp'].map(backend => ({ backend })),
  apiVersion: 2, lazyBody: true, id: 'nimrod.reasoning', supports: text => !!text.trim(),
  mount(context) {
    const title = context.document.createElement('span'); title.className = 'tool-card-title'; title.textContent = 'Reasoning';
    const preview = context.document.createElement('span'); preview.className = 'tool-card-preview reasoning-preview';
    context.summary.append(title, preview);
    let previous: string | undefined;
    return { update(thinking, state) {
      preview.textContent = thinking.split(/\r?\n/).find(line => line.trim())?.trim() || '';
      if (state.summaryOnly) {
        if (previous !== undefined) context.body.replaceChildren();
        previous = undefined; return;
      }
      if (previous !== thinking) { context.body.replaceChildren(context.markdown(thinking)); previous = thinking; }
    }, dispose() {} };
  },
};
