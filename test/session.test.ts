import assert from 'node:assert/strict';
import test from 'node:test';
import { PiSession, type SessionUi } from '../src/pi/session';
import { PiTransport } from '../src/pi/transport';
import type { JsonRecord } from '../src/pi/types';
import type { HostMessage } from '../src/pi/webview-client';

function fixture() {
  const sent: JsonRecord[] = [], published: HostMessage[] = [];
  const attention: string[] = [];
  const previews: (string | undefined)[] = [];
  const rpc = new PiTransport(async message => { sent.push(message); });
  const ui: SessionUi = { attention: (kind, response) => { attention.push(kind); previews.push(response); }, publish: m => published.push(m), changed: () => {}, choose: async () => undefined, input: async () => undefined, confirm: async () => false, openLink: async () => {}, copy: async () => {} };
  const session = new PiSession(rpc, ui);
  session.state.sessionUnavailable = false;
  const respond = (success: boolean, data?: unknown) => rpc.receive({ kind: 'rpc', value: { type: 'response', id: sent.at(-1)!.id, success, data } });
  return { session, rpc, sent, published, respond, attention, previews, ui };
}

for (const scenario of ['normalized', 'rewritten', 'clear', 'interrupted'] as const) test(`Pi queued image delivery: ${scenario}`, async () => {
  const f = fixture();
  const emit = (value: JsonRecord) => f.rpc.receive({ kind: 'rpc', value });
  emit({ type: 'queue_update', steering: [], followUp: ['caption'] });
  const stop = scenario === 'clear' ? f.session.handle({ type: 'stop' }) : undefined;
  emit({ type: 'queue_update', steering: [], followUp: [] });
  assert.equal(f.published.some(message => message.type === 'queuedImageMessage'), false);
  if (scenario === 'interrupted') emit({ type: 'agent_settled' });
  if (scenario === 'normalized') emit({ type: 'queue_update', steering: [], followUp: ['new while resizing'] });
  emit({ type: 'message_start', message: { role: 'user', timestamp: 123, content: [
    { type: 'text', text: scenario === 'rewritten' ? 'different caption'
      : 'caption\n\n[Image: original 3460x2380, displayed at 2000x1376. Multiply coordinates by 1.73 to map to original image.]' },
    { type: 'image', mimeType: 'image/jpeg', data: 'changed-by-Pi' },
  ] } });
  const adoption = f.published.findIndex(message => message.type === 'queuedImageMessage');
  if (scenario === 'normalized') {
    const key = f.session.state.messages.at(-1)?.key;
    assert.ok(adoption >= 0);
    assert.deepEqual(f.published[adoption], { type: 'queuedImageMessage', key, queueDequeue: { kind: 'followUp', text: 'caption' } });
    assert.equal(f.published[adoption + 1]?.state?.messages?.at(-1)?.key, key);
  } else assert.equal(adoption, -1);
  f.rpc.disconnect('done');
  await stop;
});

test('Pi slash port creates one rename card, confirms state and never submits a prompt', async () => {
  const f = fixture();
  const pending = f.session.slashCommands.invoke({ id: 'command-name', text: '/name Command name' });
  assert.equal(f.sent[0].type, 'set_session_name');
  const key = f.session.slashCommands.operations[0].key;
  f.respond(true); await pending;
  assert.equal(f.session.state.sessionName, 'Command name');
  assert.equal(f.session.slashCommands.operations[0].key, key);
  assert.equal(f.session.slashCommands.operations[0].phase, 'completed');
  assert.equal(f.sent.some(request => request.type === 'prompt'), false);
  assert.match(f.session.slashCommands.validate('/not-advertised')!, /not supported/);
  assert.match(f.session.slashCommands.validate('/reload')!, /session controls/);
  f.rpc.disconnect('done');
});
test('Pi command picker cancellation withdraws intent and retains no fabricated outcome', async () => {
  const f = fixture();
  f.ui.commandInteraction = { choice: async () => undefined, input: async () => undefined };
  await f.session.slashCommands.invoke({ id: 'cancel-name', text: '/name' });
  assert.equal(f.sent.length, 0); assert.equal(f.session.slashCommands.operations.length, 0);
  f.rpc.disconnect('done');
});
test('Pi queued commands withdraw before dispatch on disconnect', async () => {
  const f = fixture(); f.session.state.busy = true;
  const pending = f.session.slashCommands.invoke({ id: 'queued-name', text: '/name Later' });
  assert.equal(f.session.slashCommands.operations[0].phase, 'queued');
  f.rpc.disconnect('done'); await pending;
  assert.equal(f.session.slashCommands.operations[0].phase, 'not-applied');
  assert.equal(f.sent.length, 0);
});

