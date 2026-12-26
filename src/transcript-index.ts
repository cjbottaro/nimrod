import type { RenderMessage as Message } from './conversation-view-host';
import type { CardSource } from './card-plugin-api';
import { normalizedToolName } from './pi/card-plugins/tool-input';
import { activity, transcriptActivityRowKind } from './transcript-activity-model';

export interface Progress { total: number; done: number; failed: number; stopped: number; complete: boolean }
export interface Activity {
  kind: 'activity'; key: string; children: Row[]; live: boolean;
  running: number; failed: number; stopped: number; reasoning: number; calls: number; names: string[];
}
export type Destination = { slot: 'root' | 'queue' } | { slot: 'activity'; owner: Activity }
  | { slot: 'calls' | 'reports' | 'work'; owner: Row };
export interface Row {
  kind: 'row'; key: string; message: Message; shape: Shape; destination: Destination;
  toolKey?: string; children: Row[]; turn?: Turn; progress?: Progress; recorded: boolean; contribution: Contribution;
}
export type Root = Row | Activity;
export interface Turn { key: string; roots: Root[]; live: number }
export interface Changes { dirty: Set<Row>; summaries: Set<Activity>; progress: Set<Row>; window: boolean }
export function changes(): Changes { return { dirty: new Set(), summaries: new Set(), progress: new Set(), window: false }; }

function invocation(m: Message) {
  if (m.role === 'tool') return { id: m.toolCallId, name: m.toolName, source: m.toolSource, parentToolCallId: m.parentToolCallId,
    nestedCalls: m.toolNestedCalls, toolStatus: m.toolStatus, uiPhase: m.uiPhase, isError: m.isError };
  if (m.role === 'assistant' && Array.isArray(m.content) && m.content.length === 1 && m.content[0]?.type === 'toolCall') return m.content[0];
}

/** Metadata only: never parse a tool's arguments or read its output to establish ownership. */
export function describe(m: Message, fallback?: CardSource) {
  const call = invocation(m), source = call?.source ?? fallback;
  const id = typeof call?.id === 'string' && call.id ? call.id : undefined;
  const parent = m.parentToolCallId ?? call?.parentToolCallId;
  const code = (!source || source.backend === 'pi') && normalizedToolName(call?.name) === 'codemode';
  const owner = id && !m.sticky ? m.toolGroup ? 'agent' : code ? 'code' : undefined : undefined;
  const report = !!parent && m.role === 'assistant' && Array.isArray(m.content) && m.content.some(b => b.type === 'text');
  return { id, parent, owner, report, role: m.role, sticky: !!m.sticky, queued: !!m.queued,
    backend: source?.backend, agent: source?.agent, protocol: source?.protocol, records: code ? call?.nestedCalls : undefined,
    boundary: transcriptActivityRowKind(m), name: activity(m)?.name };
}
type Shape = ReturnType<typeof describe>;
function equivalent(a: Shape, b: Shape) {
  return (Object.keys(a) as (keyof Shape)[]).every(k => a[k] === b[k]);
}
function contribution(m: Message) {
  const call = invocation(m);
  const done = call?.toolStatus === 'finished' || call?.toolStatus === 'result';
  const interrupted = m.uiPhase === 'stopped' || call?.uiPhase === 'stopped';
  return { live: !interrupted && !!(m.streaming || call?.toolStatus === 'running'), status: activity(m)?.status,
    done, failed: !!call?.isError, stopped: !done && interrupted };
}
type Contribution = ReturnType<typeof contribution>;
function adjustProgress(p: Progress, c: Contribution, sign: number) {
  p.total += sign; p.done += sign * Number(c.done); p.failed += sign * Number(c.failed); p.stopped += sign * Number(c.stopped);
}
function adjustActivity(group: Activity, c: Contribution, sign: number) {
  if (c.status === 'failed') group.failed += sign;
  if (c.status === 'running') group.running += sign;
  if (c.status === 'stopped') group.stopped += sign;
}
function createRow(message: Message, key: string, source?: CardSource, recorded = false): Row {
  return { kind: 'row', key, message: message.key === key ? message : { ...message, key }, shape: describe(message, source),
    destination: { slot: message.sticky ? 'queue' : 'root' }, children: [], recorded, contribution: contribution(message) };
}

