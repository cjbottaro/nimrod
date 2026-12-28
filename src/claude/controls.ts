import {
  SessionConfigurationController,
  ConfigurationDeferred,
  ConfigurationUncertain,
  type ConfigurationSetting,
} from '../session-configuration';
import {
  SessionCommandQueue,
  commandCatalog,
  parseCommand,
  type SessionCommands,
  type SlashCommand,
} from '../session-commands';
import { formatQuota, type QuotaWindow } from '../usage-limits';
import { isRecord } from '../json-rpc-connection';
import { compactTokenCount, contextPercent, formatAutoCompaction, formatContextUsage } from '../usage-format';
import type { ImageContent } from '../image-attachments';
import { ClaudeRequestRejected, type ClaudeClient, type ClaudeModel, type Skill } from './client';

interface ContextReport {
  model: string;
  tokens: number;
  limit: number;
  percentage: number;
  autoCompactionEnabled?: boolean;
}

const reports: SlashCommand[] = [
  { name: 'context', description: 'Show Claude Code context-window usage', source: 'GUI' },
  { name: 'usage', description: 'Show session cost estimate and refresh account quota', source: 'GUI' },
];
const modeLabels: Record<string, string> = {
  default: 'Default',
  plan: 'Plan',
  acceptEdits: 'Accept edits',
  auto: 'Auto',
  dontAsk: "Don't ask",
  bypassPermissions: 'Bypass permissions',
};

