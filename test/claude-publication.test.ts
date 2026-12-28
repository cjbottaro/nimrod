import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { ClaudeRequestRejected, type ClaudeClient, type ClaudeEvent } from '../src/claude/client';
import { ClaudeRows } from '../src/claude/rows';
import { createClaudeSession } from '../src/claude/session';
import type { ClaudeMessage } from '../src/claude/transcript';
import { mountConversationView, type ConversationViewMessage } from '../src/conversation-view';
import { harnessHostFixture } from './harness-fixture';
import { webviewHtml } from './view-fixture';

const event = (event: ClaudeMessage, ...ids: string[]): ClaudeEvent => ({ kind: 'event', ids, event });
const stream = (packet: NonNullable<ClaudeMessage['event']>, parent_tool_use_id?: string) =>
  event({ type: 'stream_event', parent_tool_use_id, event: packet });
const start = (id: string, parent?: string) => stream({ type: 'message_start', message: { id } }, parent);
const block = (index: number, content_block: NonNullable<ClaudeMessage['event']>['content_block'], parent?: string) =>
  stream({ type: 'content_block_start', index, content_block }, parent);
const delta = (text: string, index = 0, parent?: string) =>
  stream({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } }, parent);
const result: Extract<ClaudeEvent, { kind: 'result' }> = { kind: 'result', ids: [], uncertain: [], retired: [], failed: false };
const saved = (uuid: string) => ({ type: 'user', uuid, message: { content: uuid } });

function fixture(history: (ClaudeMessage & { uuid: string })[] = [], early: ClaudeEvent[] = [],
  readContext = async (): Promise<unknown> => ({ model: 'm', tokens: 42, limit: 100, percentage: 42 })) {
  const host = harnessHostFixture();
  const clients: { send(e: ClaudeEvent): void; fail(error: Error): void }[] = [];
  const calls: string[] = [];
  const session = createClaudeSession(host.host, {
    mode: 'resume', reference: { kind: 'claude-code', sessionId: 'saved' },
  }, () => true, (send, fail) => {
    clients.push({ send, fail });
    return {
      token: 'client-' + clients.length, async start() {}, async stop() {},
      async request(method: string, params: { text?: string }) {
        calls.push(method);
        if (method === 'open') {
          early.forEach(send);
          return { sessionId: 'saved', history, skills: [{ name: 'review', description: 'Review' }],
            models: [{ value: 'm', label: 'Model M', levels: ['high'], supportsAutoMode: true }, { value: 'n', label: 'Model N', supportsAutoMode: false }],
            model: 'm', effort: 'high', permissionMode: 'default', modesConfirmed: true, busyInput: true };
        }
        if (method === 'prompt' && params.text === 'reject') throw new ClaudeRequestRejected('not dispatched');
        if (method === 'context') return readContext();
        if (method === 'mode') {
          send({ kind: 'status', status: null, mode: 'default' });
          return (params as { value?: string }).value;
        }
        if (method === 'prompt' || method === 'skill') return;
        throw new Error('Unexpected request: ' + method);
      },
    } as unknown as ClaudeClient;
  }, () => undefined);
  function latest() {
    const message = host.publications.at(-1)!;
    assert.equal(message.type, 'snapshot');
    assert.ok(message.state && message.transcript);
    return { state: message.state, update: message.transcript };
  }
  return { ...host, session, calls, clients, latest,
    send(e: ClaudeEvent) { clients.at(-1)!.send(e); },
  };
}

test('Claude ignores duplicate mode reports during setter readback and retires Auto evidence on model change', async t => {
  const f = fixture(); t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  const config = f.session.configuration.current()!;
  const plan = (await config.choices('mode')).find(choice => choice.value === 'plan')!;
  config.set('mode', plan);
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assert.equal(config.get('mode'), 'plan');
  assert.equal(config.operations.at(-1)?.phase, 'completed');
  f.send({ kind: 'status', status: null, mode: 'auto' });
  assert.ok((await config.choices('mode')).some(choice => choice.value === 'auto'));
  f.send({ kind: 'model', model: 'n', mode: 'default' });
  assert.equal((await config.choices('mode')).some(choice => choice.value === 'auto'), false);
});

