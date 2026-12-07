import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaudeTranscript } from '../src/claude/transcript';
test('orders canonical blocks across tools; a disconnect never invents tool success', () => {
  const view = new ClaudeTranscript();
  const assistant = (b: { type: string; text?: string; id?: string; name?: string }) =>
    view.receive({ type: 'assistant', message: { id: 'a', content: [b] } });
  assistant({ type: 'text', text: 'before' });
  assistant({ type: 'tool_use', id: 't', name: 'Edit' });
  assistant({ type: 'text', text: 'after' });
  assert.deepEqual(
    view.rows.map((row) => row.key),
    ['a', 'tool:t', 'a:block:2'],
  );
  view.finish(true);
  assert.equal(view.rows[1].toolStatus, 'finished');
  assert.equal(view.rows[1].uiPhase, 'stopped');
  assert.match(view.rows[1].resultOutput!, /No terminal/);
});
test('does not duplicate streamed text when the SDK publishes its completed block', () => {
  const view = new ClaudeTranscript();
  view.receive({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm' } } });
  view.receive({
    type: 'stream_event',
    event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  });
  view.receive({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
  });
  view.receive({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Hi' }] } });
  view.finish();
  assert.deepEqual(view.rows, [
    { key: 'm', role: 'assistant', streaming: false, content: [{ type: 'text', text: 'Hi' }] },
  ]);
});
test('task outcomes and unsolicited follow-ups are transcript events, not user turns', () => {
  const view = new ClaudeTranscript();
  const task = { task_id: 'task', run_id: 'run', status: 'completed' } as const;
  view.task(task);
  view.task(task);
  view.followup('followup');
  view.receive({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Task finished' }] } });
  assert.deepEqual(view.rows.map(({ key, role, originLabel, content }) => [key, role, originLabel, content]), [
    ['claude-task:run', 'systemEvent', 'Claude Code background task', 'Completed'],
    ['followup', 'systemEvent', 'Claude Code follow-up', 'Claude Code continued without a new prompt.'],
    ['m', 'assistant', undefined, [{ type: 'text', text: 'Task finished' }]],
  ]);
});
