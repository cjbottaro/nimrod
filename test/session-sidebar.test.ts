import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createRoot, createSignal } from 'solid-js';
import { sessionTime, sessionIndicator, installSessionTimeRefresh, mountSessionRow, updateSessionRowTime } from '../src/session-sidebar';
import { SessionRecency } from '../src/session-recency';
import type { SessionListEntry } from '../src/session-list';

test('recency retains closed identities, ignores malformed entries and never reuses a replaced file identity', () => {
  const identity = { path: '/sessions/a', sessionId: 'a' };
  const recency = new SessionRecency({ '/sessions/a': { sessionId: 'a', lastUsed: 100 }, '/bad': null, '/invalid': { lastUsed: 200 }, '/date-overflow': { sessionId: 'a', lastUsed: Number.MAX_SAFE_INTEGER } });
  assert.equal(recency.get(identity), 100);
  assert.equal(recency.get({ ...identity, sessionId: 'replacement' }), 0);
  assert.equal(recency.record(identity, 50), false);
  assert.equal(recency.record(identity, 110), true);
  assert.equal(recency.record(identity, 110), false);
  assert.deepEqual(recency.dump(), { '/sessions/a': { sessionId: 'a', lastUsed: 110 } });
  assert.equal(new SessionRecency(JSON.parse(JSON.stringify(recency.dump()))).get(identity), 110);
  assert.equal(recency.record({ ...identity, sessionId: 'replacement' }, 20), true);
  assert.equal(recency.get(identity), 0);
  assert.equal(recency.delete(['/missing']), false);
  assert.equal(recency.delete(['/sessions/a']), true);
  assert.deepEqual(recency.dump(), {});
});

test('sidebar time uses minute precision, local dates, years when needed and handles unknown/future/invalid timestamps', () => {
  const now = new Date(2026, 6, 17, 12).getTime();
  assert.match(sessionTime(now, now, 'en-US'), /^Just now · Jul 17$/);
  assert.match(sessionTime(now - 59_999, now, 'en-US'), /^Just now · /);
  assert.match(sessionTime(now - 60_000, now, 'en-US'), /^1m · /);
  assert.match(sessionTime(now - 26 * 60_000, now, 'en-US'), /^26m · /);
  assert.match(sessionTime(now - 3_599_999, now, 'en-US'), /^59m · /);
  assert.match(sessionTime(now - 3_600_000, now, 'en-US'), /^1h · Jul 17$/);
  assert.match(sessionTime(now - 86_399_999, now, 'en-US'), /^23h · /);
  assert.match(sessionTime(now - 86_400_000, now, 'en-US'), /^1d · /);
  assert.match(sessionTime(now - 60 * 86_400_000, now, 'en-US'), /^60d · /);
  assert.match(sessionTime(now - 730 * 86_400_000, now, 'en-US'), /^730d · Jul 17, 2024$/);
  assert.match(sessionTime(now + 60_000, now, 'en-US'), /^Just now · /);
  for (const invalid of [0, undefined, NaN, Infinity, '1', Number.MAX_SAFE_INTEGER]) assert.equal(sessionTime(invalid, now), 'No message time');
});

test('state indicators have distinct idle/unread/input/error shapes and explicit lifecycle precedence', () => {
  assert.deepEqual(sessionIndicator({ inactive: true }), { state: 'inactive', label: 'Inactive', mark: '○' });
  assert.deepEqual(sessionIndicator({}), { state: 'ready', label: 'Ready', mark: '•' });
  assert.deepEqual(sessionIndicator({ unread: true }), { state: 'unread', label: 'Unread', mark: '◉' });
  assert.equal(sessionIndicator({ busy: true, unread: true }).state, 'working');
  assert.equal(sessionIndicator({ compacting: true, busy: true }).state, 'compacting');
  assert.equal(sessionIndicator({ pending: true }).state, 'sending');
  assert.equal(sessionIndicator({ inputCount: 1, busy: true }).mark, '?');
  assert.equal(sessionIndicator({ failed: true, inactive: true }).mark, '!');
  assert.equal(sessionIndicator({ blocked: true, failed: true }).state, 'recovery');
  for (const state of ['starting', 'reloading', 'closing', 'deleting'] as const) assert.equal(sessionIndicator({ [state]: true, failed: true }).state, state);
});

