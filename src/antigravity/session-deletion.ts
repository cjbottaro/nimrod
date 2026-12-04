import type { SessionDeletionContext, SessionDeletionSource } from '../session-deletion-operation';
import { savedDraftScope } from '../draft-scope';
import { antigravityId } from './history';

interface Cleaner {
  available(): boolean;
  listed(id: string): Promise<boolean>;
  preview(id: string, listed: boolean): Promise<{ ticket: string; requiresCatalog: boolean }>;
  remove(ticket: string): Promise<void>;
  release(ticket: string): Promise<void>;
}

export function antigravityDeletion(cleaner: Cleaner, context: SessionDeletionContext): SessionDeletionSource {
  return { pending: false, operation(reference, title) {
    if (!('kind' in reference) || reference.kind !== antigravityId) return;
    const id = reference.sessionId, key = savedDraftScope(antigravityId, id);
    const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
    const available = () => valid && cleaner.available();
    const target = { key, draftScope: key };
    return {
      target, label: 'Delete session…', detail: 'Review permanent removal of this Antigravity conversation',
      get supported() { return available(); }, available,
      get unavailableReason() { return available() ? undefined : 'Requires a full Antigravity conversation ID and CLI with exact-ID clean and dry-run support.'; },
      async run() {
        context.signal.throwIfAborted();
        if (!available()) throw new Error('Antigravity deletion is unavailable.');
        context.lock([target], false); context.loadingReview();
        const listed = await cleaner.listed(id);
        context.signal.throwIfAborted();
        const { ticket, requiresCatalog } = await cleaner.preview(id, listed);
        const revalidate = async () => {
          context.signal.throwIfAborted();
          if (requiresCatalog && !await cleaner.listed(id)) throw new Error('Could not reconfirm this Antigravity conversation in project history. Nothing was deleted.');
          context.signal.throwIfAborted();
        };
        try {
          context.signal.throwIfAborted();
          if (!await context.review({ id: ticket, title: 'Delete Antigravity session',
            description: 'Stops this session’s Nimrod-owned agent and permanently removes this one Antigravity conversation using the CLI, including its local draft and references. Other conversations are not included. External writers are not coordinated. This cannot be undone.',
            sessions: [{ key, title }] })) return;
          await revalidate();
          context.lock([target], true); context.progress('stopping');
          await context.stop([target]);
          await revalidate();
          context.progress('deleting');
          await cleaner.remove(ticket);
          context.removed([target]);
        } finally {
          // A ticket cannot execute twice. Report release failure separately from the native outcome.
          await cleaner.release(ticket).catch(() => context.error('Could not release the Antigravity deletion review; it will expire.'));
        }
      },
    };
  } };
}
