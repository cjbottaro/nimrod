import assert from 'node:assert/strict';
import test from 'node:test';
import { formatQuota } from '../src/usage-limits';

test('quota preserves empty and exhausted windows and omits unavailable measurements', () => {
  assert.equal(formatQuota([{ label: 'Weekly', used: null }]), undefined);
  const quota = formatQuota([
    { label: '5h', used: 0 },
    { label: '7d', used: 100, reset: 2_000_000_000_000 },
    { label: 'Unknown', used: '0' },
  ]);
  assert.equal(quota?.text, '5h 100% left · 7d 0% left');
  assert.match(quota?.title ?? '', /7d 0% left \(resets /);
});
