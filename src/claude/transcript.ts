import { validImageContent } from '../image-attachments';
import { transcriptActivityRowKind } from '../transcript-activity-model';
import { ClaudeRows } from './rows';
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
  isReplay?: boolean;
  message?: { id?: string; content?: Block[] | string };
  parent_tool_use_id?: string | null;
  historyAgent?: string;
  origin?: { kind?: string; runId?: string };
  tool_use_result?: {
    structuredPatch?: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[];
    detachedToolCall?: boolean;
  };
  event?: {
    type: string;
    index?: number;
    message?: { id?: string };
    content_block?: Block;
    delta?: { type: string; text?: string; thinking?: string; partial_json?: string };
  };
}
export interface ClaudeTaskNotification {
  task_id: string;
  run_id?: string;
  tool_use_id?: string;
  status?: 'completed' | 'failed' | 'stopped';
  summary?: string;
}
const toolSource = { backend: 'claude-code', agent: 'Claude Code' };
const taskStatus = { completed: 'Completed', failed: 'Failed', stopped: 'Stopped' } as const;
function subagentName(name?: string): boolean { return name === 'Agent' || name === 'Task'; }
function subagentTitle(input: unknown): string {
  const label = input && typeof input === 'object' && 'description' in input && typeof input.description === 'string'
    ? input.description.trim() : '';
  return label ? `Subagent · ${label}` : 'Subagent';
}
// Saved task-origin inputs wrap the result in an escaped notification envelope.
// Interpret it only when the SDK identifies the input as a task notification.
function savedTask(text: string, run_id: string | undefined, uuid: string): ClaudeTaskNotification {
  const raw = text.trim();
  const envelope = /^<task-notification>\s*([\s\S]*?)\s*<\/task-notification>$/.exec(raw)?.[1];
  const metadata = envelope?.split(/^<result>/m, 1)[0];
  const field = (name: string) => metadata?.match(new RegExp(`^<${name}>([^<]*)</${name}>`, 'm'))?.[1];
  const status = field('status');
  const result = envelope?.match(/^<result>([\s\S]*)<\/result>$/m)?.[1];
  const entities: Record<string, string> = { amp: '&', gt: '>', lt: '<', quot: '"', apos: "'", '#39': "'" };
  return {
    task_id: field('task-id') || uuid,
    tool_use_id: field('tool-use-id') || undefined,
    run_id,
    status: status === 'failed' || status === 'stopped' || status === 'completed' ? status : undefined,
    summary: (result?.trim() || field('summary'))?.replace(/&(amp|gt|lt|quot|apos|#39);/g, (_, name: string) => entities[name]) || (result === undefined ? raw : undefined),
  };
}
function block(b: Block): ContentBlock[] {
  if (b.type === 'text') return [{ type: 'text', text: b.text ?? '' }];
  if (b.type === 'thinking') return [{ type: 'thinking', thinking: b.thinking ?? '' }];
  return [];
}
// Native saved/replayed command header; the expansion is not part of this message.
function savedCommand(text: string): string | undefined {
  const command = /^<command-message>([\w.:-]+)<\/command-message>\n<command-name>\/\1<\/command-name>\n<command-args>([\s\S]*)<\/command-args>\s*$/.exec(text);
  return command ? `/${command[1]}${command[2] ? ' ' + command[2] : ''}` : undefined;
}
// User turns (including late skill bodies) may have optimistic aliases.
// Child text goes in a different subagent slot from reasoning, even when
// both are Activity boundaries. Only patch known, unchanged row shapes.
function canPatch(before: DisplayMessage, after: DisplayMessage): boolean {
  if (!after.key || before.role !== after.role || before.parentToolCallId !== after.parentToolCallId
    || before.originLabel !== after.originLabel || before.toolCallId !== after.toolCallId
    || before.toolName !== after.toolName || !!before.toolGroup !== !!after.toolGroup) return false;
  if (after.role === 'assistant') {
    if (!Array.isArray(before.content) || !Array.isArray(after.content)
      || before.content.length !== 1 || after.content.length !== 1) return false;
    const type = after.content[0].type;
    if ((type !== 'text' && type !== 'thinking') || before.content[0].type !== type) return false;
  } else if (after.role !== 'tool' || !after.toolCallId) return false;
  return transcriptActivityRowKind(before) === transcriptActivityRowKind(after);
}

/** A message ID is not a row ID: completed blocks arrive in separate envelopes. */
export class ClaudeTranscript {
  private streams = new Map<string, string>();
  private toolInputs = new Map<string, Map<number, { id: string; json: string }>>();
  private next = new Map<string, number>();
  private childMessages = new Map<string, string>();
  private detached = new Set<string>();
  private positions = new Map<string, { index: number; row: DisplayMessage }>();
  private unsettled = new Set<string>();
  private current = new ClaudeRows();
  private tail: string | null = null;
  // Undefined is sticky until publication: a later edit cannot undo the
  // need to observe an insertion, alias or structural transition in order.
  private dirty?: Map<string, DisplayMessage>;
  private taskOutcomes = new Map<string, ClaudeTaskNotification>();
  private childText = new Map<string, Set<string>>();
  get snapshot() { return this.current; }
  get rows() { return this.current.messages; }
  get lastKey() { return this.tail; }

  /** Only ordered publication consumes changes. Reading state never does. */
  takeChanges(): DisplayMessage[] | undefined {
    const rows = this.dirty && [...this.dirty.values()];
    this.dirty = new Map();
    return rows;
  }

  put(row: DisplayMessage) {
    const prior = this.positions.get(row.key);
    const index = prior?.index ?? this.positions.size;
    if (!prior) this.tail = row.key;
    if (this.dirty) {
      if (prior && canPatch(prior.row, row)) this.dirty.set(row.key, row);
      else this.dirty = undefined;
    }
    if (row.streaming || row.toolStatus === 'running' || row.skillBodyPending) this.unsettled.add(row.key);
    else this.unsettled.delete(row.key);
    this.positions.set(row.key, { index, row });
    this.current = this.current.with(index, row);
  }
  private row(key: string) {
    return this.positions.get(key)?.row;
  }
  skillBody(key: string, content?: string) {
    const row = this.row(key);
    if (!row?.skillCommand || row.role !== 'user' || (!row.skillBodyPending && (content === undefined || row.content === content))) return false;
    const body = content !== undefined && Array.isArray(row.content)
      ? [{ type: 'text', text: content }, ...row.content.slice(1)] : content ?? row.content;
    this.put({ ...row, content: body, skillBodyPending: false });
    return true;
  }
  followup(id: string) {
    this.put({
      key: id,
      role: 'systemEvent',
      originLabel: 'Claude Code follow-up',
      content: 'Claude Code continued without a new prompt.',
    });
  }
  private group(id: string) {
    const row = this.row('tool:' + id);
    if (row?.toolGroup) return;
    this.put({
      key: 'tool:' + id, role: 'tool', toolCallId: id, toolSource, toolStatus: 'running',
      ...row, toolTitle: row?.toolTitle ?? 'Subagent', toolGroup: {},
    });
  }
  private settle(row: DisplayMessage, event: ClaudeTaskNotification) {
    const status = event.status ? taskStatus[event.status] : 'Reported';
    const summary = event.summary?.trim() || undefined;
    const failure = event.status === 'failed' ? summary?.split('\n', 1)[0]?.slice(0, 160) : undefined;
    this.detached.delete(row.key);
    this.put({
      ...row, toolStatus: event.status ? 'result' : row.toolStatus,
      uiPhase: event.status ? (event.status === 'stopped' ? 'stopped' : undefined) : row.uiPhase,
      isError: event.status ? event.status === 'failed' : row.isError,
      toolGroup: { status, failure, summary: summary && !this.childText.get(row.toolCallId!)?.has(summary) ? summary : undefined },
    });
  }
  task(event: ClaudeTaskNotification) {
    const id = event.tool_use_id ?? `claude-task:${event.task_id}`;
    const previous = this.taskOutcomes.get(id);
    if (previous?.run_id && event.run_id && event.run_id < previous.run_id) return;
    this.taskOutcomes.set(id, event);
    const existing = this.row('tool:' + id);
    this.settle({
      key: 'tool:' + id, role: 'tool', toolCallId: id, toolSource, ...existing,
      toolTitle: existing?.toolTitle ?? existing?.toolName ?? 'Claude Code background task',
    }, event);
  }
  history(event: ClaudeMessage & { uuid: string; parent_tool_use_id?: string | null }) {
    const parentToolCallId = event.parent_tool_use_id || (event.historyAgent ? `claude-child:${event.historyAgent}` : undefined);
    if (parentToolCallId && event.type === 'user') this.group(parentToolCallId);
    if (event.type === 'user') {
      const raw = event.message?.content;
      if (event.origin?.kind === 'task-notification') {
        const text = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.filter(b => b.type === 'text').map(b => b.text).join('\n') : undefined;
        if (text?.trim()) this.task(savedTask(text, event.origin.runId, event.uuid));
        return;
      }
      const header = typeof raw === 'string' ? raw : raw?.[0]?.type === 'text' ? raw[0].text : undefined;
      const skillCommand = header && savedCommand(header);
      if (typeof raw === 'string') this.put({ key: event.uuid, parentToolCallId, role: 'user', content: skillCommand ? '' : raw, ...(skillCommand ? { skillCommand } : {}) });
      else if (Array.isArray(raw)) {
        const content: ContentBlock[] = skillCommand ? [{ type: 'text', text: '' }] : [];
        for (const b of skillCommand ? raw.slice(1) : raw) {
          if (b.type === 'text') content.push({ type: 'text', text: b.text });
          if (b.type === 'image' && 'source' in b) {
            const src = b.source as { media_type?: string; data?: string } | null;
            const image = { type: 'image', mimeType: src?.media_type, data: src?.data };
            content.push(validImageContent(image) ? image : { type: 'text', text: '[Image unavailable]' });
          }
        }
        if (content.length) this.put({ key: event.uuid, parentToolCallId, role: 'user', content: skillCommand && content.length === 1 ? '' : content, ...(skillCommand ? { skillCommand } : {}) });
      }
    }
    this.receive({ ...event, parent_tool_use_id: parentToolCallId });
  }
  receive(m: ClaudeMessage) {
    const parent = m.parent_tool_use_id || undefined;
    const channel = parent || '';
    const metadata = parent ? { parentToolCallId: parent } : {};
    const key = (id: string, i: number) => (i === 0 ? id : id + ':block:' + i);
    const push = (id: string, i: number, b: Block, streaming: boolean) => {
      if (b.type === 'tool_use' && b.id) {
        const previous = this.row('tool:' + b.id);
        const task = this.taskOutcomes.get(b.id);
        const row: DisplayMessage = {
          ...previous,
          key: 'tool:' + b.id,
          role: 'tool',
          toolCallId: b.id,
          toolName: b.name,
          toolSource,
          toolArguments: b.input,
          toolNative: b,
          toolStatus: previous?.toolStatus ?? 'running',
          ...metadata,
          ...(subagentName(b.name) || previous?.toolGroup ? {
            toolGroup: previous?.toolGroup ?? {},
            toolTitle: subagentName(b.name) ? subagentTitle(b.input) : b.name,
          } : {}),
        };
        if (task) this.settle(row, task);
        else this.put(row);
      } else {
        const content = block(b);
        if (!content.length) return;
        if (parent && !streaming && b.type === 'text' && b.text?.trim()) {
          const text = b.text.trim();
          let texts = this.childText.get(parent);
          if (!texts) this.childText.set(parent, texts = new Set());
          texts.add(text);
          const task = this.taskOutcomes.get(parent);
          const row = this.row('tool:' + parent);
          if (task && row?.toolGroup?.summary === text) this.settle(row, task);
        }
        this.put({ key: key(id, i), role: 'assistant', content, streaming, ...metadata });
      }
    };
    const e = m.event;
    if (parent && (m.type === 'assistant' || (m.type === 'stream_event' && e?.type === 'content_block_start'))) this.group(parent);
    if (m.type === 'stream_event' && e) {
      if (e.type === 'message_start' && e.message?.id) {
        this.streams.set(channel, e.message.id);
        this.toolInputs.delete(channel);
      }
      const id = this.streams.get(channel);
      if (!id || e.index === undefined) return;
      if (e.type === 'content_block_start' && e.content_block) {
        const b = e.content_block;
        if (b.type === 'tool_use' && b.id) {
          let inputs = this.toolInputs.get(channel);
          if (!inputs) this.toolInputs.set(channel, inputs = new Map());
          inputs.set(e.index, { id: b.id, json: '' });
        }
        push(id, e.index, b, true);
      }
      if (e.type === 'content_block_delta' && e.delta) {
        if (e.delta.type === 'input_json_delta' && e.delta.partial_json) {
          const input = this.toolInputs.get(channel)?.get(e.index);
          const row = input && this.row('tool:' + input.id);
          if (row?.toolStatus === 'running' && input) {
            input.json += e.delta.partial_json;
            this.put({ ...row, toolArguments: input.json });
          }
          return;
        }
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
      for (const b of m.message.content) {
        if (b.type === 'tool_use') {
          const inputs = this.toolInputs.get(channel);
          for (const [index, input] of inputs ?? []) if (input.id === b.id) inputs?.delete(index);
        }
        push(id, i++, b, false);
      }
      this.next.set(id, i);
    } else if (m.type === 'user' && Array.isArray(m.message?.content)) {
      for (const b of m.message.content) {
        if (b.type !== 'tool_result' || !b.tool_use_id) continue;
        const row = this.row('tool:' + b.tool_use_id);
        if (!row) continue;
        const output = m.tool_use_result;
        const task = this.taskOutcomes.get(b.tool_use_id);
        if (output?.detachedToolCall && !task) this.detached.add(row.key);
        else this.detached.delete(row.key);
        const updated: DisplayMessage = {
          ...row,
          toolStatus: output?.detachedToolCall ? 'running' : 'result',
          uiPhase: undefined,
          isError: b.is_error,
          toolNative: output === undefined ? row.toolNative : { invocation: row.toolArguments, result: output },
          resultOutput: typeof b.content === 'string' ? b.content : JSON.stringify(b.content),
        };
        if (task) this.settle(updated, task);
        else this.put(updated);
      }
    }
  }
  finish(disconnected = false) {
    if (disconnected) {
      this.streams.clear();
      this.toolInputs.clear();
      this.next.clear();
      this.childMessages.clear();
    } else {
      // A main result is not a terminal boundary for a background child.
      this.streams.delete('');
      this.toolInputs.delete('');
      const children = new Set(this.childMessages.values());
      for (const id of this.next.keys()) if (!children.has(id)) this.next.delete(id);
    }
    if (disconnected) this.dirty = undefined;
    for (const key of this.unsettled) {
      const row = this.row(key)!;
      if (row.toolStatus === 'running' && (disconnected || (!this.detached.has(key) && !row.parentToolCallId))) {
        this.put({ ...row, toolStatus: 'finished', uiPhase: 'stopped', resultOutput: 'No terminal tool result was reported.' });
      } else if (row.streaming && (disconnected || !row.parentToolCallId)) {
        this.put({ ...row, streaming: false });
      } else if (disconnected && row.skillBodyPending) {
        this.put({ ...row, skillBodyPending: false });
      }
    }
    if (disconnected) this.detached.clear();
  }
}
