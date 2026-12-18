import type { RenderBlock, RenderMessage } from './conversation-view-host';
import { isEmptyAssistantMessage } from './pi/transcript-presentation';

function singleAssistantBlock(row: RenderMessage): RenderBlock | undefined {
  if (row.role === 'assistant' && Array.isArray(row.content) && row.content.length === 1) return row.content[0];
}

export function activity(row: RenderMessage) {
  const block = singleAssistantBlock(row);
  if (row.parentToolCallId || block?.parentToolCallId || row.operation || row.configurationOperation || row.sticky) return;
  if (block?.type === 'thinking' && !row.isError && typeof block.thinking === 'string' && block.thinking.trim()) {
    return { kind: 'reasoning', name: undefined, status: undefined } as const;
  }
  if (block?.type !== 'toolCall' && row.role !== 'tool') return;
  const name = block ? block.name : row.toolName;
  if (row.toolGroup || name === 'ask_user' || name === 'exit_plan_mode') return;
  const phase = block ? block.uiPhase : row.uiPhase;
  return {
    kind: 'tool',
    name: typeof name === 'string' && name.trim() ? name.trim() : row.toolKind || 'Tool',
    status: (block ? block.isError : row.isError) ? 'failed' : phase === 'stopped' ? 'stopped'
      : (block ? block.toolStatus : row.toolStatus) === 'running' ? 'running' : 'settled',
  } as const;
}

/** Changes to this shape need structural placement, not just a card patch. */
export function transcriptActivityRowKind(row: RenderMessage): string {
  const value = activity(row);
  if (value) return `${value.kind}:${row.originLabel ?? ''}`;
  if (isEmptyAssistantMessage(row)) return 'empty';
  if (row.role === 'parallel') return 'parallel';
  return 'boundary';
}
