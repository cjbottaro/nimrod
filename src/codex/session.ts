import { sessionName } from '../session-naming';
import { commandCatalog, findCommand, parseCommand, SessionCommandQueue, CommandUncertain, type SessionCommands, type CommandInteraction, type CommandInvocation, type SlashCommand } from '../session-commands';
import type { ConfigurationAdapter, ConfigurationOperation } from '../session-configuration';
import { CodexAsyncQuestions, codexAsyncReplies, type CodexAsyncQuestion } from './async-questions';
import type { QuestionAnswer } from '../question-interaction';
import type { ImageContent } from '../image-attachments';
import type { OutgoingMessage } from '../session-message-input';
import { terminalReport, skillReport, hookReport, mcpServerKey } from './command-reports';
import { codexSkills, type CodexSkill } from './skills';
import { mcpSlashUnavailable } from '../mcp-inspector';
import { CodexClient, CodexCompactionUncertain, type CodexClientHooks, type CodexWriter } from './client';
import { item, nonempty, record, type CodexEvent, type CodexItem } from './protocol';
import { formatQuota } from '../usage-limits';
import { compactTokenCount, contextPercent, formatContextUsage, nonNegativeFinite } from '../usage-format';
import { isRecord, RpcConnectionError, type RpcRecord } from '../json-rpc-connection';
import type { DisplayMessage } from '../conversation-model';
import type { ConversationViewMessage, ConversationViewState } from '../conversation-view-host';
import { DEFAULT_IMAGE_INPUT, validateMessageImages, type SessionMessageInput } from '../session-message-input';
import { ConfigurationDeferred, ConfigurationSuperseded, SessionConfigurationController } from '../session-configuration';
import { immutableSnapshot } from '../pi/immutable-snapshot';
import type { StatusAreaControl } from '../status-area';
import type { TranscriptLogSink } from '../transcript-logs';

import { CodexTranscriptHistory, type SavedItem } from './transcript-history';

const skillContent = (images: ImageContent[]) => images.length ? [{ type: 'text', text: '' }, ...images] : '';

