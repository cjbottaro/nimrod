import type { TranscriptLogSink } from '../transcript-logs';
import { commandCatalog, parseCommand, SessionCommandQueue, CommandUncertain, type SessionCommands, type CommandInteraction, type SlashCommand } from '../session-commands';
import { slashCommands } from './slash-completion';
import type { ConfigurationOperation } from '../session-configuration';
import { PiTranscriptLog } from './transcript-logs';
import { measureWork, type PerformanceProbe, type WorkKind } from '../performance-diagnostics';
import type { ImageContent } from '../image-attachments';
import { DEFAULT_IMAGE_INPUT, validateMessageImages, type SessionMessageInput } from '../session-message-input';
import { PiTransport, RpcResponseError } from './transport';
import { initialConversationState, messagesToDisplay, reduceRpcEvent, sanitizeExtensionUiText, setExtensionStatus, setExtensionWidget } from './reducer';
import { ModelThinkingController, type ModelIdentity } from './model-thinking-controller';
import { createPiConfiguration } from './session-configuration';
import { pickConfiguration } from '../configuration-picker';
import type { SessionConfigurationController } from '../session-configuration';
import { SessionStatsController } from './session-stats-controller';
import { MODEL_SCOPE_STATUS, parseModelScope, scopedModels, type ModelReference } from './pi-model-scope';
import { TranscriptUpdates } from './transcript-updates';
import { matchesQueuedImage, onlyAppended, singleDequeue, type QueueDequeue } from './queued-image-delivery';
import { isBuiltinMcpCommand, parseMcpStatus, type McpStatusReport } from './mcp-status';
import { mcpSlashUnavailable } from '../mcp-inspector';
import type { AgentMessage, ConversationState, JsonRecord } from './types';
import type { HostMessage } from './webview-client';

export interface PreferencePicker {
  choose(title: string, options: string[], current?: string): Promise<string | undefined>;
  error(message: string): void;
}

export interface SessionUi {
  commandInteraction?: CommandInteraction;
  transcriptLog?: TranscriptLogSink;
  performance?: PerformanceProbe;
  active?(): boolean;
  publish(message: HostMessage): void;
  choose(title: string, options: string[]): Promise<string | undefined>;
  input(title: string, prefill?: string): Promise<string | undefined>;
  confirm(title: string, message: string): Promise<boolean>;
  openLink(href: string): Promise<void>;
  copy(text: string): Promise<void>;
  changed(state: ConversationState): void;
  settled?(): void;
  attention?(kind: 'completed' | 'input' | 'failed', response?: string): void;
  notice?(message: string, severity?: 'error' | 'warning' | 'info', cause?: string): void;
  disconnected?(message?: string): void;
  identity?(file: string | undefined, id: string | undefined): Promise<void>;
}
const record = (v: unknown): JsonRecord => v && typeof v === 'object' && !Array.isArray(v) ? v as JsonRecord : {};
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Pi semantics live here, deliberately not in a made-up universal harness interface. */
export class PiSession {
  state: ConversationState = { ...initialConversationState(), sessionUnavailable: true, temporary: true };
  private commands: unknown[] = [];
  readonly slashCommands: SessionCommands;
  private readonly commandQueue: SessionCommandQueue;
  private configurationSource?: readonly ConfigurationOperation[];
  private commandSource?: readonly ConfigurationOperation[];
  private commandRunning = false;
  private transcript = new TranscriptUpdates();
  private mcpTask?: Promise<McpStatusReport>;
  private mcpCapture?: { report?: McpStatusReport };
  private mcpUncertain = false;
  private scope?: ModelReference[];
  private compactionRequest = false;
  private commandCompacting = false;
  private compactionFailure?: string;
  private compactionNoticeId?: string;
  private disconnected = false;
  private initialized = false;
  private contextRefreshNeeded = false;
  private contextRefreshing = false;
  private startedImageSubmission?: string;
  private startedSkillSubmission?: string;
  private dequeued?: QueueDequeue;
  private dialogQueue = Promise.resolve();
  private notificationRun = false;
  private notificationResponse?: string;
  private notificationOutcome: 'completed' | 'failed' | 'aborted' = 'completed';
  readonly configuration: SessionConfigurationController;
  private model: ModelThinkingController;
  private stats: SessionStatsController;
  private transcriptLog: PiTranscriptLog;
  private captureSessionId = `temporary:${crypto.randomUUID()}`;

