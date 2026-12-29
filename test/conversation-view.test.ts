import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { solidTransform } from './solid-transform';
import { webviewHtml } from './view-fixture';
import { createPiViewProjection, piInteraction, piSessionActions } from '../src/pi/view-policy';
import { acpInteraction, acpSessionActions } from '../src/acp/view-policy';
import { isStandaloneImageLink } from '../src/image-link';
import { copilotInteraction } from '../src/copilot/view-policy';
import { codexInteraction } from '../src/codex/view-policy';
import { parseCustomizationMessage } from '../src/customization-message';
import { DEFAULT_IMAGE_INPUT } from '../src/session-message-input';
import type { CommandInvocation } from '../src/session-commands';
import { unsupportedCommands } from '../src/session-commands';
import { genericInteraction } from '../src/harness-defaults';
import { codexAsyncAnswer } from '../src/codex/async-questions';
import { bundledToolRenderer } from '../src/pi/card-plugins/registry';
import { bundledCopilotPlugin } from '../src/copilot/card-plugins';
import { codexCards } from '../src/codex/card-plugins';
import { claudeCards } from '../src/claude/cards';
import { antigravityToolPlugin } from '../src/antigravity/card-plugins';
import { CardPluginCatalog } from '../src/pi/card-plugins/catalog';
import { initialConversationState, messagesToDisplay, reduceRpcEvent } from '../src/pi/reducer';
import subagentsCards from '../plugins/pi-subagents';
import type { ConversationView, ConversationViewHost, ConversationViewMessage, ConversationViewState } from '../src/conversation-view-host';

const enter = { key: 'Enter', shiftKey: false, altKey: false, isComposing: false, keyCode: 13 };
test('interaction policies preserve Pi semantics without imposing them on ACP', () => {
  const acp = acpInteraction('Fixture', text => text === '/unadvertised' ? 'Not advertised' : undefined);
  assert.equal(piInteraction.keyboardMode(enter, true), 'steer');
  assert.equal(piInteraction.keyboardMode({ ...enter, altKey: true }, true), 'followUp');
  assert.equal(acp.keyboardMode(enter, true), 'normal');
  assert.equal(acp.keyboardMode({ ...enter, shiftKey: true }, true), undefined);
  assert.equal(acp.keyboardMode({ ...enter, isComposing: true }, true), undefined);
  assert.equal(piInteraction.prepare('/mcp', {}).kind, 'reject');
  assert.deepEqual(acp.prepare('/mcp', {}), { kind: 'request', message: { type: 'prompt' }, preview: false, navigate: true });
  assert.equal(piInteraction.prepare('/compact', { busy: true }).kind, 'reject');
  assert.equal(acp.prepare('/compact', {}).kind, 'request');
  assert.equal(acp.prepare('/unadvertised', {}).kind, 'reject');
  assert.equal(piInteraction.prepare('/name Changed', {}).kind, 'request');
  assert.equal(acp.userText, undefined, 'ACP must not interpret Pi skill markup');
  assert.equal(acp.commands([]).length, 0);
  assert.ok(piInteraction.commands([]).some(command => command.name === 'compact'));
});

test('Pi view projection keeps lazy history and stable content-only UI dependencies', () => {
  const project = createPiViewProjection();
  const state = {
    busy: false, status: 'Ready', sessionUnavailable: false,
    modelControls: { ready: true, changing: false, model: { id: 'fixture', provider: 'local' }, thinkingLevel: 'medium' },
    extensionStatuses: { subagents: '2 running agents', note: 'Agent note' },
    extensionWidgets: { widget: { lines: ['Widget content'] } },
    queue: { steering: [], followUp: [], authoritative: true },
  };
  let reads = 0;
  const first = project({ ...state, get messages() { reads++; return []; } });
  const second = project({ ...state, get messages() { reads++; return []; } });
  assert.equal(reads, 0, 'projection must not materialize TranscriptUpdates history');
  assert.equal(first.statusArea, second.statusArea);
  assert.equal(first.statusArea?.controls, second.statusArea?.controls);
  assert.equal(first.statusArea?.information, second.statusArea?.information);
  assert.equal(first.queue, second.queue);
  assert.equal(first.statusArea?.backgroundActivity, '2 running subagents');
  assert.equal(first.status, 'Idle — ready for your message');
  const duringWork = project({ ...state, busy: true, compacting: true });
  assert.equal(duringWork.statusArea?.controls.find(control => control.id === 'model')?.disabled, false, 'Pi preferences remain available during work/compaction');
  assert.equal(duringWork.inputLocked, true);
  assert.equal(piInteraction.composer(duringWork).stopLabel, 'Cancel compaction');
  void first.messages; assert.equal(reads, 1);
  const disconnected = project({ ...state, sessionUnavailable: true });
  assert.ok(disconnected.statusArea?.controls.every(control => control.disabled));
});

test('session action contributions expose only the owning integration operations', () => {
  assert.deepEqual(piSessionActions.map(action => action.id), ['model', 'thinking']);
  assert.deepEqual(acpSessionActions(undefined), []);
});

const bundle = (await build({ entryPoints: ['src/conversation-view.ts'], plugins: [solidTransform],
  bundle: true, format: 'iife', globalName: 'Conversation', platform: 'browser', write: false })).outputFiles[0].text;

