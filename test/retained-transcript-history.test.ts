import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RetainedTranscriptHistory } from '../src/retained-transcript-history';
import type { ConversationViewMessage } from '../src/conversation-view-host';

const user = (i: number) => ({ key: `u${i}`, role: 'user', content: String(i) });
const saved = Array.from({ length: 300 }, (_, i) => user(i));

test('retained snapshots reveal chronologically and keep live tail, revisions and saved provenance distinct', () => {
  const history = new RetainedTranscriptHistory();
  const initial = history.present({ type: 'snapshot', retainedHistory: true, state: { messages: saved }, transcript: { base: 0, revision: 1 } });
  assert.equal(initial.state?.messages?.[0].key, 'u172');
  assert.equal(initial.state?.olderHistory, 'available');
  const raw = [...saved, user(300)];
  history.present({ type: 'snapshot', state: { messages: raw }, transcript: { base: 1, revision: 2 } });
  let page!: ConversationViewMessage;
  const publish = (input: ConversationViewMessage) => { page = history.present(input); };
  history.loadOlder(publish);
  assert.equal(page.state?.historyPrepend, 1);
  assert.equal(page.transcript?.revision, 2);
  assert.equal(page.transcript?.rows, undefined);
  assert.equal(page.state?.messages?.[0].key, 'u44');
  assert.equal(page.state?.messages?.[0].fromHistory, true);
  assert.equal(page.state?.messages?.at(-1), raw.at(-1));
  history.loadOlder(publish);
  assert.equal(page.state?.historyPrepend, 2);
  assert.equal(page.state?.messages?.length, 301);
  assert.equal(page.state?.olderHistory, undefined);
  history.present({ type: 'sessionReset' });
  history.loadOlder(() => assert.fail('a retired owner emitted history'));
});

test('dirty snapshots do not force lazy history reads and do not publish hidden dirty rows', () => {
  const history = new RetainedTranscriptHistory();
  history.present({ type: 'snapshot', retainedHistory: true, state: { messages: saved } });
  let reads = 0;
  const dirty = history.present({ type: 'snapshot', state: { get messages() { reads++; return saved; } },
    transcript: { base: 1, revision: 2, rows: [saved[5], saved[280]] } });
  assert.equal(reads, 0);
  assert.deepEqual(dirty.transcript?.rows, [saved[280]]);
  assert.equal(dirty.state?.messages?.length, 128);
  assert.equal(reads, 1);
});

test('structural replacement invalidates an obsolete frontier without treating its saved rows as new live messages', () => {
  const history = new RetainedTranscriptHistory();
  history.present({ type: 'snapshot', retainedHistory: true, state: { messages: saved } });
  const changed = [saved[3], ...saved.slice(180), user(300)];
  const snapshot = history.present({ type: 'snapshot', state: { messages: changed } });
  assert.equal(snapshot.state?.olderHistory, undefined);
  assert.equal(snapshot.state?.messages?.[0].fromHistory, true);
  assert.equal(snapshot.state?.messages?.at(-1), changed.at(-1));
});
