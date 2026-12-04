import { invoke } from '@tauri-apps/api/core';
import { AcpSession, type AcpOption } from './session';
import type { AcpProfile } from './profiles';
import { acpSessionLifecycle } from './session-lifecycle';
import { acpInteraction, acpSessionActions } from './view-policy';
import { renderPermissionDetails } from './tool-state';
import type { AcpPermissionRequest } from './client';
import { acpToolPlugin } from './card-plugins';
import { defineHarness } from '../harness-registry';
import { configurationActions, noProjectActions, noHistory, noDeletion, noReferences, noSavedSessions, savedClose } from '../harness-defaults';
import { conversationPort } from '../harness-conversation';
import { bindSessionCommands } from '../session-commands';
import { ownedProcessStop, type SavedSessionIdentity, type ConnectSessionOptions } from '../session-lifecycle';
import { savedDraftScope } from '../draft-scope';
import { nativeAcpTransport, type AcpTransport } from './native-transport';
import type { SessionRetention } from '../session-retention';
import type { HarnessProjectHost, HarnessSessionHost } from '../harness-host';
import type { HarnessActionMetadata, HarnessSession, SessionRequest } from '../harness-contract';

/** Retained adapter factory, not a product creation/profile UI. */
export function createAcpHarness(profile: AcpProfile) {
  const creation = { defaultMode: 'saved', modes: ['saved'] as const, named: false, title: `${profile.name} session` } satisfies import('../harness-contract').HarnessCreation;
  return defineHarness({ creation, cards: () => acpToolPlugin, id: 'acp', label: profile.name, actions: [{ id: 'harness-acp-options', label: 'ACP session options…', detail: 'Configuration selectors advertised by this ACP agent', context: 'session' }], create(project: HarnessProjectHost) {
    let ready = false;
    return { id: 'acp', label: profile.name,
      creation, actions: noProjectActions,
      availability: { async discover() {}, available: () => true },
      initialization: { blocking: false, ready: () => ready, async run() { try { await invoke('stop_acp'); if (project.current()) { ready = true; project.changed(); } }
        catch (error) { project.notice({ id: 'acp-startup', operation: 'Clean up agents', message: String(error) }); } } },
      saved: noSavedSessions('ACP Resume is not exposed; its drafts are memory-only'),
      history: noHistory(), deletion: noDeletion, create: (host: HarnessSessionHost, request: SessionRequest) => createAcpSession(host, request, project, {
        label: profile.name, ready: () => ready, profile,
        transport: nativeAcpTransport((token, onEvent) => invoke('start_acp', { token, onEvent,
          config: { cwd: host.project, command: profile.command, args: profile.args, env: profile.env, node: project.runtime().node } })),
      }), dispose() {},
    };
  } });
}
type AcpSessionAdapter = {
  label: string;
  ready(): boolean;
  transport: AcpTransport;
  optionsAction?: HarnessActionMetadata;
} & (
  | { profile: AcpProfile; saved?: never }
  | { profile?: never; saved: { kind: string; retention(id: string): ReturnType<SessionRetention['check']> } }
);

