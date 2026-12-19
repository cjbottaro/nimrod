import { savedDraftScope } from '../draft-scope';
import type { SessionHistory, SessionHistoryPage } from '../session-history';
import type { SessionDeletionContext, SessionDeletionSource } from '../session-deletion-operation';
import { ClaudeClient } from './client';

export const id = 'claude-code',
  label = 'Claude Code';
export const scope = (sessionId: string) => savedDraftScope(id, sessionId);
export class ClaudeCatalog implements SessionHistory {
  readonly id = id;
  readonly label = label;
  private clients = new Set<ClaudeClient>();
  private retired = false;
  constructor(private client: () => ClaudeClient) {}
  async call<T>(method: string, args: Record<string, unknown> = {}) {
    if (this.retired) throw new Error('Claude Code catalog retired');
    const c = this.client();
    this.clients.add(c);
    try {
      await c.start();
      return await c.request<T>(method, args);
    } finally {
      await c.stop();
      this.clients.delete(c);
    }
  }
  async list({ signal }: { signal: AbortSignal }): Promise<SessionHistoryPage> {
    signal.throwIfAborted();
    const rows = await this.call<{ sessionId: string; title: string; lastModified: number }[]>('list');
    signal.throwIfAborted();
    return {
      warnings: [],
      entries: rows.map((s) => ({
        key: scope(s.sessionId),
        reference: { kind: id, sessionId: s.sessionId },
        title: s.title || 'Claude Code session',
        timestamp: s.lastModified,
        harnessLabel: label,
        open: false,
        status: 'closed',
      })),
    };
  }
  retention(sessionId: string) {
    return this.call<'saved' | 'unknown'>('retention', { sessionId });
  }
  async dispose() {
    this.retired = true;
    await Promise.all([...this.clients].map((c) => c.stop()));
  }
}
export function deletion(catalog: () => ClaudeCatalog | undefined, ctx: SessionDeletionContext): SessionDeletionSource {
  return {
    pending: false,
    operation(ref, title) {
      if (!('kind' in ref) || ref.kind !== id) return;
      const { sessionId } = ref,
        key = scope(sessionId),
        target = { key, draftScope: key };
      return {
        target,
        label: 'Delete session…',
        detail: 'Review permanent deletion of one local Claude Code session',
        supported: !!catalog(),
        available: () => !!catalog(),
        async run() {
          const c = catalog();
          if (!c) throw new Error('Claude Code catalog unavailable');
          ctx.signal.throwIfAborted();
          ctx.lock([target], false);
          const retention = await c.retention(sessionId);
          ctx.signal.throwIfAborted();
          if (retention === 'unknown' && ctx.hasLocalEntry(target)) {
            if (!(await ctx.review({
              id: sessionId, kind: 'local-entry', title: 'Remove local session entry?',
              description: 'Claude Code did not report saved history for this session. Remove its sidebar entry and extension links? Drafts, notes and any Claude Code history will be kept.',
              sessions: [{ key, title }],
            }))) return;
            ctx.signal.throwIfAborted();
            ctx.lock([target], true);
            ctx.progress('stopping');
            await ctx.stop([target]);
            ctx.signal.throwIfAborted();
            const afterStop = await c.retention(sessionId);
            ctx.signal.throwIfAborted();
            if (afterStop !== 'unknown')
              throw new Error('Local removal stopped because saved history may now be available. Review Delete session again.');
            ctx.progress('deleting');
            await ctx.detachLocalEntry(target);
            return;
          }
          if (retention !== 'saved') throw new Error('Could not confirm the exact saved session. Nothing was deleted.');
          if (
            !(await ctx.review({
              id: sessionId,
              title: 'Delete Claude Code session',
              description:
                'Permanently remove this local transcript and its subagent transcripts, draft and references. Other top-level sessions and cloud data are not included. External writers are not coordinated.',
              sessions: [{ key, title }],
            }))
          )
            return;
          ctx.signal.throwIfAborted();
          ctx.lock([target], true);
          ctx.progress('stopping');
          await ctx.stop([target]);
          ctx.signal.throwIfAborted();
          ctx.progress('deleting');
          // Bridge revalidates exact ID and cwd immediately before the single SDK mutation.
          await c.call('delete', { sessionId });
          ctx.removed([target]);
        },
      };
    },
  };
}
