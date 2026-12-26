import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { batch } from 'solid-js';
import { installCommandPalette, type PalettePage, type PaletteOptions } from '../src/command-palette';
import { vscodeMruRanking, type CommandRanking } from '../src/command-ranking';
import { stubDialogs } from './dialog-fixture';
import { acpForms } from '../src/acp/forms';
import { permissions as claudeDecisions } from '../src/claude/interactions';
import type { ClaudeClient } from '../src/claude/client';
import type { HarnessSessionHost } from '../src/harness-host';
import { mountProjectBarFixture } from './project-bar-fixture';
import { createRetainedDecision } from '../src/retained-decision';
import { sessionIndicator, sessionTime, type SidebarState } from '../src/session-sidebar';

const namedChoices = { harnesses: [{ id: 'pi', label: 'Pi' }], current: 'pi' };

function fixture(load: () => Promise<PalettePage> = async () => ({ items: [] }), projects: (() => Promise<PalettePage>) | CommandRanking = load, ranking?: CommandRanking, history?: PaletteOptions['sessions'], deletion?: PaletteOptions['deleteSessions']) {
  if (typeof projects !== 'function') { ranking = projects; projects = load; }
  const dom = new JSDOM(readFileSync('index.html', 'utf8'), { pretendToBeVisual: true });
  const win = dom.window; stubDialogs(win);
  mountProjectBarFixture(win.document);
  const dialog = win.document.querySelector<HTMLDialogElement>('#command-palette')!;
  const input = win.document.querySelector<HTMLInputElement>('#palette-input')!;
  const opener = win.document.querySelector<HTMLButtonElement>('#open-settings')!; opener.focus();
  const calls: string[] = [];
  let allowed = true;
  const deleted = new Set<string>();
  const palette = installCommandPalette(win as unknown as Window, dialog, {
    canOpen: () => allowed,
    ranking,
    commands: () => [
      { id: 'resume', label: 'Resume session…', detail: 'Open a saved conversation', next: true, run: () => palette.sessions() },
      { id: 'switch', label: 'Switch session…', detail: 'Choose an open conversation', next: true, run: () => palette.openSessions() },
      { id: 'new', label: 'New session', detail: 'Start a persistent conversation', shortcut: '⌘+N', run: () => { calls.push('new'); } },
      { id: 'named', label: 'New named session…', detail: 'Choose a name before starting', next: true, run: () => palette.namedSession(name => {
        assert.equal(dialog.open, false); assert.equal(win.document.activeElement, opener);
        calls.push(`named:${name}`);
      }, namedChoices) },
    ], sessions: history ?? load, deleteSessions: deletion ?? load, sessionDeleted: id => deleted.has(id), projects,
    openSessions: () => ({ items: [{ id: 'open-demo', label: 'Offline demo', detail: 'Ready', run: () => { calls.push('open-demo'); } }] }),
  });
  const key = (key: string, init: KeyboardEventInit = {}) => input.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  const query = (value: string) => { input.value = value; input.dispatchEvent(new win.Event('input')); };
  return { dom, win, dialog, input, opener, palette, calls, key, query, deleted,
    list: () => win.document.querySelector('#palette-list')!, status: () => win.document.querySelector('#palette-status')!.textContent,
    allow: (value: boolean) => { allowed = value; },
    dispose: () => { palette.dispose(); win.close(); },
  };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// jsdom does not lay out the list. Install geometry as rows mount so reveal
// can measure the committed DOM in the same Solid update as a publication.
function revealGeometry(list: HTMLElement, initialTop = 0) {
  let top = initialTop;
  const writes: number[] = [];
  Object.defineProperties(list, {
    clientHeight: { value: 40 },
    scrollTop: { get: () => top, set: (value: number) => { top = value; writes.push(value); } },
  });
  const insert = list.insertBefore.bind(list);
  list.insertBefore = <T extends Node>(row: T, before: Node | null): T => {
    Object.defineProperties(row, {
      offsetTop: { configurable: true, get: () => Array.from<Node>(list.children).indexOf(row) * 20 },
      offsetHeight: { configurable: true, value: 20 },
    });
    return insert(row, before);
  };
  return writes;
}

function questionFixture() {
  const f = fixture();
  const banners = new Map<string, () => void>();
  let inputCount = 0;
  const host = {
    id: 'test', ownership: { token: 'test' }, lifetime: { current: () => true, closing: () => false },
    ui: { document: f.win.document, palette: f.palette, canPresent: () => true, dialogs: { cancel() {}, async input() { return 'custom answer'; } } },
    effects: {
      input: (delta: number) => { inputCount += delta; }, attention() {},
      notice: ({ id, actions }: { id: string; actions?: { run: () => void }[] }) => { if (actions?.length) banners.set(id, actions[0].run); },
      resolve: (id: string) => banners.delete(id),
    },
  } as unknown as HarnessSessionHost;
  const button = (label: string) => [...f.dialog.querySelectorAll('button')].find(button => button.textContent === label)!;
  return { ...f, host, banners, button, waiting: () => inputCount };
}

test('ACP questions show answers immediately, retain edits on Escape, and submit native values', async () => {
  const f = questionFixture();
  const forms = acpForms(f.host, 'Antigravity');
  try {
    const reply = forms.request({ message: 'The agent has a question.', requestedSchema: {
      type: 'object', required: ['commit'], properties: {
        commit: { type: 'string', title: 'What should we commit?', oneOf: [{ const: 'this', title: 'Today’s work' }, { const: 'all', title: 'Everything' }] },
        other: { type: 'string', title: 'Other' },
      },
    } }, new AbortController().signal);
    const [first, second] = f.dialog.querySelectorAll<HTMLInputElement>('.acp-form input[type=radio]');
    assert.equal(f.input.parentElement!.hidden, true);
    assert.equal((f.list() as HTMLElement).hidden, true);
    assert.equal(f.win.document.activeElement, first);
    assert.match(f.dialog.textContent!, /Today’s work.*Everything/s);
    f.button('Submit answers').click(); assert.equal(f.waiting(), 1, 'required field prevents submission');
    second.click();
    const other = f.dialog.querySelector<HTMLInputElement>('.acp-form input[type=text]')!;
    other.value = 'Separate older work';
    const stale = f.button('Submit answers');
    other.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    assert.equal(f.dialog.open, false); assert.equal(f.win.document.activeElement, f.opener);
    stale.click(); assert.equal(f.waiting(), 1);
    f.banners.get('elicitation-questions')!();
    assert.equal(second.checked, true); assert.equal(other.value, 'Separate older work');
    stale.click(); assert.equal(f.waiting(), 1, 'old footer cannot answer reopened request');
    f.button('Submit answers').click();
    assert.deepEqual(await reply, { action: 'accept', content: { commit: 'all', other: 'Separate older work' } });
    assert.equal(f.banners.size, 0); assert.equal(f.waiting(), 0);
    await tick();
    f.palette.open(); assert.equal(f.input.parentElement!.hidden, false); assert.equal((f.list() as HTMLElement).hidden, false);
  } finally { forms.dispose(); f.dispose(); }
});

test('Claude AskUserQuestion batches preserve the single-choice picker and submit multi-select plus custom text', async () => {
  const f = questionFixture();
  const decisions = claudeDecisions(f.host);
  f.dialog.close = () => {
    f.dialog.removeAttribute('open');
    setTimeout(() => f.dialog.dispatchEvent(new f.win.Event('close')), 0);
  };
  const replies: unknown[] = [];
  const client = { token: 'test', request: async (method: string, value: unknown) => { assert.equal(method, 'decision'); replies.push(value); } } as unknown as ClaudeClient;
  try {
    const answer = decisions.request(client, { kind: 'permission', decision: 'batch', name: 'AskUserQuestion', input: { questions: [
      { question: 'Where?', options: [{ label: 'Here', description: 'Current project' }] },
      { question: 'Which?', header: 'Features', multiSelect: true, options: [{ label: 'One', description: 'First feature' }, { label: 'Two' }] },
    ] } });
    assert.match(f.list().textContent!, /Here/);
    [...f.list().querySelectorAll<HTMLElement>('[role=option]')].find(row => row.textContent?.includes('Enter your own answer'))!.click();
    await tick(); await tick();
    assert.match(f.dialog.querySelector('.acp-form')!.textContent!, /First feature/);
    f.button('Submit answers').click(); assert.equal(f.waiting(), 1); assert.deepEqual(replies, []);
    f.dialog.querySelector<HTMLInputElement>('.acp-form input[type=checkbox]')!.click();
    f.dialog.querySelector<HTMLInputElement>('.acp-form input[type=text]')!.value = 'Three';
    f.button('Submit answers').click();
    await answer;
    assert.deepEqual(JSON.parse(JSON.stringify(replies)), [{ decision: 'batch', allow: true, answers: { 'Where?': 'custom answer', 'Which?': 'One, Three' } }]);
    assert.equal(f.banners.size, 0); assert.equal(f.waiting(), 0);
    await tick();
    const mcp = decisions.request(client, { kind: 'elicitation', decision: 'mcp', request: { serverName: 'Fixture', message: 'Value?', requestedSchema: {
      type: 'object', properties: { value: { type: 'string' } },
    } } });
    const old = f.button('Submit answers');
    decisions.retire('mcp'); old.click(); await mcp;
    assert.equal(replies.length, 1, 'retired elicitation does not send a stale decision');
    assert.equal(f.waiting(), 0);
  } finally { decisions.dispose(); f.dispose(); }
});

test('direct effort entry defers command ranking until Back and clears the previous query', () => {
  let ranks = 0;
  const f = fixture(undefined, {
    usage: () => [], record() {},
    strategy: { id: 'count', rank(commands) { ranks++; return [...commands]; } },
  });
  try {
    f.palette.open(); f.query('resume'); f.palette.close();
    ranks = 0;
    const choice = f.palette.startSelection('Thinking level', () => {})!;
    void choice.choose(['low', 'high'], 'high');
    assert.equal(ranks, 0);
    assert.equal(f.input.value, '');
    assert.equal(f.win.document.activeElement, f.input);
    f.win.document.querySelector<HTMLButtonElement>('#palette-back')!.click();
    assert.equal(ranks, 1);
    assert.equal(f.input.value, '');
    assert.match(f.list().textContent!, /Resume session/);
  } finally { f.dispose(); }
});

test('harness choice pages share selection mechanics without application Back/Retry or command ranking', async () => {
  const f = fixture();
  try {
    const request = f.palette.startSelection('Copilot permissions', () => { throw new Error('A command choice must not retry an invocation'); }, undefined, true)!;
    const choosing = request.chooseItems([{ id: 'show', label: 'show', detail: 'Show current permissions' },
      { id: 'reset', label: 'reset', detail: 'Clear approvals', keywords: 'restore defaults' }]);
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#palette-back')!.hidden, true);
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#palette-refresh')!.hidden, true);
    assert.match(f.list().textContent!, /Show current permissions/);
    f.query('restore defaults'); assert.match(f.list().textContent!, /reset/);
    f.key('Enter'); await tick();
    assert.equal(await choosing, 'reset'); assert.deepEqual(f.calls, []);
    assert.equal(f.dialog.open, false);
    const cancelled = f.palette.startSelection('Another choice', () => {}, undefined, true)!;
    const choice = cancelled.chooseItems([{ id: 'show', label: 'show' }]); f.key('Escape');
    assert.equal(await choice, undefined); cancelled.cancel();
    assert.equal(await cancelled.chooseItems([{ id: 'late', label: 'Late' }]), undefined);
  } finally { f.dispose(); }
});

test('retained selections update one open shell, retain context on count changes, and Escape invalidates every old callback', () => {
  const f = fixture();
  try {
    let dismissed = 0, opens = 0, closes = 0;
    const show = f.dialog.showModal.bind(f.dialog), close = f.dialog.close.bind(f.dialog);
    f.dialog.showModal = () => { opens++; show(); };
    f.dialog.close = value => { closes++; close(value); };
    const page = f.palette.startRetainedSelection('Permissions', () => { dismissed++; })!;
    const context = f.win.document.createElement('details'); context.textContent = 'Literal operation'; context.open = true;
    let selections = 0;
    page.show({ items: [{ id: 'once', label: 'Allow once', run: () => {
      selections++;
      page.show({ items: [{ id: 'deny', label: 'Deny', run: () => { selections++; page.cancel(); } }] }, context);
    } }] }, context);
    page.remaining('2 more');
    f.query('Allow'); const row = f.list().firstElementChild;
    assert.equal(page.query(), 'Allow');
    page.remaining('3 more');
    assert.equal(f.input.value, 'Allow'); assert.equal(f.list().firstElementChild, row); assert.equal(context.open, true);
    f.key('Enter'); assert.equal(f.dialog.open, true); assert.equal(opens, 1); assert.equal(closes, 0); assert.equal(selections, 1);
    f.key('Enter', { repeat: true }); assert.equal(selections, 1);
    const stale = f.list().firstElementChild as HTMLElement;
    f.key('Escape'); assert.equal(dismissed, 1); assert.equal(closes, 1); assert.equal(page.isCurrent(), false);
    stale.click(); page.show({ items: [] }, context); assert.equal(selections, 1); assert.equal(f.dialog.open, false);
    assert.equal(page.query(), '', 'dismissed pages cannot read a newer query');
    assert.equal(f.win.document.querySelector('#palette-context')!.hasAttribute('hidden'), true);
  } finally { f.dispose(); }
});

test('a retained decision effect reveals its choices after they mount', async () => {
  const f = fixture();
  const list = f.list() as HTMLElement;
  const writes = revealGeometry(list, 40);
  const decisions = createRetainedDecision<void>({
    canPresent: () => true,
    start: dismiss => f.palette.startRetainedSelection('Permissions', dismiss),
    changed() {}, banner() {},
  }, 'Last request');
  try {
    const pending = decisions.request(new f.win.AbortController().signal, () => ({
      preview: f.win.document.createElement('div'),
      choices: () => ({ items: ['a', 'b', 'c', 'd'].map(id => ({ id, label: id, run() {} })) }),
    }));
    assert.deepEqual(writes, [0], 'the new first choice is revealed in the same update');
    assert.equal(list.querySelector('[aria-selected="true"]')?.getAttribute('data-key'), 'a');
    assert.equal(f.input.getAttribute('aria-busy'), 'false');
    assert.equal(f.win.document.activeElement, f.input);
    decisions.dispose(); await pending;
  } finally { decisions.dispose(); f.dispose(); }
});

test('retained alternative actions remain available when no choices match the query', () => {
  const f = fixture();
  try {
    const page = f.palette.startRetainedSelection('Question', () => {})!;
    const context = f.win.document.createElement('div');
    let answer: string | undefined;
    page.show({ items: [
      { id: 'choice', label: 'Default', run() {} },
      { id: 'custom', label: 'Enter your own answer…', alwaysVisible: true, run() { answer = page.query(); } },
    ] }, context);
    f.query('/work/my-repository');
    assert.equal(f.list().children.length, 1);
    assert.equal(f.list().firstElementChild!.getAttribute('data-key'), 'custom');
    f.key('Enter');
    assert.equal(answer, '/work/my-repository'); assert.equal(f.dialog.open, true);
  } finally { f.dispose(); }
});

for (const outcome of ['cancel', 'delete', 'partial', 'error'] as const) test(`deletion buffers ongoing discovery during ${outcome}, retains rows and chooses an old neighbor`, async () => {
  let request!: { signal: AbortSignal; publish(page: PalettePage): void; resolve(page: PalettePage): void };
  let finish!: () => void;
  const removing = new Promise<void>(resolve => { finish = resolve; });
  const target = { id: 'target', label: 'Saved target', async run() {
    await removing;
    if (outcome === 'delete') f.deleted.add('target');
    if (outcome === 'partial') f.deleted.add('hidden');
    if (outcome === 'error') throw new Error('Review failed');
  } };
  const survivor = { id: 'survivor', label: 'Saved survivor', run() {} };
  const hidden = { id: 'hidden', label: 'Other child', run() {} };
  const initial: PalettePage = { items: [target, survivor, hidden], notice: 'Loading Codex history…' };
  const final: PalettePage = { items: [
    { id: 'newest', label: 'Saved newest', run() {} }, target,
    { id: 'between', label: 'Saved between', run() {} }, survivor, hidden,
  ] };
  const f = fixture(undefined, undefined, undefined, undefined,
    (signal, publish) => new Promise(resolve => { request = { signal, publish, resolve }; }));
  try {
    const listing = f.palette.deleteSessions(); request.publish(initial); f.query('Saved');
    const original = [...f.list().children];
    f.key('Enter'); f.key('Enter');
    assert.equal(request.signal.aborted, false);
    assert.equal(f.input.readOnly, true);
    request.publish({ ...final, notice: 'Loading Codex history…' });
    request.resolve(final); await listing;
    assert.deepEqual([...f.list().children], original, 'all updates stay buffered through review');
    assert.equal(f.input.value, 'Saved');
    finish(); await tick();
    assert.equal(f.input.readOnly, false);
    assert.equal(f.dialog.open, true);
    assert.equal(f.list().querySelector('[data-key="survivor"]'), original[1]);
    assert.equal(f.list().querySelector('[aria-selected="true"]')!.getAttribute('data-key'), outcome === 'delete' ? 'survivor' : 'target');
    if (outcome !== 'delete') assert.equal(f.list().querySelector('[data-key="target"]'), original[0]);
    if (outcome === 'error') assert.match(f.status()!, /Review failed/);
    else assert.doesNotMatch(f.status()!, /Loading|Refresh to finish/);
    f.query(''); assert.equal(!!f.list().querySelector('[data-key="hidden"]'), outcome !== 'partial');
    // An old snapshot arriving after settlement cannot resurrect a tombstone.
    request.publish(final);
    assert.equal(!!f.list().querySelector('[data-key="target"]'), outcome !== 'delete');
    assert.equal(!!f.list().querySelector('[data-key="hidden"]'), outcome !== 'partial');
    f.key('Escape'); assert.equal(request.signal.aborted, true);
  } finally { finish(); f.dispose(); }
});

for (const picker of ['resume', 'delete'] as const) test(`${picker} anchors incremental history by identity and retains keyed row contents and accessible IDs`, async () => {
  let publish!: (page: PalettePage) => void;
  let resolve!: (page: PalettePage) => void;
  const load: PaletteOptions['sessions'] = (_signal, update) => new Promise(done => { publish = update; resolve = done; });
  const f = fixture(undefined, undefined, undefined, load, load);
  const entry = (id: string) => ({ id, label: id, run() {}, sessionRow: {
    key: id, title: id, harnessLabel: 'Pi', status: 'closed' as const, open: false, timestamp: 100,
  } });
  const first = { items: ['a', 'b', 'c', 'd', 'e'].map(entry) };
  const list = f.list() as HTMLElement;
  const rect = (top: number, height: number) => ({ top, bottom: top + height, height, x: 0, y: top, left: 0, right: 100, width: 100, toJSON() {} });
  Object.defineProperty(list, 'offsetHeight', { value: 60 });
  list.getBoundingClientRect = () => rect(0, 60);
  const geometry = () => {
    for (const row of [...list.children] as HTMLElement[]) {
      row.getBoundingClientRect = () => rect([...list.children].indexOf(row) * 20 - list.scrollTop, 20);
    }
  };
  try {
    const listing = picker === 'resume' ? f.palette.sessions() : f.palette.deleteSessions();
    publish(first); geometry();
    f.key('ArrowDown'); f.key('ArrowDown');
    list.scrollTop = 20;
    const selected = list.children[2] as HTMLElement, content = selected.querySelector('.session-row-label');
    const activeId = f.input.getAttribute('aria-activedescendant');
    const second = { items: [entry('new'), ...first.items] };
    batch(() => {
      publish({ items: [entry('transient'), entry('new'), ...first.items] });
      publish(second);
      assert.equal(list.children[2], selected, 'the outer batch has not reconciled the rows yet');
    });
    geometry();
    assert.equal(list.querySelector('[aria-selected="true"]'), selected);
    assert.equal(selected.querySelector('.session-row-label'), content);
    assert.equal(f.input.getAttribute('aria-activedescendant'), activeId);
    assert.equal(list.scrollTop, 40, 'insertion above the highlighted row keeps its viewport offset');
    const ids = [...list.querySelectorAll('[id]')].map(node => node.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const row of list.children) for (const id of row.getAttribute('aria-describedby')!.split(' ')) assert.ok(row.querySelector(`[id="${id}"]`));
    // Manual scrolling away from the highlight anchors a visible row instead.
    list.scrollTop = 80;
    const third = { items: [entry('newer'), ...second.items] };
    publish(third); geometry();
    assert.equal(list.scrollTop, 100);
    resolve(third); await listing;
    assert.equal(list.scrollTop, 100);
  } finally { f.dispose(); }
});

test('incremental history obeys query selection, refresh cancellation and stale-page guards', async () => {
  const requests: { signal: AbortSignal; publish: (page: PalettePage) => void; resolve: (page: PalettePage) => void }[] = [];
  const f = fixture(undefined, undefined, undefined, (signal, publish) => new Promise(resolve => { requests.push({ signal, publish, resolve }); }));
  const page: PalettePage = { items: [{ id: 'pi', label: 'Pi history', run() {} }] };
  try {
    const first = f.palette.sessions();
    requests[0].publish(page);
    assert.equal(f.list().children.length, 1);
    f.query('Pi');
    f.win.document.querySelector<HTMLButtonElement>('#palette-refresh')!.click();
    assert.equal(requests[0].signal.aborted, true);
    requests[0].publish({ items: [{ id: 'stale', label: 'Stale history', run() {} }] });
    requests[0].resolve(page);
    await first;
    assert.doesNotMatch(f.list().textContent!, /Stale history/);
    requests[1].publish(page);
    assert.equal(f.input.value, 'Pi');
    f.key('Escape'); await tick();
    assert.equal(requests[1].signal.aborted, true);
    requests[1].publish(page); requests[1].resolve(page); await tick();
    assert.equal(f.dialog.open, false);
    assert.equal(f.win.document.activeElement, f.opener);
  } finally { f.dispose(); }
});

test('inspection shares palette focus/cancellation, shows safe details and ignores stale reports', async () => {
  const f = fixture();
  try {
    let runs = 0, checks = 0;
    const request = f.palette.startInspection('MCP servers')!;
    request.show({ items: [
      { id: 'failed', label: 'Playwright', detail: 'codemode', badge: 'failed', inspection: { fields: [['Connection', 'failed']], text: '<script>not markup</script>\nsecond line', actions: [{ label: 'Check connection', run() { checks++; } }] }, run() { runs++; } },
      { id: 'ready', label: 'ADO', detail: '40 tools · codemode', inspection: { fields: [['Tools', '40']] }, run() { runs++; } },
    ], notice: 'Read-only snapshot' });
    const details = () => f.win.document.querySelector('#palette-inspection')!;
    assert.match(details().textContent!, /Playwright/);
    assert.equal(details().querySelector('script'), null);
    assert.match(details().querySelector('pre')!.textContent!, /\nsecond line/);
    f.key('ArrowDown');
    assert.match(details().textContent!, /ADO/);
    f.key('Enter');
    assert.equal(f.dialog.open, true);
    assert.equal(runs, 0, 'inspection never executes row actions');
    f.query('Playwright');
    assert.match(details().textContent!, /Playwright/);
    assert.equal(checks, 0, 'navigation and filtering do not invoke a server action');
    (details().querySelector('button') as HTMLButtonElement).click();
    assert.equal(checks, 1);
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#palette-refresh')!.hidden, true);
    assert.equal(f.win.document.querySelector<HTMLElement>('#palette-status')!.hidden, true);
    f.key('Escape'); await tick();
    assert.equal(f.win.document.activeElement, f.opener);
    assert.equal(request.isCurrent(), false);
    request.show({ items: [], notice: 'stale' });
    assert.equal(f.dialog.open, false);
    f.palette.open();
    assert.equal((details() as HTMLElement).hidden, true);
    assert.equal(details().textContent, '');
    f.palette.close(); await tick();
  } finally { f.dispose(); }
});

test('batched preview publishes immediately but reveals only the committed row', () => {
  const f = fixture();
  const list = f.list() as HTMLElement;
  const writes = revealGeometry(list);
  const previews: (string | undefined)[] = [];
  try {
    batch(() => {
      const page = f.palette.startPreviewSelection('Select theme', undefined, item => previews.push(item?.id), () => {})!;
      page.show({ items: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, label: id, run() {} })) }, 'd');
      assert.deepEqual(previews, ['d'], 'preview is synchronous even inside the batch');
      assert.equal(list.children.length, 0);
      assert.deepEqual(writes, []);
    });
    assert.deepEqual(writes, [40]);
    assert.equal(list.querySelector('[aria-selected="true"]')?.getAttribute('data-key'), 'd');
    assert.equal(f.input.getAttribute('aria-activedescendant'), list.children[3].id);
    assert.equal(f.win.document.activeElement, f.input);
    f.key('ArrowDown');
    assert.deepEqual(writes, [40, 60], 'explicit keyboard navigation still reveals synchronously');
    assert.deepEqual(previews, ['d', 'e']);
  } finally { f.dispose(); }
});

