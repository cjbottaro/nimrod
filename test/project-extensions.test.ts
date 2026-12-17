import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { ACTIONS, readKeyOverrides, registerExtensionAction } from '../src/keybindings';
import { paintExtensionIndicators } from '../src/project-extensions';

test('extension shortcut overrides survive registry release', () => {
  assert.ok(!ACTIONS.some(action => ['Link pull request…', 'Refresh PR status'].includes(action.label)));
  const id = 'extension-example:inspect';
  const unregister = registerExtensionAction({ id, label: 'Inspect status…', context: 'session', defaults: [] });
  try {
    assert.ok(ACTIONS.some(action => action.id === id));
    assert.throws(() => registerExtensionAction({ id, label: 'Duplicate', context: 'session', defaults: [] }));
  } finally { unregister(); }
  assert.ok(!ACTIONS.some(action => action.id === id));
  assert.deepEqual(readKeyOverrides({ [id]: ['primary+shift+y'] }), { [id]: ['primary+shift+y'] });
});

test('a row can show lifecycle, review verdict and head-change together', () => {
  const dom = new JSDOM('<span></span>');
  try {
    const node = dom.window.document.querySelector('span')!;
    const row = { indicators: [{ icon: 'status', tone: 'green', label: 'Open', path: 'M0 0L16 16' }, { icon: 'x', tone: 'red', label: 'Changes requested' }, { icon: 'sync', tone: 'amber', label: 'Head changed' }] } as const;
    paintExtensionIndicators(node, { indicators: [...row.indicators] });
    assert.equal(node.children.length, 3);
    assert.equal(node.textContent, '×↻');
    assert.equal(node.getAttribute('aria-label'), 'Open · Changes requested · Head changed');
    const first = node.firstChild;
    paintExtensionIndicators(node, { indicators: [...row.indicators] });
    assert.equal(node.firstChild, first);
    paintExtensionIndicators(node);
    assert.equal(node.hidden, true);
  } finally { dom.window.close(); }
});
