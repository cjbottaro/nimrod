import assert from 'node:assert/strict';
import test from 'node:test';
import { TranscriptIndex } from '../src/transcript-index';
import { TranscriptMaterialization } from '../src/transcript-materialization';
import { contentSignature } from '../src/transcript-paint';
import type { RenderMessage } from '../src/conversation-view-host';
import { SteeringTranscript } from '../src/pi/steering-transcript';

const user = (key: string) => ({ role: 'user', key });
const agent: RenderMessage = { key: 'tool:a', role: 'tool', toolCallId: 'a', toolName: 'Agent', toolGroup: {}, toolSource: { backend: 'claude-code' } };
const report: RenderMessage = { key: 'report', role: 'assistant', parentToolCallId: 'a', content: [{ type: 'text', text: 'late' }] };

test('late reports and nested users follow the owner turn, even when its neighbor is selected', () => {
  const child = { ...user('child'), parentToolCallId: 'a' };
  const index = new TranscriptIndex([user('A'), agent, user('B'), child, report], false);
  const open = new Set<string>();
  const planner = new TranscriptMaterialization({ activity: () => false, tool: id => open.has(id) });
  assert.deepEqual(planner.project(index, [index.turns[1]]).place.map(row => row.key), ['B']);
  assert.equal(index.rows.get('report')!.turn?.key, 'A');
  const delta = index.patch([{ ...report, content: [{ type: 'text', text: 'latest' }] }], false)!;
  assert.equal(planner.patch(delta).update.size, 0);
  assert.deepEqual(planner.project(index, [index.turns[0]]).place.map(row => row.key), ['A', 'tool:a']);
  open.add('a');
  const enter = planner.disclose(index.owners.get('a')!).enter;
  assert.deepEqual(enter.map(row => row.destination.slot), ['work', 'reports']);
  assert.deepEqual(enter[1].message.content, [{ type: 'text', text: 'latest' }]);
  assert.deepEqual(planner.project(index, [index.turns[1]]).retire.map(row => row.key), ['report', 'child', 'tool:a', 'A']);
});

test('dirty structural comparison covers embedded ownership without partially applying a batch', () => {
  const original = { key: 'text', role: 'assistant', content: 'before' };
  const block = { type: 'toolCall', id: 'x', name: 'read' };
  const row = { key: 'x', role: 'assistant', content: [block] };
  for (const change of [{ name: 'codemode' }, { parentToolCallId: 'parent' }, { source: { backend: 'claude-code' } }, { id: 'new' }]) {
    const index = new TranscriptIndex([original, row], true);
    assert.equal(index.patch([{ ...original, content: 'after' }, { ...row, content: [{ ...block, ...change }] }], true), undefined);
    assert.equal(index.rows.get('text')!.message, original);
  }
});

test('status-only and output-only changes require no history or raw serialization', () => {
  const card = { role: 'tool', key: 't', toolCallId: 't', toolArguments: { toJSON() { assert.fail('serialized raw arguments'); } } };
  assert.equal(contentSignature(card), undefined);
  const index = new TranscriptIndex([card, { ...card, toolCallId: 'b', key: 'b' }], false);
  assert.equal(index.patch([], false)!.dirty.size, 0);
  assert.equal(index.patch([{ ...card, output: 'more' }], false)!.summaries.size, 0);
  const changed = index.patch([{ ...card, isError: true }], false)!;
  assert.equal(changed.summaries.size, 1); assert.equal(index.groups.get('t')?.failed, 1);
  assert.equal(index.patch([{ ...card, key: 'unknown' }], true), undefined);
});

test('full and dirty publication use the same optimistic user key', () => {
  const steering = new SteeringTranscript();
  steering.beginSkill('s', '/skill');
  assert.equal(steering.reconcile('s', 'native', true), true);
  const row = { key: 'native', role: 'user', content: 'updated' };
  assert.deepEqual(steering.projectRow(row), steering.project([row])[0]);
  assert.equal(steering.projectRow(row).key, 'steering:s');
});