for (const outcome of ['replace', 'dispose'] as const) test(`coalesced draws do not reveal rows from a palette page retired by ${outcome}`, async () => {
  const f = fixture();
  const list = f.list() as HTMLElement;
  const writes = revealGeometry(list);
  try {
    const page = f.palette.startSelection('Options', () => {})!;
    const values = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, label: id }));
    const original = page.chooseItems(values, 'd');
    assert.equal(list.scrollTop, 40);
    writes.length = 0;
    let pending!: Promise<string | undefined>;
    batch(() => {
      pending = page.chooseItems(values, 'e');
      if (outcome === 'replace') void f.palette.openSessions();
      else f.palette.dispose();
    });
    assert.deepEqual(writes, outcome === 'replace' ? [0] : []);
    assert.equal(list.firstElementChild?.getAttribute('data-key'), outcome === 'replace' ? 'open-demo' : undefined);
    assert.equal(await original, undefined);
    assert.equal(await pending, undefined);
  } finally { f.dispose(); }
});

test('preview selection shares cancellation lifecycle, mouse/arrow highlight and post-close acceptance', async () => {
  for (const cancel of ['escape', 'native', 'back', 'api', 'dispose'] as const) {
    const f = fixture(), previews: (string | undefined)[] = []; let restored = 0, accepted = 0;
    try {
      const request = f.palette.startPreviewSelection('Select theme', () => {}, item => previews.push(item?.id), () => { restored++; })!;
      request.show({ items: ['one', 'two'].map(id => ({ id, label: id, run: () => { accepted++; } })) }, 'one');
      const heading = f.list().children[0].querySelector('.palette-item-heading')!;
      assert.equal(heading.children[0].className, 'palette-item-label');
      assert.equal(heading.children[1].className, 'palette-selection-marker');
      f.key('ArrowDown'); assert.equal(previews.at(-1), 'two');
      f.list().children[0].dispatchEvent(new f.win.MouseEvent('mousemove', { bubbles: true }));
      assert.equal(previews.at(-1), 'one');
      f.query('no match'); assert.equal(previews.at(-1), undefined);
      if (cancel === 'escape') f.key('Escape');
      if (cancel === 'native') f.dialog.close();
      if (cancel === 'back') (f.win.document.querySelector('#palette-back') as HTMLButtonElement).click();
      if (cancel === 'api') request.cancel();
      if (cancel === 'dispose') f.palette.dispose();
      assert.equal(restored, 1); assert.equal(request.isCurrent(), false); assert.equal(accepted, 0);
      request.show({ items: [] }); assert.notEqual(f.status(), 'No options available.');
    } finally { f.dispose(); }
  }
  const f = fixture(); let restored = 0, accepted = 0;
  try {
    const request = f.palette.startPreviewSelection('Select theme', () => {}, () => {}, () => { restored++; })!;
    request.show({ items: [{ id: 'one', label: 'one', run: () => { accepted++; assert.equal(f.win.document.activeElement, f.opener); } }] });
    f.key('Enter'); f.key('Enter'); await tick();
    assert.equal(restored, 0); assert.equal(accepted, 1); assert.equal(f.dialog.open, false);
  } finally { f.dispose(); }
});