test('performance scopes observe ordered reduction/projection/delivery without changing session semantics', () => {
  const f = fixture();
  const scopes: string[] = [];
  f.ui.active = () => false;
  f.ui.performance = {
    measure: (_kind, work) => work(), record() {},
    scope(kind, work, active) { scopes.push(`${kind}:${active}`); return work(); },
  };
  let observed = false;
  f.ui.changed = state => { assert.equal(state.busy, true); assert.equal(f.published.at(-1)?.state?.busy, true); observed = true; };
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_start' } });
  assert.equal(observed, true, 'state and published snapshot reconcile synchronously');
  assert.deepEqual(scopes, ['pi-event:false', 'state-reduction:false', 'timeline-projection:false', 'snapshot-delivery:false', 'shell-session-update:false']);
  // Restore the callback before disconnection's distinct lifecycle snapshots.
  f.ui.changed = () => {}; f.rpc.disconnect('done');
});

test('ordinary prompt RPC results report outcomes independently of local UI', async () => {
  const f = fixture();
  const pending = f.session.handle({ type: 'prompt', id: 's1', text: 'hello' });
  assert.equal(f.sent[0].streamingBehavior, 'steer');
  assert.equal(f.published.filter(m => m.type === 'submissionReceipt').length, 0);
  f.respond(true); await pending;
  assert.equal(f.published.at(-1)?.outcome, 'accepted');
  f.rpc.disconnect('done');
});

test('multiple sends reach Pi before acknowledgement and correlate out-of-order outcomes independently', async () => {
  const f = fixture();
  const first = f.session.handle({ type: 'prompt', id: 'first', text: 'one' });
  const second = f.session.handle({ type: 'prompt', id: 'second', text: 'two' });
  assert.equal(f.sent.length, 2);
  assert.equal(f.rpc.hasPendingRequest('prompt'), true);
  f.rpc.receive({ kind: 'rpc', value: { type: 'response', id: f.sent[1].id, success: true } });
  await second;
  assert.equal(f.rpc.hasPendingRequest('prompt'), true, 'the first transport request is still pending');
  f.rpc.receive({ kind: 'rpc', value: { type: 'response', id: f.sent[0].id, success: false, error: 'Rejected one' } });
  await first;
  assert.equal(f.rpc.hasPendingRequest('prompt'), false);
  assert.deepEqual(f.published.filter(message => message.type === 'submissionReceipt').map(message => [message.id, message.outcome]), [['second', 'accepted'], ['first', 'rejected']]);
  f.rpc.disconnect('done');
});

test('image-only prompts forward Pi image blocks and reject malformed/slash attachments before writing', async () => {
  const f = fixture();
  const images = [{ type: 'image', mimeType: 'image/png', data: 'YWJj' }];
  const pending = f.session.handle({ type: 'prompt', id: 'image', text: '', images });
  assert.deepEqual(f.sent[0].images, images);
  assert.equal(f.sent[0].message, '');
  assert.equal(f.sent[0].streamingBehavior, 'steer');
  f.respond(true); await pending;
  for (const message of [{ text: '/name nope', images }, { text: 'bad', images: [{ ...images[0], mimeType: 'image/svg+xml' }] }]) {
    await f.session.handle({ type: 'prompt', id: 'invalid', ...message });
    assert.equal(f.published.at(-1)?.outcome, 'rejected');
  }
  assert.equal(f.sent.length, 1);
  f.rpc.disconnect('done');
});