  constructor(readonly rpc: PiTransport, private ui: SessionUi, temporary = true) {
    this.state.temporary = temporary;
    this.transcriptLog = new PiTranscriptLog(ui.transcriptLog);
    rpc.onTrace = (event, payload) => this.transcriptLog.capture(event, payload, this.captureSessionId);
    rpc.onEvent = event => this.measure('pi-event', () => this.event(event));
    this.model = new ModelThinkingController(rpc, {
      isChangeBlocked: () => !!this.state.sessionUnavailable || this.rpc.hasPendingRequest('prompt', 'set_session_name'),
      onRpcState: data => this.applyState(data),
      onState: modelControls => { this.state = { ...this.state, modelControls }; this.publish(); },
      chooseModel: (models, current) => this.chooseModel(models, current, (title, options) => ui.choose(title, options)),
      chooseThinkingLevel: levels => ui.choose('Thinking level', levels),
      showError: e => this.notice(errorText(e)),
    });
    this.configuration = createPiConfiguration(this.model, {
      unavailable: () => this.disconnected || !!this.state.sessionUnavailable,
      blocked: () => this.commandRunning || rpc.hasPendingRequest('prompt', 'set_session_name'),
      scoped: models => scopedModels(models, this.scope),
      changed: () => this.publish(), error: message => this.notice(message),
    });
    this.stats = new SessionStatsController(rpc, {
      onIdentity: data => {
        if (this.initialized && !this.state.temporary) void this.identify(record(data)).catch(error => this.rpc.disconnect(`Session identity unavailable: ${errorText(error)}`));
      },
      onStats: sessionStats => {
        if (!this.disconnected) { this.state = { ...this.state, sessionStats }; this.publish(); }
      },
    });
    this.commandQueue = new SessionCommandQueue(
      () => !this.disconnected && !this.state.sessionUnavailable && !this.state.busy && !this.state.compacting
        && !this.state.modelControls.changing && !rpc.hasPendingRequest('prompt', 'set_session_name', 'compact')
        && !this.configuration.operations.some(operation => operation.phase === 'queued' || operation.phase === 'applying'),
      (id, text, signal, dispatched, images) => this.runCommand(id, text, signal, dispatched, images), () => this.publish(), 'Pi');
    const session = this;
    let source: unknown, entries: SlashCommand[] = [];
    this.slashCommands = {
      catalog: commandCatalog(() => {
        const raw = this.disconnected || this.state.sessionUnavailable ? undefined : this.commands;
        if (source !== raw) { source = raw; entries = raw ? slashCommands(raw) : []; }
        return entries;
      }),
      validate: text => this.validateCommand(text),
      invoke: ({ id, text, images, onSkillOutcome }) => {
        const error = this.validateCommand(text); if (error) return Promise.reject(new Error(error));
        const quiet = parseCommand(text)?.name.startsWith('skill:') === true;
        return this.commandQueue.enqueue(id, text, this.state.messages.at(-1)?.key ?? null, { quiet, images, onSkillOutcome });
      },
      get operations() { return session.commandQueue.operations; },
      cancel: key => this.commandQueue.cancel(undefined, key),
    };
  }
  private validateCommand(text: string): string | undefined {
    if (this.disconnected || this.state.sessionUnavailable) return 'Connect Pi before invoking commands. Your draft was kept.';
    const invocation = parseCommand(text);
    if (!invocation || /^(resume|delete|new|fork|clone|tree|reload|quit)$/i.test(invocation.name)) return 'Use the project session controls for session management. Nothing was invoked; your draft was kept.';
    if (invocation.name.toLowerCase() === 'mcp') return mcpSlashUnavailable;
    const supported = this.slashCommands.catalog().commands.some(command => command.source === 'Skill'
      ? command.name === invocation.name : command.name === invocation.name.toLowerCase());
    if (!supported)
      return 'This slash command is not supported in this Pi session. Nothing was invoked; your draft was kept.';
  }
  private async runCommand(id: string, text: string, signal: AbortSignal, dispatched: () => void, attachments?: readonly ImageContent[]): Promise<void | boolean> {
    const error = this.validateCommand(text); if (error) throw new Error(error);
    const invocation = parseCommand(text)!;
    const images = validateMessageImages(attachments, this.messageInput.capabilities());
    if (images.length && !invocation.name.startsWith('skill:')) throw new Error('Only Pi skills can be sent with images.');
    this.commandRunning = true;
    let invoked = false;
    const dispatch = () => { invoked = true; dispatched(); };
    try {
      this.publish();
      if (invocation.name.toLowerCase() === 'name') {
        const name = invocation.input ?? (this.ui.commandInteraction
          ? await this.ui.commandInteraction.input('Pi /name (blank clears it)', signal)
          : await this.ui.input('Session name (blank clears it)', this.state.sessionName));
        if (name === undefined || signal.aborted || this.disconnected) return false;
        if (/[\r\n]/.test(name)) throw new Error('Session names must be a single line.');
        dispatch(); await this.rename(name);
        if ((this.state.sessionName ?? '') !== name.trim()) throw new CommandUncertain('Pi did not confirm the requested session name.');
      } else if (invocation.name.toLowerCase() === 'compact') {
        if (signal.aborted) return false;
        dispatch(); await this.compact({ id, customInstructions: invocation.input }, true);
      } else {
        // Refresh advertisement before native command dispatch. Pi's command entry
        // point is prompt RPC; this is not an unknown-command chat fallback.
        const catalog = await this.rpc.request('get_commands');
        const commands = record(catalog.data).commands;
        if (!Array.isArray(commands)) throw new Error('Pi did not provide its command catalog.');
        this.commands = commands;
        if (signal.aborted || this.disconnected) return false;
        if (!slashCommands(commands).some(command => command.source === 'Skill' && command.name === invocation.name))
          throw new Error('This skill is no longer advertised by Pi. Nothing was invoked.');
        dispatch();
        const response = await this.rpc.request('prompt', { message: text.trimStart(), streamingBehavior: 'steer', ...(images.length ? { images } : {}) }, undefined, packet => {
          if (record(packet.data).disposition === 'started') {
            this.startedSkillSubmission = id;
            this.commandQueue.handoff(id);
          }
        });
        const disposition = record(response.data).disposition;
        if (!['handled', 'started', 'queued'].includes(String(disposition))) throw new CommandUncertain('Pi did not report a recognized command disposition. No invocation was replayed.');
        if (disposition === 'handled') this.commandQueue.output('Pi handled the skill invocation without starting a turn.');
        else if (disposition === 'queued') this.commandQueue.output('Pi queued the skill invocation.');
        let state: JsonRecord = {};
        await this.rpc.request('get_state', {}, undefined, response => { state = record(response.data); this.applyState(state); });
        await this.model.initialize(state); this.stats.refresh();
      }
    } catch (error) {
      if (invoked && !(error instanceof RpcResponseError)) throw new CommandUncertain(errorText(error));
      throw error;
    } finally { this.commandRunning = false; this.publish(); }
  }