export interface CodexSessionUi {
  performance?: import('../performance-diagnostics').PerformanceProbe;
  publish(message: ConversationViewMessage): void;
  changed(): void; notice(message: string): void;
  identified(id: string): void;
  /** Successful exact Resume or a supported saved-history read, never a runtime-ID guess. */
  historyConfirmed?(): void;
  approval: NonNullable<CodexClientHooks['approval']>;
  question?: CodexClientHooks['question'];
  asyncQuestion?(question: CodexAsyncQuestion, signal: AbortSignal): Promise<QuestionAnswer | undefined>;
  interactionFailure?: CodexClientHooks['interactionFailure'];
  disconnected(message: string): void;
  completed(failed: boolean, response?: string): void;
  commandInteraction?: CommandInteraction;
  transcriptLog?: TranscriptLogSink;
}
export interface CodexSessionState extends ConversationViewState { compacting?: boolean; messages: DisplayMessage[]; busy: boolean; status: string; sessionName?: string; }
const string = (value: unknown) => typeof value === 'string' ? value : '';
const codexProfileLabel = (id: string) => id === ':read-only' ? 'Read only' : id === ':workspace' ? 'Workspace' : id === ':danger-full-access' ? 'Full access' : id;
const json = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '';
/** Native Codex items project directly into the shared mounted conversation engine. */
export class CodexSession {
  readonly client: CodexClient;
  readonly configuration: SessionConfigurationController;
  readonly slashCommands: SessionCommands;
  private readonly configurationAdapter: ConfigurationAdapter;
  private readonly commandQueue: SessionCommandQueue;
  private commandRunning = false;
  private configurationSource?: readonly ConfigurationOperation[];
  private commandSource?: readonly ConfigurationOperation[];
  state: CodexSessionState = { messages: [], busy: false, status: 'Connecting Codex…', sessionUnavailable: true,
    statusArea: { capabilities: { metrics: { label: 'Codex-reported tokens and context' }, information: true }, controlsLabel: 'Codex session configuration', controls: [] } };
  private cwd = '';
  private ended = false;
  private hydrating = true;
  private attachingSavedHistory = false;
  private savedHistory?: CodexTranscriptHistory;
  private loadingOlder = false;
  private savedHistoryConfirmed = false;
  private historyCheck?: Promise<void>;
  private submitting = 0;
  private configuring = false;
  private revision = 0;
  private nameRevision = 0;
  private renaming = false;
  private models: RpcRecord[] = [];
  private modes: RpcRecord[] = [];
  private permissionProfiles: RpcRecord[] = [];
  private commandModels?: RpcRecord[];
  private commandConnected = false;
  private commandEntries: SlashCommand[] = [];
  private skills: CodexSkill[] = [];
  private commandSkills?: CodexSkill[];
  private skillsRevision = 0;
  private skillsLoading = false;
  private skillSubmission?: { id: string; text: string; images: ImageContent[] };
  private selected: Record<string, string | undefined> = {};
  private settingsRevision = 0;
  private positions = new Map<string, number>();
  private native = new Map<string, CodexItem>();
  private aliases = new Map<string, string>();
  private quotaRevision = 0;
  private readonly connectionId = crypto.randomUUID();
  private readonly asyncQuestions: CodexAsyncQuestions;
  private readonly deferredAsyncItems = new Map<string, CodexItem>();
  constructor(writer: CodexWriter, private ui: CodexSessionUi) {
    this.asyncQuestions = new CodexAsyncQuestions({
      request: (question, signal) => ui.asyncQuestion ? ui.asyncQuestion(question, signal) : Promise.resolve(undefined),
      send: text => this.submitMessage({ id: `codex-answer:${crypto.randomUUID()}`, text, mode: 'normal' }, true),
      error: message => ui.notice(message),
    });
    this.client = new CodexClient({
      write: packet => { this.capture(typeof packet.method === 'string' ? 'request' : 'response', packet); return writer.write(packet); },
      runtimeCwdMatches: writer.runtimeCwdMatches,
    }, {
      identified: (thread, settings) => {
        ui.identified(thread.id); this.applySettings(settings);
        this.state = { ...this.state, sessionName: string(thread.name) || undefined };
      },
      event: event => this.event(event), approval: ui.approval, question: ui.question,
      interactionFailure: failure => {
        this.capture('interaction.rejected', failure);
        if (ui.interactionFailure) ui.interactionFailure(failure);
        else ui.notice(`Codex interaction ${failure.method} could not be handled: ${failure.reason}. No answer or approval was supplied.`);
      },
      disconnected: error => {
        this.capture('connection.disconnected', { error: error.message });
        this.ended = true; this.asyncQuestions.clear(); this.deferredAsyncItems.clear(); this.commandQueue?.cancel(error.message); this.configuration?.dispose(error.message);
        this.finishRows(); this.state = { ...this.state, busy: false, sessionUnavailable: true, status: 'Disconnected', statusArea: { ...this.state.statusArea!, quota: undefined } };
        this.publish(); ui.disconnected(error.message);
      },
    });
    this.configurationAdapter = {
      capabilities: desired => {
        const availability = this.ended || this.state.sessionUnavailable ? 'unavailable' as const : this.idle && !this.commandRunning ? 'ready' as const : 'deferred' as const;
        const model = this.models.find(model => model.model === (desired.model ?? this.selected.model));
        return [...(this.modes.length && this.selected.model ? [{ id: 'mode', label: 'Execution mode', availability }] : []),
          ...(this.permissionProfiles.length ? [{ id: 'permissions', label: 'Permission profile', availability }] : []),
          ...(this.models.length ? [{ id: 'model', label: 'Model', availability }] : []),
          ...(model && Array.isArray(model.supportedReasoningEfforts) && model.supportedReasoningEfforts.length ? [{ id: 'effort', label: 'Thinking level', availability, dependsOn: ['model'] }] : [])];
      },
      get: setting => this.selected[setting],
      choices: async (setting, desired) => {
        if (setting === 'mode' || setting === 'permissions') {
          await this.refreshModeCatalog(setting);
          return setting === 'mode'
            ? this.modes.map(mode => ({ value: string(mode.mode), label: string(mode.name) }))
            : this.permissionProfiles.map(profile => ({ value: string(profile.id), label: codexProfileLabel(string(profile.id)), detail: string(profile.description) }));
        }
        await this.refreshModels();
        if (setting === 'model') return this.models.map(model => ({ value: string(model.model), label: string(model.displayName), detail: string(model.model) }));
        const model = this.models.find(model => model.model === (desired.model ?? this.selected.model));
        return Array.isArray(model?.supportedReasoningEfforts) ? model.supportedReasoningEfforts.filter(isRecord).map(effort => ({ value: nonempty(effort.reasoningEffort, 'reasoning effort'), label: string(effort.reasoningEffort), detail: string(effort.description) })) : [];
      },
      apply: async (setting, value, current, dispatched) => {
        if (!this.idle) throw new ConfigurationDeferred();
        if (setting === 'mode' || setting === 'permissions') await this.refreshModeCatalog(setting);
        else await this.refreshModels();
        if (!this.idle) throw new ConfigurationDeferred();
        if (!current()) throw new ConfigurationSuperseded();
        const model = this.models.find(model => model.model === (setting === 'model' ? value : this.selected.model));
        let modeSettings: RpcRecord | undefined;
        if (setting === 'mode') {
          const preset = this.modes.find(mode => mode.mode === value);
          if (!preset || !this.selected.model) throw new Error('This Codex mode is no longer advertised');
          modeSettings = { model: string(preset.model) || this.selected.model,
            reasoning_effort: string(preset.reasoning_effort) || this.selected.effort || null, developer_instructions: null };
        } else if (setting === 'permissions') {
          if (!this.permissionProfiles.some(profile => profile.id === value)) throw new Error('This Codex permission profile is no longer allowed');
        } else if (setting === 'model' || setting === 'effort') {
          if (!model || setting === 'effort' && !(Array.isArray(model.supportedReasoningEfforts) && model.supportedReasoningEfforts.some(effort => isRecord(effort) && effort.reasoningEffort === value))) throw new Error('This Codex choice is no longer advertised');
        } else throw new Error('Unsupported Codex configuration');
        this.configuring = true;
        const revision = this.settingsRevision;
        try { dispatched(); const result = await this.client.configure(this.cwd, setting === 'mode' ? 'collaborationMode' : setting, value, modeSettings); if (!this.ended && revision === this.settingsRevision) { this.applySettings(result); this.publish([]); } }
        finally { this.configuring = false; this.publish([]); }
      },
    };
    this.configuration = new SessionConfigurationController(this.configurationAdapter, () => this.publish([]));
    this.commandQueue = new SessionCommandQueue(
      text => {
        const invocation = parseCommand(text), command = invocation && findCommand(this.commandCatalog(), invocation.name);
        return !this.ended && !this.hydrating && !this.configuring && !this.submitting && !this.renaming
          && !this.configuration.operations.some(operation => operation.phase === 'queued' || operation.phase === 'applying')
          && (this.idle || command?.allowDuringAgentExecution === true && this.client.phase === 'working' && !this.client.compacting);
      },
      (_id, text, signal, dispatched) => this.runCommand(text, signal, dispatched), () => this.publish([]), 'Codex');
    const session = this;
    this.slashCommands = {
      catalog: commandCatalog(() => this.commandCatalog()),
      validate: text => this.validateCommand(text),
      invoke: invocation => {
        const { id, text } = invocation;
        const error = this.validateCommand(text); if (error) return Promise.reject(new Error(error));
        const parsed = parseCommand(text)!;
        const skill = this.skills.find(skill => skill.name.toLowerCase() === parsed.name.toLowerCase());
        if (invocation.images?.length && !skill) return Promise.reject(new Error('Only Codex skills can be sent with images.'));
        return skill ? this.invokeSkill(invocation, skill, parsed.input)
          : this.commandQueue.enqueue(id, text, this.state.messages.at(-1)?.key ?? null);
      },
      get operations() { return session.commandQueue.operations; },
      cancel: key => this.commandQueue.cancel(undefined, key),
    };
  }
  private commandCatalog(): SlashCommand[] {
    const connected = !this.ended && !this.hydrating && !this.state.sessionUnavailable;
    if (this.commandConnected === connected && this.commandModels === this.models && this.commandSkills === this.skills) return this.commandEntries;
    this.commandConnected = connected; this.commandModels = this.models; this.commandSkills = this.skills;
    return this.commandEntries = connected ? [
      ...this.skills.map(({ name, description }) => ({ name, description, source: 'Skill' as const })),
      ...(this.models.length ? [{ name: 'model', description: 'Select the Codex model', source: 'Agent' as const,
        input: { hint: 'model', choices: this.models.map(model => ({ name: string(model.model), description: string(model.displayName) })) } }] : []),
      { name: 'rename', description: 'Rename this Codex session', source: 'Agent', input: { hint: 'name' } },
      { name: 'compact', description: 'Compact this conversation using Codex (may use the model)', source: 'Agent' },
      { name: 'status', description: 'Report Codex thread, model and last reported token usage', source: 'Agent', allowDuringAgentExecution: true },
      { name: 'pwd', aliases: ['cwd'], description: 'Show the Codex thread working directory', source: 'Agent', allowDuringAgentExecution: true },
      { name: 'ps', description: 'List this Codex thread’s background terminals (read-only)', source: 'Agent', allowDuringAgentExecution: true },
      { name: 'skills', description: 'List Codex skills (read-only; no invocation or configuration)', source: 'Agent', allowDuringAgentExecution: true },
      { name: 'hooks', description: 'List Codex hooks (read-only; no editing or trust changes)', source: 'Agent', allowDuringAgentExecution: true },
    ] : [];
  }
  private validateCommand(text: string): string | undefined {
    if (this.ended || this.hydrating || this.state.sessionUnavailable) return 'Connect Codex before invoking commands. Your draft was kept.';
    const invocation = parseCommand(text), command = invocation && findCommand(this.commandCatalog(), invocation.name);
    if (invocation?.name.toLowerCase() === 'mcp') return mcpSlashUnavailable;
    if (!command) return 'This command is not supported by the Codex integration. Nothing was invoked; your draft was kept.';
    if (command.source === 'Skill') {
      if (!this.idle || this.hasPendingWork) return 'Codex skills start a new turn. Wait until the session is idle; your draft was kept.';
      if (text.length > 1_000_000) return 'Codex skill input is too long. Your draft was kept.';
      return;
    }
    if (invocation!.input?.trim()) {
      if (command.name === 'model' && !this.models.some(model => model.model === invocation!.input!.trim())) return 'Choose an exact advertised Codex model ID. Your draft was kept.';
      if (command.name === 'rename') { try { sessionName(invocation!.input!); } catch (error) { return String(error); } }
      if (!['model', 'rename'].includes(command.name)) return `/${command.name} does not accept arguments. Your draft was kept.`;
    }
  }
  private async invokeSkill({ id, text, images: attachments, onSkillOutcome }: CommandInvocation, skill: CodexSkill, input?: string): Promise<void> {
    const images = validateMessageImages(attachments, this.messageInput.capabilities());
    const key = `codex:local:${id}`;
    this.aliases.set(id, key);
    this.skillSubmission = { id, text, images };
    this.asyncQuestions.clear(); this.deferredAsyncItems.clear();
    this.submitting++; this.state = { ...this.state, busy: true, status: 'Working…' }; this.publish([]);
    try {
      // Match Codex's native skill mention and use the exact catalog path. The
      // request body is not a local expansion and Nimrod never reads SKILL.md.
      const mention = `$${skill.name}${input === undefined ? '' : ` ${input}`}`;
      await this.client.startTurn(mention, id, images, skill);
      if (!this.ended && !this.positions.has(key)) {
        this.ui.publish({ type: 'submissionMessage', id, key, exact: true });
        this.replace({ key, role: 'user', content: skillContent(images), skillCommand: text });
      }
    } catch (error) {
      const outcome = error instanceof RpcConnectionError ? 'unknown' : 'failed';
      if (!this.positions.has(key) && !onSkillOutcome?.(outcome, String(error), this.ended)) this.ui.notice(String(error));
    } finally {
      this.skillSubmission = undefined; this.submitting--;
      if (!this.ended) { this.state = { ...this.state, busy: this.client.phase === 'working', status: this.client.phase === 'working' ? 'Working…' : this.state.status === 'Stopped' ? 'Stopped' : 'Idle' }; this.publish([]); }
    }
  }
  private async runCommand(text: string, signal: AbortSignal, dispatched: () => void): Promise<void | boolean> {
    const error = this.validateCommand(text); if (error) throw new Error(error);
    const invocation = parseCommand(text)!;
    const command = findCommand(this.commandCatalog(), invocation.name)!;
    let input = invocation.input;
    this.commandRunning = true;
    try {
      if (command.name === 'compact') {
        if (!this.idle || signal.aborted) return false;
        this.state = { ...this.state, compacting: true, busy: true, inputLocked: true, status: 'Compacting context…' }; this.publish([]);
        try { dispatched(); await this.client.compact(); this.commandQueue.output('Codex confirmed context compaction.'); }
        finally { this.state = { ...this.state, compacting: false, inputLocked: false, busy: this.client.phase === 'working', status: this.ended ? 'Disconnected' : this.client.phase === 'working' ? 'Working…' : 'Idle' }; }
        return;
      }
      if (!['model', 'rename'].includes(command.name)) {
        if (signal.aborted) return false;
        dispatched();
        let output: string;
        if (command.name === 'ps') {
          const terminals = await this.reportPages(cursor => this.client.backgroundTerminals(cursor), () => !signal.aborted);
          if (!terminals) return false; output = terminalReport(terminals);
        } else if (command.name === 'skills' || command.name === 'hooks') {
          const entry = await this.client.projectCatalog(command.name);
          output = command.name === 'skills' ? skillReport(entry) : hookReport(entry);
        } else if (command.name === 'pwd' || command.name === 'status') {
          const thread = await this.client.readBoundThread();
          output = command.name === 'pwd' ? thread.cwd : [
            `Thread: ${thread.id}`, `Name: ${thread.name ?? '(unnamed)'}`, `Working directory: ${thread.cwd}`,
            `Status: ${thread.status.type}`, `Model: ${thread.model ?? (this.selected.model ? `${this.selected.model} (last confirmed)` : 'Not reported')}`,
            `Thinking level: ${thread.reasoningEffort ?? (this.selected.effort ? `${this.selected.effort} (last confirmed)` : 'Not reported')}`,
            `Last reported usage: ${this.state.statusArea?.metrics || 'Not reported'}`,
            'Account quotas and full permission/configuration details are not included in this report.',
          ].join('\n');
        } else throw new Error('Unsupported Codex command report. Nothing was inferred from its name.');
        if (signal.aborted || this.ended) return false;
        this.commandQueue.output(output); return;
      }
      if (!input?.trim()) {
        if (!this.ui.commandInteraction) throw new Error('Codex command interaction is unavailable.');
        if (invocation.name.toLowerCase() === 'model') {
          const choices = await this.configurationAdapter.choices('model', {});
          if (signal.aborted || this.ended) return false;
          input = await this.ui.commandInteraction.choice('Codex /model', choices.map(choice => ({ id: choice.value, label: choice.label, detail: choice.detail })), signal);
        } else input = await this.ui.commandInteraction.input('Codex /rename', signal);
        if (input === undefined || signal.aborted || this.ended) return false;
      }
      if (!this.idle || this.renaming) throw new Error('Codex readiness changed while collecting command input. Nothing was invoked.');
      if (invocation.name.toLowerCase() === 'model') {
        input = input.trim();
        await this.configurationAdapter.apply('model', input, () => !signal.aborted && !this.ended, dispatched);
        if (this.selected.model !== input) throw new CommandUncertain('Codex did not confirm the requested model. Nothing was retried.');
      } else {
        const name = sessionName(input);
        if (signal.aborted || this.ended) return false;
        dispatched(); await this.rename(name);
        if (this.state.sessionName !== name) throw new CommandUncertain('A newer Codex name superseded this command. The requested name was not confirmed.');
      }
    } catch (error) {
      if (error instanceof RpcConnectionError || error instanceof CodexCompactionUncertain) throw new CommandUncertain(String(error));
      throw error;
    } finally { this.commandRunning = false; this.publish([]); }
  }
  async reloadMcpConfiguration(): Promise<void> {
    if (this.ended || this.hydrating || this.state.sessionUnavailable)
      throw new Error('Connect this session before reloading Codex MCP configuration.');
    await this.client.reloadMcpConfiguration();
  }
  async inspectMcp(current: () => boolean, full: boolean, serverName?: string): Promise<RpcRecord[] | undefined> {
    if (this.ended || this.hydrating || this.state.sessionUnavailable) throw new Error('Connect this session before inspecting MCP servers.');
    const servers = await this.reportPages(cursor => this.client.mcpServers(full, cursor, serverName), current);
    if (!full || !servers?.some(server => server.runtimeStatus == null)) return servers;

    // Codex 0.172's `full` projection can miss a published connection. Plain
    // TUI /mcp uses `toolsAndAuthOnly`, which matches the runtime bindings.
    const statuses = await this.reportPages(cursor => this.client.mcpServers(false, cursor, serverName), current);
    if (!statuses) return;
    const runtime = new Map(statuses.map(server => [mcpServerKey(server), server.runtimeStatus]));
    return servers.map(server => {
      const runtimeStatus = runtime.get(mcpServerKey(server));
      return server.runtimeStatus == null && runtimeStatus != null ? { ...server, runtimeStatus } : server;
    });
  }
  private async reportPages(read: (cursor?: string) => Promise<{ data: RpcRecord[]; nextCursor: string | null }>, current: () => boolean): Promise<RpcRecord[] | undefined> {
    const result: RpcRecord[] = [], cursors = new Set<string>(); let cursor: string | undefined;
    do {
      if (!current() || this.ended) return;
      const page = await read(cursor); result.push(...page.data); cursor = page.nextCursor ?? undefined;
      if (cursor && cursors.has(cursor)) throw new Error('Codex report repeated a pagination cursor. No complete report was produced.');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return !current() || this.ended ? undefined : result;
  }
  get hasPendingWork(): boolean {
    return this.state.busy || this.renaming || this.submitting > 0 || this.configuring || this.commandQueue.occupied
      || this.configuration.operations.some(operation => operation.phase === 'queued' || operation.phase === 'applying');
  }
  get idle(): boolean { return !this.ended && !this.hydrating && !this.submitting && !this.configuring && this.client.phase === 'idle'; }
  validatePrompt(text: string): string | undefined {
    if (this.ended || this.hydrating || this.configuring || this.state.sessionUnavailable) return 'Codex is not ready. Your draft was kept.';
    if (!this.client.activeTurnId && (this.configuration.hasIntent('mode') || this.configuration.hasIntent('permissions')))
      return 'A Codex mode or permission profile change is pending. Your draft was kept.';
    if (text.trimStart().startsWith('/')) return 'Use the Codex command interface for slash commands. Nothing was sent; your draft was kept.';
    if (this.commandQueue.occupied) return 'A Codex command is pending. Your draft was kept.';
    if (this.state.busy && !this.client.activeTurnId) return 'Codex has not identified the active turn yet. Your draft was kept.';
  }
  readonly messageInput: SessionMessageInput = {
    capabilities: () => {
      const model = this.models.find(model => model.model === this.selected.model);
      return !this.ended && !this.hydrating && Array.isArray(model?.inputModalities) && model.inputModalities.includes('image')
        ? { images: DEFAULT_IMAGE_INPUT, imageSteering: false } : { imageUnavailableReason: 'The connected Codex model has not advertised image input.' };
    },
    submit: message => this.submitMessage(message),
  };
  private async submitMessage(message: OutgoingMessage, questionAnswer = false): Promise<void> {
    const invalid = this.validatePrompt(message.text);
    let images;
    try { images = validateMessageImages(message.images ?? [], this.messageInput.capabilities()); }
    catch (error) { this.receipt(message.id, 'rejected', String(error)); return; }
    if (invalid || !message.text.trim() && !images.length || message.mode === 'followUp' || images.length && (message.mode === 'steer' || this.state.busy || this.client.phase === 'working')) {
      this.receipt(message.id, 'rejected', invalid || 'Codex supports text steering, not a follow-up queue or image steering.'); return;
    }
    // Ordinary follow-ups supersede optional questions; answering one preserves the others.
    if (!questionAnswer) { this.asyncQuestions.clear(); this.deferredAsyncItems.clear(); }
    const key = `codex:local:${message.id}`; this.aliases.set(message.id, key);
    this.ui.publish({ type: 'submissionMessage', id: message.id, key });
    this.replace({ key, role: 'user', content: images.length ? [...(message.text ? [{ type: 'text', text: message.text }] : []), ...images] : message.text });
    this.submitting++; this.state = { ...this.state, busy: true, status: 'Working…' }; this.publish([]);
    try {
      if (this.client.phase === 'working') await this.client.steer(message.text, message.id);
      else await this.client.startTurn(message.text, message.id, images);
      this.receipt(message.id, 'accepted');
    } catch (error) { this.receipt(message.id, error instanceof RpcConnectionError ? 'unknown' : 'rejected', String(error)); }
    finally {
      this.submitting--;
      if (!this.ended) { this.state = { ...this.state, busy: this.client.phase === 'working', status: this.client.phase === 'working' ? 'Working…' : this.state.status === 'Stopped' ? 'Stopped' : 'Idle' }; this.publish([]); }
    }
  }
  async handle(message: RpcRecord): Promise<void> {
    if (message.type === 'stop') { this.commandQueue.cancel(); this.asyncQuestions.clear(); this.deferredAsyncItems.clear(); await this.client.interrupt(); }
    else if (message.type === 'renderError') this.ui.notice(string(message.error));
  }
  receive(packet: unknown): void { this.capture('receive', packet); this.client.receive(packet); }
  disconnect(reason: unknown): void {
    this.capture('connection.disconnect_requested', { error: reason instanceof Error ? reason.message : String(reason) });
    this.client.disconnect(reason);
  }
  recordCleanupFailure(error: unknown): void { this.capture('connection.cleanup_failed', { error: error instanceof Error ? error.message : String(error) }); }
  async rename(value: string): Promise<void> {
    const name = sessionName(value), revision = this.nameRevision;
    if (this.ended || this.state.sessionUnavailable) throw new Error('Resume this Codex session before renaming it.');
    if (this.renaming) throw new Error('A session rename is already in progress.');
    this.renaming = true; this.publish([]);
    try {
      await this.client.rename(name, () => {
        if (revision !== this.nameRevision) return;
        this.state = { ...this.state, sessionName: name }; this.publish([]);
      });
      void this.confirmSavedHistory();
    } finally { this.renaming = false; this.publish([]); }
  }

  async initialize(cwd: string, savedId?: string, displayInstructions?: string): Promise<void> {
    this.cwd = cwd;
    const timing = savedId === undefined ? undefined : this.ui.performance;
    const binding = timing?.start?.();
    this.attachingSavedHistory = savedId !== undefined;
    await this.client.initialize(); await this.client.open(cwd, savedId, displayInstructions);
    binding?.('codex-resume-bind');
    if (savedId !== undefined) this.markHistoryConfirmed();
    if (savedId) {
      const walk = timing?.start?.();
      let firstPage = timing?.start?.();
      this.savedHistory = new CodexTranscriptHistory(async (cursor, limit) => {
        const page = await this.client.listTurns(cursor, limit, 'desc');
        firstPage?.('codex-history-first-page', page.data.length);
        firstPage = undefined;
        return page;
      }, (id, cursor, limit, seed) => this.client.listItems(id, cursor, limit, 'desc', seed));
      const wasWorking = this.client.phase === 'working';
      let foundActive = false;
      const batch = await this.savedHistory.load({
        active: turn => {
          this.client.recoverActiveTurn(turn);
          const active = turn.status === 'inProgress' && this.client.activeTurnId === turn.id;
          foundActive ||= active;
          return active;
        },
        needsActiveTurn: () => wasWorking && this.client.phase === 'working' && !foundActive,
        seed: (turn, items) => {
          if (this.client.activeTurnId !== turn.id) return;
          for (const item of items) {
            const key = `codex:${turn.id}:${item.id}`;
            if (!this.native.has(key)) this.native.set(key, item);
          }
        },
      });
      walk?.('codex-history-walk', batch.itemPages);
      if (!this.ended) this.prependHistory(batch.rows, true);
    }
    this.attachingSavedHistory = false;
    if (this.ended) throw new Error('Codex connection ended while loading history');
    this.state = { ...this.state, busy: this.client.phase === 'working', sessionUnavailable: false, status: this.client.phase === 'working' ? 'Working…' : 'Idle' };
    // A stale page can still contain in-progress items after a terminal event
    // arrived during hydration. An idle owner cannot leave those spinners live
    // or infer success for items without a terminal native snapshot.
    if (this.client.phase === 'idle') this.finishRows(true);
    this.hydrating = false;
    // Commit the structural population before sideband events or async catalog
    // reads can publish metadata-only revisions against it.
    this.publish();
    // Catalog failure must not make an otherwise valid conversation unavailable.
    const models = timing?.start?.();
    try { await this.refreshModels(); } catch (error) { if (!this.ended) this.ui.notice(`Codex model catalog unavailable: ${String(error)}`); }
    finally { models?.('codex-resume-models'); }
    if (this.ended) throw new Error('Codex initialization was disconnected');
    for (const native of this.deferredAsyncItems.values()) this.asyncQuestions.offer(native);
    this.deferredAsyncItems.clear();
    this.publish([]);
    void this.refreshSkills();
    for (const setting of ['mode', 'permissions'] as const)
      void this.refreshModeCatalog(setting).catch(error => this.capture('settings.catalog_failed', { setting, error: String(error) }));
    const quotaRevision = this.quotaRevision;
    void this.client.readRateLimits(value => {
      if (!this.ended && quotaRevision === this.quotaRevision) {
        this.applyQuota(value);
        this.publish([]);
      }
    }).catch(error => this.capture('quota.read_failed', { error: String(error) }));
    // Read-only, best effort and independent of Send readiness. An unavailable
    // history page is not proof of an untouched thread or permission to replace it.
    if (savedId === undefined) void this.confirmSavedHistory();
  }
  async loadOlderHistory(): Promise<void> {
    const history = this.savedHistory;
    if (this.ended || this.hydrating || !history?.hasOlder || this.loadingOlder) return;
    this.loadingOlder = true;
    this.state = { ...this.state, olderHistory: 'loading' };
    this.publish([]);
    let changed = false;
    try {
      const batch = await history.load();
      if (!this.ended) changed = this.prependHistory(batch.rows, false);
    } finally {
      this.loadingOlder = false;
      if (!this.ended) this.publish(changed ? undefined : []);
    }
  }
  private prependHistory(rows: SavedItem[], initial: boolean): boolean {
    if (!rows.length) return false;
    const current = this.state.messages;
    const before = new Map<number, DisplayMessage[]>();
    let pending: DisplayMessage[] = [], last = -1, inserted = 0;
    const seen = new Set<string>();
    const flush = (at: number) => {
      if (!pending.length) return;
      const prior = before.get(at);
      if (prior) prior.push(...pending); else before.set(at, pending);
      pending = [];
    };
    for (const { turn, item } of rows) {
      const key = this.itemKey(item, turn.id);
      if (seen.has(key)) continue;
      seen.add(key);
      const index = this.positions.get(key);
      if (index !== undefined) {
        // Existing live and previously loaded rows keep their observed order.
        // Use the saved overlap as an insertion anchor, never as a move.
        flush(Math.max(last + 1, index));
        last = Math.max(last, index);
      } else {
        pending.push({ ...this.project(item, turn.id, !initial || turn.status !== 'inProgress', initial ? 'initial' : 'older'), fromHistory: true });
        inserted++;
      }
    }
    if (!inserted) return false;
    flush(last + 1);
    const messages: DisplayMessage[] = [];
    for (let index = 0; index <= current.length; index++) {
      for (const row of before.get(index) ?? []) messages.push(row);
      if (index < current.length) messages.push(current[index]);
    }
    this.state = { ...this.state, messages,
      ...(initial ? {} : { historyPrepend: (this.state.historyPrepend ?? 0) + 1 }) };
    this.reindex();
    return true;
  }
  private markHistoryConfirmed(): void {
    if (this.ended || this.savedHistoryConfirmed) return;
    this.savedHistoryConfirmed = true; this.ui.historyConfirmed?.();
  }
  private confirmSavedHistory(): Promise<void> {
    if (this.ended || this.savedHistoryConfirmed) return Promise.resolve();
    if (this.historyCheck) return this.historyCheck;
    const task = this.client.listTurns(undefined, 1).then(() => this.markHistoryConfirmed()).catch(error => {
      this.capture('history.unconfirmed', { error: error instanceof Error ? error.message : String(error) });
    }).finally(() => { if (this.historyCheck === task) this.historyCheck = undefined; });
    this.historyCheck = task; return task;
  }
  private async refreshSkills(): Promise<void> {
    const revision = ++this.skillsRevision;
    if (this.skills.length) { this.skills = []; this.publish([]); }
    if (this.skillsLoading) return;
    this.skillsLoading = true;
    try {
      const entry = await this.client.listSkills();
      if (this.ended || revision !== this.skillsRevision) return;
      this.skills = codexSkills(entry); this.publish([]);
    } catch (error) { this.capture('skills.read_failed', { error: String(error) }); }
    finally {
      this.skillsLoading = false;
      if (!this.ended && revision !== this.skillsRevision) void this.refreshSkills();
    }
  }
  private async refreshModels(): Promise<void> {
    const models: RpcRecord[] = []; const seen = new Set<string>(); let cursor: string | undefined;
    do { const page = await this.client.models(cursor); models.push(...page.data.filter(model => model.hidden !== true)); cursor = page.nextCursor ?? undefined;
      if (cursor && seen.has(cursor)) throw new Error('Codex model catalog repeated a cursor'); if (cursor) seen.add(cursor);
    } while (cursor);
    if (!this.ended) { this.models = models; this.controls(); }
  }
  private async refreshModeCatalog(setting: 'mode' | 'permissions'): Promise<void> {
    if (setting === 'mode') {
      const modes = (await this.client.collaborationModes()).filter(mode => (mode.mode === 'default' || mode.mode === 'plan') && string(mode.name));
      if (this.ended) return;
      this.modes = [...new Map(modes.map(mode => [mode.mode, mode])).values()];
    } else {
      const profiles = new Map<string, RpcRecord>();
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const result = await this.client.permissionProfiles(cursor);
        for (const profile of result.data) if (profile.allowed === true && string(profile.id)) profiles.set(string(profile.id), profile);
        cursor = result.nextCursor ?? undefined;
        if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error('Invalid Codex permission profile pagination');
        if (cursor) seen.add(cursor);
      } while (cursor && !this.ended);
      if (this.ended) return;
      this.permissionProfiles = [...profiles.values()];
    }
    this.controls(); this.publish([]);
  }
  private applySettings(settings: RpcRecord): void {
    if (typeof settings.model === 'string') {
      const statusArea = this.state.statusArea;
      if (this.selected.model && this.selected.model !== settings.model && statusArea?.metrics)
        this.state = { ...this.state, statusArea: { ...statusArea, metrics: undefined, metricsTitle: undefined } };
      this.selected.model = settings.model;
    }
    const effort = settings.reasoningEffort ?? settings.effort;
    this.selected.effort = typeof effort === 'string' ? effort : undefined;
    this.selected.mode = (isRecord(settings.collaborationMode) && string(settings.collaborationMode.mode)) || undefined;
    this.selected.permissions = (isRecord(settings.activePermissionProfile) && string(settings.activePermissionProfile.id)) || undefined;
    this.controls();
  }
  private controls(): void {
    if (!this.state.statusArea) return;
    const controls: StatusAreaControl[] = [
      ...(this.models.length ? [{ id: 'model', label: this.selected.model || 'Default model', title: 'Select model', disabled: this.ended }] : []),
      ...(this.models.some(model => model.model === this.selected.model && Array.isArray(model.supportedReasoningEfforts) && model.supportedReasoningEfforts.length) ? [{ id: 'thinking', label: this.selected.effort || 'Default effort', title: 'Select thinking level', disabled: this.ended }] : []),
    ];
    if (this.selected.mode) controls.push({ id: 'mode', label: string(this.modes.find(mode => mode.mode === this.selected.mode)?.name) || (this.selected.mode === 'plan' ? 'Plan' : this.selected.mode === 'default' ? 'Default' : this.selected.mode), title: `Codex execution mode: ${this.selected.mode}`, disabled: this.ended, readOnly: !this.modes.length || !this.selected.model });
    if (this.selected.permissions) controls.push({ id: 'permissions', label: codexProfileLabel(this.selected.permissions), title: `Codex permission profile: ${this.selected.permissions}`, disabled: this.ended, readOnly: !this.permissionProfiles.length });
    if (JSON.stringify(controls) !== JSON.stringify(this.state.statusArea.controls)) this.state = { ...this.state, statusArea: { ...this.state.statusArea, controls } };
  }
  private applyQuota(value: unknown): void {
    const snapshot = isRecord(value) && isRecord(value.rateLimits) ? value.rateLimits : undefined;
    const quota = formatQuota([snapshot?.primary, snapshot?.secondary].flatMap(window => {
      if (!isRecord(window)) return [];
      const minutes = window.windowDurationMins;
      if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes <= 0) return [];
      const label = minutes % 1440 === 0 ? `${minutes / 1440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
      return [{ label, used: window.usedPercent, reset: typeof window.resetsAt === 'number' ? window.resetsAt * 1000 : undefined }];
    }));
    this.state = { ...this.state, statusArea: { ...this.state.statusArea!, quota } };
  }
  private event({ method, params }: CodexEvent): void {
    if (method === 'skills/changed') {
      if (!this.hydrating) void this.refreshSkills();
      return;
    }
    if (method === 'account/rateLimits/updated') {
      this.quotaRevision++;
      this.applyQuota(params);
      if (!this.hydrating) this.publish([]);
      return;
    }
    if (method === 'item/started' || method === 'item/completed') {
      const native = item(params.item); const turnId = nonempty(params.turnId, 'item turn ID');
      if (this.client.compacting && native.type === 'contextCompaction') return;
      this.replace(this.project(native, turnId, method === 'item/completed'));
      if (method === 'item/completed') this.offerAsyncQuestions(native);
      if (native.type === 'userMessage' && Array.isArray(native.content)) for (const input of native.content) {
        if (isRecord(input) && input.type === 'text' && typeof input.text === 'string') {
          if (codexAsyncReplies(input.text)) this.asyncQuestions.reconcile(input.text);
          else { this.asyncQuestions.clear(); this.deferredAsyncItems.clear(); }
        }
      }
      return;
    }
    if (method.startsWith('item/') && typeof params.delta === 'string' && typeof params.itemId === 'string') {
      const key = `codex:${nonempty(params.turnId, 'delta turn ID')}:${params.itemId}`;
      const previous = this.native.get(key);
      if (!previous) {
        // Attach can deliver deltas for work already in progress before the
        // corresponding saved item. Without a common offset, replaying those
        // against the later snapshot can duplicate bytes. Start from the first
        // authoritative item snapshot and apply subsequent ordered deltas.
        if (this.attachingSavedHistory && this.client.phase === 'working' && (!this.client.activeTurnId || this.client.activeTurnId === params.turnId)) return;
        throw new Error('Codex delta arrived before its item');
      }
      const native = { ...previous };
      if (method === 'item/agentMessage/delta' || method === 'item/plan/delta') native.text = string(native.text) + params.delta;
      else if (method === 'item/commandExecution/outputDelta') native.aggregatedOutput = string(native.aggregatedOutput) + params.delta;
      else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        const field = method.includes('summary') ? 'summary' : 'content'; const parts = Array.isArray(native[field]) ? [...native[field] as string[]] : [];
        const index = typeof params.summaryIndex === 'number' ? params.summaryIndex : typeof params.contentIndex === 'number' ? params.contentIndex : 0;
        if (!Number.isSafeInteger(index) || index < 0 || index > 1024) throw new Error('Invalid Codex reasoning part index');
        parts[index] = (parts[index] || '') + params.delta; native[field] = parts;
      } else return;
      this.replace(this.project(native, string(params.turnId), false)); return;
    }
    if (method === 'thread/name/updated') { this.nameRevision++; this.state = { ...this.state, sessionName: string(params.threadName) || undefined }; void this.confirmSavedHistory(); }
    else if (method === 'thread/settings/updated') { this.settingsRevision++; this.applySettings(record(params.threadSettings, 'thread settings')); }
    else if (method === 'thread/tokenUsage/updated') {
      const usage = isRecord(params.tokenUsage) ? params.tokenUsage : {};
      const used = isRecord(usage.last) ? usage.last.totalTokens : undefined;
      const total = isRecord(usage.total) ? usage.total.totalTokens : undefined;
      const limit = usage.modelContextWindow;
      // Codex's TUI uses last.totalTokens as active context, not total.totalTokens.
      const percent = contextPercent(used, limit);
      const metrics = percent !== undefined && typeof limit === 'number'
        ? formatContextUsage(percent, compactTokenCount(limit)) : undefined;
      const metricsTitle = metrics
        ? [`Context: ${used} / ${limit} tokens`, nonNegativeFinite(total) && `Session total: ${total} tokens`].filter(Boolean).join('\n')
        : undefined;
      if (metrics !== this.state.statusArea?.metrics || metricsTitle !== this.state.statusArea?.metricsTitle)
        this.state = { ...this.state, statusArea: { ...this.state.statusArea!, metrics, metricsTitle } };
    } else if (method === 'turn/started') this.state = { ...this.state, busy: true, status: this.client.compacting ? 'Compacting context…' : 'Working…' };
    else if (method === 'turn/completed') {
      const turn = record(params.turn, 'completed turn');
      // Terminal item snapshots settle tool/reasoning lifecycle without replacing newer content mid-stream.
      if (Array.isArray(turn.items)) for (const entry of turn.items) {
        const native = item(entry); if (this.client.compacting && native.type === 'contextCompaction') continue;
        this.replace(this.project(native, string(turn.id), true));
        if (turn.status === 'completed') this.offerAsyncQuestions(native);
      }
      if (turn.status !== 'completed') { this.asyncQuestions.clear(); this.deferredAsyncItems.clear(); }
      this.finishRows(turn.status === 'interrupted' || turn.status === 'failed');
      if (turn.error && !this.client.compacting) this.replace({ key: `codex:error:${string(turn.id)}`, role: 'error', content: [{ type: 'raw', text: json(turn.error) }], isError: true });
      this.state = { ...this.state, busy: false, status: turn.status === 'interrupted' ? 'Stopped' : 'Idle' };
      if (!this.client.compacting && turn.status !== 'interrupted') this.ui.completed(turn.status === 'failed', this.response());
      this.publish(); void this.confirmSavedHistory(); return;
    } else if (method === 'error' && params.willRetry !== true) {
      if (this.client.compacting) return;
      this.replace({ key: `codex:error:${string(params.turnId)}`, role: 'error', content: [{ type: 'raw', text: json(params.error) }], isError: true }); return;
    }
    this.publish([]);
  }
  private offerAsyncQuestions(native: CodexItem): void {
    if (!this.ui.asyncQuestion || native.type !== 'agentMessage' || native.delivery !== 'async' || native.questions == null) return;
    // Only live events reach this path. Do not prompt while Resume is still hydrating.
    if (this.hydrating) this.deferredAsyncItems.set(native.id, native);
    else this.asyncQuestions.offer(native);
  }
  private itemKey(value: CodexItem, turnId: string): string {
    const identity = `codex:${turnId}:${value.id}`;
    return value.type === 'userMessage' && typeof value.clientId === 'string' ? this.aliases.get(value.clientId) || identity : identity;
  }
  private project(value: CodexItem, turnId: string, completed: boolean, history?: 'initial' | 'older'): DisplayMessage {
    const identity = `codex:${turnId}:${value.id}`;
    const key = this.itemKey(value, turnId);
    const position = this.positions.get(key), previousRow = position === undefined ? undefined : this.state.messages[position];
    const previous = this.native.get(identity);
    this.native.set(identity, value);
    const base = { key, streaming: !completed };
    if (value.type === 'userMessage') {
      const submission = this.skillSubmission;
      const liveSkill = !history && submission && value.clientId === submission.id ? submission : undefined;
      if (liveSkill && !previousRow) this.ui.publish({ type: 'submissionMessage', id: liveSkill.id, key, exact: true });
      if (history === 'initial' && Array.isArray(value.content)) for (const input of value.content) {
        if (isRecord(input) && input.type === 'text' && typeof input.text === 'string') this.asyncQuestions.reconcile(input.text);
      }
      const inputs = Array.isArray(value.content) ? value.content.filter(isRecord) : [];
      const nativeSkill = inputs.find(input => input.type === 'skill' && typeof input.name === 'string');
      const mention = nativeSkill && `$${string(nativeSkill.name)}`;
      const mentionText = inputs.find(input => input.type === 'text' && (input.text === mention || typeof input.text === 'string' && input.text.startsWith(`${mention} `)));
      const skillCommand = liveSkill?.text ?? previousRow?.skillCommand ?? (mention && mentionText ? `/${string(mentionText.text).slice(1)}` : undefined);
      const content = inputs.map(input => input.type === 'text' ? { type: 'text', text: string(input.text) } : input.type === 'image' && typeof input.url === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,/.test(input.url) ? ({ type: 'image', mimeType: input.url.slice(5, input.url.indexOf(';')), data: input.url.slice(input.url.indexOf(',') + 1) } as const) : { type: 'raw', text: json(input) });
      if (skillCommand) {
        const images = content.filter((block): block is ImageContent => block.type === 'image');
        return { ...base, role: 'user', content: images.length ? skillContent(images) : liveSkill ? skillContent(liveSkill.images) : previousRow?.content ?? '', skillCommand };
      }
      return { ...base, role: 'user', content };
    }
    if (value.type === 'agentMessage' || value.type === 'plan') return { ...base, role: 'assistant', content: [{ type: 'text', text: string(value.text) }] };
    if (value.type === 'reasoning') return { ...base, role: 'assistant', content: [{ type: 'thinking', thinking: [...(Array.isArray(value.summary) ? value.summary : []), ...(Array.isArray(value.content) ? value.content : [])].filter(entry => typeof entry === 'string').join('\n\n'), thinkingComplete: completed }] };
    const status = string(value.status); const terminal = completed || ['completed', 'failed', 'declined'].includes(status);
    const imageGeneration = value.type === 'imageGeneration';
    let output: string;
    if (imageGeneration) {
      // The result field carries image bytes, not text output. Keep it in the
      // immutable native item for preview and logging, not in the output DOM.
      const { result: _imageBytes, ...details } = value;
      output = terminal ? json(details) : '';
    } else {
      output = value.type === 'commandExecution' ? string(value.aggregatedOutput) : value.type === 'fileChange' ? json(value.changes) : json(value.result ?? value.error ?? value);
    }
    const stopped = completed && (status === 'inProgress' || imageGeneration && status === 'in_progress');
    return { ...base, ...(stopped ? { uiPhase: 'stopped' as const } : {}), role: 'tool', toolCallId: identity, toolName: value.type, toolSource: { backend: 'codex', agent: 'codex' }, toolTitle: imageGeneration ? 'Generate image' : string(value.command) || (value.type === 'mcpToolCall' ? `${string(value.server)} · ${string(value.tool)}` : value.type),
      toolArguments: previousRow && previous && previous.command === value.command && previous.cwd === value.cwd && previous.arguments === value.arguments && previous.changes === value.changes
        ? previousRow.toolArguments : immutableSnapshot(value.type === 'commandExecution' ? { command: value.command, cwd: value.cwd } : value.arguments ?? value.changes ?? {}), toolNative: immutableSnapshot(value),
      output, hasStreamingOutput: !terminal && !!output, ...(terminal ? { resultOutput: output, toolStatus: 'result' as const } : { toolStatus: 'running' as const }), isError: status === 'failed' || status === 'declined' || typeof value.exitCode === 'number' && value.exitCode !== 0 || !!value.error || imageGeneration && !!value.failure || value.success === false };
  }
  private replace(row: DisplayMessage): void {
    const index = this.positions.get(row.key); const messages = this.state.messages.slice();
    if (index === undefined) { this.positions.set(row.key, messages.length); messages.push(row); } else messages[index] = row;
    this.state = { ...this.state, messages }; this.publish(index === undefined ? undefined : [row]);
  }
  private reindex(): void { this.positions = new Map(this.state.messages.map((row, index) => [row.key, index])); }
  private finishRows(stopped = this.ended): void {
    this.state = { ...this.state, messages: this.state.messages.map(row => row.streaming ? { ...row, streaming: false, ...(stopped || row.role === 'tool' && row.toolStatus !== 'result' ? { uiPhase: 'stopped' as const } : {}), ...(Array.isArray(row.content) ? { content: row.content.map(block => block.type === 'thinking' ? { ...block, thinkingComplete: true, ...(stopped ? { uiPhase: 'stopped' as const } : {}) } : block) } : {}), ...(row.role === 'tool' ? { hasStreamingOutput: false, toolStatus: 'result' as const, resultOutput: row.output } : {}) } : row) };
  }
  private response(): string | undefined { for (let i = this.state.messages.length - 1; i >= 0; i--) { const row = this.state.messages[i]; if (row.role === 'assistant' && Array.isArray(row.content)) { const text = row.content.map(block => block.text || '').join(''); if (text) return text; } } }
  private receipt(id: string, outcome: 'accepted' | 'rejected' | 'unknown', error?: string): void { this.ui.publish({ type: 'submissionReceipt', id, outcome, error }); }
  private publish(rows?: DisplayMessage[]): void {
    const olderHistory = this.ended || this.hydrating || !this.savedHistory?.hasOlder ? undefined : this.loadingOlder ? 'loading' : 'available';
    if (this.state.olderHistory !== olderHistory) this.state = { ...this.state, olderHistory };
    if (this.configurationSource !== this.configuration?.operations || this.commandSource !== this.commandQueue?.operations) {
      this.configurationSource = this.configuration?.operations; this.commandSource = this.commandQueue?.operations;
      this.state = { ...this.state, configurationOperations: [...(this.configurationSource ?? []), ...(this.commandSource ?? [])] };
    }
    const base = this.revision++; this.ui.publish({ type: 'snapshot', state: this.state, commands: this.commandCatalog(), transcript: { base, revision: this.revision, ...(rows ? { rows } : {}) } });
    this.ui.changed(); this.configuration?.update(); this.commandQueue?.update();
  }
  private capture(event: string, payload: unknown): void { if (this.ui.transcriptLog?.enabled) this.ui.transcriptLog.append({ source: { backend: 'codex', agent: 'codex' }, sessionId: this.client?.threadId || `connecting:${this.connectionId}`, connectionId: this.connectionId, event, payload }); }
}