test('shared row updates preserve content nodes and expose open membership without a badge', () => {
  const dom = new JSDOM('');
  try {
    const row = dom.window.document.createElement('div');
    const presentation: SessionListEntry = { key: 'a', title: 'Long title', harnessLabel: 'Pi', timestamp: 100, status: 'working', open: true };
    const [entry, update] = createSignal(presentation);
    const { content, dispose } = createRoot(dispose => ({
      content: mountSessionRow(row, 'row-time', entry, { membership: () => entry().open }), dispose,
    }));
    assert.equal(content.rowLabel.textContent, 'Long title');
    assert.equal(row.querySelector('.session-row-badge'), null);
    assert.equal(row.getAttribute('aria-label'), 'Long title — Working — Open');
    assert.equal(row.getAttribute('aria-describedby'), `${content.rowTime.id} ${content.rowHarness.id}`);
    assert.equal(content.rowHarness.textContent, 'Pi');
    assert.equal(content.rowTime.parentElement!.textContent, `${sessionTime(100)} · Pi`);
    update({ ...presentation, title: 'Renamed' });
    assert.equal(row.querySelector('.session-indicator'), content.rowIndicator);
    assert.equal(row.querySelector('time'), content.rowTime);
    update({ ...presentation, title: 'Renamed', open: false });
    assert.equal(row.querySelector('.session-row-badge'), null);
    assert.equal(row.getAttribute('aria-label'), 'Renamed — Working');
    update({ ...presentation, title: 'Copilot conversation', harnessLabel: 'Copilot' });
    assert.equal(content.rowLabel.textContent, 'Copilot conversation');
    assert.equal(content.rowTime.parentElement!.textContent, `${sessionTime(100)} · Copilot`);
    assert.equal(row.querySelector('.session-row-harness'), content.rowHarness);
    updateSessionRowTime(content.rowTime, 100, 120_100);
    assert.equal(content.rowTime.parentElement!.textContent, `${sessionTime(100, 120_100)} · Copilot`);
    dispose();
    update(presentation);
    assert.equal(content.rowLabel.textContent, 'Copilot conversation');
  } finally { dom.window.close(); }
});

test('relative-time refresh runs once per minute/foreground transition, pauses while hidden and disposes', () => {
  const dom = new JSDOM('', { pretendToBeVisual: true });
  try {
    const win = dom.window;
    let scheduled!: () => void, interval = 0, cancelled = 0, refreshed = 0;
    win.setInterval = ((callback: () => void, delay: number) => { scheduled = callback; interval = delay; return 17; }) as typeof win.setInterval;
    win.clearInterval = id => { cancelled = id!; };
    let visibility = 'visible'; Object.defineProperty(win.document, 'visibilityState', { get: () => visibility });
    const dispose = installSessionTimeRefresh(win as unknown as Window, () => refreshed++);
    assert.equal(interval, 60_000); assert.equal(refreshed, 0);
    scheduled(); assert.equal(refreshed, 1);
    visibility = 'hidden'; scheduled(); win.document.dispatchEvent(new win.Event('visibilitychange')); assert.equal(refreshed, 1);
    visibility = 'visible'; win.document.dispatchEvent(new win.Event('visibilitychange')); win.dispatchEvent(new win.Event('focus')); assert.equal(refreshed, 3);
    dispose(); assert.equal(cancelled, 17);
    win.document.dispatchEvent(new win.Event('visibilitychange')); win.dispatchEvent(new win.Event('focus')); assert.equal(refreshed, 3);
  } finally { dom.window.close(); }
});