test('Claude long histories: publication, state reads, command anchors and turn settlement never flatten history', async t => {
  const reads = t.mock.getter(ClaudeRows.prototype, 'messages');
  const history = Array.from({ length: 4097 }, (_, i) => saved('saved-' + i));
  const f = fixture(history);
  t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  const baseline = f.latest();
  assert.deepEqual(f.publications[1].transcript, { base: 0, revision: 1 });
  f.send(start('response'));
  assert.deepEqual(f.latest().update.rows, []);
  f.send(block(0, { type: 'text', text: 'a' }));
  const first = f.latest();
  assert.equal(first.update.rows, undefined);
  const command = f.session.commands.invoke({ id: 'report', text: '/context' });
  const pending = f.latest();
  assert.equal(pending.state.configurationOperations?.[0].settlementAnchor, 'response');
  assert.notEqual(pending.state.configurationOperations, first.state.configurationOperations);
  let revision = pending.update.revision;
  for (let i = 1; i <= 64; i++) {
    assert.equal(f.session.conversation.state?.busy, true);
    f.send(delta('b'));
    const { state, update } = f.latest();
    assert.equal(update.base, revision);
    assert.equal(update.revision, ++revision);
    assert.deepEqual(update.rows, [{ key: 'response', role: 'assistant', streaming: true,
      content: [{ type: 'text', text: 'a' + 'b'.repeat(i) }] }]);
    assert.equal(state.configurationOperations, pending.state.configurationOperations);
    assert.equal(state.statusArea, baseline.state.statusArea);
  }
  const streamed = f.latest();
  f.send({ ...result, cost: 0.12 });
  await command;
  const completed = f.latest();
  assert.ok(f.publications.some(p => p.transcript?.rows?.some(row => row.key === 'response' && !row.streaming)));
  assert.match(completed.state.statusArea!.metrics!, /0\.120 est\. · 42%/);
  assert.equal(completed.state.statusArea!.controls, first.state.statusArea!.controls);
  assert.equal(completed.state.configurationOperations?.[0].phase, 'completed');
  assert.equal(reads.mock.callCount(), 0);
  // Read retained snapshots for the first time in reverse order.
  const finalRows = completed.state.messages!;
  assert.equal(finalRows.at(-1)!.streaming, false);
  assert.equal(streamed.state.messages!.at(-1), streamed.update.rows![0]);
  assert.deepEqual(first.state.messages!.at(-1)!.content, [{ type: 'text', text: 'a' }]);
  const old = baseline.state.messages!;
  assert.deepEqual(old.map(row => row.key), history.map(row => row.uuid));
  assert.equal(baseline.state.messages, old);
  assert.equal(finalRows.length, old.length + 1);
  old.forEach((row, i) => assert.equal(finalRows[i], row));
});

test('Claude refreshes usage without a command and ignores a snapshot taken before work', async t => {
  const reads: ((report: unknown) => void)[] = [];
  const f = fixture([], [], () => new Promise(resolve => reads.push(resolve)));
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  assert.equal(reads.length, 1);
  f.send(start('usage'));
  f.send({ ...result, cost: 0.387 });
  assert.equal(f.latest().state.statusArea?.metrics, '$0.387 est.');
  reads[0]({ tokens: 42, limit: 100, autoCompactionEnabled: false });
  await flush();
  assert.equal(reads.length, 2);
  assert.equal(f.latest().state.statusArea?.metrics, '$0.387 est.');
  reads[1]({ tokens: 75900, limit: 1_100_000, autoCompactionEnabled: true });
  await flush();
  assert.equal(f.latest().state.statusArea?.metrics, '$0.387 est. · 6.9% / 1.1M · Auto compact');
  assert.deepEqual(f.latest().update.rows, []);
});