  private async chooseModel(models: ModelIdentity[], current: ModelIdentity | null, choose: PreferencePicker['choose']): Promise<ModelIdentity | undefined> {
    const available = scopedModels(models, this.scope);
    if (!available.length) throw new Error('No scoped models are available. Check Pi’s provider configuration.');
    const labels = available.map(m => `${m.provider}/${m.id}`);
    const selected = await choose('Select model', labels, current ? `${current.provider}/${current.id}` : undefined);
    return available.find((_, i) => labels[i] === selected);
  }

  /** Each picker invocation is bound to this session, including cancellation and errors. */
  async selectPreference(kind: 'model' | 'thinking', picker: PreferencePicker): Promise<void> {
    try {
      await pickConfiguration(this.configuration, kind === 'model' ? 'model' : 'effort', async (options, current) => {
        const labels = options.map(option => option.detail ? `${option.label} — ${option.detail}` : option.label);
        const selected = await picker.choose(kind === 'model' ? 'Select model' : 'Select thinking level', labels, labels[options.findIndex(option => option.value === current)]);
        return options[labels.indexOf(selected || '')]?.value;
      });
    }
    catch (error) { picker.error(errorText(error)); }
  }

  async initialize(expectedName?: string): Promise<void> {
    const historyReady = this.ui.performance?.start?.();
    this.publish();
    try {
      const state = await this.rpc.request('get_state', {}, 20_000, response => this.applyState(record(response.data)));
      const requested = this.ui.performance?.start?.();
      await this.rpc.request('get_messages', {}, 20_000, response => {
        const messages = record(response.data).messages;
        if (!Array.isArray(messages)) throw new Error('Pi returned invalid conversation history');
        requested?.('pi-history-request', messages.length, this.ui.active?.());
        const display = this.measure('pi-history-convert', () =>
          messagesToDisplay(messages.filter((m): m is AgentMessage => typeof m?.role === 'string')));
        this.state = { ...this.state, messages: display };
      });
      await this.identify(record(state.data));
      if (this.disconnected) return;
      if (expectedName !== undefined && this.state.sessionName !== expectedName) throw new Error('Pi did not confirm the selected session name');
      this.initialized = true;
      this.state = { ...this.state, sessionUnavailable: false };
      historyReady?.('pi-history-ready', this.state.messages.length, this.ui.active?.());
      this.publish(true);
      try { await this.model.initialize(record(state.data)); }
      catch (error) { this.notice(`Model controls unavailable: ${errorText(error)}`); }
      if (this.disconnected) return;
      this.stats.refresh();
      const result = await this.rpc.request('get_commands');
      // Explicitly deferred native operations must not masquerade as working commands.
      this.commands = Array.isArray(record(result.data).commands) ? (record(result.data).commands as JsonRecord[])
        .filter(c => !/^(resume|delete|new|fork|clone|tree|reload|quit)$/.test(String(c.name))) : [];
      this.publish();
    } catch (error) {
      this.rpc.disconnect(`Startup failed: ${errorText(error)}`);
      throw error;
    }
  }

