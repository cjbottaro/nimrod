import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { RenderMessage } from '../src/conversation-view-host';
import { TranscriptIndex } from '../src/transcript-index';
import { TranscriptWindow, transcriptStats, turnRange } from '../src/transcript-window';

test('turns retain preamble, nested users and tools; queued previews are not turns', () => {
  const rows: RenderMessage[] = [
    { role: 'system' }, { role: 'user' }, { role: 'tool' }, { role: 'user', parentToolCallId: 'parent' },
    { role: 'assistant' }, { role: 'user', key: 'next' }, { role: 'tool', toolStatus: 'running' },
    { role: 'user', sticky: true, queued: true },
  ];
  const index = new TranscriptIndex(rows, false);
  assert.deepEqual(index.turns.map(t => [t.key, t.roots.length, t.live]), [['message-1', 4, 0], ['next', 2, 1]]);
  assert.equal(index.queue.length, 1);
  assert.deepEqual(turnRange(500, 100, 499, 499), { start: 400, end: 500 });
  assert.deepEqual(turnRange(500, 2, 11, 18), { start: 11, end: 19 });
  assert.deepEqual(turnRange(500, 0, 11, 18), { start: 0, end: 500 });
});

test('settled Pi interruption clears stale envelope and embedded execution pins', () => {
  const dom = new JSDOM('<main><section></section></main>', { pretendToBeVisual: true });
  const win = dom.window;
  const controller = new win.AbortController();
  const view = new TranscriptWindow(win.document.querySelector('main')!, win.document.querySelector('section')!,
    controller.signal, () => true, () => {});
  try {
    const block = { type: 'toolCall', name: 'bash', id: 'x', toolStatus: 'running' as const };
    const row = { role: 'assistant', key: 'x', streaming: true, content: [block] };
    const index = new TranscriptIndex([{ key: 'a', role: 'user' }, row, { key: 'b', role: 'user' }], true);
    assert.equal(view.select(index.turns, 1, true, true).length, 2);
    assert.ok(index.patch([{ ...row, content: [{ ...block, uiPhase: 'stopped' }] }], false)?.window);
    assert.deepEqual(view.select(index.turns, 1, true, false).map(turn => turn.key), ['b']);
  } finally { view.clear(); controller.abort(); win.close(); }
});

test('an older spacer just above the last screen does not feed repeated paints at the bottom', () => {
  const dom = new JSDOM('<main><section></section></main>', { pretendToBeVisual: true });
  const win = dom.window;
  const viewport = win.document.querySelector('main')!, messages = win.document.querySelector('section')!;
  const controller = new win.AbortController();
  let frame: FrameRequestCallback | undefined, requests = 0;
  win.requestAnimationFrame = callback => { frame = callback; return 1; };
  function advance() { const callback = frame; frame = undefined; callback?.(0); }
  const view = new TranscriptWindow(viewport, messages, controller.signal, () => true, () => { requests++; });
  try {
    Object.defineProperties(viewport, { clientHeight: { value: 600 }, scrollHeight: { value: 1000 } });
    viewport.scrollTop = 400;
    viewport.getBoundingClientRect = () => new win.DOMRect(0, 0, 800, 600);
    const rows = ['old', 'new'].map(key => ({ role: 'user', key }));
    const index = new TranscriptIndex(rows, false);
    view.select(index.turns, 1, true, false);
    const gap = view.spacerBefore('new')!;
    const article = win.document.createElement('article');
    messages.append(gap, article);
    gap.getBoundingClientRect = () => new win.DOMRect(0, -viewport.scrollTop, 800, 360);
    article.getBoundingClientRect = () => new win.DOMRect(0, 360 - viewport.scrollTop, 800, 640);
    messages.getBoundingClientRect = () => new win.DOMRect(0, -viewport.scrollTop, 800, 1000);
    const nodes = new Map([['new', article]]);
    view.settle(nodes); advance();
    assert.equal(requests, 0);
    view.select(index.turns, 1, true, false);
    assert.equal(view.spacerBefore('new'), gap);
    assert.equal(view.spacersChanged, false);
    view.settle(nodes); advance();
    for (const y of [440, 410, 400]) {
      viewport.scrollTop = y; viewport.dispatchEvent(new win.Event('scroll')); advance();
    }
    assert.equal(requests, 0);
    viewport.scrollTop = 320;
    viewport.dispatchEvent(new win.Event('scroll')); advance();
    assert.equal(requests, 1);
    view.settle(nodes); advance();
    assert.equal(requests, 1, 'same geometry cannot request another paint');
  } finally { view.clear(); controller.abort(); win.close(); }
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
    const index = new TranscriptIndex(rows, true);
    const selected = view.select(index.turns, 2, true, true);
    const display = [...selected.flatMap(turn => turn.roots), ...index.queue];
    assert.deepEqual(display.map(row => row.key), ['u0', 'live', 'u498', 'u499', 'queue']);
    const rendered = new Map(display.map(row => [row.key, document.createElement('article')]));
    for (const [key, node] of rendered) {
      const gap = view.spacerBefore(key);
      if (gap) messages.append(gap);
      messages.append(node);
    }
    view.settle(rendered);
    assert.equal(messages.querySelectorAll('.transcript-spacer').length, 1);
    assert.equal(messages.querySelector('.transcript-spacer')?.nextElementSibling, rendered.get('u498'));
    assert.deepEqual(transcriptStats.get(viewport), { total: 500, mounted: 3, virtualized: 497, measured: 0, estimated: 500, limit: 2 });
    assert.equal(view.select(index.turns, 0, true, true).length, 500);
    assert.equal(messages.querySelector('.transcript-spacer'), null);
    view.clear(); assert.equal(transcriptStats.has(viewport), false);
  } finally { controller.abort(); dom.window.close(); }
});