test('Claude keeps background activity independent of foreground turn settlement', async t => {
  const f = fixture();
  t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  f.send(start('work'));
  f.send({ kind: 'background', count: 1 });
  const working = f.latest().state;
  assert.equal(working.busy, true);
  assert.equal(working.status, 'Working…');
  assert.equal(working.statusArea?.backgroundActivity, '1 background task running');

  f.send(result);
  const idle = f.latest().state;
  assert.equal(idle.busy, false);
  assert.equal(idle.status, 'Idle — ready for your message');
  assert.equal(idle.statusArea?.backgroundActivity, working.statusArea?.backgroundActivity);

  await f.session.conversation.messageInput.submit({ id: 'next', text: 'next', mode: 'normal' });
  assert.ok(f.publications.some(message => message.type === 'submissionReceipt' && message.id === 'next' && message.outcome === 'accepted'));
  f.send({ ...result, ids: ['next'] });
  f.send({ kind: 'followup', id: 'auto' });
  assert.equal(f.latest().state.status, 'Working on a follow-up…');
  assert.equal(f.latest().state.statusArea?.backgroundActivity, '1 background task running');
  f.send({ ...result, followup: 'auto' });
  f.send({ kind: 'background', count: 0 });
  assert.equal(f.latest().state.statusArea?.backgroundActivity, undefined);
  assert.equal(f.latest().state.status, 'Idle');
});

test('Claude ready controls, configuration operations, metadata-only publications and reconnect boundaries', async t => {
  const history = [saved('first')];
  const f = fixture(history, [start('early'), block(0, { type: 'text', text: 'new' }), delta('!')]);
  t.after(() => f.dom.window.close());
  assert.deepEqual(f.session.conversation.state!.statusArea!.controls, []);
  await f.session.lifecycle.connect();
  const open = f.publications[1];
  assert.equal(f.publications[0].type, 'sessionReset');
  assert.equal(open.transcript!.rows, undefined);
  assert.deepEqual(open.state!.messages!.map(row => row.key), ['first']);
  const early = f.latest();
  assert.deepEqual(early.update.rows?.map(row => row.key), ['early']);
  const buttons = early.state.statusArea!.controls;
  assert.deepEqual(buttons.map(c => [c.id, c.label, c.disabled]),
    [['model', 'Model M', false], ['thinking', 'high', false], ['permissions', 'Default', false]]);
  const config = f.session.configuration.current()!;
  config.set('mode', (await config.choices('mode')).find(c => c.value === 'plan')!);
  const queued = f.latest().state.configurationOperations!;
  assert.equal(queued[0].phase, 'queued');
  f.send({ kind: 'quota', window: '5h', used: 10 });
  const quota = f.latest();
  assert.equal(quota.state.statusArea!.controls, buttons);
  assert.match(quota.state.statusArea!.quota!.text, /90%/);
  assert.equal(quota.state.configurationOperations, queued);
  assert.deepEqual(quota.update.rows, []);
  f.send({ kind: 'model', model: 'n', mode: 'plan' });
  assert.deepEqual(f.latest().state.statusArea!.controls.map(c => c.label), ['Model N', 'Plan']);
  assert.deepEqual(f.latest().update.rows, []);
  f.send({ kind: 'background', count: 2 });
  assert.doesNotMatch(f.latest().state.status!, /background/);
  assert.equal(f.latest().state.statusArea!.backgroundActivity, '2 background tasks running');
  assert.equal(f.latest().state.configurationOperations, queued);
  const old = f.clients[0];
  old.fail(new Error('connection lost'));
  assert.equal(f.publications.at(-1)!.type, 'sessionDisconnected');
  const closed = f.publications.at(-2)!;
  assert.equal(closed.transcript!.rows, undefined);
  assert.equal(closed.state!.sessionUnavailable, true);
  assert.deepEqual(closed.state!.statusArea!.controls, []);
  assert.equal(closed.state!.statusArea!.quota, undefined);
  assert.equal(closed.state!.statusArea!.backgroundActivity, undefined);
  assert.equal(closed.state!.configurationOperations![0].phase, 'not-applied');
  assert.equal(closed.state!.messages!.at(-1)!.streaming, false);
  history[0] = saved('replacement');
  const offset = f.publications.length;
  await f.session.lifecycle.connect();
  assert.equal(f.publications[offset].type, 'sessionReset');
  const reset = f.publications[offset + 1];
  assert.equal(reset.transcript!.rows, undefined);
  assert.deepEqual(reset.state!.messages!.map(row => row.key), ['replacement']);
  assert.deepEqual(reset.state!.configurationOperations, []);
  assert.deepEqual(reset.state!.statusArea!.controls, buttons);
  const count = f.publications.length;
  old.send(delta('stale'));
  assert.equal(f.publications.length, count);
  assert.deepEqual(early.state.messages!.map(row => row.key), ['first', 'early']);
  assert.equal(early.state.messages!.at(-1)!.streaming, true);
  let revision = 0;
  for (const p of f.publications) if (p.type === 'snapshot') {
    assert.equal(p.transcript!.base, revision);
    assert.equal(p.transcript!.revision, ++revision);
  }
});

