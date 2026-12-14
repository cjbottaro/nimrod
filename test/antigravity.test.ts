import assert from 'node:assert/strict';
import test from 'node:test';
import { createAcpSession } from '../src/acp/integration';
import type { AcpTransport } from '../src/acp/native-transport';
import { AntigravityHistory } from '../src/antigravity/history';
import { createBundledHarnessRegistry } from '../src/bundled-harnesses';
import { noNaming, savedClose } from '../src/harness-defaults';
import type { SessionRetentionState } from '../src/session-retention';
import { savedDraftScope } from '../src/draft-scope';
import { loadSessionHistory } from '../src/session-history';
import { harnessHostFixture } from './harness-fixture';

const cwd = '/fixture', sessionId = 'agy-session';
const reference = { kind: 'antigravity', sessionId };
const scope = savedDraftScope(reference.kind, sessionId);
function savedPolicy(retention: (id: string) => Promise<SessionRetentionState>) {
  return { id: reference.kind, supportedCommandNames: [], close: savedClose, naming: noNaming, deletion: () => undefined,
    saved: { retention, async confirmLoad(id: string) {
      if (await retention(id) !== 'saved') throw new Error('Could not confirm saved Antigravity history.');
    } } };
}
function agentFixture(pages = 2) {
  const events: { token: string; method: string; params?: unknown }[] = [];
  const peers = new Map<string, { receive(packet: unknown): void; disconnect(reason: string): void }>();
  let listed = true, dropNew = false, rejectLoad = false;
  const transport: AcpTransport = {
    async start(token, receive, disconnect) { peers.set(token, { receive, disconnect }); return cwd; },
    async stop(token) { events.push({ token, method: 'stop' }); peers.delete(token); },
    async write(token, packet) {
      const peer = peers.get(token)!;
      const method = String(packet.method);
      events.push({ token, method, params: packet.params });
      const respond = (result: unknown) => peer.receive({ jsonrpc: '2.0', id: packet.id, result });
      switch (method) {
        case 'initialize': return respond({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
        case 'session/new': return dropNew ? peer.disconnect('Delivery is unknown') : respond({ sessionId });
        case 'session/list': {
          const cursor = (packet.params as { cursor?: string }).cursor;
          const page = Number(cursor ?? 1);
          if (page < pages) return respond({ sessions: [{ sessionId: 'other', cwd: '/another' }], nextCursor: String(page + 1) });
          return respond({ sessions: listed ? [{ sessionId, cwd, title: 'From the CLI' }] : [] });
        }
        case 'session/load':
          if (rejectLoad) {
            peer.receive({ jsonrpc: '2.0', id: packet.id, error: { code: -32603, message: 'Fixture could not load' } });
            return;
          }
          peer.receive({ jsonrpc: '2.0', method: 'session/update', params: {
            sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Restored transcript' } },
          } });
          return respond({});
        default: assert.fail(`Unexpected ACP operation ${method}`);
      }
    },
  };
  return { transport, events, listing: (value: boolean) => { listed = value; },
    loseNew: () => { dropNew = true; }, rejectLoad: () => { rejectLoad = true; } };
}

test('Antigravity registers without unretiring saved generic ACP references', () => {
  const f = harnessHostFixture();
  try {
    const registry = createBundledHarnessRegistry(f.project);
    assert.equal(registry.forReference(reference).id, 'antigravity');
    assert.equal(registry.forReference(reference).saved.draftScope(reference), scope);
    assert.throws(() => registry.forReference({ ...reference, kind: 'acp' }), /no registered harness/);
  } finally { f.dom.window.close(); }
});

test('Antigravity catalog is paginated, cwd-scoped and never opens a conversation', async () => {
  const agent = agentFixture(), catalog = new AntigravityHistory(cwd, agent.transport);
  try {
    const history = await loadSessionHistory([catalog], new AbortController().signal, () => {});
    assert.deepEqual(history.entries.map(entry => entry.reference), [reference]);
    assert.deepEqual(history.issues, []);
    assert.equal(await catalog.retention('other'), 'unknown');
    assert.equal(await catalog.retention(sessionId), 'saved');
    agent.listing(false);
    assert.equal(await catalog.retention(sessionId), 'unknown', 'catalog omissions must preserve drafts');
    assert.ok(agent.events.every(event => ['initialize', 'session/list'].includes(event.method)));
    assert.equal(new Set(agent.events.map(event => event.token)).size, 1);
  } finally { await catalog.dispose(); }
});

test('catalog entries beyond one hundred pages remain eligible for exact Resume', async () => {
  const agent = agentFixture(103), catalog = new AntigravityHistory(cwd, agent.transport);
  try {
    assert.equal(await catalog.retention(sessionId), 'saved');
    assert.equal(agent.events.filter(event => event.method === 'session/list').length, 103);
  } finally { await catalog.dispose(); }
});

test('a rejected load preflight releases the starting guard for an explicit retry', async () => {
  const f = harnessHostFixture(), agent = agentFixture();
  let fails = true;
  const session = createAcpSession(f.host, { mode: 'resume', reference }, f.project, {
    label: 'Antigravity', ready: () => true, transport: agent.transport,
    ...savedPolicy(async () => { if (fails) throw new Error('Catalog offline'); return 'saved'; }),
  });
  try {
    await session.lifecycle.connect();
    assert.equal(f.host.ownership.starting, false);
    assert.equal(session.lifecycle.eligibility(), 'connectable');
    assert.equal(agent.events.length, 0);
    fails = false;
    await session.lifecycle.connect();
    assert.equal(session.lifecycle.eligibility(), 'connected');
    assert.equal(agent.events.filter(event => event.method === 'session/load').length, 1);
  } finally { await session.lifecycle.stop(); f.dom.window.close(); }
});

test('Antigravity promotes drafts, then reloads the same saved session with transcript replay', async () => {
  const f = harnessHostFixture(), agent = agentFixture(), catalog = new AntigravityHistory(cwd, agent.transport);
  const session = createAcpSession(f.host, { mode: 'saved' }, f.project, {
    label: 'Antigravity', ready: () => true, transport: agent.transport,
    ...savedPolicy(id => catalog.retention(id)),
  });
  try {
    f.host.drafts.write({ draft: 'Keep this draft' });
    await session.lifecycle.connect();
    assert.equal(session.lifecycle.connection, 'connected');
    assert.deepEqual(session.lifecycle.identity, reference);
    assert.equal(session.lifecycle.draftScope, scope);
    const firstToken = f.host.ownership.token;
    agent.listing(false);
    await assert.rejects(session.reload.run(), /Could not confirm/);
    assert.equal(f.host.ownership.token, firstToken);
    assert.equal(session.lifecycle.connection, 'connected');
    agent.listing(true);
    await session.reload.run();
    assert.equal(session.lifecycle.connection, 'connected');
    assert.notEqual(f.host.ownership.token, firstToken);
    assert.deepEqual(f.host.drafts.read(), { draft: 'Keep this draft' });
    const load = agent.events.find(event => event.method === 'session/load')!;
    assert.deepEqual(load.params, { cwd, sessionId, mcpServers: [] });
    assert.ok(agent.events.findIndex(event => event.method === 'stop' && event.token === firstToken) < agent.events.indexOf(load));
    assert.deepEqual(session.conversation.state?.messages?.at(-1)?.content, [{ type: 'text', text: 'Restored transcript' }]);
    assert.equal(agent.events.filter(event => event.method === 'session/new').length, 1);
    assert.equal(agent.events.some(event => event.method === 'session/prompt'), false);
    await catalog.dispose();
    assert.equal(agent.events.some(event => event.method === 'stop' && event.token === load.token), false,
      'disposing the unattached owner cannot stop the conversation');
  } finally { await session.lifecycle.stop(); await catalog.dispose(); f.dom.window.close(); }
});

test('a failed Antigravity load preserves the original reference and draft without creating a replacement', async () => {
  const f = harnessHostFixture(), agent = agentFixture();
  f.host.drafts.select(scope);
  f.host.drafts.write({ draft: 'Original draft' });
  agent.rejectLoad();
  const session = createAcpSession(f.host, { mode: 'resume', reference }, f.project, {
    label: 'Antigravity', ready: () => true, transport: agent.transport,
    ...savedPolicy(async () => 'saved'),
  });
  try {
    await session.lifecycle.connect();
    assert.equal(session.lifecycle.connection, 'disconnected');
    assert.deepEqual(session.lifecycle.identity, reference);
    assert.deepEqual(f.host.drafts.read(), { draft: 'Original draft' });
    assert.equal(agent.events.filter(event => event.method === 'session/load').length, 1);
    assert.equal(agent.events.some(event => ['session/new', 'session/prompt'].includes(event.method)), false);
  } finally { await session.lifecycle.stop(); f.dom.window.close(); }
});

test('Antigravity never repeats creation after an ambiguous session/new', async () => {
  const f = harnessHostFixture(), agent = agentFixture();
  agent.loseNew();
  const session = createAcpSession(f.host, { mode: 'saved' }, f.project, {
    label: 'Antigravity', ready: () => true, transport: agent.transport,
    ...savedPolicy(async () => 'unknown'),
  });
  try {
    await session.lifecycle.connect();
    await session.lifecycle.connect();
    assert.equal(session.lifecycle.identity, undefined);
    assert.equal(session.lifecycle.connection, 'disconnected');
    assert.equal(agent.events.filter(event => event.method === 'session/new').length, 1);
    assert.equal(await session.retention.check(), 'unknown');
  } finally { await session.lifecycle.stop(); f.dom.window.close(); }
});
