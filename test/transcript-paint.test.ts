import assert from 'node:assert/strict';
import test from 'node:test';
import type { RenderMessage } from '../src/conversation-view-host';
import { planTranscriptPaint } from '../src/transcript-paint';

const noHistory = (): never => assert.fail('continuous paint read history');
const previous = { key: 'answer', role: 'assistant', content: 'before' };

test('empty and content-only paints avoid history and serialization, targeting just changed tool outputs', () => {
  const tool = { key: 'output', role: 'tool', toolCallId: 'a', output: 'one' };
  const rendered = new Map<string, { message: RenderMessage }>([['answer', { message: previous }], ['output', { message: tool }]]);
  const empty = planTranscriptPaint(rendered, [], noHistory);
  assert.equal(empty.full, false);
  assert.deepEqual(empty.updates, []);
  const changed = { ...previous, content: [{ type: 'text', text: 'after' }, { type: 'toolCall', id: 'a' },
    { type: 'toolCall' }, { type: 'toolCall', id: 'b' }], toJSON: noHistory };
  const plan = planTranscriptPaint(rendered, [changed, { ...tool, output: 'two' }], noHistory);
  assert.equal(plan.full, false);
  assert.deepEqual(plan.updates.map(row => row.key), ['answer', 'output']);
  assert.deepEqual([...plan.affectedTools], ['tool:a', 'answer:tool:2', 'tool:b']);
  assert.equal(planTranscriptPaint(rendered, [tool], noHistory).updates.length, 0);
});

test('structural planning does not serialize raw card arguments', () => {
  const card = { role: 'tool', key: 't', toolArguments: { toJSON: noHistory } };
  assert.equal(planTranscriptPaint(new Map(), undefined, () => [card]).updates[0].message, card);
});

test('missing rows, grouping, placement and revision gaps fall back once, skipping equal history', () => {
  const rendered = new Map([['answer', { message: previous, signature: JSON.stringify(previous) }]]);
  for (const rows of [undefined, [{ key: 'new' }], [{ ...previous, role: 'user' }], [{ ...previous, sticky: true }],
    [{ ...previous, parentToolCallId: 'parent' }], [{ ...previous, content: [{ type: 'thinking', thinking: 'busy' }] }]]) {
    let reads = 0;
    const history = [{ ...previous }, { role: 'user', content: 'new' }];
    const plan = planTranscriptPaint(rendered, rows, () => { reads++; return history; });
    assert.equal(plan.full, true);
    assert.equal(plan.display, history);
    assert.equal(reads, 1);
    assert.deepEqual(plan.updates, [{ key: 'message-1', message: history[1], signature: JSON.stringify(history[1]) }]);
  }
});