test('Pi dispatches a catalog skill and its images in the same prompt RPC', async () => {
  const f = fixture();
  const commands = [{ name: 'skill:review', source: 'skill', description: 'Review' }];
  // Isolate live skill dispatch from unrelated startup requests.
  (f.session as unknown as { commands: typeof commands }).commands = commands;
  const images = [{ type: 'image' as const, mimeType: 'image/png', data: 'YWJj' }];
  const pending = f.session.slashCommands.invoke({ id: 'skill-image', text: '/skill:review  literal', images });
  assert.equal(f.sent[0].type, 'get_commands');
  f.respond(true, { commands });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.sent[1], { id: 'nimrod-2', type: 'prompt', message: '/skill:review  literal', streamingBehavior: 'steer', images });
  f.respond(true, { disposition: 'started' });
  f.rpc.receive({ kind: 'rpc', value: { type: 'message_start', message: { role: 'user', timestamp: 42, content: [{ type: 'text', text: 'Expanded' }, ...images] } } });
  assert.ok(f.published.some(message => message.type === 'submissionMessage' && message.id === 'skill-image' && message.exact === true));
  f.rpc.disconnect('fixture ended');
  await pending;
});

test('started image responses correlate the next live user event synchronously, before snapshots/receipt continuations', async () => {
  const f = fixture();
  const images = [{ type: 'image', mimeType: 'image/png', data: 'YWJj' }];
  const pending = f.session.handle({ type: 'prompt', id: 'image', text: 'caption', images });
  f.respond(true, { disposition: 'started' });
  const actual = { role: 'user', timestamp: 42, content: [{ type: 'text', text: 'caption\n\nNormalized image hint' }, { type: 'image', mimeType: 'image/jpeg', data: 'ZGVm' }] };
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_start' } });
  f.rpc.receive({ kind: 'rpc', value: { type: 'message_start', message: actual } });
  const correlation = f.published.find(message => message.type === 'submissionMessage')!;
  assert.equal(correlation.id, 'image');
  assert.equal(correlation.key, f.session.state.messages[0].key);
  assert.ok(f.published.indexOf(correlation) < f.published.findIndex(message => message.state?.messages?.some(user => user.key === correlation.key)));
  assert.equal(f.published.filter(message => message.type === 'submissionReceipt').length, 0, 'correlation precedes the Promise continuation');
  f.rpc.receive({ kind: 'rpc', value: { type: 'message_end', message: actual } });
  assert.equal(f.published.filter(message => message.type === 'submissionMessage').length, 1);
  await pending;
  assert.equal(f.published.at(-1)?.outcome, 'accepted');
  f.rpc.disconnect('done');
});

for (const boundary of ['agent_end', 'agent_settled', 'another-started-prompt', 'queued', 'legacy'] as const) test(`image correlation does not claim unrelated user events after ${boundary}`, async () => {
  const f = fixture();
  const pending = f.session.handle({ type: 'prompt', id: 'image', text: 'caption', images: [{ type: 'image', mimeType: 'image/png', data: 'YWJj' }] });
  f.respond(true, boundary === 'legacy' ? undefined : { disposition: boundary === 'queued' ? 'queued' : 'started' });
  await pending;
  if (boundary === 'agent_end' || boundary === 'agent_settled') f.rpc.receive({ kind: 'rpc', value: { type: boundary } });
  if (boundary === 'another-started-prompt') {
    const next = f.session.handle({ type: 'prompt', id: 'text', text: 'unrelated' });
    f.respond(true, { disposition: 'started' }); await next;
  }
  f.rpc.receive({ kind: 'rpc', value: { type: 'message_end', message: { role: 'user', content: 'unrelated', timestamp: 43 } } });
  assert.equal(f.published.filter(message => message.type === 'submissionMessage').length, 0);
  f.rpc.disconnect('done');
});

test('application rename applies its response synchronously and never sends a prompt', async () => {
  const f = fixture();
  try {
    const renaming = f.session.rename('Application name');
    assert.equal(f.sent[0].type, 'set_session_name');
    f.rpc.receive({ kind: 'rpc', value: { type: 'response', id: f.sent[0].id, success: true } });
    assert.equal(f.session.state.sessionName, 'Application name');
    await renaming;
    assert.equal(f.sent.some(message => message.type === 'prompt'), false);
  } finally { f.rpc.disconnect('done'); }
});

