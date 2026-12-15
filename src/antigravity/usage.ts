import { invoke } from '@tauri-apps/api/core';
import { formatQuota } from '../usage-limits';

interface UsageWindow {
  group: string;
  window: '5h' | 'weekly';
  remaining: number;
  reset: string | null;
}

export function projectAntigravityQuota(windows: readonly UsageWindow[]) {
  const format = (row: UsageWindow, label: string) => ({
    label, used: 100 - Math.round(row.remaining * 100), reset: row.reset ? Date.parse(row.reset) : undefined,
  });
  const windowLabel = (window: UsageWindow['window']) => window === 'weekly' ? '7d' : '5h';
  const compact = formatQuota((['5h', 'weekly'] as const).flatMap(window => {
    const lowest = windows.reduce<UsageWindow | undefined>((min, row) =>
      row.window === window && (!min || row.remaining < min.remaining) ? row : min, undefined);
    return lowest ? [format(lowest, windowLabel(window))] : [];
  }));
  const detail = formatQuota(windows.map(row => format(row, `${row.group} ${windowLabel(row.window)}`)));
  return compact && detail ? {
    text: compact.text,
    title: `Lowest remaining per window across model groups. ${detail.title}`,
  } : undefined;
}

type Quota = ReturnType<typeof projectAntigravityQuota>;
type Observer = { value(quota: Quota): void; failed(): void };

/** One running read and one trailing request for the entire project window. */
export function createAntigravityQuotaReader(
  read = async () => projectAntigravityQuota(await invoke<UsageWindow[]>('antigravity_usage')),
  intervalMs = 60_000,
  now = () => performance.now(),
) {
  const observers = new Set<Observer>();
  let lastStart = -Infinity, generation = 0, running = false, queued = false, urgent = false;
  let latest: Quota;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancelTimer() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  function pump() {
    if (!observers.size || running || !queued) return;
    cancelTimer();
    const start = now(), delay = intervalMs - (start - lastStart);
    if (!urgent && delay > 0) { timer = setTimeout(pump, delay); return; }
    queued = urgent = false;
    running = true;
    lastStart = start;
    const run = generation;
    void read().then(value => {
      if (run !== generation) return;
      latest = value;
      for (const observer of observers) observer.value(value);
    }, () => {
      if (run === generation) for (const observer of observers) observer.failed();
    }).finally(() => { running = false; pump(); });
  }
  function refresh(force: boolean) {
    if (!observers.size) return;
    queued = true;
    urgent ||= force;
    pump();
  }
  return {
    subscribe(observer: Observer) {
      observers.add(observer);
      if (latest) observer.value(latest);
      // A new connection can use an in-flight or recent project snapshot.
      if (now() - lastStart >= intervalMs) refresh(false);
      return () => {
        if (!observers.delete(observer) || observers.size) return;
        generation++;
        queued = urgent = false;
        latest = undefined;
        lastStart = -Infinity;
        cancelTimer();
      };
    },
    refresh,
  };
}
