import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createRenderEffect } from 'solid-js';
import type { SidebarItem } from '../src/extension-api';
import { extensionCollection, type ExtensionCollection } from '../src/extension-collection';
import { installExtensionSidebar } from '../src/extension-sidebar';
import type { LinkedSession } from '../src/extension-tree';
import { ui } from '../src/extension-ui';

const count = 2_000, now = Date.UTC(2026, 5, 1, 12), minute = 60_000;
const itemId = (index: number) => `TASK-${index + 1000}`;
const rowHeight = 28, zoom = 1.25;
function workItem(index: number): SidebarItem {
  const id = itemId(index);
  return {
    id, title: `${id} · ${['Release notes', 'Improve cache keys', 'Verify migration'][index % 3]}`,
    detail: ['Runtime', 'Workspace', 'Session ownership', 'Packaging'][index % 4],
    group: ['In review', 'Ready', 'Archived'][index % 3], createdAt: now - index * minute,
    sessionName: `Investigate ${id}`, sessionLabel: 'Investigation', attention: index % 7 === 0,
    indicators: index % 8 === 0 ? [{ icon: 'status', tone: 'amber', label: 'Needs review' }] : [],
  };
}

function linkedSessions(): LinkedSession[] {
  return Array.from({ length: 128 }, (_, index) => {
    const item = itemId(index);
    const timestamp = now - (index + 2) * minute;
    const open: LinkedSession = {
      id: `window-row-${index}`, item, lastUsed: timestamp, pinned: index === 0,
      entry: { key: `pi-${index}`, title: `Investigate ${item}`, timestamp, open: true,
        status: index % 7 === 0 ? 'unread' : 'ready', harnessLabel: 'Pi' },
    };
    const reference = { kind: 'copilot', sessionId: `copilot-${index}` };
    const closed: LinkedSession = {
      id: `copilot:${JSON.stringify(reference.sessionId)}`, item, lastUsed: timestamp - 1,
      entry: { key: `copilot:${JSON.stringify(reference.sessionId)}`, title: `Review ${item}`, timestamp: timestamp - 1,
        open: false, status: 'closed', harnessLabel: 'Copilot', reference },
    };
    return index % 4 === 0 ? [open, closed] : index % 4 === 1 ? [closed] : [open];
  }).flat();
}

// Derive geometry from actual DOM order and expanded branch size. Cache per
// structural publication, not per rectangle read (which would make this O(n²)).
function syntheticLayout(win: JSDOM['window'], scroller: HTMLElement, list: HTMLElement) {
  const viewportTop = 40, viewportHeight = 224;
  let dirty = true, reads = 0;
  const moves = new win.MutationObserver(() => { dirty = true; });
  moves.observe(list, { childList: true });
  const positions = new Map<Element, { top: number; height: number }>();
  Object.defineProperty(scroller, 'offsetHeight', { value: viewportHeight });
  scroller.getBoundingClientRect = () => new win.DOMRect(0, viewportTop, 320, viewportHeight * zoom);
  function layout() {
    if (moves.takeRecords().length) dirty = true;
    if (!dirty) return;
    dirty = false;
    positions.clear();
    let top = 0;
    for (const child of list.children) {
      const row = child as HTMLElement;
      const branch = row.querySelector<HTMLElement>('.extension-children');
      const height = rowHeight + (branch && !branch.hidden ? branch.childElementCount * 22 : 0);
      positions.set(row, { top, height });
      top += height;
      row.getBoundingClientRect = () => {
        reads++;
        layout();
        const position = positions.get(row)!;
        return new win.DOMRect(0, viewportTop + (position.top - scroller.scrollTop) * zoom, 320, position.height * zoom);
      };
    }
  }
  layout();
  return { offset: (row: Element) => row.getBoundingClientRect().top - viewportTop,
    get reads() { return reads; }, dispose: () => { moves.disconnect(); positions.clear(); } };
}

