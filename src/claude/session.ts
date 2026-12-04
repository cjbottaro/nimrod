import type { HarnessSession, SessionRequest } from '../harness-contract';
import type { HarnessSessionHost } from '../harness-host';
import type { ConnectSessionOptions, SessionLifecycle } from '../session-lifecycle';
import { sessionConnectionState } from '../session-lifecycle';
import { genericInteraction, noReferences, savedClose, temporaryClose } from '../harness-defaults';
import { conversationPort } from '../harness-conversation';
import { bindSessionCommands } from '../session-commands';
import { DEFAULT_IMAGE_INPUT, validateMessageImages, type SessionMessageInput } from '../session-message-input';
import { createMcpInspector } from '../mcp-inspector';
import { pickConfiguration } from '../configuration-picker';
import { sessionName } from '../session-naming';
import { ClaudeTranscript, type ClaudeMessage } from './transcript';
import { id, label, scope, type ClaudeCatalog } from './catalog';
import { ClaudeClient, type ClaudeEvent } from './client';
import { controls } from './controls';
import { permissions, inspect } from './interactions';

export function createClaudeSession(
  host: HarnessSessionHost,
  request: SessionRequest,
  available: () => boolean,
  make: (event: (p: ClaudeEvent) => void, disconnect: (e: Error) => void) => ClaudeClient,
  catalog: () => ClaudeCatalog | undefined,
): HarnessSession {
  const { ownership: owner, lifetime, effects } = host,
    temporary = request.mode === 'temporary';
  let ref = request.mode === 'resume' ? { kind: id, sessionId: request.reference.sessionId } : undefined;
  let initialName = request.mode === 'saved' ? request.initialName : undefined,
    attempted = false,
    retiring = false,
    ready = false;
  let client: ClaudeClient | undefined,
    active: string | undefined,
    followup: string | undefined,
    backgroundTasks = 0,
    transcript = new ClaudeTranscript(),
    control: ReturnType<typeof controls> | undefined;
  let cost: number | undefined, skillDone: ((error?: Error) => void) | undefined;
  const decisions = permissions(host),
    inspector = createMcpInspector(host, () => (ready ? client : undefined), inspect);
  const busy = () => !!(active || followup);
  const activity = () => {
    if (!ready) return 'Disconnected';
    const turn = followup ? 'Working on a follow-up…' : active ? 'Working…' : '';
    const tasks = backgroundTasks ? `${backgroundTasks} background ${backgroundTasks === 1 ? 'task' : 'tasks'} running` : '';
    return [turn, tasks].filter(Boolean).join(' · ') || 'Idle';
  };
  const state = () => ({
    busy: busy(),
    sessionUnavailable: !ready,
    messages: transcript.rows,
    status: activity(),
    configurationOperations: [...(control?.configuration.operations ?? []), ...(control?.commands.operations ?? [])],
    statusArea: {
      capabilities: { metrics: { label: 'Claude Code context usage' } },
      metrics: [cost === undefined ? '' : `$${cost.toFixed(3)} est.`, control?.metrics].filter(Boolean).join(' · '),
      metricsTitle: 'Claude Code usage estimate, not a billing statement',
      controlsLabel: 'Claude Code configuration',
      controls: ready
        ? [
            { id: 'model', label: control?.model || 'Model', title: 'Select Claude Code model', disabled: false },
            {
              id: 'mode',
              label: control?.mode || 'Permissions',
              title: 'Select Claude Code permission mode',
              disabled: false,
            },
          ]
        : [],
    },
  });
  const publish = () => effects.publish({ type: 'snapshot', state: state() });
  const valid = (c: ClaudeClient) => lifetime.current() && client === c && !owner.ended;
  function disconnect(message: string) {
    if (owner.ended) return;
    owner.ended = true;
    ready = false;
    active = undefined;
    followup = undefined;
    backgroundTasks = 0;
    inspector.cancel();
    decisions.clear();
    control?.dispose(message);
    skillDone?.(new Error(message));
    skillDone = undefined;
    transcript.finish();
    effects.retire();
    publish();
    effects.publish({ type: 'sessionDisconnected' });
    if (!retiring && !lifetime.closing() && !lifetime.deleting() && !effects.hasConnectionOutcome())
      effects.connection(message, !!ref || !attempted);
    effects.changed();
  }
  const canConnect = (options: ConnectSessionOptions) =>
    available() && lifetime.current() && lifetime.available(options) && !lifetime.closing() && !lifetime.deleting();
  async function connect(options: ConnectSessionOptions = {}) {
    if (!canConnect(options) || owner.starting || ready || (attempted && !ref)) return;
    if (ref && lifetime.conflicts(ref)) {
      effects.connection('This Claude Code session is already open.');
      return;
    }
    owner.starting = true;
    effects.changed();
    let attempt: ClaudeClient | undefined;
    try {
      await client?.stop();
      if (!canConnect(options)) return;
      // The SDK can emit live work as soon as the query opens. Install history
      // before applying those packets, including any pending decision.
      const startupEvents: ClaudeEvent[] = [];
      function receive(c: ClaudeClient, e: ClaudeEvent) {
        if (!valid(c) || lifetime.closing()) return;
        if (host.transcriptLog.enabled)
          host.transcriptLog.append({
            source: { backend: id, agent: label },
            sessionId: ref?.sessionId ?? c.token,
            connectionId: c.token,
            event: `sdk.${e.kind}`,
            payload: e,
          });
        if (e.kind === 'permission') {
          void decisions.request(c, e).catch((error) => {
            if (valid(c))
              effects.notice({
                id: 'claude-permission-error',
                operation: 'Answer permission',
                message: String(error),
              });
          });
        } else if (e.kind === 'retired') decisions.retire(e.decision);
        else if (e.kind === 'skills') {
          control?.setSkills(e.skills);
          publish();
        } else if (e.kind === 'model') {
          control?.setModel(e.model, e.mode);
          publish();
        } else if (e.kind === 'followup') {
          followup = e.id;
          transcript.followup(e.id);
          publish();
          effects.changed();
        } else if (e.kind === 'background' && e.count !== backgroundTasks) {
          backgroundTasks = e.count;
          publish();
          effects.changed();
        } else if (e.kind === 'task') {
          transcript.task(e.event);
          publish();
        } else if (e.kind === 'event' && (active === e.id || followup === e.id)) {
          transcript.receive(e.event);
          publish();
        } else if (e.kind === 'result' && (active === e.id || followup === e.id)) {
          const settlesSubmission = active !== undefined && (active === e.id || active === e.submission);
          const skill = settlesSubmission ? skillDone : undefined;
          if (settlesSubmission) {
            skillDone = undefined;
            active = undefined;
          }
          if (followup === e.id) followup = undefined;
          skill?.(e.failed ? new Error(e.message || 'Skill failed') : undefined);
          cost = typeof e.cost === 'number' && Number.isFinite(e.cost) ? e.cost : undefined;
          transcript.finish();
          publish();
          effects.changed();
          control?.update();
          effects.attention(e.failed ? 'failed' : 'completed', c.token, label);
          if (e.failed && !skill)
            effects.notice({ id: `claude:${e.id}`, operation: label, message: e.message || 'Turn failed' });
        }
      }
      const c: ClaudeClient = make(
        (e) => {
          if (!valid(c) || lifetime.closing()) return;
          if (ready) receive(c, e);
          else startupEvents.push(e);
        },
        (err) => {
          if (valid(c)) disconnect(err.message);
        },
      );
      attempt = client = c;
      cost = undefined;
      owner.token = c.token;
      owner.ended = false;
      control = controls(
        c,
        () => ready && !busy(),
        () => transcript.rows.at(-1)?.key ?? null,
        publish,
        (id, text) =>
          new Promise<void>((resolve, reject) => {
            if (busy() || !valid(c) || !ready) {
              reject(new Error('Claude Code is not ready'));
              return;
            }
            active = id;
            skillDone = (error) => (error ? reject(error) : resolve());
            publish();
            effects.changed();
            void c
              .request<{ accepted: boolean }>('skill', { text }, id)
              .then(({ accepted }) => {
                if (!accepted && valid(c) && active === id) {
                  active = undefined;
                  skillDone = undefined;
                  publish();
                  effects.changed();
                  reject(new Error('Claude Code started a follow-up. Skill was not sent.'));
                }
              })
              .catch((error) => {
                if (valid(c) && active === id) {
                  disconnect(String(error));
                  void c.stop().catch((e) => effects.connection(String(e)));
                }
                reject(error);
              });
          }),
      );
      await c.start();
      if (!valid(c) || !canConnect(options)) throw new Error('Claude Code startup retired');
      const name = initialName;
      initialName = undefined;
      attempted = true;
      const result = await c.request<{
        sessionId: string;
        title?: string;
        skills: { name: string; description: string }[];
        history: (ClaudeMessage & { uuid: string })[];
      }>(
        'open',
        ref ? { mode: 'resume', sessionId: ref.sessionId } : { mode: temporary ? 'temporary' : 'saved', title: name },
      );
      if (!valid(c) || !canConnect(options)) throw new Error('Claude Code startup retired');
      const identity = { kind: id, sessionId: result.sessionId };
      if (
        !identity.sessionId ||
        (ref && ref.sessionId !== identity.sessionId) ||
        (!temporary && lifetime.conflicts(identity))
      )
        throw new Error('Claude Code returned a conflicting identity. Nothing was replayed.');
      if (!temporary && !ref) {
        host.drafts.bindScope(scope(identity.sessionId));
        ref = identity;
        effects.identified();
      }
      control.setSkills(result.skills);
      transcript = new ClaudeTranscript();
      for (const m of result.history) {
        transcript.history(m);
        if (host.transcriptLog.enabled)
          host.transcriptLog.append({
            source: { backend: id, agent: label },
            sessionId: result.sessionId,
            connectionId: c.token,
            event: 'sdk.history',
            payload: m,
          });
      }
      transcript.finish();
      ready = true;
      effects.publish({ type: 'sessionReset', composerState: host.drafts.read() });
      for (const e of startupEvents.splice(0)) receive(c, e);
      publish();
      effects.resolve('connection');
      effects.changed({ title: result.title || effects.title(), persist: !!ref });
    } catch (error) {
      if (attempt) {
        if (valid(attempt)) disconnect(String(error));
        await attempt.stop();
      } else effects.connection(`Could not release previous Claude Code agent: ${error}`, !!ref);
    } finally {
      owner.starting = false;
      if (lifetime.current()) effects.changed();
    }
  }
  const lifecycle: SessionLifecycle = {
    label,
    get identity() {
      return ref;
    },
    get key() {
      return ref && scope(ref.sessionId);
    },
    get draftScope() {
      return this.key;
    },
    get connection() {
      return sessionConnectionState(owner, ready);
    },
    eligibility: () =>
      !available()
        ? 'blocked'
        : ready || owner.starting
          ? 'connected'
          : attempted && !ref
            ? 'unavailable'
            : 'connectable',
    connect,
    disconnect,
    async stop() {
      await client?.stop();
    },
  };
  const messageInput: SessionMessageInput = {
    capabilities: () => ({ images: DEFAULT_IMAGE_INPUT }),
    async submit({ id: submission, text, images }) {
      const c = client;
      if (!ready || !c || busy() || (!text.trim() && !images?.length) || text.trimStart().startsWith('/')) {
        effects.publish({
          type: 'submissionReceipt',
          id: submission,
          outcome: 'rejected',
          error: 'Claude Code needs an idle session and a message.',
        });
        return;
      }
      if (images?.length) validateMessageImages(images, { images: DEFAULT_IMAGE_INPUT });
      active = submission;
      const key = `user:${submission}`;
      effects.publish({ type: 'submissionMessage', id: submission, key });
      const row = { key, role: 'user', content: images?.length ? [{ type: 'text', text }, ...images] : text };
      transcript.put(row);
      publish();
      if (effects.title() === 'Claude Code session' && text.trim())
        effects.changed({ title: text.replace(/\s+/g, ' ').slice(0, 70), persist: !!ref });
      try {
        const { accepted } = await c.request<{ accepted: boolean }>('prompt', { text, images }, submission);
        if (!valid(c)) return;
        if (accepted) effects.publish({ type: 'submissionReceipt', id: submission, outcome: 'accepted' });
        else if (active === submission) {
          active = undefined;
          transcript.put({ ...row, isError: true });
          publish();
          effects.changed();
          effects.publish({
            type: 'submissionReceipt',
            id: submission,
            outcome: 'rejected',
            error: 'Claude Code started a follow-up. Message was not sent.',
          });
        }
      } catch (error) {
        if (valid(c)) disconnect(`Claude Code delivery not confirmed: ${error}. Nothing was replayed.`);
        await c.stop();
        throw error;
      }
    },
  };
  const conversation = {
    get state() {
      return state();
    },
    messageInput,
    async handle(m: Record<string, unknown>) {
      if (m.type === 'stop' && busy()) await client?.request('interrupt');
      if (m.type === 'renderError') effects.notice({ id: 'claude-render', operation: label, message: String(m.error) });
    },
  };
  const commands = bindSessionCommands(
    () => control?.commands,
    () => ready && !lifetime.closing() && !lifetime.deleting(),
  );
  const interaction = genericInteraction(label);
  return {
    lifecycle,
    conversation: conversationPort(host, () => conversation, {
      ...interaction,
      commands: () => [...commands.catalog().commands],
      prepare: (text, s) =>
        text.trimStart().startsWith('/') && !commands.validate(text) && ready
          ? { kind: 'request', message: { type: 'prompt' }, preview: false, navigate: true }
          : interaction.prepare(text, s),
    }),
    configuration: { current: () => (ready ? control?.configuration : undefined) },
    commands,
    mcp: inspector,
    actions: {
      current: () =>
        ready
          ? [
              {
                id: 'model',
                label: 'Select model…',
                detail: 'Choose the Claude Code model',
                configurationSetting: 'model',
              },
              {
                id: 'mode',
                label: 'Set Claude Code permission mode…',
                detail: 'Choose default, plan or accept edits',
                configurationSetting: 'mode',
              },
            ]
          : [],
      async control(setting) {
        const cfg = control?.configuration;
        if (!cfg || !ready || !['model', 'mode'].includes(setting)) return;
        const picker = host.ui.palette.startSelection(
          setting === 'model' ? 'Select Claude Code model' : 'Select Claude Code permission mode',
          () => {},
          (error) => effects.notice({ id: 'claude-model', operation: 'Select model', message: error }),
        );
        if (!picker) return;
        try {
          await pickConfiguration(
            cfg,
            setting,
            (choices, current) =>
              picker.chooseItems(
                choices.map((c) => ({ id: c.value, label: c.label })),
                current,
              ),
            () => ready && cfg === control?.configuration,
          );
        } finally {
          picker.finish();
        }
      },
    },
    presentation: {
      snapshot: () => ({
        harnessLabel: label,
        badge: label,
        badgeTitle: 'Claude Agent SDK',
        busy: busy(),
        working: busy() || backgroundTasks > 0,
        pending: false,
        compacting: false,
        queuePending: false,
        destructiveBusy: busy() || backgroundTasks > 0,
      }),
    },
    retention: {
      async check() {
        if (temporary || (!attempted && !ref)) return 'absent';
        return ref ? ((await catalog()?.retention(ref.sessionId)) ?? 'unknown') : 'unknown';
      },
      forget() {},
    },
    deletion: { current: () => (ref ? { kind: 'saved', reference: ref } : { kind: 'close' }) },
    close: temporary ? temporaryClose : savedClose,
    drafts: { durability: temporary ? 'memory' : 'persistent' },
    references: noReferences,
    interactions: decisions,
    naming: {
      supported: () => ready && !!ref,
      async rename(value) {
        const c = client,
          name = sessionName(value);
        if (!ready || !ref || !c) throw new Error('Connect a saved Claude Code session first');
        const confirmed = await c.request<string>('rename', { title: name });
        if (confirmed !== name) throw new Error('Claude Code did not confirm the requested title');
        if (valid(c)) effects.changed({ title: confirmed, persist: true });
      },
    },
    reload: {
      available: () => !!ref && available() && !owner.starting,
      reason: () => (ref ? 'Reload session' : 'Requires saved Claude Code history'),
      detail: 'Reconnect the exact Claude Code session',
      confirmation: 'Stop this agent and load the same saved conversation? Your draft stays; nothing is replayed.',
      needsConfirmation: (pending) => pending || busy() || backgroundTasks > 0,
      async run() {
        if (!ref || (await catalog()?.retention(ref.sessionId)) !== 'saved')
          throw new Error('Saved Claude Code history could not be confirmed. No replacement was created.');
        retiring = true;
        try {
          await lifecycle.stop();
          disconnect('Reloading Claude Code');
        } finally {
          retiring = false;
        }
        await connect({ acceptedAction: true });
        if (!ready) throw new Error('Could not reload the same Claude Code session');
      },
    },
  };
}
