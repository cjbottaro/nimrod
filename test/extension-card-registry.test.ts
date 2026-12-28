import '../src/bundled-card-renderers';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type {
  CardPlugin, CardPluginContext, CardSource, CustomMessageCardPlugin, ExtensionCard,
  ParallelCardPlugin, ReasoningCardPlugin, ToolCardData,
} from '../src/card-plugin-api';
import { validateExtensionCards } from '../src/extension-card-registry';
import { CardPluginCatalog } from '../src/pi/card-plugins/catalog';
import { disposeToolCard, renderToolCard, updateToolCard } from '../src/pi/tool-card';
import { createCustomMessageCard } from '../src/custom-message-card';
import { disposeReasoningCard, renderReasoningCard, updateReasoningCard } from '../src/pi/reasoning-card';
import { disposeParallelCard, renderParallelToolCard } from '../src/pi/parallel-card';

const inert = { apiVersion: 2 as const, supports: () => true, mount: () => ({ update() {}, dispose() {} }) };
const tool: CardPlugin = { ...inert, id: 'example.tool', tools: ['read'] };
const custom: CustomMessageCardPlugin = { ...inert, id: 'example.message', customTypes: ['notice'] };
const reasoning: ReasoningCardPlugin = { ...inert, id: 'example.reasoning', kind: 'reasoning' };
const parallel: ParallelCardPlugin = { ...inert, id: 'example.parallel', kind: 'parallel' };
const group = (scope: string, ...cards: ExtensionCard[]) => ({ id: 'example', scope, cards });

test('activation validates one distinct mounted card contract per ID', () => {
  validateExtensionCards([tool, custom, reasoning, parallel]);
  for (const invalid of [
    null, {}, [null], [tool, tool], [{ ...tool, apiVersion: 1 }], [{ ...tool, id: 'nimrod.read' }],
    [{ ...tool, tools: [] }], [{ ...tool, kinds: ['read'] }], [{ ...tool, matches: false }],
    [{ ...custom, tools: ['read'] }], [{ ...custom, customTypes: ['a', 'a'] }],
    [{ ...reasoning, kind: 'unknown' }], [{ ...reasoning, customTypes: ['notice'] }],
    [{ ...parallel, mount: undefined }], [{ ...parallel, targets: [{ backend: '' }] }],
  ]) assert.throws(() => validateExtensionCards(invalid));
});

test('group precedence, applicability and source specificity precede transitional readers and defaults', async () => {
  const catalog = new CardPluginCatalog();
  const legacy = { ...custom, id: 'legacy.notice' };
  await catalog.reload({ files: [], overrides: { read: 'nimrod.raw' } }, async () => '', message => assert.equal(message, ''), {
    readModule: async () => '', importModule: async () => ({ default: legacy }),
    loadPersonal: async () => ({ entries: ['legacy.ts'], plugins: [{ entry: 'legacy.ts', source: 'test', cacheHit: false }], warnings: [] }),
  });
  const message = { source: { backend: 'pi' }, customType: 'notice' };
  const sources: CardSource[] = [
    { backend: 'pi' }, { backend: 'copilot-sdk', agent: 'copilot' }, { backend: 'claude-code', agent: 'Claude Code' },
    { backend: 'codex', agent: 'codex' }, { backend: 'antigravity', protocol: 'acp', agent: 'fixture' },
  ];
  let immutable = false;
  const failing: CardPlugin = { ...tool, id: 'example.broken', matches(data) {
    immutable = Object.isFrozen(data) && Object.isFrozen(data.arguments);
    throw new Error('not applicable');
  } };
  const acp: CardPlugin = { ...tool, id: 'example.acp', targets: [{ backend: 'acp' }] };
  const exact: CardPlugin = { ...inert, id: 'example.exact', targets: [{ backend: 'antigravity', agent: 'fixture' }], kinds: ['read'] };
  const lower: CardPlugin = { ...tool, id: 'example.lower', targets: sources.map(({ backend }) => ({ backend })) };
  catalog.setExtensions([group('a', failing, tool, custom, acp, exact), group('b', lower)]);
  assert.equal(catalog.select({ name: 'read', arguments: { path: 'test' } }).id, tool.id);
  assert.equal(immutable, true);
  assert.equal(catalog.selectCustomMessage(message)?.id, custom.id);
  assert.equal(catalog.selectCustomMessage({ ...message, source: sources[2] }), undefined);
  assert.deepEqual(sources.map(source => catalog.select({ name: 'read', kind: 'read', source }).id),
    [tool.id, lower.id, lower.id, lower.id, exact.id]);
  assert.equal(catalog.select({ name: 'read', kind: 'read', source: { ...sources[4], agent: 'other' } }).id, acp.id);
  catalog.setExtensions([]);
  assert.equal(catalog.select({ name: 'read' }).id, 'nimrod.raw');
  assert.equal(catalog.selectCustomMessage(message)?.id, legacy.id);
  catalog.dispose();
});

test('retiring a collapsed lazy card aborts the plugin before its first reveal', () => {
  const dom = new JSDOM('<body></body>'), doc = dom.window.document;
  const catalog = new CardPluginCatalog();
  let disposed = 0, opened = 0;
  const plugin: CardPlugin = { ...tool, lazyBody: true, mount() {
    return { update(_, state) { if (!state.summaryOnly) opened++; }, dispose() { disposed++; } };
  } };
  catalog.setExtensions([group('lazy', plugin)]);
  const data = { name: 'read', resultOutput: 'original output' };
  const card = renderToolCard(doc, data, doc.createElement('details'), catalog.select(data), undefined, { lazy: true });
  try {
    doc.body.append(card);
    catalog.setExtensions([]);
    assert.equal(disposed, 1);
    card.open = true; card.dispatchEvent(new dom.window.Event('toggle'));
    assert.equal(opened, 0);
    assert.equal(card.querySelector('.card-plugin-body pre')?.textContent, 'original output');
  } finally { disposeToolCard(card); catalog.dispose(); dom.window.close(); }
});

