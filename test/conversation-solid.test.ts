import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { mountConversationView, type ConversationViewMessage } from '../src/conversation-view';
import { temporaryAttachmentStore } from '../src/attachment-store';
import { webviewHtml } from './view-fixture';

test('retained conversation bindings use the supplied document for draft, dirty frames and attachment lifetimes', async () => {
  const { window } = new JSDOM(webviewHtml(), { pretendToBeVisual: true });
  const { document } = window;
  let frameId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  window.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  window.cancelAnimationFrame = id => { frames.delete(id); };
  const flush = () => {
    while (frames.size) {
      const [id, frame] = frames.entries().next().value!;
      frames.delete(id); frame(0);
    }
  };
  const revoked: string[] = [];
  Object.assign(window.URL, { createObjectURL: () => 'blob:retained', revokeObjectURL: (url: string) => revoked.push(url) });
  const images = new Map<string, Blob>();
  const store = temporaryAttachmentStore(images, async () => {});
  const image = await store.put(new Blob(['x'], { type: 'image/png' }), 'Draft image');
  const controls: unknown[] = [];
  let reads = 0, policyCalls = 0, writes = 0;
  let receive!: (message: ConversationViewMessage) => void;
  const view = mountConversationView({
    getState: () => ({ attachments: [image], recovered: [{ kind: 'steering', text: 'recovered' }] }),
    setState(value) { writes++; store.retainDraft(value); },
    onMessage(listener) { receive = listener; },
    postMessage(message) {
      assert.notEqual(message.type, 'renderError', String(message.error));
      if (message.type === 'selectControl') controls.push(message.id);
    },
    messageInput: { capabilities: () => ({}), submit: async () => {} },
    attachments: { ...store, get(reference) { reads++; return store.get(reference); } },
    interaction: {
      label: 'Fixture', commands: () => [], keyboardMode: () => undefined,
      prepare: () => ({ kind: 'reject', error: 'Not sending' }),
      composer() { policyCalls++; return { hint: 'Fixture hint', stopLabel: 'Stop fixture' }; },
    },
  }, document.body);
  try {
    await Promise.resolve();
    const row = { role: 'assistant', key: 'a', content: 'first' };
    const statusArea = { controlsLabel: 'Preferences',
      controls: [{ id: 'mode', label: 'Plan', title: 'Select mode', disabled: false }],
      capabilities: { metrics: { label: 'Usage' } },
      metrics: '1k', metricParts: [{ actionId: 'tier', text: '1k' }] };
    receive({ type: 'snapshot', state: { messages: [row], statusArea }, transcript: { base: 0, revision: 1 } });
    flush();
    const policyBefore = policyCalls;
    const field = document.querySelector<HTMLTextAreaElement>('#prompt')!;
    const remove = document.querySelector<HTMLButtonElement>('.composer-attachments button')!;
    const metric = document.querySelector<HTMLButtonElement>('#session-metrics button')!;
    const mode = document.querySelector<HTMLButtonElement>('#status-controls [data-control-id="mode"]')!;
    const restore = document.querySelector<HTMLButtonElement>('#queue-activity button')!;
    const article = document.querySelector('article')!;
    assert.notEqual(document, globalThis.document, 'the template document is not the mounted destination');
    assert.equal(remove.ownerDocument, document);
    assert.equal(metric.ownerDocument, document);
    field.value = 'editing'; field.dispatchEvent(new window.Event('input')); flush();
    metric.focus();
    const delta = (base: number, content: string) => receive({ type: 'snapshot', state: {
      get messages(): never { throw new Error('Dirty paint must not materialize history'); },
      statusArea: { ...statusArea, metricsTitle: content },
    }, transcript: { base, revision: base + 1, rows: [{ ...row, content }] } });
    delta(1, 'second'); delta(2, 'third');
    assert.equal(frames.size, 1);
    view.setActive(false);
    mode.click(); metric.click(); restore.click();
    assert.deepEqual(controls, []);
    assert.equal(field.value, 'editing');
    assert.ok(images.has(image.id), 'hiding the session retains its draft bytes');
    assert.equal(frames.size, 0);
    delta(3, 'fourth');
    assert.match(article.textContent!, /first/);
    view.setActive(true);
    assert.equal(document.querySelector('article'), article);
    assert.match(article.textContent!, /fourth/);
    assert.equal(document.activeElement, metric);
    assert.equal(metric.parentElement?.title, 'fourth');
    assert.equal(field.value, 'editing');
    assert.equal(policyCalls, policyBefore);
    mode.click(); metric.click(); restore.click();
    assert.deepEqual(controls, ['mode', 'tier'], 'adopted controls dispatch to the mounted host');
    assert.equal(field.value, 'editing\nrecovered');
    assert.equal(restore.isConnected, false);
    receive({ type: 'deletionLock', locked: true });
    assert.ok(remove.disabled && field.readOnly);
    receive({ type: 'deletionLock', locked: false });
    assert.equal(document.querySelector('.composer-attachments button'), remove);
    assert.equal(reads, 1);
    const beforeDispose = writes;
    view.dispose();
    assert.equal(images.size, 0, 'closing the view releases unsent temporary images');
    field.dispatchEvent(new window.Event('input'));
    assert.equal(writes, beforeDispose);
    assert.deepEqual(revoked, ['blob:retained']);
    assert.equal(frames.size, 0);
  } finally { view.dispose(); window.close(); }
});