/** One logical index per session view. No elements, timers, controllers or copies of payloads. */
export class TranscriptIndex {
  readonly rows = new Map<string, Row>();
  readonly owners = new Map<string, Row>();
  readonly invocationKeys = new Set<string>();
  readonly groups = new Map<string, Activity>();
  readonly turns: Turn[] = [];
  readonly queue: Row[] = [];
  readonly unturned: Root[] = [];
  invalidEdges = 0;
  private tail?: Activity;
  private busy: boolean;

  constructor(messages: readonly Message[], busy: boolean, private readonly source?: CardSource, previous?: TranscriptIndex) {
    this.busy = busy;
    const ambiguous = new Set<string>(), ids = new Set<string>();
    messages.forEach((message, i) => {
      const row = createRow(message, message.key || `message-${i}`, source);
      this.rows.set(row.key, row);
      const { id, owner } = row.shape;
      if (!id) return;
      if (ids.has(id)) ambiguous.add(id);
      ids.add(id);
      if (owner) this.owners.set(id, row);
    });
    for (const id of ambiguous) this.owners.delete(id);
    for (const row of this.rows.values()) {
      const id = row.shape.id;
      if (!id) continue;
      row.toolKey = ambiguous.has(id) ? 'ambiguous:' + row.key : 'tool:' + id;
      this.invocationKeys.add(row.toolKey);
    }
    const edges = new Map<Row, Row>();
    for (const row of this.rows.values()) {
      const { parent, sticky, id, backend } = row.shape;
      if (!parent || sticky) continue;
      const target = this.owners.get(parent);
      if (!target || target === row || target.shape.backend && backend && target.shape.backend !== backend
        || target.shape.owner === 'code' && !id) { this.invalidEdges++; continue; }
      edges.set(row, target);
    }
    // Reject every edge of a cycle, not just the edge encountered last.
    const checked = new Set<Row>();
    for (const row of edges.keys()) {
      if (checked.has(row)) continue;
      const path = new Set<Row>();
      let next: Row | undefined = row;
      while (next && !checked.has(next) && !path.has(next)) { path.add(next); next = edges.get(next); }
      if (next && path.has(next)) {
        let cycle = false;
        for (const member of path) {
          if (member === next) cycle = true;
          if (cycle) { edges.delete(member); this.invalidEdges++; }
        }
      }
      for (const member of path) checked.add(member);
    }
    for (const [child, owner] of edges) {
      child.destination = { slot: owner.shape.owner === 'code' ? 'calls' : child.shape.report ? 'reports' : 'work', owner };
      owner.children.push(child);
    }
    for (const [id, owner] of this.owners) {
      if (owner.shape.owner !== 'code') continue;
      const records = owner.shape.records as { complete?: unknown; calls?: unknown } | undefined;
      const progress = owner.progress = { total: 0, done: 0, stopped: 0, failed: 0, complete: records?.complete !== false };
      // Recorded calls are metadata-only. A real invocation always wins, even if it arrives later in history.
      if (Array.isArray(records?.calls)) for (const call of records.calls) {
        if (!call || typeof call.id !== 'string' || !call.id || typeof call.name !== 'string' || ids.has(call.id)) continue;
        const key = `tool:${call.id}`;
        if (this.rows.has(key)) continue;
        ids.add(call.id);
        const settled = call.status === 'ok' || call.status === 'error';
        const message: Message = { key, role: 'tool', toolCallId: call.id, toolName: call.name, parentToolCallId: id,
          toolArguments: call.arguments, toolStatus: settled ? 'finished' : undefined, isError: call.status === 'error',
          uiPhase: settled ? undefined : 'stopped', resultOutput: typeof call.error === 'string' ? call.error : undefined };
        const old = previous?.rows.get(key);
        const retained = old?.recorded && old.message.toolName === message.toolName &&
          old.message.toolArguments === message.toolArguments && old.message.parentToolCallId === id &&
          old.message.isError === message.isError && old.message.uiPhase === message.uiPhase &&
          old.message.resultOutput === message.resultOutput;
        const child = createRow(retained ? old.message : message, key, source, true);
        child.toolKey = key; this.invocationKeys.add(key);
        child.destination = { slot: 'calls', owner }; this.rows.set(key, child); owner.children.push(child);
      }
      for (const child of owner.children) adjustProgress(progress, child.contribution, 1);
    }
    this.organize(previous);
  }

