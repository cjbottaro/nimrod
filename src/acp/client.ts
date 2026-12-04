import type { ImageContent } from '../image-attachments';
import packageInfo from '../../package.json';
import { AcpConnection, AcpResponseError, isRecord, type AcpPacket, type AcpRecord } from './connection';

export type AcpClientPhase = 'fresh' | 'initializing' | 'ready' | 'creating' | 'loading' | 'idle' | 'working' | 'disconnected';
export interface AcpSessionUpdate { sessionId: string; update: AcpRecord & { sessionUpdate: string }; }
export interface AcpSavedSession { sessionId: string; cwd: string; title?: string; updatedAt?: string; }
export interface AcpSessionPage { sessions: AcpSavedSession[]; nextCursor?: string; }
export interface AcpPermissionOption { optionId: string; name: string; kind: string; }
export interface AcpPermissionRequest {
  sessionId: string;
  toolCall: AcpRecord;
  options: readonly AcpPermissionOption[];
}
export interface AcpFormReply { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown>; }
export type AcpFormRequest = (params: AcpRecord, signal: AbortSignal) => Promise<AcpFormReply>;
export interface AcpClientHooks {
  form?: AcpFormRequest;
  created?(configuration: AcpRecord): void;
  loaded?(configuration: AcpRecord): void;
  configured?(configuration: AcpRecord): void;
  selected?(kind: 'model' | 'mode', id: string): void;
  /** Synchronous ordered delivery, not a coalesced paint callback. */
  update?(event: AcpSessionUpdate): void;
  /** Called synchronously in receive order so tool patches precede later records.
   * Return a promise for an offered optionId or undefined to cancel; never default to approval. */
  permission?(request: AcpPermissionRequest, signal: AbortSignal): Promise<string | undefined>;
  disconnected?(error: Error): void;
}

const cancelled = () => ({ outcome: { outcome: 'cancelled' } });
const permissionKinds = new Set(['allow_once', 'allow_always', 'reject_once', 'reject_always']);
const stopReasons = new Set(['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled']);

/**
 * ACP v1 subset: one new or loaded session per connection, text prompts, updates,
 * cancellation and permission responses. No native launch or transcript adapter.
 * No generic Pi session interface, history emulation, implicit queue or retries.
 */
export class AcpClient {
  private connection: AcpConnection;
  private currentPhase: AcpClientPhase = 'fresh';
  private currentSession?: string;
  private initialized?: AcpRecord;
  private created?: AcpRecord;
  private earlyUpdates: AcpSessionUpdate[] = [];
  private earlyBytes = 0;
  private turn?: AbortController;
  private prompts = new Set<symbol>();
  private decisions = 0;

  constructor(send: (packet: AcpPacket) => void | Promise<void>, private hooks: AcpClientHooks = {}) {
    this.connection = new AcpConnection(send, {
      notification: (method, params) => this.notification(method, params),
      request: (method, params, signal) => this.agentRequest(method, params, signal),
      disconnected: error => {
        this.currentPhase = 'disconnected';
        this.turn?.abort(); this.prompts.clear();
        this.earlyUpdates = []; this.earlyBytes = 0;
        hooks.disconnected?.(error);
      },
    });
  }

  get phase(): AcpClientPhase { return this.currentPhase; }
  get sessionId(): string | undefined { return this.currentSession; }
  /** Preserves agent-specific capabilities/configuration without claiming support. */
  get initialization(): AcpRecord | undefined { return this.initialized; }
  get sessionConfiguration(): AcpRecord | undefined { return this.created; }
  get supportsSessionListing(): boolean {
    const capabilities = this.initialized?.agentCapabilities;
    const sessions = isRecord(capabilities) ? capabilities.sessionCapabilities : undefined;
    return isRecord(capabilities) && capabilities.loadSession === true && isRecord(sessions) && isRecord(sessions.list);
  }

  receive(packet: unknown): void { this.connection.receive(packet); }
  disconnect(reason?: unknown): void { this.connection.disconnect(reason); }

