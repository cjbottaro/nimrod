import type { HarnessSession, SessionRequest } from '../harness-contract';
import type { HarnessSessionHost } from '../harness-host';
import type { ConfigurationOperation } from '../session-configuration';
import type { StatusAreaControl, StatusAreaSnapshot } from '../status-area';
import type { ConnectSessionOptions, SessionLifecycle } from '../session-lifecycle';
import { sessionConnectionState } from '../session-lifecycle';
import { genericInteraction, noReferences, savedClose, temporaryClose } from '../harness-defaults';
import { conversationPort } from '../harness-conversation';
import { bindSessionCommands, CommandUncertain } from '../session-commands';
import {
  DEFAULT_IMAGE_INPUT,
  validateMessageImages,
  type OutgoingMessage,
  type SessionMessageInput,
} from '../session-message-input';
import { keyboardSubmissionMode } from '../pi/composer-dom';
import { newlineHint } from '../composer-hints';
import { createMcpInspector } from '../mcp-inspector';
import { pickConfiguration } from '../configuration-picker';
import { claudeSessionName } from './name';
import { ClaudeTranscript, type ClaudeMessage } from './transcript';
import { id, label, scope, type ClaudeCatalog } from './catalog';
import type { ImageContent } from '../image-attachments';
import { skillUserText } from '../skill-invocation';
import { ClaudeClient, ClaudeHistoryUnavailable, ClaudeRequestRejected, type ClaudeEvent, type ClaudeModel, type Skill } from './client';
import { controls } from './controls';
import { nonNegativeFinite } from '../usage-format';
import { permissions, inspect } from './interactions';

