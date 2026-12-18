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
test('streamed Bash input updates one tool row and cannot overwrite canonical arguments', () => {
  const view = new ClaudeTranscript();
  const delta = (partial_json: string) => view.receive({ type: 'stream_event', event: {
    type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json },
  } });
  view.receive({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm' } } });
  view.receive({ type: 'stream_event', event: { type: 'content_block_start', index: 0,
    content_block: { type: 'tool_use', id: 't', name: 'Bash', input: {} } } });
  delta('{"command":"VAR=value');
  delta('\\nprint"');
  assert.equal(view.rows[0].toolArguments, '{"command":"VAR=value\\nprint"');
  const input = { command: 'VAR=value\nprint', description: 'Fixture' };
  view.receive({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Bash', input }] } });
  delta('must not replace canonical input');
  view.receive({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'output' }] } });
  assert.deepEqual(view.rows.map(row => [row.key, row.toolArguments, row.resultOutput]), [['tool:t', input, 'output']]);
});

test('saved native skill header displays its command and arguments as a user turn', () => {
  const view = new ClaudeTranscript();
  view.history({ type: 'user', uuid: 'saved-skill', message: { content: '<command-message>review-pr</command-message>\n<command-name>/review-pr</command-name>\n<command-args>7076\nand tests</command-args>\n' } });
  assert.deepEqual(view.rows, [{ key: 'saved-skill', role: 'user', parentToolCallId: undefined, content: '', skillCommand: '/review-pr 7076\nand tests' }]);
  assert.equal(view.skillBody('unrelated', 'Ignore me'), false);
  assert.equal(view.skillBody('saved-skill', 'Read the diff.'), true);
  assert.equal(view.rows[0].content, 'Read the diff.');
});

test('task outcomes and unsolicited follow-ups are transcript events, not user turns', () => {
  const view = new ClaudeTranscript();
  const task = { task_id: 'task', run_id: 'run', status: 'completed' } as const;
  view.task(task);
  view.task(task);
  view.followup('followup');
  view.receive({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'Task finished' }] } });
  assert.deepEqual(view.rows.map(({ key, role, originLabel, content }) => [key, role, originLabel, content]), [
    ['tool:claude-task:task', 'tool', undefined, undefined],
    ['followup', 'systemEvent', 'Claude Code follow-up', 'Claude Code continued without a new prompt.'],
    ['m', 'assistant', undefined, [{ type: 'text', text: 'Task finished' }]],
  ]);
  assert.equal(view.rows[0].toolGroup?.status, 'Completed');
});

test('task outcomes update the invocation, deduplicating only a finalized report from that call', () => {
  for (const early of [false, true]) {
    const view = new ClaudeTranscript();
    const report = '**Check** > result';
    const receiveText = (id: string, parent_tool_use_id?: string) => view.receive({
      type: 'assistant', parent_tool_use_id, message: { id, content: [{ type: 'text', text: report }] },
    });
    view.receive({ type: 'assistant', message: { id: 'launch', content: [{ type: 'tool_use', id: 'agent', name: 'Agent', input: { description: 'Check standards' } }] } });
    const complete = () => view.task({ task_id: 'task', tool_use_id: 'agent', run_id: '01', status: 'completed', summary: report });
    if (early) {
      complete();
      assert.equal(view.rows[0].toolGroup?.summary, report, 'summary is available before child output');
    }
    receiveText('different-child', 'other');
    receiveText('child', 'agent');
    if (!early) complete();
    receiveText('answer');
    const row = view.rows[0];
    assert.equal(row.toolTitle, 'Subagent · Check standards');
    assert.equal(row.toolGroup?.status, 'Completed');
    assert.equal(row.toolGroup?.summary, undefined);
    assert.equal(view.rows.find(row => row.key === 'child')?.parentToolCallId, 'agent');
    assert.equal(view.rows.find(row => row.key === 'answer')?.parentToolCallId, undefined);
    assert.equal(view.rows.filter(row => row.toolCallId === 'agent').length, 1);
    view.task({ task_id: 'task', tool_use_id: 'agent', run_id: '02', status: 'failed', summary: 'Service timed out\n\nMore detail' });
    assert.equal(view.rows[0].toolGroup?.failure, 'Service timed out');
    assert.equal(view.rows[0].toolGroup?.summary, 'Service timed out\n\nMore detail');
  }
});

test('saved task-origin input is not a user turn and its escaped report deduplicates', () => {
  const view = new ClaudeTranscript();
  view.history({ type: 'assistant', uuid: 'child-row', parent_tool_use_id: 'agent', message: { id: 'child', content: [{ type: 'text', text: '**Check** > result' }] } });
  const envelope = '<task-notification>\n<task-id>task</task-id>\n<tool-use-id>agent</tool-use-id>\n<status>completed</status>\n<result>**Check** &gt; result</result>\n</task-notification>';
  view.history({ type: 'user', uuid: 'internal-input', origin: { kind: 'task-notification', runId: 'run' }, message: { content: [{ type: 'text', text: envelope }] } });
  view.history({ type: 'user', uuid: 'real-user', message: { content: [{ type: 'text', text: envelope }] } });
  assert.deepEqual(view.rows.map(row => row.key), ['tool:agent', 'child', 'real-user']);
  assert.equal(view.rows[0].toolGroup?.status, 'Completed');
  assert.equal(view.rows[0].toolGroup?.summary, undefined);
});

test('snapshot reads do not consume patches; structural doubt survives later writes to the same row', () => {
  const view = new ClaudeTranscript();
  const tool = { key: 'tool:t', role: 'tool', toolCallId: 't', toolName: 'Bash' };
  view.put(tool);
  assert.equal(view.takeChanges(), undefined);
  view.put({ ...tool, toolArguments: 'one' });
  const previous = view.snapshot;
  const old = view.rows;
  view.put({ ...tool, toolArguments: 'two' });
  assert.equal(view.rows[0].toolArguments, 'two');
  assert.deepEqual(view.takeChanges(), [view.rows[0]]);
  assert.deepEqual(view.takeChanges(), []);
  assert.equal(previous.messages, old);
  assert.equal(old[0].toolArguments, 'one');
  for (const transition of [
    { toolCallId: 'replacement' }, { toolName: 'Agent' }, { toolGroup: {} },
    { parentToolCallId: 'parent' }, { role: 'user' },
  ]) {
    view.put({ ...tool, ...transition });
    view.put(tool);
    assert.equal(view.takeChanges(), undefined);
  }
});

test('patching and settling multiple active rows do not inspect unrelated saved rows', () => {
  const view = new ClaudeTranscript();
  let reads = 0;
  for (let i = 0; i < 3000; i++) view.put({
    key: 'old-' + i, role: 'assistant',
    get streaming() { reads++; return false; },
    get content(): never { throw new Error('read unchanged history'); },
  });
  view.put({ key: 'live', role: 'assistant', streaming: true, content: [{ type: 'text', text: 'start' }] });
  view.put({ key: 'tool:t', role: 'tool', toolCallId: 't', toolName: 'Bash', toolStatus: 'running' });
  assert.equal(view.takeChanges(), undefined);
  reads = 0;
  view.put({ key: 'live', role: 'assistant', streaming: true, content: [{ type: 'text', text: 'updated' }] });
  view.finish();
  const changed = view.takeChanges()!;
  assert.equal(reads, 0);
  assert.deepEqual(changed.map(r => r.key), ['live', 'tool:t']);
  assert.equal(changed[0].streaming, false);
  assert.equal(changed[1].uiPhase, 'stopped');
  assert.deepEqual(changed, view.rows.slice(-2));
});
