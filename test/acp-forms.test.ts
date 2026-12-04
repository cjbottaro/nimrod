import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { formFields } from '../src/acp/forms';

test('ACP form fields require explicit valid answers and preserve typed enum values', () => {
  const dom = new JSDOM();
  try {
    const form = formFields(dom.window.document, { message: 'Choose', requestedSchema: {
      type: 'object', required: ['level', 'count'], properties: {
        level: { type: 'string', oneOf: [{ const: 'small', title: 'Same' }, { const: 'large', title: 'Same' }] },
        count: { type: 'integer', minimum: 1 }, optional: { type: 'boolean' },
      },
    } });
    assert.throws(() => form.answers());
    form.root.querySelector('select')!.selectedIndex = 2;
    const input = form.root.querySelector('input')!;
    input.value = '1.5'; assert.throws(() => form.answers());
    input.value = '2'; assert.deepEqual(form.answers(), { level: 'large', count: 2 });
  } finally { dom.window.close(); }
});