function mutationSummary(records: readonly MutationRecord[], list: HTMLElement) {
  const result = { records: records.length, attributes: 0, characterData: 0, childList: 0, listAdded: 0, listRemoved: 0 };
  for (const record of records) {
    result[record.type]++;
    if (record.target === list && record.type === 'childList') {
      result.listAdded += record.addedNodes.length;
      result.listRemoved += record.removedNodes.length;
    }
  }
  return result;
}

test('2,000-item collection refresh retains its tree and isolates row presentation', { timeout: 60_000 }, async t => {
  const dom = new JSDOM('<nav><button role="tab" aria-selected="true">All</button></nav><main></main>');
  const win = dom.window, doc = win.document, native = doc.querySelector('button')!, sessions = doc.querySelector('main')!;
  t.mock.timers.enable({ apis: ['Date'], now });
  let inventory = Array.from({ length: count }, (_, index) => workItem(index));
  let links = linkedSessions(), listReads = 0, linkReads = 0, listError = '';
  const errors: string[] = [], nativeCalls: string[] = [], destinations: string[] = [];
  Object.assign(win, { __TAURI_INTERNALS__: { async invoke(command: string) {
    nativeCalls.push(command);
    throw new Error(`Unexpected native request: ${command}`);
  } } });
  const focusId = 'window-row-64';
  const opened: { extension: string; item: SidebarItem; target: LinkedSession | undefined; current(): boolean }[] = [];
  let rejectOpen!: (error: Error) => void;
  const sidebar = installExtensionSidebar(doc.querySelector('nav')!, sessions, {
    nativeTab: () => native,
    links(extension) { assert.equal(extension, 'work'); linkReads++; return links; },
    currentSession: () => focusId,
    open(extension, item, target, current) {
      opened.push({ extension, item, target, current });
      return new Promise<void>((_, reject) => { rejectOpen = reject; });
    },
    link: href => destinations.push(href), navigation() {}, error: message => errors.push(message),
  });
  const collection = extensionCollection('work', 'Work queue', async () => {
    listReads++;
    if (listError) throw new Error(listError);
    return inventory;
  }, () => sidebar.sync([collection.state]));
  let disposed = false;
  let disconnectMeasurements: (() => void) | undefined;
  t.after(() => {
    disconnectMeasurements?.();
    if (!disposed) { collection.dispose(); sidebar.dispose(); }
    dom.window.close();
  });

  await collection.refresh();
  assert.equal(linkReads, 0, 'collecting items before the view is selected does not read associations');
  const tab = doc.querySelector<HTMLButtonElement>('#sidebar-extension-work')!;
  tab.click();
  assert.equal(linkReads, 1);
  const scroller = doc.querySelector<HTMLElement>('.extension-collection-scroll')!;
  const list = scroller.querySelector('.extension-item')!.parentElement!;
  const status = scroller.querySelector('[role=status]')!;
  const parents = () => new Map([...list.querySelectorAll<HTMLButtonElement>('.extension-parent')].map(button => {
    const key = button.textContent!.trimStart().match(/^TASK-\d+/)?.[0];
    assert.ok(key, 'item title carries its fixture ID');
    return [key, button] as const;
  }));
  const before = parents(), collapsed = before.get(itemId(0))!;
  const focusParent = before.get(itemId(64))!, focusItem = focusParent.closest('.extension-item')!;
  const [focused, closed] = focusItem.querySelectorAll<HTMLButtonElement>('.session-row');
  const indicator = focused.querySelector('.session-indicator')!, time = focused.querySelector('time')!;
  const mounted = [...list.querySelectorAll<HTMLButtonElement>('.session-row')];
  const ages = new Set<Node>(list.querySelectorAll('time'));
  assert.equal(before.size, count);
  assert.equal(list.childElementCount, count);
  assert.equal(mounted.length, links.length);
  assert.equal(focused.getAttribute('aria-current'), 'true');
  assert.match(focused.title, /^Switch to /);
  assert.match(closed.title, /^Resume /);
  assert.equal(closed.querySelector('.session-indicator')!.getAttribute('data-state'), 'closed');
  assert.equal(time.textContent, '1h');
  const shortAge = collapsed.closest('.extension-item')!.querySelector('time')!;
  assert.equal(shortAge.textContent, '2m');
  function key(button: HTMLButtonElement, value: string, expected: Element) {
    button.focus();
    const event = new win.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
    button.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, `${value} is handled by the collection`);
    assert.ok(doc.activeElement === expected, `focus follows ${value}`);
  }
  key(collapsed, 'ArrowLeft', collapsed);
  assert.equal(collapsed.getAttribute('aria-expanded'), 'false');
  key(focusParent, 'ArrowRight', focused);
  key(focused, 'ArrowDown', closed);
  key(closed, 'ArrowLeft', focusParent);
  key(focusParent, 'ArrowRight', focused);
  assert.equal(opened.length, 0, 'navigation and disclosure do not open sessions');

  // The fixture changes disclosure before installing the geometry shim. Geometry
  // is read again only for structural publications, not a status write or tick.
  const geometry = syntheticLayout(win, scroller, list);
  const anchor = before.get(itemId(960))!.closest('.extension-item')!;
  scroller.scrollTop = geometry.offset(anchor) / zoom + 7;
  const scrollBefore = scroller.scrollTop, anchorBefore = geometry.offset(anchor);
  assert.equal(anchorBefore, -7 * zoom, 'anchor is the first partially visible item');
  let records: MutationRecord[] = [];
  const observer = new win.MutationObserver(batch => { for (const record of batch) records.push(record); });
  observer.observe(list, { subtree: true, attributes: true, childList: true, characterData: true });
  disconnectMeasurements = () => { observer.disconnect(); geometry.dispose(); };
  function changes() {
    for (const record of observer.takeRecords()) records.push(record);
    const result = records;
    records = [];
    return result;
  }

  listError = 'Work queue is unavailable';
  const failure = collection.refresh();
  assert.equal(scroller.getAttribute('aria-busy'), 'true');
  await failure;
  assert.equal(scroller.getAttribute('aria-busy'), 'false');
  assert.match(status.textContent!, /Showing previous results.*Work queue is unavailable/);
  assert.equal(changes().length, 0, 'loading and errors do not repaint the retained list');
  assert.equal(linkReads, 1);
  assert.ok(doc.activeElement === focused);
  assert.equal(scroller.scrollTop, scrollBefore);

  // Rebuild every item/indicator and link/entry object, as with a fresh query.
  // Only a few ranks change: one linked item becomes pinned, and one older
  // unlinked item and one new item move ahead of a deep scroll anchor.
  listError = '';
  const retiredItem = before.get(itemId(count - 1))!.closest('.extension-item')!;
  inventory = Array.from({ length: count }, (_, index) => workItem(index === count - 1 ? count : index)).reverse();
  for (const item of inventory) {
    if (item.id === itemId(64)) item.title += ' (updated)';
    if (item.id === itemId(1500)) item.createdAt = now + minute;
    if (item.id === itemId(count)) item.createdAt = now + 2 * minute;
  }
  links = links.map(link => ({ ...link, entry: { ...link.entry },
    ...(link.id === focusId ? { pinned: true, lastUsed: now + 1 } : {}) }));
  const initialInventory = collection.state.items;
  const refreshStart = performance.now();
  await collection.refresh();
  const refreshMs = performance.now() - refreshStart;
  const refreshedInventory = collection.state.items;
  const originalItems = new Map(initialInventory.map(item => [item.id, item]));
  assert.equal(refreshedInventory.filter(item => item === originalItems.get(item.id)).length, count - 3,
    'sparse refresh retains equal validated items even when their positions change');
  const refreshChanges = changes();
  const refreshMutations = mutationSummary(refreshChanges, list);
  t.diagnostic(`collection refresh, ${count} items/${links.length} links: ${refreshMs.toFixed(1)} ms; ${JSON.stringify(refreshMutations)}`);
  assert.equal(listReads, 3);
  assert.equal(linkReads, 2, 'the successful inventory publication reads links once');
  assert.ok(status.hasAttribute('hidden'));
  const after = parents();
  assert.equal(after.size, count);
  assert.equal(list.childElementCount, count);
  for (const [id, button] of before) {
    if (id === itemId(count - 1)) assert.equal(button.isConnected, false);
    else assert.ok(after.get(id) === button, `${id} retained its parent button`);
  }
  assert.ok(after.get(itemId(count))?.isConnected);
  assert.ok([...after.values()][0] === focusParent, 'the focused linked item actually moved');
  assert.match(focusParent.textContent!, /\(updated\)/);
  const survivingSessions = new Set(list.querySelectorAll('.session-row'));
  assert.equal(survivingSessions.size, mounted.length);
  assert.ok(mounted.every(row => survivingSessions.has(row)), 'every session row retains its DOM identity');
  assert.ok(focused.querySelector('.session-indicator') === indicator && focused.querySelector('time') === time);
  assert.ok(doc.activeElement === focused, 'focus survives a moved ancestor');
  assert.equal(collapsed.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.getElementById(collapsed.getAttribute('aria-controls')!)!.hidden, true);
  assert.equal(geometry.offset(anchor), anchorBefore);
  const anchoredScroll = scrollBefore + 2 * rowHeight;
  assert.equal(scroller.scrollTop, anchoredScroll, 'two rows moved before the surviving anchor');
  assert.ok(refreshMutations.listAdded > 0 && refreshMutations.listAdded <= 8 && refreshMutations.listRemoved <= 8,
    'a sparse reorder does not detach and reattach the whole list');
  // Phase 2 recorded 12 records; leave room for local markup changes, not for
  // attribute writes or content churn across the whole inventory.
  assert.ok(refreshMutations.records <= 32, 'sparse refresh stays within the total mutation budget');
  assert.ok(refreshMutations.attributes <= 16, 'sparse refresh stays within the attribute mutation budget');
  const changedRows = [focusItem, retiredItem, after.get(itemId(count))!.closest('.extension-item')!];
  const unchangedRowMutations = refreshChanges.filter(({ target }) => target !== list &&
    !changedRows.some(row => row.contains(target)));
  assert.equal(unchangedRowMutations.length, 0, 'unchanged row subtrees are not written during a sparse refresh');

  // An equivalent query still validates fresh snapshots and reads associations,
  // but must not rebuild the tree or capture a scroll anchor.
  inventory = inventory.map(item => ({ ...item, indicators: item.indicators?.map(indicator => ({ ...indicator })) }));
  links = links.map(link => ({ ...link, entry: { ...link.entry } }));
  const beforeNoOpReads = geometry.reads;
  await collection.refresh();
  const noOpMutations = mutationSummary(changes(), list), noOpReads = geometry.reads - beforeNoOpReads;
  t.diagnostic(`equivalent refresh: ${noOpReads} row geometry reads; ${JSON.stringify(noOpMutations)}`);
  assert.equal(noOpMutations.records, 0, 'equivalent refresh does not write to the list or its rows');
  assert.equal(noOpReads, 0, 'equivalent refresh does not read row geometry');
  assert.equal(collection.state.items, refreshedInventory, 'equivalent refresh retains the full validated inventory');
  assert.equal(listReads, 4, 'equivalent refresh still fetches once');
  assert.equal(linkReads, 3, 'equivalent refresh still reads links once');
  assert.equal(scroller.scrollTop, anchoredScroll);
  assert.ok(doc.activeElement === focused);
  sidebar.linksChanged();
  await Promise.resolve();
  assert.equal(linkReads, 4, 'explicit invalidation still reads authoritative associations');
  assert.equal(geometry.reads, beforeNoOpReads, 'unchanged associations on explicit invalidation do not trigger layout');
  assert.equal(changes().length, 0);

  // A list success must pick up a separately changed link even without a
  // linksChanged() event, and without forcing a different inventory identity.
  const savedLink = links.find(link => link.item === itemId(64) && !link.entry.open)!;
  savedLink.entry = { ...savedLink.entry, title: 'Renamed saved review' };
  await collection.refresh();
  assert.equal(collection.state.items, refreshedInventory);
  assert.equal(linkReads, 5);
  assert.equal(listReads, 5);
  assert.match(closed.title, /^Resume Renamed saved review/);
  const linkChanges = changes();
  assert.ok(linkChanges.length && linkChanges.every(record => closed.contains(record.target)),
    'a link-only publication updates the affected child without writing other rows');
  assert.equal(scroller.scrollTop, anchoredScroll);
  assert.ok(doc.activeElement === focused);

  const layoutReads = geometry.reads;
  const current = links.find(link => link.id === focusId)!;
  const updateStart = performance.now();
  sidebar.update(focusId, { ...current.entry, status: 'working' });
  const updateMs = performance.now() - updateStart;
  const update = changes(), updateMutations = mutationSummary(update, list);
  t.diagnostic(`single status update: ${updateMs.toFixed(2)} ms; ${JSON.stringify(updateMutations)}`);
  assert.equal(indicator.getAttribute('data-state'), 'working');
  assert.match(focused.getAttribute('aria-label')!, /Working/);
  assert.ok(update.length && update.every(record => focused.contains(record.target)), 'only the targeted session row rendered');
  assert.ok(updateMutations.records <= 8 && updateMutations.attributes <= 4, 'status changes stay within the row mutation budget');

  t.mock.timers.tick(minute);
  sidebar.refreshTimes();
  const tick = changes();
  assert.equal(shortAge.textContent, '3m');
  assert.equal(shortAge.dateTime, new Date(now - 2 * minute).toISOString());
  assert.ok(tick.length && tick.every(({ target }) => ages.has(target) ||
    (target.nodeType === win.Node.TEXT_NODE && target.parentNode !== null && ages.has(target.parentNode))),
  'a minute tick changes only mounted time fields');
  assert.equal(linkReads, 5, 'row state and time never rescan links');
  assert.equal(listReads, 5, 'row state and time never fetch items');
  assert.equal(geometry.reads, layoutReads, 'row state and time never run list layout');
  assert.equal(scroller.scrollTop, anchoredScroll);
  assert.ok(doc.activeElement === focused);
  assert.equal(opened.length, 0);

  // A live publication already painted Working. The next poll returns new
  // host objects, but neither placement nor the displayed fields changed.
  links = links.map<LinkedSession>(link => ({ ...link, entry: link.id === focusId
    ? { ...link.entry, status: 'working' } : { ...link.entry } }));
  await collection.refresh();
  assert.equal(linkReads, 6);
  assert.equal(listReads, 6);
  assert.equal(geometry.reads, layoutReads, 'a live status change does not invalidate the next equivalent refresh');
  assert.equal(changes().length, 0);
  assert.equal(indicator.getAttribute('data-state'), 'working');
  assert.equal(scroller.scrollTop, anchoredScroll);
  assert.ok(doc.activeElement === focused);

  // Explicit activation is the only point where the host can resume a saved
  // session; even here the fixture hands back only the captured local identity.
  closed.click();
  assert.equal(opened.length, 1);
  const [pending] = opened;
  assert.equal(pending.extension, 'work');
  assert.equal(pending.item.id, itemId(64));
  assert.match(pending.item.title, /\(updated\)/);
  assert.equal(pending.target?.entry.open, false);
  assert.equal(pending.target, links.find(link => link.id === savedLink.id), 'activation targets the latest saved link even after a no-op refresh');
  assert.equal(closed.getAttribute('aria-busy'), 'true');
  assert.equal(pending.current(), true);
  disconnectMeasurements();
  sidebar.linksChanged(); // queued invalidation must not run after retirement
  collection.dispose();
  sidebar.dispose();
  disposed = true;
  assert.equal(pending.current(), false);
  assert.equal(closed.hasAttribute('aria-busy'), false);
  assert.equal(sessions.hidden, false);
  assert.equal(native.getAttribute('aria-selected'), 'true');
  assert.equal(tab.isConnected, false);
  assert.equal(doc.querySelector('.extension-collection'), null);
  closed.click();
  assert.equal(opened.length, 1, 'retired session controls no longer dispatch');
  rejectOpen(new Error('Late resume error'));
  await Promise.resolve();
  assert.equal(linkReads, 6);
  assert.deepEqual(errors, [], 'late action errors are ignored after retirement');
  assert.deepEqual(nativeCalls, [], 'local associations require neither native IPC nor history discovery');
  assert.deepEqual(destinations, []);
});

