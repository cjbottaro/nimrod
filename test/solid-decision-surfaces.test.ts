import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createSignal, onCleanup } from 'solid-js';
import type { PalettePage } from '../src/command-palette';
import type { HarnessSessionHost } from '../src/harness-host';
import { createMcpInspector, type McpServerRow } from '../src/mcp-inspector';
import { createRetainedDecision } from '../src/retained-decision';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('retained decision separates queue counts, active content, and request cleanup', async () => {
  const { window } = new JSDOM('<main></main>');
  const host = window.document.querySelector('main')!;
  const events: string[] = [];
  let page: PalettePage | undefined, close: (() => void) | undefined, review: (() => void) | undefined;
  const picker = createRetainedDecision<string>({
    canPresent: () => true,
    changed: delta => events.push(`input:${delta}`),
    banner(count, run) { events.push(`banner:${count}`); review = count ? run : undefined; },
    start(dismiss) {
      let current = true;
      close = () => { if (!current) return; current = false; events.push('close'); host.replaceChildren(); dismiss(); };
      return { isCurrent: () => current, cancel: close, query: () => '', focus() {},
        remaining: value => events.push(`count:${value}`),
        show(value, context) { events.push('show'); page = value; host.replaceChildren(context); },
      };
    },
  }, 'Last');
  const [label, setLabel] = createSignal('First');
  const firstPreview = window.document.createElement('textarea');
  const first = picker.request(new AbortController().signal, control => {
    onCleanup(() => events.push('clean:first'));
    return { preview: firstPreview, choices: () => ({ items: [{ id: 'apply', label: label(), run: () => control.finish('ok') }] }) };
  });
  try {
    assert.deepEqual(events, ['input:1', 'banner:1', 'count:Last', 'show']);
    const stale = page!.items[0];
    firstPreview.value = 'draft';
    firstPreview.focus();
    const other = new AbortController();
    const second = picker.request(other.signal, () => ({ preview: window.document.createElement('p'), choices: () => ({ items: [] }) }));
    assert.equal(window.document.activeElement, firstPreview);
    assert.equal(page!.items[0], stale);
    assert.deepEqual(events.slice(-3), ['input:1', 'banner:2', 'count:1 more']);
    close!();
    picker.setActive(false); picker.setActive(true);
    assert.equal(host.childNodes.length, 0);
    review!();
    assert.equal(host.firstChild, firstPreview);
    assert.equal(firstPreview.value, 'draft');
    await stale.run();
    assert.equal(picker.pendingCount(), 2);
    setLabel('Updated');
    assert.equal(page!.items[0].label, 'Updated');
    assert.equal(host.firstChild, firstPreview);
    other.abort();
    assert.equal(await second, undefined);
    await page!.items[0].run();
    assert.equal(await first, 'ok');
    assert.deepEqual(events.slice(-4), ['clean:first', 'input:-1', 'close', 'banner:0']);
  } finally { picker.dispose(); window.close(); }
});

test('MCP action projection retains unrelated rows and never reconciles a retired page', async () => {
  let rendering: PalettePage | undefined, current = false, publications = 0;
  const host = {
    ownership: { token: 'test' },
    lifetime: { current: () => true, closing: () => false, reloading: () => false, deleting: () => false },
    ui: { canPresent: () => true, palette: { startInspection: () => {
      current = true;
      return { isCurrent: () => current, cancel: () => { current = false; }, show: (page: PalettePage) => { publications++; rendering = page; } };
    } } },
    effects: { changed() {}, resolve() {}, notice() {} },
  } as unknown as HarnessSessionHost;
  let finish: (row: McpServerRow) => void = () => {};
  const actionResult = new Promise<McpServerRow>(resolve => { finish = resolve; });
  let attempts = 0;
  const row: McpServerRow = { id: 'one', label: 'One', inspection: { fields: [] }, run() {}, serverActions: [
    { label: 'Reconnect', pending: 'Reconnecting…', execute() { attempts++; return actionResult; } },
  ] };
  const untouched: McpServerRow = { id: 'two', label: 'Two', inspection: { fields: [] }, run() {} };
  const session = {};
  const inspector = createMcpInspector(host, () => session, async () => ({ items: [row, untouched], count: 2 }));
  try {
    await inspector.run();
    const active = rendering!, stable = active.items[1];
    const execute = active.items[0].inspection!.actions![0].run;
    execute(); execute();
    assert.equal(rendering!.items[0].inspection!.feedback, 'Reconnecting…');
    assert.equal(rendering!.items[1], stable);
    assert.equal(attempts, 0);
    await Promise.resolve();
    assert.equal(attempts, 1);
    const before = publications;
    inspector.cancel();
    finish({ ...row, badge: 'Live' });
    await tick();
    assert.equal(publications, before);
  } finally { inspector.cancel(); }
});