  private organize(previous?: TranscriptIndex) {
    let turn: Turn | undefined;
    let run: Row[] = [], count = 0, origin = '';
    const append = (root: Root) => (turn?.roots ?? this.unturned).push(root);
    const flush = (tail: boolean) => {
      if (count < 2) { for (const row of run) append(row); }
      else {
        const key = run[0].key;
        const group: Activity = { kind: 'activity', key, children: run, live: false, running: 0, failed: 0, stopped: 0, reasoning: 0, calls: 0, names: [] };
        const names = new Set<string>(); let fresh = false;
        for (const row of run) {
          row.destination = { slot: 'activity', owner: group };
          const item = activity(row.message);
          if (!item) continue;
          const before = previous?.rows.get(row.key);
          if (!before || !activity(before.message)) fresh = true;
          if (item.kind === 'reasoning') group.reasoning++;
          else { group.calls++; names.add(item.name); }
          adjustActivity(group, row.contribution, 1);
        }
        group.names = [...names];
        group.live = group.running > 0 || !!(tail && this.busy && (fresh || previous?.groups.get(key)?.live));
        if (tail) this.tail = group;
        this.groups.set(key, group); append(group);
      }
      run = []; count = 0;
    };
    for (const row of this.rows.values()) {
      if (row.destination.slot === 'queue') { this.queue.push(row); continue; }
      if (row.destination.slot !== 'root') continue;
      if (row.shape.role === 'user' && !row.shape.queued && !row.shape.parent) {
        flush(false); turn = { key: row.key, roots: this.turns.length ? [] : this.unturned.splice(0), live: 0 };
        this.turns.push(turn);
      }
      const item = activity(row.message);
      if (item) {
        const label = row.message.originLabel ?? '';
        if (count && label !== origin) flush(false);
        origin = label; count++; run.push(row);
      } else if (row.shape.boundary === 'empty' || row.shape.boundary === 'parallel') {
        if (count) run.push(row); else append(row);
      } else { flush(false); append(row); }
    }
    flush(true);
    for (const current of this.turns) {
      const stack = [...current.roots];
      while (stack.length) {
        const root = stack.pop()!;
        if (root.kind === 'row') { root.turn = current; if (root.contribution.live) current.live++; }
        for (const child of root.children) stack.push(child);
      }
    }
  }

  /** Validate the whole publication before mutating. A structural mismatch
   * requests one authoritative re-projection, never a partial delta replay. */
  patch(delta: readonly Message[], busy: boolean): Changes | undefined {
    const changed = changes();
    for (const message of delta) {
      const row = this.rows.get(message.key ?? '');
      if (!row || row.recorded || !equivalent(row.shape, describe(message, this.source))) return;
    }
    for (const message of delta) {
      const row = this.rows.get(message.key!)!;
      if (message === row.message) continue;
      const before = row.contribution, after = contribution(message);
      row.message = message; row.contribution = after; changed.dirty.add(row);
      if (row.turn && before.live !== after.live) {
        const prior = row.turn.live;
        row.turn.live += after.live ? 1 : -1;
        if (!prior || !row.turn.live) changed.window = true;
      }
      const dest = row.destination;
      if (dest.slot === 'activity' && before.status !== after.status) {
        adjustActivity(dest.owner, before, -1); adjustActivity(dest.owner, after, 1);
        changed.summaries.add(dest.owner);
      }
      if (dest.slot === 'calls' && (before.done !== after.done || before.failed !== after.failed || before.stopped !== after.stopped)) {
        const p = dest.owner.progress!;
        adjustProgress(p, before, -1); adjustProgress(p, after, 1); changed.progress.add(dest.owner);
      }
      if (row.progress) changed.progress.add(row);
    }
    if (busy !== this.busy) {
      if (this.tail) changed.summaries.add(this.tail);
      changed.window = true; this.busy = busy;
    }
    for (const group of changed.summaries) group.live = group.running > 0 || (busy && group === this.tail && group.live);
    return changed;
  }
}