  get advertisesMcpStatus(): boolean { return this.commands.some(isBuiltinMcpCommand); }

  /** Read-only built-in command; shared while in flight, never automatically retried. */
  inspectMcp(): Promise<McpStatusReport> {
    if (this.mcpTask) return this.mcpTask;
    const task = this.readMcpStatus();
    this.mcpTask = task;
    void task.finally(() => { if (this.mcpTask === task) this.mcpTask = undefined; }).catch(() => {});
    return task;
  }

  async reconnectMcp(name: string, current: () => boolean): Promise<McpStatusReport | undefined> {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('Invalid Pi MCP server name.');
    const before = await this.inspectMcp();
    if (!current()) return;
    if (!before.servers.some(server => server.name === name && ['failed', 'disconnected', 'closed'].includes(server.state)))
      throw new Error('Pi no longer reports this server as eligible for reconnect. Reopen the inspector for its current status.');
    const response = await this.rpc.request('get_commands');
    if (!current() || this.disconnected || this.state.sessionUnavailable) return;
    const commands = record(response.data).commands;
    if (!Array.isArray(commands) || !commands.some(isBuiltinMcpCommand)) throw new Error('Pi’s built-in MCP command is no longer available.');
    const result = await this.rpc.request('prompt', { message: `/mcp reconnect ${name}`, streamingBehavior: 'steer' });
    if (record(result.data).disposition !== 'handled') throw new Error('Pi did not confirm handling the reconnect request. Nothing was retried.');
    if (current()) return this.inspectMcp();
  }

  private async readMcpStatus(): Promise<McpStatusReport> {
    if (this.disconnected || this.state.sessionUnavailable) throw new Error('Connect this session before inspecting MCP servers.');
    if (this.mcpUncertain) throw new Error('The previous MCP status request did not finish reliably. Reload this session before requesting status again.');
    const response = await this.rpc.request('get_commands');
    if (!Array.isArray(record(response.data).commands)) throw new Error('Pi did not provide its commands.');
    if (!(record(response.data).commands as unknown[]).some(isBuiltinMcpCommand)) {
      throw new Error('Pi’s built-in MCP integration is unavailable or replaced by another extension. This inspector supports only the built-in integration.');
    }
    if (this.disconnected || this.state.sessionUnavailable) throw new Error('The session disconnected before MCP inspection.');
    const capture: { report?: McpStatusReport } = {};
    this.mcpCapture = capture;
    try {
      const result = await this.rpc.request('prompt', { message: '/mcp', streamingBehavior: 'steer' });
      if (record(result.data).disposition !== 'handled' || !capture.report) {
        throw new Error('Pi did not return a recognized MCP status report. No status was inferred and nothing will be retried automatically.');
      }
      return capture.report;
    } catch (error) {
      if (!(error instanceof RpcResponseError)) this.mcpUncertain = true;
      throw error;
    } finally { if (this.mcpCapture === capture) this.mcpCapture = undefined; }
  }