for (const cancel of ['close', 'new', 'dispose'] as const) test(`buffered history cannot update a ${cancel}d deletion interaction`, async () => {
  let publish!: (page: PalettePage) => void, resolve!: (page: PalettePage) => void, finish!: () => void;
  let signal!: AbortSignal;
  const f = fixture(undefined, undefined, undefined, undefined, (request, update) => {
    signal = request; publish = update; return new Promise(done => { resolve = done; });
  });
  const page: PalettePage = { items: [{ id: 'target', label: 'Target', run: () => new Promise<void>(done => { finish = done; }) }] };
  try {
    const listing = f.palette.deleteSessions(); publish(page); f.key('Enter');
    publish({ items: [{ id: 'late', label: 'Buffered', run() {} }, ...page.items] });
    if (cancel === 'dispose') f.palette.dispose();
    else { f.palette.close(); if (cancel === 'new') f.palette.open(); }
    assert.equal(signal.aborted, true);
    resolve(page); await listing; finish(); await tick();
    if (cancel === 'new') assert.equal(f.win.document.querySelector('#palette-title')!.textContent, 'Commands');
    else if (cancel === 'close') assert.equal(f.dialog.open, false);
    assert.doesNotMatch(f.list().textContent!, /Buffered/);
  } finally { finish?.(); f.dispose(); }
});

