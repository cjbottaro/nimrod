// node --import tsx test/benchmarks/claude-streaming.mjs [trusted checkout]
// Diagnostic only. Drive the real adapter and mounted renderer, with no SDK
// process, IPC, timers for presentation, or model. Never compare absolute CI times.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const root = resolve(process.argv[2] ?? '.');
const load = path => import(pathToFileURL(resolve(root, path)).href);
await load('test/solid-client.mjs');
const { harnessHostFixture } = await load('test/harness-fixture.ts');
const { webviewHtml } = await load('test/view-fixture.ts');
const { mountConversationView } = await load('src/conversation-view.ts');
const { createClaudeSession } = await load('src/claude/session.ts');

async function sample(length) {
  const fixture = harnessHostFixture();
  const { window } = new JSDOM(webviewHtml(), { pretendToBeVisual: true });
  const frames = new Map();
  let serial = 0, receive, send, historyReads = 0;
  window.requestAnimationFrame = callback => { frames.set(++serial, callback); return serial; };
  window.cancelAnimationFrame = id => frames.delete(id);
  function flush() {
    for (const [id, callback] of frames) {
      frames.delete(id);
      callback(0);
    }
  }

  const history = Array.from({ length }, (_, i) => ({
    type: 'user', uuid: 'history-' + i, message: { content: 'Saved turn ' + i },
  }));
  const session = createClaudeSession(fixture.host, {
    mode: 'resume', reference: { kind: 'claude-code', sessionId: 'fixture' },
  }, () => true, publish => {
    send = event => publish({ kind: 'event', ids: [], event: { type: 'stream_event', event } });
    return {
      token: 'fixture', async start() {}, async stop() {},
      async request(method) {
        assert.equal(method, 'open');
        return { sessionId: 'fixture', history, skills: [], models: [{ value: 'm', label: 'M' }], model: 'm' };
      },
    };
  }, () => undefined);
  const view = mountConversationView({
    interaction: session.conversation.interaction, messageInput: session.conversation.messageInput,
    commands: session.commands, getState() {}, setState() {}, onMessage(listener) { receive = listener; },
    postMessage(message) { assert.notEqual(message.type, 'renderError', String(message.error)); },
  }, window.document.body);
  function deliver() {
    for (const message of fixture.publications.splice(0)) {
      if (message.state) message.state = new Proxy(message.state, {
        get(target, key) { if (key === 'messages') historyReads++; return Reflect.get(target, key); },
      });
      receive(message);
    }
    flush();
  }
  try {
    await session.lifecycle.connect();
    send({ type: 'message_start', message: { id: 'reply' } });
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'start' } });
    deliver();
    const articles = window.document.querySelectorAll('article.message');
    assert.equal(articles.length, length + 1);
    const reply = articles[length];
    const samples = [];
    // One warmup burst then five equal batches of 32 one-delta paints.
    for (let round = 0; round < 6; round++) {
      historyReads = 0;
      const start = performance.now();
      for (let i = 0; i < 32; i++) {
        send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' x' } });
        deliver();
      }
      const ms = performance.now() - start;
      if (round) samples.push(ms);
      assert.ok(reply.isConnected);
      assert.equal(reply.querySelector('.markdown').textContent.trim(), 'start' + ' x'.repeat(32 * (round + 1)));
    }
    console.log(JSON.stringify({ root, length, paints: 32, medianMs: +samples.sort((a, b) => a - b)[2].toFixed(1), historyReads }));
  } finally {
    view.dispose();
    window.close();
    fixture.dom.window.close();
  }
}

for (const length of [20, 500]) await sample(length);
