import { AcpSession, type AcpOption } from './session';
import { acpInteraction, acpSessionActions } from './view-policy';
import { acpForms } from './forms';
import { acpPermissions } from './permissions';
import { configurationActions, noReferences } from '../harness-defaults';
import { createMcpInspector, type McpSnapshot } from '../mcp-inspector';
import { conversationPort } from '../harness-conversation';
import { bindSessionCommands } from '../session-commands';
import { ownedProcessStop, sessionConnectionState, type SessionLifecycle, type SavedSessionIdentity, type ConnectSessionOptions } from '../session-lifecycle';
import { savedDraftScope } from '../draft-scope';
import type { AcpTransport } from './native-transport';
import type { SessionRetention } from '../session-retention';
import type { HarnessProjectHost, HarnessSessionHost } from '../harness-host';
import type { AssistantImageReference } from '../conversation-view-host';
import type { StatusAreaSnapshot } from '../status-area';
import type { HarnessActionMetadata, HarnessSession, SessionRequest } from '../harness-contract';

/** App policy inputs, not inferred from ACP wire capabilities or an arbitrary executable profile. */
export interface AcpSessionAdapter {
  id: string;
  close: HarnessSession['close'];
  naming: HarnessSession['naming'];
  deletion(reference: SavedSessionIdentity | undefined): ReturnType<HarnessSession['deletion']['current']>;
  label: string;
  ready(): boolean;
  transport: AcpTransport;
  optionsAction?: HarnessActionMetadata;
  concurrentPromptSteering?: boolean;
  supportedCommandNames: readonly string[];
  elicitationForms?: boolean;
  assistantImage?(href: string, sessionId: string): AssistantImageReference | undefined;
  inspectMcp?(current: () => boolean, detail: 'summary' | 'full'): Promise<McpSnapshot | undefined>;
  accountQuota?: {
    subscribe(observer: { value(quota: StatusAreaSnapshot['quota']): void; failed(): void }): () => void;
    refresh(force: boolean): void;
    refreshAfterCommand: string;
  };
  /** Omit for runtime-only conversations. Load validation and native retention are
   * separate: an exact-ID loader need not require catalog membership. */
  saved?: {
    retention(id: string): ReturnType<SessionRetention['check']>;
    confirmLoad(id: string): Promise<void>;
  };
}