test('delete picker retains its dialog and surviving DOM, prunes confirmed rows without catalog refresh', async () => {
  let finish!: () => void, loads = 0, runs = 0;
  const f = fixture(async () => { loads++; return { items: ['one', 'two', 'three', 'hidden'].map(id => ({
    id, label: `${id === 'hidden' ? 'Other' : 'Saved'} ${id}`,
    run: () => { runs++; return new Promise<void>(resolve => { finish = resolve; }); },
  })) }; });
  try {
    await f.palette.deleteSessions(); f.query('Saved'); f.key('ArrowDown');
    const rows = [...f.list().children]; f.list().scrollTop = 120;
    f.key('Enter'); f.key('Enter'); await tick();
    assert.equal(f.dialog.open, true); assert.equal(f.win.document.activeElement, f.input);
    assert.equal(runs, 1); assert.equal(f.input.readOnly, true);
    finish(); await tick();
    assert.equal(f.input.value, 'Saved'); assert.equal(f.input.readOnly, false);
    assert.equal(f.list().querySelector('[aria-selected="true"]')!.textContent, 'Saved two');
    assert.deepEqual([...f.list().children], rows); assert.equal(f.list().scrollTop, 120);
    f.key('Enter'); await tick(); f.deleted.add('two'); f.deleted.add('hidden'); finish(); await tick();
    assert.equal(f.list().children[0], rows[0]); assert.equal(f.list().children[1], rows[2]);
    assert.equal(f.list().querySelector('[aria-selected="true"]')!.textContent, 'Saved three');
    f.key('Enter'); await tick(); f.deleted.add('three'); finish(); await tick();
    assert.equal(f.list().querySelector('[aria-selected="true"]')!.textContent, 'Saved one');
    f.key('Enter'); await tick(); f.deleted.add('one'); finish(); await tick();
    assert.equal(f.dialog.open, true); assert.equal(f.list().children.length, 0); assert.match(f.status()!, /No sessions yet/);
    assert.equal(loads, 1); f.query(''); assert.equal(f.list().children.length, 0, 'hidden successes are pruned too');
    f.key('Escape'); await tick(); assert.equal(f.dialog.open, false); assert.equal(f.win.document.activeElement, f.opener);
  } finally { f.dispose(); }
});

test('delete return cannot overwrite a newer interaction or reopen after explicit close/disposal', async () => {
  for (const cancel of ['close', 'new', 'dispose'] as const) {
    let finish!: () => void;
    const f = fixture(async () => ({ items: [{ id: 'one', label: 'One', run: () => new Promise<void>(resolve => { finish = resolve; }) }] }));
    try {
      await f.palette.deleteSessions(); f.key('Enter'); await tick();
      if (cancel === 'new') { f.palette.close(); f.palette.open(); }
      else if (cancel === 'close') f.palette.close();
      else { f.palette.close(); f.palette.dispose(); }
      finish(); await tick();
      assert.equal(f.dialog.open, cancel === 'new');
      if (cancel === 'new') assert.equal(f.win.document.querySelector('#palette-title')!.textContent, 'Commands');
    } finally { f.dispose(); }
  }
});

test('partial deletion removes only successes and does not dismiss or refocus through a higher modal', async () => {
  let finish!: () => void, runs = 0;
  const f = fixture(async () => ({ items: ['root', 'sibling'].map(id => ({ id, label: id, run: () => { runs++; return new Promise<void>(resolve => { finish = resolve; }); } })) }));
  try {
    await f.palette.deleteSessions(); const root = f.list().children[0];
    f.key('Enter');
    const host = f.win.document.querySelector<HTMLDialogElement>('#host-dialog')!;
    host.tabIndex = -1; host.showModal(); host.focus();
    f.key('Escape'); f.key('Enter'); assert.equal(f.dialog.open, true); assert.equal(runs, 1);
    f.deleted.add('sibling'); finish(); await tick();
    assert.equal(f.list().children.length, 1); assert.equal(f.list().children[0], root);
    assert.equal(root.getAttribute('aria-selected'), 'true');
    assert.equal(f.win.document.activeElement, host);
    host.close(); f.key('Escape'); assert.equal(f.dialog.open, false);
  } finally { f.dispose(); }
});

test('delete action errors return to the picker without replay and stale discovery stays dismissed', async () => {
  let attempts = 0;
  const f = fixture(async () => ({ items: [{ id: 'one', label: 'One', run: () => { attempts++; throw new Error('Unavailable'); } }] }));
  try {
    await f.palette.deleteSessions(); f.key('Enter'); await tick();
    assert.equal(f.dialog.open, true); assert.match(f.status()!, /Unavailable/); assert.equal(attempts, 1);
    f.key('Escape'); await tick();
  } finally { f.dispose(); }
  let resolve!: (page: PalettePage) => void;
  const late = fixture(() => new Promise(done => { resolve = done; }));
  try {
    const pending = late.palette.deleteSessions(); late.key('Escape'); resolve({ items: [] }); await pending;
    assert.equal(late.dialog.open, false);
  } finally { late.dispose(); }
});

