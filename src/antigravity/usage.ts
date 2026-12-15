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

export function createAntigravityQuotaReader() {
  let pending: ReturnType<typeof read> | undefined;
  async function read() {
    return projectAntigravityQuota(await invoke<UsageWindow[]>('antigravity_usage'));
  }
  return () => pending ??= read().finally(() => { pending = undefined; });
}
