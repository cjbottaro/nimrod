import '../src/bundled-card-renderers';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { mountCodemode } from '../src/pi/codemode-groups';
import { initialConversationState, messagesToDisplay, reduceRpcEvent } from '../src/pi/reducer';
import { projectToolTimeline } from '../src/pi/tool-progress';
import { TranscriptUpdates } from '../src/pi/transcript-updates';
import { renderToolCard, updateToolCard, captureStreamingOutput } from '../src/pi/tool-card';
import { TranscriptIndex } from '../src/transcript-index';
import { TranscriptMaterialization } from '../src/transcript-materialization';
import type { RenderMessage as Message } from '../src/conversation-view-host';
import { toolMessageBlock } from '../src/pi/tool-call';

const rowTool = (message: Message) => message.role === 'tool' ? toolMessageBlock(message)
  : Array.isArray(message.content) ? message.content[0] : undefined;

test('Pi relationships and saved nested calls survive result/adoption and incremental projection', () => {
  let state = initialConversationState();
  const updates = new TranscriptUpdates();
  state = reduceRpcEvent(state, { type: 'tool_execution_start', toolCallId: 'p', toolName: 'codemode', args: { code: 'return await tools.read({path:"a"});' } });
  state = reduceRpcEvent(state, { type: 'tool_execution_start', toolCallId: 'child', parentToolCallId: 'p', toolName: 'read', args: { path: 'a' } });
  assert.equal(state.toolProgress?.parallel, undefined, 'nested calls do not create a peer parallel overview');
  updates.snapshot(state);
  state = reduceRpcEvent(state, { type: 'tool_execution_update', toolCallId: 'child', parentToolCallId: 'p', partialResult: { content: [{ type: 'text', text: 'live' }] } });
  const patch = updates.snapshot(state);
  assert.deepEqual(patch.transcript.rows?.map(row => row.key), ['tool:child']);
  assert.equal(rowTool(patch.transcript.rows![0])?.parentToolCallId, 'p');
  state = reduceRpcEvent(state, { type: 'message_start', message: { role: 'assistant', timestamp: 1, content: [{ type: 'toolCall', id: 'child', name: 'read', arguments: { path: 'a' } }] } });
  assert.equal(rowTool(projectToolTimeline(state.messages, state.toolProgress).find(row => row.key === 'tool:child')!)?.parentToolCallId, 'p');
  const nestedCalls = { complete: true, calls: [{ id: 'child', name: 'read', arguments: { path: 'a' }, status: 'ok' }] };
  state = reduceRpcEvent(state, { type: 'message_end', message: { role: 'toolResult', toolCallId: 'p', toolName: 'codemode', nestedCalls, content: [{ type: 'text', text: 'printed' }] } });
  const parent = rowTool(projectToolTimeline(state.messages).find(row => row.key === 'tool:p')!)!;
  assert.deepEqual(parent.nestedCalls, nestedCalls);
  state = reduceRpcEvent(state, { type: 'tool_execution_start', toolCallId: 'p', toolName: 'codemode' });
  assert.equal(rowTool(projectToolTimeline(state.messages).find(row => row.key === 'tool:p')!)!.toolStatus, 'result');
});

const tool = (id: string, parent?: string, name = 'codemode'): Message => ({
  key: 'tool:' + id, role: 'tool', toolCallId: id, toolName: name, parentToolCallId: parent, toolStatus: 'running',
});

test('nested ownership is independent of arrival order, collapse and adoption', () => {
  const messages = [tool('leaf', 'inner', 'read'), tool('inner', 'root'), tool('root')];
  const index = new TranscriptIndex(messages, true);
  const root = index.owners.get('root')!, inner = index.owners.get('inner')!;
  const open = new Set<string>();
  const material = new TranscriptMaterialization({ activity: () => false, tool: id => open.has(id) });
  assert.deepEqual(material.project(index, []).enter.map(row => row.key), ['tool:root']);
  open.add('root');
  assert.deepEqual(material.disclose(root).enter.map(row => row.key), ['tool:inner']);
  open.add('inner');
  const leaf = material.disclose(inner).enter[0];
  assert.deepEqual(leaf.destination.slot, 'calls');
  assert.ok(leaf.destination.slot === 'calls' && leaf.destination.owner === inner);
  open.clear();
  assert.deepEqual(material.disclose(root).retire.map(row => row.key), ['tool:leaf', 'tool:inner']);
  const orphaned = new TranscriptIndex(messages.slice(0, 1), false);
  assert.equal(orphaned.rows.get('tool:leaf')!.destination.slot, 'root');
  assert.equal(orphaned.invalidEdges, 1);
  const cycle = new TranscriptIndex([tool('a', 'b'), tool('b', 'a')], false);
  assert.equal(cycle.invalidEdges, 2); assert.equal(cycle.unturned.length, 2);
});