export function createClaudeSession(
  host: HarnessSessionHost,
  request: SessionRequest,
  available: () => boolean,
  make: (event: (p: ClaudeEvent) => void, disconnect: (e: Error) => void) => ClaudeClient,
  catalog: () => ClaudeCatalog | undefined,
  guidance?: string,
): HarnessSession {
  const { ownership: owner, lifetime, effects } = host,
    temporary = request.mode === 'temporary';
  let ref = request.mode === 'resume' ? { kind: id, sessionId: request.reference.sessionId } : undefined;
  let initialName = request.mode === 'saved' ? request.initialName : undefined,
    attempted = false,
    retiring = false,
    ready = false,
    busyInput = false,
    streaming = false,
    compacting = false,
    savedEvidence = false,
    historyUnavailable = false;
  let followup: string | undefined, backgroundTasks: number | undefined;
  const tasks = new Set<string>();
  const taskCount = () => backgroundTasks ?? tasks.size;
  const submissions = new Map<
    string,
    { message: OutgoingMessage; visible: boolean; uncertain: boolean; nativeQueued?: boolean }
  >();
  let client: ClaudeClient | undefined,
    activeSkill: string | undefined,
    transcript = new ClaudeTranscript(),
    control: ReturnType<typeof controls> | undefined;
  let cost: number | undefined, skillDone: ((error?: Error) => void) | undefined, skillText: string | undefined;
  let skillExpansion: string | undefined, skillBodyFinished = false;
  let skillImages: ImageContent[] | undefined;
  const decisions = permissions(host),
    inspector = createMcpInspector(host, () => (ready ? client : undefined), inspect);
  const pending = () => [...submissions.values()].filter((entry) => !entry.uncertain);
  const busy = () => !!(activeSkill || followup) || streaming || compacting || pending().length > 0;
  const activity = () => {
    if (!ready) return 'Disconnected';
    return compacting ? 'Compacting…' : followup ? 'Working on a follow-up…' : busy() ? 'Working…'
      : taskCount() ? 'Idle — ready for your message' : 'Idle';
  };
  let configurationSource: readonly ConfigurationOperation[] | undefined;
  let commandSource: readonly ConfigurationOperation[] | undefined;
  let operations: readonly ConfigurationOperation[] = [];
  let statusArea: StatusAreaSnapshot | undefined;
  let previousModel: string | undefined, previousEffort: string | undefined, previousMode: string | undefined;
  const capabilities = { backgroundActivity: true, metrics: { label: 'Claude Code context usage' } };
  function projectStatus(): StatusAreaSnapshot {
    const model = ready ? control?.modelLabel || 'Model' : undefined;
    const effort = ready && control?.hasEffort ? control.effort || 'Thinking level' : undefined;
    const mode = ready ? control?.modeLabel : undefined;
    let buttons = statusArea?.controls;
    if (!buttons || previousModel !== model || previousEffort !== effort || previousMode !== mode) {
      const next: StatusAreaControl[] = [];
      if (model) next.push({ id: 'model', label: model, title: 'Select Claude Code model', disabled: false });
      if (effort) next.push({ id: 'thinking', label: effort, title: 'Select thinking level', disabled: false });
      if (mode) next.push({ id: 'permissions', label: mode, title: `Claude Code permission mode: ${mode}`, disabled: false, readOnly: !control?.hasMode });
      previousModel = model;
      previousEffort = effort;
      previousMode = mode;
      buttons = next;
    }
    const quota = ready ? control?.quota : undefined;
    const context = ready ? control?.context : undefined;
    const estimate = ready && cost !== undefined ? `$${cost.toFixed(3)} est.` : undefined;
    const metrics = [estimate, context?.text].filter(Boolean).join(' · ');
    const metricsTitle = [estimate && 'Claude Code session cost estimate, not a billing statement', context?.title]
      .filter(Boolean).join('\n');
    const count = ready ? taskCount() : 0;
    const backgroundActivity = count ? `${count} background ${count === 1 ? 'task' : 'tasks'} running` : undefined;
    if (!statusArea || statusArea.backgroundActivity !== backgroundActivity || statusArea.controls !== buttons || statusArea.quota !== quota ||
        statusArea.metrics !== metrics || statusArea.metricsTitle !== metricsTitle) {
      statusArea = { capabilities, backgroundActivity, metrics, quota, controls: buttons, controlsLabel: 'Claude Code configuration', metricsTitle };
    }
    return statusArea;
  }
  function state() {
    if (configurationSource !== control?.configuration.operations || commandSource !== control?.commands.operations) {
      configurationSource = control?.configuration.operations;
      commandSource = control?.commands.operations;
      operations = [...(configurationSource ?? []), ...(commandSource ?? [])];
    }
    const snapshot = transcript.snapshot;
    return {
      busy: busy(),
      sessionUnavailable: !ready,
      get messages() { return snapshot.messages; },
      status: activity(),
      configurationOperations: operations,
      statusArea: projectStatus(),
    };
  }
  let revision = 0;
  let publishedBusyInput: boolean | undefined;
  function publish(retainedHistory?: true) {
    const current = state();
    // The Composer also reads Claude-local policy. A skill may end while
    // another turn keeps busy true, so that transition needs a full refresh.
    const allowsBusyInput = busyInput && !activeSkill;
    const changes = transcript.takeChanges();
    const rows = publishedBusyInput === allowsBusyInput ? changes : undefined;
    publishedBusyInput = allowsBusyInput;
    const base = revision++;
    try {
      effects.publish({ type: 'snapshot', retainedHistory, state: current, transcript: { base, revision, ...(rows ? { rows } : {}) } });
    } catch (error) {
      // The consumer may have observed the revision but not queued its rows.
      publishedBusyInput = undefined;
      throw error;
    }
  }
  const valid = (c: ClaudeClient) => lifetime.current() && client === c && !owner.ended;
  function reveal(submission: string) {
    const entry = submissions.get(submission);
    if (!entry || entry.visible) return;
    entry.visible = true;
    const { text, images } = entry.message;
    const key = `user:${submission}`;
    effects.publish({ type: 'submissionMessage', id: submission, key, exact: true });
    transcript.put({ key, role: 'user', content: images?.length ? [{ type: 'text', text }, ...images] : text });
  }
  function revealSkill(submission: string) {
    if (submission !== activeSkill || skillText === undefined) return;
    const key = `user:${submission}`;
    effects.publish({ type: 'submissionMessage', id: submission, key, exact: true });
    const body = skillExpansion ?? '';
    transcript.put({ key, role: 'user', content: skillImages?.length ? [{ type: 'text', text: body }, ...skillImages] : body, skillCommand: skillText, skillBodyPending: !skillBodyFinished });
    skillImages = undefined;
    skillText = skillExpansion = undefined;
    control?.handoffSkill(submission);
    skillDone?.();
    skillDone = undefined;
  }
  function disconnect(message: string) {
    if (owner.ended) return;
    owner.ended = true;
    ready = busyInput = streaming = compacting = false;
    followup = backgroundTasks = undefined;
    tasks.clear();
    activeSkill = skillText = skillExpansion = skillImages = undefined;
    submissions.clear();
    inspector.cancel();
    decisions.clear();
    control?.dispose(message);
    skillDone?.(new Error(message));
    skillDone = undefined;
    transcript.finish(true);
    effects.retire();
    publish();
    effects.publish({ type: 'sessionDisconnected' });
    if (!retiring && !lifetime.closing() && !lifetime.deleting() && !effects.hasConnectionOutcome())
      effects.connection(message, !historyUnavailable && (!!ref || !attempted));
    effects.changed();
  }
  const canConnect = (options: ConnectSessionOptions) =>
    !historyUnavailable && available() && lifetime.current() && lifetime.available(options) && !lifetime.closing() && !lifetime.deleting();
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
      const early: ClaudeEvent[] = [];
      let opened = false,
        checking = false;
      const updateSaved = () => {
        if (!ref || checking || savedEvidence || !valid(c)) return;
        checking = true;
        void c
          .request('retention', { sessionId: ref.sessionId })
          .then((v) => {
            if (valid(c) && v === 'saved') {
              savedEvidence = true;
              effects.changed();
            }
          })
          .catch(() => {})
          .finally(() => {
            checking = false;
          });
      };
      const receive = (e: ClaudeEvent) => {
        if (!valid(c) || lifetime.closing()) return;
        if (host.transcriptLog.enabled)
          host.transcriptLog.append({
            source: { backend: id, agent: label },
            sessionId: ref?.sessionId ?? c.token,
            connectionId: c.token,
            event: `sdk.${e.kind}`,
            payload: e,
          });
        if (e.kind === 'permission' || e.kind === 'elicitation') {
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
        } else if (e.kind === 'skill-expansion') {
          const content = typeof e.prompt === 'string' && e.prompt.trim() ? e.prompt : undefined;
          if (e.id && e.id === activeSkill && skillText !== undefined) {
            skillExpansion = content ?? skillExpansion;
            skillBodyFinished = true;
          } else if ((e.historyKey || e.id) && transcript.skillBody(e.historyKey ?? `user:${e.id}`, content)) publish();
        } else if (e.kind === 'quota') {
          control?.updateQuota(e.window, e.used, e.reset);
        } else if (e.kind === 'model') {
          control?.setModel(e.model, e.mode, e.effort);
          publish();
        } else if (e.kind === 'notice') {
          effects.notice({ id: 'claude:' + e.id, operation: label, message: e.message });
        } else if (e.kind === 'followup') {
          followup = e.id;
          control?.invalidate();
          transcript.followup(e.id);
          publish();
          effects.changed();
        } else if (e.kind === 'background') {
          const changed = taskCount() !== e.count;
          backgroundTasks = e.count;
          tasks.clear();
          if (changed) {
            publish();
            effects.changed();
          }
        } else if (e.kind === 'task') {
          const count = taskCount();
          if (backgroundTasks === undefined) {
            if (e.active) tasks.add(e.id);
            else tasks.delete(e.id);
          }
          if (e.notification) transcript.task(e.notification);
          if (e.notification || count !== taskCount()) publish();
          if (count !== taskCount()) effects.changed();
        } else if (e.kind === 'status') {
          const wasCompacting = compacting;
          compacting = e.status === 'compacting';
          if (e.status === 'requesting') streaming = true;
          if (e.mode) control?.setMode(e.mode);
          control?.invalidate(compacting);
          if (wasCompacting && !compacting) control?.refreshContext();
          publish();
          effects.changed();
        } else if (e.kind === 'event') {
          const wasBusy = busy();
          for (const submission of e.ids) {
            reveal(submission);
            // A replay acknowledgement alone is not evidence that the skill turn started.
            if (!e.event.isReplay) revealSkill(submission);
          }
          if (!e.event.parent_tool_use_id && e.event.type !== 'user') streaming = true;
          if (!wasBusy || e.ids.length) control?.invalidate();
          transcript.receive(e.event);
          publish();
          if (!wasBusy || e.ids.length) effects.changed();
        } else if (e.kind === 'result') {
          if (!e.failed && !e.interrupted) for (const submission of e.ids) revealSkill(submission);
          const skill = activeSkill && e.ids.includes(activeSkill) ? skillDone : undefined;
          if (activeSkill && e.ids.includes(activeSkill)) {
            activeSkill = skillText = skillImages = undefined;
            skillDone = undefined;
            skill?.(
              e.interrupted
                ? new CommandUncertain('Skill interrupted before completion.')
                : e.failed
                  ? new Error(e.message || 'Skill failed')
                  : undefined,
            );
          }
          for (const submission of e.ids) {
            reveal(submission);
            submissions.delete(submission);
          }
          for (const submission of e.uncertain) {
            if (submission === activeSkill) {
              activeSkill = skillText = skillImages = undefined;
              const message = 'Claude Code did not confirm the skill result. Nothing was replayed.';
              if (skillDone) skillDone(new CommandUncertain(message));
              else effects.notice({ id: `claude:${submission}`, operation: label, message });
              skillDone = undefined;
            }
            const entry = submissions.get(submission);
            if (!entry) continue;
            entry.uncertain = true;
            effects.publish({
              type: 'submissionReceipt',
              id: submission,
              outcome: 'unknown',
              error: 'Claude Code did not confirm processing this message. Nothing was replayed.',
            });
          }
          for (const submission of e.retired) submissions.delete(submission);
          if (followup === e.followup) followup = undefined;
          streaming = compacting = false;
          control?.invalidate();
          updateSaved();
          cost = nonNegativeFinite(e.cost) && !(e.failed && e.cost === 0) ? e.cost : undefined;
          transcript.finish();
          publish();
          effects.changed();
          control?.update();
          control?.refreshContext();
          if (!e.interrupted) effects.settled?.(c.token);
          if (!e.interrupted && (e.failed || (!busy() && !taskCount())))
            effects.attention(e.failed ? 'failed' : 'completed', c.token, label);
          if (e.failed && !skill)
            effects.notice({
              id: `claude:${e.followup ?? e.ids[0] ?? 'turn'}`,
              operation: label,
              message: e.message || 'Turn failed',
            });
        }
      };
      const c: ClaudeClient = make(
        (e) => {
          if (!valid(c)) return;
          if (opened || ['permission', 'elicitation', 'retired', 'notice'].includes(e.kind)) receive(e);
          else early.push(e);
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
        () => transcript.lastKey,
        publish,
        (id, text, attachments) =>
          new Promise<void>((resolve, reject) => {
            if (busy() || !valid(c) || !ready) {
              reject(new Error('Claude Code is not ready'));
              return;
            }
            skillImages = validateMessageImages(attachments, { images: DEFAULT_IMAGE_INPUT });
            activeSkill = id;
            skillText = text;
            skillExpansion = undefined;
            skillBodyFinished = false;
            skillDone = (error) => (error ? reject(error) : resolve());
            publish();
            effects.changed();
            void c.request('skill', { text, ...(skillImages.length ? { images: skillImages } : {}) }, id).catch((error) => {
              if (valid(c) && activeSkill === id && skillDone) {
                if (error instanceof ClaudeRequestRejected) {
                  activeSkill = skillText = skillImages = undefined;
                  skillDone = undefined;
                  publish();
                  effects.changed();
                  control?.update();
                } else {
                  disconnect(String(error));
                  void c.stop().catch((e) => effects.connection(String(e)));
                }
              }
              reject(error);
            });
          }),
        limits => {
          if (!valid(c) || !host.transcriptLog.enabled) return;
          host.transcriptLog.append({
            source: { backend: id, agent: label }, sessionId: ref?.sessionId ?? c.token,
            connectionId: c.token, event: 'sdk.usage_limits', payload: { rateLimits: limits },
          });
        },
      );
      await c.start();
      if (!valid(c) || !canConnect(options)) throw new Error('Claude Code startup retired');
      const name = initialName;
      initialName = undefined;
      attempted = true;
      const historyReceipt = ref && host.performance.start?.();
      const result = await c.request<{
        sessionId: string;
        title?: string;
        skills: Skill[];
        models: ClaudeModel[];
        modesConfirmed: boolean;
        model?: string;
        effort?: string | null;
        permissionMode?: string;
        history: (ClaudeMessage & { uuid: string })[];
        busyInput?: boolean;
      }>(
        'open',
        ref
          ? { mode: 'resume', sessionId: ref.sessionId }
          : { mode: temporary ? 'temporary' : 'saved', title: name, guidance },
      );
      if (!valid(c) || !canConnect(options)) throw new Error('Claude Code startup retired');
      const identity = { kind: id, sessionId: result.sessionId };
      if (
        !identity.sessionId ||
        (ref && ref.sessionId !== identity.sessionId) ||
        (!temporary && lifetime.conflicts(identity))
      )
        throw new Error('Claude Code returned a conflicting identity. Nothing was replayed.');
      historyReceipt?.('claude-history-receipt', result.history.length, lifetime.selected());
      if (!temporary && !ref) {
        host.drafts.bindScope(scope(identity.sessionId));
        ref = identity;
        effects.identified();
      }
      control.init(result.models, result.modesConfirmed, result);
      control.setSkills(result.skills);
      transcript = new ClaudeTranscript();
      const historyReplay = historyReceipt && host.performance.start?.();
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
      transcript.finish(true);
      historyReplay?.('claude-history-replay', result.history.length, lifetime.selected());
      busyInput = result.busyInput === true;
      opened = ready = true;
      if (request.mode === 'resume') savedEvidence = true;
      updateSaved();
      effects.publish({ type: 'sessionReset', composerState: host.drafts.read() });
      publish(request.mode === 'resume' ? true : undefined);
      for (const e of early) receive(e);
      control.refreshContext();
      effects.resolve('connection');
      effects.changed({ title: result.title || effects.title(), persist: !!ref });
    } catch (error) {
      if (attempt) {
        if (valid(attempt)) {
          if (error instanceof ClaudeHistoryUnavailable) {
            historyUnavailable = true;
            savedEvidence = false;
            disconnect('No saved Claude Code conversation found. Use Delete session to review removing the local entry.');
          } else disconnect(String(error));
        }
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
          : historyUnavailable || attempted && !ref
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
    async submit(message) {
      const { id: submission, text, images, mode } = message;
      const c = client;
      if (
        !ready ||
        !c ||
        activeSkill ||
        (!busyInput && (busy() || mode !== 'normal')) ||
        pending().length >= 8 ||
        (!text.trim() && !images?.length) ||
        text.trimStart().startsWith('/')
      ) {
        effects.publish({
          type: 'submissionReceipt',
          id: submission,
          outcome: 'rejected',
          error: 'Claude Code cannot accept this message right now. Nothing was sent.',
        });
        return;
      }
      if (images?.length) validateMessageImages(images, { images: DEFAULT_IMAGE_INPUT });
      submissions.set(submission, { message, visible: false, uncertain: false });
      control?.invalidate();
      publish();
      if (effects.title() === 'Claude Code session' && text.trim())
        effects.changed({ title: text.replace(/\s+/g, ' ').slice(0, 70), persist: !!ref });
      try {
        await c.request('prompt', { text, images, mode }, submission);
        if (valid(c)) effects.publish({ type: 'submissionReceipt', id: submission, outcome: 'accepted' });
      } catch (error) {
        if (error instanceof ClaudeRequestRejected && valid(c)) {
          submissions.delete(submission);
          effects.publish({ type: 'submissionReceipt', id: submission, outcome: 'rejected', error: error.message });
          publish();
          effects.changed();
          control?.update();
          return;
        }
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
      if (m.type === 'stop' && client) {
        control?.commands.cancel();
        if (busy()) {
          const c = client,
            queued = await c.request<string[] | undefined>('interrupt');
          if (!valid(c)) return;
          for (const id of queued ?? []) {
            const entry = submissions.get(id);
            if (entry && !entry.visible && !entry.uncertain) {
              entry.nativeQueued = true;
              effects.publish({ type: 'submissionReceipt', id, outcome: 'accepted' });
            }
          }
          publish();
          effects.changed();
        }
      }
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
    conversation: conversationPort(host, () => conversation, 'retained', {
      ...interaction,
      commands: () => [...commands.catalog().commands],
      userText: skillUserText((content, command) => command && content ? { label: command, content } : undefined),
      keyboardMode: (event) => keyboardSubmissionMode(event, busyInput && busy()),
      composer: (s) =>
        busyInput && s.busy && !activeSkill
          ? {
              ...interaction.composer(s),
              hint: [
                { text: 'Enter to steer' },
                { text: 'Alt/Option+Enter to queue', modifiers: ['alt'] },
                newlineHint,
              ],
            }
          : interaction.composer(s),
      prepare: (text, s) => {
        if (busyInput && ready && !s.sessionUnavailable && !text.trimStart().startsWith('/')) {
          if (activeSkill || pending().length >= 8)
            return {
              kind: 'reject',
              error: 'Claude Code cannot accept another message right now. Your draft was kept.',
            };
          return { kind: 'request', message: { type: 'prompt' }, preview: true, navigate: true };
        }
        return interaction.prepare(text, s);
      },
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
              ...(control?.hasEffort
                ? [
                    {
                      id: 'thinking' as const,
                      label: 'Select thinking level…',
                      detail: 'Choose Claude reasoning effort',
                      configurationSetting: 'thinking',
                    },
                  ]
                : []),
              ...(control?.hasMode
                ? [
                    {
                      id: 'permissions' as const,
                      label: 'Set Claude Code permission mode…',
                      detail: 'Choose a Claude Code permission mode',
                      configurationSetting: 'mode',
                    },
                  ]
                : []),
            ]
          : [],
      async control(setting) {
        const cfg = control?.configuration;
        if (!cfg || !ready || !cfg.capabilities.some((cap) => cap.id === setting)) return;
        const picker = host.ui.palette.startSelection(
          setting === 'model'
            ? 'Select Claude Code model'
            : setting === 'thinking'
              ? 'Select thinking level'
              : 'Select Claude Code permission mode',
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
        modelLabel: control?.confirmedModelLabel,
        badge: label,
        badgeTitle: 'Claude Agent SDK',
        busy: busy(),
        working: busy() || taskCount() > 0,
        pending: pending().some((e) => !e.visible),
        compacting,
        queuePending: pending().some(
          ({ message, visible, nativeQueued }) => !visible && (nativeQueued || message.mode === 'followUp'),
        ),
        destructiveBusy: busy() || taskCount() > 0,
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
    interactions: {
      setActive(active) {
        decisions.setActive(active);
        if (!active) {
          inspector.cancel();
          control?.cancelWaiting();
        }
      },
      dispose() {
        inspector.cancel();
        decisions.dispose();
        control?.commands.cancel();
      },
    },
    naming: {
      supported: () => ready && !!ref,
      async rename(value) {
        const c = client,
          name = claudeSessionName(value);
        if (!ready || !ref || !c) throw new Error('Connect a saved Claude Code session first');
        const confirmed = await c.request<string>('rename', { title: name });
        if (confirmed !== name) throw new Error('Claude Code did not confirm the requested title');
        if (valid(c)) effects.changed({ title: confirmed, persist: true });
      },
    },
    reload: {
      available: () => savedEvidence && !!ref && available() && !owner.starting,
      reason: () => (savedEvidence ? 'Reload session' : 'Requires saved Claude Code history'),
      detail: 'Reconnect the exact Claude Code session',
      confirmation: 'Stop this agent and load the same saved conversation? Your draft stays; nothing is replayed.',
      needsConfirmation: (pending) => pending || busy() || taskCount() > 0,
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