  private measure<T>(kind: WorkKind, work: () => T): T {
    return measureWork(this.ui.performance, kind, work, this.ui.active?.());
  }

  publish(retainedHistory?: true): void {
    if (this.configurationSource !== this.configuration?.operations || this.commandSource !== this.commandQueue?.operations) {
      this.configurationSource = this.configuration?.operations; this.commandSource = this.commandQueue?.operations;
      const operations = [...(this.configurationSource ?? []), ...(this.commandSource ?? [])];
      this.transcriptLog.capture('ui.configuration', { operations }, this.captureSessionId);
      this.state = { ...this.state, configurationOperations: operations };
    }
    const state = this.state;
    const blocker = state.status === 'Ready' ? this.submissionBlocker() : undefined;
    const view = blocker ? { ...state, status: blocker } : state;
    const snapshot = this.measure('timeline-projection', () => this.transcript.snapshot(view));
    this.measure('snapshot-delivery', () => this.ui.publish({ type: 'snapshot', build: 'Nimrod PoC', commands: this.commands,
      ...snapshot, retainedHistory }));
    this.measure('shell-session-update', () => this.ui.changed(this.state));
    this.configuration?.update(); this.commandQueue?.update();
  }

  private async identify(data: JsonRecord): Promise<void> {
    if (this.disconnected || this.state.temporary) return;
    const file = typeof data.sessionFile === 'string' && data.sessionFile ? data.sessionFile : undefined;
    const id = typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : undefined;
    await this.ui.identity?.(file, id);
    if (!this.disconnected && file) this.state = { ...this.state, sessionFile: file };
  }

  private applyState(data: JsonRecord): void {
    if (this.disconnected) return;
    if (typeof data.sessionId === 'string' && data.sessionId) this.captureSessionId = data.sessionId;
    this.state = { ...this.state,
      busy: data.isStreaming === true || data.isCompacting === true,
      compacting: data.isCompacting === true,
      status: data.isCompacting === true ? 'Compacting context…' : data.isStreaming === true ? 'Working…' : 'Ready',
      sessionName: typeof data.sessionName === 'string' ? data.sessionName : undefined,
    };
  }