test('400 hidden siblings are not read by a content or status delta', () => {
  let reads = 0;
  const rows = Array.from({ length: 400 }, (_, i): Message => ({
    ...tool('c' + i, 'p', 'read'), get toolStatus() { reads++; return 'running' as const; },
  }));
  const index = new TranscriptIndex([tool('p'), ...rows], true);
  const parent = index.owners.get('p')!;
  const child = tool('c0', 'p', 'read');
  reads = 0;
  for (let i = 0; i < 20; i++) {
    const changed = index.patch([{ ...child, output: String(i) }], true)!;
    assert.equal(changed.progress.size, 0);
  }
  assert.equal(index.patch([{ ...child, toolStatus: 'result', isError: true }], true)!.progress.has(parent), true);
  assert.deepEqual(parent.progress, { total: 400, done: 1, failed: 1, stopped: 0, complete: true });
  assert.equal(reads, 0);
});

test('recorded and live calls count once, progress slots retain independently inspected bodies', () => {
  const dom = new JSDOM('<body></body>'), doc = dom.window.document;
  const parent = { ...tool('p'), output: 'parent', toolArguments: { code: 'text("hello");' },
    toolNestedCalls: { complete: false, calls: [{ id: 'c', name: 'read', status: 'error', error: '<unsafe>' }] } };
  const recorded = new TranscriptIndex([parent], false);
  assert.equal(recorded.rows.get('tool:c')?.recorded, true);
  assert.equal(recorded.rows.get('tool:c')?.message.resultOutput, '<unsafe>');
  const child = { ...tool('c', 'p', 'read'), output: 'child' };
  const index = new TranscriptIndex([parent, child], true);
  assert.equal(index.rows.get('tool:c')?.recorded, false);
  const card = renderToolCard(doc, toolMessageBlock(parent), doc.createElement('details'));
  const other = renderToolCard(doc, toolMessageBlock(child), doc.createElement('details'));
  doc.body.append(card);
  try {
    const slot = mountCodemode(card);
    slot.update(recorded.owners.get('p')!);
    assert.equal(card.querySelector('.codemode-count')!.textContent, '1/1+ calls · 1 failed');
    assert.equal(card.querySelector<HTMLElement>('.codemode-incomplete')!.hidden, false);
    slot.children.prepend(other);
    slot.update(index.owners.get('p')!);
    assert.equal(card.querySelector('.codemode-count')!.textContent, '0/1+ calls');
    const input = card.querySelector<HTMLDetailsElement>(':scope > .tool-raw-inputs')!;
    assert.equal(input.querySelector('summary')!.textContent, 'Script');
    assert.equal(input.querySelector('pre')!.textContent, 'text("hello");');
    const output = card.querySelector<HTMLDetailsElement>(':scope > .card-plugin-body > details')!;
    output.open = card.open = other.open = true;
    const a = output.querySelector<HTMLElement>('.tool-output')!, b = other.querySelector<HTMLElement>('.tool-output')!;
    for (const [node, y] of [[a, 31], [b, 79]] as const) Object.defineProperties(node, {
      scrollTop: { value: y, writable: true }, clientHeight: { value: 50 }, scrollHeight: { value: 500 } });
    updateToolCard(doc, card, { ...toolMessageBlock(parent), executionOutput: 'parent more' });
    assert.equal(card.querySelector(':scope > .card-plugin-body > details'), output);
    assert.equal(a.textContent, 'parent more'); assert.equal(b.textContent, 'child');
    assert.equal(captureStreamingOutput(card)?.top, 31); assert.equal(captureStreamingOutput(other)?.top, 79);
  } finally { dom.window.close(); }
});