function fixture(interaction: ConversationViewHost['interaction'] = acpInteraction('Fixture', () => undefined), options: Partial<Pick<ConversationViewHost, 'cardSource' | 'cardRenderer' | 'customMessageRenderer' | 'commands' | 'promptSubmitted' | 'extensionSkillBrief' | 'attachments' | 'messageInput' | 'getState' | 'showLinkMenu'>> = {}) {
  const dom = new JSDOM(webviewHtml(), { runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  const frames = new Map<number, FrameRequestCallback>(); let frameId = 0;
  win.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  win.cancelAnimationFrame = id => { frames.delete(id); };
  Object.assign(win.URL, { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} });
  let receive: (message: ConversationViewMessage) => void = () => {};
  const sent: Record<string, unknown>[] = [];
  const host: ConversationViewHost = {
    interaction,
    messageInput: { capabilities: () => ({}), submit: async message => { sent.push({ ...message, type: 'prompt' }); } },
    getState: () => undefined, setState() {}, postMessage: message => sent.push(message),
    onMessage: listener => { receive = listener; },
    ...options,
  };
  Object.assign(win, { testHost: host });
  win.eval(bundle + '\nwindow.testView = Conversation.mountConversationView(window.testHost);');
  const flush = () => { while (frames.size) { const [id, callback] = frames.entries().next().value!; frames.delete(id); callback(0); } };
  const snapshot = (state: ConversationViewState) => { receive({ type: 'snapshot', state }); flush(); };
  const view = (win as unknown as { testView: ConversationView }).testView;
  return { dom, win, sent, snapshot, receive, view, flush };
}

test('optional Pi notification cards match live and saved messages with one retained disclosure', async () => {
  const catalog = new CardPluginCatalog();
  const report = await catalog.reload({ files: [], overrides: {} }, async () => '', error => assert.equal(error, ''), {
    readModule: async () => '',
    loadPersonal: async () => ({ entries: ['pi-subagents.ts'], plugins: [{ entry: 'pi-subagents.ts', source: 'fixture', cacheHit: false }], warnings: [] }),
    importModule: async () => ({ default: subagentsCards }),
  });
  assert.equal(report?.personalLoaded, 1);
  const event = {
    role: 'custom', timestamp: 5, customType: 'subagent-notification', display: true,
    content: '<task-notification><task-id>opaque-id</task-id></task-notification>',
    details: { description: 'Trace serialization', status: 'completed', durationMs: 105000, toolUses: 73, resultPreview: '**Check found**' },
  };
  const saved = messagesToDisplay([event]).at(0)!;
  assert.ok(saved.customMessage);
  for (const backend of ['claude-code', 'antigravity', 'copilot-sdk', 'codex']) {
    assert.equal(catalog.selectCustomMessage({ ...saved.customMessage, source: { backend } }), undefined);
  }
  assert.equal(catalog.selectCustomMessage({ ...saved.customMessage, customType: 'SUBAGENT-NOTIFICATION' }), undefined);
  assert.equal(catalog.selectCustomMessage({ ...saved.customMessage, details: null }), undefined);
  const hidden = { ...event, display: false };
  assert.deepEqual(messagesToDisplay([hidden]), []);
  const initial = initialConversationState();
  assert.equal(reduceRpcEvent(initial, { type: 'message_start', message: hidden }).messages, initial.messages);
  const first = reduceRpcEvent(initial, { type: 'message_start', message: event });
  const last = reduceRpcEvent(first, { type: 'message_end', message: event });
  assert.deepEqual(last.messages[0].customMessage, saved.customMessage);
  const f = fixture(piInteraction, { customMessageRenderer: data => catalog.selectCustomMessage(data) });
  try {
    const doc = f.win.document;
    f.snapshot(createPiViewProjection()(first));
    const card = doc.querySelector<HTMLDetailsElement>('.custom-message-card')!;
    assert.equal(card.open, false);
    const summary = card.querySelector('summary')!;
    assert.equal(summary.querySelector('.tool-card-title')?.textContent, 'Trace serialization · Subagent · 1m 45s · 73 tool uses');
    assert.equal(summary.querySelector('.tool-card-preview'), null);
    const indicator = summary.querySelector('.tool-card-summary > .tool-card-succeeded');
    assert.ok(indicator);
    assert.equal(summary.getAttribute('aria-label'), 'Trace serialization · Subagent · 1m 45s · 73 tool uses · Completed');
    assert.equal(card.classList.contains('tool-card'), false);
    assert.doesNotMatch(card.textContent!, /opaque-id|Result preview/);
    card.open = true;
    summary.focus();
    f.snapshot(createPiViewProjection()(last));
    assert.equal(doc.querySelector('.custom-message-card'), card);
    assert.equal(card.open, true);
    assert.equal(doc.activeElement, summary);
    assert.equal(summary.querySelector('.tool-card-succeeded'), indicator);
    assert.equal(card.querySelector('.markdown strong')?.textContent, 'Check found');
    const raw = card.querySelector<HTMLDetailsElement>('details')!;
    raw.open = true;
    raw.dispatchEvent(new f.win.Event('toggle'));
    assert.equal(JSON.parse(raw.querySelector('pre')!.textContent!).content, event.content);
    f.snapshot({ messages: [{ ...last.messages[0], customMessage: { ...saved.customMessage, details: { ...event.details, status: 'error' } } }] });
    assert.equal(doc.querySelector('.custom-message-card > summary'), summary);
    assert.ok(summary.querySelector('.tool-card-failed'));
    assert.match(summary.getAttribute('aria-label') ?? '', /Failed/);
    f.snapshot({ messages: [saved] });
    assert.ok(doc.querySelector('.custom-message-card > summary .tool-card-succeeded'));
    f.snapshot({ messages: [{ ...saved, key: 'other', customMessage: { ...saved.customMessage, customType: 'other-ext' }, content: 'Available without a plugin' }] });
    assert.equal(doc.querySelector('.custom-message-card'), null);
    assert.match(doc.querySelector('article.custom')?.textContent ?? '', /Available without a plugin/);
  } finally { f.view.dispose(); f.dom.window.close(); catalog.dispose(); }
});

for (const backend of ['pi', 'copilot-sdk', 'codex', 'claude-code', 'antigravity'] as const) {
  test(`${backend} invocation summaries and results survive repeated Activity disclosure`, () => {
    const f = fixture(undefined, { cardSource: { backend }, cardRenderer: data => {
      switch (backend) {
        case 'pi': return bundledToolRenderer(data);
        case 'copilot-sdk': return bundledCopilotPlugin(data);
        case 'codex': return codexCards(data);
        case 'claude-code': return claudeCards(data);
        case 'antigravity': return antigravityToolPlugin;
      }
    } });
    try {
      const rows = ['a', 'b'].map(key => {
        const command = 'echo ' + key;
        const resultOutput = 'result ' + key;
        const toolStatus = 'result' as const;
        if (backend === 'pi') return { key, role: 'assistant', content: [
          { type: 'toolCall', name: 'bash', id: key, arguments: { command }, resultOutput, toolStatus },
        ] };
        return { key, role: 'tool', toolCallId: key, toolStatus, resultOutput,
          toolName: backend === 'codex' ? 'commandExecution' : backend === 'claude-code' ? 'Bash' : 'bash',
          toolKind: 'execute', toolArguments: { command }, toolSource: { backend,
            agent: backend === 'copilot-sdk' ? 'copilot' : backend,
            ...(backend === 'antigravity' ? { protocol: 'acp' as const } : {}) },
          toolNative: backend === 'codex' ? { type: 'commandExecution', command } : undefined };
      });
      f.snapshot({ messages: rows });
      const group = f.win.document.querySelector<HTMLDetailsElement>('.transcript-activity')!;
      const summary = group.querySelector('summary')!;
      summary.click();
      assert.equal(group.querySelector('.tool-output'), null);
      const first = group.querySelector<HTMLDetailsElement>('.tool-card')!;
      assert.match(first.querySelector('summary')!.textContent!, /echo a/);
      first.open = true; first.dispatchEvent(new f.win.Event('toggle'));
      assert.match(first.querySelector('.card-plugin-body')!.textContent!, /result a/);
      summary.click();
      assert.equal(group.querySelector('.tool-card'), null);
      summary.click();
      assert.match(group.querySelector('.card-plugin-body')!.textContent!, /result a/);
      assert.equal(f.sent.some(item => item.type === 'renderError'), false);
    } finally { f.view.dispose(); f.win.close(); }
  });
}

test('Pi execution-first adoption keeps the invocation and plugin across an envelope change', () => {
  let mounts = 0, releases = 0;
  const f = fixture(piInteraction, { cardRenderer: () => ({
    apiVersion: 2, id: 'fixture.adopt', supports: () => true, mount() {
      mounts++; return { update() {}, dispose() { releases++; } };
    },
  }) });
  try {
    const doc = f.win.document;
    f.snapshot({ messages: [{ key: 'tool:id', role: 'tool', toolCallId: 'id', toolName: 'read', toolStatus: 'running' }] });
    const details = doc.querySelector<HTMLDetailsElement>('.tool-card')!;
    const spinner = details.querySelector('.tool-card-spinner');
    details.open = true; details.dispatchEvent(new f.win.Event('toggle'));
    f.snapshot({ messages: [{ key: 'tool:id', role: 'assistant', content: [
      { type: 'toolCall', id: 'id', name: 'read', toolStatus: 'running' },
    ] }] });
    assert.equal(doc.querySelector('.tool-card'), details);
    assert.equal(details.querySelector('.tool-card-spinner'), spinner);
    assert.equal(details.open, true); assert.equal(mounts, 1); assert.equal(releases, 0);
  } finally { f.view.dispose(); f.win.close(); }
});

test('nested Codemode calls never escape their explicit slot or reorder earlier prose', () => {
  const f = fixture(piInteraction);
  try {
    const tool = (id: string, parent?: string, toolName = 'codemode') => ({ key: id, role: 'tool', toolName, toolCallId: id, parentToolCallId: parent });
    f.snapshot({ messages: [{ key: 'before', role: 'assistant', content: 'Earlier answer' },
      tool('root'), tool('child', 'root'), tool('leaf', 'child', 'read')] });
    const doc = f.win.document;
    const open = (id: string) => {
      const card = doc.querySelector<HTMLDetailsElement>(`[data-detail-key="tool:${id}"]`)!;
      card.open = true; card.dispatchEvent(new f.win.Event('toggle')); return card;
    };
    const first = doc.querySelector<HTMLElement>('#messages > article')!;
    const parent = open('root'), nested = open('child');
    assert.equal(nested.closest('.codemode-children')?.parentElement, parent);
    const leaf = doc.querySelector('[data-detail-key="tool:leaf"]')!;
    assert.equal(leaf.closest('.codemode-children')?.parentElement, nested);
    assert.equal(doc.querySelector('#messages > article'), first);
    assert.equal(first.dataset.key, 'before');
    assert.equal(f.sent.some(item => item.type === 'renderError'), false);
  } finally { f.view.dispose(); f.win.close(); }
});

test('streaming primary, raw and input surfaces retain independent offsets, including zero', () => {
  const f = fixture(undefined, { cardRenderer: () => ({
    apiVersion: 2, id: 'fixture.ports', lazyBody: true, supports: () => true, mount(ctx) {
      return { update(data) { ctx.renderPresentation({ title: 'Run', rawOutputDisclosure: true,
        sections: [{ key: 'result', label: 'Result', text: data.executionOutput! }] }); }, dispose() {} };
    },
  }) });
  const doc = f.win.document;
  const toggle = (node: HTMLDetailsElement, open = true) => { node.open = open; node.dispatchEvent(new f.win.Event('toggle')); };
  const publish = (output: string) => f.snapshot({ messages: [{ key: 'r', role: 'tool', toolCallId: 'r',
    toolName: 'bash', toolArguments: { command: 'long input' }, toolStatus: 'running', output }] });
  try {
    publish('initial');
    const card = doc.querySelector<HTMLDetailsElement>('.tool-card')!; toggle(card);
    const input = card.querySelector<HTMLDetailsElement>('.tool-raw-inputs')!;
    toggle(input); toggle(card.querySelector<HTMLDetailsElement>('.tool-raw-output')!);
    const primary = card.querySelector<HTMLElement>('.card-plugin-body pre')!;
    const raw = card.querySelector<HTMLElement>('.tool-raw-output pre')!;
    const script = input.querySelector('pre')!;
    for (const node of [primary, raw, script]) Object.defineProperties(node, {
      clientHeight: { value: 50 }, scrollHeight: { get: () => node.textContent === 'initial' ? 500 : 700 },
    });
    script.scrollTop = 26; script.scrollLeft = 58; script.dispatchEvent(new f.win.Event('scroll'));
    toggle(input, false); toggle(input);
    assert.equal(input.querySelector('pre')!.scrollTop, 26);
    assert.equal(input.querySelector('pre')!.scrollLeft, 58);
    primary.scrollTop = raw.scrollTop = 450;
    publish('next');
    assert.equal(primary.scrollTop, 700); assert.equal(raw.scrollTop, 700);
    primary.scrollTop = 0; raw.scrollTop = 31;
    f.view.setActive(false); primary.scrollTop = raw.scrollTop = 0;
    f.view.setActive(true); f.flush();
    assert.equal(primary.scrollTop, 0); assert.equal(raw.scrollTop, 31);
  } finally { f.view.dispose(); f.win.close(); }
});

test('recovery retires provisional and nested mounts exactly once before rebuilding', () => {
  let mounts = 0, releases = 0;
  const f = fixture(undefined, { cardRenderer: () => ({ apiVersion: 2, id: 'fixture.recover',
    supports: () => true, mount(context) {
      mounts++;
      return { update(data) { context.summary.textContent = String(data.name); }, dispose() { releases++; } };
    },
  }) });
  try {
    const doc = f.win.document;
    const rows = [
      { role: 'tool', key: 'p', toolName: 'Agent', toolCallId: 'p', toolGroup: {} },
      { role: 'assistant', key: 'c', parentToolCallId: 'p', content: [{ type: 'text', text: 'report' }] },
    ];
    f.snapshot({ messages: rows });
    const old = doc.querySelector<HTMLDetailsElement>('.tool-card')!;
    old.open = true; old.dispatchEvent(new f.win.Event('toggle'));
    const root = doc.querySelector<HTMLElement>('#messages')!;
    const insert = root.insertBefore.bind(root);
    let injected = false;
    root.insertBefore = <T extends Node>(node: T, before: Node | null) => {
      if (!injected) { injected = true; throw new Error('injected placement failure'); }
      return insert(node, before);
    };
    f.snapshot({ messages: [...rows, { role: 'assistant', key: 'after', content: 'after' }] });
    assert.equal(injected, true);
    assert.equal(old.isConnected, false);
    assert.equal(mounts, 2); assert.equal(releases, 1);
    assert.equal(doc.querySelectorAll('[data-key=c]').length, 1);
    assert.equal(doc.querySelectorAll('[data-key=after]').length, 1);
    old.open = false; old.dispatchEvent(new f.win.Event('toggle'));
    assert.equal(doc.querySelector<HTMLDetailsElement>('.tool-card')!.open, true);
    f.view.dispose(); assert.equal(releases, mounts);
  } finally { f.view.dispose(); f.win.close(); }
});

test('local Activity disclosure does not replace unrelated equal-snapshot Markdown', () => {
  const f = fixture();
  try {
    const publish = () => f.snapshot({ messages: [
      { key: 'answer', role: 'assistant', content: 'Read **this** carefully.' },
      ...['a', 'b'].map(key => ({ key, role: 'tool', toolName: 'read', toolCallId: key, toolStatus: 'result' as const })),
    ] });
    publish();
    const doc = f.win.document, strong = doc.querySelector('[data-key=answer] strong')!;
    assert.ok(strong);
    const range = doc.createRange(); range.selectNodeContents(strong); doc.getSelection()!.addRange(range);
    publish();
    const summary = doc.querySelector<HTMLElement>('.transcript-activity > summary')!;
    summary.click(); summary.click();
    assert.equal(doc.querySelector('[data-key=answer] strong'), strong);
    assert.equal(doc.getSelection()!.toString(), 'this');
  } finally { f.view.dispose(); f.win.close(); }
});

test('group reveal preserves explicit streaming zero and independent raw scroll offsets', async () => {
  const f = fixture(undefined, { cardRenderer: () => ({
    apiVersion: 2, id: 'fixture.offset', lazyBody: true, supports: () => true, mount(ctx) {
      return { update(data) { ctx.renderPresentation({ title: 'Read', rawOutputDisclosure: true,
        sections: [{ key: 'result', label: 'Result', text: data.executionOutput! }] }); }, dispose() {} };
    },
  }) });
  const doc = f.win.document;
  const toggle = (node: HTMLDetailsElement) => { node.open = true; node.dispatchEvent(new f.win.Event('toggle')); };
  const dimensions = (node: HTMLElement) => Object.defineProperties(node, { clientHeight: { value: 50 }, scrollHeight: { value: 500 } });
  try {
    f.snapshot({ busy: true, messages: ['a', 'b'].map(key => ({ key, role: 'tool', toolName: 'read', toolCallId: key,
      toolStatus: 'running', output: 'long result' })) });
    const summary = doc.querySelector<HTMLElement>('.transcript-activity > summary')!;
    const card = doc.querySelector<HTMLDetailsElement>('.tool-card')!;
    toggle(card);
    toggle(card.querySelector<HTMLDetailsElement>('.tool-raw-output')!);
    const primary = dimensions(card.querySelector<HTMLElement>('.card-plugin-body pre')!);
    const raw = dimensions(card.querySelector<HTMLElement>('.tool-raw-output pre')!);
    primary.scrollTop = 0; primary.dispatchEvent(new f.win.Event('scroll'));
    raw.scrollTop = 45; raw.scrollLeft = 19; raw.dispatchEvent(new f.win.Event('scroll'));
    summary.click(); assert.equal(card.isConnected, false);
    summary.click();
    const next = dimensions(doc.querySelector<HTMLElement>('.card-plugin-body pre')!);
    const nextRaw = dimensions(doc.querySelector<HTMLElement>('.tool-raw-output pre')!);
    await Promise.resolve(); f.flush();
    assert.equal(next.scrollTop, 0);
    assert.equal(nextRaw.scrollTop, 45);
    assert.equal(nextRaw.scrollLeft, 19);
  } finally { f.view.dispose(); f.win.close(); }
});

test('deferred native toggles skip parked work with and without a pending snapshot', async () => {
  const seen: string[] = [];
  const f = fixture(undefined, { cardRenderer: () => ({
    apiVersion: 2, id: 'fixture.park', lazyBody: true, supports: () => true, mount(ctx) {
      return { update(data, state) {
        if (!state.summaryOnly) seen.push(data.resultOutput!);
        ctx.renderPresentation({ title: 'Read', sections: [], rawOutputDisclosure: true });
      }, dispose() {} };
    },
  }) });
  const publish = (value: string) => f.snapshot({ messages: [{ role: 'tool', key: 'r', toolCallId: 'r', toolName: 'read', resultOutput: value }] });
  const tick = () => new Promise(resolve => f.win.setTimeout(resolve, 10));
  try {
    publish('old');
    const card = f.win.document.querySelector<HTMLDetailsElement>('.tool-card')!;
    card.open = true; f.view.setActive(false); publish('latest'); await tick();
    assert.deepEqual(seen, []);
    f.view.setActive(true); assert.deepEqual(seen, ['latest']);
    const raw = card.querySelector<HTMLDetailsElement>('.tool-raw-output')!;
    raw.open = true; f.view.setActive(false); await tick();
    assert.equal(raw.querySelector('pre'), null);
    f.view.setActive(true);
    assert.equal(raw.querySelector('pre')?.textContent, 'latest');
  } finally { f.view.dispose(); f.win.close(); }
});

test('selector failure during group expansion leaves siblings accessible', () => {
  const f = fixture(undefined, { cardRenderer: data => {
    if (data.name === 'bad') throw new Error('selector failure');
    return { id: 'fixture.good', supports: () => true, mount: () => ({
      update: () => ({ title: 'Good', sections: [] }), dispose() {},
    }) };
  } });
  try {
    f.snapshot({ messages: ['bad', 'good'].map(key => ({ key, role: 'tool', toolCallId: key, toolName: key, resultOutput: key })) });
    const doc = f.win.document;
    doc.querySelector<HTMLElement>('.transcript-activity > summary')!.click();
    assert.equal(doc.querySelectorAll('.tool-card').length, 2);
    const card = doc.querySelector<HTMLDetailsElement>('.tool-card')!;
    card.open = true; card.dispatchEvent(new f.win.Event('toggle'));
    assert.match(card.querySelector('.card-plugin-body')!.textContent!, /bad/);
  } finally { f.view.dispose(); f.win.close(); }
});

test('large collapsed Activity stays constant-size, releases plugins and reopens on the latest dirty data', () => {
  let mounts = 0, disposed = 0, bodies = 0;
  const f = fixture(undefined, { cardRenderer: () => ({
    apiVersion: 2, id: 'fixture.lazy', lazyBody: true, supports: () => true,
    mount(context) {
      mounts++;
      return { update(data, state) {
        if (!state.summaryOnly) bodies++;
        context.renderPresentation({ title: 'Inspect', sections: [{ key: 'result', label: 'Result', text: data.resultOutput ?? '' }] });
      }, dispose() { disposed++; } };
    },
  }) });
  try {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      key: 'row-' + i, role: 'tool', toolCallId: 't-' + i, toolName: 'Read', toolStatus: 'result' as const, resultOutput: 'before',
    }));
    const doc = f.win.document;
    f.snapshot({ messages: rows.slice(0, 2) });
    const group = doc.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    const count = group.querySelectorAll('*').length;
    f.receive({ type: 'snapshot', state: { messages: rows }, transcript: { base: 0, revision: 1 } }); f.flush();
    assert.equal(group.querySelectorAll('*').length, count);
    assert.match(group.textContent!, /100 tool calls/);
    assert.equal(mounts, 0);
    f.receive({ type: 'snapshot', state: { get messages(): never { throw new Error('unexpected history read'); } },
      transcript: { base: 1, revision: 2, rows: [{ ...rows[0], resultOutput: 'after', isError: true }] } });
    f.flush();
    assert.match(group.textContent!, /1 failed/);
    const summary = group.querySelector('summary')!;
    for (let i = 1; i <= 3; i++) {
      summary.click();
      assert.equal(mounts, i * rows.length);
      assert.equal(bodies, i - 1);
      const card = group.querySelector<HTMLDetailsElement>('.tool-card')!;
      assert.equal(card.querySelector('.tool-output'), null);
      card.open = true; card.dispatchEvent(new f.win.Event('toggle'));
      assert.equal(card.querySelector('.tool-output')!.textContent, 'after');
      card.open = false; card.dispatchEvent(new f.win.Event('toggle'));
      assert.equal(card.querySelector('.tool-output'), null);
      summary.click();
      assert.equal(group.querySelectorAll('*').length, count);
      assert.equal(disposed, mounts);
    }
    assert.equal(f.sent.some(message => message.type === 'renderError'), false);
  } finally { f.view.dispose(); f.win.close(); }
});

