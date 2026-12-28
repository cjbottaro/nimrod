import { DEFAULT_IMAGE_INPUT, validateMessageImages, type SessionMessageInput } from '../session-message-input';
import { validImageContent, type ImageContent } from '../image-attachments';
import { commandCatalog, parseCommand, SessionCommandQueue, CommandUncertain, type SessionCommands } from '../session-commands';
import type { ConfigurationOperation } from '../session-configuration';
import type { TranscriptLogSink } from '../transcript-logs';
import { AcpClient, type AcpPermissionRequest, type AcpFormRequest, type AcpSessionUpdate } from './client';
import { AcpConnectionError, isRecord, type AcpPacket, type AcpRecord } from './connection';
import type { DisplayMessage, ContentBlock } from '../conversation-model';
import type { ConversationViewState, ConversationViewMessage } from '../conversation-view-host';
import { agentSlashCommands } from './view-policy';
import type { SlashCommand } from '../session-commands';
import { patchTool } from './tool-state';
import type { StatusAreaSnapshot } from '../status-area';
import { ConfigurationDeferred, ConfigurationSuperseded, SessionConfigurationController } from '../session-configuration';
import { pickConfiguration } from '../configuration-picker';
import { compactTokenCount, contextPercent, formatContextUsage, nonNegativeFinite } from '../usage-format';

export interface AcpSessionUi {
  performance?: import('../performance-diagnostics').PerformanceProbe;
  transcriptLog?: TranscriptLogSink;
  backend?: string;
  concurrentPromptSteering?: boolean;
  supportedCommandNames?: readonly string[];
  form?: AcpFormRequest;
  publish(message: ConversationViewMessage): void;
  changed(): void;
  notice(message: string): void;
  permission(request: AcpPermissionRequest, signal: AbortSignal): Promise<string | undefined>;
  disconnected(message: string): void;
  completed(failed: boolean, response?: string): void;
  identified?(sessionId: string): void;
  commandCompleted?(text: string): void;
}
export interface AcpOption { id: string; name: string; description?: string; category?: string; current: string; options: { value: string; name: string }[]; legacy?: 'model' | 'mode'; }
export interface AcpSessionState extends ConversationViewState { messages: DisplayMessage[]; busy: boolean; status: string; sessionName?: string; statusArea: StatusAreaSnapshot; }
const text = (value: unknown) => typeof value === 'string' ? value : '';
function stringify(value: unknown): string { return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? ''; }
function contentText(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value.map(item => {
    if (!isRecord(item)) return stringify(item);
    if (item.type === 'content' && isRecord(item.content)) return item.content.type === 'text' ? text(item.content.text) : stringify(item.content);
    if (item.type === 'diff') return `${text(item.path)}\n--- old\n${text(item.oldText)}\n+++ new\n${text(item.newText)}`;
    return stringify(item);
  }).join('\n');
}
/** ACP semantics -> shared presentation records, never synthetic Pi RPC events. */
export class AcpSession {
  readonly client: AcpClient;
  readonly configuration: SessionConfigurationController;
  readonly slashCommands: SessionCommands;
  private readonly commandQueue: SessionCommandQueue;
  private commandRunning = false;
  private configurationSource?: readonly ConfigurationOperation[];
  private commandSource?: readonly ConfigurationOperation[];
  state: AcpSessionState = { messages: [], busy: false, status: 'Connecting ACP…', sessionUnavailable: true,
    statusArea: { capabilities: { metrics: { label: 'ACP-reported context usage' }, information: true }, controlsLabel: 'ACP session configuration', controls: [] } };
  commands: SlashCommand[] = [];
  options: AcpOption[] = [];
  agent?: string;
  private revision = 0;
  private sequence = 0;
  private group?: { key: string; kind: string; messageId?: string };
  private echoes = new Map<string, { key: string; expected: string; seen: string; images: ImageContent[]; echoedImages: number; overlapped: boolean }>();
  private configuring = false;
  private ended = false;
  private tools = new Map<string, AcpRecord>();
  private captureConnectionId = crypto.randomUUID();

