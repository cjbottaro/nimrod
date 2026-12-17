import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { installCommandPalette } from '../src/command-palette';
import { Dialogs } from '../src/dialogs';
import { formFields } from '../src/elicitation-form';
import { stubDialogs } from './dialog-fixture';

function fixture() {
  const { window } = new JSDOM(readFileSync('index.html', 'utf8'), { pretendToBeVisual: true });
  stubDialogs(window);
  return window;
}

test('a filtered palette retains the surviving option and updates marker and active descendant in place', async () => {
  const window = fixture(), doc = window.document;
  const dialog = doc.querySelector<HTMLDialogElement>('#command-palette')!;
  const palette = installCommandPalette(window as unknown as Window, dialog, {
    canOpen: () => true, commands: () => [], sessions: async () => ({ items: [] }), openSessions: () => ({ items: [] }),
  });
  try {
    const pending = palette.startSelection('Harness', () => {})!.chooseItems([
      { id: 'pi', label: 'Pi' }, { id: 'codex', label: 'Codex' },
    ], 'pi', undefined, 'selection');
    const list = doc.querySelector<HTMLElement>('#palette-list')!;
    const input = doc.querySelector<HTMLInputElement>('#palette-input')!;
    const codex = list.children[1], marker = codex.querySelector('.palette-selection-marker')!;
    input.value = 'codex';
    input.dispatchEvent(new window.Event('input'));
    assert.equal(list.firstElementChild, codex);
    assert.equal(codex.querySelector('.palette-selection-marker'), marker);
    assert.equal(codex.getAttribute('aria-selected'), 'true');
    assert.equal(input.getAttribute('aria-activedescendant'), codex.id);
    assert.equal(marker.textContent, '•');
    assert.equal(doc.activeElement, input);
    assert.equal(input.value, 'codex');
    palette.close();
    assert.equal(await pending, undefined);
  } finally { palette.dispose(); window.close(); }
});

test('disposing host dialogs settles active and queued requests without resuming the queue', async () => {
  const window = fixture(), { document } = window;
  const dialogs = new Dialogs(document);
  try {
    const first = dialogs.input('First', 'original');
    const queued = dialogs.confirm('Second', 'Do not open after disposal');
    await Promise.resolve();
    const dialog = document.querySelector<HTMLDialogElement>('#host-dialog')!;
    assert.equal(dialog.open, true);
    assert.equal(document.activeElement, document.querySelector('#host-dialog-input'));
    dialogs.dispose();
    assert.equal(await first, undefined);
    assert.equal(await queued, false);
    assert.equal(dialog.open, false);
    assert.equal(document.querySelector('#host-dialog-title')!.textContent, 'First');
  } finally { dialogs.dispose(); window.close(); }
});

test('elicitation feedback and native controls survive detaching a pending form', () => {
  const window = fixture(), { document } = window;
  const form = formFields(document, { requestedSchema: { type: 'object', properties: { answer: { type: 'string' } } } }, true);
  try {
    document.body.append(form.root);
    const input = form.root.querySelector('input')!;
    const feedback = form.root.querySelector('[role="status"]')!;
    assert.throws(form.answers);
    assert.equal(document.activeElement, input);
    form.root.remove();
    document.body.append(form.root);
    assert.equal(form.root.querySelector('[role="status"]'), feedback);
    assert.match(feedback.textContent!, /enter your own answer/);
    input.value = ' typed answer ';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(feedback.textContent, '');
    assert.deepEqual(form.answers(), { answer: ' typed answer ' });
  } finally { form.dispose(); window.close(); }
});
