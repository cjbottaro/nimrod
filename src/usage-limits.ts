import type { StatusAreaSnapshot } from './status-area';

export interface QuotaWindow {
  label: string;
  used: unknown;
  reset?: number;
}

/** Format measured account windows only. Missing usage is not zero. */
export function formatQuota(windows: readonly QuotaWindow[]): StatusAreaSnapshot['quota'] {
  const values = windows.flatMap(({ label, used, reset }) => {
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) return [];
    const name = label.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 64);
    if (!name) return [];
    const text = `${name} ${Math.floor(100 - used)}%`;
    const date = reset === undefined ? undefined : new Date(reset);
    const detail = date && Number.isFinite(date.getTime()) ? `${text} left (resets ${date.toLocaleString()})` : `${text} left`;
    return [{ text, detail }];
  });
  if (!values.length) return undefined;
  return { text: values.map(v => v.text).join(' · ') + ' left', title: 'Last reported account quota: ' + values.map(v => v.detail).join('; ') };
}
