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
/** Streaming and canonical assistant envelopes share Claude's message ID; result never echoes response text. */
export class ClaudeTranscript {
  private streaming?: { id: string; blocks: Map<number, ContentBlock> };
  rows: DisplayMessage[] = [];
  put(row: DisplayMessage) {
    const index = this.rows.findIndex((r) => r.key === row.key);
    this.rows = index < 0 ? [...this.rows, row] : this.rows.map((r, i) => (i === index ? row : r));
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
    if (event.parent_tool_use_id) return;
    if (event.type === 'user') {
      const raw = event.message?.content;
      if (typeof raw === 'string') this.put({ key: event.uuid, role: 'user', content: raw });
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
        if (content.length) this.put({ key: event.uuid, role: 'user', content });
      }
    }
    this.receive(event);
  }
  receive(message: ClaudeMessage) {
    const e = message.event;
    if (message.type === 'stream_event' && e) {
      if (e.type === 'message_start' && e.message?.id) this.streaming = { id: e.message.id, blocks: new Map() };
      const s = this.streaming;
      if (!s || e.index === undefined) return;
      if (e.type === 'content_block_start' && e.content_block) {
        const first = block(e.content_block)[0];
        if (!first) return;
        s.blocks.set(e.index, first);
      } else if (e.type === 'content_block_delta' && e.delta) {
        const old = s.blocks.get(e.index);
        if (!old) return;
        if (e.delta.type === 'text_delta')
          s.blocks.set(e.index, { ...old, text: (old.text ?? '') + (e.delta.text ?? '') });
        else if (e.delta.type === 'thinking_delta')
          s.blocks.set(e.index, { ...old, thinking: (old.thinking ?? '') + (e.delta.thinking ?? '') });
        else return;
      } else return;
      this.put({ key: s.id, role: 'assistant', streaming: true, content: [...s.blocks.values()] });
    } else if (message.type === 'assistant' && message.message?.id && Array.isArray(message.message.content)) {
      const { id, content } = message.message;
      // SDK may emit one completed block per envelope with the same message ID.
      const existing = this.rows.find((r) => r.key === id);
      if (!this.streaming || this.streaming.id !== id) {
        const prior = Array.isArray(existing?.content) ? existing.content : [];
        const next = content.flatMap(block);
        if (next.length) this.put({ key: id, role: 'assistant', content: [...prior, ...next] });
      } else if (!existing && content.some((b) => block(b).length))
        this.put({ key: id, role: 'assistant', content: content.flatMap(block) });
      for (const b of content)
        if (b.type === 'tool_use' && b.id)
          this.put({
            key: `tool:${b.id}`,
            role: 'tool',
            toolCallId: b.id,
            toolName: b.name,
            toolSource: { backend: 'claude-code', agent: 'Claude Code' },
            toolNative: b,
            toolArguments: b.input,
            toolStatus: 'running',
          });
    } else if (message.type === 'user' && Array.isArray(message.message?.content)) {
      for (const b of message.message.content)
        if (b.type === 'tool_result' && b.tool_use_id) {
          const row = this.rows.find((r) => r.key === `tool:${b.tool_use_id}`);
          if (!row) continue;
          this.put({
            ...row,
            toolStatus: 'result',
            isError: b.is_error,
            resultOutput: typeof b.content === 'string' ? b.content : JSON.stringify(b.content),
          });
        }
    }
  }
  finish() {
    this.streaming = undefined;
    this.rows = this.rows.map((r) => (r.streaming ? { ...r, streaming: false } : r));
  }
}