test('commands have descriptions below titles and shortcuts in the title row only', () => {
  const f = fixture();
  try {
    f.palette.open();
    for (const row of f.list().children) {
      assert.equal(row.children.length, 2);
      assert.ok(row.lastElementChild!.classList.contains('palette-item-description'));
      assert.ok(row.lastElementChild!.textContent?.trim());
    }
    f.query('persistent');
    const heading = f.list().firstElementChild!.firstElementChild!;
    assert.equal(heading.querySelector('kbd')!.textContent, '⌘+N');
    assert.equal(heading.lastElementChild!.tagName, 'KBD');
    f.query('Resume'); assert.equal(f.list().querySelector('kbd'), null);
    f.query('persistent'); assert.equal(f.list().children.length, 1);
  } finally { f.dispose(); }
});

test('project rows are inline dot/name/parent/Enter hints, searchable without a folder action', async () => {
  const f = fixture(undefined, async () => ({ items: [
    { id: '/work/nimrod', label: 'nimrod', detail: '/work/nimrod', projectParent: '/work', projectOpen: true, run: () => { f.calls.push('project'); } },
    { id: '/other/nimrod', label: 'nimrod', detail: '/other/nimrod', projectParent: '/other', projectOpen: false, run() {} },
  ] }));
  try {
    await f.palette.projects();
    assert.equal(f.input.placeholder, 'Search recent projects…');
    assert.equal(f.win.document.querySelector('#palette-browse, #palette-project-footer'), null);
    assert.equal(f.list().querySelector('.palette-item-badge'), null);
    assert.deepEqual([...f.list().querySelectorAll('.palette-selection-marker')].map(node => node.textContent), ['•', '']);
    for (const row of f.list().children) {
      assert.equal(row.children.length, 1, 'one inline heading, no subtitle');
      const heading = row.firstElementChild!;
      assert.deepEqual([...heading.children].map(node => node.classList[0]), ['palette-selection-marker', 'palette-item-label', 'palette-project-parent', 'picker-enter-hint']);
      assert.equal(heading.querySelector('svg')!.getAttribute('aria-hidden'), 'true');
      assert.match(row.getAttribute('aria-label')!, /Enter to open/);
      assert.equal(row.hasAttribute('aria-current'), false);
    }
    f.query('open'); assert.equal(f.list().children.length, 1);
    f.query('/work/nimrod'); assert.equal(f.list().children.length, 1, 'full canonical path remains searchable');
    assert.equal(f.list().querySelector('small')!.textContent, '/work');
    f.query('missing'); assert.equal(f.list().children.length, 0);
    f.key('Enter'); assert.deepEqual(f.calls, []);
    f.query('/work'); f.key('Enter'); await tick();
    assert.equal(f.dialog.open, false); assert.deepEqual(f.calls, ['project']);
  } finally { f.dispose(); }
});

test('late project discovery is discarded and empty picker directs users to native File Open', async () => {
  let resolveLoad!: (page: PalettePage) => void;
  const f = fixture(undefined, () => new Promise(resolve => { resolveLoad = resolve; }));
  try {
    const pending = f.palette.projects(); f.palette.close(); await tick();
    resolveLoad({ items: [] }); await pending; assert.equal(f.dialog.open, false);
    const next = f.palette.projects(); resolveLoad({ items: [] }); await next;
    assert.match(f.status()!, /No recent projects.*Open project/);
    assert.equal(f.win.document.querySelector('#palette-browse'), null);
  } finally { f.dispose(); }
});

test('session row options share indicators and muted timestamps without visible status text', async () => {
  const states: SidebarState[] = [{}, { inactive: true }, { busy: true }, { compacting: true }, { pending: true },
    { unread: true }, { inputCount: 1 }, { failed: true }, { starting: true }, { reloading: true },
    { closing: true }, { deleting: true }, { blocked: true }];
  const timestamp = Date.now() - 120_000;
  const f = fixture(async () => ({ items: states.map((state, index) => ({
    id: `session-${index}`, label: `Conversation ${index}`, sessionRow: { key: `session-${index}`, title: `Conversation ${index}`, harnessLabel: 'Pi', timestamp, status: sessionIndicator(state).state, open: false }, run() {},
  })) }));
  try {
    await f.palette.sessions();
    for (const [index, row] of [...f.list().children].entries()) {
      const status = sessionIndicator(states[index]);
      assert.ok(row.classList.contains('session-row'));
      assert.equal(row.querySelector<HTMLElement>('.session-indicator')!.dataset.state, status.state);
      assert.equal(row.querySelector('.session-indicator')!.textContent, status.mark);
      assert.equal(row.querySelector('.session-indicator')!.getAttribute('aria-hidden'), 'true');
      assert.equal(row.querySelector('.session-row-text > span')!.textContent, `Conversation ${index}`);
      assert.ok(row.querySelector('.session-row-heading > .picker-enter-hint'), 'Enter hint aligns with the title, not the whole two-line row');
      assert.equal(row.querySelector(':scope > .picker-enter-hint'), null);
      assert.equal(row.querySelector('small > time')!.textContent, sessionTime(timestamp));
      assert.equal(row.querySelector('time')!.getAttribute('datetime'), new Date(timestamp).toISOString());
      assert.equal(row.getAttribute('aria-label'), `Conversation ${index} — ${status.label}`);
      assert.equal(row.getAttribute('aria-describedby'), `${row.querySelector('time')!.id} ${row.querySelector('.session-row-harness')!.id}`);
      assert.equal(row.querySelector('small')!.textContent, `${sessionTime(timestamp)} · Pi`);
      assert.ok(!row.textContent!.includes(status.label));
    }
    f.query('working');
    assert.equal(f.list().children.length, 1, 'status remains searchable without visible status text');
    assert.equal(f.list().firstElementChild!.getAttribute('aria-selected'), 'true');
  } finally { f.dispose(); }
});

test('every palette page shares one-step dismissal across entry points and cancellation paths', async () => {
  for (const page of ['commands', 'resume', 'switch', 'projects', 'selection', 'name']) {
    for (const entry of ['direct', 'palette']) {
      for (const cancellation of ['keyboard', 'native', 'api']) {
        const f = fixture();
        try {
          if (entry === 'palette') { f.palette.open(); f.query('remember me'); }
          let choice: Promise<string | undefined> | undefined;
          if (page === 'commands') { if (entry === 'direct') f.palette.open(); }
          else if (page === 'resume') await f.palette.sessions();
          else if (page === 'switch') await f.palette.openSessions();
          else if (page === 'projects') await f.palette.projects();
          else if (page === 'name') { f.palette.namedSession(name => { f.calls.push(name); }, namedChoices); f.query('Discard me'); }
          else {
            // Any future selection feature gets the same lifecycle, without an
            // Escape handler or knowledge of how the user reached it.
            const request = f.palette.startSelection('Future feature', () => { f.calls.push('retry'); })!;
            choice = request.choose(['First', 'Second']);
          }
          assert.equal(f.dialog.open, true);
          if (cancellation === 'keyboard') {
            const target = f.win.document.querySelector<HTMLButtonElement>('#palette-refresh')!;
            target.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          } else if (cancellation === 'native') {
            const event = new f.win.Event('cancel', { cancelable: true });
            f.dialog.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
          } else f.palette.close();
          assert.equal(f.dialog.open, false, `${page}/${entry}/${cancellation}`);
          if (choice) assert.equal(await choice, undefined);
          await tick(); assert.deepEqual(f.calls, []);
          assert.equal(f.win.document.activeElement, f.opener);
          f.palette.open(); assert.equal(f.input.value, '');
        } finally { f.dispose(); }
      }
    }
  }
});

test('selection Back cancels pending choices but retains the interaction and command query', async () => {
  const f = fixture();
  try {
    f.palette.open(); f.query('remember');
    const request = f.palette.startSelection('Select model', () => {})!;
    const choice = request.choose(['one']);
    f.win.document.querySelector<HTMLButtonElement>('#palette-back')!.click();
    assert.equal(await choice, undefined);
    assert.equal(f.dialog.open, true); assert.equal(f.input.value, 'remember');
    assert.equal(await request.choose(['stale']), undefined);
    request.cancel(); assert.equal(f.dialog.open, true, 'old page cannot dismiss commands');
  } finally { f.dispose(); }
});

