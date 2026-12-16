import { invoke } from '@tauri-apps/api/core';
import { pullRequestOcticons } from './pull-request-octicons';

export const DEFAULT_REPO_SETTING = 'github.defaultRepository';
const repoPattern = 'https://github\\.com/([a-z0-9-]{1,39})/([a-z0-9_.-]{1,100})';
const repoUrl = new RegExp(`^${repoPattern}/?$`, 'i');
const pullUrl = new RegExp(`^(${repoPattern})/pull/([1-9][0-9]{0,9})/?(?:[?#].*)?$`, 'i');

export function repositoryUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Enter a GitHub repository URL.');
  const match = repoUrl.exec(value.trim());
  if (!match || ['.', '..'].includes(match[2])) throw new Error('Use https://github.com/owner/repo.');
  return `https://github.com/${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
}

export function resolvePullRequest(input: string, repository?: string): string {
  const value = input.trim();
  const shorthand = /^#?([1-9][0-9]{0,9})$/.exec(value);
  if (shorthand && !repository) throw new Error('Set a default GitHub repository or paste a full pull request URL.');
  const match = pullUrl.exec(shorthand ? `${repository}/pull/${shorthand[1]}` : value);
  if (!match || Number(match[4]) > 2147483647) throw new Error('Enter a GitHub.com pull request URL or a pull request number.');
  return `${repositoryUrl(match[1])}/pull/${match[4]}`;
}

export function pullRequestLabel(url: string): string {
  return url.replace('https://github.com/', '').replace('/pull/', '#');
}

type State = 'open' | 'draft' | 'merged' | 'closed' | 'review' | 'changed' | 'feedback';
export interface PullRequestStatus { lifecycle: keyof typeof pullRequestOcticons; state: State; label: string }
interface Snapshot { status?: PullRequestStatus; checked?: number; pending?: boolean; error?: string }
interface Result { status?: PullRequestStatus; error?: string }

/** One queue per project window. Keep pending/follow-up requests separate so a
 * refresh requested after a write cannot settle from an older in-flight read. */
export function installPullRequests(window: Window, linked: () => readonly string[], paint: () => void,
    fetchBatch = (urls: string[]) => invoke<Result[]>('pull_request_statuses', { urls })) {
  const snapshots = new Map<string, Snapshot>();
  const queue = new Set<string>();
  const inFlight = new Set<string>();
  let pumping = false, disposed = false;
  async function pump() {
    if (pumping || disposed) return;
    pumping = true;
    try {
      while (queue.size && !disposed) {
        const live = new Set(linked());
        const urls = [...queue].filter(url => live.has(url)).slice(0, 20);
        for (const url of queue) if (!live.has(url)) queue.delete(url);
        for (const url of snapshots.keys()) if (!live.has(url)) snapshots.delete(url);
        if (!urls.length) break;
        for (const url of urls) { queue.delete(url); inFlight.add(url); }
        let results: Result[];
        try { results = await fetchBatch(urls); }
        catch (error) { results = urls.map(() => ({ error: String(error) })); }
        if (disposed) break;
        const current = new Set(linked());
        urls.forEach((url, i) => {
          inFlight.delete(url);
          if (!current.has(url)) { snapshots.delete(url); return; }
          const result = results[i], pending = queue.has(url);
          snapshots.set(url, result?.status ? { status: result.status, checked: Date.now(), pending }
            : { ...snapshots.get(url), pending, error: result?.error || 'No status returned' });
        });
        paint();
      }
    } finally { pumping = false; }
  }
  function enqueue(urls: readonly string[], followUp: boolean) {
    if (disposed) return;
    for (const url of urls) {
      if (inFlight.has(url) && !followUp) continue;
      queue.add(url);
      snapshots.set(url, { ...snapshots.get(url), pending: true });
    }
    if (urls.length) { paint(); queueMicrotask(() => { void pump(); }); }
  }
  const timer = window.setInterval(() => enqueue(linked(), false), 180_000);
  return {
    ensure(url: string) { if (!snapshots.has(url)) enqueue([url], false); },
    refresh(url: string) { enqueue([url], true); },
    get(url: string): Snapshot | undefined { return snapshots.get(url); },
    prune() {
      const live = new Set(linked());
      for (const url of snapshots.keys()) if (!live.has(url)) snapshots.delete(url);
    },
    dispose() { disposed = true; window.clearInterval(timer); queue.clear(); snapshots.clear(); },
  };
}

function paintOcticon(host: HTMLElement, shape: keyof typeof pullRequestOcticons): void {
  if (host.dataset.icon === shape && host.firstChild) return;
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = host.ownerDocument.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = host.ownerDocument.createElementNS(namespace, 'path');
  path.setAttribute('d', pullRequestOcticons[shape]);
  svg.append(path);
  host.replaceChildren(svg);
  host.dataset.icon = shape;
}
export function paintPullRequest(icon: HTMLElement, url?: string, snapshot?: Snapshot): void {
  icon.hidden = !url;
  if (!url) { icon.title = ''; icon.textContent = ''; icon.removeAttribute('aria-label'); return; }
  const state = snapshot?.status?.state ?? (snapshot?.error ? 'unknown' : 'pending');
  const details = [pullRequestLabel(url), snapshot?.status?.label ?? (snapshot ? undefined : 'Waiting for PR status')];
  if (snapshot?.pending) details.push('Refreshing…');
  else if (snapshot?.error) details.push(`Couldn’t refresh: ${snapshot.error}`);
  if (snapshot?.checked) details.push(`Last checked ${new Date(snapshot.checked).toLocaleTimeString()}`);
  const lifecycle = snapshot?.status?.lifecycle;
  if (icon.dataset.lifecycle !== (lifecycle ?? 'unknown')) icon.dataset.lifecycle = lifecycle ?? 'unknown';
  const attention = ['review', 'changed', 'feedback'].includes(state);
  if (icon.dataset.attention !== String(attention)) icon.dataset.attention = String(attention);
  const refreshing = String(!!snapshot?.pending);
  if (icon.dataset.refreshing !== refreshing) icon.dataset.refreshing = refreshing;
  paintOcticon(icon, lifecycle ?? 'open');
  const description = details.filter(Boolean).join(' · ');
  if (icon.getAttribute('aria-label') !== description) icon.setAttribute('aria-label', description);
  if (icon.title !== description) icon.title = description;
}