  private event(event: JsonRecord): void {
    if (this.disconnected) return;
    this.transcriptLog.observe(event, this.captureSessionId);
    if (event.type === 'agent_start') { this.notificationRun = true; this.notificationOutcome = 'completed'; this.notificationResponse = undefined; }
    if (event.type === 'message_end' && record(event.message).role === 'assistant') {
      const content = record(event.message).content;
      // Only this live run's latest finalized assistant text—not thinking/tools/history.
      this.notificationResponse = typeof content === 'string' ? content.slice(0, 16_384) : Array.isArray(content)
        ? content.filter(block => record(block).type === 'text' && typeof record(block).text === 'string')
          .map(block => String(record(block).text).slice(0, 16_384)).join('\n\n').slice(0, 16_384) : undefined;
      const reason = record(event.message).stopReason;
      if (this.notificationOutcome !== 'aborted') this.notificationOutcome = reason === 'error' ? 'failed' : reason === 'aborted' ? 'aborted' : 'completed';
    }
    if (event.type === 'extension_ui_request') { this.extensionUi(event); return; }
    if (event.type === 'process_error') {
      this.disconnected = true;
      this.notificationRun = false;
      this.ui.attention?.('failed');
      // Model disconnection publishes synchronously. Mark availability first so
      // that intermediate control snapshots cannot resolve a connection notice.
      this.state = { ...this.state, sessionUnavailable: true, extensionStatuses: {}, extensionWidgets: {} };
      this.commandQueue.cancel(errorText(event.error || 'Pi disconnected'));
      this.configuration.dispose(errorText(event.error || 'Pi disconnected'));
      this.ui.disconnected?.(errorText(event.error || 'Pi disconnected'));
      this.stats.dispose();
      this.model.disconnect();
    }
    if (event.type === 'extension_error') this.notice(`Extension error: ${errorText(event.error)}`);
    if (event.type === 'compaction_end' && typeof event.errorMessage === 'string') {
      this.compactionFailure = event.errorMessage;
      if (!this.commandCompacting) this.notice(`Compaction: ${event.errorMessage}`, 'error', this.compactionNoticeId);
    }
    const before = this.state;
    this.state = this.measure('state-reduction', () => reduceRpcEvent(before, event));
    const dequeued = this.dequeued;
    this.dequeued = event.type === 'queue_update' && !this.rpc.hasPendingRequest('clear_queue')
      ? singleDequeue(before.queue, this.state.queue) ?? (onlyAppended(before.queue, this.state.queue) ? dequeued : undefined)
      : undefined;
    // Pi's prompt preflight emits disposition=started before its first live user
    // event, after image normalization. Correlate by that ordered boundary, never
    // by transformed bytes/caption or a history refresh.
    const started = this.startedSkillSubmission ?? this.startedImageSubmission;
    if (started && (event.type === 'message_start' || event.type === 'message_end') && record(event.message).role === 'user') {
      const user = this.state.messages.at(-1);
      if (user?.role === 'user' && user.timestamp === record(event.message).timestamp) {
        this.ui.publish({ type: 'submissionMessage', id: started, key: user.key, ...(this.startedSkillSubmission ? { exact: true } : {}) });
        this.startedSkillSubmission = this.startedImageSubmission = undefined;
      }
    } else if (dequeued && event.type === 'message_start' && record(event.message).role === 'user') {
      const user = this.state.messages.at(-1);
      if (user?.role === 'user' && user !== before.messages.at(-1) && matchesQueuedImage(dequeued.text, user.content)) {
        this.ui.publish({ type: 'queuedImageMessage', key: user.key, queueDequeue: dequeued });
      }
    }
    if (event.type === 'agent_end' || event.type === 'agent_settled' || event.type === 'process_error') this.startedSkillSubmission = this.startedImageSubmission = undefined;
    this.publish();
    if (event.type === 'agent_settled' && this.notificationRun && !this.state.busy) {
      this.notificationRun = false;
      if (this.notificationOutcome !== 'aborted') this.ui.settled?.();
      if (this.notificationOutcome !== 'aborted') this.ui.attention?.(this.notificationOutcome, this.notificationOutcome === 'completed' ? this.notificationResponse : undefined);
    }
    if (event.type === 'agent_settled' || event.type === 'compaction_end' || (!this.state.temporary && event.type === 'message_end')) this.stats.refresh();
    if (event.type === 'compaction_end' && event.result) this.contextRefreshNeeded = true;
    if (this.contextRefreshNeeded && !this.state.busy && !this.state.compacting) void this.refreshContext();
  }

  private async refreshContext(): Promise<void> {
    if (this.contextRefreshing || this.disconnected) return;
    this.contextRefreshing = true;
    try {
      await this.rpc.request('get_messages', {}, 20_000, response => {
        if (this.state.busy || this.state.compacting) return;
        const messages = record(response.data).messages;
        if (!Array.isArray(messages)) throw new Error('Invalid post-compaction history');
        this.state = { ...this.state, messages: messagesToDisplay(messages), toolProgress: undefined };
        this.contextRefreshNeeded = false;
        this.publish();
      });
    } catch (e) { this.notice(`Could not refresh compacted context: ${errorText(e)}`); }
    finally { this.contextRefreshing = false; }
  }

  readonly messageInput: SessionMessageInput = {
    capabilities: () => ({ images: DEFAULT_IMAGE_INPUT }),
    submit: message => this.handle({ ...message, type: 'prompt' }),
  };

  async handle(message: JsonRecord): Promise<void> {
    this.transcriptLog.capture('ui.action', message, this.captureSessionId);
    try {
      switch (message.type) {
        case 'ready': this.publish(); break;
        case 'prompt': await this.submit(message); break;
        case 'compact': await this.compact(message); break;
        case 'stop':
          this.commandQueue.cancel();
          this.notificationOutcome = 'aborted';
          if (!this.state.compacting) {
            const response = await this.rpc.request('clear_queue');
            const data = record(response.data);
            this.ui.publish({ type: 'queueRecovery', steering: strings(data.steering), followUp: strings(data.followUp) });
          }
          await this.rpc.request('abort', {}, 0);
          break;
        case 'selectModel': await this.selectPreference('model', { choose: (title, options) => this.ui.choose(title, options), error: message => this.notice(message) }); break;
        case 'selectThinking': await this.selectPreference('thinking', { choose: (title, options) => this.ui.choose(title, options), error: message => this.notice(message) }); break;
        case 'openLink': if (typeof message.href === 'string') await this.ui.openLink(message.href); break;
        case 'copyCode':
          if (typeof message.id === 'string' && typeof message.text === 'string') {
            try { await this.ui.copy(message.text); this.ui.publish({ type: 'copyResult', id: message.id, success: true }); }
            catch { this.ui.publish({ type: 'copyResult', id: message.id, success: false }); }
          }
          break;
        case 'renderError': this.notice('A rendering error occurred; see the developer console.'); console.error(message.error); break;
      }
    } catch (error) { this.notice(errorText(error)); }
    finally { this.configuration.update(); }
  }

