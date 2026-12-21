import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { ACTIONS, readKeyOverrides } from '../src/keybindings';
import { installProjectExtensions, paintExtensionIndicators } from '../src/project-extensions';
import type { ExtensionBackend, ExtensionHost, Discovery } from '../src/extension-activation';
import type { ExtensionManifest, ExtensionModule, ExtensionSession, RowResult } from '../src/extension-api';
import { collectionTree, type LinkedSession } from '../src/extension-tree';
import { extensionState } from '../src/extension-state';
import { installExtensionSidebar } from '../src/extension-sidebar';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function gate<T>() {
  let resolve!: (result: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function found(id: string, fields: Partial<Extract<ExtensionManifest, { version: 1 }>> = {}, trusted = true): Discovery {
  return { slot: id, fingerprint: id, trusted, manifest: { version: 1, name: id, id, ...fields }, source: trusted ? id : undefined };
}
const label = (id: string, text: string): RowResult => ({ id, indicators: [{ icon: 'check', tone: 'green', label: text }] });
const action = { id: 'edit', label: 'Edit', detail: 'Edit metadata', rowMenu: true };
function fixture(entries: Discovery[], modules: Record<string, ExtensionModule>) {
  const dom = new JSDOM('<main></main>');
  const sessions = new Map<string, ExtensionSession>();
  for (const id of ['one', 'two']) sessions.set(id, { id, title: id, harness: 'fixture' });
  const settings = new Map<string, Record<string, string>>();
  const notices = new Map<string, { owner?: string; message: string }>();
  const host: ExtensionHost = {
    project: () => '/fixture', sessions: () => [...sessions.values()], session: (_, id) => sessions.get(id),
    readSettings: id => settings.get(id) ?? {}, saveSettings: async (id, values) => { settings.set(id, values); },
    metadata: (_, id, value) => sessions.set(id, { ...sessions.get(id)!, metadata: value ?? undefined }),
    confirm: async () => true, input: async () => 'test', cancel() {}, paint() {}, changed() {},
    feedback(id, _, owner, message) { if (message) notices.set(id, { owner, message }); else notices.delete(id); },
  };
  const backend: ExtensionBackend = {
    discover: async () => ({ entries: structuredClone(entries), errors: [] }),
    trust: async (item, enable) => {
      const source = entries.find(entry => entry.slot === item.slot)!;
      source.trusted = enable; source.source = enable ? item.slot : undefined;
    },
    load: async source => modules[source], start: async () => {}, stop: async () => {},
    exec: async () => ({ stdout: '', code: 0 }),
  };
  const manager = installProjectExtensions(dom.window as unknown as Window, host, backend);
  return { manager, dom, host, backend, sessions, settings, notices,
    dispose() { manager.dispose(); dom.window.close(); } };
}

test('approval, independent activation failures, live action registration and disable rollback', async t => {
  let starts = 0;
  const f = fixture([found('alpha', { actions: [action] }, false), found('broken')], {
    alpha: { activate() { starts++; return { actions: { edit() {} } }; } },
    broken: { activate() { throw new Error('fixture load failure'); } },
  });
  t.after(f.dispose);
  const result = await f.manager.load();
  assert.match(result.error!, /fixture load failure/);
  assert.equal(result.active, 0); assert.equal(starts, 0);
  await f.manager.toggle(f.manager.available(true)[0]);
  const id = 'extension-alpha:edit';
  assert.ok(ACTIONS.some(item => item.id === id));
  const original = f.backend.trust;
  f.backend.trust = async () => { throw new Error('disk full'); };
  await f.manager.toggle(f.manager.available(false)[0]);
  assert.equal(starts, 2);
  assert.match(f.notices.get('extension:alpha')!.message, /disk full/);
  f.backend.trust = original;
  await f.manager.toggle(f.manager.available(false)[0]);
  assert.ok(!ACTIONS.some(item => item.id === id));
  assert.deepEqual(readKeyOverrides({ [id]: ['primary+shift+y'] }), { [id]: ['primary+shift+y'] });
});

test('a hung refresh neither blocks siblings nor survives reload; stale results cannot repaint', async t => {
  const wait = gate<RowResult[]>();
  let retired = 0, runs = 0, previous: AbortSignal | undefined;
  const f = fixture([found('slow'), found('other')], {
    slow: { activate({ signal }) {
      previous ??= signal;
      return { dispose() { retired++; }, refresh: () => ++runs === 1 ? wait.promise : [label('one', 'fresh')] };
    } },
    other: { activate: () => ({ refresh: () => [label('one', 'sibling')] }) },
  });
  t.after(f.dispose);
  await f.manager.load(); await tick();
  assert.equal(f.manager.row('one')?.indicators[0].label, 'sibling');
  await f.manager.load(); await tick();
  assert.equal(previous?.aborted, true); assert.equal(retired, 1);
  wait.resolve([label('one', 'retired')]); await tick();
  assert.deepEqual(f.manager.row('one')?.indicators.map(item => item.label), ['fresh', 'sibling']);
});

test('initial batching, linked-only observation and coalesced targeted settlement', async t => {
  const batches: string[][] = [], events: string[] = [];
  const f = fixture([found('watch', { observe: 'linked', refreshOnSettlement: true, events: ['settled', 'closed'] })], {
    watch: { activate: () => ({
      refresh(rows) { batches.push(rows.map(row => row.id)); return rows.map(row => label(row.id, 'ready')); },
      onEvent(event, row) { events.push(event + ':' + row.id); },
    }) },
  });
  t.after(f.dispose);
  for (let i = 0; i < 25; i++) f.sessions.set(String(i), { id: String(i), title: '', harness: 'fixture', metadata: { value: i } });
  await f.manager.load(); await tick();
  assert.deepEqual(batches.map(batch => batch.length), [24, 1]);
  f.manager.event('settled', 'one');
  f.manager.event('settled', '3'); f.manager.event('settled', '3'); await tick();
  assert.deepEqual(batches[2], ['3']);
  f.manager.event('closed', '3'); f.sessions.delete('3');
  assert.equal(f.manager.row('3'), undefined);
  assert.deepEqual(events, ['settled:3', 'settled:3', 'closed:3']);
});

test('project actions need no selected session; row actions keep the original target and pending owner', async t => {
  const wait = gate<{ metadata: string }>();
  const f = fixture([found('sample', { actions: [action, { ...action, id: 'global', scope: 'project', rowMenu: false }] })], {
    sample: { activate: () => ({ actions: {
      edit({ session }) { assert.equal(session?.id, 'two'); return wait.promise; },
      global({ session }) { assert.equal(session, undefined); },
    } }) },
  });
  t.after(f.dispose); await f.manager.load();
  assert.equal(f.manager.actions().length, 1);
  await f.manager.actions()[0].run();
  const actions = f.manager.actions('two', true);
  assert.equal(actions.length, 1);
  const pending = actions[0].run();
  assert.equal([...f.notices.values()][0]?.owner, 'two');
  f.manager.event('closed', 'two'); f.sessions.delete('two');
  wait.resolve({ metadata: 'late' }); await pending;
  assert.equal(f.sessions.size, 1);
  assert.equal(f.sessions.get('one')?.metadata, undefined);
  assert.equal(f.notices.size, 0);
});

test('settings preserve whitespace and invalidate stale action and refresh results', async t => {
  const actionGate = gate<{metadata: string}>(), refreshGate = gate<RowResult[]>();
  const f = fixture([found('config', { actions: [action], settings: [{ id: 'prefix', label: 'Prefix', description: 'Label', default: 'old' }] })], {
    config: { activate: () => ({
      actions: { edit: () => actionGate.promise },
      refresh: (_, api) => api.settings.prefix === 'old' ? refreshGate.promise : [label('one', api.settings.prefix)],
    }) },
  });
  t.after(f.dispose); await f.manager.load();
  const pending = f.manager.actions('one')[0].run();
  const root = f.dom.window.document.querySelector('main')!;
  f.manager.render(root);
  const field = root.querySelector('input')!;
  field.value = 'New: '; field.dispatchEvent(new f.dom.window.Event('change')); await tick();
  assert.equal(f.settings.get('config')?.prefix, 'New: ');
  actionGate.resolve({ metadata: 'stale' }); refreshGate.resolve([label('one', 'stale')]); await pending; await tick();
  assert.equal(f.sessions.get('one')?.metadata, undefined);
  assert.equal(f.manager.row('one')?.indicators[0].label, 'New: ');
});

test('named processes are scoped to an activation and stopped on disable', async t => {
  const stopped: string[] = [], started: string[] = [];
  const f = fixture([found('process', { actions: [action], processes: { example: { executable: 'example', pathSetting: 'path' } } })], {
    process: { activate: () => ({ actions: { async edit(_, api) {
      await assert.rejects(api.exec('other', []));
      await api.exec('example', ['a b']);
    } } }) },
  });
  t.after(f.dispose);
  f.backend.start = async id => { started.push(id); };
  f.backend.stop = async id => { stopped.push(id); };
  let executed = false;
  f.backend.exec = async (_, token, args, name) => {
    assert.equal(token, started[0]); assert.equal(name, 'example'); assert.deepEqual(args, ['a b']);
    executed = true; return { stdout: '', code: 0 };
  };
  await f.manager.load(); await f.manager.actions('one')[0].run();
  await f.manager.toggle(f.manager.available(false)[0]);
  assert.equal(executed, true); assert.deepEqual(stopped, started);
});

test('the collection button shares the project action and retires with its activation', async t => {
  const pending = gate<void>();
  let actions = 0, lists = 0;
  const f = fixture([found('inbox', {
    sidebar: { label: 'Inbox', refreshAction: 'sync' },
    actions: [action, { id: 'sync', label: 'Refresh inbox', detail: '', scope: 'project' }],
  })], {
    inbox: { activate: () => ({
      list() { lists++; return []; },
      actions: {
        edit() { throw new Error('Wrong target'); },
        async sync({ session }) {
          assert.equal(session, undefined);
          actions++; await pending.promise; return { refresh: true };
        },
      },
    }) },
  });
  t.after(f.dispose);
  f.sessions.clear();
  await f.manager.load(); await tick();
  const button = f.manager.collections()[0].refreshAction!;
  assert.equal(button.label, 'Refresh inbox');
  const running = button.run();
  assert.equal(f.manager.actions()[0].enabled, false);
  assert.equal(f.manager.collections()[0].refreshAction?.enabled, false);
  await f.manager.actions()[0].run();
  assert.equal(actions, 1);
  pending.resolve(); await running; await tick();
  assert.equal(lists, 2);
  assert.equal(f.manager.collections()[0].refreshAction?.enabled, true);
  await f.manager.toggle(f.manager.available(false)[0]);
  await button.run();
  assert.equal(actions, 1);
});

test('sidebar discovery works without sessions, coalesces refresh, retains stale results and retires', async t => {
  const gates = [gate<import('../src/extension-api').SidebarItem[]>(), gate<import('../src/extension-api').SidebarItem[]>()];
  let calls = 0;
  const f = fixture([found('queue', { sidebar: { label: 'Inbox' }, observe: 'linked',
    actions: [{ id: 'sync', label: 'Sync', detail: '', scope: 'project' }] })], {
    queue: { activate: () => ({ list: () => gates[calls++].promise, actions: { sync: () => ({ refresh: true }) } }) },
  });
  t.after(f.dispose); f.sessions.clear();
  await f.manager.load();
  assert.equal(calls, 1);
  await f.manager.actions()[0].run(); await f.manager.actions()[0].run();
  assert.equal(calls, 1);
  const item = { id: 'item', title: 'Task', detail: 'Team', sessionName: 'Work', group: 'Open', attention: true };
  gates[0].resolve([item]); await tick();
  assert.equal(calls, 2);
  assert.equal(f.manager.collections()[0].refreshAction, undefined);
  assert.equal(f.manager.collections()[0].items[0].title, 'Task');
  gates[1].resolve([item, item]); await tick();
  assert.match(f.manager.collections()[0].error!, /duplicate/);
  assert.equal(f.manager.collections()[0].items.length, 1);
  await f.manager.toggle(f.manager.available(false)[0]);
  assert.deepEqual(f.manager.collections(), []);
});

test('compact linked rows use contextual labels only for exact titles and keep their original identity', async t => {
  const item = { id: 'task', title: 'Task', detail: 'Team', sessionName: 'Work on task', sessionLabel: 'Work', group: 'Open' };
  const f = fixture([found('tasks', { sidebar: { label: 'Tasks' } })], {
    tasks: { activate: () => ({ list: () => [item] }) },
  });
  t.after(f.dispose);
  await f.manager.load(); await tick();
  const doc = f.dom.window.document;
  const tabs = doc.createElement('div'), sessions = doc.createElement('div'), native = doc.createElement('button');
  tabs.append(native); doc.body.append(tabs, sessions);
  const link: LinkedSession = {
    id: 'one', item: item.id, lastUsed: 100,
    entry: { key: 'one', title: item.sessionName, status: 'ready', open: true, harnessLabel: 'Copilot', timestamp: Date.now() - 150_000 },
  };
  const sidebar = installExtensionSidebar(tabs, sessions, {
    nativeTab: () => native, links: () => [link], currentSession: () => link.id,
    open: async () => {}, link() {}, navigation() {}, error: assert.fail,
  });
  sidebar.sync(f.manager.collections());
  doc.getElementById('sidebar-extension-tasks')!.click();
  const child = doc.querySelector<HTMLButtonElement>('.extension-children .session-row')!;
  const label = child.querySelector('.session-row-label')!, time = child.querySelector('time')!;
  assert.equal(label.textContent, 'Work');
  assert.match(child.title, /Work on task/);
  assert.match(child.getAttribute('aria-label')!, /Work on task/);
  assert.equal(child.querySelector('small')!.firstElementChild!.textContent, 'Copilot');
  assert.equal(time.textContent, '2m');
  sidebar.refreshTimes();
  assert.equal(time.textContent, '2m');
  sidebar.update(link.id, { ...link.entry, title: 'Work on task — follow-up', status: 'working' });
  assert.equal(label.textContent, 'Work on task — follow-up');
  assert.equal(child.querySelector('.session-indicator')!.getAttribute('data-state'), 'working');
  assert.equal(child.querySelector('time'), time);
  assert.equal(link.entry.title, 'Work on task');
});

test('collection trees rank unique parents by All order and then creation time', () => {
  const items = ['undated', 'older', 'pinned', 'newer', 'active', 'closed'].map((id, i) =>
    ({ id, title: id, detail: '', sessionName: id, group: 'Items', createdAt: i || undefined }));
  const link = (id: string, item: string, lastUsed: number, pinned = false): LinkedSession => ({
    id, item, lastUsed, pinned,
    entry: { key: id, title: id, harnessLabel: 'Fixture', status: 'ready', open: item !== 'closed' },
  });
  const nodes = collectionTree(items, [link('a', 'active', 10), link('b', 'closed', 20),
    link('c', 'active', 30), link('d', 'pinned', 1, true), link('e', 'missing', 100)]);
  assert.deepEqual(nodes.map(node => node.item.id), ['pinned', 'active', 'closed', 'newer', 'older', 'undated']);
  assert.deepEqual(nodes[1].children.map(child => child.id), ['c', 'a']);
  assert.equal(nodes[0].children.length, 1);
});

test('session data isolates extension IDs, follows late identity and purges without a runtime', () => {
  const values = new Map<string, unknown>();
  const state = extensionState({ project: () => '/project', keys: () => values.keys(), read: key => values.get(key),
    save: (key, value) => values.set(key, value), remove: keys => keys.forEach(key => values.delete(key)) });
  const tab = { lifecycle: { key: undefined as string | undefined, identity: { kind: 'fixture', sessionId: '123' } } };
  state.set(tab, 'alpha', { note: 'temporary' }); assert.equal(values.size, 0);
  tab.lifecycle.key = 'saved'; state.identified(tab);
  state.set(tab, 'beta', 'other');
  assert.deepEqual(state.read(tab, 'alpha'), { note: 'temporary' });
  state.set(tab, 'alpha', null);
  assert.equal(state.read(tab, 'beta'), 'other');
  assert.equal(state.saved('beta', 'other')[0].reference?.sessionId, '123');
  assert.equal(state.saved('alpha', 'other').length, 0);
  // Existing versions could store a model on Close. Read those records for compatibility.
  const key = [...values.keys()][0];
  values.set(key, { ...values.get(key) as Record<string, unknown>, '@model': 'review-model' });
  state.rememberClosed({ ...tab, title: 'Renamed', lastUsed: 123 });
  assert.equal(state.legacyModel(tab), 'review-model');
  const another = { lifecycle: { key: 'second', identity: { kind: 'fixture', sessionId: '456' } } };
  state.set(another, 'beta', 'other');
  assert.deepEqual(state.saved('beta').map(row => row.reference?.sessionId), ['123', '456']);
  assert.equal(state.saved('beta')[0].reference?.name, 'Renamed');
  assert.equal(state.saved('beta')[0].model, 'review-model');
  state.removeSessions(['saved']); assert.equal(values.size, 1);
  assert.equal(state.saved('beta')[0].reference?.sessionId, '456');
  state.removeSessions(['second']); assert.equal(values.size, 0);
  assert.deepEqual(state.saved('beta', 'other'), []);
});

test('row slots bound visible indicators, keep accessible labels and avoid unchanged DOM work', () => {
  const dom = new JSDOM('<span></span>');
  try {
    const node = dom.window.document.querySelector('span')!;
    const row = { indicators: ['A', 'B', 'C', 'D', 'E'].map(text => label('one', text).indicators[0]) };
    paintExtensionIndicators(node, row);
    assert.equal(node.children.length, 4);
    assert.equal(node.querySelectorAll('svg[viewBox="0 0 16 16"]').length, 3);
    assert.equal(node.textContent, '+2');
    assert.equal(node.getAttribute('aria-label'), 'A · B · C · D · E');
    const first = node.firstChild;
    paintExtensionIndicators(node, row);
    assert.equal(node.firstChild, first);
    paintExtensionIndicators(node); assert.equal(node.hidden, true);
  } finally { dom.window.close(); }
});