test('accepted Switch restores focus and runs exactly once before a rapid Resume', async () => {
  const f = fixture(async () => ({ items: [{ id: 'saved', label: 'Saved', run() {} }] }));
  try {
    f.dialog.close = () => { f.dialog.removeAttribute('open'); };
    await f.palette.openSessions();
    f.key('Enter'); f.key('Enter');
    assert.equal(f.dialog.open, false);
    assert.equal(f.win.document.activeElement, f.opener);
    assert.deepEqual(f.calls, ['open-demo']);

    const resumed = f.palette.sessions();
    f.dialog.dispatchEvent(new f.win.Event('close'));
    await resumed;
    assert.equal(f.dialog.open, true);
    assert.equal(f.win.document.activeElement, f.input);
    assert.match(f.list().textContent!, /Saved/);
    assert.deepEqual(f.calls, ['open-demo']);
  } finally { f.dispose(); }
});

test('dismissal invalidates choices before the native close event is delivered', async () => {
  const f = fixture();
  try {
    const request = f.palette.startSelection('Select model', () => {})!;
    const choice = request.choose(['one']);
    f.dialog.close = () => { f.dialog.removeAttribute('open'); };
    request.cancel();
    assert.equal(await choice, undefined);
    assert.equal(await request.choose(['stale']), undefined);
    request.error('stale'); assert.doesNotMatch(f.status()!, /stale/);
    assert.equal(f.win.document.activeElement, f.opener);
    const next = f.palette.startSelection('New picker', () => {})!;
    const selected = next.choose(['fresh']);
    assert.equal(f.palette.open(), false, 'a visible palette cannot open twice');
    f.dialog.dispatchEvent(new f.win.Event('close'));
    assert.equal(f.win.document.activeElement, f.input);
    assert.equal(f.dialog.open, true);
    assert.equal(f.list().textContent, 'fresh');
    f.key('Enter');
    assert.equal(await selected, 'fresh');
  } finally { f.dispose(); }
});

test('session membership is searchable without badges and rows share selected Enter hints', async () => {
  const chosen: string[] = [];
  const f = fixture(async () => ({ items: [
    { id: 'a', label: 'A very long title', sessionRow: { key: 'a', title: 'A very long title', harnessLabel: 'Pi', timestamp: 100, status: 'working', open: true }, keywords: 'A very long preview /sessions/a.jsonl', run: () => { chosen.push('a'); } },
    { id: 'b', label: 'Historical session', sessionRow: { key: 'b', title: 'Historical session', harnessLabel: 'Pi', status: 'closed', open: false }, run: () => { chosen.push('b'); } },
  ] }));
  try {
    await f.palette.sessions();
    assert.equal(f.list().querySelectorAll('.session-row').length, 2);
    assert.equal(f.list().querySelectorAll('.session-row-badge').length, 0);
    assert.equal(f.list().querySelectorAll('.picker-enter-hint').length, 2);
    assert.equal(f.list().querySelector('.picker-enter-hint')!.getAttribute('aria-hidden'), 'true');
    assert.equal(f.list().querySelector('.picker-enter-hint')!.getAttribute('focusable'), 'false');
    assert.equal(f.list().children[0].getAttribute('aria-selected'), 'true');
    f.key('ArrowDown');
    assert.equal(f.list().children[1].getAttribute('aria-selected'), 'true');
    assert.equal(f.list().children[1].querySelector('.session-indicator')!.textContent, '—');
    f.query('closed'); assert.equal(f.list().children.length, 1);
    f.query('');
    assert.equal(f.list().querySelector('small')!.textContent, `${sessionTime(100)} · Pi`);
    assert.equal(f.list().children[0].getAttribute('aria-label'), 'A very long title — Working — Open');
    assert.equal(f.list().children[1].querySelector('small')!.textContent, 'No message time · Pi');
    assert.equal(f.list().children[0].getAttribute('title'), null);
    f.query('preview a.jsonl'); assert.equal(f.list().children.length, 1);
    f.query('open working'); assert.equal(f.list().children.length, 1);
    f.key('Enter'); await tick(); assert.deepEqual(chosen, ['a']);
    assert.equal(f.dialog.open, false);
  } finally { f.dispose(); }
});

test('combined named creation preserves text while choosing a harness and settles only after close', async () => {
  const f = fixture();
  try {
    const created: string[] = [];
    f.palette.namedSession((name, id) => {
      assert.equal(f.dialog.open, false); created.push(`${id}:${name}`);
    }, { harnesses: [{ id: 'pi', label: 'Pi' }, { id: 'future', label: 'Future' }], current: 'future', notice: 'Choose a harness for this session.' });
    const current = () => {
      for (const row of f.list().children) {
        assert.equal(row.querySelector('.palette-selection-marker')?.textContent, row.getAttribute('aria-selected') === 'true' ? '•' : '');
        assert.equal(row.hasAttribute('aria-current'), false, 'creation marks the candidate, not an applied value');
      }
      return f.list().querySelector('[aria-selected="true"]')?.getAttribute('data-key');
    };
    assert.equal(current(), 'future'); assert.equal(f.win.document.activeElement, f.input);
    assert.equal(f.win.document.querySelectorAll('dialog[open]').length, 1);
    assert.equal(f.dialog.querySelector('select'), null);
    f.query('Keep this name');
    const rows = [...f.list().children]; assert.equal(rows.length, 2, 'typing does not filter harnesses');
    assert.equal(current(), 'future', 'typing preserves the selected default');
    f.key('ArrowDown'); assert.equal(current(), 'pi'); assert.equal(f.win.document.activeElement, f.input);
    f.key('ArrowUp'); assert.equal(current(), 'future');
    for (const init of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      assert.equal(f.key('ArrowDown', init), true, 'native editing/IME key is not consumed');
      assert.equal(current(), 'future');
    }
    f.input.dispatchEvent(new f.win.CompositionEvent('compositionstart'));
    f.key('ArrowDown'); assert.equal(current(), 'future');
    f.input.dispatchEvent(new f.win.CompositionEvent('compositionend'));
    f.list().children[0].dispatchEvent(new f.win.MouseEvent('mousemove', { bubbles: true }));
    assert.equal(current(), 'pi'); assert.equal(f.win.document.activeElement, f.input);
    f.key('ArrowUp'); assert.equal(current(), 'future');
    f.list().querySelector<HTMLElement>('[data-key="pi"]')!.click();
    assert.equal(current(), 'pi'); assert.equal(f.dialog.open, true, 'click selects without creating');
    assert.equal(f.input.value, 'Keep this name'); assert.match(f.status()!, /Choose a harness/);
    assert.deepEqual([...f.list().children], rows, 'selection and typing preserve the mounted rows');
    f.key('ArrowLeft'); assert.equal(current(), 'pi');
    f.key('Enter', { isComposing: true }); f.key('Enter', { repeat: true }); assert.equal(created.length, 0);
    f.key('Enter'); f.key('Enter'); await tick();
    assert.deepEqual(created, ['pi:Keep this name']);
    for (const native of [false, true]) {
      f.palette.namedSession(name => { created.push(name); }, { harnesses: [{ id: 'pi', label: 'Pi' }], current: 'pi' });
      f.query('Cancel this');
      if (native) f.dialog.dispatchEvent(new f.win.Event('cancel', { cancelable: true })); else f.key('Escape');
      await tick(); assert.deepEqual(created, ['pi:Keep this name']);
    }
    f.palette.namedSession(name => { created.push(name); }, { harnesses: [], current: 'missing' });
    f.query('No supported harness');
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#palette-create')!.disabled, true);
    f.key('Enter'); assert.equal(f.dialog.open, true); f.key('Escape'); await tick();
    f.palette.namedSession(name => { created.push(name); }, namedChoices);
    assert.equal(f.list().hasAttribute('hidden'), false, 'every named session shows its harness list');
    assert.equal(current(), 'pi', 'reopening uses the configured default, not the previous choice');
    f.key('Escape');
  } finally { f.dispose(); }
});

test('linked creation preserves an edited name across harness choices and settles on accept or cancel', async () => {
  const f = fixture();
  try {
    const choices = { harnesses: [{ id: 'pi', label: 'Pi' }, { id: 'acp', label: 'ACP' }], current: 'pi',
      initialName: 'Work on item', title: 'New linked session', unnamedHarnesses: new Set(['acp']) };
    const created: string[] = [];
    const run = (name: string, id: string) => { created.push(`${id}:${name}`); };
    const accepted = f.palette.namedSession(run, choices);
    assert.equal(f.input.value, choices.initialName);
    assert.deepEqual([f.input.selectionStart, f.input.selectionEnd], [0, choices.initialName.length]);
    f.query('Address feedback');
    f.key('ArrowDown'); assert.equal(f.input.readOnly, true);
    assert.match(f.status()!, /creates without a name/);
    f.key('ArrowUp'); assert.equal(f.input.readOnly, false);
    assert.equal(f.input.value, 'Address feedback');
    f.key('Enter'); await accepted;
    assert.deepEqual(created, ['pi:Address feedback']);
    const cancelled = f.palette.namedSession(run, choices);
    f.key('Escape'); await cancelled;
    assert.deepEqual(created, ['pi:Address feedback']);
  } finally { f.dispose(); }
});

