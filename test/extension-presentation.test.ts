import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { extensionCollection, showCollectionProgress, type ExtensionCollection } from '../src/extension-collection';
import type { ExtensionHost } from '../src/extension-activation';
import { disposeExtensionIndicators, paintExtensionIndicators } from '../src/extension-indicators';
import { disposeExtensionSettings, renderExtensionSettings, type SettingsEntry } from '../src/extension-settings';
import { installExtensionSidebar } from '../src/extension-sidebar';
import type { LinkedSession } from '../src/extension-tree';

test('view data is copied, bounded per item and across the collection, and preserves last good results', async () => {
  const item = { id: 'item', title: 'Item', detail: '', group: 'Tasks', sessionName: 'Work', data: { estimate: 'short' } };
  let items = [item];
  const collection = extensionCollection('board', 'Board', () => Promise.resolve(items), () => {});
  await collection.refresh();
  const first = collection.state.items;
  item.data.estimate = 'x'.repeat(8192);
  assert.equal(first[0].data?.estimate, 'short');
  await collection.refresh();
  assert.match(collection.state.error!, /too large/);
  assert.equal(collection.state.items, first);
  item.data.estimate = 'x'.repeat(8000);
  items = Array.from({ length: 132 }, (_, i) => ({ ...item, id: String(i) }));
  await collection.refresh();
  assert.match(collection.state.error!, /too large/);
  assert.equal(collection.state.items, first);
  items = [{ ...item, data: { estimate: 'short' } }];
  await collection.refresh();
  assert.equal(collection.state.error, undefined, 'an equivalent successful refresh clears the prior failure');
  assert.equal(collection.state.items, first);
  items = [item];
  await collection.refresh();
  assert.equal(collection.state.error, undefined);
  assert.equal(collection.state.items[0].data?.estimate, item.data.estimate);
  const recovered = collection.state.items;
  collection.invalidate();
  assert.deepEqual(collection.state.items, []);
  assert.equal(collection.state.loading, true);
  await collection.refresh();
  assert.notEqual(collection.state.items[0], recovered[0], 'settings invalidation retires the previous snapshot');
  assert.deepEqual(collection.state.items, recovered);
  collection.dispose();
});

test('a manual refresh queued behind a background poll shows progress until its own result', async () => {
  const pending: (() => void)[] = [];
  const collection = extensionCollection('board', 'Board', () => new Promise(resolve => pending.push(() => resolve([]))), () => {});
  const initial = collection.refresh();
  assert.equal(showCollectionProgress(collection.state), true);
  pending.shift()!(); await initial;
  const poll = collection.refresh();
  assert.equal(collection.state.loading, true);
  assert.equal(showCollectionProgress(collection.state), false, 'even an empty last result makes polling quiet');
  await collection.refresh(true);
  assert.equal(showCollectionProgress(collection.state), true);
  pending.shift()!(); await Promise.resolve();
  assert.equal(pending.length, 1);
  assert.equal(showCollectionProgress(collection.state), true);
  pending.shift()!(); await poll;
  assert.equal(showCollectionProgress(collection.state), false);
});

test('optimistic title edits survive stale polls and revert to the latest authoritative title on failure', async () => {
  const item = { id: 'one', title: '#1 Old', titleEdit: { value: 'Old', prefix: '#1 ' }, detail: '', group: 'Tasks', sessionName: 'Work' };
  const polls: ((value: typeof item[]) => void)[] = [];
  const collection = extensionCollection('board', 'Board', () => new Promise(resolve => polls.push(resolve)), () => {});
  const initial = collection.refresh(); polls.shift()!([item]); await initial;
  const poll = collection.refresh();
  let reject!: (error: Error) => void;
  const change = collection.editTitle('one', 'New', () => new Promise((_, fail) => { reject = fail; }));
  assert.equal(collection.state.items[0].title, '#1 New');
  polls.shift()!([item]); await poll;
  assert.equal(collection.state.items[0].title, '#1 New');
  reject(new Error('Forbidden'));
  await assert.rejects(change, /Forbidden/);
  assert.equal(collection.state.items[0].title, '#1 Old');
  const stale = collection.refresh();
  await collection.editTitle('one', 'Next', async () => 'Confirmed');
  assert.equal(collection.state.items[0].title, '#1 Confirmed');
  polls.shift()!([item]); await Promise.resolve();
  assert.equal(collection.state.items[0].title, '#1 Confirmed');
  polls.shift()!([{ ...item, title: '#1 Confirmed', titleEdit: { ...item.titleEdit, value: 'Confirmed' } }]);
  await stale;
  assert.equal(collection.state.items[0].title, '#1 Confirmed');
  collection.dispose();
});