test('Claude ordered attribution and failures stay independent of snapshot reads and dirty delivery', async t => {
  const f = fixture();
  t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  const submit = (id: string, text: string) => f.session.conversation.messageInput.submit({ id, text, mode: 'normal' });
  await submit('rejected', 'reject');
  assert.equal(f.publications.at(-2)!.outcome, 'rejected');
  assert.equal(f.latest().state.busy, false);
  await submit('a', 'same');
  await submit('b', 'same');
  const before = f.publications.length;
  f.send(event({ type: 'user', isReplay: true }, 'b'));
  assert.deepEqual(f.publications[before], { type: 'submissionMessage', id: 'b', key: 'user:b', exact: true });
  assert.equal(f.latest().update.rows, undefined);
  f.send(start('m'));
  f.send(block(0, { type: 'text', text: 'partial' }));
  f.send({ ...result, ids: ['b'], uncertain: ['a'], failed: true, message: 'turn error' });
  assert.equal(f.publications.at(-2)!.outcome, 'unknown');
  assert.equal(f.publications.at(-2)!.id, 'a');
  assert.equal(f.latest().update.rows![0].streaming, false);
  assert.deepEqual(f.latest().state.messages!.map(m => m.key), ['user:b', 'm']);
  assert.ok(f.notices.some(n => n.message === 'turn error'));
  f.send(event({ type: 'user' }, 'a'));
  assert.equal(f.latest().update.rows, undefined);
  assert.deepEqual(f.latest().state.messages!.map(m => m.key), ['user:b', 'm', 'user:a']);
  assert.equal(f.calls.filter(c => c === 'prompt').length, 3);

  const skill = f.session.commands.invoke({ id: 's', text: '/review' });
  f.send(event({ type: 'user', isReplay: true }, 's'));
  assert.deepEqual(f.latest().update.rows, []);
  f.send(event({ type: 'assistant', message: { id: 'answer', content: [{ type: 'text', text: 'ok' }] } }, 's'));
  await skill;
  const pending = f.latest().state;
  assert.equal(pending.messages!.at(-2)!.skillBodyPending, true);
  f.send({ kind: 'skill-expansion', id: 's', prompt: 'expanded body' });
  assert.equal(f.latest().update.rows, undefined, 'late skill text must project the optimistic user alias');
  assert.equal(f.latest().state.messages!.at(-2)!.content, 'expanded body');
  assert.equal(pending.messages!.at(-2)!.content, '');
  assert.equal(f.calls.filter(c => c === 'skill').length, 1);
  f.send({ kind: 'followup', id: 'overlap' });
  f.send({ ...result, ids: ['s'] });
  assert.equal(f.latest().state.busy, true);
  assert.equal(f.latest().update.rows, undefined, 'ending a skill must refresh the still-busy Composer policy');
});

