import { SessionConfigurationController, ConfigurationDeferred } from '../session-configuration';
import {
  SessionCommandQueue,
  commandCatalog,
  parseCommand,
  type SessionCommands,
  type SlashCommand,
} from '../session-commands';
import type { ClaudeClient } from './client';

const reports: SlashCommand[] = [
  { name: 'context', description: 'Show Claude Code context-window usage', source: 'GUI' },
  { name: 'usage', description: 'Show session cost estimate and subscription type', source: 'GUI' },
];
export function controls(
  c: ClaudeClient,
  idle: () => boolean,
  lastKey: () => string | null,
  changed: () => void,
  runSkill: (id: string, text: string) => Promise<void>,
) {
  let catalog: SlashCommand[] = reports;
  const allowed = (text: string) =>
    reports.some((r) => text.trim() === '/' + r.name) ||
    catalog.some((r) => r.source === 'Skill' && r.name === parseCommand(text)?.name);
  let model: string | undefined, mode: string | undefined, metrics: string | undefined;
  const configuration = new SessionConfigurationController(
    {
      capabilities: () => [
        { id: 'model', label: 'Model', availability: idle() ? 'ready' : 'deferred' },
        { id: 'mode', label: 'Permission mode', availability: idle() ? 'ready' : 'deferred' },
      ],
      get: (setting) => (setting === 'mode' ? mode : model),
      choices: async (setting) =>
        setting === 'mode'
          ? [
              { value: 'default', label: 'Default' },
              { value: 'plan', label: 'Plan' },
              { value: 'acceptEdits', label: 'Accept edits' },
            ]
          : c.request<{ value: string; label: string }[]>('models'),
      async apply(setting, value, current, dispatched) {
        if (!idle()) throw new ConfigurationDeferred();
        if (!current()) return;
        dispatched();
        if (setting === 'mode') mode = await c.request<string>('mode', { value });
        else model = await c.request<string>('model', { value });
      },
    },
    changed,
  );
  const queue = new SessionCommandQueue(
    idle,
    async (_id, _text, _signal, dispatch) => {
      if (!allowed(_text)) throw new Error('Command no longer available');
      dispatch();
      if (!reports.some((r) => _text.trim() === '/' + r.name)) {
        await runSkill(_id, _text.trimStart());
        queue.output('Claude Code finished the skill turn.');
        return;
      }
      if (_text.trim() === '/usage') {
        const v = await c.request<{ cost: number; subscription: string | null }>('usage');
        queue.output(
          `Session estimate: $${v.cost.toFixed(3)}${v.subscription ? ' · ' + v.subscription : ''}. Not a billing statement.`,
        );
        return;
      }
      const v = await c.request<{ model: string; tokens: number; limit: number; percentage: number }>('context');
      metrics = `${v.percentage}% · ${v.tokens.toLocaleString()} / ${v.limit.toLocaleString()} tokens`;
      queue.output(`${v.model}: ${metrics}`);
    },
    changed,
    'Claude Code',
  );
  const commands: SessionCommands = {
    catalog: commandCatalog(() => catalog),
    validate: (text) => (!allowed(text) ? 'Command or arguments not supported. Your draft was kept.' : undefined),
    invoke: ({ id, text }) =>
      allowed(text) ? queue.enqueue(id, text, lastKey()) : Promise.reject(new Error('Unsupported Claude Code command')),
    get operations() {
      return queue.operations;
    },
    cancel: (key) => queue.cancel(undefined, key),
  };
  return {
    configuration,
    commands,
    setSkills(rows: { name: string; description: string }[]) {
      catalog = [...reports, ...rows.map((r) => ({ ...r, source: 'Skill' as const }))];
    },
    get model() {
      return model;
    },
    get mode() {
      return mode;
    },
    get metrics() {
      return metrics;
    },
    setModel(v: string, m?: string) {
      model = v;
      mode = m;
    },
    update() {
      configuration.update();
      queue.update();
    },
    dispose(reason: string) {
      configuration.dispose(reason);
      queue.cancel(reason);
    },
  };
}