test('retained item bindings do not consult the collection they mounted with', t => {
  const dom = new JSDOM('<nav><button role="tab">All</button></nav><main></main>');
  const doc = dom.window.document;
  const sidebar = installExtensionSidebar(doc.querySelector('nav')!, doc.querySelector('main')!, {
    nativeTab: () => doc.querySelector('button')!, currentSession: () => undefined, links: () => [],
    async open() {}, link() {}, navigation() {}, error: assert.fail,
  });
  t.after(() => { sidebar.dispose(); dom.window.close(); });
  let generation = 0, staleReads = 0;
  const Item = () => doc.createElement('span');
  function publish() {
    const revision = ++generation;
    const item = { id: 'stable', title: 'Task ' + revision, detail: '', group: 'Open', sessionName: 'Task' };
    sidebar.sync([{ id: 'tasks', label: 'Tasks', loading: false, scope: 'activation',
      items: [item, { ...item, id: 'rotating-' + revision }],
      views: { get Item() { if (revision !== generation) staleReads++; return Item; } },
    }]);
  }
  publish();
  doc.getElementById('sidebar-extension-tasks')!.click();
  const retained = doc.querySelector('.extension-parent')!;
  for (let i = 0; i < 10; i++) publish();
  assert.equal(doc.querySelector('.extension-parent'), retained);
  assert.equal(retained.getAttribute('aria-label'), 'Task 11 · Open');
  assert.equal(staleReads, 0);
});

test('collection updates retain group controls, disclosure, focus and linked rows without discovery on loading', async t => {
  const dom = new JSDOM('<nav><button role="tab">All</button></nav><main></main>');
  const doc = dom.window.document, native = doc.querySelector('button')!, sessions = doc.querySelector('main')!;
  const item = { id: 'a', title: 'First', group: 'Open', detail: '', sessionName: 'First' };
  const other = { ...item, id: 'b', group: 'Pending', title: 'Other' };
  const link: LinkedSession = {
    id: 'linked', item: 'a', lastUsed: 100,
    entry: { key: 'linked', title: 'First', status: 'ready', open: true, harnessLabel: 'Pi' },
  };
  let reads = 0, runs = 0, current: string | undefined = link.id;
  let otherLinks: LinkedSession[] = [];
  let isCurrent!: () => boolean;
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  const sidebar = installExtensionSidebar(doc.querySelector('nav')!, sessions, {
    nativeTab: () => native, links: () => { reads++; return [link, ...otherLinks]; }, currentSession: () => current,
    open: (_extension, _item, _link, valid) => { isCurrent = valid; return pending; },
    link() {}, navigation() {}, error: assert.fail,
  });
  t.after(() => { sidebar.dispose(); dom.window.close(); });
  const data: ExtensionCollection = {
    id: 'tasks', label: 'Tasks', loading: false, listRevision: 1, items: [item, other],
    refreshAction: { label: 'Sync', enabled: true, run: async () => { runs++; } },
  };
  sidebar.sync([data]);
  const tab = doc.getElementById('sidebar-extension-tasks')!;
  tab.click();
  const parent = doc.querySelector<HTMLButtonElement>('.extension-parent')!;
  const child = doc.querySelector<HTMLButtonElement>('.session-row')!;
  const refresh = doc.querySelector<HTMLButtonElement>('.extension-collection-refresh')!;
  const open = doc.querySelectorAll<HTMLButtonElement>('.extension-filters button')[1];
  const jump = doc.querySelector('select')!, option = jump.options[1];
  assert.equal(child.getAttribute('aria-current'), 'true');
  child.focus();
  sidebar.sync([{ ...data, loading: true }]);
  assert.equal(refresh.textContent, 'Sync');
  assert.equal(refresh.getAttribute('aria-disabled'), 'false');
  sidebar.sync([{ ...data, loading: true, manualRefreshing: true }]);
  assert.equal(refresh.textContent, 'Refreshing…');
  refresh.click();
  assert.equal(runs, 0);
  assert.equal(reads, 1);
  assert.equal(doc.activeElement, child);
  current = undefined; sidebar.mark();
  assert.equal(child.hasAttribute('aria-current'), false);
  parent.click();
  sidebar.sync([{ ...data, items: [other, { ...item, title: 'Changed' }] }]);
  assert.equal(doc.querySelector('.extension-parent'), parent);
  assert.match(parent.textContent!, /Changed/);
  assert.equal(parent.getAttribute('aria-expanded'), 'false');
  assert.equal(jump.options[2], option);
  assert.equal(doc.querySelectorAll('.extension-filters button')[2], open);
  refresh.click();
  assert.equal(runs, 1);
  open.click();
  assert.equal(jump.value, 'Open');
  assert.equal(open.getAttribute('aria-selected'), 'true');
  assert.equal(doc.querySelector('.session-row'), child);
  const scroller = doc.querySelector<HTMLElement>('.extension-collection-scroll')!;
  const root = parent.closest<HTMLElement>('.extension-item')!;
  let layoutReads = 0, reveals = 0;
  Object.defineProperty(scroller, 'offsetHeight', { value: 100 });
  scroller.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 200, 100);
  root.getBoundingClientRect = () => { layoutReads++; return new dom.window.DOMRect(0, 0, 200, 20); };
  child.getBoundingClientRect = () => { reveals++; return new dom.window.DOMRect(0, 96, 200, 20); };
  otherLinks = [{ ...link, id: 'outside-group', item: other.id }];
  sidebar.linksChanged();
  await Promise.resolve();
  assert.equal(layoutReads, 0, 'a link outside the active group is irrelevant to its layout');
  assert.equal(parent.getAttribute('aria-expanded'), 'false');
  otherLinks = [];
  current = link.id;
  sidebar.linksChanged({ extension: 'tasks', item: item.id, session: link.id });
  await Promise.resolve();
  assert.equal(parent.getAttribute('aria-expanded'), 'true', 'creation still expands the branch when links compare equal');
  assert.equal(reveals, 1, 'creation still gets its explicit post-layout reveal');
  assert.equal(scroller.scrollTop, 16);
  child.click();
  assert.equal(child.getAttribute('aria-busy'), 'true');
  assert.equal(isCurrent(), true);
  open.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.equal(jump.value, '');
  assert.equal(isCurrent(), false);
  assert.equal(child.hasAttribute('aria-busy'), false);
  resolve();
  await pending;
  child.focus();
  link.item = other.id;
  sidebar.linksChanged();
  await Promise.resolve();
  assert.equal(doc.querySelector('.session-row'), child);
  assert.equal(doc.activeElement, child);
  assert.match(child.closest('.extension-item')!.textContent!, /Other/);
  sidebar.sync([]);
  assert.equal(doc.activeElement, native);
  assert.equal(sessions.hidden, false);
  sidebar.dispose();
  assert.equal(doc.querySelector('.extension-collection'), null);
});

