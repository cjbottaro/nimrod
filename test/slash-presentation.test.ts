import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { installSlashCompletion, type SlashCommand } from '../src/pi/slash-completion';

const catalog: SlashCommand[] = [
  { name: 'review', description: 'Review changes', source: 'Skill' },
  { name: 'rename', description: 'Rename the session', source: 'GUI' },
  { name: 'compact', description: 'Compact context', source: 'Extension' },
];

function fixture() {
  const dom = new JSDOM('<div><textarea></textarea><div id="suggestions" role="listbox" hidden></div></div>', { pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const input = document.querySelector('textarea')!;
  const list = document.querySelector<HTMLElement>('#suggestions')!;
  const inserted: string[] = [];
  const completion = installSlashCompletion(input, list, text => inserted.push(text), raw => Array.isArray(raw) ? raw : []);
  completion.setCommands(catalog);
  input.focus();
  const options = () => Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
  return {
    window, input, list, completion, inserted, options,
    expectOptions(...expected: HTMLElement[]) {
      const actual = options();
      assert.equal(actual.length, expected.length);
      expected.forEach((option, i) => assert.equal(actual[i], option));
    },
    active: () => document.getElementById(input.getAttribute('aria-activedescendant') ?? ''),
    type(value: string) {
      input.value = value;
      input.setSelectionRange(value.length, value.length);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    key(key: string) {
      const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      return event.defaultPrevented;
    },
    close() { completion.dispose(); window.close(); },
  };
}

test('arrow selection updates the same suggestion nodes and keeps the selected option in view', () => {
  const f = fixture();
  try {
    f.type('/');
    const [review, rename, compact] = f.options();
    Object.defineProperty(f.list, 'clientHeight', { value: 24 });
    f.options().forEach((option, i) => {
      Object.defineProperty(option, 'offsetTop', { value: 24 * i });
      Object.defineProperty(option, 'offsetHeight', { value: 24 });
    });
    const changes = new f.window.MutationObserver(() => {});
    changes.observe(f.list, { attributes: true, childList: true, subtree: true });
    assert.equal(f.input.getAttribute('aria-expanded'), 'true');
    assert.equal(f.active(), review);
    assert.equal(f.key('ArrowUp'), true, 'selection wraps upward');
    assert.equal(f.active(), compact);
    assert.equal(f.list.scrollTop, 48);
    assert.equal(review.getAttribute('aria-selected'), 'false');
    assert.equal(compact.getAttribute('aria-selected'), 'true');
    assert.equal(f.key('ArrowDown'), true, 'selection wraps downward');
    assert.equal(f.active(), review);
    assert.equal(f.list.scrollTop, 0);
    assert.deepEqual(changes.takeRecords().map(change => change.attributeName), Array(4).fill('aria-selected'));
    f.expectOptions(review, rename, compact);
    assert.equal(f.input.ownerDocument.activeElement, f.input);
    assert.equal(f.input.value, '/');

    f.completion.refresh();
    f.completion.setCommands(catalog.map(command => ({ ...command, allowDuringAgentExecution: true })));
    assert.deepEqual(changes.takeRecords(), [], 'unchanged visible results do not write option DOM');
    changes.disconnect();
  } finally { f.close(); }
});

test('filtering and catalog reorder retain surviving suggestion identity, labels and pointer acceptance', () => {
  const f = fixture();
  try {
    f.type('/');
    const [review, rename, compact] = f.options();
    assert.match(compact.title, /^Compact context — provided by a Pi extension/);
    f.type('/re');
    f.expectOptions(review, rename);
    assert.equal(compact.isConnected, false);
    f.key('ArrowDown');
    assert.equal(f.active(), rename);
    const selectedId = rename.id;
    f.completion.setCommands([{ ...catalog[1], description: 'New description' }, catalog[0]]);
    f.expectOptions(rename, review);
    assert.equal(f.active(), rename);
    assert.equal(rename.id, selectedId);
    assert.equal(rename.title, 'New description');
    assert.equal(rename.querySelector('span')!.textContent, 'GUI · New description');

    const event = new f.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
    review.querySelector('span')!.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(f.input.ownerDocument.activeElement, f.input);
    assert.equal(f.input.value, '/review ');
    assert.deepEqual(f.inserted, ['/review ']);
    assert.equal(f.list.hidden, true);
    assert.equal(f.active(), null);
  } finally { f.close(); }
});

test('the suggestion root survives a temporary hide and cannot reopen after disposal', () => {
  const f = fixture();
  try {
    f.type('/');
    const [review, rename, compact] = f.options();
    f.input.dispatchEvent(new f.window.CompositionEvent('compositionstart'));
    assert.equal(f.list.hidden, true);
    assert.equal(f.input.getAttribute('aria-expanded'), 'false');
    assert.equal(f.active(), null);
    assert.equal(f.key('Tab'), false);
    f.input.dispatchEvent(new f.window.CompositionEvent('compositionend'));
    f.expectOptions(review, rename, compact);
    assert.equal(f.active(), review);
    f.completion.dispose();
    assert.equal(f.list.hidden, true);
    assert.equal(f.active(), null);
    assert.deepEqual(f.options(), []);
    f.completion.setActive(true);
    f.type('/');
    assert.equal(f.list.hidden, true);
    assert.equal(f.key('Tab'), false);
    assert.deepEqual(f.inserted, []);
  } finally { f.close(); }
});