test('tool activity promotes a singleton in place and compacts around visible prose', () => {
  const f = fixture();
  try {
    const read = { key: 'read', role: 'tool', toolCallId: 'read', toolName: 'Read', toolStatus: 'running' as const };
    const bash = { key: 'bash', role: 'assistant', content: [{ type: 'toolCall', id: 'bash', name: 'Bash', toolStatus: 'running' as const }] };
    const doc = f.win.document;
    f.snapshot({ busy: true, messages: [read] });
    const first = doc.querySelector('.tool-card');
    assert.ok(first);
    assert.equal(doc.querySelector('.transcript-activity'), null);
    f.snapshot({ busy: true, messages: [read, bash] });
    const group = doc.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    assert.equal(group.open, true);
    assert.equal(group.querySelector('.tool-card'), first);
    const summary = group.querySelector('summary')!;
    const indicator = summary.querySelector('.tool-card-spinner');
    assert.ok(indicator);
    assert.equal(summary.textContent, '2 tool calls · Read, Bash');
    assert.equal(summary.getAttribute('aria-label'), '2 tool calls · Read, Bash · 2 running');
    const finished = [{ ...read, toolStatus: 'result' as const }, { ...bash, content: [{ ...bash.content[0], toolStatus: 'result' as const, isError: true }] }];
    f.snapshot({ busy: true, messages: finished });
    assert.equal(group.open, true, 'the gap after a result is not a group boundary');
    assert.equal(summary.querySelector('.tool-card-spinner'), indicator);
    assert.equal(summary.textContent, '2 tool calls · Read, Bash · 1 failed');
    assert.match(summary.getAttribute('aria-label')!, /Working$/);
    f.snapshot({ busy: true, messages: [...finished, { key: 'answer', role: 'assistant', content: 'Answer' },
      { ...read, key: 'last', toolCallId: 'last', toolStatus: 'result' }] });
    assert.equal(doc.querySelector('.transcript-activity'), group);
    assert.equal(group.open, false);
    assert.match(summary.textContent!, /1 failed/);
    assert.equal(summary.querySelector('.tool-card-failed'), indicator);
    // Marked emits a block separator outside the paragraph; check both nodes.
    assert.equal(group.nextElementSibling?.querySelector('p')?.textContent, 'Answer');
    assert.equal(group.nextElementSibling?.textContent, 'Answer\n');
    assert.ok(group.nextElementSibling?.nextElementSibling?.querySelector(':scope > .tool-card'));
    group.querySelector('summary')!.click();
    f.snapshot({ busy: false, messages: finished });
    assert.equal(group.open, true, 'manual disclosure survives reconciliation');
  } finally { f.dom.window.close(); }
});

test('mixed activity retains cards in order and collapses before visible response text', () => {
  const f = fixture();
  try {
    const doc = f.win.document;
    const thought = { key: 'thought', role: 'assistant', content: [{ type: 'thinking', thinking: 'Inspect the project' }] };
    const read = { key: 'read', role: 'tool', toolCallId: 'read', toolName: 'Read', toolStatus: 'result' as const };
    const next = { ...thought, key: 'next', content: [{ type: 'thinking', thinking: 'Read the results' }] };
    f.snapshot({ busy: true, messages: [thought] });
    const firstCard = doc.querySelector('.reasoning-card');
    assert.ok(firstCard);
    assert.equal(doc.querySelector('.transcript-activity'), null);
    f.snapshot({ busy: true, messages: [thought, read, next] });
    const group = doc.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    assert.equal(group.open, true);
    assert.equal(group.querySelector('.reasoning-card'), firstCard);
    assert.deepEqual(Array.from(group.querySelectorAll('.transcript-activity-body > article'), node => node.getAttribute('data-key')),
      ['thought', 'read', 'next']);
    const summary = group.querySelector('summary')!;
    assert.equal(summary.textContent, '1 tool call · 2 reasoning steps');
    f.snapshot({ busy: true, messages: [thought, { ...read, isError: true }, next,
      { key: 'progress', role: 'assistant', content: [{ type: 'text', text: 'Here is what I found.' }] },
      { ...next, key: 'later' }] });
    assert.equal(group.open, false);
    assert.equal(summary.textContent, '1 tool call · 2 reasoning steps · 1 failed');
    assert.equal(group.nextElementSibling?.querySelector('p')?.textContent, 'Here is what I found.');
    assert.equal(group.nextElementSibling?.textContent, 'Here is what I found.\n');
    assert.ok(group.nextElementSibling?.nextElementSibling?.querySelector(':scope > .reasoning-card'));
  } finally { f.dom.window.close(); }
});

