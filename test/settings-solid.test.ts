import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { installKeybindingEditor } from '../src/keybinding-editor';
import type { KeyOverrides } from '../src/keybindings';
import { installRuntimeSettings } from '../src/settings';
import { installTypography } from '../src/typography-controls';
import { DEFAULT_TYPOGRAPHY } from '../src/typography';
import { applyModalAnimation } from '../src/modal-animation';
import { installModalMotion } from '../src/modal-motion';
import { stubDialogs } from './dialog-fixture';

function fixture() {
  const dom = new JSDOM(readFileSync('index.html', 'utf8'), { pretendToBeVisual: true });
  const win = dom.window, doc = win.document;
  stubDialogs(win);
  const get = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
  get<HTMLDialogElement>('settings-page').showModal();
  return { win, doc, get };
}

test('keybinding filtering and editing other actions preserve shortcut node identity', () => {
  const { win, doc, get } = fixture();
  const overrides: KeyOverrides = {};
  const editor = installKeybindingEditor(win as unknown as Window, doc.querySelector<HTMLElement>('.settings-content')!, {
    read: () => overrides, save: async () => {},
  });
  try {
    get('keybindings-section').hidden = false;
    const model = doc.querySelector<HTMLButtonElement>('.keybinding-row[data-action="model"] button')!;
    model.focus();
    overrides.new = [];
    editor.reload();
    assert.equal(doc.activeElement, model);
    assert.equal(model.isConnected, true);
    const search = get<HTMLInputElement>('keybinding-search');
    search.value = 'no such command'; search.dispatchEvent(new win.Event('input'));
    assert.equal(model.isConnected, false);
    assert.equal(doc.activeElement, search);
    search.value = ''; search.dispatchEvent(new win.Event('input'));
    assert.equal(model.isConnected, true);
    overrides.model = []; editor.reload();
    assert.equal(model.isConnected, false);
    model.click();
    assert.equal(get<HTMLDialogElement>('keybinding-recorder').open, false);
  } finally { editor.dispose(); win.close(); }
});

test('runtime inheritance refresh updates placeholders without touching a dirty caret or committing', () => {
  const { win, doc, get } = fixture();
  const pi = get<HTMLInputElement>('pi-path');
  const paths = { pi: '/old/pi', node: '/old/node' };
  let writes = 0;
  const runtime = installRuntimeSettings({ form: get('runtime-settings'), fields: get('runtime-fields'), pi, node: get('node-path'), status: get('runtime-status') }, {
    read: () => ({ version: 1, ...paths }), save: () => { writes++; },
    project: { overridden: () => false, inherited: () => paths, clear: async () => { writes++; return paths; } },
  });
  try {
    runtime.initialize(paths);
    pi.focus(); pi.value = '/draft/pi'; pi.setSelectionRange(1, 4);
    pi.dispatchEvent(new win.Event('input', { bubbles: true }));
    paths.pi = '/new/pi'; runtime.reload();
    assert.equal(pi.placeholder, '/new/pi'); assert.equal(pi.value, '/draft/pi');
    assert.equal(doc.activeElement, pi); assert.deepEqual([pi.selectionStart, pi.selectionEnd], [1, 4]);
    assert.equal(runtime.current().pi, paths.pi);
    runtime.resetField('pi'); assert.equal(pi.value, '');
    assert.equal(writes, 0);
  } finally { runtime.dispose(); win.close(); }
});

test('typography reload preserves an incomplete size and the nested picker search and sample', async () => {
  const { win, doc, get } = fixture();
  applyModalAnimation(doc.documentElement, { style: 'none', duration: 0 });
  const motion = installModalMotion(doc);
  const settings = { ...DEFAULT_TYPOGRAPHY };
  const controls = installTypography(doc.documentElement, {
    read: () => settings, save: async () => {}, reset: async () => {}, report() {},
    fonts: async () => [{ family: 'Retained Mono', monospace: true }],
  }, true);
  try {
    const size = get<HTMLInputElement>('conversation-font-size');
    size.value = ''; size.dispatchEvent(new win.Event('input'));
    get('monospace-font').click(); await Promise.resolve();
    const search = get<HTMLInputElement>('font-picker-search');
    const row = doc.querySelector('[role=option][aria-label="Retained Mono"]')!;
    search.value = 'mono'; search.dispatchEvent(new win.Event('input'));
    settings.conversationSize = 17; controls.reload();
    assert.equal(size.value, ''); assert.equal(doc.activeElement, search);
    assert.equal(search.value, 'mono'); assert.equal(row.isConnected, true);
    assert.equal(search.getAttribute('aria-activedescendant'), row.id);
    assert.equal(row.getAttribute('aria-selected'), 'true');
  } finally { controls.dispose(); motion.dispose(); win.close(); }
});