test('linked session views isolate live status and equivalent item publications from custom data changes', async t => {
  const dom = new JSDOM('<nav><button role="tab" aria-selected="true">All</button></nav><main></main>');
  const doc = dom.window.document, item = workItem(0), links = linkedSessions().filter(link => link.item === item.id);
  const snapshot = (estimate: string) => ({ ...item, data: { details: { estimates: [estimate] } } });
  let inventory = [snapshot('short')];
  const live = links.find(link => link.entry.open)!;
  let selected: string | undefined = live.id;
  const sidebar = installExtensionSidebar(doc.querySelector('nav')!, doc.querySelector('main')!, {
    nativeTab: () => doc.querySelector('button')!, links: () => links, currentSession: () => selected,
    async open() { assert.fail('Fixture did not activate a session'); }, link() {}, navigation() {},
    error: message => assert.fail(message),
  });
  const runs = { mounts: 0, item: 0, open: 0, selected: 0 };
  const views: ExtensionCollection['views'] = {
    Session(props) {
      runs.mounts++;
      const probe = doc.createElement('span');
      createRenderEffect(() => {
        runs.item++;
        const details = props.item.data?.details as typeof inventory[number]['data']['details'];
        probe.dataset.item = details.estimates[0];
        probe.dataset.title = props.item.title;
      });
      createRenderEffect(() => { runs.open++; probe.dataset.open = String(props.open); });
      createRenderEffect(() => { runs.selected++; probe.dataset.selected = String(props.selected); });
      return [probe, ui.SessionStatus(), ui.SessionName(), ui.SessionHarness(), ui.SessionAge()];
    },
  };
  const collection = extensionCollection('work', 'Work queue', async () => inventory,
    () => sidebar.sync([{ ...collection.state, views }]));
  t.after(() => { collection.dispose(); sidebar.dispose(); dom.window.close(); });
  await collection.refresh();
  doc.querySelector<HTMLButtonElement>('#sidebar-extension-work')!.click();
  const mounted = { mounts: 2, item: 2, open: 2, selected: 2 };
  assert.deepEqual(runs, mounted, 'both custom session views and their computations ran');
  const row = doc.querySelector('.session-row[aria-current="true"]')!;
  const probe = row.querySelector<HTMLElement>('[data-item]')!;
  const indicator = row.querySelector('.session-indicator')!;
  assert.equal(probe.dataset.item, 'short');
  assert.equal(probe.dataset.title, item.title);
  inventory = [snapshot('short')];
  await collection.refresh();
  assert.deepEqual(runs, mounted, 'equivalent fresh custom data touches no linked prop computation');
  assert.equal(probe.dataset.open, 'true');
  assert.equal(probe.dataset.selected, 'true');
  assert.ok(doc.querySelector('.session-row [data-open="false"]'));

  const entry = { ...live.entry, status: 'working' as const };
  links[links.indexOf(live)] = { ...live, entry };
  sidebar.update(live.id, entry);
  assert.equal(indicator.getAttribute('data-state'), 'working');
  assert.match(row.getAttribute('aria-label')!, /Working/);
  assert.deepEqual(runs, mounted, 'a status-only publication touches no custom view body or prop computation');

  selected = undefined;
  sidebar.mark();
  assert.equal(probe.dataset.selected, 'false');
  assert.deepEqual(runs, { ...mounted, selected: 3 }, 'a selection change only runs the affected selection computation');
  inventory[0].data.details.estimates[0] = 'long';
  await collection.refresh();
  assert.equal(probe.dataset.item, 'long');
  assert.equal(indicator.getAttribute('data-state'), 'working');
  assert.deepEqual(runs, { ...mounted, selected: 3, item: 4 }, 'a nested data change reaches both linked views without remounting');
  inventory = [{ ...inventory[0], title: 'Updated work item' }];
  await collection.refresh();
  assert.equal(probe.dataset.title, 'Updated work item');
  assert.deepEqual(runs, { ...mounted, selected: 3, item: 6 }, 'a title change reaches both linked views without remounting');
});