test('reasoning becomes eligible on its first visible delta, then streams without reading history', () => {
  const f = fixture();
  try {
    const doc = f.win.document;
    const thought = (key: string, thinking: string) => ({ key, role: 'assistant', content: [{ type: 'thinking', thinking, thinkingComplete: false }] });
    const first = thought('first', 'Inspect');
    f.receive({ type: 'snapshot', state: { busy: true, messages: [first, thought('second', '')] }, transcript: { base: 0, revision: 1 } });
    f.flush();
    assert.equal(doc.querySelector('.transcript-activity'), null);
    const second = thought('second', 'Compare');
    f.receive({ type: 'snapshot', state: { busy: true, messages: [first, second] }, transcript: { base: 1, revision: 2, rows: [second] } });
    f.flush();
    const group = doc.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    const card = group.querySelector('[data-key="second"] .reasoning-card');
    assert.ok(card);
    assert.equal(group.open, true);
    assert.equal(group.querySelector('summary')?.textContent, '2 reasoning steps');
    f.receive({ type: 'snapshot', state: { busy: true, get messages(): never { throw new Error('unexpected history read'); } },
      transcript: { base: 2, revision: 3, rows: [thought('second', 'Compare details')] } });
    f.flush();
    assert.equal(group.querySelector('[data-key="second"] .reasoning-card'), card);
    assert.match(card.textContent!, /Compare details/);
    assert.equal(group.open, true);
  } finally { f.dom.window.close(); }
});

test('tool activity lists every distinct tool name in first-seen order', () => {
  const f = fixture();
  try {
    f.snapshot({ messages: ['view', 'rg', 'bash', 'view', 'apply_patch'].map((toolName, index) => ({
      key: `call-${index}`, role: 'tool', toolCallId: `call-${index}`, toolName, toolStatus: 'result',
    })) });
    const summary = f.win.document.querySelector('.transcript-activity > summary')!;
    assert.equal(summary.textContent, '5 tool calls · view, rg, bash, apply_patch');
    assert.equal(summary.getAttribute('aria-label'), '5 tool calls · view, rg, bash, apply_patch · Completed');
  } finally { f.dom.window.close(); }
});

test('a busy tool run first painted after its calls finish stays live through more calls and empty responses', () => {
  const f = fixture();
  try {
    const call = (key: string) => ({ key, role: 'tool', toolCallId: key, toolName: 'Read', toolStatus: 'result' as const });
    const doc = f.win.document;
    const calls = [call('a'), call('b')];
    const answer = { key: 'answer', role: 'assistant', content: '' };
    f.snapshot({ busy: true, messages: calls });
    const group = doc.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    const indicator = group.querySelector(':scope > summary .tool-card-spinner');
    assert.ok(indicator);
    assert.equal(group.open, true);
    assert.equal(group.querySelectorAll('.tool-card-succeeded').length, 2);
    const more = [...calls, call('c')];
    f.snapshot({ busy: true, messages: [...more, answer] });
    assert.equal(doc.querySelector('.transcript-activity'), group);
    assert.equal(group.querySelector(':scope > summary .tool-card-spinner'), indicator);
    assert.equal(group.querySelectorAll('.tool-card-succeeded').length, 3);
    f.snapshot({ busy: true, messages: [...more, { ...answer, content: 'Done' }] });
    assert.equal(group.querySelector(':scope > summary .tool-card-succeeded'), indicator);
    assert.equal(group.open, false);
  } finally { f.dom.window.close(); }
});

test('starting work alone does not reopen a historical tool run, but new tail calls do', () => {
  const f = fixture();
  try {
    const rows = ['a', 'b', 'c'].map(key => ({ key, role: 'tool', toolCallId: key, toolName: 'Read', toolStatus: 'result' as const }));
    const snapshot = (base: number, busy: boolean, messages: typeof rows, dirty = false) => {
      f.receive({ type: 'snapshot', state: { busy, get messages() { assert.equal(dirty, false); return messages; } },
        transcript: { base, revision: base + 1, rows: dirty ? [] : undefined } });
      f.flush();
    };
    const history = rows.slice(0, 2);
    snapshot(0, false, history);
    const group = f.win.document.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    assert.equal(group.open, false);
    snapshot(1, true, history, true);
    assert.equal(group.open, false);
    snapshot(2, true, rows);
    assert.equal(group.open, true);
    snapshot(3, false, rows, true);
    assert.equal(group.open, false, 'authoritative turn settlement does not require a response message');
    snapshot(4, true, rows, true);
    assert.equal(group.open, false, 'the new-member signal is consumed during placement');
  } finally { f.dom.window.close(); }
});

test('tool activity handles dirty lifecycle updates and hidden catch-up without reading history', () => {
  const f = fixture();
  try {
    const rows = ['a', 'b'].map(key => ({ key, role: 'tool', toolCallId: key, toolName: 'Read', toolStatus: 'running' as const }));
    f.receive({ type: 'snapshot', state: { busy: true, messages: rows }, transcript: { base: 0, revision: 1 } });
    f.flush();
    const group = f.win.document.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    assert.equal(group.open, true);
    f.view.setActive(false);
    f.receive({ type: 'snapshot', state: { busy: false, get messages(): never { throw new Error('unexpected history read'); } },
      transcript: { base: 1, revision: 2, rows: rows.map(row => ({ ...row, toolStatus: 'result' as const, uiPhase: 'stopped' as const })) } });
    f.flush();
    assert.equal(group.open, true, 'hidden views do not mutate disclosure');
    f.view.setActive(true);
    assert.equal(group.open, false);
    assert.match(group.querySelector('summary')!.textContent!, /2 stopped/);
    assert.ok(group.querySelector(':scope > summary .tool-card-stopped'));
  } finally { f.dom.window.close(); }
});

test('settling tool activity does not hide a focused card, and review cards split runs', () => {
  const f = fixture();
  try {
    const call = (key: string, toolName = 'Read') => ({ key, role: 'tool', toolCallId: key, toolName, toolStatus: 'running' as const });
    const rows = [call('a'), call('b'), call('plan', 'exit_plan_mode'), call('c')];
    f.snapshot({ busy: true, messages: rows });
    const doc = f.win.document;
    const group = doc.querySelector<HTMLDetailsElement>('.transcript-activity')!;
    assert.equal(group.querySelectorAll('.tool-card').length, 2);
    assert.equal(doc.querySelector('[data-key="plan"]')?.parentElement, group.parentElement);
    const summary = group.querySelector<HTMLElement>('.tool-card > summary')!;
    summary.tabIndex = 0;
    summary.focus();
    f.snapshot({ busy: false, messages: rows.map(row => ({ ...row, toolStatus: 'result' as const })) });
    assert.equal(group.open, true);
    assert.equal(doc.activeElement, summary);
    assert.ok(group.querySelector(':scope > summary .tool-card-succeeded'));
  } finally { f.dom.window.close(); }
});

test('tool group adopts existing rows without replacing its disclosure or the main answer', () => {
  const f = fixture();
  try {
    const rows = [
      { key: 'parent', role: 'tool', toolCallId: 'agent', toolName: 'Agent', toolTitle: 'Subagent · Check standards', toolStatus: 'running' as const, toolGroup: {} },
      { key: 'child-tool', role: 'tool', toolCallId: 'read', toolName: 'Read', parentToolCallId: 'agent' },
      { key: 'report', role: 'assistant', parentToolCallId: 'agent', content: [{ type: 'text', text: 'The report' }] },
      { key: 'answer', role: 'assistant', content: 'The report' },
    ];
    f.snapshot({ messages: rows });
    const doc = f.win.document;
    const card = doc.querySelector<HTMLDetailsElement>('[data-key="parent"] > details')!;
    assert.equal(card.querySelector('[data-key="report"]'), null);
    assert.equal(card.querySelector('[data-key="child-tool"]'), null);
    card.open = true; card.dispatchEvent(new f.win.Event('toggle'));
    const report = doc.querySelector('[data-key="report"]')!;
    const answer = doc.querySelector('[data-key="answer"]')!;
    const summary = card.querySelector<HTMLElement>('summary')!;
    assert.equal(card.open, true);
    assert.match(summary.textContent!, /Check standards.*Running/);
    assert.ok(card.contains(report));
    assert.ok(card.contains(doc.querySelector('[data-key="child-tool"]')));
    assert.equal(card.contains(answer), false);
    card.open = true;
    f.snapshot({ messages: [{ ...rows[0], toolStatus: 'result', toolGroup: { status: 'Completed' } }, ...rows.slice(1)] });
    assert.equal(doc.querySelector('[data-key="parent"] > details'), card);
    assert.equal(card.open, true);
    const status = summary.querySelector<HTMLElement>('.tool-group-status')!;
    assert.equal(status.hidden, true);
    assert.ok(summary.querySelector('.tool-card-dot.tool-card-succeeded'));
    assert.match(summary.getAttribute('aria-label')!, /Completed$/);
    f.snapshot({ messages: [{ ...rows[0], toolStatus: 'result', isError: true, toolGroup: { status: 'Failed', failure: 'Timed out' } }, ...rows.slice(1)] });
    assert.equal(status.hidden, false);
    assert.equal(status.textContent, 'Timed out');
    assert.ok(summary.querySelector('.tool-card-dot.tool-card-failed'));
    assert.match(summary.getAttribute('aria-label')!, /Failed · Timed out$/);
    f.snapshot({ messages: [{ ...rows[0], toolStatus: 'result', isError: true, toolGroup: { status: 'Failed' } }, ...rows.slice(1)] });
    assert.equal(status.hidden, true);
    f.snapshot({ messages: [{ ...rows[0], toolStatus: 'result', uiPhase: 'stopped', toolGroup: { status: 'Stopped' } }, ...rows.slice(1)] });
    assert.equal(status.hidden, true);
    assert.ok(summary.querySelector('.tool-card-dot.tool-card-stopped'));
    assert.match(summary.getAttribute('aria-label')!, /Stopped$/);
    assert.equal(card.querySelector('[data-key="report"]'), report);
    assert.equal(doc.querySelector('[data-key="answer"]'), answer);
    f.snapshot({ messages: rows.slice(1) });
    assert.equal(doc.querySelector('[data-key="report"]'), report, 'missing parent must not hide child content');
  } finally { f.view.dispose(); f.win.close(); }
});

test('standalone image links must be the entire paragraph or list item', () => {
  const { window } = new JSDOM();
  try {
    const { body } = window.document;
    for (const paragraph of ['<p> {link} </p>', '<ul><li>{link}</li></ul>', '<ol><li><p>{link}</p></li></ol>']) {
      body.innerHTML = paragraph.replace('{link}', '<a href="image.png">image</a>');
      assert.equal(isStandaloneImageLink(body.querySelector('a')!), true, paragraph);
    }
    for (const paragraph of ['<p>See {link}</p>', '<p>{link}.</p>', '<p>{link} {link}</p>', '<h2>{link}</h2>',
      '<li><p>{link}</p><p>Description</p></li>', '<li>{link}<ul><li>Nested note</li></ul></li>']) {
      body.innerHTML = paragraph.replaceAll('{link}', '<a href="image.png">image</a>');
      assert.equal(isStandaloneImageLink(body.querySelector('a')!), false, paragraph);
    }
  } finally { window.close(); }
});