export function createAcpSession(host: HarnessSessionHost, request: SessionRequest, project: HarnessProjectHost, adapter: AcpSessionAdapter): HarnessSession {
  const { label, ready, transport, saved, optionsAction } = adapter;
  const { ownership: owner, lifetime, effects } = host;
  const permissions = acpPermissions(host, label);
  const forms = adapter.elicitationForms ? acpForms(host, label) : undefined;
  if (!saved && request.mode === 'resume') throw new Error(`${label} does not expose saved conversations`);
  const backend: { session?: AcpSession } = {};
  const inspect = adapter.inspectMcp;
  const inspection = inspect && createMcpInspector(host, () => backend.session, (_session, current, detail) => inspect(current, detail));
  let reference: SavedSessionIdentity | undefined = request.mode === 'resume' ? request.reference : undefined;
  let attemptedCreation = false, retiring = false;
  let signature = '', sequence = 0, cancelOption: (() => void) | undefined;
  let launch: { token: string; pending: Promise<string> } | undefined;
  const stopToken = ownedProcessStop(async token => {
    if (launch?.token === token) await launch.pending.catch(() => {});
    await transport.stop(token);
  });
  const gate = () => ready() && !project.deletionPending() && !lifetime.deleting() ? 'ready' : 'blocked';
  const scope = () => reference && savedDraftScope(adapter.id, reference.sessionId);
  const lifecycle: SessionLifecycle = {
    label,
    get connection() { return sessionConnectionState(owner, !!backend.session && !backend.session.state.sessionUnavailable); },
    get identity() { return reference; },
    get key() { return scope(); },
    get draftScope() { return scope(); },
    eligibility() {
      if (gate() === 'blocked') return 'blocked';
      if (owner.starting || backend.session && !owner.ended) return 'connected';
      return attemptedCreation && !reference ? 'unavailable' : 'connectable';
    },
    connect: (options = {}) => connect(options),
    async stop() { if (owner.token) await stopToken(owner.token); },
    disconnect: reason => backend.session?.disconnect(reason),
  };
  const allowed = (options: ConnectSessionOptions) => gate() === 'ready' && lifetime.current() && lifetime.available(options) && (!lifetime.reloading() || options.acceptedAction);
  async function connect(options: ConnectSessionOptions, verifiedReference?: SavedSessionIdentity) {
    if (!allowed(options) || owner.starting || backend.session && !owner.ended || attemptedCreation && !reference) return;
    if (reference && lifetime.conflicts(reference)) { effects.connection(`This ${label} session is already open in this window.`); return; }
    owner.starting = true; effects.changed();
    if (reference && reference !== verifiedReference) {
      try { await saved!.confirmLoad(reference.sessionId); }
      catch (error) {
        owner.starting = false;
        if (lifetime.current()) { effects.connection(String(error), true); effects.changed(); }
        return;
      }
    }
    try { await lifecycle.stop(); } catch (error) { owner.starting = false; effects.connection(`Could not stop the previous ACP process: ${error}`); effects.changed(); return; }
    if (!allowed(options)) { owner.starting = false; if (lifetime.current()) effects.changed(); return; }
    retiring = true;
    try { cancelOption?.(); effects.retire(); lifecycle.disconnect('Reconnecting session'); }
    finally { retiring = false; }
    const token = crypto.randomUUID(); owner.token = token; owner.ended = false;
    const valid = () => lifetime.current() && owner.token === token;
    const active = () => valid() && !lifetime.closing() && !lifetime.deleting();
    let initialized = false;
    let stopQuota: (() => void) | undefined;
    const session = new AcpSession(message => transport.write(token, message), {
      performance: host.performance,
      supportedCommandNames: adapter.supportedCommandNames, concurrentPromptSteering: adapter.concurrentPromptSteering, backend: adapter.id, transcriptLog: host.transcriptLog, publish: message => { if (valid()) effects.publish(message); },
      commandCompleted: adapter.accountQuota && (text => {
        if (active() && !owner.ended && text.trim() === adapter.accountQuota?.refreshAfterCommand)
          adapter.accountQuota?.refresh(true);
      }),
      form: forms && ((params, signal) => active() ? forms.request(params, signal) : Promise.resolve({ action: 'cancel' })),
      identified: id => {
        if (!active()) throw new Error('ACP creation was retired');
        if (!saved) return;
        const next = { kind: adapter.id, sessionId: id };
        if (reference || lifetime.conflicts(next)) throw new Error('ACP returned a conflicting session identity');
        host.drafts.bindScope(savedDraftScope(adapter.id, id));
        reference = next;
        effects.identified();
      },
      changed: () => {
        if (!valid()) return;
        const state = session.state, first = state.messages.find(message => message.role === 'user');
        const firstText = typeof first?.content === 'string' ? first.content : first?.content?.map(block => block.text ?? '').join('') ?? '';
        const title = state.sessionName || (effects.title() === `${label} session` && firstText.trim().replace(/\s+/g, ' ').slice(0, 70)) || effects.title();
        const next = JSON.stringify([state.busy, state.sessionUnavailable, title]);
        if (next !== signature) { signature = next; effects.changed({ title, clearFailed: state.busy, persist: !!lifecycle.identity }); }
      },
      notice: message => { if (valid() && !lifetime.closing()) effects.notice({ id: `acp:${++sequence}`, operation: label, message }); },
      permission: (request, signal) => valid() ? permissions.request(request, signal) : Promise.resolve(undefined),
      disconnected: message => {
        stopQuota?.();
        if (!valid()) return;
        owner.ended = true; inspection?.cancel(); cancelOption?.(); effects.retire(); effects.publish({ type: 'sessionDisconnected' });
        if (!retiring && !lifetime.closing() && !lifetime.deleting()) {
          if (!effects.hasConnectionOutcome()) effects.connection(`${message}. Nothing was retried.`, !!reference || !attemptedCreation);
          if (initialized) void stopToken(token).catch(error => { if (valid()) effects.connection(`Could not stop ${label}: ${error}`); });
        }
        effects.changed();
      }, completed: (failed, response) => {
        if (valid()) effects.settled?.(token);
        if (valid()) effects.attention(failed ? 'failed' : 'completed', token, label, response);
        if (!failed && active() && !owner.ended) adapter.accountQuota?.refresh(false);
      },
    });
    backend.session = session;
    effects.publish({ type: 'sessionReset', composerState: host.drafts.read() }); effects.publish({ type: 'snapshot', state: session.state });
    try {
      launch = { token, pending: transport.start(token, packet => { if (valid()) session.receive(packet); }, message => { if (valid()) session.disconnect(message); }) };
      const confirmed = await launch.pending;
      if (!active() || confirmed !== host.project) throw new Error('Native ACP launch did not confirm an active connection for this project');
      await session.initialize(host.project, reference?.sessionId, () => {
        if (!active()) throw new Error('ACP startup was retired');
        attemptedCreation = true;
      });
      if (valid() && !owner.ended) {
        initialized = true; effects.resolve('connection'); host.ui.focusComposer();
        stopQuota = adapter.accountQuota?.subscribe({
          value(quota) { if (active() && !owner.ended) session.setQuota(quota); },
          failed() {
            if (active() && !owner.ended && host.transcriptLog.enabled) host.transcriptLog.append({
              source: { backend: adapter.id, agent: label }, sessionId: session.client.sessionId ?? token,
              connectionId: token, event: 'quota.read_failed', payload: {},
            });
          },
        });
      }
    } catch (error) { session.disconnect(error); try { await stopToken(token); } catch (error) { if (valid()) effects.connection(String(error)); } }
    finally { if (owner.token === token) { owner.starting = false; if (valid()) effects.changed(); } }
  }
  async function pick(selectedOption?: AcpOption): Promise<void> {
    const session = backend.session; if (!session || owner.ended || lifetime.closing()) return;
    const title = `${label} session options`;
    const request = host.ui.palette.startSelection(title, () => { void pick(); }, message => effects.notice({ id: `acp-option:${++sequence}`, operation: title, message }));
    if (!request) return;
    cancelOption?.(); cancelOption = request.cancel;
    const valid = () => lifetime.current() && backend.session === session && cancelOption === request.cancel && !owner.ended && !lifetime.closing();
    try {
      if (!selectedOption) {
        const options = session.options.slice();
        const id = await request.chooseItems(options.map(option => ({ id: option.id, label: option.name })));
        const selected = options.find(option => option.id === id);
        if (selected && valid()) return pick(selected);
        return;
      }
      if (valid()) await session.selectOption(selectedOption, (values, current) => request.chooseItems(values.map(choice => ({ id: choice.value, label: choice.label, detail: choice.detail })), current), valid);
    } catch (error) { if (valid()) request.error(String(error)); }
    finally { request.finish(); if (cancelOption === request.cancel) cancelOption = undefined; }
  }
  return {
    lifecycle, conversation: conversationPort(host, () => backend.session, 'retained', {
      ...acpInteraction(label, text => owner.starting || !backend.session ? `${label} is not ready. Your draft was kept.` : backend.session.validatePrompt(text), adapter.concurrentPromptSteering),
      assistantImage: adapter.assistantImage && (href => reference && adapter.assistantImage?.(href, reference.sessionId)),
    }),
    configuration: { current: () => backend.session?.configuration },
    actions: { current: () => {
      const session = owner.ended || owner.starting ? undefined : backend.session;
      const actions = configurationActions(acpSessionActions(session), { model: 'model', thinking: 'effort', mode: 'mode' });
      if (optionsAction && session?.options.length) actions.push({ ...optionsAction, run: () => pick() });
      return actions;
    },
      async control(id) { const option = backend.session?.controlOption(id); if (!option) throw new Error('This ACP option is no longer available'); await pick(option); } },
    presentation: { snapshot: () => ({ harnessLabel: label,
      modelLabel: backend.session?.state.statusArea.controls.find(control => control.id === 'model')?.label,
      badge: label, badgeTitle: '', busy: backend.session?.state.busy === true,
      working: backend.session?.state.busy === true, pending: backend.session?.client.phase === 'working', compacting: false, queuePending: false, destructiveBusy: backend.session?.state.busy === true }) },
    mcp: inspection,
    commands: bindSessionCommands(() => backend.session?.slashCommands, () => lifetime.current() && !owner.starting && !owner.ended && !lifetime.closing() && !lifetime.reloading() && !lifetime.deleting()),
    naming: adapter.naming, deletion: { current: () => adapter.deletion(reference) },
    reload: {
      available: () => !!reference && ready() && !owner.starting,
      reason: () => reference ? 'Reload session' : 'Reload session — requires an exact saved session',
      detail: `Reconnect and load this ${label} conversation`,
      confirmation: `This stops this ${label} process and loads the same conversation. Your draft stays and nothing is sent again.`,
      needsConfirmation: inputPending => inputPending || !owner.ended && !!backend.session && !backend.session.canSubmit,
      async run() {
        if (!reference || !ready() || owner.starting) throw new Error('Reload requires an exact saved session');
        const target = reference;
        await saved!.confirmLoad(target.sessionId);
        if (!allowed({ acceptedAction: true })) return;
        retiring = true;
        try {
          await lifecycle.stop();
          cancelOption?.(); effects.retire(); lifecycle.disconnect('Session reloaded');
          owner.ended = true;
        } finally { retiring = false; }
        await connect({ acceptedAction: true }, target);
        if (lifecycle.connection !== 'connected') throw new Error(`Could not reload the same ${label} session`);
      },
    },
    retention: { async check() {
      if (!saved) return 'absent';
      if (reference) return saved.retention(reference.sessionId);
      return attemptedCreation ? 'unknown' : 'absent';
    }, forget() {} },
    close: adapter.close,
    references: noReferences,
    interactions: {
      setActive(active) { permissions.setActive(active); forms?.setActive(active); if (!active) { inspection?.cancel(); backend.session?.slashCommands.cancel(); } },
      dispose() { inspection?.cancel(); forms?.dispose(); permissions.dispose(); backend.session?.slashCommands.cancel(); cancelOption?.(); },
    },
    drafts: { durability: saved ? 'persistent' : 'memory' },
  };
}