test('rename results update the name and report the result', async () => {
  for (const text of ['/name Inline name', '/name']) {
    const f = fixture();
    f.ui.input = async () => 'Dialog name';
    const pending = f.session.handle({ type: 'prompt', id: 'rename', text });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(f.sent[0].type, 'set_session_name');
    f.respond(true); await pending;
    assert.equal(f.session.state.sessionName, text === '/name' ? 'Dialog name' : 'Inline name');
    assert.equal(f.published.at(-1)?.outcome, 'accepted');
    const message = f.session.handle({ type: 'prompt', id: 'message', text: 'Actual message after rename' });
    assert.equal(f.sent.at(-1)?.type, 'prompt');
    f.respond(true); await message;
    f.rpc.disconnect('done');
  }
});

test('canceled, rejected and uncertain renames report their own outcomes', async () => {
  for (const outcome of ['cancelled', 'rejected', 'unknown']) {
    const f = fixture();
    const pending = f.session.handle({ type: 'prompt', id: 'rename', text: outcome === 'cancelled' ? '/name' : '/name Changed' });
    if (outcome === 'rejected') f.respond(false);
    if (outcome === 'unknown') f.rpc.disconnect('Lost rename acknowledgement');
    await pending;
    assert.equal(f.published.at(-1)?.outcome, outcome);
    f.rpc.disconnect('done');
  }
});

test('explicit queue submissions use followUp only while the main agent is working', async () => {
  for (const busy of [true, false]) {
    const f = fixture();
    f.session.state.busy = busy;
    const pending = f.session.handle({ type: 'prompt', id: 'queued', text: 'next task', mode: 'followUp' });
    assert.equal(f.sent[0].streamingBehavior, busy ? 'followUp' : 'steer');
    assert.equal(f.published.filter(m => m.type === 'submissionReceipt').length, 0);
    f.respond(true); await pending;
    assert.equal(f.published.at(-1)?.outcome, 'accepted');
    f.rpc.disconnect('done');
  }
});

test('unavailable, blocking compaction and unsupported submissions never go to Pi', async () => {
  const f = fixture();
  f.session.state.sessionUnavailable = true;
  await f.session.handle({ type: 'prompt', id: 's1', text: 'hello' });
  f.session.state.sessionUnavailable = false;
  f.session.state.compacting = true;
  await f.session.handle({ type: 'prompt', id: 's2', text: 'hello' });
  f.session.state.compacting = false;
  await f.session.handle({ type: 'prompt', id: 's3', text: '/delete' });
  assert.equal(f.sent.length, 0);
  assert.equal(f.published.filter(m => m.outcome === 'rejected').length, 3);
  f.rpc.disconnect('done');
});

test('manual compaction uses Pi RPC only while idle and retains optional instructions', async () => {
  const f = fixture();
  const pending = f.session.handle({ type: 'compact', id: 'compact-1', customInstructions: 'Keep the implementation details.' });
  assert.deepEqual(f.sent[0], { id: 'nimrod-1', type: 'compact', customInstructions: 'Keep the implementation details.' });
  await f.session.handle({ type: 'compact', id: 'compact-2' });
  assert.equal(f.sent.length, 1);
  f.respond(true); await pending;
  assert.equal(f.published.at(-1)?.outcome, 'accepted');
  f.rpc.disconnect('done');
});

test('disconnect reports unknown acceptance, not a rejected or replayed prompt', async () => {
  const f = fixture();
  const pending = f.session.handle({ type: 'prompt', id: 's1', text: 'hello' });
  f.rpc.disconnect('closed'); await pending;
  assert.equal(f.published.at(-1)?.outcome, 'unknown');
  assert.equal(f.sent.length, 1);
  assert.equal(f.session.state.sessionUnavailable, true);
});