  private submissionBlocker(): string | undefined {
    if (this.state.sessionUnavailable) return this.disconnected ? 'Disconnected' : 'Connecting…';
    if (this.state.compacting) return 'Compacting…';
    if (this.commandRunning) return 'Running command…';
    if (this.state.modelControls.changing) return 'Updating model settings…';
  }

  private async submit(message: JsonRecord): Promise<void> {
    const id = typeof message.id === 'string' ? message.id : '';
    const text = typeof message.text === 'string' ? message.text : '';
    const receipt = (outcome: 'accepted' | 'rejected' | 'cancelled' | 'unknown', error?: string) => this.ui.publish({ type: 'submissionReceipt', id, outcome, error });
    let images;
    try { images = validateMessageImages(message.images, this.messageInput.capabilities()); } catch (error) { receipt('rejected', String(error)); return; }
    if (images.length && text.trim().startsWith('/')) { receipt('rejected', 'Use the skill invocation interface to send images with a skill.'); return; }
    if (!id || (!text.trim() && !images.length) || text.length > 1_000_000 || this.submissionBlocker()) {
      receipt('rejected', 'Pi is not ready for this submission. Nothing was sent.'); return;
    }
    if (text.trimStart().startsWith('/')) {
      const error = this.validateCommand(text);
      if (error) { receipt('rejected', error); return; }
      if (!/^\/name(?:\s|$)/.test(text.trimStart())) {
        await this.slashCommands.invoke({ id, text }); return;
      }
    }
    try {
      const rename = /^\/name(?:\s+([\s\S]*))?$/.exec(text.trim());
      if (rename) {
        const name = rename[1] ?? await this.ui.input('Session name (blank clears it)', this.state.sessionName);
        if (name === undefined) { receipt('cancelled'); return; }
        if (/[\r\n]/.test(name)) { receipt('rejected', 'Session names must be a single line.'); return; }
        if (this.disconnected) { receipt('rejected', 'Pi disconnected before renaming.'); return; }
        await this.rename(name);
        receipt('accepted');
        return;
      }
      // Queue only during main-agent work; all other sends retain fallback steering.
      const streamingBehavior = message.mode === 'followUp' && this.state.busy ? 'followUp' : 'steer';
      await this.rpc.request('prompt', { message: text, ...(images.length ? { images } : {}), streamingBehavior }, 20_000, response => {
        // Must run synchronously before subsequent user events on the channel.
        // Ordinary started prompts also supersede any abandoned image boundary.
        if (record(response.data).disposition === 'started') this.startedImageSubmission = images.length ? id : undefined;
      });
      receipt('accepted');
    } catch (error) { receipt(error instanceof RpcResponseError ? 'rejected' : 'unknown', errorText(error)); }
  }

  async rename(name: string): Promise<void> {
    if (/[\r\n]/.test(name)) throw new Error('Session names must be a single line.');
    if (this.disconnected) throw new Error('Pi disconnected before renaming.');
    await this.rpc.request('set_session_name', { name: name.trim() }, undefined, () => {
      this.state = { ...this.state, sessionName: name.trim() || undefined }; this.publish();
    });
  }