test('Claude consumes changes before synchronous delivery and recovers from a failed delivery without retry', async t => {
  const f = fixture();
  t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  f.send(start('m'));
  f.send(block(0, { type: 'text', text: 'one' }));
  const publish = f.host.effects.publish;
  f.host.effects.publish = message => {
    publish(message);
    f.host.effects.publish = publish;
    f.send(delta(' three'));
  };
  f.send(delta(' two'));
  const outer = f.publications.at(-2)!;
  assert.equal(outer.transcript!.revision, f.latest().update.base);
  assert.deepEqual(outer.transcript!.rows![0].content, [{ type: 'text', text: 'one two' }]);
  assert.deepEqual(f.latest().update.rows![0].content, [{ type: 'text', text: 'one two three' }]);
  assert.equal(outer.state!.messages![0], outer.transcript!.rows![0]);
  f.host.effects.publish = message => { publish(message); throw new Error('delivery failed'); };
  assert.throws(() => f.send(delta(' four')), /delivery failed/);
  const failed = f.latest();
  f.host.effects.publish = publish;
  f.send({ kind: 'status', status: 'requesting' });
  assert.equal(f.latest().update.base, failed.update.revision);
  assert.equal(f.latest().update.rows, undefined);
  assert.deepEqual(f.latest().state.messages![0].content, [{ type: 'text', text: 'one two three four' }]);
  f.send(delta(' five'));
  assert.equal(f.latest().update.rows!.length, 1);
});

test('Claude dirty rows reconstruct full snapshots through subagent, tool and reasoning transitions', async t => {
  const f = fixture();
  t.after(() => f.dom.window.close());
  await f.session.lifecycle.connect();
  let prior = f.latest().state.messages!;
  function step(e: ClaudeEvent, keys?: string[]) {
    f.send(e);
    const { state, update } = f.latest();
    assert.deepEqual(update.rows?.map(row => row.key), keys);
    const full = state.messages!;
    if (update.rows) {
      const patches = new Map(update.rows.map(row => [row.key, row]));
      assert.equal(full.length, prior.length);
      prior.forEach((row, index) => assert.equal(patches.get(row.key) ?? row, full[index]));
    }
    prior = full;
  }
  step(start('turn'), []);
  step(block(0, { type: 'thinking', thinking: ' ' }));
  const thinking = (thinking: string) => stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } });
  step(thinking('reason')); // empty → visible changes Activity eligibility
  step(thinking(' more'), ['turn']);
  step(block(1, { type: 'tool_use', name: 'Agent', id: 'agent', input: {} }));
  step(block(2, { type: 'tool_use', name: 'Bash', id: 'sh', input: {} }));
  const fragment = stream({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"command":' } });
  step(fragment, ['tool:sh']);
  const partial = prior[2];
  step(event({ type: 'assistant', message: { id: 'turn', content: [
    { type: 'thinking', thinking: 'final reason' },
    { type: 'tool_use', name: 'Agent', id: 'agent', input: { description: 'Review' } },
    { type: 'tool_use', name: 'Bash', id: 'sh', input: { command: 'false' } },
  ] } }), ['turn', 'tool:agent', 'tool:sh']);
  step(fragment, []);
  assert.equal(partial.toolArguments, '{"command":');
  assert.deepEqual(prior[2].toolArguments, { command: 'false' });
  step(event({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'sh', is_error: true, content: 'failed' }] } }), ['tool:sh']);
  assert.equal(prior[2].isError, true);
  step(event({ type: 'user', tool_use_result: { detachedToolCall: true },
    message: { content: [{ type: 'tool_result', tool_use_id: 'agent', content: 'started' }] } }), ['tool:agent']);
  step(start('child', 'agent'), []);
  step(block(0, { type: 'text', text: 'Part' }, 'agent'));
  step(result, []);
  assert.equal(prior[1].toolStatus, 'running');
  assert.equal(prior[3].streaming, true);
  step(delta('ial', 0, 'agent'), ['child']);
  const task = (run_id: string): ClaudeEvent => ({ kind: 'task', active: false, id: 't',
    notification: { task_id: 't', tool_use_id: 'agent', run_id, status: 'completed', summary: 'Partial' } });
  step(task('02'), ['tool:agent']);
  step(task('01'), []);
  assert.equal(prior[1].toolGroup?.summary, 'Partial');
  step(event({ type: 'assistant', parent_tool_use_id: 'agent',
    message: { id: 'child', content: [{ type: 'text', text: 'Partial' }] } }), ['tool:agent', 'child']);
  assert.equal(prior[1].toolGroup?.summary, undefined);
  assert.equal(prior[3].streaming, false);
  step(block(0, { type: 'thinking', thinking: 'moved to child activity' }, 'agent'));
  step({ kind: 'task', active: false, id: 'unlinked', notification: { task_id: 'unlinked', tool_use_id: 'sh', status: 'failed' } });
  step({ kind: 'followup', id: 'next' });
});

