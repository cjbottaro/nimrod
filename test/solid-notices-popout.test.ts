import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { installApplicationNotices } from '../src/application-notices';
import { createPopoutPresentation } from '../src/popout-presentation';
import type { ResponseTrim } from '../src/response-markdown';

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
