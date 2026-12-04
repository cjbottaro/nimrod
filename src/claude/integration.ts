import { Channel, invoke } from '@tauri-apps/api/core';
import { defineHarness } from '../harness-registry';
import { startupAvailability } from '../harness-availability';
import { conversationPort } from '../harness-conversation';
import { genericCards } from '../card-renderers';
import { genericInteraction, noConfiguration, noDeletion, noHistory, noInteractions, noNaming, noProjectActions, noReferences, noSavedSessions, temporaryClose } from '../harness-defaults';
import type { HarnessCreation, HarnessSession } from '../harness-contract';
import type { HarnessSessionHost } from '../harness-host';
import { ownedSessionStop, sessionConnectionState } from '../session-lifecycle';
import type { SessionMessageInput } from '../session-message-input';
import { unsupportedCommands } from '../session-commands';
import { ClaudeTranscript, type ClaudeMessage } from './transcript';

const id = 'claude-code', label = 'Claude Code';
const creation = { defaultMode: 'temporary', modes: ['temporary'], named: false, title: 'Claude Code session' } satisfies HarnessCreation;
export const claudeHarness = defineHarness({ id, label, creation, cards: genericCards, actions: [], create(project) {
  const availability = startupAvailability(() => invoke<boolean>('claude_runtime_available', { node: project.runtime().node }));
  let generation = '', initialization: Promise<void> | undefined;
  return { id, label, creation, availability, actions: noProjectActions, history: noHistory(), saved: noSavedSessions(), deletion: noDeletion,
    initialization: { blocking: false, ready: () => !!generation, run: () => initialization ??= (async () => {
      try { generation = await invoke<string>('stop_claude'); if (project.current()) project.changed(); }
      catch (error) { if (project.current()) project.notice({ id: 'claude-startup', operation: 'Initialize Claude Code', message: String(error) }); }
    })() },
    create: host => session(host, () => availability.available() && !project.deletionPending() ? generation : '', () => project.runtime().node), dispose() {} };
} });

type RecordEvent = { kind: 'ready' | 'fatal' | 'notice' | 'event' | 'result'; event?: ClaudeMessage; message?: string; id?: string; failed?: boolean };
function session(host: HarnessSessionHost, generation: () => string, node: () => string | undefined): HarnessSession {
  const { ownership: owner, lifetime, effects } = host;
  const transcript = new ClaudeTranscript();
  let ready = false, started = false, active: string | undefined;
  const state = () => ({ busy: !!active, messages: transcript.rows, sessionUnavailable: !ready, status: !ready ? 'Disconnected' : active ? 'Working…' : 'Idle' });
  const publish = () => effects.publish({ type: 'snapshot', state: state() });
  const stop = ownedSessionStop(() => owner, token => invoke('stop_claude', { token }));
  function disconnect(message: string) {
    if (owner.ended) return;
    ready = false; owner.ended = true; active = undefined; transcript.finish(); effects.retire(); publish(); effects.publish({ type: 'sessionDisconnected' });
    if (!lifetime.closing()) effects.connection(message, false); effects.changed();
  }
  const write = (message: object) => invoke<void>('write_claude', { token: owner.token, message });
  const messageInput: SessionMessageInput = { capabilities: () => ({ imageUnavailableReason: 'Claude Code accepts text only.' }), async submit({ id, text, images }) {
    if (!ready || active || images?.length || !text?.trim() || text.trimStart().startsWith('/')) {
      effects.publish({ type: 'submissionReceipt', id, outcome: 'rejected', error: 'Claude Code needs an idle session and a text prompt.' }); return;
    }
    active = id; const key = `user:${id}`; effects.publish({ type: 'submissionMessage', id, key });
    transcript.put({ key, role: 'user', content: text }); publish();
    try { await write({ method: 'prompt', id, text }); effects.publish({ type: 'submissionReceipt', id, outcome: 'accepted' }); }
    catch (error) { disconnect('Claude Code delivery was not confirmed. Nothing was replayed.'); await stop(); throw error; }
  } };
  const conversation = { get state() { return state(); }, messageInput, async handle(message: Record<string, unknown>) {
    if (message.type === 'stop' && active) await write({ method: 'interrupt' });
    if (message.type === 'renderError') effects.notice({id:'claude-render', operation:label, message:String(message.error)});
  } };
  return { lifecycle: { label, identity: undefined, key: undefined, draftScope: undefined,
    get connection() { return sessionConnectionState(owner, ready); },
    eligibility: () => !generation() ? 'blocked' : ready || owner.starting ? 'connected' : started ? 'unavailable' : 'connectable', stop, disconnect,
    async connect(options = {}) {
      if (!generation() || started || !lifetime.current() || !lifetime.available(options)) return;
      started = true; owner.starting = true; owner.ended = false; const token = owner.token = crypto.randomUUID(); effects.changed();
      const onEvent = new Channel<{ kind: 'rpc'; value: RecordEvent } | { kind: 'disconnected'; message: string }>();
      let settle!: () => void;
      const initialized = new Promise<void>(resolve => { settle = resolve; });
      const timer = setTimeout(() => { if (!ready && lifetime.current()) disconnect('Claude Code startup timed out.'); settle(); }, 30_000);
      onEvent.onmessage = packet => {
        if (!lifetime.current() || owner.ended || lifetime.closing()) { settle(); return; }
        if (packet.kind === 'disconnected') { disconnect(packet.message); settle(); return; }
        const v = packet.value;
        if (v.kind === 'ready') { ready = true; publish(); settle(); }
        else if (v.kind === 'fatal') { disconnect(v.message || 'Claude Code failed'); settle(); }
        else if (v.kind === 'notice') effects.notice({id:'claude-notice', operation:label, message:v.message || 'Claude Code request failed'});
        else if (active && v.id === active && v.kind === 'event' && v.event) { transcript.receive(v.event); publish(); }
        else if (active && v.id === active && v.kind === 'result') {
          active = undefined; transcript.finish(); publish(); effects.changed(); effects.attention(v.failed ? 'failed' : 'completed', token, label);
          if (v.failed) effects.notice({ id:`claude:${v.id}`, operation: label, message:v.message || 'Claude Code could not complete the turn.' });
        }
      };
      try { await invoke('start_claude', { node: node(), cwd: host.project, token, generation: generation(), onEvent }); await initialized; }
      catch (error) { if (lifetime.current()) disconnect(String(error)); }
      finally { clearTimeout(timer); owner.starting = false; if (!ready) await stop(); if (lifetime.current()) effects.changed(); }
    } }, conversation: conversationPort(host, () => conversation, genericInteraction(label)),
    configuration: noConfiguration, actions: { current: () => [], async control() { throw new Error('No Claude Code settings are available'); } },
    presentation: { snapshot: () => ({ harnessLabel: label, badge: label, badgeTitle: 'Claude Agent SDK', busy: !!active, working: !!active, pending: false, compacting: false, queuePending: false, destructiveBusy: !!active }) },
    retention: { async check() { return 'absent'; }, forget() {} }, close: temporaryClose, references: noReferences, interactions: noInteractions, drafts: { durability: 'memory' },
    deletion: { current: () => ({kind:'close'}) }, naming: noNaming, commands: unsupportedCommands('Claude Code commands are not exposed'), mcp: undefined,
    reload: { available: () => false, reason: () => 'Temporary session', detail: 'Temporary sessions have no saved history.', confirmation: '', needsConfirmation: () => false, async run() { throw new Error('Temporary sessions cannot be reloaded'); } } };
}