test('named harness list supports focus, wrapping arrows and Enter without changing the name', async () => {
  const f = fixture();
  try {
    let created = '';
    f.palette.namedSession((name, harness) => { created = `${harness}:${name}`; }, {
      harnesses: [{ id: 'pi', label: 'Pi' }, { id: 'future', label: 'Future' }], current: 'unavailable',
    });
    const list = f.list() as HTMLElement;
    assert.equal(list.tabIndex, 0);
    assert.equal(list.getAttribute('aria-label'), 'Harness');
    assert.equal(list.querySelector('[aria-selected="true"]')?.getAttribute('data-key'), 'pi');
    f.query('Future task'); list.focus();
    list.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    assert.equal(list.querySelector('[aria-selected="true"]')?.getAttribute('data-key'), 'future');
    assert.equal(list.getAttribute('aria-activedescendant'), list.children[1].id);
    assert.equal(f.input.value, 'Future task'); assert.equal(f.win.document.activeElement, list);
    list.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick(); assert.equal(created, 'future:Future task'); assert.equal(f.dialog.open, false);
  } finally { f.dispose(); }
});

test('named-session step is single-line, compact and keyboard-submit waits for close', async () => {
  const f = fixture();
  try {
    f.palette.open(); f.query('new named'); f.key('Enter');
    const create = f.win.document.querySelector<HTMLButtonElement>('#palette-create')!;
    assert.equal(f.dialog.open, true); assert.equal(f.input.type, 'text');
    assert.equal(f.input.getAttribute('role'), 'textbox');
    assert.equal(f.input.hasAttribute('aria-controls'), false);
    assert.equal(f.list().hasAttribute('hidden'), false);
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#palette-back')!.hidden, true);
    assert.equal(f.win.document.querySelector<HTMLButtonElement>('#palette-refresh')!.hidden, true);
    assert.equal(create.hidden, false); assert.equal(create.disabled, true);
    assert.equal(f.status(), 'Harness: Pi · ↑/↓ to choose · Enter to create · Esc to cancel');
    assert.equal(f.win.document.activeElement, f.input);
    f.query('   '); f.key('Enter'); assert.equal(create.disabled, true); assert.equal(f.dialog.open, true);
    f.query('  Named work  '); assert.equal(create.disabled, false);
    f.key('Enter', { isComposing: true }); f.key('Enter', { repeat: true }); await tick();
    assert.deepEqual(f.calls, []); assert.equal(f.dialog.open, true);
    f.key('Enter'); f.key('Enter'); await tick();
    assert.deepEqual(f.calls, ['named:Named work']);
    f.palette.open();
    assert.equal(f.input.getAttribute('role'), 'combobox');
    assert.equal(f.input.getAttribute('aria-controls'), 'palette-list');
    assert.equal(f.list().hasAttribute('hidden'), false); assert.equal(create.hidden, true);
  } finally { f.dispose(); }
});

test('named-session Escape and native cancel close immediately without creating', async () => {
  const f = fixture();
  try {
    for (const native of [false, true]) {
      f.palette.open(); f.query('new named'); f.key('Enter'); f.query('Discard me');
      if (native) f.dialog.dispatchEvent(new f.win.Event('cancel', { cancelable: true }));
      else f.key('Escape');
      await tick(); assert.equal(f.dialog.open, false); assert.deepEqual(f.calls, []);
      assert.equal(f.win.document.activeElement, f.opener);
    }
  } finally { f.dispose(); }
});

test('inline Create uses the same action boundary and respects composition and higher-priority dialogs', async () => {
  const f = fixture();
  try {
    f.palette.open(); f.query('new named'); f.key('Enter'); f.query('Pointer work');
    const create = f.win.document.querySelector<HTMLButtonElement>('#palette-create')!;
    f.input.dispatchEvent(new f.win.CompositionEvent('compositionstart')); create.click();
    assert.equal(f.dialog.open, true);
    f.input.dispatchEvent(new f.win.CompositionEvent('compositionend'));
    const host = f.win.document.querySelector<HTMLDialogElement>('#host-dialog')!;
    host.showModal(); create.click(); assert.deepEqual(f.calls, []); host.close();
    create.click(); create.click(); await tick();
    assert.deepEqual(f.calls, ['named:Pointer work']);
  } finally { f.dispose(); }
});

test('late history cannot overwrite naming and leaving the step clears its action', async () => {
  let finish!: (page: PalettePage) => void;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  try {
    void f.palette.sessions(); f.palette.namedSession(name => { f.calls.push(name); }, namedChoices); f.query('Keep this name');
    finish({ items: [{ id: 'stale', label: 'Stale history', run() {} }] }); await tick();
    assert.equal(f.input.value, 'Keep this name'); assert.equal(f.status(), 'Harness: Pi · ↑/↓ to choose · Enter to create · Esc to cancel');
    await f.palette.openSessions();
    f.win.document.querySelector<HTMLButtonElement>('#palette-create')!.click(); await tick();
    assert.deepEqual(f.calls, []); assert.equal(f.input.getAttribute('role'), 'combobox');
  } finally { f.dispose(); }
});

test('creation markers follow keyboard, pointer, filtering and click selection without leaking into configuration pickers', async () => {
  for (const heading of ['New session with harness', 'New temporary session with harness']) {
    const f = fixture();
    try {
      const values = [{ id: 'pi', label: 'Pi' }, { id: 'copilot', label: 'Copilot' }, { id: 'future', label: 'Future' }];
      const request = f.palette.startSelection(heading, () => {}, undefined, true)!;
      const chosen = request.chooseItems(values, 'copilot', undefined, 'selection');
      const marker = () => [...f.list().children].find(row => row.querySelector('.palette-selection-marker')?.textContent === '•')?.getAttribute('data-key');
      const selected = () => f.list().querySelector('[aria-selected="true"]')?.getAttribute('data-key');
      assert.equal(marker(), 'copilot'); assert.equal(selected(), 'copilot');
      assert.equal(f.list().querySelector('[aria-current]'), null);
      f.key('ArrowDown'); assert.equal(selected(), 'future'); assert.equal(marker(), 'future');
      const rows = [...f.list().children];
      rows[0].querySelector('.palette-item-label')!.dispatchEvent(new f.win.MouseEvent('mousemove', { bubbles: true }));
      assert.equal(selected(), 'pi'); assert.equal(marker(), 'pi'); assert.equal(f.win.document.activeElement, f.input);
      assert.deepEqual([...f.list().children], rows, 'pointer movement patches markers in place');
      f.query('Future'); assert.equal(marker(), 'future'); assert.equal(selected(), 'future');
      f.query('absent'); assert.equal(marker(), undefined);
      f.query(''); assert.equal(marker(), selected());
      f.list().querySelector<HTMLElement>('[data-key="copilot"]')!.click();
      assert.equal(marker(), 'copilot', 'a direct click updates the marker before closing');
      await tick(); assert.equal(await chosen, 'copilot'); assert.equal(f.dialog.open, false);

      const configuration = f.palette.startSelection('Model', () => {})!;
      const configured = configuration.chooseItems(values, 'copilot');
      f.key('ArrowDown'); assert.equal(selected(), 'future'); assert.equal(marker(), 'copilot', 'configuration dot still marks the applied value');
      f.list().children[0].dispatchEvent(new f.win.MouseEvent('mousemove', { bubbles: true }));
      assert.equal(selected(), 'future'); assert.equal(marker(), 'copilot', 'configuration pointer behavior is unchanged');
      f.key('Escape'); assert.equal(await configured, undefined); await tick();
    } finally { f.dispose(); }
  }
});

test('preference picker marks current option, dismisses on Escape and ignores stale loads', async () => {
  const f = fixture();
  try {
    const old = f.palette.startSelection('Select model', () => {})!;
    const choice = old.choose(['one', 'two'], 'two');
    assert.equal(f.input.getAttribute('aria-activedescendant'), f.list().children[1].id);
    assert.equal(f.list().children[1].getAttribute('aria-current'), 'true');
    assert.deepEqual([...f.list().querySelectorAll('.palette-selection-marker')].map(marker => marker.textContent), ['', '•']);
    assert.equal(f.list().querySelector('.session-indicator, small'), null);
    f.key('ArrowUp');
    assert.equal(f.list().children[0].getAttribute('aria-selected'), 'true');
    assert.equal(f.list().children[1].getAttribute('aria-current'), 'true');
    assert.equal(f.list().children[1].querySelector('.palette-selection-marker')!.textContent, '•');
    f.key('Escape'); assert.equal(await choice, undefined);
    assert.equal(f.dialog.open, false); assert.equal(f.win.document.activeElement, f.opener);
    assert.equal(await old.choose(['stale']), undefined);
    old.error('stale error'); assert.doesNotMatch(f.status()!, /stale/);
    const current = f.palette.startSelection('Select thinking level', () => {})!;
    const selected = current.choose(['low', 'high'], 'low');
    assert.deepEqual([...f.list().querySelectorAll('.palette-selection-marker')].map(marker => marker.textContent), ['•', '']);
    f.query('high');
    assert.equal(f.list().querySelector('.palette-selection-marker')!.textContent, '');
    assert.equal(f.list().querySelector('[aria-current]'), null);
    f.key('Enter'); await tick();
    assert.equal(await selected, 'high'); assert.equal(f.dialog.open, false);
  } finally { f.dispose(); }
});