test('image links in a Pi reply preserve list items and defer remote reads until Preview', async () => {
  const f = fixture(piInteraction);
  const calls: { command: string; href: string; remote: boolean }[] = [];
  try {
    Object.assign(f.win, { __TAURI_INTERNALS__: { async invoke(command: string, args: { href: string; remote: boolean }) {
      calls.push({ command, ...args }); throw new Error('No network or filesystem in fixture');
    } } });
    const proto = f.win.HTMLDialogElement.prototype;
    proto.showModal = function () { this.setAttribute('open', ''); };
    proto.close = function () { this.removeAttribute('open'); this.dispatchEvent(new f.win.Event('close')); };
    const href = 'https://example.test/other.webp';
    f.snapshot({ messages: [{ key: 'assistant', role: 'assistant',
      content: `- Look at [one](art/one.png) and [one again](art/one.png).\n- Or try [remote](${href}).` }] });
    const items = f.win.document.querySelectorAll('article.assistant li');
    assert.equal(items.length, 2);
    assert.equal(items[0].querySelectorAll('a + .image-link-preview').length, 2);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => call.command === 'read_transcript_image_preview' && !call.remote));
    items[1].querySelector<HTMLButtonElement>('a + .image-link-remote')!.click();
    const viewer = f.win.document.querySelector<HTMLDialogElement>('.tool-image-dialog[open]')!;
    assert.ok(viewer);
    assert.equal(viewer.querySelector<HTMLButtonElement>('button[type=button]')?.disabled, true, 'copy waits for decode');
    await Promise.resolve();
    assert.deepEqual(calls.at(-1), { command: 'read_transcript_image_preview', href, remote: true });
  } finally { f.view.dispose(); f.dom.window.close(); }
});

test('assistant local Markdown embeds use the native image preview and expose their original link', () => {
  const menus: string[] = [];
  const f = fixture(codexInteraction(() => undefined), { showLinkMenu: href => menus.push(href) });
  const href = '/var/home/fixture/exports/warrior%20concept';
  const calls: unknown[] = [];
  try {
    Object.assign(f.win, { __TAURI_INTERNALS__: { async invoke(command: string, args: object) {
      calls.push({ command, ...args }); throw new Error('No filesystem in fixture');
    } } });
    f.snapshot({ messages: [{ key: 'assistant', role: 'assistant',
      content: `![Warrior concept](${href})\n\n![Remote](https://example.test/image.png)\n\n\`![Literal](art/example.png)\`` }] });
    const preview = f.win.document.querySelector('.image-link-standalone')!;
    assert.equal(preview.previousElementSibling?.getAttribute('href'), href);
    assert.equal(preview.previousElementSibling?.textContent, 'Warrior concept');
    assert.deepEqual(calls, [{ command: 'read_transcript_image_preview', href, remote: false }]);
    preview.dispatchEvent(new f.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    assert.deepEqual(menus, [href]);
  } finally { f.view.dispose(); f.win.close(); }
});

test('an assistant image embed does not duplicate its separate full-resolution link', () => {
  const f = fixture(codexInteraction(() => undefined));
  const href = '/home/fixture/exports/warrior%20concept';
  const calls: unknown[] = [];
  try {
    Object.assign(f.win, { __TAURI_INTERNALS__: { async invoke(command: string, args: object) {
      calls.push({ command, ...args }); throw new Error('No filesystem in fixture');
    } } });
    const embed = `![Warrior concept](${href})`;
    const link = `[Open the full-resolution image](${href})`;
    const reply = (content: string) => f.snapshot({ messages: [{ key: 'assistant', role: 'assistant', content }] });
    reply(`Here it is.\n\n${embed}\n\n${link}`);
    const doc = f.win.document;
    const preview = doc.querySelector('.image-link-standalone')!;
    for (const content of [`Here it is.\n\n${embed}\n\n${link} `, `${link}\n\n${embed}`]) {
      reply(content);
      assert.deepEqual([...doc.querySelectorAll('.image-link-preview')], [preview]);
      assert.equal(preview.previousElementSibling?.textContent, 'Warrior concept');
      const original = [...doc.querySelectorAll('article.assistant a')].find(a => a.textContent === 'Open the full-resolution image');
      assert.equal(original?.getAttribute('href'), href);
      assert.equal(original?.nextElementSibling, null);
    }
    assert.deepEqual(calls, [{ command: 'read_transcript_image_preview', href, remote: false }]);
  } finally { f.view.dispose(); f.win.close(); }
});

test('assistant audio links load on Play, retain controls during streaming, and stop on session switch', async () => {
  const f = fixture();
  const calls: unknown[] = [];
  const revoked: string[] = [];
  let playing = false;
  const href = 'https://example.test/clip%2EWAV?download=1';
  try {
    Object.assign(f.win, { __TAURI_INTERNALS__: { async invoke(command: string, args: object) {
      calls.push({ command, ...args });
      return new Uint8Array([0, 1]).buffer;
    } } });
    Object.assign(f.win.URL, {
      createObjectURL(blob: Blob) { assert.equal(blob.type, 'audio/wav'); return 'blob:fixture'; },
      revokeObjectURL(url: string) { revoked.push(url); },
    });
    const proto = f.win.HTMLMediaElement.prototype;
    Object.defineProperty(proto, 'paused', { get: () => !playing });
    proto.play = async function () { playing = true; };
    proto.pause = function () { playing = false; };
    proto.load = function () {};
    const assistant = { key: 'assistant', role: 'assistant', content: `[Listen](${href})` };
    const user = { ...assistant, key: 'user', role: 'user' };
    f.snapshot({ messages: [user, { ...assistant, content: `${assistant.content}\n\n<a href="raw.mp3">Raw</a>` }] });
    const buttons = f.win.document.querySelectorAll<HTMLButtonElement>('.audio-link-playback');
    assert.equal(buttons.length, 1, 'only Markdown links in assistant replies receive playback');
    const button = buttons[0];
    assert.equal(button.previousElementSibling?.getAttribute('href'), href);
    assert.equal(calls.length, 0);
    const icon = button.querySelector('svg[aria-hidden=true] path')!;
    const play = icon.getAttribute('d');
    assert.ok(play);
    assert.equal(button.textContent, '', 'the button shows an icon, not its accessible label');
    button.click();
    assert.equal(button.getAttribute('aria-label'), 'Cancel loading: Listen');
    assert.ok(button.hasAttribute('data-loading'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [{ command: 'read_transcript_audio', href, remote: true }]);
    assert.equal(button.getAttribute('aria-label'), 'Pause: Listen');
    assert.notEqual(icon.getAttribute('d'), play);
    assert.ok(!button.hasAttribute('data-loading'));
    button.click();
    assert.equal(playing, false);
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1, 'resuming reuses the loaded clip');
    f.snapshot({ messages: [user, { ...assistant, content: `${assistant.content} New text.` }] });
    assert.equal(f.win.document.querySelector('.audio-link-playback'), button);
    assert.equal(playing, true);
    f.view.setActive(false);
    assert.equal(playing, false);
    assert.deepEqual(revoked, ['blob:fixture']);
    assert.equal(button.getAttribute('aria-label'), 'Play: Listen');
    assert.equal(icon.getAttribute('d'), play);
  } finally { f.view.dispose(); f.dom.window.close(); }
});

for (const interaction of [piInteraction, copilotInteraction(() => undefined), genericInteraction('Claude Code'),
  codexInteraction(() => undefined), acpInteraction('Antigravity', () => undefined)]) {
  test(`${interaction.label} probes local links by content and retains them during streaming`, async () => {
    const href = 'file:///home/fixture/exports/one%20file';
    const link = `[Export](${href})`;
    const f = fixture(interaction);
    const calls: unknown[] = [];
    try {
      Object.assign(f.win, { __TAURI_INTERNALS__: { async invoke(command: string, args: object) {
        calls.push({ command, ...args }); throw new Error('Not an image');
      } } });
      const reply = (content: string) => f.snapshot({ messages: [
        { key: 'user', role: 'user', content: link },
        { key: 'assistant', role: 'assistant', content },
      ] });
      reply(link.slice(0, -1));
      assert.deepEqual(calls, []);
      reply(`- ${link}\n\n<a href="${href}">Raw HTML</a>\n\n[Remote](https://example.test/export)`);
      const preview = f.win.document.querySelector('.image-link-standalone')!;
      assert.equal(preview.previousElementSibling?.getAttribute('href'), href);
      assert.ok(preview.closest('ul')?.classList.contains('image-link-only-list'));
      assert.equal(f.win.document.querySelectorAll('.image-link-preview').length, 1);
      reply(`- ${link}\n\nThe camera is isometric.`);
      assert.equal(f.win.document.querySelector('.image-link-preview'), preview);
      assert.deepEqual(calls, [{ command: 'read_transcript_image_preview', href, remote: false }]);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.ok(preview.hasAttribute('hidden'));
      assert.equal(preview.previousElementSibling?.getAttribute('href'), href);
      reply('The link was withdrawn.');
      assert.equal(preview.isConnected, false);
    } finally { f.view.dispose(); f.win.close(); }
  });
}

for (const interaction of [piInteraction, copilotInteraction(() => undefined), genericInteraction('Claude Code'),
  codexInteraction(() => undefined), acpInteraction('Antigravity', () => undefined)]) test(`${interaction.label} stages and sends a built-in skill as one ordinary user turn`, () => {
  let submissions = 0;
  const f = fixture(interaction, {
    commands: unsupportedCommands('No harness commands'), extensionSkillBrief: () => 'Read the bundled installed guide.',
    promptSubmitted: () => { submissions++; },
  });
  try {
    f.snapshot({ sessionUnavailable: false, messages: [] });
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
    const request = '  Move the bar.\nKeep this whitespace.  ';
    prompt.value = request; prompt.dispatchEvent(new f.win.Event('input'));
    assert.equal(f.view.stageSlashCommand('/nimrod-extension'), undefined);
    assert.equal(f.view.stageSlashCommand('/nimrod-extension'), undefined);
    assert.equal(prompt.value, '/nimrod-extension ' + request);
    assert.equal(f.sent.some(message => message.type === 'prompt'), false);
    prompt.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); f.flush();
    const [sent, extra] = f.sent.filter(message => message.type === 'prompt');
    assert.equal(extra, undefined); assert.equal(submissions, 1);
    const text = String(sent.text);
    assert.deepEqual(parseCustomizationMessage(text), { instructions: 'Read the bundled installed guide.', request });
    assert.equal(prompt.value, '');
    const details = f.win.document.querySelector<HTMLDetailsElement>('.skill-invocation details')!;
    assert.equal(details.querySelector('summary')?.textContent, '/nimrod-extension');
    details.open = true; details.dispatchEvent(new f.win.Event('toggle'));
    f.snapshot({ sessionUnavailable: false, messages: [{ key: 'native-user', role: 'user', content: text }] });
    assert.equal(f.win.document.querySelector('.skill-invocation details'), details);
    assert.equal(details.open, true); assert.equal(f.win.document.querySelectorAll('article.user').length, 1);
    const lifetime = f.view.userTextLifetime;
    f.receive({ type: 'sessionDisconnected' }); assert.notEqual(f.view.userTextLifetime, lifetime);
  } finally { f.view.dispose(); f.dom.window.close(); }
});

