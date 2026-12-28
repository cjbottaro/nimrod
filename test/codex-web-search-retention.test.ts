import '../src/bundled-card-renderers';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { batch } from 'solid-js';
import type { ToolCardData } from '../src/card-plugin-api';
import { disposeToolCard, renderToolCard, updateToolCard } from '../src/pi/tool-card';

function snapshot(results: readonly { url: string; title: string; snippet?: string }[]): ToolCardData {
  const native = { type: 'webSearch', id: 'retained-search', action: { type: 'search', query: 'Original query' }, results };
  return { source: { backend: 'codex' }, name: 'webSearch', toolStatus: 'result', native, resultOutput: JSON.stringify(native, null, 2) };
}

const result = (index: number) => ({ url: `https://links.test/${index}`, title: `Result ${index}`, snippet: `Snippet ${index}` });

test('ordinary search collapse releases results but retains filter and Show all', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document, card = doc.createElement('details');
  doc.body.append(card);
  const toggle = (open: boolean) => { card.open = open; card.dispatchEvent(new dom.window.Event('toggle')); };
  try {
    renderToolCard(doc, snapshot(Array.from({ length: 9 }, (_, i) => result(i))), card, undefined, undefined, { lazy: true });
    assert.equal(card.querySelector('.codex-web-results'), null);
    toggle(true);
    const filter = card.querySelector<HTMLInputElement>('input[type=search]')!;
    filter.value = 'snippet'; filter.dispatchEvent(new dom.window.Event('input'));
    card.querySelector<HTMLButtonElement>('.codex-web-more')!.click();
    toggle(false);
    assert.equal(card.querySelector('.codex-web-results'), null);
    toggle(true);
    assert.equal(card.querySelector<HTMLInputElement>('input[type=search]')!.value, 'snippet');
    assert.equal(card.querySelector('.codex-web-more')?.getAttribute('aria-expanded'), 'true');
    assert.equal(card.querySelectorAll('.codex-web-results a').length, 9);
  } finally { disposeToolCard(card); dom.window.close(); }
});

test('Codex search patches fresh native snapshots without replacing surviving links or moving focus', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const card = renderToolCard(doc, snapshot(Array.from({ length: 7 }, (_, i) => result(i))), doc.createElement('details'));
  doc.body.append(card);
  try {
    const viewport = card.querySelector<HTMLElement>('.codex-web-results')!;
    const more = card.querySelector<HTMLButtonElement>('.codex-web-more')!;
    const raw = card.querySelector<HTMLDetailsElement>('.tool-raw-output')!;
    card.open = raw.open = true;
    more.click();
    const links = () => [...viewport.querySelectorAll('a')];
    const [first, , focused, , , removed, last] = links();
    const untouchedTitle = first.firstChild;
    const focusedRow = focused.closest('li');
    focused.focus();
    viewport.scrollTop = 42;

    const better = { ...result(2), title: 'Updated result', snippet: 'Unique match' };
    const duplicate = { ...result(2), url: 'https://LINKS.test:443/2', title: 'Duplicate should not win' };
    const results = [result(6), result(7), result(3), result(0), result(4), better, duplicate, result(1)];
    const next = snapshot(results);
    batch(() => {
      updateToolCard(doc, card, next);
      // The card host reads presentation and restores scroll within updateToolCard, not after batch flush.
      assert.deepEqual(links().map(link => link.href), results.filter(item => item !== duplicate).map(item => item.url));
      assert.equal(links()[0], last);
      assert.equal(links()[3].firstChild, untouchedTitle);
      assert.equal(links()[5], focused);
      assert.equal(focused.closest('li'), focusedRow);
      assert.equal(focused.textContent, better.title);
      assert.equal(focusedRow?.querySelector('p')?.textContent, better.snippet);
      assert.equal(doc.activeElement, focused);
      assert.ok(!removed.isConnected);
      assert.equal(more.getAttribute('aria-expanded'), 'true');
      assert.equal(viewport.scrollTop, 42);
      assert.ok(card.open && raw.open);
      assert.equal(raw.querySelector('pre')?.textContent, next.resultOutput);
    });

    const filter = card.querySelector<HTMLInputElement>('input[type=search]')!;
    filter.focus();
    filter.value = 'links.test unique';
    filter.setSelectionRange(3, 8);
    filter.dispatchEvent(new dom.window.Event('input'));
    assert.deepEqual(links(), [focused]);
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    updateToolCard(doc, card, snapshot(results.map(item => ({ ...item }))));
    assert.deepEqual(links(), [focused]);
    assert.equal(doc.activeElement, filter);
    assert.equal(filter.value, 'links.test unique');
    assert.equal(filter.selectionStart, 3);
    assert.equal(filter.selectionEnd, 8);
  } finally {
    disposeToolCard(card);
    dom.window.close();
  }
});
