import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { NoticeStore, installApplicationNotices } from '../src/application-notices';
import { createPopoutPresentation } from '../src/popout-presentation';
import type { ResponseTrim } from '../src/response-markdown';
import { stubDialogs } from './dialog-fixture';

const turn = () => new Promise(resolve => setTimeout(resolve, 0));

test('keyed notice fields preserve a focused action and Details, even across a severity and action-list update', async () => {
  const { window } = new JSDOM('<body><input></body>', { pretendToBeVisual: true });
  const ui = installApplicationNotices(window as unknown as Window);
  const notice = { id: 'connect', operation: 'Connect', message: 'Failed', details: 'Original diagnostic' };
  const runs: string[] = [];
  try {
    ui.report({ ...notice, actions: [{ label: 'Retry', run: () => { runs.push('stale'); } }] });
    const details = ui.strip.querySelector('details')!;
    const retry = ui.strip.querySelector<HTMLButtonElement>('[data-action-index="0"]')!;
    details.open = true; retry.focus();
    const changed = { ...notice, severity: 'warning' as const, details: 'Updated diagnostic', actions: [
      { label: 'Retry', run: () => { runs.push('old'); } }, { label: 'Inspect', run: () => {} },
    ] };
    ui.report(changed);
    assert.equal(ui.strip.querySelector('details'), details);
    assert.equal(details.open, true);
    assert.equal(details.querySelector('div')!.textContent, changed.details);
    assert.equal(ui.strip.querySelector('[data-action-index="0"]'), retry);
    assert.equal(window.document.activeElement, retry);
    retry.click();
    ui.report({ ...changed, actions: [{ label: 'Retry', run: () => { runs.push('latest'); } }, changed.actions[1]] });
    await turn();
    assert.deepEqual(runs, ['latest']);
  } finally { ui.dispose(); window.close(); }
});

test('reference preview coalesces trim frames while Copy source uses the exact optimistic cut', async () => {
  const { window } = new JSDOM('<body></body>', { pretendToBeVisual: true });
  const document = window.document;
  let frame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  window.requestAnimationFrame = callback => { frames.set(++frame, callback); return frame; };
  window.cancelAnimationFrame = id => { frames.delete(id); };
  const flush = () => { for (const [id, callback] of frames) { frames.delete(id); callback(0); } };
  const trims: (ResponseTrim | null)[] = [], copies: string[] = [], reports: string[] = [];
  let rejectCopy: ((error: Error) => void) | undefined;
  const view = createPopoutPresentation(window as unknown as Window, {
    title: () => {},
    copy: text => { copies.push(text); return new Promise<void>((_, reject) => { rejectCopy = reject; }); },
    saveTrim: async trim => { trims.push(trim); },
    openLink: async () => {}, report: message => { reports.push(message); },
  });
  try {
    view.show({ session: 'fixture', title: 'Captured', language: 'markdown', response: true,
      text: '# Heading\r\n\r\n[where]: https://example.com/\r\n\r\n[Link][where]\r\n\r\nLast', trim: { start: 1, end: 3 } });
    const content = document.querySelector('.popout-document')!;
    const end = document.querySelector<HTMLInputElement>('.popout-trim-end input')!;
    const copy = document.querySelector<HTMLButtonElement>('[data-copy-snapshot]')!;
    assert.equal(document.title, 'Heading');
    assert.match(content.textContent!, /Last/);
    end.focus(); end.value = '1'; end.dispatchEvent(new window.Event('input'));
    assert.match(end.getAttribute('aria-valuetext')!, /no blocks kept/);
    end.value = '2'; end.dispatchEvent(new window.Event('input'));
    end.dispatchEvent(new window.Event('change'));
    copy.click();
    assert.deepEqual(copies, ['[Link][where]']);
    assert.deepEqual(trims, [{ start: 1, end: 2 }]);
    assert.equal(frames.size, 1);
    assert.match(content.textContent!, /Last/, 'preview waits for the scheduled frame');
    flush();
    assert.equal(content.textContent!.trim(), 'Link');
    assert.equal(content.querySelector('a')!.getAttribute('href'), 'https://example.com/');
    assert.equal(document.querySelector('.popout-trim-end input'), end);
    assert.equal(document.activeElement, end);
    end.value = '1'; end.dispatchEvent(new window.Event('input'));
    assert.equal(frames.size, 1);
    view.dispose();
    assert.equal(frames.size, 0);
    assert.equal(document.querySelector('.popout-content'), null);
    assert.equal(document.querySelector('.popout-response-toolbar'), null);
    rejectCopy?.(new Error('Late copy failure'));
    await turn();
    assert.deepEqual(reports, []);
  } finally { view.dispose(); window.close(); }
});

const actionButton = (strip: HTMLElement) => strip.querySelector<HTMLButtonElement>('[data-action-index="0"]')!;