test('bare built-in skill asks for intent; a conflicting native alias keeps ownership', () => {
  for (const collision of [false, true]) {
    const commands = { ...unsupportedCommands('Fixture'), catalog: () => ({ revision: 1, commands: collision
      ? [{ name: 'native-skill', aliases: ['nimrod-extension'], source: 'Skill' as const, description: 'Native skill' }] : [] }),
      validate: () => undefined, invoke: async ({ text }: { text: string }) => { native.push(text); } };
    const native: string[] = [];
    const f = fixture(piInteraction, { commands, extensionSkillBrief: () => 'Ask for intent if blank.' });
    try {
      f.snapshot({ sessionUnavailable: false, messages: [] });
      const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
      prompt.value = '/nimrod-extension'; prompt.dispatchEvent(new f.win.Event('input'));
      prompt.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const sent = f.sent.find(message => message.type === 'prompt');
      if (collision) { assert.equal(sent, undefined); assert.deepEqual(native, ['/nimrod-extension']); }
      else { assert.equal(parseCustomizationMessage(String(sent?.text))?.request, ''); assert.deepEqual(native, []); }
    } finally { f.view.dispose(); f.dom.window.close(); }
  }
});

test('registered Composer shows only skills and refuses typed built-ins without invoking or clearing the draft', () => {
  let invocations = 0, submissions = 0;
  const commands: import('../src/session-commands').SessionCommands = {
    catalog: () => ({ revision: 1, commands: [
      { name: 'report', source: 'Agent', description: 'Report' },
      { name: 'review', source: 'Skill', description: 'Review' },
    ] }),
    validate: () => undefined, operations: [], cancel() {},
    async invoke() { invocations++; },
  };
  const f = fixture(acpInteraction('Fixture', () => undefined), { commands, promptSubmitted: () => { submissions++; } });
  try {
    f.snapshot({ sessionUnavailable: false, messages: [] });
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
    const type = (value: string) => {
      prompt.value = value; prompt.setSelectionRange(value.length, value.length);
      prompt.dispatchEvent(new f.win.Event('input')); f.flush();
    };
    prompt.focus(); type('/');
    const suggestions = f.win.document.querySelector('#slash-suggestions')!;
    assert.match(suggestions.textContent!, /review/);
    assert.doesNotMatch(suggestions.textContent!, /report/);
    type('/report literal  arguments ');
    prompt.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(prompt.value, '/report literal  arguments ');
    assert.equal(invocations, 0); assert.equal(submissions, 0);
    assert.equal(f.sent.some(message => message.type === 'prompt'), false);
  } finally { f.view.dispose(); f.dom.window.close(); }
});

test('skill Send immediately projects the literal invocation, reconciles by identity and displays failures inline', () => {
  let invocation: import('../src/session-commands').CommandInvocation | undefined;
  const commands: import('../src/session-commands').SessionCommands = {
    catalog: () => ({ revision: 1, commands: [{ name: 'skill:review', source: 'Skill', description: 'Review' }] }),
    validate: () => undefined, operations: [], cancel() {},
    async invoke(value) { invocation = value; },
  };
  const f = fixture(piInteraction, { commands });
  try {
    f.snapshot({ sessionUnavailable: false, messages: [] });
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
    const submit = (text: string) => {
      prompt.value = text; prompt.dispatchEvent(new f.win.Event('input'));
      prompt.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      f.flush();
    };
    submit('/skill:review  7147');
    const card = f.win.document.querySelector('article.user')!;
    const disclosure = card.querySelector<HTMLDetailsElement>('.skill-card')!;
    const summary = disclosure.querySelector('summary')!;
    assert.equal(summary.textContent, '/skill:review  7147');
    assert.equal(disclosure.open, false);
    disclosure.open = true; disclosure.dispatchEvent(new f.win.Event('toggle'));
    summary.focus();
    assert.match(disclosure.querySelector('.skill-body')!.textContent!, /Waiting for skill instructions/);
    assert.ok(disclosure.querySelector('.tool-card-spinner'));
    f.receive({ type: 'submissionMessage', id: invocation!.id, key: 'native', exact: true });
    const row = { key: 'native', role: 'user', content: '<skill name="review" location="/fixture/SKILL.md">\nReview instructions\n</skill>\n\n7147' };
    f.snapshot({ messages: [row] });
    assert.equal(f.win.document.querySelector('article.user'), card);
    assert.equal(card.querySelector('.skill-card'), disclosure);
    assert.equal(disclosure.querySelector('summary'), summary);
    assert.equal(disclosure.open, true);
    assert.equal(f.win.document.activeElement, summary);
    assert.match(disclosure.querySelector('.skill-body')!.textContent!, /Review instructions/);
    assert.equal(disclosure.querySelector('.tool-card-spinner'), null);
    assert.equal(f.win.document.querySelectorAll('article.user').length, 1);
    submit('/skill:review 7148');
    assert.equal(invocation!.onSkillOutcome?.('failed', 'Skill unavailable'), true);
    f.flush();
    const failure = f.win.document.querySelectorAll('article.user')[1];
    assert.match(failure.textContent!, /Skill unavailable/);
    const failedDisclosure = failure.querySelector<HTMLDetailsElement>('.skill-card')!;
    failedDisclosure.open = true; failedDisclosure.dispatchEvent(new f.win.Event('toggle'));
    assert.match(failedDisclosure.querySelector('.skill-body')!.textContent!, /Skill instructions unavailable/);
    assert.equal(failedDisclosure.querySelector('.tool-card-spinner'), null);
    assert.equal(f.win.document.querySelector('.message.configuration'), null);
  } finally { f.view.dispose(); f.dom.window.close(); }
});

test('skill staging preserves images; only a catalog skill can send them with slash input', { timeout: 5000 }, async () => {
  const attachment = { id: 'screenshot', name: 'screenshot.png', mimeType: 'image/png', size: 3 };
  let report!: (invocation: CommandInvocation) => void;
  const invoked = new Promise<CommandInvocation>(resolve => { report = resolve; });
  let count = 0;
  let read!: () => Blob;
  const f = fixture(piInteraction, {
    getState: () => ({ attachments: [attachment] }),
    attachments: { put: async () => attachment, get: async () => read() },
    messageInput: { capabilities: () => ({ images: DEFAULT_IMAGE_INPUT }), async submit() { assert.fail('Not an ordinary message'); } },
    commands: {
      catalog: () => ({ revision: 1, commands: [
        { name: 'skill:review', source: 'Skill', description: 'Review' },
        { name: 'compact', source: 'GUI', description: 'Compact' },
      ] }),
      validate: () => undefined, operations: [], cancel() {},
      async invoke(invocation) { count++; report(invocation); },
    },
  });
  read = () => new f.win.Blob(['abc'], { type: 'image/png' });
  try {
    f.snapshot({ sessionUnavailable: false, messages: [] });
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
    const set = (text: string) => {
      prompt.value = text; prompt.dispatchEvent(new f.win.Event('input'));
    };
    const send = () => prompt.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    set('/compact'); send();
    assert.equal(prompt.value, '/compact');
    assert.equal(count, 0);
    set('Review this');
    assert.equal(f.view.stageSlashCommand('/skill:review'), undefined);
    assert.equal(String(prompt.value), '/skill:review Review this');
    send();
    assert.equal(String(prompt.value), '', 'clear the draft without waiting for image preparation');
    set('Newer draft');
    const result = await invoked;
    f.flush();
    const images = [{ type: 'image', mimeType: 'image/png', data: 'YWJj' }];
    assert.deepEqual(JSON.parse(JSON.stringify(result.images)), images);
    assert.equal(result.text, '/skill:review Review this');
    assert.equal(count, 1);
    assert.ok(f.win.document.querySelector('article.user .skill-card'));
    assert.ok(f.win.document.querySelector('article.user img'));
    assert.equal(String(prompt.value), 'Newer draft');
  } finally { f.view.dispose(); f.dom.window.close(); }
});

for (const embedded of [false, true]) for (const dirty of [false, true]) test(`owning card source survives retained ${embedded ? 'embedded' : 'standalone'} tool updates (${dirty ? 'dirty' : 'full'})`, () => {
  let mounts = 0, disposals = 0;
  const sources: (string | undefined)[] = [];
  const renderer: import('../src/pi/card-renderer').CardRenderer<import('../src/card-plugin-api').ToolCardData> = {
    id: 'fixture.owned', supports(data) { sources.push(data.source?.backend); return data.source?.backend === 'fixture-harness'; },
    mount() { mounts++; return { update: data => ({ title: 'Rich fixture', sections: [{ key: 'out', label: 'Output', text: data.executionOutput || '' }] }), dispose() { disposals++; } }; },
  };
  const f = fixture(undefined, { cardSource: { backend: 'fixture-harness' }, cardRenderer: () => renderer });
  let revision = 0;
  const publish = (output: string) => {
    const row = embedded ? { key: 'row', role: 'assistant', content: [{ type: 'toolCall', id: 'owned-tool', name: 'sample', executionOutput: output, toolStatus: 'running' as const }] }
      : { key: 'row', role: 'tool', toolCallId: 'owned-tool', toolName: 'sample', output, toolStatus: 'running' as const };
    const incremental = dirty && revision > 0;
    f.receive({ type: 'snapshot', state: { get messages() { assert.equal(incremental, false, 'dirty tool updates must not materialize history'); return [row]; } },
      transcript: { base: revision, revision: ++revision, ...(incremental ? { rows: [row] } : {}) } });
    f.flush();
  };
  try {
    publish('first'); const card = f.win.document.querySelector<HTMLDetailsElement>('.tool-card')!; card.open = true;
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!; prompt.focus();
    publish('first second');
    assert.equal(f.win.document.querySelector('.tool-card'), card); assert.equal(card.open, true);
    assert.equal(f.win.document.activeElement, prompt); assert.equal(disposals, 0);
    f.view.setActive(false); publish('first second third'); f.view.setActive(true); f.flush();
    assert.equal(f.win.document.querySelector('.tool-card'), card); assert.equal(mounts, 1); assert.equal(disposals, 0);
    assert.ok(sources.length >= 3); assert.ok(sources.every(source => source === 'fixture-harness'));
    assert.match(card.textContent!, /Rich fixture/); assert.match(card.textContent!, /first second third/);
    assert.equal(f.sent.some(message => message.type === 'renderError'), false);
  } finally { f.view.dispose(); f.dom.window.close(); }
});

