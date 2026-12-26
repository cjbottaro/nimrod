import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { RenderMessage } from '../src/conversation-view-host';
import { TranscriptWindow, transcriptStats, transcriptTurns, turnRange } from '../src/transcript-window';

test('turns retain preamble, nested users and tools; queued previews are not turns', () => {
  const rows: RenderMessage[] = [
    { role: 'system' }, { role: 'user' }, { role: 'tool' }, { role: 'user', parentToolCallId: 'parent' },
    { role: 'assistant' }, { role: 'user', key: 'next' }, { role: 'tool', toolStatus: 'running' },
    { role: 'user', sticky: true, queued: true },
  ];
  assert.deepEqual(transcriptTurns(rows), [
    { key: 'message-1', start: 0, end: 5, live: false }, { key: 'next', start: 5, end: 8, live: true },
  ]);
  assert.deepEqual(turnRange(500, 100, 499, 499), { start: 400, end: 500 });
  assert.deepEqual(turnRange(500, 2, 11, 18), { start: 11, end: 19 });
  assert.deepEqual(turnRange(500, 0, 11, 18), { start: 0, end: 500 });
});

test('window slices before mounting, preserves live and sticky rows and resets anonymous counters', () => {
  const dom = new JSDOM('<main><section></section></main>', { pretendToBeVisual: true });
  const { document, AbortController } = dom.window;
  const viewport = document.querySelector('main')!, messages = document.querySelector('section')!;
  const controller = new AbortController();
  const view = new TranscriptWindow(viewport, messages, controller.signal, () => true, () => {});
  try {
    const rows: RenderMessage[] = Array.from({ length: 500 }, (_, i) => ({ role: 'user', key: `u${i}` }));
    rows.splice(1, 0, { key: 'live', role: 'assistant', streaming: true }, { key: 'queue', role: 'user', sticky: true });
    const display = view.project(rows, 2, true, true);
    assert.deepEqual(display.map(row => row.key), ['u0', 'live', 'queue', 'u498', 'u499']);
    const rendered = new Map(display.map(row => [row.key!, { node: document.createElement('article') }]));
    for (const { node } of rendered.values()) messages.append(node);
    view.place(rendered, document.createElement('aside'));
    assert.equal(messages.querySelectorAll('.transcript-spacer').length, 1);
    assert.equal(messages.querySelector('.transcript-spacer')?.nextElementSibling, rendered.get('u498')!.node);
    assert.deepEqual(transcriptStats.get(viewport), { total: 500, mounted: 3, virtualized: 497, measured: 0, estimated: 500, limit: 2 });
    assert.equal(view.project(rows, 0, true, true), rows);
    assert.equal(messages.querySelector('.transcript-spacer'), null);
    view.clear(); assert.equal(transcriptStats.has(viewport), false);
  } finally { controller.abort(); dom.window.close(); }
});
