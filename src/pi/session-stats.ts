import { JsonRecord, NativeSessionStats } from "./types";
import { compactTokenCount, formatAutoCompaction, formatContextUsage } from "../usage-format";

export type { NativeSessionStats } from "./types";

export function nativeSessionStats(stats: unknown, state: unknown): NativeSessionStats {
  const data = record(stats);
  const rpcState = record(state);
  const contextUsage = recordOrUndefined(data.contextUsage);
  const cost = nonNegativeNumber(data.cost);
  const contextWindow = contextUsage ? positiveNumber(contextUsage.contextWindow) : undefined;
  const tokens = contextUsage ? nullableNonNegativeNumber(contextUsage.tokens) : undefined;
  const percent = contextUsage ? nullableNonNegativeNumber(contextUsage.percent) : undefined;
  const autoCompactionEnabled = typeof rpcState.autoCompactionEnabled === "boolean" ? rpcState.autoCompactionEnabled : undefined;

  return {
    ...(cost === undefined ? {} : { cost }),
    ...(contextUsage ? {
      context: {
        ...(tokens === undefined ? {} : { tokens }),
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(percent === undefined ? {} : { percent }),
      },
    } : {}),
    ...(autoCompactionEnabled === undefined ? {} : { autoCompactionEnabled }),
  };
}

/** Compact status text: this is Pi's usage estimate, not an invoice amount. */
export function formatNativeSessionStats(stats: NativeSessionStats): string {
  const cost = stats.cost === undefined ? undefined : `$${stats.cost.toFixed(3)}`;
  const context = stats.context;
  const usage = context && (context.percent != null || context.contextWindow !== undefined)
    ? formatContextUsage(context.percent, context.contextWindow === undefined ? "—" : compactTokenCount(context.contextWindow))
    : undefined;
  return [cost, usage, formatAutoCompaction(stats.autoCompactionEnabled)].filter(Boolean).join(" · ");
}

function record(value: unknown): JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : {};
}

function recordOrUndefined(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nullableNonNegativeNumber(value: unknown): number | null | undefined {
  if (value === null) return null;
  return nonNegativeNumber(value);
}