  private async compact(message: JsonRecord, commandOwned = false): Promise<void> {
    const id = typeof message.id === 'string' ? message.id : '';
    const customInstructions = typeof message.customInstructions === 'string' ? message.customInstructions.trim() : undefined;
    const receipt = (outcome: 'accepted' | 'rejected' | 'unknown', error?: string) => { if (!commandOwned) this.ui.publish({ type: 'submissionReceipt', id, outcome, error, noticeCause: `compaction:${id}`, operation: 'Compact context' }); };
    if (!id || (message.customInstructions !== undefined && typeof message.customInstructions !== 'string') || (customInstructions?.length ?? 0) > 1_000_000 || this.compactionRequest || this.rpc.hasPendingRequest('prompt', 'set_session_name') || this.state.sessionUnavailable || this.state.busy || this.state.compacting) {
      if (commandOwned) throw new Error('Manual compaction is available only while Pi is idle. Nothing was sent.');
      receipt('rejected', 'Manual compaction is available only while Pi is idle. Nothing was sent.'); return;
    }
    this.compactionRequest = true; this.commandCompacting = commandOwned; this.compactionFailure = undefined; this.compactionNoticeId = `compaction:${id}`;
    this.state = { ...this.state, busy: true, compacting: true, status: 'Compacting context…' };
    this.publish();
    try {
      // Compaction can require a provider round-trip; only Pi's explicit response resolves its acceptance.
      await this.rpc.request('compact', customInstructions ? { customInstructions } : {}, 0);
      if (commandOwned && this.compactionFailure) throw new RpcResponseError(this.compactionFailure);
      this.contextRefreshNeeded = true;
      receipt('accepted');
      if (!this.state.busy && !this.state.compacting) void this.refreshContext();
    } catch (error) {
      if (this.state.compacting) this.state = { ...this.state, busy: false, compacting: false };
      if (commandOwned) throw error;
      receipt(error instanceof RpcResponseError ? 'rejected' : 'unknown', errorText(error));
    } finally { this.compactionRequest = false; this.commandCompacting = false; this.compactionNoticeId = undefined; }
  }

  private notice(text: string, severity: 'error' | 'warning' | 'info' = 'error', cause?: string): void {
    if (this.ui.notice) this.ui.notice(text, severity, this.disconnected ? 'connection' : cause);
    else { this.state = { ...this.state, status: text }; this.publish(); }
  }

  private extensionUi(event: JsonRecord): void {
    const method = event.method, id = event.id;
    if (typeof id !== 'string') return;
    if (method === 'setStatus' && event.statusKey === MODEL_SCOPE_STATUS) { this.scope = parseModelScope(event.statusText); return; }
    if (method === 'setStatus' && typeof event.statusKey === 'string') {
      this.state = setExtensionStatus(this.state, sanitizeExtensionUiText(event.statusKey).slice(0, 128), typeof event.statusText === 'string' ? sanitizeExtensionUiText(event.statusText).slice(0, 2000) : undefined);
      this.publish(); return;
    }
    if (method === 'setWidget' && typeof event.widgetKey === 'string') {
      this.state = setExtensionWidget(this.state, event.widgetKey, event.widgetLines === undefined ? undefined : { lines: strings(event.widgetLines).slice(0, 50).map(sanitizeExtensionUiText) });
      this.publish(); return;
    }
    if (method === 'notify' && this.mcpCapture && !this.mcpCapture.report && event.notifyType === 'info' && typeof event.message === 'string') {
      const report = parseMcpStatus(event.message.split('\n').map(sanitizeExtensionUiText).join('\n'));
      if (report) { this.mcpCapture.report = report; return; }
    }
    if (method === 'notify') { this.notice(sanitizeExtensionUiText(String(event.message || 'Pi notification')), event.notifyType === 'error' ? 'error' : event.notifyType === 'warning' ? 'warning' : 'info'); return; }
    if (method === 'set_editor_text') { this.ui.publish({ type: 'setEditorText', text: event.text }); return; }
    if (method === 'setTitle') return;
    if (!['select', 'confirm', 'input', 'editor'].includes(String(method))) return;
    this.dialogQueue = this.dialogQueue.then(async () => {
      if (this.disconnected) return;
      this.ui.attention?.('input');
      const title = typeof event.title === 'string' ? event.title : 'Pi request';
      let fields: JsonRecord = { cancelled: true };
      if (method === 'confirm') fields = { confirmed: await this.ui.confirm(title, String(event.message || '')) };
      else {
        const value = method === 'select' ? await this.ui.choose(title, strings(event.options))
          : await this.ui.input(title, typeof event.prefill === 'string' ? event.prefill : '');
        if (value !== undefined) fields = { value };
      }
      if (!this.disconnected) await this.rpc.respond({ id, ...fields });
    }).catch(error => { if (!this.disconnected) { void this.rpc.respond({ id, cancelled: true }).catch(() => {}); this.notice(errorText(error)); } });
  }
}