class CountingNoticeStore extends NoticeStore {
  reads = 0;
  override get notices() { this.reads++; return super.notices; }
}

test('closing Settings enables a retained session action without republishing or scanning notices', async () => {
  const dom = new JSDOM('<body><section id="selected"></section><section id="background" hidden></section><dialog id="settings"></dialog><dialog id="nested"></dialog></body>', { pretendToBeVisual: true });
  const win = dom.window, document = win.document, store = new CountingNoticeStore();
  stubDialogs(win);
  const settings = document.querySelector<HTMLDialogElement>('#settings')!, nested = document.querySelector<HTMLDialogElement>('#nested')!;
  const shell = installApplicationNotices(win as unknown as Window, store);
  const selected = installApplicationNotices(win as unknown as Window, store, { owner: 'selected', container: document.getElementById('selected')! });
  const background = installApplicationNotices(win as unknown as Window, store, { owner: 'background', container: document.getElementById('background')! });
  try {
    selected.setActive(true); settings.showModal(); nested.showModal();
    let runs = 0, backgroundChecks = 0;
    store.report({ id: 'waiting', owner: 'selected', message: 'Waiting for input', operation: 'Agent question', presentation: 'pending-action', dismissible: false,
      actions: [{ label: 'Answer question', enabled: () => !settings.open && !document.querySelector('dialog[open]:not(#command-palette)'), run: () => { runs++; } }] });
    store.report({ id: 'waiting-other', owner: 'background', message: 'Waiting for background input', operation: 'Agent question', presentation: 'pending-action',
      actions: [{ label: 'Answer question', enabled: () => { backgroundChecks++; return true; }, run() {} }] });
    const button = actionButton(selected.strip);
    const announcement = selected.strip.querySelector('.notice-announcement')!.firstChild;
    const reads = store.reads, backgroundReads = backgroundChecks;
    assert.equal(button.disabled, true);
    assert.equal(background.strip.hidden, true);
    assert.equal(background.strip.querySelector('.notice-announcement')!.textContent, '');

    nested.close(); await turn();
    assert.equal(button.disabled, true, 'Settings still owns the modal barrier');
    assert.equal(shell.strip.parentElement, settings);
    assert.equal(selected.strip.parentElement, document.getElementById('selected'));
    settings.close(); await turn();
    assert.equal(button.disabled, false);
    settings.showModal(); await turn();
    assert.equal(button.disabled, true);
    settings.close(); await turn();
    assert.equal(actionButton(selected.strip), button);
    assert.equal(button.disabled, false);
    assert.equal(selected.strip.querySelector('.notice-announcement')!.firstChild, announcement);
    assert.equal(store.reads, reads, 'dialog transitions invalidate only guards');
    assert.equal(backgroundChecks, backgroundReads, 'inactive owners do not re-evaluate their guards');
    assert.equal(runs, 0, 'removing a barrier does not reopen or resolve the decision');
    button.click(); await turn();
    assert.equal(runs, 1);
  } finally { background.dispose(); selected.dispose(); shell.dispose(); win.close(); }
});

test('eligibility follows lifecycle invalidation and current same-signature action closures', async () => {
  const dom = new JSDOM('<body><section id="session"></section></body>', { pretendToBeVisual: true });
  const win = dom.window, store = new CountingNoticeStore();
  const ui = installApplicationNotices(win as unknown as Window, store, { owner: 'session', container: win.document.getElementById('session')! });
  try {
    ui.setActive(true);
    let previousEligible = true, eligible = true, runs = 0;
    const latestGuard = () => eligible;
    const latestRun = () => { runs++; };
    const report = (enabled: () => boolean, run: () => void) => store.report({ id: 'waiting', owner: 'session', message: 'Waiting for input', operation: 'Agent question',
      actions: [{ label: 'Answer question', enabled, run }] });
    report(() => previousEligible, () => assert.fail('superseded action ran'));
    const button = actionButton(ui.strip), reads = store.reads;
    report(latestGuard, latestRun);
    previousEligible = false;
    ui.refreshActionEligibility();
    assert.equal(button.disabled, false, 'use the latest guard without requiring a changed notice signature');

    eligible = false; ui.refreshActionEligibility();
    assert.equal(button.disabled, true);
    eligible = true; report(latestGuard, latestRun);
    assert.equal(button.disabled, false, 'a report matching the stored signature still refreshes the live guard');
    assert.equal(actionButton(ui.strip), button);
    assert.equal(store.reads, reads, 'lifecycle transitions and equivalent reports do not rebuild the notice projection');

    button.click(); eligible = false; await turn();
    assert.equal(runs, 0, 'the execution boundary still checks the live guard');
    assert.equal(button.disabled, true);
    eligible = true; ui.refreshActionEligibility();
    button.click(); await turn();
    assert.equal(runs, 1);
  } finally { ui.dispose(); win.close(); }
});
