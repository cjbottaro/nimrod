import type { RenderMessage } from './conversation-view-host';
import { transcriptActivityRowKind } from './transcript-activity-model';

interface PaintedRow { message?: RenderMessage; signature?: string }
interface Patch { key: string; message: RenderMessage; signature?: string }

export function messageKey(message: RenderMessage, index: number): string {
  return typeof message.key === 'string' && message.key || `message-${index}`;
}

export function requiresPlacement(row: RenderMessage, entry?: PaintedRow): boolean {
  if (!entry) return true;
  const before = entry.message;
  return !!before && (before.role !== row.role || before.parentToolCallId !== row.parentToolCallId
    || !!before.toolGroup !== !!row.toolGroup || before.toolCallId !== row.toolCallId
    || before.sticky !== row.sticky || transcriptActivityRowKind(before) !== transcriptActivityRowKind(row));
}

/** Plan one paint. An empty delta means only surrounding UI changed. An
 * absent delta or a structural change requires the authoritative projection.
 * Never read history or stringify messages on the continuous path. */
export function planTranscriptPaint(
  rendered: ReadonlyMap<string, PaintedRow>,
  rows: readonly RenderMessage[] | undefined,
  projectHistory: () => readonly RenderMessage[],
  compareSignatures = true,
) {
  const full = !rows || rows.some(row => requiresPlacement(row, rendered.get(row.key ?? '')));
  const display = full ? projectHistory() : rows;
  const updates: Patch[] = [];
  const affectedTools = new Set<string>();
  display.forEach((message, index) => {
    const key = messageKey(message, index);
    const entry = rendered.get(key);
    if (entry?.message === message) return;
    // Never serialize an entire card payload merely to decide whether to
    // update its summary. Card renderers already diff immutable inputs.
    const card = message.role === 'tool' || message.role === 'parallel' || message.customMessage ||
      Array.isArray(message.content) && message.content.some(block => block.type === 'toolCall' || block.type === 'thinking');
    const signature = full && compareSignatures && !card ? JSON.stringify(message) : undefined;
    if (signature !== undefined && entry?.signature === signature) {
      entry.message = message; // Keep logical and mounted references coherent without a DOM patch.
      return;
    }
    updates.push({ key, message, signature });
    if (message.role === 'tool' && message.toolCallId) affectedTools.add(`tool:${message.toolCallId}`);
    if (Array.isArray(message.content)) message.content.forEach((block, i) => {
      if (block.type !== 'toolCall') return;
      affectedTools.add(typeof block.id === 'string' && block.id ? `tool:${block.id}` : `${message.key}:tool:${i}`);
    });
  });
  return { full, display, updates, affectedTools };
}
