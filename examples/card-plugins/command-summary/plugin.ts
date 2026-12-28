import type { CardPlugin, ToolCardData } from '../../../src/card-plugin-api';

const plugin: CardPlugin<ToolCardData> = {
  apiVersion: 2,
  lazyBody: true,
  id: 'example.command-summary',
  tools: ['bash', 'shell', 'terminal'],
  supports: () => true,
  mount(context) {
    const doc = context.document;
    const title = doc.createElement('span'); title.className = 'tool-card-title';
    const preview = doc.createElement('span'); preview.className = 'tool-card-preview';
    context.summary.append(title, preview);

    let command = '', draft = '';
    function mountBody() {
      let retired = false;
      const label = doc.createElement('label'); label.textContent = 'Local card note ';
      const note = doc.createElement('input'); note.type = 'text'; note.setAttribute('aria-label', 'Local card note'); label.append(note);
      const copy = doc.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy command'; copy.disabled = !context.capabilities.copy;
      const status = doc.createElement('span'); status.setAttribute('role', 'status');
      const output = doc.createElement('pre'); output.tabIndex = 0; output.setAttribute('aria-label', 'Command output');
      context.body.append(label, copy, status, output);
      const unregister = context.registerOutput('command-output', output);
      let pending = false;
      const stop = context.on(copy, 'click', async () => {
        if (pending) return;
        pending = true; copy.setAttribute('aria-busy', 'true');
        try {
          await context.copy(command);
          if (!retired && !context.signal.aborted) context.mutate(() => { status.textContent = 'Copied'; });
        } catch {
          if (!retired && !context.signal.aborted) context.mutate(() => { status.textContent = 'Copy failed'; });
        } finally { pending = false; if (!retired && !context.signal.aborted) copy.removeAttribute('aria-busy'); }
      });
      note.value = draft;
      return {
        output,
        dispose() {
          retired = true; draft = note.value;
          stop(); unregister(); context.body.replaceChildren();
        },
      };
    }
    let body: ReturnType<typeof mountBody> | undefined;
    return {
      update(data, state) {
        const args = data.arguments && typeof data.arguments === 'object' && !Array.isArray(data.arguments) ? data.arguments as Record<string, unknown> : {};
        command = typeof args.command === 'string' ? args.command : '';
        title.textContent = typeof data.name === 'string' ? data.name : 'Command';
        preview.textContent = command;
        if (state.summaryOnly) { body?.dispose(); body = undefined; return; }
        const { output } = body ??= mountBody();
        const text = data.resultOutput || data.executionOutput || '';
        if (output.textContent !== text) output.textContent = text;
        // Do not rebuild note or controls: local input/focus survives streaming updates.
      },
      dispose() { body?.dispose(); },
    };
  },
};
export default plugin;
