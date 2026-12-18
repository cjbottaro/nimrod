import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { batch } from 'solid-js';
import type { CardPlugin, ToolCardData } from '../src/card-plugin-api';
import { captureStreamingOutput, disposeToolCard, renderToolCard, restoreStreamingOutput, updateToolCard } from '../src/pi/tool-card';

test('batched mounted plugin updates see committed slots before returning; raw recovery stays exact', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const seen: (string | null)[] = [];
  let released = 0;
  const plugin: CardPlugin = {
    apiVersion: 2, id: 'fixture.sync', supports: () => true,
    mount(context) {
      return { update(data) {
        context.renderPresentation({ title: 'Command', outputDisclosure: 'Output', sections: [
          { key: 'result', label: 'Live', text: data.executionOutput! },
        ] });
        const pre = context.body.querySelector('pre');
        seen.push(pre?.textContent ?? null);
        if (pre) pre.textContent = 'Plugin summary';
      }, dispose() { released++; } };
    },
  };
  const first: ToolCardData = { name: 'fixture', toolStatus: 'running', executionOutput: 'one' };
  const details = doc.createElement('details');
  try {
    batch(() => {
      renderToolCard(doc, first, details, plugin); doc.body.append(details); details.open = true;
      const output = details.querySelector<HTMLDetailsElement>('.card-output-disclosure')!;
      const raw = details.querySelector<HTMLDetailsElement>('.tool-raw-output')!;
      const pre = output.querySelector('pre')!;
      const text = raw.querySelector('pre')!.firstChild;
      output.open = raw.open = true;
      Object.defineProperties(pre, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } });
      pre.scrollTop = 73; pre.focus();
      const inspection = captureStreamingOutput(details);
      assert.deepEqual(inspection, { top: 73, atBottom: false });
      updateToolCard(doc, details, { ...first, executionOutput: 'one two' });
      restoreStreamingOutput(details, inspection);
      assert.equal(details.querySelector('.card-output-disclosure'), output);
      assert.equal(details.querySelector('.tool-raw-output'), raw);
      assert.equal(doc.activeElement, pre);
      assert.equal(pre.scrollTop, 73);
      assert.equal(pre.textContent, 'Plugin summary');
      assert.equal(raw.querySelector('pre')!.firstChild, text);
      assert.equal(text?.textContent, 'one two');
      assert.equal(output.open && raw.open, true);
      assert.deepEqual(seen, ['one', 'one two']);
      disposeToolCard(details); disposeToolCard(details);
      updateToolCard(doc, details, { ...first, executionOutput: 'ignored' });
    });
    assert.equal(released, 1);
    assert.deepEqual(seen, ['one', 'one two']);
  } finally { disposeToolCard(details); dom.window.close(); }
});

test('synchronous card bindings skip unchanged fields and raw argument serialization on output updates', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const card = doc.createElement('details');
  let serializations = 0;
  // Count only JSON formatting, not the plugin boundary's immutable snapshot.
  const args = Object.defineProperty({ value: 'initial' }, 'toJSON', {
    value() { serializations++; return { value: 'initial' }; },
  });
  const first: ToolCardData = { name: 'fixture', toolStatus: 'running', arguments: args };
  try {
    renderToolCard(doc, first, card, { id: 'fixture.bindings', supports: () => true, mount: () => ({
      update: () => ({ title: 'Fixture', diffStats: { added: 1, removed: 0 }, sections: [] }),
      dispose() {},
    }) });
    const input = card.querySelector('.tool-raw-inputs pre')!;
    assert.match(input.textContent!, /initial/);
    assert.equal(serializations, 1);
    const observer = new dom.window.MutationObserver(() => {});
    observer.observe(card.querySelector('summary')!, { childList: true, attributes: true, subtree: true });
    batch(() => {
      updateToolCard(doc, card, { ...first, executionOutput: 'first' });
      updateToolCard(doc, card, { ...first, executionOutput: 'second' });
      assert.equal(serializations, 1);
      assert.equal(observer.takeRecords().length, 0);
      updateToolCard(doc, card, { ...first, arguments: { value: 'changed' } });
      assert.match(input.textContent!, /changed/);
    });
    observer.disconnect();
  } finally { disposeToolCard(card); dom.window.close(); }
});

test('pure presentation keeps keyed sections and members through streaming and metadata changes', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const details = doc.createElement('details');
  const first: ToolCardData = { name: 'fixture', arguments: { input: 'value' }, toolStatus: 'running', executionOutput: 'one' };
  try {
    renderToolCard(doc, first, details, { id: 'fixture.pure', supports: () => true, mount: () => ({
      update(data: Readonly<ToolCardData>) {
        const final = data.toolStatus === 'result';
        const raw = { key: 'result', label: final ? 'Result' : 'Live', text: data.executionOutput! };
        const note = { key: 'note', label: 'Note', text: 'Keep me' };
        return {
          title: 'Command', preview: final ? 'Complete' : undefined, diffStats: { added: 1, removed: 0 },
          inputDisclosure: { field: 'input', label: final ? 'Final input' : 'Input' },
          outputDisclosure: final ? 'Final output' : 'Output',
          sections: final ? [note, raw] : [raw, note],
          members: final ? [{ key: 'b', title: 'B' }, { key: 'a', title: 'A' }] : [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }],
        };
      }, dispose() {},
    }) });
    doc.body.append(details);
    const disclosure = details.querySelector<HTMLDetailsElement>('.card-output-disclosure')!;
    const input = details.querySelector<HTMLDetailsElement>(':scope > .tool-raw-inputs')!;
    const note = disclosure.querySelector('[data-output-kind="note"]');
    const result = disclosure.querySelector('[data-output-kind="result"] .tool-output')!;
    const firstText = result.firstChild;
    const member = details.querySelector('[data-member-key="a"]');
    disclosure.open = input.open = true;
    batch(() => updateToolCard(doc, details, { ...first, executionOutput: 'one two' }));
    assert.equal(result.firstChild, firstText);
    batch(() => {
      updateToolCard(doc, details, { ...first, toolStatus: 'result', executionOutput: 'done' });
      assert.equal(disclosure.querySelector('.tool-section'), note);
      assert.equal(disclosure.querySelector('[data-output-kind="result"] .tool-output'), result);
      assert.equal(result.textContent, 'done');
      assert.ok(result.classList.contains('tool-output-final'));
      assert.equal(details.querySelector('.card-plugin-members')?.lastElementChild, member);
      assert.equal(details.querySelector('.card-plugin-summary')?.lastElementChild?.className, 'tool-card-diff-stats');
      assert.match(details.querySelector('summary')?.getAttribute('aria-label') ?? '', /Complete. 1 line added/);
      assert.equal(details.querySelector('.card-output-disclosure'), disclosure);
      assert.equal(details.querySelector(':scope > .tool-raw-inputs'), input);
      assert.equal(disclosure.open && input.open, true);
      assert.equal(input.querySelector('summary')?.textContent, 'Final input');
    });
  } finally { disposeToolCard(details); dom.window.close(); }
});
