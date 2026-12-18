import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { mountConversationView, type ConversationViewMessage } from '../src/conversation-view';
import { temporaryAttachmentStore } from '../src/attachment-store';
import { bindSessionCommands, findCommand, parseCommand, type CommandCatalog, type CommandInvocation, type SessionCommands, type SlashCommand } from '../src/session-commands';
import { skillUserText } from '../src/skill-invocation';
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

test('slash completion expands only consumed catalog revisions without serializing, and never validates from its cache', () => {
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
  let expansions = 0, serializations = 0;
  const catalog = (revision: number, choice: string, source: SlashCommand['source'] = 'Agent'): CommandCatalog => {
    const marker = {
      name: 'alpha', description: 'First', source: 'Agent' as const,
      get aliases() { expansions++; return undefined; },
      toJSON() { serializations++; return this.name; },
    };
    return { revision, commands: [marker,
      { name: 'runner', description: choice, source, aliases: ['go'], input: { hint: 'choice', choices: [{ name: choice, description: choice }] } },
    ] };
  };
  let current = catalog(1, 'red');
  const invoked: CommandInvocation[] = [];
  const makeOwner = (): SessionCommands => ({
    catalog: () => current,
    validate(text) {
      const parsed = parseCommand(text);
      if (!parsed || !findCommand(current.commands, parsed.name)) return 'No longer advertised';
    },
    async invoke(invocation) { invoked.push(invocation); },
    operations: [], cancel() {},
  });
  let owner = makeOwner();
  let receive!: (message: ConversationViewMessage) => void;
  const view = mountConversationView({
    commands: bindSessionCommands(() => owner, () => true),
    getState: () => ({ draft: '/' }), setState() {},
    onMessage(listener) { receive = listener; },
    postMessage(message) { assert.notEqual(message.type, 'renderError', String(message.error)); },
    messageInput: { capabilities: () => ({}), async submit() { assert.fail('Unexpected ordinary submission'); } },
    interaction: {
      label: 'Fixture', commands() { assert.fail('Unexpected raw command resolution'); },
      keyboardMode: event => event.key === 'Enter' ? 'normal' : undefined,
      prepare() { assert.fail('Unexpected legacy command preparation'); },
      userText: skillUserText(() => undefined),
      composer: () => ({ hint: '', stopLabel: 'Stop fixture' }),
    },
  }, document.body);
  const field = document.querySelector<HTMLTextAreaElement>('#prompt')!;
  const activeOption = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '');
  const suffix = document.querySelector('.composer-inline-suffix')!;
  const inline = document.querySelector<HTMLElement>('.composer-inline-completion')!;
  const snapshot = (sessionUnavailable = false) => receive({ type: 'snapshot', state: { sessionUnavailable, messages: [] } });
  const type = (text: string) => {
    field.value = text; field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new window.Event('input'));
  };
  const key = (key: string) => {
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    field.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    assert.equal(expansions, 0, 'mounting without focus does not expand the catalog');
    field.focus();
    field.setSelectionRange(1, 1);
    type('/');
    assert.equal(expansions, 1);
    key('ArrowDown');
    const selected = activeOption()!;
    assert.equal(selected.querySelector('strong')?.textContent, '/runner');
    for (let i = 0; i < 10; i++) snapshot();
    flush();
    assert.equal(activeOption(), selected);
    assert.equal(expansions, 1, 'active snapshots do not repeat alias expansion');
    current = catalog(2, 'blue'); snapshot();
    assert.equal(expansions, 2);
    assert.equal(activeOption(), selected);
    assert.match(selected.textContent!, /blue/);
    type('/Go\tb');
    assert.equal(suffix.textContent, 'lue');

    view.setActive(false);
    current = catalog(3, 'beige'); snapshot();
    current = catalog(4, 'black'); snapshot();
    for (let i = 0; i < 10; i++) snapshot();
    assert.equal(expansions, 2, 'hidden snapshots do not expand even superseded catalogs');
    assert.ok(inline.hidden);
    view.setActive(true);
    assert.equal(expansions, 3);
    assert.equal(suffix.textContent, 'lack');
    assert.equal(field.value, '/Go\tb');
    assert.equal(document.activeElement, field);
    assert.equal(field.selectionStart, field.value.length);

    receive({ type: 'sessionReset', composerState: { draft: '/Go\tb' } });
    assert.ok(inline.hidden);
    snapshot(true);
    assert.equal(key('Tab'), false);
    assert.equal(expansions, 3);
    snapshot(); flush();
    assert.equal(suffix.textContent, 'lack', 'the same revision can repopulate after reset');
    assert.equal(expansions, 4);

    current = catalog(4, 'brown', 'Skill'); owner = makeOwner();
    snapshot(); flush();
    assert.equal(suffix.textContent, 'rown', 'an owner replacement may reuse the concrete revision');
    assert.equal(expansions, 5);
    key('Tab');
    assert.equal(field.value, '/Go\tbrown ');
    assert.equal(invoked.length, 0);
    key('Enter'); flush();
    assert.equal(invoked[0]?.text, '/Go\tbrown ');
    assert.equal(typeof invoked[0]?.onSkillOutcome, 'function');
    assert.equal(document.querySelector('article.user .skill-card summary')?.textContent, '/Go\tbrown ');

    type('/Go b');
    current = { revision: 5, commands: [] };
    key('Enter');
    assert.equal(field.value, '/Go b', 'validation consults the live owner even before its next snapshot');
    assert.equal(invoked.length, 1);
    receive({ type: 'sessionDisconnected' });
    assert.ok(inline.hidden);
    assert.equal(key('Tab'), false);
    assert.equal(serializations, 0, 'typed snapshots never serialize catalog metadata for comparison');
  } finally { view.dispose(); window.close(); }
});