test('Codex native answer cards retain user identity, disclosure and focus across optimistic echoes and hidden catch-up', () => {
  const f = fixture(codexInteraction(() => undefined));
  const text = codexAsyncAnswer({ id: 'question-id', question: 'Which scope?', options: [] }, 'Keep **this** literal');
  const row = (content: string | { type: string; text: string }[]) => ({ key: 'answer', role: 'user', content });
  try {
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
    prompt.value = 'Newer draft'; prompt.dispatchEvent(new f.win.Event('input'));
    f.snapshot({ messages: [row(text)] });
    const article = f.win.document.querySelector<HTMLElement>('.message.user')!;
    const card = article.querySelector<HTMLDetailsElement>('.codex-answer-card')!;
    assert.ok(card); assert.equal(card.open, false);
    assert.equal(card.querySelector('.card-question-reply')!.textContent, 'Keep **this** literal');
    assert.equal(card.querySelector('strong'), null);
    const summary = card.querySelector('summary')!, reply = card.querySelector('.card-question-reply'), icon = card.querySelector('.card-question-icon');
    const raw = card.querySelector('pre')!; assert.equal(raw.textContent, text);
    card.open = true; raw.focus(); raw.scrollTop = 23;
    f.snapshot({ messages: [row([{ type: 'text', text }])] });
    assert.equal(f.win.document.querySelector('.message.user'), article);
    assert.equal(f.win.document.querySelector('.codex-answer-card'), card);
    assert.equal(card.querySelector('summary'), summary); assert.equal(card.querySelector('.card-question-reply'), reply);
    assert.equal(card.querySelector('.card-question-icon'), icon); assert.equal(card.open, true);
    assert.equal(f.win.document.activeElement, raw); assert.equal(raw.scrollTop, 23);
    f.view.setActive(false);
    f.snapshot({ messages: [row([{ type: 'text', text }]), { key: 'next', role: 'assistant', content: 'Continuing' }] });
    f.view.setActive(true); f.flush();
    assert.equal(f.win.document.querySelector('.codex-answer-card'), card); assert.equal(card.open, true);
    assert.equal(prompt.value, 'Newer draft');
    assert.equal(f.sent.some(message => message.type === 'prompt'), false);
  } finally { f.view.dispose(); f.dom.window.close(); }
});

test('all integration policies use shared modifier hints without changing submission or draft state', () => {
  for (const interaction of [piInteraction, copilotInteraction(() => undefined), acpInteraction('Fixture', () => undefined)]) {
    const f = fixture(interaction);
    try {
      const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
      const hint = f.win.document.querySelector<HTMLElement>('#keyboard-hint')!;
      const key = (type: string, init: KeyboardEventInit) => prompt.dispatchEvent(new f.win.KeyboardEvent(type, { bubbles: true, ...init }));
      const active = () => hint.querySelector('.composer-hint-active')?.textContent;
      prompt.value = 'Retain this draft'; prompt.dispatchEvent(new f.win.Event('input'));
      prompt.focus();
      key('keydown', { key: 'Shift', shiftKey: true });
      assert.equal(active(), 'Shift+Enter for newline', interaction.label);
      f.snapshot({ messages: [], busy: true });
      assert.equal(active(), 'Shift+Enter for newline', 'snapshot keeps the held modifier feedback');
      key('keyup', { key: 'Shift' });
      key('keydown', { key: 'Alt', altKey: true });
      assert.equal(active(), interaction === piInteraction ? 'Option-Enter to queue' : undefined, 'never invent Pi queueing for another integration');
      f.snapshot({ messages: [], busy: false });
      assert.equal(active(), undefined, 'removed shortcuts cannot stay highlighted');
      key('keydown', { key: 'Shift', shiftKey: true });
      f.view.setActive(false);
      assert.equal(active(), undefined);
      f.view.setActive(true);
      assert.equal(active(), undefined, 'session reveal cannot revive stale key state');
      key('keydown', { key: 'Shift', shiftKey: true });
      f.snapshot({ messages: [], inputLocked: true });
      assert.equal(active(), undefined, 'compaction/input locks suppress feedback');
      assert.equal(prompt.value, 'Retain this draft');
      assert.equal(f.sent.some(message => message.type === 'prompt'), false);
      f.view.dispose();
      assert.equal(active(), undefined);
    } finally { f.dom.window.close(); }
  }
});

for (const harness of ['Pi', 'Copilot'] as const) for (const blocks of [false, true]) {
  test(`${harness} skill turns share collapsed presentation and retain disclosure through hidden catch-up (${blocks ? 'blocks' : 'string'})`, () => {
    const f = fixture(harness === 'Pi' ? piInteraction : copilotInteraction(() => undefined));
    try {
      const body = '# Review instructions\n\nRead the diff.';
      const expanded = harness === 'Pi'
        ? `<skill name="review" location="/fixture/SKILL.md">\n${body}\n</skill>\n\nCheck the **diff**.`
        : `The user explicitly invoked the "/review" skill. Follow its instructions now.\n\nBase directory for this skill: /fixture\n\n${body}\n\nARGUMENTS: Check the **diff**.`;
      const text = harness === 'Copilot' && blocks
        ? expanded.replace('\n\nBase directory', '\n\n<skill-context name="review">\nBase directory') + '\n</skill-context>' : expanded;
      const message = { key: 'skill-user', role: 'user', content: blocks ? [{ type: 'text', text }] : text,
        ...(harness === 'Copilot' ? { skillCommand: '/review-alias 7147' } : {}) };
      const original = JSON.stringify(message);
      f.snapshot({ messages: [message] });
      const card = f.win.document.querySelector<HTMLDetailsElement>('.skill-card')!;
      assert.equal(card.open, false);
      assert.equal(card.querySelector('summary')!.textContent, harness === 'Pi' ? '/skill:review Check the **diff**.' : '/review-alias 7147');
      assert.equal(card.querySelector('.skill-body')!.textContent, '');
      assert.equal(f.win.document.querySelector('.skill-invocation > .markdown'), null);
      card.open = true; card.dispatchEvent(new f.win.Event('toggle'));
      assert.match(card.querySelector('.skill-body')!.textContent!, /Review instructions/);
      f.snapshot({ messages: [{ ...message, originLabel: 'Updated skill turn' }] });
      assert.equal(f.win.document.querySelector('.skill-card'), card);
      f.view.setActive(false);
      f.snapshot({ messages: [{ ...message, originLabel: 'Updated while hidden' }, { key: 'reply', role: 'assistant', content: expanded }] });
      f.view.setActive(true); f.flush();
      assert.equal(f.win.document.querySelector('.skill-card'), card);
      assert.equal(card.open, true);
      assert.equal(f.win.document.querySelectorAll('.skill-card').length, 1, 'assistant skill examples remain ordinary Markdown');
      assert.equal(JSON.stringify(message), original, 'presentation never rewrites harness content');
    } finally { f.view.dispose(); f.dom.window.close(); }
  });
}

test('empty assistant envelopes stay mounted without visible markers through streaming and hidden catch-up', () => {
  const f = fixture();
  try {
    const document = f.win.document;
    const empty = { key: 'assistant', role: 'assistant', streaming: true, content: [{ type: 'text', text: '' }] };
    const tool = { key: 'tool', role: 'tool', toolCallId: 'call', toolName: 'view',
      toolSource: { backend: 'copilot-sdk' as const, agent: 'copilot' }, toolStatus: 'result' as const, resultOutput: 'file content' };
    let revision = 0;
    const update = (row: typeof empty, incremental: boolean) => {
      f.receive({ type: 'snapshot', state: { messages: [row, tool] },
        transcript: { base: revision, revision: ++revision, ...(incremental ? { rows: [row] } : {}) } });
      f.flush();
    };
    update(empty, false);
    const article = document.querySelector<HTMLElement>('[data-key="assistant"]')!;
    const card = document.querySelector<HTMLDetailsElement>('.tool-card')!;
    assert.equal(article.hidden, true);
    card.open = true;
    const visible = { ...empty, content: [{ type: 'text', text: 'Response' }] };
    update(visible, true);
    assert.equal(document.querySelector('[data-key="assistant"]'), article);
    assert.equal(article.hidden, false);
    assert.match(article.textContent!, /Response/);
    update({ ...empty, streaming: false }, true);
    assert.equal(article.hidden, true, 'authoritative empty content hides previous prose');
    update(visible, false);
    assert.equal(article.hidden, false, 'full snapshots use the same visibility rule');
    f.view.setActive(false);
    update(empty, true);
    assert.equal(article.hidden, false, 'hidden-session painting stays suspended');
    f.view.setActive(true); f.flush();
    assert.equal(article.hidden, true);
    assert.equal(document.querySelector('[data-key="assistant"]'), article);
    assert.equal(document.querySelector('.tool-card'), card);
    assert.equal(card.open, true);
  } finally { f.dom.window.close(); }
});

test('shared controls retain mounted identity, hide unsupported controls and dispatch opaque control IDs', () => {
  const f = fixture();
  try {
    const mode = { id: 'mode', label: 'Ask', title: 'Select approval mode', disabled: false };
    const statusArea = { capabilities: {}, controlsLabel: 'Fixture settings', controls: [mode] };
    f.snapshot({ statusArea, messages: [], sessionUnavailable: false });
    const button = f.win.document.querySelector<HTMLButtonElement>('[data-control-id="mode"]')!;
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#model')!.hidden, true);
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#thinking')!.hidden, true);
    assert.equal(f.win.document.querySelector<HTMLElement>('.status-separator')!.hidden, true);
    assert.equal(button.classList.contains('ghost-button'), true);
    assert.equal(button.classList.contains('utility-button'), false);
    button.focus(); button.click();
    assert.deepEqual(JSON.parse(JSON.stringify(f.sent.at(-1))), { type: 'selectControl', id: 'mode' });
    f.snapshot({ statusArea: { ...statusArea, controls: [{ ...mode, label: 'Review', disabled: true }] }, messages: [], busy: true });
    assert.equal(f.win.document.querySelector('[data-control-id="mode"]'), button);
    assert.equal(button.disabled, true);
    assert.equal(f.win.document.querySelector('#send')!.getAttribute('aria-label'), 'Stop Fixture');
    f.snapshot({ statusArea: { ...statusArea, controls: [{ ...mode, label: 'Review' }] }, messages: [], busy: false });
    assert.equal(button.disabled, false);
    assert.equal(f.win.document.querySelector('#send')!.getAttribute('aria-label'), 'Send message');
    f.snapshot({ messages: [], statusArea: { ...statusArea, controls: [] } });
    assert.equal(button.hidden, true, 'removed contribution is unsupported, not merely disabled');
    assert.equal(f.win.document.querySelector<HTMLElement>('#status-controls')!.hidden, true);
    f.snapshot({ messages: [], statusArea });
    assert.equal(f.win.document.querySelector('[data-control-id="mode"]'), button);
    assert.equal(button.hidden, false);
  } finally { f.dom.window.close(); }
});

