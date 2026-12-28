/** Display helpers only; each harness owns the meaning and source of its counters. */
export const nonNegativeFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const compactDecimal = (value: number) => value.toFixed(1).replace(/\.0$/, '');

export function compactTokenCount(tokens: number): string {
  return tokens >= 1_000_000 ? `${compactDecimal(tokens / 1_000_000)}M`
    : tokens >= 1_000 ? `${compactDecimal(tokens / 1_000)}k` : String(Math.round(tokens));
}

export function contextPercent(used: unknown, limit: unknown): number | undefined {
  if (!nonNegativeFinite(used) || !nonNegativeFinite(limit) || limit === 0) return;
  const percent = used / limit * 100;
  return Number.isFinite(percent) ? percent : undefined;
}

export function formatContextUsage(percent: number | null | undefined, window: string): string {
  return `${percent == null ? '—' : `${compactDecimal(percent)}%`} / ${window}`;
}

export function formatAutoCompaction(enabled: unknown): string | undefined {
  return typeof enabled === 'boolean' ? (enabled ? 'Auto compact' : 'Auto compact off') : undefined;
}