export function controls(
  c: ClaudeClient,
  idle: () => boolean,
  lastKey: () => string | null,
  changed: () => void,
  runSkill: (id: string, text: string, images?: readonly ImageContent[]) => Promise<void>,
  captureUsage?: (limits: unknown) => void,
) {
  let catalog: SlashCommand[] = reports;
  const allowed = (text: string) =>
    reports.some((r) => text.trim() === '/' + r.name) ||
    catalog.some(
      (r) => r.source === 'Skill' && [r.name, ...(r.aliases ?? [])].includes(parseCommand(text)?.name ?? ''),
    );
  let model: string | undefined, mode: string | undefined;
  let context: { text: string; title: string } | undefined;
  let disposed = false, reading: number | undefined, refreshAgain = false;
  let startupMode: string | undefined, modeRevision = 0;
  let autoModel: string | undefined;
  const reportMode = (value: string) => {
    if (value === 'auto') autoModel = model;
    if (mode !== value) { mode = value; modeRevision++; }
  };
  let quota: ReturnType<typeof formatQuota>;
  let reportedQuota: QuotaWindow[] = [], quotaRevision = 0;
  const liveQuota = new Map<string, { window: QuotaWindow; revision: number }>();
  const projectQuota = () => {
    const next = formatQuota([
      ...reportedQuota.map(window => liveQuota.get(window.label)?.window ?? window),
      ...(['5h', '7d'] as const).flatMap(label => {
        const live = liveQuota.get(label);
        return live && !reportedQuota.some(window => window.label === label) ? [live.window] : [];
      }),
    ]);
    if (quota?.text === next?.text && quota?.title === next?.title) return false;
    quota = next;
    return true;
  };
  let effort: string | undefined,
    models: ClaudeModel[] = [],
    modeControl = false,
    revision = 0;
  const find = (v?: string) =>
    v === undefined
      ? undefined
      : (models.find((m) => m.value === v) ??
        // Several rows can resolve to one model. Prefer the one that names it over the "default" alias.
        models.find((m) => m.resolvedModel === v && m.value !== 'default') ??
        models.find((m) => m.resolvedModel === v));
  /** Keep the selected alias while it still covers the reported model. */
  const reported = (v: string, selected?: string) => {
    const row = models.find((m) => m.value === selected);
    return row && (row.value === v || row.resolvedModel === v) ? row.value : (find(v)?.value ?? v);
  };
  const levels = (v?: string) => find(v)?.levels ?? [];
  const invalidate = (clear = false) => {
    revision++;
    if (clear) context = undefined;
  };
  const readContext = () => c.request<ContextReport>('context');
  const adoptContext = (report: ContextReport, start: number) => {
    if (disposed || start !== revision) return;
    const percent = contextPercent(report.tokens, report.limit);
    const usage = percent !== undefined ? formatContextUsage(percent, compactTokenCount(report.limit)) : undefined;
    const compaction = formatAutoCompaction(report.autoCompactionEnabled);
    const text = [usage, compaction].filter(Boolean).join(' · ');
    const title = [usage && `Context: ${report.tokens} / ${report.limit} tokens`, compaction].filter(Boolean).join('\n');
    const nextModel = !model && typeof report.model === 'string' && report.model ? reported(report.model) : model;
    if (nextModel === model && (text || undefined) === context?.text && (title || undefined) === context?.title) return;
    model = nextModel;
    context = text ? { text, title } : undefined;
    changed();
  };
  function refreshContext() {
    if (disposed || !idle()) return;
    if (reading !== undefined) {
      if (reading !== revision) refreshAgain = true;
      return;
    }
    const start = reading = revision;
    void readContext().then(report => adoptContext(report, start)).catch(() => {
      // Optional metadata on older CLIs; no command/card or readiness failure.
    }).finally(() => {
      reading = undefined;
      if (refreshAgain) {
        refreshAgain = false;
        refreshContext();
      }
    });
  }
  const configuration = new SessionConfigurationController(
    {
      capabilities: (desired): ConfigurationSetting[] => [
        { id: 'model', label: 'Model', availability: idle() ? 'ready' : 'deferred' },
        ...(modeControl
          ? [
              {
                id: 'mode',
                label: 'Permission mode',
                availability: idle() ? ('ready' as const) : ('deferred' as const),
              },
            ]
          : []),
        ...(levels(desired.model ?? model).length
          ? [
              {
                id: 'thinking',
                label: 'Thinking level',
                dependsOn: ['model'],
                availability: idle() ? ('ready' as const) : ('deferred' as const),
              },
            ]
          : []),
      ],
      get: (setting) => (setting === 'mode' ? mode : setting === 'thinking' ? effort : model),
      choices: async (setting, desired) =>
        setting === 'mode'
          ? // A configured startup mode stays selectable; never offer a bypass the user did not configure.
            [...new Set(['default', 'plan', 'acceptEdits', 'dontAsk', ...(model && autoModel === model && find(model)?.supportsAutoMode !== false ? ['auto'] : []), ...(startupMode && startupMode !== 'auto' ? [startupMode] : [])])].map((value) => ({
              value,
              label: modeLabels[value] ?? value,
            }))
          : setting === 'thinking'
            ? levels(desired.model ?? model).map((value) => ({ value, label: value }))
            : (models = await c.request<ClaudeModel[]>('models')),
      async apply(setting, value, current, dispatched) {
        if (!idle()) throw new ConfigurationDeferred();
        if (!current()) return;
        dispatched();
        invalidate(true);
        try {
          if (setting === 'mode') {
            const before = modeRevision;
            const actual = await c.request<string | undefined>('mode', { value });
            if (before === modeRevision) { if (actual) reportMode(actual); else mode = undefined; }
          } else if (setting === 'model') {
            const actual = await c.request<{ model?: string; effort?: string | null }>('model', { value });
            const next = actual.model ? reported(actual.model, value) : undefined;
            if (next !== model) autoModel = undefined;
            model = next;
            effort = actual.effort ?? undefined;
          } else {
            effort = undefined;
            effort = (await c.request<string | null>('effort', { value })) ?? undefined;
            if (effort !== value)
              throw new ConfigurationUncertain(
                'Effort request acknowledged; effective level not reported. Nothing was retried.',
              );
          }
        } catch (e) {
          if (e instanceof ClaudeRequestRejected) throw e;
          throw new ConfigurationUncertain(String(e));
        } finally {
          refreshContext();
        }
      },
    },
    changed,
  );
  const queue = new SessionCommandQueue(
    idle,
    async (_id, _text, _signal, dispatch, images) => {
      if (!allowed(_text)) throw new Error('Command no longer available');
      const skill = !reports.some((r) => _text.trim() === '/' + r.name);
      if (!skill && images?.length) throw new Error('Only Claude Code skills can be sent with images.');
      dispatch();
      if (skill) {
        await runSkill(_id, _text.trimStart(), images);
        return;
      }
      if (_text.trim() === '/usage') {
        const before = quotaRevision;
        const v = await c.request<{ cost: number; subscription: string | null; rateLimits?: unknown }>('usage');
        captureUsage?.(v.rateLimits);
        const limits = isRecord(v.rateLimits) ? v.rateLimits.limits : undefined;
        reportedQuota = Array.isArray(limits) ? limits.slice(0, 20).flatMap(row => {
          if (!isRecord(row) || typeof row.kind !== 'string') return [];
          const scope = isRecord(row.scope) ? row.scope : undefined;
          const scoped = scope?.model ?? scope?.surface;
          const name = isRecord(scoped) && typeof scoped.display_name === 'string' ? scoped.display_name : undefined;
          const label = row.kind === 'session' ? '5h' : row.group === 'weekly' ? '7d' : row.kind.replaceAll('_', ' ');
          return [{ label: name ? `${label} (${name})` : label, used: row.percent, reset: typeof row.resets_at === 'string' ? Date.parse(row.resets_at) : undefined }];
        }) : [];
        for (const window of reportedQuota) {
          if ((liveQuota.get(window.label)?.revision ?? Infinity) <= before) liveQuota.delete(window.label);
        }
        projectQuota();
        queue.output(
          `Session estimate: $${v.cost.toFixed(3)}${v.subscription ? ' · ' + v.subscription : ''}. Not a billing statement.`,
        );
        return;
      }
      const start = revision;
      const v = await readContext();
      const summary = `${v.percentage}% · ${v.tokens.toLocaleString()} / ${v.limit.toLocaleString()} tokens`;
      adoptContext(v, start);
      queue.output(`${v.model}: ${summary}`);
    },
    changed,
    'Claude Code',
  );
  const commands: SessionCommands = {
    catalog: commandCatalog(() => catalog),
    validate: (text) => (!allowed(text) ? 'Command or arguments not supported. Your draft was kept.' : undefined),
    invoke: ({ id, text, images, onSkillOutcome }) =>
      allowed(text)
        ? queue.enqueue(id, text, lastKey(), { quiet: !reports.some((r) => text.trim() === '/' + r.name), images, onSkillOutcome })
        : Promise.reject(new Error('Unsupported Claude Code command')),
    get operations() {
      return queue.operations;
    },
    cancel: (key) => queue.cancel(undefined, key),
  };
  return {
    configuration,
    commands,
    handoffSkill: (id: string) => queue.handoff(id),
    cancelWaiting() {
      for (const op of queue.operations) if (op.cancellable) queue.cancel(undefined, op.key);
    },
    invalidate,
    init(
      rows: ClaudeModel[],
      confirmed: boolean,
      startup: { model?: string; effort?: string | null; permissionMode?: string },
    ) {
      models = rows;
      modeControl = confirmed;
      model = startup.model ? reported(startup.model) : undefined;
      effort = startup.effort ?? undefined;
      startupMode = startup.permissionMode;
      if (startupMode) reportMode(startupMode);
    },
    get modelLabel() {
      const row = find(model);
      const named = row?.value === 'default' ? find(row.resolvedModel) : row;
      return named?.value === 'default' ? (named.resolvedModel ?? named.label) : (named?.label ?? model);
    },
    get confirmedModelLabel() {
      if (model !== 'default') return this.modelLabel;
      const resolved = find(model)?.resolvedModel;
      return resolved && resolved !== 'default' ? find(resolved)?.label ?? resolved : undefined;
    },
    get modeLabel() {
      return mode && (modeLabels[mode] ?? mode);
    },
    get hasMode() {
      return modeControl;
    },
    get hasEffort() {
      return levels(model).length > 0;
    },
    get effort() {
      return effort;
    },
    setSkills(rows: Skill[]) {
      catalog = [...reports, ...rows.map((r) => ({ ...r, source: 'Skill' as const }))];
    },
    get model() {
      return model;
    },
    get mode() {
      return mode;
    },
    get quota() {
      return quota;
    },
    updateQuota(label: '5h' | '7d', used: number, reset?: number) {
      liveQuota.set(label, { window: { label, used, reset }, revision: ++quotaRevision });
      if (projectQuota()) changed();
    },
    get context() {
      return context;
    },
    refreshContext,
    setMode(value: string) {
      reportMode(value);
    },
    setModel(v: string, m?: string, e?: string | null) {
      const previous = model;
      model = reported(v, previous);
      if (model !== previous) autoModel = undefined;
      if (m) reportMode(m);
      // Subprocess init frames omit effort; absence says nothing about an unchanged model's level.
      if (e !== undefined || model !== previous) effort = e ?? undefined;
      if (model !== previous) {
        invalidate(true);
        refreshContext();
      }
    },
    update() {
      configuration.update();
      queue.update();
    },
    dispose(reason: string) {
      disposed = true;
      configuration.dispose(reason);
      queue.cancel(reason);
    },
  };
}
