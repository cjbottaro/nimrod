import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { onCleanup } from 'solid-js';
import { installCommandPalette } from '../src/command-palette';
import type { HarnessSessionHost } from '../src/harness-host';
import { createMcpInspector, type McpServerRow } from '../src/mcp-inspector';
import { stubDialogs } from './dialog-fixture';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function fixture(row: McpServerRow) {
  const { window } = new JSDOM(`<button id="opener">Open</button><dialog>
    <h2 id="palette-title"></h2><div><input id="palette-input"></div>
    <div id="palette-list"></div><p id="palette-status"></p>
    <footer><button id="palette-back">Back</button><button id="palette-refresh">Retry</button>
    <button id="palette-create">Create</button><span id="palette-hint"></span></footer>
  </dialog>`, { pretendToBeVisual: true });
  stubDialogs(window);
  const { document } = window;
  const dialog = document.querySelector('dialog')!;
  const input = document.querySelector<HTMLInputElement>('#palette-input')!;
  const opener = document.querySelector<HTMLButtonElement>('#opener')!;
  opener.focus();
  const palette = installCommandPalette(window as unknown as Window, dialog, {
    canOpen: () => true,
    commands: () => [{ id: 'command', label: 'Some command', detail: 'Details', run() {} }],
    sessions: async () => ({ items: [] }), openSessions: () => ({ items: [] }),
  });
  const host = {
    ownership: { token: 'test' },
    lifetime: { current: () => true, closing: () => false, reloading: () => false, deleting: () => false },
    ui: { canPresent: () => true, palette },
    effects: { changed() {}, resolve() {}, notice() {} },
  } as unknown as HarnessSessionHost;
  const session = {};
  const inspector = createMcpInspector(host, () => session, async () => ({ items: [row], count: 1 }));
  return { window, document, dialog, opener, palette, inspector, input,
    details: dialog.querySelector<HTMLElement>('#palette-inspection')!,
    list: dialog.querySelector<HTMLElement>('#palette-list')!,
    dispose() { inspector.cancel(); palette.dispose(); window.close(); },
  };
}

test('inspection patches focused actions and literal details while feedback settles', async () => {
  let attempts = 0;
  let confirm!: (value: McpServerRow) => void;
  const report = new Promise<McpServerRow>(resolve => { confirm = resolve; });
  const row: McpServerRow = { id: 'server', label: 'Server', badge: 'Failed', run() {},
    inspection: { fields: [['Connection', 'Failed']], text: 'Reported detail' },
    serverActions: [{ label: 'Check connection', pending: 'Checking…', execute() {
      if (++attempts === 1) return Promise.reject(new Error('Status unavailable'));
      if (attempts === 2) return report;
      return Promise.resolve({ ...row, badge: 'Live', serverActions: undefined });
    } }],
  };
  const f = fixture(row);
  try {
    await f.inspector.run();
    const action = f.details.querySelector('button')!;
    const title = f.details.querySelector('h3')!;
    const field = f.details.querySelector('dd')!;
    const text = f.details.querySelector('pre')!;
    const feedback = f.details.querySelector('[role=status]')!;
    const option = f.list.firstElementChild;
    action.focus(); action.click(); action.click();
    assert.equal(f.details.querySelector('button'), action);
    assert.equal(action.getAttribute('aria-disabled'), 'true');
    assert.equal(feedback.textContent, 'Checking…');
    assert.equal(f.document.activeElement, action);
    await tick();
    assert.equal(attempts, 1);
    assert.equal(action.hasAttribute('aria-disabled'), false);
    assert.match(feedback.textContent!, /Status unavailable/);
    assert.equal(f.document.activeElement, action);
    action.click();
    confirm({ ...row, badge: 'Live', inspection: { fields: [['Connection', 'Live']], text: 'Reported detail' } });
    await tick();
    assert.equal(attempts, 2);
    assert.equal(f.details.querySelector('h3'), title);
    assert.equal(f.details.querySelector('dd'), field);
    assert.equal(f.details.querySelector('pre'), text);
    assert.equal(f.details.querySelector('button'), action);
    assert.equal(f.details.querySelector('[role=status]'), feedback);
    assert.equal(f.list.firstElementChild, option);
    assert.equal(field.textContent, 'Live');
    assert.equal(f.document.activeElement, action);
    action.click();
    await tick();
    assert.equal(attempts, 3, 'a retained button uses the latest confirmed row');
    assert.equal(f.details.querySelector('button'), null);
    assert.equal(f.document.activeElement, f.input, 'if the action is gone, focus returns to the filter');
    f.palette.close();
    assert.equal(f.document.activeElement, f.opener);
    assert.equal(f.list.childElementCount, 0);
    assert.equal(f.details.childElementCount, 0);
  } finally { f.dispose(); }
});

for (const exit of ['Back', 'Escape', 'replacement', 'native close', 'dispose'] as const) {
  test(`${exit} releases an inspection immediately and withdraws an undispatched action`, async () => {
    let retired = 0, attempts = 0;
    const row: McpServerRow = { id: 'server', label: 'Server', run() {}, inspection: { fields: [] },
      serverActions: [{ get label() { onCleanup(() => retired++); return 'Reconnect'; }, pending: 'Reconnecting…', async execute() { attempts++; return row; } }],
    };
    const f = fixture(row);
    try {
      await f.inspector.run();
      const action = f.details.querySelector('button')!;
      const option = f.list.firstElementChild!;
      action.click();
      assert.equal(attempts, 0);
      if (exit === 'Back') f.dialog.querySelector<HTMLButtonElement>('#palette-back')!.click();
      else if (exit === 'Escape') f.input.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      else if (exit === 'replacement') f.palette.startBrowse('Notes', () => {});
      else if (exit === 'native close') f.dialog.close();
      else f.palette.dispose();
      assert.equal(retired, 1, 'disposes the per-page Solid projection before settlement');
      assert.equal(action.isConnected, false);
      assert.equal(option.isConnected, false);
      action.click();
      await tick();
      assert.equal(attempts, 0);
      assert.equal(retired, 1);
    } finally { f.dispose(); }
  });
}