test('stop restores the authoritative cleared queue before abort', async () => {
  const f = fixture();
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_start' } });
  const pending = f.session.handle({ type: 'stop' });
  assert.equal(f.sent[0].type, 'clear_queue');
  f.respond(true, { steering: ['keep me'], followUp: [] });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(f.published.at(-1)?.type, 'queueRecovery');
  assert.deepEqual(f.published.at(-1)?.steering, ['keep me']);
  assert.equal(f.sent[1].type, 'abort');
  f.respond(true); await pending;
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_settled' } });
  assert.deepEqual(f.attention, []);
  f.rpc.disconnect('done');
});

test('agent_end does not release active state; only settled does', () => {
  const f = fixture();
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_start' } });
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_end' } });
  assert.equal(f.session.state.busy, true);
  f.rpc.receive({ kind: 'rpc', value: { type: 'agent_settled' } });
  assert.equal(f.session.state.busy, false);
  f.rpc.disconnect('done');
});


test('attention comes from live settled runs, not history, intermediate turns or duplicate settled events', () => {
  const f = fixture();
  const emit = (type: string) => f.rpc.receive({ kind: 'rpc', value: { type } });
  emit('agent_settled');
  emit('agent_start'); emit('agent_end'); emit('auto_retry_start'); emit('auto_retry_end');
  assert.deepEqual(f.attention, []);
  emit('agent_settled'); emit('agent_settled');
  assert.deepEqual(f.attention, ['completed']);
  f.rpc.disconnect('done');
  assert.deepEqual(f.attention, ['completed', 'failed']);
  f.rpc.receive({ kind: 'rpc', value: { type: 'process_error' } });
  assert.deepEqual(f.attention, ['completed', 'failed']);
});

test('final failed runs notify once; aborted runs stay quiet; successful retries finish normally', () => {
  for (const [reasons, expected] of [
    [['error'], ['failed']], [['aborted'], []], [['error', 'stop'], ['completed']],
  ] as [string[], string[]][]) {
    const f = fixture();
    f.rpc.receive({ kind: 'rpc', value: { type: 'agent_start' } });
    for (const stopReason of reasons) f.rpc.receive({ kind: 'rpc', value: { type: 'message_end', message: { role: 'assistant', stopReason, content: [] } } });
    f.rpc.receive({ kind: 'rpc', value: { type: 'agent_end' } });
    assert.deepEqual(f.attention, []);
    f.rpc.receive({ kind: 'rpc', value: { type: 'agent_settled' } });
    assert.deepEqual(f.attention, expected);
    f.rpc.disconnect('done');
  }
});

test('completion previews use only the latest finalized assistant text and reset each run', () => {
  const f = fixture();
  const emit = (value: JsonRecord) => f.rpc.receive({ kind: 'rpc', value });
  emit({ type: 'agent_start' });
  emit({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'Earlier narration' }] } });
  emit({ type: 'message_end', message: { role: 'assistant', content: [
    { type: 'thinking', thinking: 'private reasoning' }, { type: 'text', text: 'Done.' },
    { type: 'toolCall', name: 'bash', arguments: { command: 'private tool' } }, { type: 'text', text: 'Tests passed.' },
  ] } });
  emit({ type: 'message_end', message: { role: 'user', content: 'private user prompt' } });
  assert.deepEqual(f.previews, []);
  emit({ type: 'agent_settled' });
  assert.deepEqual(f.previews, ['Done.\n\nTests passed.']);
  emit({ type: 'agent_start' }); emit({ type: 'agent_settled' });
  assert.deepEqual(f.previews, ['Done.\n\nTests passed.', undefined]);
  emit({ type: 'agent_start' });
  emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', content: [{ type: 'text', text: 'private failure details' }] } });
  emit({ type: 'agent_settled' });
  assert.equal(f.attention.at(-1), 'failed'); assert.equal(f.previews.at(-1), undefined);
  f.rpc.disconnect('done');
});

test('only extension input requests generate attention, not ordinary extension notices', async () => {
  const f = fixture();
  f.rpc.receive({ kind: 'rpc', value: { type: 'extension_ui_request', method: 'notify', id: 'notice', message: 'private text' } });
  f.rpc.receive({ kind: 'rpc', value: { type: 'extension_ui_request', method: 'input', id: 'input', title: 'Private title' } });
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(f.attention, ['input']);
  f.rpc.disconnect('done');
});