  constructor(send: (packet: AcpPacket) => void | Promise<void>, private ui: AcpSessionUi) {
    this.client = new AcpClient(async packet => {
      this.capture(typeof packet.method === 'string' ? `request.${packet.method}` : 'response', packet, this.client?.sessionId || '', '');
      return send(packet);
    }, {
      form: ui.form,
      created: configuration => {
        ui.identified?.(text(configuration.sessionId));
        this.configure(configuration); this.state = { ...this.state, sessionUnavailable: false, status: 'Idle' }; this.controls(); this.publish();
      },
      loaded: configuration => {
        this.finishMessages();
        this.configure(configuration); this.state = { ...this.state, sessionUnavailable: false, status: 'Idle' }; this.controls(); this.publish(undefined, true);
      },
      configured: configuration => { this.configure(configuration); this.publish([]); },
      selected: (kind, id) => { this.options = this.options.map(option => option.legacy === kind ? { ...option, current: id } : option); this.controls(); this.publish([]); },
      update: event => this.update(event),
      permission: (request, signal) => {
        // A request carries a ToolCallUpdate, often only an ID. Apply it through
        // the same retained-state owner as transcript updates before presenting.
        const toolCall = this.updateTool(request.toolCall);
        return ui.permission({ ...request, toolCall }, signal);
      },
      disconnected: error => {
        this.capture('connection.disconnected', { error: error.message }, this.client.sessionId || '', '');
        this.ended = true;
        this.commandQueue?.cancel(error.message);
        this.configuration?.dispose(error.message);
        this.finishMessages();
        this.state = { ...this.state, sessionUnavailable: true, busy: false, status: 'Disconnected', statusArea: { ...this.state.statusArea, quota: undefined } };
        this.publish(); ui.disconnected(error.message);
      },
    });
    this.configuration = new SessionConfigurationController({
      capabilities: () => this.options.filter(option => option.options.length > 0).map(option => ({ id: this.configurationId(option), label: option.name,
        availability: this.ended || this.state.sessionUnavailable ? 'unavailable' as const : this.canSubmit ? 'ready' as const : 'deferred' as const,
        ...(option.category === 'thought_level' && this.controlOption('model') ? { dependsOn: ['model'] } : {}) })),
      get: id => this.options.find(option => this.configurationId(option) === id)?.current,
      choices: async (id, desired) => {
        const option = this.options.find(option => this.configurationId(option) === id);
        if (!option) throw new Error('This ACP option is no longer available.');
        if (id === 'effort' && desired.model && desired.model !== this.controlOption('model')?.current) throw new Error('Wait for the pending ACP model change before choosing its thinking level.');
        return option.options.map(item => ({ value: item.value, label: item.name }));
      },
      apply: async (id, value, current, dispatched) => {
        if (!this.canSubmit) throw new ConfigurationDeferred();
        const option = this.options.find(option => this.configurationId(option) === id);
        if (!option || !option.options.some(item => item.value === value)) throw new Error('This ACP choice is no longer available.');
        if (!current()) throw new ConfigurationSuperseded();
        await this.applyOption(option, value, dispatched);
      },
    }, () => this.publish([]), message => this.ui.notice(`Configuration change failed: ${message}`));
    this.commandQueue = new SessionCommandQueue(
      () => this.canSubmit && !this.configuration.operations.some(operation => operation.phase === 'queued' || operation.phase === 'applying'),
      async (_id, text, signal, dispatched) => {
        const invalid = this.validateCommand(text); if (invalid) throw new Error(invalid);
        if (signal.aborted) return false;
        this.commandRunning = true;
        this.state = { ...this.state, busy: true, status: 'Working…' }; this.publish([]);
        try {
          dispatched(); const reason = await this.client.prompt(text);
          if (reason === 'refusal') throw new Error('The ACP agent refused this command.');
          if (reason === 'cancelled') throw new CommandUncertain('The ACP command was cancelled after dispatch; its effects were not confirmed.');
          this.commandQueue.output('The ACP command turn finished. Command effects remain agent-owned.');
          this.ui.commandCompleted?.(text);
        } catch (error) { if (error instanceof AcpConnectionError) throw new CommandUncertain(String(error)); throw error; }
        finally {
          this.commandRunning = false; this.finishMessages();
          this.state = { ...this.state, busy: false, status: this.ended ? 'Disconnected' : 'Idle' }; this.controls(); this.publish();
        }
      }, () => this.publish([]), 'ACP');
    const session = this;
    this.slashCommands = {
      catalog: commandCatalog(() => this.ended || this.state.sessionUnavailable ? [] : this.commands),
      validate: text => this.validateCommand(text),
      invoke: ({ id, text, images }) => {
        if (images?.length) return Promise.reject(new Error('ACP does not identify invocable skills. Send images with a message.'));
        const invalid = this.validateCommand(text); if (invalid) return Promise.reject(new Error(invalid));
        return this.commandQueue.enqueue(id, text, this.state.messages.at(-1)?.key ?? null);
      },
      get operations() { return session.commandQueue.operations; },
      cancel: key => this.commandQueue.cancel(undefined, key),
    };
  }
  private validateCommand(value: string): string | undefined {
    if (!this.canSubmit) return 'This ACP session is not idle. Your draft was kept.';
    const invocation = parseCommand(value);
    if (!invocation || !this.slashCommands.catalog().commands.some(command => command.name === invocation.name)) return 'This slash command is not supported in this ACP session. Nothing was invoked; your draft was kept.';
    if (this.ui.backend === 'antigravity' && invocation.name === 'usage' && value.trim() !== '/usage') return '/usage does not take arguments. Your draft was kept.';
  }
  private configurationId(option: AcpOption): string {
    return option.category === 'model' ? 'model' : option.category === 'thought_level' ? 'effort' : option.category === 'mode' ? 'mode' : `option:${option.id}`;
  }
  get canSubmit(): boolean { return !this.commandRunning && !this.state.busy && !this.configuring && !this.ended && this.client.phase === 'idle'; }
  supports(kind: 'model' | 'thinking'): boolean { return this.options.some(option => option.category === (kind === 'model' ? 'model' : 'thought_level')); }
  private get canSteer(): boolean {
    return this.ui.concurrentPromptSteering === true && !this.commandRunning && this.echoes.size > 0 && this.client.steerable;
  }
  validatePrompt(value: string): string | undefined {
    if (!this.canSubmit && !(this.canSteer && value.trim() && !value.trimStart().startsWith('/'))) return 'This ACP session is not idle. Your draft was kept.';
    if (value.trimStart().startsWith('/')) return this.validateCommand(value);
  }
  receive(packet: unknown): void {
    if (isRecord(packet) && packet.method !== 'session/update') {
      const params = isRecord(packet.params) ? packet.params : {};
      const tool = isRecord(params.toolCall) ? params.toolCall : {};
      this.capture(`${this.client.phase === 'loading' ? 'history.' : ''}${text(packet.method) || 'response'}`,
        packet, text(params.sessionId) || this.client.sessionId || '', text(tool.toolCallId));
    }
    this.client.receive(packet);
  }
  disconnect(reason?: unknown): void { this.client.disconnect(reason); }
  async initialize(cwd: string, sessionId?: string, beforeNew?: () => void): Promise<void> {
    await this.deadline(this.client.initialize());
    const info = this.client.initialization?.agentInfo;
    this.agent = isRecord(info) ? text(info.name) || undefined : undefined;
    if (sessionId !== undefined) { this.state = { ...this.state, status: 'Loading saved ACP session…' }; this.publish([]); }
    if (sessionId === undefined) { beforeNew?.(); await this.deadline(this.client.newSession(cwd)); }
    else {
      const replay = this.ui.performance?.start?.();
      await this.deadline(this.client.loadSession(cwd, sessionId));
      replay?.('acp-history-replay', this.state.messages.length);
    }
  }
  private async deadline<T>(task: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => {
      const error = new AcpConnectionError('ACP startup/configuration timed out. Nothing was retried.');
      this.disconnect(error); reject(error);
    }, 20_000); });
    try { return await Promise.race([task, timeout]); } finally { clearTimeout(timer); }
  }
  readonly messageInput: SessionMessageInput = {
    capabilities: () => this.client.supportsImages && !this.ended && !this.state.sessionUnavailable
      ? { images: DEFAULT_IMAGE_INPUT, imageSteering: false }
      : { imageUnavailableReason: 'The connected ACP agent has not advertised image input.' },
    submit: ({ images, ...message }) => this.handle({ ...message, ...(images?.length ? { images } : {}), type: 'prompt' }),
  };

  async handle(message: AcpRecord): Promise<void> {
    this.capture('ui.action', message, this.client.sessionId || '', '');
    if (message.type === 'stop') { this.commandQueue.cancel(); this.client.cancel(); return; }
    if (message.type === 'renderError') { this.ui.notice(text(message.error)); return; }
    if (message.type !== 'prompt') return;
    const value = text(message.text), id = text(message.id);
    const invalid = this.validatePrompt(value);
    const steer = message.mode === 'steer';
    let images: ImageContent[];
    try { images = validateMessageImages(message.images, this.messageInput.capabilities()); }
    catch (error) { this.receipt(id, 'rejected', String(error)); return; }
    if (images.length && (steer || this.state.busy)) {
      this.receipt(id, 'rejected', 'Send images when the ACP agent is idle. Nothing was sent.'); return;
    }
    if (invalid || (!value.trim() && !images.length) || (images.length && value.trimStart().startsWith('/'))
      || message.mode === 'followUp' || (steer ? !this.canSteer : !this.canSubmit)) {
      this.receipt(id, 'rejected', invalid || 'This message cannot be delivered in the current turn. Nothing was sent.'); return;
    }
    this.finishMessageGroup();
    const key = `acp:user:${++this.sequence}`;
    if (steer) for (const echo of this.echoes.values()) echo.overlapped = true;
    this.echoes.set(key, { key, expected: value, seen: '', images, echoedImages: 0, overlapped: steer });
    this.ui.publish({ type: 'submissionMessage', id, key });
    const content = images.length ? [{ type: 'text', text: value }, ...images] : value;
    this.state = { ...this.state, messages: [...this.state.messages, { key, role: 'user', content }], busy: true, status: 'Working…' };
    this.controls(); this.publish();
    try {
      const reason = await this.client.prompt(value, images, steer);
      this.echoes.delete(key);
      if (this.ended) return;
      this.receipt(id, 'accepted');
      if (this.echoes.size) return; // A prior prompt ending does not finish the steered turn.
      this.finishMessages();
      this.state = { ...this.state, busy: false, status: reason === 'cancelled' ? 'Stopped' : 'Idle' };
      this.controls(); this.publish();
      // This is turn completion, not acceptance acknowledgement. Local Send
      // effects and user preview correlation already happened before dispatch.
      if (reason !== 'cancelled') this.ui.completed(reason === 'refusal', this.responseText());
    } catch (error) {
      const unknown = error instanceof AcpConnectionError;
      this.receipt(id, unknown ? 'unknown' : 'rejected', error instanceof Error ? error.message : String(error));
      this.echoes.delete(key);
      if (this.echoes.size) return;
      this.finishMessages();
      this.state = { ...this.state, busy: false, status: this.ended ? 'Disconnected' : 'Idle' };
      this.controls(); this.publish();
      if (!unknown) this.ui.completed(true);
    }
  }
  setQuota(quota: StatusAreaSnapshot['quota']): void {
    if (this.ended || this.state.sessionUnavailable || this.state.statusArea.quota === quota) return;
    this.state = { ...this.state, statusArea: { ...this.state.statusArea, quota } };
    this.publish([]);
  }
  async selectOption(option: AcpOption, choose: Parameters<typeof pickConfiguration>[2], valid?: () => boolean): Promise<void> {
    await pickConfiguration(this.configuration, this.configurationId(option), choose, valid);
  }
  private async applyOption(option: AcpOption, value: string, dispatched: () => void = () => {}): Promise<void> {
    if (this.ended || this.state.sessionUnavailable) throw new Error('ACP configuration is unavailable.');
    if (!this.canSubmit) throw new ConfigurationDeferred();
    this.configuring = true;
    this.controls(); this.publish([]);
    try {
      dispatched();
      if (option.legacy === 'model') await this.deadline(this.client.setModel(value));
      else if (option.legacy === 'mode') await this.deadline(this.client.setMode(value));
      else await this.deadline(this.client.setConfigOption(option.id, value));
    } finally {
      this.configuring = false;
      this.controls(); this.publish([]);
    }
  }
  private receipt(id: string, outcome: 'accepted' | 'rejected' | 'unknown', error?: string): void { this.ui.publish({ type: 'submissionReceipt', id, outcome, error }); }
  private publish(rows?: DisplayMessage[], retainedHistory?: true): void {
    // Replay is ordered protocol reduction, not a live Transcript paint. Its
    // completion publishes the first usable suffix without replaying UI effects.
    if (this.client.phase === 'loading') return;
    if (this.configurationSource !== this.configuration?.operations || this.commandSource !== this.commandQueue?.operations) {
      this.configurationSource = this.configuration?.operations; this.commandSource = this.commandQueue?.operations;
      const operations = [...(this.configurationSource ?? []), ...(this.commandSource ?? [])];
      this.capture('ui.configuration', { operations }, this.client.sessionId || '', '');
      this.state = { ...this.state, configurationOperations: operations };
    }
    const base = this.revision++;
    this.ui.publish({ type: 'snapshot', retainedHistory, state: this.state, commands: this.commands, transcript: { base, revision: this.revision, ...(rows ? { rows } : {}) } });
    this.ui.changed();
    this.configuration?.update(); this.commandQueue?.update();
  }
  private replace(key: string, next: DisplayMessage): void {
    const index = this.state.messages.findIndex(message => message.key === key);
    const messages = this.state.messages.slice();
    if (index < 0) messages.push(next); else messages[index] = next;
    this.state = { ...this.state, messages };
    // New rows need full ordering; existing rows use the engine's dirty-row path.
    this.publish(index < 0 ? undefined : [next]);
  }
  private update({ update }: AcpSessionUpdate): void {
    const kind = update.sessionUpdate;
    this.capture(`${this.client.phase === 'loading' ? 'history.' : ''}${kind}`, update, this.client.sessionId || '', text(update.toolCallId));
    if (['agent_message_chunk', 'agent_thought_chunk', 'user_message_chunk'].includes(kind)) {
      if (!isRecord(update.content)) throw new Error('Invalid ACP message content');
      const content = update.content;
      if (kind === 'user_message_chunk' && this.echoes.size) {
        const owners = [...this.echoes.values()];
        if (content.type === 'text') {
          const delta = text(content.text);
          const matches = owners.filter(e => e.expected.startsWith(e.seen + delta));
          const echo = owners.length === 1 && !owners[0].overlapped ? owners[0] : matches.length === 1 ? matches[0] : undefined;
          if (echo) {
            echo.seen += delta;
            if (!echo.expected.startsWith(echo.seen)) this.replace(echo.key, { key: echo.key, role: 'user',
              content: echo.images.length ? [{ type: 'text', text: echo.seen }, ...echo.images] : echo.seen });
            return;
          }
        } else if (content.type === 'image') {
          const matches = owners.filter(e => { const image = e.images[e.echoedImages]; return image && image.mimeType === content.mimeType && image.data === content.data; });
          if (matches.length === 1) { matches[0].echoedImages++; return; }
        }
      }
      const groupKind = `${kind}:${text(content.type)}`;
      const messageId = text(update.messageId) || undefined;
      // Text arrives as deltas. Rich content is a sequence of complete blocks,
      // not successive replacements for a block sharing the same content type.
      if (content.type !== 'text' || !this.group || this.group.kind !== groupKind || this.group.messageId !== messageId) {
        this.finishMessageGroup();
        this.group = { key: `acp:message:${++this.sequence}`, kind: groupKind, messageId };
      }
      const key = this.group.key;
      const previous = this.state.messages.find(message => message.key === key);
      const thought = kind === 'agent_thought_chunk';
      if (content.type === 'text') {
        const old = Array.isArray(previous?.content) ? previous.content[0] : undefined;
        const value = (thought ? old?.thinking : old?.text) || '';
        const block: ContentBlock = thought ? { type: 'thinking', thinking: value + text(content.text), thinkingComplete: !this.state.busy } : { type: 'text', text: value + text(content.text) };
        this.replace(key, { key, role: kind === 'user_message_chunk' ? 'user' : 'assistant', content: [block] });
      } else if (content.type === 'image') {
        const block = validImageContent(content) ? { type: 'image', data: content.data, mimeType: content.mimeType } : { type: 'raw', text: '[Image unavailable]' };
        this.replace(key, { key, role: kind === 'user_message_chunk' ? 'user' : 'assistant', content: [block] });
      } else this.replace(key, { key, role: kind === 'user_message_chunk' ? 'user' : 'assistant', content: [{ type: 'raw', text: stringify(content) }] });
      return;
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      this.updateTool(update);
      return;
    }
    if (kind === 'available_commands_update') {
      if (!Array.isArray(update.availableCommands)) throw new Error('Invalid ACP command list');
      // ACP does not distinguish an invocable skill from another command here.
      this.commands = agentSlashCommands(update.availableCommands)
        .filter(command => this.ui.supportedCommandNames?.includes(command.name));
    } else if (kind === 'config_option_update') this.configure({ configOptions: update.configOptions });
    else if (kind === 'current_mode_update') { this.options = this.options.map(option => option.legacy === 'mode' || option.category === 'mode' ? { ...option, current: text(update.currentModeId) } : option); this.controls(); }
    else if (kind === 'session_info_update' && typeof update.title === 'string') this.state = { ...this.state, sessionName: update.title };
    else if (kind === 'plan') this.state = { ...this.state, statusArea: { ...this.state.statusArea, information: Array.isArray(update.entries) ? update.entries.filter(isRecord).map(entry => ({ label: 'plan', text: `${text(entry.status)} · ${text(entry.content)}` })) : [] } };
    else if (kind === 'usage_update') {
      const percent = contextPercent(update.used, update.size);
      const usage = percent !== undefined && typeof update.size === 'number'
        ? formatContextUsage(percent, compactTokenCount(update.size)) : undefined;
      const cost = isRecord(update.cost) && nonNegativeFinite(update.cost.amount) &&
        typeof update.cost.currency === 'string' && /^[A-Z]{3}$/.test(update.cost.currency) ? update.cost : undefined;
      const price = cost && typeof cost.amount === 'number' ? (cost.currency === 'USD'
        ? `$${cost.amount.toFixed(3)}` : `${cost.amount} ${cost.currency}`) : undefined;
      const metrics = [price, usage].filter(Boolean).join(' · ');
      const metricsTitle = [cost && `Reported session cost: ${cost.amount} ${cost.currency}`,
        usage && `Context: ${update.used} / ${update.size} tokens`].filter(Boolean).join('\n');
      if (metrics !== this.state.statusArea.metrics || metricsTitle !== this.state.statusArea.metricsTitle)
        this.state = { ...this.state, statusArea: { ...this.state.statusArea, metrics, metricsTitle } };
    }
    this.publish([]);
  }
  private capture(event: string, payload: unknown, sessionId: string, toolCallId: string): void {
    if (!this.ui.transcriptLog?.enabled) return;
    const info = this.client.initialization?.agentInfo;
    this.ui.transcriptLog?.append({ source: { backend: this.ui.backend ?? 'acp', agent: this.agent || 'unknown',
      ...(isRecord(info) && typeof info.version === 'string' ? { version: info.version } : {}) }, sessionId: sessionId || `connecting:${this.captureConnectionId}`, connectionId: this.captureConnectionId, toolCallId: toolCallId || undefined, event, payload });
  }
  private updateTool(update: AcpRecord): AcpRecord {
    if (typeof update.toolCallId !== 'string' || !update.toolCallId) throw new Error('Invalid ACP tool identity');
    const previous = this.tools.get(update.toolCallId);
    // A new transcript row ends the current stream. A patch to an earlier
    // invocation (including a late result or permission refresh) doesn't.
    if (!previous) this.finishMessageGroup();
    const key = `acp:tool:${update.toolCallId}`;
    const native = patchTool(previous, update);
    this.tools.set(update.toolCallId, native);
    const status = text(native.status);
    const terminal = status === 'completed' || status === 'failed';
    const output = contentText(native.content) || (native.rawOutput === undefined ? '' : stringify(native.rawOutput));
    this.replace(key, { key, role: 'tool', toolCallId: update.toolCallId,
      toolName: text(native.name) || undefined, toolKind: text(native.kind) || 'other', toolTitle: text(native.title) || 'Tool',
      toolSource: { backend: this.ui.backend ?? 'acp', protocol: 'acp', ...(this.agent ? { agent: this.agent } : {}) }, toolNative: native,
      toolArguments: native.rawInput, output, hasStreamingOutput: !terminal && !!output,
      ...(terminal ? { resultOutput: output, toolStatus: 'result' as const } : status === 'in_progress' ? { toolStatus: 'running' as const } : {}), isError: status === 'failed' });
    return native;
  }
  private configure(value: AcpRecord): void {
    if (Array.isArray(value.configOptions)) {
      this.options = value.configOptions.filter(isRecord).flatMap(option => {
        if (option.type !== 'select' || typeof option.id !== 'string' || typeof option.name !== 'string' || typeof option.currentValue !== 'string' || !Array.isArray(option.options)) return [];
        const available = option.options.filter(isRecord).flatMap(item => Array.isArray(item.options) ? item.options.filter(isRecord) : [item]).filter(item => typeof item.value === 'string' && typeof item.name === 'string').map(item => ({ value: text(item.value), name: text(item.name) }));
        return [{ id: option.id, name: option.name, description: text(option.description) || undefined, category: text(option.category), current: option.currentValue, options: available }];
      });
    } else if (!this.options.length) {
      if (isRecord(value.models) && Array.isArray(value.models.availableModels)) this.options.push({ id: 'model', name: 'Model', category: 'model', legacy: 'model', current: text(value.models.currentModelId), options: value.models.availableModels.filter(isRecord).map(model => ({ value: text(model.modelId), name: text(model.name) })) });
      if (isRecord(value.modes) && Array.isArray(value.modes.availableModes)) this.options.push({ id: 'mode', name: 'Mode', category: 'mode', legacy: 'mode', current: text(value.modes.currentModeId), options: value.modes.availableModes.filter(isRecord).map(mode => ({ value: text(mode.id), name: text(mode.name) })) });
    }
    this.controls();
  }
  controlOption(id: string): AcpOption | undefined {
    const category = ({ model: 'model', thinking: 'thought_level', mode: 'mode' } as Record<string, string>)[id];
    return category ? this.options.find(option => option.category === category) : undefined;
  }
  private controls(): void {
    // Controls accept deferred intent during work/configuration. Their displayed
    // values remain authoritative; progress belongs only to the transcript.
    this.state = { ...this.state, statusArea: { ...this.state.statusArea, controls: ['model', 'thinking', 'mode'].flatMap(id => {
      const option = this.controlOption(id);
      if (!option || !option.current.trim()) return [];
      const label = option.options.find(value => value.value === option.current)?.name || option.current;
      return [{ id, label, title: `${option.options.length ? 'Select ' : ''}${option.name}: ${label}${option.description ? ` — ${option.description}` : ''}`, disabled: this.state.sessionUnavailable === true || this.ended, ...(option.options.length ? {} : { readOnly: true }) }];
    }) } };
  }
  /** Called before a new row or terminal snapshot, so both changes paint together. */
  private finishMessageGroup(): void {
    const group = this.group;
    this.group = undefined;
    if (group?.kind !== 'agent_thought_chunk:text') return;
    const messages = this.state.messages;
    const index = messages.findIndex(message => message.key === group.key);
    const row = messages[index];
    const block = Array.isArray(row?.content) ? row.content[0] : undefined;
    if (block?.type !== 'thinking' || block.thinkingComplete !== false) return;
    const next = messages.slice();
    next[index] = { ...row, content: [{ ...block, thinkingComplete: true }] };
    this.state = { ...this.state, messages: next };
  }
  private finishMessages(): void {
    this.finishMessageGroup();
    this.state = { ...this.state, messages: this.state.messages.map(message => message.role === 'tool' && message.toolStatus !== 'result'
      ? { ...message, uiPhase: 'stopped' as const } : message) };
  }
  private responseText(): string | undefined {
    return this.state.messages.filter(message => message.role === 'assistant').slice(-1).flatMap(message => Array.isArray(message.content) ? message.content.map(block => block.text || '') : [text(message.content)]).join('') || undefined;
  }
}