export function createAcpSession(host: HarnessSessionHost, request: SessionRequest, project: HarnessProjectHost, adapter: AcpSessionAdapter): HarnessSession {
  const { label, ready, transport, saved, optionsAction } = adapter;
  const { ownership: owner, lifetime, effects } = host;
  const backend = { profile: adapter.profile ?? { name: label }, session: undefined as AcpSession | undefined };
  let reference: SavedSessionIdentity | undefined = request.mode === 'resume' ? request.reference : undefined;
  let attemptedCreation = false, retiring = false;
  let signature = '', sequence = 0, cancelOption: (() => void) | undefined;
  let launch: { token: string; pending: Promise<string> } | undefined;
  const stopToken = ownedProcessStop(async token => {
    if (launch?.token === token) await launch.pending.catch(() => {});
    await transport.stop(token);
  });
  const gate = () => ready() && !project.deletionPending() && !lifetime.deleting() ? 'ready' : 'blocked';
  const base = acpSessionLifecycle(() => owner, backend, { connect, stop: stopToken, gate });
  const lifecycle = saved ? {
    ...base,
    get connection() { return base.connection; },
    get identity() { return reference; },
    get key() { return reference && savedDraftScope(saved.kind, reference.sessionId); },
    get draftScope() { return this.key; },
    eligibility: () => attemptedCreation && !reference ? 'unavailable' as const : gate(),
  } : base;
  const allowed = (options: ConnectSessionOptions) => gate() === 'ready' && lifetime.current() && lifetime.available(options) && (!lifetime.reloading() || options.acceptedAction);
  async function connect(options: ConnectSessionOptions, verifiedReference?: SavedSessionIdentity) {
    if (!allowed(options) || owner.starting || backend.session && !owner.ended || attemptedCreation && !reference) return;
    if (reference && lifetime.conflicts(reference)) { effects.connection(`This ${label} session is already open in this window.`); return; }
    owner.starting = true; effects.changed();
    if (saved && reference && reference !== verifiedReference) {
      const recoverable = await saved.retention(reference.sessionId);
      if (recoverable !== 'saved') {
        owner.starting = false;
        if (lifetime.current()) {
          effects.connection(`Could not confirm this ${label} session in the project's saved history. No replacement was created.`, true);
          effects.changed();
        }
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
    const session = new AcpSession(message => transport.write(token, message), {
      backend: saved?.kind, transcriptLog: host.transcriptLog, publish: message => { if (valid()) effects.publish(message); },
      identified: saved ? id => {
        if (!active()) throw new Error('ACP creation was retired');
        const next = { kind: saved.kind, sessionId: id };
        if (reference || lifetime.conflicts(next)) throw new Error('ACP returned a conflicting session identity');
        host.drafts.bindScope(savedDraftScope(saved.kind, id));
        reference = next;
        effects.identified();
      } : undefined,
      changed: () => {
        if (!valid()) return;
        const state = session.state, first = state.messages.find(message => message.role === 'user');
        const firstText = typeof first?.content === 'string' ? first.content : first?.content.map(block => block.text ?? '').join('') ?? '';
        const title = state.sessionName || (effects.title() === `${label} session` && firstText.trim().replace(/\s+/g, ' ').slice(0, 70)) || effects.title();
        const next = JSON.stringify([state.busy, state.sessionUnavailable, title]);
        if (next !== signature) { signature = next; effects.changed({ title, clearFailed: state.busy, persist: !!lifecycle.identity }); }
      },
      notice: message => { if (valid() && !lifetime.closing()) effects.notice({ id: `acp:${++sequence}`, operation: 'ACP session', message }); },
      permission: (request, signal) => valid() ? permission(host, label, request, signal) : Promise.resolve(undefined),
      disconnected: message => {
        if (!valid()) return;
        owner.ended = true; cancelOption?.(); effects.retire(); effects.publish({ type: 'sessionDisconnected' });
        if (!retiring && !lifetime.closing() && !lifetime.deleting()) {
          if (!effects.hasConnectionOutcome()) effects.connection(`${message}. Nothing was retried.`, !!reference || !attemptedCreation);
          if (initialized) void stopToken(token).catch(error => { if (valid()) effects.connection(`Could not stop ${label}: ${error}`); });
        }
        effects.changed();
      }, completed: (failed, response) => { if (valid()) effects.attention(failed ? 'failed' : 'completed', token, label, response); },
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
      if (valid() && !owner.ended) { initialized = true; effects.resolve('connection'); host.ui.focusComposer(); }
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
        const options = session.options.slice(), labels = options.map((option, index) => `${index + 1}. ${option.name}`);
        const choice = await request.choose(labels), selected = choice ? options[labels.indexOf(choice)] : undefined;
        if (selected && valid()) return pick(selected);
        return;
      }
      if (valid()) await session.selectOption(selectedOption, (_title, values, current) => request.choose(values, current));
    } catch (error) { if (valid()) request.error(String(error)); }
    finally { request.finish(); if (cancelOption === request.cancel) cancelOption = undefined; }
  }
  return {
    lifecycle, conversation: conversationPort(host, () => backend.session, acpInteraction(label, text => owner.starting || !backend.session ? `${label} is not ready. Your draft was kept.` : backend.session.validatePrompt(text))),
    configuration: { current: () => backend.session?.configuration },
    actions: { current: () => configurationActions(acpSessionActions(owner.ended ? undefined : backend.session).map(action => action.id === 'harness-acp-options' ? { ...(optionsAction ?? action), run: () => pick() } : action), { model: 'model', thinking: 'effort' }),
      async control(id) { const option = backend.session?.controlOption(id); if (!option) throw new Error('This ACP option is no longer available'); await pick(option); } },
    presentation: { snapshot: () => ({ harnessLabel: label, badge: label, badgeTitle: '', busy: backend.session?.state.busy === true,
      working: backend.session?.state.busy === true, pending: backend.session?.client.phase === 'working', compacting: false, queuePending: false, destructiveBusy: backend.session?.state.busy === true }) },
    mcp: undefined,
    commands: bindSessionCommands(() => backend.session?.slashCommands, () => lifetime.current() && !owner.starting && !owner.ended && !lifetime.closing() && !lifetime.reloading() && !lifetime.deleting()),
    naming: { async rename() { throw new Error('Rename session is not supported by this ACP integration.'); } },
    deletion: { current: () => undefined },
    reload: {
      available: () => !!saved && !!reference && ready() && !owner.starting,
      reason: () => reference ? 'Reload session' : 'Reload session — requires an exact saved session',
      detail: `Reconnect and load this ${label} conversation`,
      confirmation: `This stops this ${label} process and loads the same conversation. Your draft stays and nothing is sent again.`,
      needsConfirmation: inputPending => inputPending || !owner.ended && !!backend.session && !backend.session.canSubmit,
      async run() {
        if (!saved || !reference || !ready() || owner.starting) throw new Error('Reload requires an exact saved session');
        const target = reference;
        if (await saved.retention(target.sessionId) !== 'saved') throw new Error(`Could not confirm saved ${label} history. The current connection was not stopped.`);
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
    close: saved ? savedClose : { alwaysConfirm: true, label: 'Close ACP session', message: 'This stops this ACP agent and discards Nimrod’s in-memory transcript, draft and pop-outs. The agent may keep its own history; this does not delete it.' },
    references: noReferences, interactions: { setActive(active) { if (!active) backend.session?.slashCommands.cancel(); }, dispose() { backend.session?.slashCommands.cancel(); cancelOption?.(); } }, drafts: { durability: saved ? 'persistent' : 'memory' },
  };
}
function permission(host: HarnessSessionHost, label: string, request: AcpPermissionRequest, signal: AbortSignal): Promise<string | undefined> {
  if (signal.aborted || !host.lifetime.current() || host.lifetime.closing()) return Promise.resolve(undefined);
  return new Promise(resolve => {
    const region = host.ui.document.createElement('section'); region.className = 'acp-permission'; region.setAttribute('role', 'group'); region.setAttribute('aria-label', 'Agent permission request');
    const details = renderPermissionDetails(host.ui.document, request.toolCall); region.append(details);
    const actions = host.ui.document.createElement('div'); actions.className = 'acp-permission-actions'; region.append(actions);
    const raw = details.querySelector('.acp-permission-raw'); if (raw) region.append(raw);
    let settled = false;
    const finish = (choice?: string) => { if (settled) return; settled = true; signal.removeEventListener('abort', abort);
      const restoreFocus = region.contains(host.ui.document.activeElement); region.remove(); host.effects.input(-1); if (restoreFocus) host.ui.focusComposer(); resolve(choice); };
    const abort = () => finish();
    for (const option of request.options) {
      const control = host.ui.document.createElement('button'); control.type = 'button'; control.textContent = option.name;
      control.addEventListener('click', () => { if (!signal.aborted && host.ui.canPresent()) finish(option.optionId); });
      control.dataset.permissionKind = option.kind; actions.append(control);
    }
    const cancel = host.ui.document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel request'; cancel.addEventListener('click', () => finish()); actions.append(cancel);
    signal.addEventListener('abort', abort, { once: true }); host.effects.input(1); host.ui.root.querySelector('[data-pi-id="composer-area"]')!.prepend(region);
    if (host.ownership.token) host.effects.attention('input', host.ownership.token, label, undefined, signal);
  });
}