test('indicator slots retain focus and SVG artwork, and route clicks to the current destination', t => {
  const dom = new JSDOM('<main></main>');
  t.after(() => dom.window.close());
  const doc = dom.window.document, node = doc.querySelector('main')!;
  const opened: string[] = [];
  const item = { icon: 'check', tone: 'green', label: 'Done', href: 'https://example.org/old' } as const;
  paintExtensionIndicators(node, { indicators: [item] }, assert.fail);
  const link = node.querySelector('a')!, path = link.querySelector('path')!;
  link.focus();
  paintExtensionIndicators(node, { indicators: [{ ...item, href: 'https://example.org/new', path: 'M1 2L3 4' }] }, href => opened.push(href));
  assert.equal(doc.activeElement, link);
  assert.equal(link.querySelector('path'), path);
  assert.equal(path.hasAttribute('stroke'), false);
  link.click();
  assert.deepEqual(opened, ['https://example.org/new']);
  disposeExtensionIndicators(node);
  assert.equal(node.childElementCount, 0);
});

test('approval updates preserve a composing settings field and target the latest entry', async t => {
  const dom = new JSDOM('<main></main>');
  t.after(() => dom.window.close());
  const doc = dom.window.document, container = doc.querySelector('main')!;
  const host: ExtensionHost = {
    project: () => '/project', sessions: () => [], session: () => undefined,
    readSettings: () => ({ prefix: 'Original' }), saveSettings: async () => {},
    input: async () => undefined, confirm: async () => false, metadata() {}, cancel() {}, paint() {}, changed() {}, feedback() {},
  };
  const entry: SettingsEntry = { found: {
    slot: 'fixture', fingerprint: 'first', trusted: false,
    manifest: { version: 1, name: 'Fixture', id: 'fixture', settings: [{ id: 'prefix', label: 'Prefix', description: 'Label prefix' }] },
  } };
  const saves: SettingsEntry[] = [];
  const render = (value: SettingsEntry) => renderExtensionSettings(container, host, [value], false, false, () => assert.fail(),
    async target => { saves.push(target); });
  render(entry);
  const input = container.querySelector('input')!;
  input.focus();
  input.value = 'Draft';
  input.setSelectionRange(1, 3);
  const next: SettingsEntry = { ...entry, busy: 'Approving' };
  render(next);
  assert.equal(doc.activeElement, input);
  assert.equal(input.value, 'Draft');
  assert.equal(input.selectionStart, 1);
  assert.equal(container.querySelector('button')!.disabled, true);
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
  assert.equal(doc.activeElement, input);
  input.dispatchEvent(new dom.window.Event('change'));
  await Promise.resolve();
  assert.equal(saves[0], next);
  disposeExtensionSettings(container);
  assert.equal(container.childElementCount, 0);
});
