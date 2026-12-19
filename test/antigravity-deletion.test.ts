import assert from 'node:assert/strict';
import test from 'node:test';
import { antigravityDeletion } from '../src/antigravity/session-deletion';
import type { SessionDeletionContext } from '../src/session-deletion-operation';

const id = '01234567-89ab-4cde-8123-456789abcdef', key = `antigravity:"${id}"`;
function fixture(opts: { listed?: boolean[]; created?: boolean; cancel?: boolean; stopFail?: boolean; uncertain?: boolean } = {}) {
  const events: string[] = [], listings = opts.listed ?? [true, true, true];
  const context: SessionDeletionContext = {
    signal: new AbortController().signal, loadingReview() { events.push('loading'); },
    changed() {}, closeReview() {}, recovered() {}, error: assert.fail,
    hasLocalEntry: () => false, async detachLocalEntry() { assert.fail('Unexpected local entry removal'); },
    lock(targets, executing) { assert.deepEqual(targets, [{ key, draftScope: key }]); events.push(executing ? 'execute' : 'lock'); },
    async review(data) { assert.deepEqual(data.sessions, [{ key, title: 'Target' }]); events.push('review'); return !opts.cancel; },
    progress: phase => events.push(phase), async stop() { events.push('stop'); if (opts.stopFail) throw Error('Stop failed'); },
    removed(targets) { assert.deepEqual(targets, [{ key, draftScope: key }]); events.push('removed'); },
  };
  const source = antigravityDeletion({
    available: () => true,
    async listed(current) { assert.equal(current, id); events.push('list'); return listings.shift() ?? false; },
    async preview(current, listed) { assert.equal(current, id); events.push('preview');
      if (!listed && !opts.created) throw Error('Unconfirmed project');
      return { ticket: 'opaque', requiresCatalog: !opts.created }; },
    async remove(ticket) { assert.equal(ticket, 'opaque'); events.push('delete'); if (opts.uncertain) throw Error('Unknown outcome'); },
    async release(ticket) { assert.equal(ticket, 'opaque'); events.push('release'); },
  }, context);
  return { source, events, run: () => source.operation({ kind: 'antigravity', sessionId: id }, 'Target')!.run() };
}
test('Antigravity deletion reviews, revalidates, stops and cleans only on authoritative success', async () => {
  const f = fixture(); await f.run();
  assert.deepEqual(f.events, ['lock','loading','list','preview','review','list','execute','stopping','stop','list','deleting','delete','removed','release']);
  const fresh = fixture({ listed: [false], created: true }); await fresh.run();
  assert.ok(fresh.events.includes('removed'), 'native birth evidence is accepted even if untouched history is unlisted');
  assert.equal(f.source.operation({ kind: 'copilot-sdk', sessionId: id }, '') , undefined);
  assert.equal(f.source.operation({ kind: 'antigravity', sessionId: '--yes' }, '')!.supported, false);
});
test('review cancellation, scope changes, failed stop and ambiguous results never clean local state', async () => {
  const cancelled = fixture({ cancel: true }); await cancelled.run();
  assert.deepEqual(cancelled.events.slice(-2), ['review', 'release']);
  for (const opts of [{ listed: [false] }, { listed: [true,false] }, { listed: [true,true,false] }, { stopFail: true }, { uncertain: true }]) {
    const f = fixture(opts); await assert.rejects(f.run());
    assert.equal(f.events.includes('removed'), false);
    assert.equal(f.events.filter(e => e === 'delete').length, opts.uncertain ? 1 : 0);
  }
});