test('command selection drills into a filtered picker and executes only the chosen session', async () => {
  const chosen: string[] = [];
  const f = fixture(async () => ({ items: [
    { id: 'a', label: 'Implement sidebar', detail: 'Layout work', keywords: '/sessions/a.jsonl', run: () => { chosen.push('a'); } },
    { id: 'b', label: 'Review changes', detail: 'Background sessions', keywords: '/sessions/b.jsonl', run: () => { chosen.push('b'); } },
  ] }));
  try {
    f.palette.open(); f.query('resume'); f.key('Enter'); await tick();
    assert.equal(f.list().children.length, 2);
    f.query('background b.jsonl'); assert.equal(f.list().children.length, 1);
    f.key('Enter'); await tick();
    assert.deepEqual(chosen, ['b']); assert.equal(f.dialog.open, false);
    assert.equal(f.win.document.activeElement, f.opener);
  } finally { f.dispose(); }
});

test('switch-session picker includes only open sessions without loading resume history', async () => {
  let historyLoads = 0;
  const f = fixture(async () => { historyLoads++; return { items: [{ id: 'closed', label: 'Closed session', run() {} }] }; });
  try {
    f.palette.open(); f.query('switch session'); f.key('Enter'); await tick();
    assert.equal(f.win.document.querySelector('#palette-title')!.textContent, 'Switch session');
    assert.equal(historyLoads, 0);
    assert.equal(f.list().textContent, 'Offline demoReady');
    f.key('Enter'); await tick();
    assert.deepEqual(f.calls, ['open-demo']);
  } finally { f.dispose(); }
});

test('explicit Back returns to the command query; Escape closes and restores focus', async () => {
  const f = fixture();
  try {
    f.palette.open(); f.query('res'); f.key('Enter'); await tick();
    f.query('missing'); f.key('Enter'); assert.equal(f.dialog.open, true);
    f.win.document.querySelector<HTMLButtonElement>('#palette-back')!.click();
    assert.equal(f.input.value, 'res'); assert.equal(f.dialog.open, true);
    f.key('Escape'); assert.equal(f.dialog.open, false); assert.equal(f.win.document.activeElement, f.opener);
    assert.deepEqual(f.calls, []);
  } finally { f.dispose(); }
});

test('late session results cannot overwrite commands or a newer picker request', async () => {
  const finish: ((page: PalettePage) => void)[] = [];
  const f = fixture(() => new Promise(resolve => finish.push(resolve)));
  try {
    void f.palette.sessions(); f.win.document.querySelector<HTMLButtonElement>('#palette-back')!.click();
    finish[0]({ items: [{ id: 'old', label: 'Obsolete session', run() {} }] }); await tick();
    assert.equal(f.win.document.querySelector('#palette-title')!.textContent, 'Commands');
    assert.doesNotMatch(f.list().textContent!, /Obsolete/);
    void f.palette.sessions(); f.key('Escape'); assert.equal(f.dialog.open, false);
    void f.palette.sessions();
    finish[2]({ items: [{ id: 'new', label: 'Current result', run() {} }] }); await tick();
    finish[1]({ items: [{ id: 'old', label: 'Obsolete result', run() {} }] }); await tick();
    assert.match(f.list().textContent!, /Current result/); assert.doesNotMatch(f.list().textContent!, /Obsolete/);
  } finally { f.dispose(); }
});

test('loading failures are visible and refresh retries discovery, never an action', async () => {
  let attempts = 0;
  const f = fixture(async () => { if (++attempts === 1) throw new Error('unavailable'); return { items: [], notice: 'One file could not be read' }; });
  try {
    await f.palette.sessions(); assert.match(f.status()!, /unavailable.*Refresh/);
    f.key('Enter'); assert.equal(f.dialog.open, true);
    f.win.document.querySelector<HTMLButtonElement>('#palette-refresh')!.click(); await tick();
    assert.equal(attempts, 2); assert.equal(f.status(), 'One file could not be read'); assert.deepEqual(f.calls, []);
  } finally { f.dispose(); }
});

test('shortcut respects existing dialogs, readiness and IME composition', async () => {
  const f = fixture();
  try {
    const shortcut = (extra: KeyboardEventInit = {}) => f.win.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'P', metaKey: true, shiftKey: true, cancelable: true, ...extra }));
    f.allow(false); shortcut(); assert.equal(f.dialog.open, false);
    f.allow(true); shortcut({ isComposing: true }); assert.equal(f.dialog.open, false);
    const host = f.win.document.querySelector<HTMLDialogElement>('#host-dialog')!;
    host.showModal(); shortcut(); assert.equal(f.dialog.open, false); host.close();
    shortcut(); assert.equal(f.dialog.open, true);
    f.query('new session'); f.key('ArrowDown'); f.key('Enter', { isComposing: true }); await tick(); assert.deepEqual(f.calls, []);
    f.key('Enter', { repeat: true }); await tick(); assert.deepEqual(f.calls, []);
    f.key('Enter'); await tick(); assert.deepEqual(f.calls, ['new']);
  } finally { f.dispose(); }
});

test('keyboard arrows wrap selection and pointer choice uses the same action path', async () => {
  const f = fixture();
  try {
    f.palette.open(); f.key('ArrowUp');
    assert.equal(f.input.getAttribute('aria-activedescendant'), f.list().children[3].id);
    f.key('ArrowDown'); assert.equal(f.input.getAttribute('aria-activedescendant'), f.list().children[0].id);
    (f.list().children[1] as HTMLElement).click(); await tick();
    assert.deepEqual(f.calls, ['new']); assert.equal(f.dialog.open, false);
  } finally { f.dispose(); }
});


test('command MRU records acceptance only, keeps filtering and picker order independent', async () => {
  const usage: { id: string; lastUsedAt: number; useCount: number }[] = [];
  const accepted: string[] = [];
  const f = fixture(async () => ({ items: [] }), {
    usage: () => usage,
    record: id => { accepted.push(id); usage.unshift({ id, lastUsedAt: 1, useCount: 1 }); },
  });
  try {
    f.palette.open(); f.key('ArrowDown'); f.key('Escape'); await tick();
    assert.deepEqual(accepted, []);
    f.palette.open(); f.query('switch'); f.key('Enter'); await tick();
    assert.deepEqual(accepted, ['switch']);
    f.key('Escape'); await tick(); f.palette.open();
    assert.match(f.list().firstElementChild!.textContent!, /Switch session/);
    f.query('new session'); assert.equal(f.list().children.length, 2);
    f.key('ArrowDown');
    assert.match(f.list().querySelector('[aria-selected=true]')!.textContent!, /New session/);
    f.key('Enter'); f.key('Enter'); await tick();
    assert.deepEqual(accepted, ['switch', 'new']);
    await f.palette.openSessions(); f.key('Enter'); await tick();
    assert.deepEqual(accepted, ['switch', 'new'], 'picker choices are not commands');
    const request = f.palette.startSelection('Custom picker', () => {})!;
    const choice = request.choose(['Zulu', 'Alpha']);
    assert.equal(f.list().firstElementChild!.textContent, 'Zulu');
    f.key('Escape'); assert.equal(await choice, undefined);
  } finally { f.dispose(); }
});

test('ranking strategy is injectable and receives filtered commands, query and usage', () => {
  let invocations = 0;
  const f = fixture(undefined, {
    usage: () => [], record() {},
    strategy: { id: 'reverse', rank(commands, context) {
      invocations++; assert.deepEqual(context.usage, []);
      if (context.query) assert.ok(commands.every(c => c.label.includes('New')));
      return [...vscodeMruRanking.rank(commands, context)].reverse();
    } },
  });
  try {
    f.palette.open(); assert.match(f.list().firstElementChild!.textContent!, /Switch/);
    f.query('New'); assert.equal(f.list().children.length, 2);
    assert.match(f.list().firstElementChild!.textContent!, /New session/);
    assert.equal(invocations, 2);
  } finally { f.dispose(); }
});
