import assert from 'node:assert/strict';
import test from 'node:test';
import { projectAntigravityQuota } from '../src/antigravity/usage';

test('compact Antigravity quota uses the lowest reported bucket per window and keeps group detail', () => {
  const quota = projectAntigravityQuota([
    { group: 'A', window: 'weekly', remaining: 0.806, reset: '2026-12-22T00:23:59Z' },
    { group: 'A', window: '5h', remaining: 1, reset: null },
    { group: 'B', window: '5h', remaining: 0.497, reset: null },
  ]);
  assert.equal(quota?.text, '5h 50% · 7d 81% left');
  assert.match(quota?.title ?? '', /A 7d 81% left.*B 5h 50% left/);
  assert.equal(projectAntigravityQuota([]), undefined);
});
