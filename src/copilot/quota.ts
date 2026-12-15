import { formatQuota } from '../usage-limits';
import { record } from './connection';

const labels: ReadonlyMap<string, string> = new Map([
  ['ai_credits', 'AI credits'], ['premium_interactions', 'Premium'], ['chat', 'Chat'], ['completions', 'Completions'],
]);
const priority = [...labels.keys()];

export function presentCopilotQuota(value: readonly unknown[]) {
  const windows = value.slice(0, 24).flatMap(row => {
    if (!record(row) || typeof row.bucket !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(row.bucket) ||
        typeof row.remaining !== 'number' || !Number.isFinite(row.remaining) || row.remaining < 0 || row.remaining > 100) return [];
    return [{ bucket: row.bucket, label: labels.get(row.bucket) ?? row.bucket.replace(/[_-]/g, ' '),
      used: 100 - row.remaining, reset: typeof row.reset === 'string' ? Date.parse(row.reset) : undefined }];
  });
  const primary = priority.flatMap(bucket => windows.filter(row => row.bucket === bucket))[0] ?? windows[0];
  const compact = primary && formatQuota([primary]);
  const detail = formatQuota(windows);
  return compact && detail ? { text: compact.text, title: detail.title } : undefined;
}
