import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexTranscriptHistory } from '../src/codex/transcript-history';
import type { CodexTurn } from '../src/codex/protocol';

const turn = (id: string): CodexTurn => ({ id, status: 'completed', itemsView: 'notLoaded', items: [] });
const item = (id: number) => ({ id: String(id), type: 'agentMessage' });

test('history loads a bounded suffix even inside one large turn, then walks backwards', async () => {
  let turnPages = 0;
  const calls: string[] = [];
  const history = new CodexTranscriptHistory(async (cursor, limit) => {
    turnPages++;
    assert.equal(limit, 4);
    return cursor ? { data: [turn('old')], nextCursor: null } : { data: [turn('new')], nextCursor: 'older' };
  }, async (turnId, cursor, limit) => {
    calls.push(`${turnId}:${cursor}`);
    const start = cursor === undefined ? turnId === 'new' ? 34 : 0 : Number(cursor);
    const end = Math.max(-1, start - limit);
    return { data: Array.from({ length: start - end }, (_, i) => ({ turnId, item: item(start - i) })), nextCursor: end < 0 ? null : String(end) };
  });
  const first = await history.load();
  assert.equal(first.itemPages, 4);
  assert.deepEqual(first.rows.map(row => row.item.id), Array.from({ length: 32 }, (_, i) => String(i + 3)));
  assert.equal(turnPages, 1);
  assert.equal(history.hasOlder, true);
  const second = await history.load();
  assert.deepEqual(second.rows.map(row => `${row.turn.id}:${row.item.id}`), ['old:0', 'new:0', 'new:1', 'new:2']);
  assert.deepEqual(calls, ['new:undefined', 'new:26', 'new:18', 'new:10', 'new:2', 'old:undefined']);
  assert.equal(history.hasOlder, false);
});

test('an older-page failure leaves the previous cursor available for explicit retry', async () => {
  let fail = true;
  const history = new CodexTranscriptHistory(async () => ({ data: [turn('new')], nextCursor: null }), async (turnId, cursor) => {
    if (cursor === 'old' && fail) throw new Error('page failed');
    return { data: [{ turnId, item: item(cursor ? 0 : 1) }], nextCursor: cursor ? null : 'old' };
  });
  await assert.rejects(history.load(), /page failed/);
  assert.equal(history.hasOlder, true);
  fail = false;
  assert.deepEqual((await history.load()).rows.map(row => row.item.id), ['0', '1']);
  assert.equal(history.hasOlder, false);
});

test('Resume follows empty metadata continuations and stops draining an active turn after terminal delivery', async () => {
  let active = true, itemPages = 0;
  const history = new CodexTranscriptHistory(async cursor => cursor
    ? { data: [{ ...turn('active'), status: 'inProgress' }], nextCursor: null }
    : { data: [], nextCursor: 'nonempty' }, async (turnId, _cursor, limit) => {
    itemPages++;
    if (itemPages === 2) active = false;
    return { data: Array.from({ length: limit }, (_, i) => ({ turnId, item: item(1000 - itemPages * 8 - i) })), nextCursor: String(itemPages) };
  });
  const initial = await history.load({ active: () => active, needsActiveTurn: () => false, seed() {} });
  assert.equal(initial.itemPages, 4);
  assert.equal(initial.rows.length, 32);
  assert.equal(history.hasOlder, true);
});

test('a repeating item cursor aborts the batch', async () => {
  const history = new CodexTranscriptHistory(async () => ({ data: [turn('new')], nextCursor: null }), async () => ({ data: [], nextCursor: 'same' }));
  await assert.rejects(history.load(), /repeated a cursor/);
  assert.equal(history.hasOlder, true);
});
