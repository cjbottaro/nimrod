import { Channel, invoke } from '@tauri-apps/api/core';
import { ownedProcessStop } from '../session-lifecycle';
import type { ClaudeMessage, ClaudeTaskNotification } from './transcript';

export type Skill = { name: string; description: string; aliases?: string[]; input?: { hint: string } };
export interface ClaudeModel {
  value: string;
  label: string;
  resolvedModel?: string;
  levels?: string[];
  supportsAutoMode?: boolean;
}
export type ClaudeEvent =
  | { kind: 'skills'; skills: Skill[] }
  | { kind: 'skill-expansion'; id?: string; historyKey?: string; prompt?: string }
  | { kind: 'quota'; window: '5h' | '7d'; used: number; reset?: number }
  | { kind: 'event'; ids: string[]; event: ClaudeMessage }
  | { kind: 'followup'; id: string }
  | { kind: 'background'; count: number }
  | {
      kind: 'result';
      followup?: string;
      ids: string[];
      uncertain: string[];
      retired: string[];
      cost?: number;
      failed: boolean;
      interrupted?: boolean;
      message?: string;
    }
  | { kind: 'model'; model: string; mode?: string; effort?: string | null }
  | { kind: 'status'; status: string | null; mode?: string }
  | { kind: 'task'; id: string; active: boolean; description?: string; notification?: ClaudeTaskNotification }
  | { kind: 'notice'; id: string; message: string }
  | { kind: 'elicitation'; decision: string; request: Record<string, unknown> }
  | { kind: 'permission'; decision: string; name: string; input: unknown; description?: string; rules?: unknown[] }
  | { kind: 'retired'; decision: string };
type Packet =
  | ClaudeEvent
  | { kind: 'fatal'; message: string }
  | { kind: 'response'; id: string; value?: unknown; error?: string; code?: 'history-unavailable' };
/** The bridge rejected before enqueue; unlike transport failure this is definitive. */
export class ClaudeRequestRejected extends Error {}
/** Exact SDK lookup yielded no resumable metadata; not proof of disk absence. */
export class ClaudeHistoryUnavailable extends ClaudeRequestRejected {}

export class ClaudeClient {
  readonly token = crypto.randomUUID();
  private pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  private ended = false;
  private stopToken = ownedProcessStop((token) => invoke('stop_claude', { token }));
  constructor(
    private cwd: string,
    private node: string | undefined,
    private generation: string,
    private event: (packet: ClaudeEvent) => void,
    private disconnected: (error: Error) => void,
    private cli?: string,
  ) {}
  async start() {
    const onEvent = new Channel<{ kind: 'rpc'; value: Packet } | { kind: 'disconnected'; message: string }>();
    onEvent.onmessage = (packet) => {
      if (this.ended) return;
      if (packet.kind === 'disconnected') {
        this.disconnect(packet.message);
        return;
      }
      const p = packet.value;
      if (p.kind === 'fatal') this.disconnect(p.message);
      else if (p.kind === 'response') {
        const task = this.pending.get(p.id);
        if (!task) return;
        this.pending.delete(p.id);
        if (p.error !== undefined) task.reject(p.code === 'history-unavailable'
          ? new ClaudeHistoryUnavailable(p.error) : new ClaudeRequestRejected(p.error));
        else task.resolve(p.value);
      } else this.event(p);
    };
    await invoke('start_claude', {
      cwd: this.cwd,
      node: this.node,
      cli: this.cli,
      generation: this.generation,
      token: this.token,
      onEvent,
    });
  }
  request<T>(method: string, params: Record<string, unknown> = {}, id: string = crypto.randomUUID()): Promise<T> {
    if (this.ended) return Promise.reject(new Error('Claude Code disconnected. Nothing was replayed.'));
    return new Promise<T>((resolve, reject) => {
      const fail = (e: unknown) => {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e);
      };
      const timer = setTimeout(
        () => fail(new Error(`Claude Code ${method} timed out; outcome unknown. Nothing was retried.`)),
        30_000,
      );
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: fail,
      });
      void invoke('write_claude', { token: this.token, message: { ...params, id, method } }).catch((error) => {
        const message = String(error);
        fail(
          message === 'Invalid Claude SDK bridge request' || message === 'Invalid or oversized Claude request'
            ? new ClaudeRequestRejected(message)
            : error,
        );
      });
    });
  }
  disconnect(reason: string) {
    if (this.ended) return;
    this.ended = true;
    const e = new Error(reason);
    for (const task of this.pending.values()) task.reject(e);
    this.pending.clear();
    this.disconnected(e);
  }
  stop() {
    return this.stopToken(this.token);
  }
}