test('reload immediately retires managed callbacks, preserving the existing shell and raw inspection', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const catalog = new CardPluginCatalog();
  const events: string[] = [];
  let saved!: CardPluginContext;
  const first: CardPlugin = { ...tool, mount(context) {
    saved = context;
    context.on(doc, 'example', () => { events.push('event'); });
    return {
      update() { events.push('update'); context.body.textContent = 'formatted'; },
      dispose() { events.push('dispose'); throw new Error('broken cleanup'); },
    };
  } };
  const data: ToolCardData = { name: 'read', arguments: { path: 'a' }, executionOutput: 'exact live', toolStatus: 'running' };
  catalog.setExtensions([group('v1', first)]);
  const plugin = catalog.select(data);
  const details = renderToolCard(doc, data, doc.createElement('details'), plugin);
  doc.body.append(details);
  details.open = true;
  const raw = details.querySelector<HTMLDetailsElement>('.tool-raw-output')!;
  raw.open = true;
  const output = raw.querySelector('pre')!;
  assert.equal(output.textContent, 'exact live');
  assert.equal(details.querySelectorAll('[data-extension-scope="v1"]').length, 2);
  doc.dispatchEvent(new dom.window.Event('example'));
  catalog.setExtensions([group('other', custom), group('v1', first)]);
  assert.equal(saved.signal.aborted, false);
  catalog.setExtensions([group('v2', { ...tool, id: 'example.replacement' })]);
  assert.equal(saved.signal.aborted, true);
  assert.equal(plugin.supports(data), false);
  assert.equal(details.querySelector('[data-extension-scope]'), null);
  saved.mutate(() => events.push('late'));
  doc.dispatchEvent(new dom.window.Event('example'));
  assert.equal(catalog.select(data).id, 'example.replacement');
  updateToolCard(doc, details, { ...data, resultOutput: 'exact final', toolStatus: 'result' });
  assert.equal(details.querySelector('.tool-raw-output'), raw);
  assert.ok(details.open && raw.open && output.isConnected);
  assert.match(raw.textContent!, /exact live/);
  assert.match(raw.textContent!, /exact final/);
  disposeToolCard(details);
  catalog.dispose();
  assert.deepEqual(events, ['update', 'event', 'dispose']);
  dom.window.close();
});

test('reasoning, parallel and custom messages select per view and retire without losing raw data', () => {
  const dom = new JSDOM('<body></body>');
  const doc = dom.window.document;
  const catalog = new CardPluginCatalog();
  const other = new CardPluginCatalog();
  const markdown = (text: string) => { const node = doc.createElement('p'); node.textContent = text; return node; };
  let disposals = 0;
  const release = () => { disposals++; };
  const reason: ReasoningCardPlugin = { ...reasoning, targets: [{ backend: 'codex' }], mount(ctx) {
    return { update(text, state) { ctx.body.textContent = state.streaming ? 'live' : text.length.toString(); }, dispose: release };
  } };
  const overview: ParallelCardPlugin = { ...parallel, mount(ctx) {
    return { update(data) { ctx.body.textContent = data.tools[0].preview ?? ''; }, dispose: release };
  } };
  const message: CustomMessageCardPlugin = { ...custom, mount(ctx) {
    return { update() { ctx.summary.textContent = 'Custom'; }, dispose: release };
  } };
  const source = { backend: 'codex' };
  catalog.setExtensions([group('active', reason, overview, message)]);
  assert.equal(other.selectReasoning('text', source).id, 'nimrod.reasoning');
  assert.equal(catalog.selectReasoning('text').id, 'nimrod.reasoning');
  const card = renderReasoningCard(doc, new Map(), 'r', 'one', markdown, true, {}, catalog, source)!;
  assert.equal(card.querySelector('.reasoning-body')!.textContent, 'live');
  updateReasoningCard(card, 'final text', markdown, false);
  assert.equal(card.querySelector('.reasoning-body')!.textContent, '10');
  const cluster = { id: 'p', tools: [{ id: 'a', name: 'read', status: 'running' as const, arguments: { path: 'a.ts' } }] };
  const parallelCard = renderParallelToolCard(doc, cluster, undefined, {}, catalog);
  assert.equal(parallelCard.querySelector('.parallel-tool-list')!.textContent, 'a.ts');
  const data = { source: { backend: 'pi' }, customType: 'notice', content: 'Original' };
  const notification = createCustomMessageCard(doc, catalog.selectCustomMessage(data)!, {});
  notification.update(data, false);
  const raw = notification.node.querySelector('details')!;
  raw.open = true;
  raw.dispatchEvent(new dom.window.Event('toggle'));
  assert.match(raw.textContent!, /Original/);
  catalog.setExtensions([]);
  assert.equal(disposals, 3);
  assert.match(card.querySelector('.reasoning-body')!.textContent!, /final text/);
  assert.match(parallelCard.querySelector('.parallel-tool-list')!.textContent!, /a\.ts/);
  assert.equal(notification.node.querySelector('details'), raw);
  assert.match(raw.textContent!, /Original/);
  notification.dispose(); disposeReasoningCard(card); disposeParallelCard(parallelCard);
  assert.equal(disposals, 3);
  dom.window.close();
});
