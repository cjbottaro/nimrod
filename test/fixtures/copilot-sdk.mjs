import assert from 'node:assert/strict';
import permissionCommand from './copilot-permission-command.json' with { type: 'json' };
import autopilotCompletion from './copilot/autopilot-completion.json' with { type: 'json' };
export const RuntimeConnection = { forSpawnedStdio: options => ({ kind: 'spawned-stdio', ...options }) };
export class CopilotClient {
  constructor(options) {
    assert.equal(options.runtime.kind, 'spawned-stdio');
    assert.equal(options.runtime.path, '/fixture/copilot');
    assert.equal(options.mode, 'coding-agent');
    assert.equal(options.github.useLoggedInUser, true);
    for (const key of ['connection', 'workingDirectory', 'useLoggedInUser']) assert.equal(Object.hasOwn(options, key), false, `reject v1 client option ${key}`);
    this.cwd = options.runtime.workingDirectory;
  }
  defaultsReads = 0;
  userSettings = {
    defaultMode: 'interactive', contextTier: 'default',
    autoTier: 'balance', defaultPermissionMode: 'manual', memory: true,
    dynamicRetrieval: { mcp: false, skills: true },
    ...JSON.parse(process.env.NIMROD_FIXTURE_COPILOT_DEFAULTS || '{}'),
  };
  rpc = { account: { getQuota: async params => {
    assert.deepEqual(params, {}, 'use only the current authenticated account');
    return { quotaSnapshots: {
      premium_interactions: { isUnlimitedEntitlement: false, remainingPercentage: 72, resetDate: '2027-01-01T00:00:00Z', usedRequests: 123 },
      chat: { isUnlimitedEntitlement: true, remainingPercentage: 100 },
      missing: { isUnlimitedEntitlement: false },
    } };
  } }, user: { settings: { get: async () => {
    this.defaultsReads++;
    if (process.env.NIMROD_FIXTURE_COPILOT_MODEL_STATE === 'settings-error') throw new Error('Fixture settings read failed');
    return { settings: Object.fromEntries(Object.entries(this.userSettings).map(([key, value]) => [key, { value, default: null, isDefault: value === null }])) };
  }, set: async ({ settings }) => {
    for (const [key, value] of Object.entries(settings)) {
      if (value === null) delete this.userSettings[key]; else this.userSettings[key] = value;
    }
  } } } };
  async start() {}
  async getStatus() { return { version: '1.0.113', protocolVersion: 4 }; }
  async ping() { return { timestamp: Date.now() }; }
  async stop() { if (this.session) assert.equal(this.session.disconnected, true); return []; }
  async listModels() {
    return [
      { id: 'small', name: 'Fixture small', supportedReasoningEfforts: ['low', 'high'],
        capabilities: { supports: { reasoningEffort: true }, limits: { max_context_window_tokens: 1_000_000 } } },
      { id: 'large', name: 'Fixture large',
        capabilities: { supports: { reasoningEffort: false }, limits: { max_context_window_tokens: 1_000_000 } } },
    ];
  }
  async listSessions() {
    return [
      { sessionId: 'fixture-sdk', summary: 'Saved SDK conversation', isRemote: false, context: { workingDirectory: this.cwd }, startTime: new Date(1000), modifiedTime: new Date(2000) },
      { sessionId: 'outside', summary: 'Outside project fixture', isRemote: false, context: { workingDirectory: '/elsewhere' }, startTime: new Date(1000), modifiedTime: new Date(2000) },
    ].filter(session => session.sessionId !== this.deleted);
  }
  async getSessionMetadata(id) {
    if (id === 'metadata-error') throw new Error('Metadata unavailable');
    // Saved-but-unlisted history is deliberately omitted from listSessions.
    if (id === 'unlisted') return { sessionId: id, isRemote: false, context: { workingDirectory: this.cwd } };
    return (await this.listSessions()).find(session => session.sessionId === id);
  }
  async createSession(config) {
    assert.equal(config.name, 'Copilot session');
    assert.equal(this.defaultsReads, 1, 'read configured defaults before creating a session');
    const defaults = { ...this.userSettings, ...JSON.parse(process.env.NIMROD_FIXTURE_COPILOT_DEFAULTS || '{}') };
    for (const [key, source] of [['model', 'model'], ['reasoningEffort', 'effortLevel'], ['contextTier', 'contextTier']]) {
      const target = key === 'model' ? config : config.inference;
      if (defaults[source] === null || defaults[source] === undefined) assert.equal(Object.hasOwn(target, key), false, `omit unset ${key}`);
      else assert.equal(target[key], defaults[source], `honor the configured ${key}`);
    }
    return this.session = new Session(config, false);
  }
  async resumeSession(id, config) {
    assert.equal(id, 'fixture-sdk'); assert.equal(config.allowTranscriptRecovery, false); assert.equal(config.continuePendingWork, false);
    assert.equal(this.defaultsReads, 0, 'resume never probes current user defaults');
    assert.equal(Object.hasOwn(config, 'model'), false); assert.equal(Object.hasOwn(config, 'inference'), false);
    return this.session = new Session(config, true);
  }
  async deleteSession(id) { assert.equal(id, 'fixture-sdk'); assert.equal(this.session, undefined); this.deleted = id; }
}
class Session {
  sessionId = 'fixture-sdk';
  listeners = [];
  sequence = 0;
  turns = 0;
  model;
  effort;
  contextTier;
  mode = process.env.NIMROD_FIXTURE_COPILOT_MODE || 'interactive';
  configured = false;
  permissionMode = 'manual';
  trusted = (process.env.NIMROD_FIXTURE_COPILOT_TRUST || 'trusted') === 'trusted';
  trustGranted = false;
  totalNanoAiu = 0;
  commandCatalog = [
    // Captured CLI metadata; the extra alias is synthetic alias-routing coverage.
    { ...permissionCommand, aliases: ['perms'] },
    { name: 'discover-fixture', description: 'Add a new fixture command', kind: 'builtin', allowDuringAgentExecution: false },
  ];
  sessionName = null;
  rpc = {
    name: {
      set: async ({ name }) => { this.sessionName = name; this.emit('session.title_changed', { title: name }); },
      get: async () => {
        const savedName = this.saved && process.env.NIMROD_FIXTURE_COPILOT_SAVED_NAME;
        if (savedName === 'unsupported') throw new Error('SDK name read unsupported');
        if (savedName === 'unanswered') return new Promise(() => {});
        if (savedName === 'live-change') this.emit('session.title_changed', { title: 'New live title' }, { ephemeral: true });
        return { name: savedName || this.sessionName };
      },
    },
    customizations: { reload: async () => {
      assert.equal(this.trustGranted, true, 'reload only follows an explicit confirmed persistent grant');
      const state = process.env.NIMROD_FIXTURE_COPILOT_TRUST;
      if (state === 'reload-error') throw new Error('Fixture reload unavailable');
      if (state === 'reload-invalid') return {};
      if (state === 'reload-failed') return { errors: [], warnings: [], outcomes: [{ subsystem: 'plugins', status: 'failed', detail: 'Fixture plugins failed' }] };
      this.commandCatalog.push({ name: 'trusted-plugin', description: 'Fixture trusted folder plugin', kind: 'prompt', allowDuringAgentExecution: false });
      this.emit('session.info', { infoType: 'fixture', message: 'Fixture trusted configuration reloaded' });
      return { errors: [], warnings: [], outcomes: [{ subsystem: 'plugins', status: 'reloaded' }] };
    } },
    permissions: {
      folderTrust: {
        isTrusted: async ({ path }) => {
          assert.equal(path, this.config.workingDirectory);
          if (process.env.NIMROD_FIXTURE_COPILOT_TRUST === 'malformed') return {};
          if (process.env.NIMROD_FIXTURE_COPILOT_TRUST === 'check-error') throw new Error('Fixture trust lookup unavailable');
          return { trusted: this.trusted };
        },
        addTrusted: async ({ path }) => {
          assert.equal(path, this.config.workingDirectory);
          assert.equal(this.trustGranted, false, 'never retry a trust mutation');
          this.trustGranted = true;
          if (process.env.NIMROD_FIXTURE_COPILOT_TRUST === 'rejected') return { success: false };
          if (process.env.NIMROD_FIXTURE_COPILOT_TRUST !== 'unconfirmed') this.trusted = true;
          return { success: true };
        },
      },
      getMode: async () => ({ mode: this.permissionMode }),
      setMode: async ({ mode, source }) => {
        assert.equal(this.saved, false, 'Resume must never reapply permission defaults');
        assert.equal(source, 'user_setting');
        assert.ok(['manual', 'assisted', 'allow-all'].includes(mode));
        if (process.env.NIMROD_FIXTURE_COPILOT_MODEL_STATE === 'permission-rejected') return { success: false, mode: this.permissionMode };
        this.permissionMode = mode;
        this.emit('session.permissions_changed', { mode });
        return { success: true, mode };
      },
    },
    skills: { list: async () => ({ skills: [
      { name: 'fixture-skill', description: 'Fixture skill details', enabled: true },
      { name: 'disabled-skill', description: 'Disabled fixture skill', enabled: false },
    ] }) },
    metadata: { contextInfo: async parameters => {
      assert.deepEqual(parameters, { promptTokenLimit: 0, outputTokenLimit: 0 }, 'the runtime resolves the current model/tier');
      const state = process.env.NIMROD_FIXTURE_COPILOT_CONTEXT_STATE;
      if (state === 'error') throw new Error('Fixture context metadata unavailable');
      if (state === 'null' || !this.saved && !this.turns) return { contextInfo: null };
      const limit = this.contextTier === 'long_context' ? 1_000_000 : 125_000;
      return { contextInfo: { totalTokens: 31875, limit, promptTokenLimit: 100000,
        systemTokens: 1000, conversationTokens: 30000, toolDefinitionsTokens: 875 } };
    } },
    usage: { getMetrics: async () => {
      if (process.env.NIMROD_FIXTURE_COPILOT_USAGE_STATE === 'error') throw new Error('Fixture usage metadata unavailable');
      return { totalNanoAiu: this.totalNanoAiu, aiCreditsStatus: 'complete', totalPremiumRequestCost: 999,
        modelMetrics: { fixture: { arbitraryPrivateDetail: 'must-not-leave-metadata-boundary' } } };
    } },
    model: {
      // Listing metadata must not manufacture a selection: real CLI probes
      // returned an empty getCurrent snapshot both before and after this call.
      list: async () => ({ list: [{ id: 'small', name: 'Fixture small' }, { id: 'large', name: 'Fixture large' }] }),
      getCurrent: async () => {
        const state = process.env.NIMROD_FIXTURE_COPILOT_MODEL_STATE;
        if (!this.saved && !this.configured) {
          if (state === 'unresolved') return {};
          if (state === 'model-only') return { modelId: this.model };
          if (state === 'native-override') return { modelId: 'large' };
          if (state === 'native-effort') return { modelId: this.model, reasoningEffort: 'high' };
        }
        return { modelId: this.model, reasoningEffort: this.effort, contextTier: this.contextTier };
      },
    },
    mode: {
      get: async () => this.mode,
      set: async ({ mode, expectedMode }) => {
        if (expectedMode !== this.mode) return { status: 'stale', modelChanged: false, modeApplied: false };
        this.mode = mode; this.emit('session.mode_changed', { newMode: mode });
        return { status: 'applied', modelChanged: false, modeApplied: true };
      },
    },
    commands: {
      list: async () => ({ commands: this.commandCatalog }),
      invoke: async ({ name, input }) => {
        // The CLI can own its picker even when SDK invocation defaults to text.
        if (name === 'permissions') {
          if (input === 'allow-all') { this.permissionMode = 'allow-all'; this.emit('session.permissions_changed', { mode: 'allow-all' }); }
          return { kind: 'text', text: `Fixture permission report: ${input ?? 'show'} (${this.permissionMode})`, markdown: false };
        }
        if (name === 'discover-fixture') {
          this.commandCatalog.push({ name: 'new-fixture', kind: 'builtin', description: 'Newly advertised command', allowDuringAgentExecution: false });
          this.emit('commands.changed', { commands: [] }); return { kind: 'completed' };
        }
        assert.equal(name, 'new-fixture'); return { kind: 'completed', message: 'New command works' };
      },
    },
  };
  constructor(config, saved) {
    assert.equal(config.enableConfigDiscovery, true, 'creation and Resume explicitly enable Copilot-owned discovery');
    for (const key of ['skillDirectories', 'agentDirectories', 'hookDirectories', 'pluginDirectories', 'instructionDirectories'])
      assert.equal(Object.hasOwn(config, key), false, `leave ${key} discovery to Copilot`);
    for (const key of ['onEvent', 'streaming', 'onPermissionRequest', 'onUserInputRequest', 'onExitPlanModeRequest', 'onAutoModeSwitchRequest', 'reasoningEffort', 'contextTier'])
      assert.equal(Object.hasOwn(config, key), false, `reject v1 session option ${key}`);
    for (const group of ['skills', 'agents', 'hooks', 'plugins', 'instructions'])
      assert.equal(config[group]?.directories, undefined, `leave ${group} roots to Copilot`);
    assert.equal(config.events.streaming, true);
    assert.equal(config.interaction.onAutoModeSwitchRequest(), 'no');
    this.config = config; this.saved = saved; this.listeners = [config.events.onEvent];
    if (saved) { this.model = 'large'; this.effort = undefined; this.totalNanoAiu = 12_300_000_000; }
    else { this.model = config.model; this.effort = config.inference?.reasoningEffort; this.contextTier = config.inference?.contextTier; }
  }
  on(listener) { this.listeners.push(listener); return () => { this.listeners = this.listeners.filter(item => item !== listener); }; }
  emit(type, data, metadata = {}) { const event = { id: `fixture-${this.sequence++}`, type, data, ...metadata }; this.listeners.forEach(listener => listener(event)); }
  async getEvents() {
    if (process.env.NIMROD_FIXTURE_COPILOT_MODEL_STATE === 'mode-during-history') {
      this.mode = 'plan';
      const event = { id: 'fixture-history-mode', type: 'session.mode_changed', data: { newMode: 'plan' } };
      this.listeners.forEach(listener => listener(event));
      return [event];
    }
    return this.saved ? [
    { id: 'saved-user', type: 'user.message', data: { content: 'Saved SDK question', ...(process.env.NIMROD_FIXTURE_COPILOT_MODEL_STATE === 'image-history' ? { attachments: [{ type: 'blob', mimeType: 'image/png', data: 'YWJj' }] } : {}) } },
    { id: 'saved-answer', type: 'assistant.message', data: { messageId: 'saved', content: 'Saved SDK answer' } },
  ] : []; }
  async send({ prompt, mode, attachments }) {
    assert.equal(mode, 'immediate');
    if (attachments) for (const attachment of attachments) {
      assert.equal(attachment.type, 'blob');
      assert.ok(['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(attachment.mimeType));
      assert.ok(Buffer.from(attachment.data, 'base64').length);
      assert.equal(Object.hasOwn(attachment, 'path'), false, 'image sends never stage temporary files');
    }
    const turn = ++this.turns;
    queueMicrotask(() => { void this.run(prompt, turn, attachments).catch(error => { this.emit('session.error', { message: String(error) }); this.emit('session.idle', {}); }); });
    return { messageId: `turn-${turn}` };
  }
  async permission(request) {
    // Only future requests see the new policy; existing callback promises remain pending.
    if (this.permissionMode === 'allow-all') return { kind: 'approve-once', approvedInteractively: true };
    const decision = await this.config.permissions.onRequest(request);
    assert.ok(['approve-once', 'approve-for-session', 'approve-permanently', 'reject', 'user-not-available'].includes(decision.kind), 'The live CLI accepts decisions, not legacy permission outcomes');
    if (decision.kind === 'approve-once') assert.equal(decision.approvedInteractively, true, 'Only an explicit UI choice may approve');
    if (decision.kind === 'approve-for-session' && ['shell', 'write'].includes(request.kind))
      assert.equal(request.canOfferSessionApproval, true, 'This request must explicitly allow session approval');
    return decision;
  }
  async run(prompt, turn, attachments) {
    this.emit('user.message', { content: prompt, ...(attachments ? { attachments } : {}) }); this.emit('assistant.turn_start', {});
    if (attachments?.length) {
      this.emit('assistant.message', { messageId: `image-${turn}`, content: 'Offline SDK image response.' });
      this.emit('session.idle', {}); return;
    }
    if (prompt.startsWith('autopilot completion fixture:')) {
      const scenario = prompt.slice('autopilot completion fixture:'.length);
      // Scrubbed real CLI ordering; only the negative variants are synthetic.
      if (scenario !== 'intermediate') for (const event of autopilotCompletion.slice(0, -1)) {
        const review = event.type === 'session.task_complete';
        this.emit(event.type, review && scenario === 'rejected' ? { ...event.data, success: false } : event.data,
          { id: `${turn}:${event.id}`, ...(review && scenario === 'child' ? { agentId: 'child' } : {}) });
      }
      if (scenario === 'new-work') {
        this.emit('assistant.turn_start', {});
        const review = autopilotCompletion.find(event => event.type === 'session.task_complete');
        this.emit(review.type, review.data, { id: `${turn}:${review.id}` });
      }
      this.emit('session.idle', { mode: 'autopilot' }); return;
    }
    if (prompt === 'plan mode fixture') {
      const result = this.config.interaction.onExitPlanModeRequest({
        summary: 'Fixture plan', planContent: 'Read, change, review.',
        actions: ['interactive', 'autopilot', 'exit_only'],
      });
      this.emit('session.idle', { mode: 'autopilot' });
      const choice = await result;
      this.emit('assistant.message', { messageId: `plan-${turn}`, content: JSON.stringify(choice) });
      this.emit('session.idle', { mode: 'interactive' }); return;
    }
    if (prompt === 'live permission change fixture') {
      await this.permission({ kind: 'shell', fullCommandText: 'first fixture command' });
      await this.permission({ kind: 'shell', fullCommandText: 'second fixture command' });
      this.emit('assistant.message', { messageId: `live-permissions-${turn}`, content: 'Continued after live permission change' });
      this.emit('session.idle', {}); return;
    }
    if (prompt === 'parallel permission fixture') {
      const results = await Promise.all(['one', 'two', 'three'].map(name =>
        this.permission({ kind: 'read', path: `/fixture/project/${name}`, intention: `Search in directory: /fixture/project/${name}` })));
      this.emit('assistant.message', { messageId: `permissions-${turn}`, content: JSON.stringify(results) });
      this.emit('session.idle', {}); return;
    }
    if (prompt.startsWith('scoped permission fixture:')) {
      const request = JSON.parse(prompt.slice('scoped permission fixture:'.length));
      const result = await this.permission(request);
      this.emit('assistant.message', { messageId: `permission-${turn}`, content: JSON.stringify(result) });
      this.emit('session.idle', {}); return;
    }
    if (prompt === 'url permission fixture') {
      await this.permission({ kind: 'url', url: 'https://example.test/permission' });
      this.emit('session.idle', {}); return;
    }
    if (prompt === 'input fixture') {
      const answer = await this.config.interaction.onUserInputRequest({ question: 'Fixture question', choices: ['First', 'Second'], allowFreeform: true });
      this.emit('assistant.message', { messageId: `answer-${turn}`, content: answer.answer });
      this.emit('session.idle', {}); return;
    }
    const tool = { toolCallId: `tool-${turn}`, toolName: 'bash', arguments: { command: 'printf fixture-only' } };
    this.emit('tool.execution_start', tool);
    const permission = await this.permission({ kind: 'shell', toolCallId: tool.toolCallId, fullCommandText: 'printf fixture-only' });
    if (permission.kind !== 'approve-once') { this.emit('session.idle', {}); return; }
    this.emit('tool.execution_partial_result', { toolCallId: tool.toolCallId, partialOutput: 'fixture output' });
    if (turn > 1) return;
    this.emit('tool.execution_complete', { toolCallId: tool.toolCallId, success: true, result: { content: 'fixture output' } });
    const content = `Offline SDK response.\n\n${Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}: offline fixture text.`).join('\n\n')}`;
    this.emit('assistant.message_delta', { messageId: `answer-${turn}`, deltaContent: content });
    this.emit('assistant.message', { messageId: `answer-${turn}`, content });
    this.totalNanoAiu += 12_300_000_000;
    this.emit('assistant.usage', { model: this.model || 'fixture', cost: 999, inputTokens: 50000, outputTokens: 10000 });
    this.emit('session.usage_info', { currentTokens: 31875, tokenLimit: 125000, messagesLength: this.sequence });
    this.emit('session.idle', {});
  }
  async abort() { this.emit('session.idle', {}); }
  async setModel(model, options) {
    this.configured = true; this.model = model; this.effort = options?.reasoningEffort; this.contextTier = options?.contextTier;
    this.emit('session.model_change', { newModel: model, reasoningEffort: this.effort, contextTier: this.contextTier });
  }
  async disconnect() { this.disconnected = true; this.listeners = []; }
}
