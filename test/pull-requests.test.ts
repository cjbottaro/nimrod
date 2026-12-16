import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { installPullRequests, paintPullRequest, repositoryUrl, resolvePullRequest } from '../src/pull-requests';

const a = 'https://github.com/acme/main/pull/42', b = 'https://github.com/acme/other/pull/5';

test('PR shorthand resolves once against the chosen repo, while a full URL wins', () => {
  const repo = repositoryUrl(' https://github.com/Acme/Main/ ');
  assert.equal(resolvePullRequest('#42', repo), a);
  assert.equal(resolvePullRequest('42', repo), a);
  assert.equal(resolvePullRequest(b + '#discussion_r1', repo), b);
  assert.throws(() => resolvePullRequest('42'), /default GitHub repository/);
  assert.throws(() => resolvePullRequest('https://github.com.evil.example/acme/main/pull/42'));
  assert.throws(() => resolvePullRequest('https://github.com/acme/main/pull/2147483648'));
  assert.throws(() => repositoryUrl('https://github.com/acme/..'));
});

test('review attention keeps the lifecycle Octicon and survives a refresh failure', () => {
  const dom = new JSDOM('<span></span>');
  try {
    const icon = dom.window.document.querySelector('span')!;
    paintPullRequest(icon, a, { status: { lifecycle: 'draft', state: 'feedback', label: 'Changes requested' } });
    assert.equal(icon.dataset.lifecycle, 'draft');
    assert.equal(icon.dataset.icon, 'draft');
    assert.equal(icon.dataset.attention, 'true');
    const svg = icon.firstElementChild;
    paintPullRequest(icon, a, { status: { lifecycle: 'draft', state: 'feedback', label: 'Changes requested' }, error: 'Offline' });
    assert.equal(icon.firstElementChild, svg);
    assert.match(icon.title, /Changes requested.*Offline/);
    paintPullRequest(icon, a, { status: { lifecycle: 'merged', state: 'merged', label: 'Merged' } });
    assert.equal(icon.dataset.icon, 'merged');
    assert.equal(icon.dataset.attention, 'false');
    assert.notEqual(icon.firstElementChild, svg);
  } finally { dom.window.close(); }
});

test('timer deduplicates linked rows, explicit refresh queues one follow-up, and a failure retains the last result', async () => {
  let tick!: () => void;
  const window = { setInterval(fn: () => void) { tick = fn; return 1; }, clearInterval() {} } as unknown as Window;
  const calls: string[][] = [], finishes: Array<() => void> = [];
  const snapshot = { lifecycle: 'open', state: 'open', label: 'Open' } as const;
  const service = installPullRequests(window, () => [a, a, b], () => {}, urls => {
    calls.push(urls);
    const result = calls.length === 1 ? { status: snapshot } : { error: 'Offline' };
    return new Promise(resolve => finishes.push(() => resolve(urls.map(() => result))));
  });
  try {
    tick();
    assert.equal(service.get(a)?.pending, true);
    await Promise.resolve();
    assert.deepEqual(calls, [[a, b]]);
    tick();
    service.refresh(a); service.refresh(a);
    finishes.shift()!();
    await Promise.resolve();
    assert.deepEqual(calls, [[a, b], [a]]);
    assert.equal(service.get(a)?.status, snapshot);
    assert.equal(service.get(a)?.pending, true);
    finishes.shift()!();
    await Promise.resolve();
    assert.equal(service.get(a)?.pending, false);
    assert.equal(service.get(a)?.status, snapshot);
    assert.equal(service.get(a)?.error, 'Offline');
  } finally { service.dispose(); }
});
