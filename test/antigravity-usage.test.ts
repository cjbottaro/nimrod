import assert from 'node:assert/strict';
import test from 'node:test';
import { createAntigravityQuotaReader, projectAntigravityQuota } from '../src/antigravity/usage';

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

test('project quota coalesces turns, reads once on the trailing edge, and cancels when unobserved', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0, calls = 0;
  const scheduler = createAntigravityQuotaReader(async () => { calls++; return undefined; }, 60_000, () => now);
  const observer = () => ({ value() {}, failed() {} });
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
  const advance = (ms: number) => { now += ms; t.mock.timers.tick(ms); };
  const stop = scheduler.subscribe(observer()), stopSecond = scheduler.subscribe(observer());
  try {
    await flush();
    assert.equal(calls, 1);
    scheduler.refresh(false);
    advance(20_000);
    scheduler.refresh(false);
    advance(39_999);
    assert.equal(calls, 1);
    advance(1);
    assert.equal(calls, 2);
    await flush();

    scheduler.refresh(false);
    scheduler.refresh(true);
    assert.equal(calls, 3, 'manual refresh bypasses cooldown and consumes pending work');
    await flush();
    scheduler.refresh(false);
    stop();
    stopSecond();
    advance(60_000);
    assert.equal(calls, 3);
  } finally { stop(); stopSecond(); t.mock.timers.reset(); }
});