  async initialize(): Promise<void> {
    this.requirePhase('fresh');
    this.currentPhase = 'initializing';
    try {
      await this.connection.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: this.hooks.form ? { elicitation: { form: {} } } : {},
        clientInfo: { name: 'nimrod', title: 'Nimrod', version: packageInfo.version },
      }, value => {
        if (!isRecord(value) || value.protocolVersion !== 1 || !isRecord(value.agentCapabilities))
          throw new Error('Unsupported or invalid ACP initialization response');
        this.initialized = value;
        this.currentPhase = 'ready';
      });
    } catch (error) {
      this.disconnect(error);
      throw error;
    }
  }

  /** The native host validates the canonical, absolute project cwd. */
  async newSession(cwd: string): Promise<string> {
    this.requirePhase('ready');
    if (!cwd.trim()) throw new Error('ACP session requires a project directory');
    this.currentPhase = 'creating';
    try {
      await this.connection.request('session/new', { cwd, mcpServers: [] }, value => {
        if (!isRecord(value) || typeof value.sessionId !== 'string' || !value.sessionId.trim())
          throw new Error('Invalid ACP session identity');
        const id = value.sessionId;
        if (this.earlyUpdates.some(event => event.sessionId !== id)) throw new Error('ACP session identity mismatch');
        this.currentSession = id;
        this.created = value;
        this.currentPhase = 'idle';
        const updates = this.earlyUpdates;
        this.earlyUpdates = []; this.earlyBytes = 0;
        for (const update of updates) this.hooks.update?.(update);
        this.hooks.created?.(value);
      });
      return this.currentSession!;
    } catch (error) {
      // No implicit replacement session after failed/uncertain creation.
      this.disconnect(error);
      throw error;
    }
  }

  async loadSession(cwd: string, sessionId: string): Promise<void> {
    this.requirePhase('ready');
    if (!cwd.trim() || !sessionId.trim()) throw new Error('ACP loading requires a project directory and session ID');
    const capabilities = this.initialized?.agentCapabilities;
    if (!isRecord(capabilities) || capabilities.loadSession !== true)
      throw new Error('This ACP agent does not support loading saved sessions. Nothing was created or sent.');
    // Identity is already known. Replay can exceed the small pre-new buffer and
    // must be reduced synchronously as it arrives, before the load response.
    this.currentSession = sessionId;
    this.currentPhase = 'loading';
    try {
      await this.connection.request('session/load', { cwd, sessionId, mcpServers: [] }, value => {
        if (!isRecord(value) || (value.sessionId !== undefined && value.sessionId !== sessionId))
          throw new Error('Invalid ACP loaded session identity');
        this.created = value;
        this.currentPhase = 'idle';
        this.hooks.loaded?.(value);
      });
    } catch (error) {
      this.disconnect(error);
      throw error;
    }
  }

  /** Discovery runs on an initialized connection without creating/loading a session. */
  async listSessions(cwd: string, cursor?: string): Promise<AcpSessionPage> {
    this.requirePhase('ready');
    if (!cwd.trim()) throw new Error('ACP history requires a project directory');
    if (cursor !== undefined && !cursor) throw new Error('ACP history requires a nonempty pagination cursor');
    if (!this.supportsSessionListing)
      throw new Error('This ACP agent does not advertise saved-session listing and loading. Use an agent version that supports both.');
    let page: AcpSessionPage | undefined;
    await this.connection.request('session/list', { cwd, ...(cursor === undefined ? {} : { cursor }) }, value => {
      if (!isRecord(value) || !Array.isArray(value.sessions)
        || (value.nextCursor !== undefined && value.nextCursor !== null && (typeof value.nextCursor !== 'string' || !value.nextCursor)))
        throw new Error('Invalid ACP session list response');
      const sessions = value.sessions.map(entry => {
        if (!isRecord(entry) || typeof entry.sessionId !== 'string' || !entry.sessionId.trim()
          || typeof entry.cwd !== 'string' || !entry.cwd.trim()
          || (entry.title !== undefined && entry.title !== null && typeof entry.title !== 'string')
          || (entry.updatedAt !== undefined && entry.updatedAt !== null && (typeof entry.updatedAt !== 'string' || !Number.isFinite(Date.parse(entry.updatedAt)))))
          throw new Error('Invalid ACP saved session');
        return {
          sessionId: entry.sessionId, cwd: entry.cwd,
          title: typeof entry.title === 'string' ? entry.title : undefined,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : undefined,
        };
      });
      page = { sessions, nextCursor: typeof value.nextCursor === 'string' ? value.nextCursor : undefined };
    });
    if (!page) throw new Error('ACP session list response was not applied');
    return page;
  }

  get supportsImages(): boolean {
    const caps = this.initialized?.agentCapabilities;
    return isRecord(caps) && isRecord(caps.promptCapabilities) && caps.promptCapabilities.image === true;
  }
  get steerable(): boolean {
    return this.currentPhase === 'working' && !!this.turn && !this.turn.signal.aborted && this.prompts.size === 1 && !this.decisions;
  }
  // Concurrent session/prompt is Antigravity steering semantics, not generic ACP.
  async prompt(text: string, images: readonly ImageContent[] = [], steer = false): Promise<string> {
    if (steer) {
      if (!this.steerable || images.length) throw new Error('The active ACP turn cannot accept steering.');
    } else this.requirePhase('idle');
    if (!text.trim() && !images.length) throw new Error('ACP prompt is empty');
    if (images.length && !this.supportsImages) throw new Error('This ACP agent did not advertise image input.');
    this.currentPhase = 'working';
    const turn = this.turn ??= new AbortController();
    const request = Symbol(); this.prompts.add(request);
    let stopReason = '';
    try {
      // ACP replies when the turn ENDS. No Pi-style acceptance timeout.
      await this.connection.request('session/prompt', {
        sessionId: this.currentSession,
        prompt: [...(text ? [{ type: 'text', text }] : []), ...images],
      }, value => {
        if (!isRecord(value) || typeof value.stopReason !== 'string' || !stopReasons.has(value.stopReason))
          throw new Error('Invalid ACP prompt completion');
        stopReason = value.stopReason;
        this.finishTurn(turn, request);
      });
      return stopReason;
    } catch (error) {
      // Explicit RPC rejection and connection uncertainty stay distinguishable.
      // Both retire this local turn; neither retries or restores a draft.
      this.finishTurn(turn, request);
      throw error;
    }
  }

  async setConfigOption(configId: string, value: string): Promise<unknown> {
    this.requirePhase('idle');
    return this.connection.request('session/set_config_option', { sessionId: this.currentSession, configId, value }, result => {
      if (!isRecord(result) || !Array.isArray(result.configOptions)) throw new Error('Invalid ACP configuration response');
      this.created = { ...this.created, configOptions: result.configOptions };
      this.hooks.configured?.(this.created);
    });
  }

  async setMode(modeId: string): Promise<unknown> {
    this.requirePhase('idle');
    return this.connection.request('session/set_mode', { sessionId: this.currentSession, modeId }, result => {
      if (!isRecord(result)) throw new Error('Invalid ACP mode response');
      this.hooks.selected?.('mode', modeId);
    });
  }

  async setModel(modelId: string): Promise<unknown> {
    this.requirePhase('idle');
    return this.connection.request('session/set_model', { sessionId: this.currentSession, modelId }, result => {
      if (!isRecord(result)) throw new Error('Invalid ACP model response');
      this.hooks.selected?.('model', modelId);
    });
  }

  cancel(): void {
    if (this.currentPhase !== 'working' || !this.turn || this.turn.signal.aborted) return;
    // Cancels pending permission choices immediately, but stays working until
    // the authoritative prompt response (or a connection failure) arrives.
    this.turn.abort();
    this.connection.notify('session/cancel', { sessionId: this.currentSession });
  }

  private requirePhase(phase: AcpClientPhase): void {
    if (this.currentPhase !== phase) throw new Error(`ACP operation unavailable while ${this.currentPhase}`);
  }

  private finishTurn(turn: AbortController, request: symbol): void {
    if (!this.prompts.delete(request) || this.turn !== turn || this.prompts.size) return;
    turn.abort();
    this.turn = undefined;
    if (this.currentPhase !== 'disconnected') this.currentPhase = 'idle';
  }

  private notification(method: string, params: unknown): void {
    if (method !== 'session/update') return; // Unknown extension notifications are optional.
    if (!isRecord(params) || typeof params.sessionId !== 'string' || !isRecord(params.update)
      || typeof params.update.sessionUpdate !== 'string') throw new Error('Invalid ACP session update');
    const event: AcpSessionUpdate = {
      sessionId: params.sessionId,
      update: params.update as AcpSessionUpdate['update'],
    };
    if (this.currentPhase === 'creating') {
      // Some agents advertise commands before returning session/new. Bound the
      // buffer; overflow fails the connection rather than silently losing data.
      this.earlyBytes += new TextEncoder().encode(JSON.stringify(event)).length;
      if (this.earlyUpdates.length >= 128 || this.earlyBytes > 16 * 1024 * 1024) throw new Error('Too many ACP updates before session identity');
      this.earlyUpdates.push(event);
    } else {
      if (!this.currentSession || event.sessionId !== this.currentSession) throw new Error('ACP session identity mismatch');
      this.hooks.update?.(event);
    }
  }

  private agentRequest(method: string, params: unknown, signal: AbortSignal): Promise<unknown> | unknown {
    if (method === 'elicitation/create' && this.hooks.form) {
      if (!isRecord(params) || params.mode !== 'form' || params.sessionId !== this.currentSession ||
          typeof params.message !== 'string' || !isRecord(params.requestedSchema))
        throw new AcpResponseError(-32602, 'Unsupported ACP form or scope');
      const turn = this.turn;
      if (!turn || turn.signal.aborted || signal.aborted) return { action: 'cancel' };
      return this.decision<AcpFormReply>(turn.signal, signal, { action: 'cancel' }, life => this.hooks.form!(params, life));
    }
    if (method !== 'session/request_permission') throw new AcpResponseError(-32601, 'Method not found');
    if (!isRecord(params) || typeof params.sessionId !== 'string' || !isRecord(params.toolCall)
      || typeof params.toolCall.toolCallId !== 'string' || !Array.isArray(params.options) || !params.options.length)
      throw new AcpResponseError(-32602, 'Invalid permission request');
    const options: AcpPermissionOption[] = [];
    for (const option of params.options) {
      if (!isRecord(option) || typeof option.optionId !== 'string' || !option.optionId
        || typeof option.name !== 'string' || typeof option.kind !== 'string' || !permissionKinds.has(option.kind)
        || options.some(previous => previous.optionId === option.optionId))
        throw new AcpResponseError(-32602, 'Invalid permission options');
      options.push({ optionId: option.optionId, name: option.name, kind: option.kind });
    }
    const turn = this.turn;
    if (params.sessionId !== this.currentSession || !turn || turn.signal.aborted || !this.hooks.permission)
      return cancelled();
    const request: AcpPermissionRequest = { sessionId: params.sessionId, toolCall: params.toolCall, options };
    return this.decision<string | undefined>(turn.signal, signal, undefined, life => this.hooks.permission!(request, life)).then(optionId =>
      optionId !== undefined && options.some(option => option.optionId === optionId)
        ? { outcome: { outcome: 'selected', optionId } } : cancelled());
  }

  private decision<T>(turn: AbortSignal, connection: AbortSignal, cancelled: T, ask: (life: AbortSignal) => Promise<T>): Promise<T> {
    this.decisions++;
    return new Promise(resolve => {
      const life = new AbortController();
      let settled = false;
      const finish = (answer: T) => {
        if (settled) return;
        settled = true; this.decisions--;
        turn.removeEventListener('abort', abort); connection.removeEventListener('abort', abort);
        life.abort(); resolve(answer);
      };
      const abort = () => finish(cancelled);
      turn.addEventListener('abort', abort, { once: true }); connection.addEventListener('abort', abort, { once: true });
      if (turn.aborted || connection.aborted) { abort(); return; }
      try { void ask(life.signal).then(finish, abort); } catch { abort(); }
    });
  }
}
