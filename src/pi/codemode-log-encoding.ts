import type { JsonRecord } from './types';

const MAX_BASELINES = 8;
const MAX_CALLS = 1024;
const MAX_BASELINE_CHARS = 256 * 1024;
const MIN_SAVINGS = 1024;
const DELTAS_PER_CHECKPOINT = 31;

function object(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : undefined;
}

/** Pi-specific storage encoding only. All deltas reference a full checkpoint, never another delta. */
export class CodemodeLogEncoding {
  private captureId?: string;
  private sessionId?: string;
  private nextId = 0;
  private baselines = new Map<string, { id: number; entries: string[]; deltas: number }>();

  encode(captureId: string | undefined, sessionId: string, event: JsonRecord, toolCallId?: string):
    { event: string; payload: unknown } | undefined {
    if (captureId !== this.captureId || sessionId !== this.sessionId) {
      this.baselines.clear();
      this.captureId = captureId;
      this.sessionId = sessionId;
    }
    if (!captureId || !toolCallId) return;
    if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') this.baselines.delete(toolCallId);
    if (event.type !== 'tool_execution_update' || event.toolName !== 'codemode') return;
    const partial = object(event.partialResult);
    const details = object(partial?.details);
    const calls = details?.calls;
    if (!Array.isArray(calls) || !calls.length || calls.length > MAX_CALLS) return;

    const entries: string[] = [];
    let chars = 0;
    // Snapshot entries, not mutable event references. JSON equality keeps unknown fields intact.
    try {
      for (const call of calls) {
        const entry = JSON.stringify(call);
        if (typeof entry !== 'string' || (chars += entry.length) > MAX_BASELINE_CHARS) return;
        entries.push(entry);
      }
    } catch { return; } // Let the regular sink handle serialization failures.
    if (chars < MIN_SAVINGS) return;

    const base = this.baselines.get(toolCallId);
    if (base && base.deltas < DELTAS_PER_CHECKPOINT) {
      const changes: [number, unknown][] = [];
      let saved = 0;
      for (let i = 0; i < entries.length; i++) {
        if (entries[i] === base.entries[i]) saved += entries[i].length;
        else changes.push([i, calls[i]]);
      }
      if (saved > MIN_SAVINGS + changes.length * 8) {
        base.deltas++;
        return { event: 'capture.pi_codemode_delta', payload: {
          checkpoint: base.id, length: calls.length, changes,
          native: { ...event, partialResult: { ...partial, details: { ...details, calls: null } } },
        } };
      }
    }
    const id = ++this.nextId;
    this.baselines.delete(toolCallId);
    if (this.baselines.size >= MAX_BASELINES) this.baselines.delete(this.baselines.keys().next().value!);
    this.baselines.set(toolCallId, { id, entries, deltas: 0 });
    return { event: 'capture.pi_codemode_checkpoint', payload: { checkpoint: id, native: event } };
  }
}
