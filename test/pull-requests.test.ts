import assert from 'node:assert/strict';
import test from 'node:test';
import { installPullRequests, repositoryUrl, resolvePullRequest } from '../src/pull-requests';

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

test('timer deduplicates linked rows, explicit refresh queues one follow-up, and a failure retains the last result', async () => {
  let tick!: () => void;
  const window = { setInterval(fn: () => void) { tick = fn; return 1; }, clearInterval() {} } as unknown as Window;
  const calls: string[][] = [], finishes: Array<() => void> = [];
  const snapshot = { state: 'open', label: 'Open' } as const;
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