function mounted(f: ReturnType<typeof fixture>) {
  const { window } = new JSDOM(webviewHtml(), { pretendToBeVisual: true });
  let id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  window.cancelAnimationFrame = id => { frames.delete(id); };
  function flush() {
    while (frames.size) {
      const [id, frame] = frames.entries().next().value!;
      frames.delete(id);
      frame(0);
    }
  }
  let receive!: (message: ConversationViewMessage) => void;
  const view = mountConversationView({
    interaction: f.session.conversation.interaction, messageInput: f.session.conversation.messageInput,
    commands: f.session.commands, getState: () => undefined, setState() {},
    onMessage(listener) { receive = listener; },
    postMessage(message) { assert.notEqual(message.type, 'renderError', String(message.error)); },
  }, window.document.body);
  const articles = () => [...window.document.querySelectorAll<HTMLElement>('article.message')];
  return { view, receive, flush, frames, articles, close() { view.dispose(); window.close(); } };
}

test('Claude mounted delivery matches forced full history after coalescing, hidden catch-up and a revision gap', async t => {
  const f = fixture();
  const incremental = mounted(f), full = mounted(f);
  t.after(() => { incremental.close(); full.close(); f.dom.window.close(); });
  await f.session.lifecycle.connect();
  f.send(start('reply'));
  f.send(block(0, { type: 'text', text: 'first' }));
  f.send(block(1, { type: 'text', text: 'second' }));
  const compare = () => assert.deepEqual(incremental.articles().map(n => [n.dataset.key, n.textContent]),
    full.articles().map(n => [n.dataset.key, n.textContent]));
  let reads = 0;
  function deliver(skip = false) {
    for (const message of f.publications.splice(0)) {
      full.receive({ ...message, transcript: undefined });
      if (skip) continue;
      const state = message.state && new Proxy(message.state, {
        get(target, key) {
          if (key === 'messages') reads++;
          return Reflect.get(target, key);
        },
      });
      incremental.receive({ ...message, state });
    }
    full.flush();
  }
  deliver();
  incremental.flush();
  compare();
  const [first, second] = incremental.articles();
  reads = 0;
  f.send(delta(' A'));
  f.send(delta(' B', 1));
  f.send(delta(' C'));
  deliver();
  assert.equal(incremental.frames.size, 1);
  incremental.flush();
  compare();
  assert.match(first.textContent!, /first A C/);
  incremental.view.setActive(false);
  f.send(delta(' hidden', 1));
  f.send(delta(' complete'));
  f.send(result);
  deliver();
  assert.equal(incremental.frames.size, 0);
  assert.doesNotMatch(second.textContent!, /hidden/);
  incremental.view.setActive(true);
  compare();
  assert.equal(incremental.articles()[1], second);
  assert.match(second.textContent!, /second B hidden/);
  assert.equal(reads, 0, 'neither synchronous observation nor dirty catch-up projected history');
  f.send(start('reply'));
  deliver();
  f.send(delta(' missed'));
  deliver(true);
  f.send(delta(' after gap', 1));
  deliver();
  incremental.flush();
  assert.ok(reads > 0);
  compare();
  assert.match(first.textContent!, /missed/);
});
