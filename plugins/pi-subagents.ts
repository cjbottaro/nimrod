import type { CardPresentation, CustomMessageCardPlugin } from '../src/card-plugin-api';

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;
const text = (value: unknown) => typeof value === 'string' ? value : '';
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const label = (details: Record<string, unknown>) => {
  const status = text(details.status);
  switch (status) {
    case 'completed': return 'Completed';
    case 'steered': return 'Completed (steered)';
    case 'error': return 'Failed';
    case 'stopped': return 'Stopped';
    case 'aborted': return 'Aborted';
    default: return status;
  }
};
function outcome(details: Record<string, unknown>): NonNullable<CardPresentation['status']> {
  const status = text(details.status);
  const kind = status === 'completed' || status === 'steered' ? 'succeeded' : status === 'error' ? 'failed'
    : status === 'stopped' || status === 'aborted' ? 'stopped' : 'neutral';
  return { kind, label: label(details) || 'Unknown outcome' };
}
function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : seconds ? `${seconds}s` : '<1s';
}
function stats(details: Record<string, unknown>): string {
  const ms = count(details.durationMs), tools = count(details.toolUses);
  return [ms && duration(ms), tools && `${tools} tool use${tools === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
}

const plugin: CustomMessageCardPlugin = {
  apiVersion: 2,
  id: 'pi-subagents.notification',
  targets: [{ backend: 'pi' }],
  customTypes: ['subagent-notification'],
  matches: data => !!text(record(data.details)?.description).trim() && !!text(record(data.details)?.status).trim(),
  supports: data => data.source.backend === 'pi' && data.customType === 'subagent-notification',
  mount(context) {
    const { document } = context;
    const output = document.createElement('div');
    output.tabIndex = 0;
    output.setAttribute('aria-label', 'Subagent result');
    output.style.font = 'inherit';
    context.body.append(output);
    const unregister = context.registerOutput('subagent-result', output);
    let previous = '';
    return {
      update(data) {
        const details = record(data.details) ?? {};
        const others = Array.isArray(details.others) ? details.others.flatMap(value => {
          const item = record(value);
          return item && text(item.description) ? [item] : [];
        }) : [];
        const primary = outcome(details);
        const status = others.some(item => outcome(item).label !== primary.label)
          ? { kind: 'neutral' as const, label: 'Mixed outcomes' } : primary;
        // Keep all separators in the same inline run, outside the shell's slot gaps.
        const title = [text(details.description) || 'Task', 'Subagent', stats(details), others.length && `+${others.length} more`].filter(Boolean).join(' · ');
        context.renderPresentation({ title, status, sections: [] });
        const result = [details, ...others].map(item => ({
          heading: item === details ? '' : [text(item.description), label(item), stats(item)].filter(Boolean).join(' · '),
          body: [text(item.error), text(item.resultPreview)].filter(Boolean).filter((value, i, all) => all.indexOf(value) === i).join('\n\n'),
        }));
        const signature = JSON.stringify(result);
        if (previous !== signature) {
          previous = signature;
          const nodes: HTMLElement[] = [];
          for (const { heading, body } of result) {
            if (heading) {
              const headingNode = document.createElement('p');
              const strong = document.createElement('strong');
              strong.textContent = heading;
              headingNode.append(strong); nodes.push(headingNode);
            }
            if (body) nodes.push(context.markdown(body));
          }
          output.replaceChildren(...nodes);
          output.hidden = nodes.length === 0;
        }
      },
      dispose: unregister,
    };
  },
};
export default plugin;