test('status capabilities gate optional surfaces and reconcile revocation during hidden catch-up', () => {
  const f = fixture();
  try {
    const document = f.win.document;
    const statusArea = {
      capabilities: { metrics: { label: 'Fixture usage' }, information: true, backgroundActivity: true, queue: true },
      controlsLabel: 'Fixture configuration', controls: [], metrics: '0 context tokens',
      information: [{ label: 'note', text: 'Reported information' }], backgroundActivity: '2 running agents',
    };
    const queue = { steering: [], followUp: ['Follow up'], authoritative: true };
    f.snapshot({ messages: [], statusArea, queue });
    assert.equal(document.querySelector('#session-metrics')!.textContent, '0 context tokens');
    assert.equal(document.querySelector('#session-metrics')!.getAttribute('aria-label'), 'Fixture usage');
    assert.equal(document.querySelector<HTMLElement>('#session-metrics')!.hidden, false);
    assert.match(document.querySelector('#extension-activity')!.textContent!, /Reported information/);
    assert.equal(document.querySelector<HTMLElement>('#subagent-activity')!.hidden, false);
    assert.match(document.querySelector('#queue-activity')!.textContent!, /1 pending/);
    f.view.setActive(false);
    f.snapshot({ messages: [], statusArea: { ...statusArea, capabilities: {} }, queue });
    assert.equal(document.querySelector<HTMLElement>('#session-metrics')!.hidden, false, 'hidden sessions defer painting');
    f.view.setActive(true); f.flush();
    for (const id of ['session-metrics', 'extension-activity', 'subagent-activity', 'queue-activity'])
      assert.equal(document.querySelector<HTMLElement>(`#${id}`)!.hidden, true, `${id} must obey capability revocation despite retained data`);
    f.snapshot({ messages: [], statusArea: { ...statusArea, metrics: undefined }, queue });
    assert.equal(document.querySelector<HTMLElement>('#session-metrics')!.hidden, true, 'supported but not reported stays hidden');
    assert.equal(document.querySelector('#session-metrics')!.getAttribute('aria-label'), 'Fixture usage');
    assert.equal(document.querySelector<HTMLElement>('#queue-activity')!.hidden, false);
  } finally { f.dom.window.close(); }
});

test('configuration progress reuses queued-turn layout and one shimmering title without changing confirmed controls or reading history on replacement', () => {
  const f = fixture();
  try {
    const native = [{ key: 'native', role: 'assistant', content: 'Retained answer' }];
    const statusArea = { capabilities: {}, controlsLabel: 'Fixture', controls: [{ id: 'model', label: 'Current model', title: 'Select model', disabled: false }] };
    const operation = { key: 'configuration:fixture', phase: 'queued' as const, title: 'Configuration change', text: 'Model: requested' };
    f.receive({ type: 'snapshot', state: { messages: native, statusArea }, transcript: { base: 0, revision: 1 } }); f.flush();
    const assistant = f.win.document.querySelector('article')!;
    f.receive({ type: 'snapshot', state: { messages: native, statusArea, configurationOperations: [operation] }, transcript: { base: 1, revision: 2, rows: [] } }); f.flush();
    const row = f.win.document.querySelector<HTMLElement>('.message.configuration')!;
    const title = row.querySelector<HTMLElement>('.delivery-status-text')!;
    assert.equal(row.parentElement?.className, 'queued-turns');
    assert.equal(title.textContent, 'Configuration change');
    assert.equal(title.classList.contains('delivery-status-shimmer'), true);
    assert.equal(f.win.document.querySelector('#model')!.textContent, 'Current model');
    let reads = 0;
    const replacement = { ...operation, text: 'Model: latest' };
    f.receive({ type: 'snapshot', state: { get messages() { reads++; return native; }, statusArea, configurationOperations: [replacement] }, transcript: { base: 2, revision: 3, rows: [] } }); f.flush();
    assert.equal(reads, 0, 'same-key progress is an incremental row update');
    assert.equal(f.win.document.querySelector('.message.configuration'), row);
    assert.equal(row.querySelector('.delivery-status-text'), title);
    assert.equal(row.querySelector('.configuration-text')!.textContent, 'Model: latest');
    assert.equal(f.win.document.querySelector('article.assistant'), assistant);
    f.view.setActive(false);
    const complete = { ...replacement, phase: 'completed' as const, title: 'Configuration change' };
    f.receive({ type: 'snapshot', state: { messages: native, statusArea: { ...statusArea, controls: [{ ...statusArea.controls[0], label: 'Latest model' }] }, configurationOperations: [complete] }, transcript: { base: 3, revision: 4, rows: [] } }); f.flush();
    assert.equal(title.classList.contains('delivery-status-shimmer'), true, 'hidden sessions defer painting');
    f.view.setActive(true); f.flush();
    assert.equal(f.win.document.querySelector('.message.configuration'), row);
    assert.equal(row.querySelector('.delivery-status-text'), title);
    assert.equal(title.classList.contains('delivery-status-shimmer'), false);
    assert.equal(row.parentElement?.id, 'messages');
    assert.equal(f.win.document.querySelector('#model')!.textContent, 'Latest model');
    assert.equal(f.sent.some(message => message.type === 'prompt'), false);
    f.receive({ type: 'sessionReset' }); f.flush();
    assert.equal(f.win.document.querySelector('.message.configuration'), null);
  } finally { f.dom.window.close(); }
});

for (const hidden of [false, true]) for (const empty of [false, true]) {
  test(`configuration acceptance anchors before later output with ${hidden ? 'hidden' : 'coalesced'} painting and ${empty ? 'empty' : 'existing'} history`, () => {
    const f = fixture();
    try {
      const document = f.win.document;
      const native = empty ? [] : [{ key: 'native', role: 'assistant', content: 'Existing answer' }];
      const operation = { key: 'configuration:fixture', phase: 'queued' as const, title: 'Configuration change', text: 'Model: requested' };
      f.receive({ type: 'snapshot', state: { messages: native, configurationOperations: [operation] }, transcript: { base: 0, revision: 1 } }); f.flush();
      const row = document.querySelector<HTMLElement>('.message.configuration')!;
      const title = row.querySelector<HTMLElement>('.delivery-status-text')!;
      const prompt = document.querySelector<HTMLTextAreaElement>('#prompt')!;
      prompt.value = 'Keep newer draft'; prompt.dispatchEvent(new f.win.Event('input')); prompt.focus();
      assert.equal(row.parentElement?.className, 'queued-turns');
      if (hidden) f.view.setActive(false);
      const operations = [{ ...operation, phase: 'completed' as const, title: 'Configuration change' }];
      f.receive({ type: 'snapshot', state: { messages: native, configurationOperations: operations }, transcript: { base: 1, revision: 2, rows: [] } });
      const future = { key: 'future', role: 'assistant', content: 'Later output' };
      f.receive({ type: 'snapshot', state: { messages: [...native, future], configurationOperations: operations }, transcript: { base: 2, revision: 3 } });
      assert.equal(title.classList.contains('delivery-status-shimmer'), true, 'painting is still deferred');
      if (hidden) { f.flush(); f.view.setActive(true); }
      f.flush();
      const keys = () => Array.from(document.querySelectorAll('#messages > article'), node => (node as HTMLElement).dataset.key);
      assert.deepEqual(keys(), [...native.map(message => message.key), operation.key, 'future']);
      assert.equal(document.querySelector('.message.configuration'), row);
      assert.equal(row.querySelector('.delivery-status-text'), title);
      assert.equal(title.classList.contains('delivery-status-shimmer'), false);
      assert.equal(row.classList.contains('sticky-turn'), false);
      assert.equal(row.parentElement?.id, 'messages');
      assert.equal(document.querySelector('.queued-turns'), null);
      // Later dirty updates must remain lazy and leave the accepted row in place.
      const updated = { ...future, content: 'Later output keeps streaming' };
      f.receive({ type: 'snapshot', state: { get messages(): never { return assert.fail('dirty output must not read history'); }, configurationOperations: operations }, transcript: { base: 3, revision: 4, rows: [updated] } }); f.flush();
      assert.deepEqual(keys(), [...native.map(message => message.key), operation.key, 'future']);
      assert.equal(document.querySelector('[data-key="future"]')?.textContent?.includes(updated.content), true);
      assert.equal(prompt.value, 'Keep newer draft');
      assert.equal(document.activeElement, prompt);
      assert.equal(f.sent.some(message => message.type === 'prompt'), false);
    } finally { f.dom.window.close(); }
  });
}

test('actionable Status-area metrics use ghost buttons and retain session-bound dispatch', () => {
  const f = fixture();
  try {
    f.snapshot({ messages: [], statusArea: {
      capabilities: { metrics: { label: 'Usage' } }, controlsLabel: 'Fixture', controls: [],
      metrics: '25% / 125k', metricParts: [{ text: '25% / ' }, { text: '125k', actionId: 'context-tier', title: 'Select context window' }],
    } });
    const metrics = f.win.document.querySelector<HTMLElement>('#session-metrics')!;
    const button = metrics.querySelector<HTMLButtonElement>('button')!;
    assert.equal(metrics.firstChild?.nodeType, f.win.Node.TEXT_NODE);
    assert.equal(button.className, 'ghost-button');
    assert.equal(button.getAttribute('aria-label'), 'Select context window');
    button.click();
    assert.deepEqual(JSON.parse(JSON.stringify(f.sent.at(-1))), { type: 'selectControl', id: 'context-tier' });
  } finally { f.dom.window.close(); }
});

test('metric tooltip-only changes invalidate presentation, retain text nodes and catch up without touching the draft', () => {
  const f = fixture();
  try {
    const statusArea = { capabilities: { metrics: { label: 'Fixture reported usage' } }, controlsLabel: 'Fixture', controls: [],
      metrics: '~$0.123 · 25.5% / 125k', metricsTitle: '12.3 AIC; 31,875 / 125,000 context tokens' };
    f.snapshot({ messages: [], statusArea });
    const metrics = f.win.document.querySelector<HTMLElement>('#session-metrics')!;
    const text = metrics.firstChild;
    const prompt = f.win.document.querySelector<HTMLTextAreaElement>('#prompt')!;
    prompt.value = 'Keep draft'; prompt.dispatchEvent(new f.win.Event('input')); prompt.focus();
    const revised = { ...statusArea, metricsTitle: '12.3001 AIC; 31,876 / 125,000 context tokens' };
    f.snapshot({ messages: [], statusArea: revised });
    assert.equal(metrics.title, revised.metricsTitle);
    assert.equal(metrics.getAttribute('aria-label'), revised.metricsTitle);
    assert.equal(metrics.firstChild, text, 'rounded display text stays mounted when only exact detail changes');
    f.view.setActive(false);
    f.snapshot({ messages: [], statusArea: { ...revised, metricsTitle: 'Latest exact AIC detail' } });
    assert.equal(metrics.title, revised.metricsTitle);
    f.view.setActive(true); f.flush();
    assert.equal(metrics.title, 'Latest exact AIC detail');
    assert.equal(metrics.firstChild, text);
    assert.equal(prompt.value, 'Keep draft');
    assert.equal(f.win.document.activeElement, prompt);
    assert.equal(f.sent.some(message => message.type === 'prompt'), false);
  } finally { f.dom.window.close(); }
});

test('shared raw blocks preserve literal rich-content fallback across hidden catch-up', () => {
  const f = fixture();
  try {
    const messages = [1, 2].map(id => ({ key: `rich-${id}`, role: 'assistant', content: [{ type: 'raw', text: JSON.stringify({ type: 'resource_link', uri: `file:///${id}`, name: '<b>literal</b>' }, null, 2) }] }));
    f.snapshot({ messages: [messages[0]] });
    const first = f.win.document.querySelector('article')!;
    f.view.setActive(false); f.snapshot({ messages });
    assert.equal(f.win.document.querySelectorAll('article').length, 1);
    f.view.setActive(true); f.flush();
    assert.equal(f.win.document.querySelector('article'), first);
    assert.equal(f.win.document.querySelectorAll('article').length, 2);
    assert.equal(f.win.document.querySelector('article b'), null);
    assert.equal(f.win.document.querySelector('article pre')?.textContent, messages[0].content[0].text);
  } finally { f.dom.window.close(); }
});
