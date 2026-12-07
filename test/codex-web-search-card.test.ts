import '../src/bundled-card-renderers';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { ToolCardData } from '../src/card-plugin-api';
import { immutableSnapshot } from '../src/pi/immutable-snapshot';
import { disposeToolCard, renderToolCard, updateToolCard } from '../src/pi/tool-card';

const start = { type: 'webSearch', id: 'exec-fixture', query: '', action: null, results: null, startedAtMs: 10, completedAtMs: null };
function data(native: Record<string, unknown>, running = false): ToolCardData {
  const output = JSON.stringify(native, null, 2);
  return { source: { backend: 'codex' }, name: 'webSearch', native: immutableSnapshot(native), toolStatus: running ? 'running' : 'result',
    ...(running ? { executionOutput: output } : { resultOutput: output }) };
}
function fixture(initial: ToolCardData) {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const card = renderToolCard(doc, initial, doc.createElement('details'));
  doc.body.append(card);
  return { card, doc, update(next: ToolCardData) { updateToolCard(doc, card, next); }, close() { disposeToolCard(card); dom.window.close(); } };
}

test('Codex web search retains the invocation, filters all links and preserves exact raw output', () => {
  const f = fixture(data(start, true));
  try {
    const { card, doc } = f;
    const summary = card.querySelector('summary');
    const filter = card.querySelector<HTMLInputElement>('input[type=search]')!;
    const viewport = card.querySelector('.codex-web-results');
    const more = card.querySelector<HTMLButtonElement>('.codex-web-more')!;
    const raw = card.querySelector<HTMLDetailsElement>('.tool-raw-output')!;
    card.open = raw.open = true;
    assert.match(card.textContent!, /Waiting for search results/);
    assert.equal(card.querySelector('.tool-card-preview'), null);
    const results = Array.from({ length: 7 }, (_, i) => ({ title: `<b>Result ${i}</b>`, url: `https://${i === 6 ? 'docs' : 'examples'}.test/page/${i}`,
      snippet: i === 6 ? 'Distinct snippet' : 'Shared snippet', domain: 'untrusted.test', ref_id: `turn2search${i}`, type: 'text_result' }));
    const complete = data({ ...start, completedAtMs: 30, query: 'lossy preview ...', action: { type: 'search', query: null, queries: ['Exact first query', 'Exact second query'] },
      results: [...results, { ...results[0], ref_id: 'turn2view0', thumbnail_url: 'https://images.test/preview' },
        { title: 'Internal Error', ref_id: 'turn2view1' }, { title: 'Unsafe', url: 'javascript:alert(1)' }] });
    f.update(complete);
    assert.equal(card.querySelector('summary'), summary);
    assert.equal(card.querySelector('input'), filter);
    assert.ok(card.open && raw.open);
    assert.equal(card.querySelector('.tool-card-preview')?.textContent, 'Exact first query');
    assert.equal(card.querySelector('.codex-web-count')?.textContent, '+1 query · 7 links');
    assert.equal(card.querySelector('.codex-web-results'), viewport);
    const links = () => Array.from(viewport!.querySelectorAll('a'));
    const first = links()[0];
    assert.equal(first.textContent, '<b>Result 0</b>');
    assert.equal(links().length, 5);
    assert.equal(more.textContent, 'Show all 7 links');
    assert.ok(!viewport!.classList.contains('codex-web-results-expanded'));
    more.click();
    assert.ok(viewport!.classList.contains('codex-web-results-expanded'));
    assert.equal(links().length, 7);
    assert.equal(links()[0], first);
    assert.equal(card.querySelector('.codex-web-search img, .codex-web-search b'), null);
    assert.match(card.querySelector('.codex-web-notes')?.textContent ?? '', /2 records without a usable link\. Internal Error/);
    filter.focus(); filter.value = 'docs.test distinct'; filter.dispatchEvent(new doc.defaultView!.Event('input'));
    assert.deepEqual(links().map(link => link.href), ['https://docs.test/page/6']);
    assert.ok(!viewport!.classList.contains('codex-web-results-expanded'));
    f.update({ ...complete });
    assert.equal(doc.activeElement, filter);
    assert.equal(filter.value, 'docs.test distinct');
    assert.equal(raw.querySelector('pre')?.textContent, complete.resultOutput);
    filter.value = 'unmatched'; filter.dispatchEvent(new doc.defaultView!.Event('input'));
    assert.equal(links().length, 0);
    assert.equal(card.querySelector('[role=status]')?.textContent, 'No matching links');
  } finally { f.close(); }
});

test('Codex web search distinguishes empty, missing, interrupted and unknown action output', () => {
  const f = fixture(data({ ...start, query: 'first' }));
  try {
    const notes = () => f.card.querySelector('.codex-web-notes')?.textContent;
    assert.equal(notes(), 'Codex did not provide a result list.');
    f.update(data({ ...start, results: [], action: { type: 'search', query: 'exact' } }));
    assert.equal(notes(), 'No results returned.');
    f.update({ ...data(start, true), uiPhase: 'stopped' });
    assert.equal(notes(), '');
    assert.ok(f.card.querySelector('.tool-phase'));
    const other = data({ ...start, action: { type: 'openPage', url: 'https://example.test' } });
    f.update(other);
    assert.equal(f.card.querySelector('.codex-web-search'), null);
    assert.equal(f.card.querySelector('.card-plugin-body pre')?.textContent, other.resultOutput);
  } finally { f.close(); }
});
