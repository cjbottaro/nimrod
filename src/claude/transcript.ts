import { validImageContent } from '../image-attachments';
import type { ContentBlock, DisplayMessage } from '../conversation-model';

type Block = {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
};
export interface ClaudeMessage {
  type: string;
  message?: { id?: string; content?: Block[] };
  parent_tool_use_id?: string | null;
  historyAgent?: string;
  tool_use_result?: {
    structuredPatch?: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[];
    detachedToolCall?: boolean;
  };
  event?: {
    type: string;
    index?: number;
    message?: { id?: string };
    content_block?: Block;
    delta?: { type: string; text?: string; thinking?: string };
  };
}
export interface ClaudeTaskNotification {
  task_id: string;
  run_id?: string;
  status: 'completed' | 'failed' | 'stopped';
  summary?: string;
}
function block(b: Block): ContentBlock[] {
  if (b.type === 'text') return [{ type: 'text', text: b.text ?? '' }];
  if (b.type === 'thinking') return [{ type: 'thinking', thinking: b.thinking ?? '' }];
  return [];
}
/** A message ID is not a row ID: completed blocks arrive in separate envelopes. */
export class ClaudeTranscript {
  private streams = new Map<string, string>();
  private next = new Map<string, number>();
  private childMessages = new Map<string, string>();
  private detached = new Set<string>();
  private positions = new Map<string, number>();
  rows: DisplayMessage[] = [];
  put(row: DisplayMessage) {
    const i = this.positions.get(row.key);
    if (i === undefined) {
      this.positions.set(row.key, this.rows.length);
      this.rows = [...this.rows, row];
    } else {
      this.rows = this.rows.slice();
      this.rows[i] = row;
    }
  }
  private row(key: string) {
    const index = this.positions.get(key);
    return index === undefined ? undefined : this.rows[index];
  }
  followup(id: string) {
    this.put({
      key: id,
      role: 'systemEvent',
      originLabel: 'Claude Code follow-up',
      content: 'Claude Code continued without a new prompt.',
    });
  }
  task(event: ClaudeTaskNotification) {
    const outcome = { completed: 'Completed', failed: 'Failed', stopped: 'Stopped' }[event.status];
    this.put({
      key: `claude-task:${event.run_id ?? event.task_id}`,
      role: 'systemEvent',
      originLabel: 'Claude Code background task',
      content: event.summary?.trim() ? `${outcome}\n\n${event.summary.trim()}` : outcome,
      isError: event.status === 'failed',
    });
  }
  history(event: ClaudeMessage & { uuid: string; parent_tool_use_id?: string | null }) {
    const originLabel = event.historyAgent ? 'Subagent ' + event.historyAgent : undefined;
    if (event.type === 'user') {
      const raw = event.message?.content;
      if (typeof raw === 'string') this.put({ key: event.uuid, originLabel, role: 'user', content: raw });
      else if (Array.isArray(raw)) {
        const content: ContentBlock[] = [];
        for (const b of raw) {
          if (b.type === 'text') content.push({ type: 'text', text: b.text });
          if (b.type === 'image' && 'source' in b) {
            const src = b.source as { media_type?: string; data?: string } | null;
            const image = { type: 'image', mimeType: src?.media_type, data: src?.data };
            content.push(validImageContent(image) ? image : { type: 'text', text: '[Image unavailable]' });
          }
        }
        if (content.length) this.put({ key: event.uuid, originLabel, role: 'user', content });
      }
    }
    this.receive(event);
  }
  receive(m: ClaudeMessage) {
    const parent = m.parent_tool_use_id || undefined;
    const channel = parent || m.historyAgent || '';
    const origin = m.historyAgent || parent;
    const metadata = origin ? { originLabel: 'Subagent ' + origin, parentToolCallId: parent } : {};
    const key = (id: string, i: number) => (i === 0 ? id : id + ':block:' + i);
    const push = (id: string, i: number, b: Block, streaming: boolean) => {
      if (b.type === 'tool_use' && b.id) {
        this.put({
          key: 'tool:' + b.id,
          role: 'tool',
          toolCallId: b.id,
          toolName: b.name,
          toolSource: { backend: 'claude-code', agent: 'Claude Code' },
          toolArguments: b.input,
          toolNative: b,
          toolStatus: 'running',
          ...metadata,
        });
      } else {
        const content = block(b);
        if (content.length) this.put({ key: key(id, i), role: 'assistant', content, streaming, ...metadata });
      }
    };
    const e = m.event;
    if (m.type === 'stream_event' && e) {
      if (e.type === 'message_start' && e.message?.id) this.streams.set(channel, e.message.id);
      const id = this.streams.get(channel);
      if (!id || e.index === undefined) return;
      if (e.type === 'content_block_start' && e.content_block) push(id, e.index, e.content_block, true);
      if (e.type === 'content_block_delta' && e.delta) {
        const row = this.row(key(id, e.index));
        const old = Array.isArray(row?.content) && row.content[0];
        if (!row || !old) return;
        if (e.delta.type === 'text_delta')
          this.put({ ...row, content: [{ ...old, text: (old.text ?? '') + (e.delta.text ?? '') }] });
        if (e.delta.type === 'thinking_delta')
          this.put({ ...row, content: [{ ...old, thinking: (old.thinking ?? '') + (e.delta.thinking ?? '') }] });
      }
    } else if (m.type === 'assistant' && m.message?.id && Array.isArray(m.message.content)) {
      const id = m.message.id;
      if (channel) {
        const last = this.childMessages.get(channel);
        if (last && last !== id) this.next.delete(last);
        this.childMessages.set(channel, id);
      }
      let i = this.next.get(id) ?? 0;
      for (const b of m.message.content) push(id, i++, b, false);
      this.next.set(id, i);
    } else if (m.type === 'user' && Array.isArray(m.message?.content)) {
      for (const b of m.message.content) {
        if (b.type !== 'tool_result' || !b.tool_use_id) continue;
        const row = this.row('tool:' + b.tool_use_id);
        if (!row) continue;
        const output = m.tool_use_result;
        if (output?.detachedToolCall) this.detached.add(row.key);
        else this.detached.delete(row.key);
        this.put({
          ...row,
          toolStatus: output?.detachedToolCall ? 'running' : 'result',
          uiPhase: undefined,
          isError: b.is_error,
          toolNative: output === undefined ? row.toolNative : { invocation: row.toolArguments, result: output },
          resultOutput: typeof b.content === 'string' ? b.content : JSON.stringify(b.content),
        });
      }
    }
  }
  finish(disconnected = false) {
    if (disconnected) {
      this.streams.clear();
      this.next.clear();
      this.childMessages.clear();
    } else {
      // A main result is not a terminal boundary for a background child.
      this.streams.delete('');
      const children = new Set(this.childMessages.values());
      for (const id of this.next.keys()) if (!children.has(id)) this.next.delete(id);
    }
    this.rows = this.rows.map((row) =>
      row.toolStatus === 'running' && (disconnected || (!this.detached.has(row.key) && !row.parentToolCallId))
        ? { ...row, toolStatus: 'finished', uiPhase: 'stopped', resultOutput: 'No terminal tool result was reported.' }
        : row.streaming && (disconnected || !row.parentToolCallId)
          ? { ...row, streaming: false }
          : row,
    );
    if (disconnected) this.detached.clear();
  }
}
