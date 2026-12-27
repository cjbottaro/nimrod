import type { ConversationInteraction, ConversationViewState } from './conversation-view-host';
import type { SessionConversation, SessionTranscriptHistory } from './harness-contract';
import { RetainedTranscriptHistory } from './retained-transcript-history';
import type { HarnessSessionHost } from './harness-host';
import type { SessionMessageInput } from './session-message-input';

interface ConversationOwner {
  readonly state: ConversationViewState;
  readonly messageInput: SessionMessageInput;
  handle(message: Record<string, unknown>): Promise<void>;
}
/** Bind consumer operations to their original live implementation, never a backend discriminator. */
export function conversationPort<T extends ConversationOwner>(host: HarnessSessionHost, read: () => T | undefined,
  source: 'retained' | ((owner: T) => Promise<void>), interaction: ConversationInteraction): SessionConversation {
  const retained = source === 'retained' ? new RetainedTranscriptHistory() : undefined;
  const history: SessionTranscriptHistory = {
    present: message => retained?.present(message) ?? message,
    async loadOlder() {
      const owner = read(), lifetime = host.lifetime;
      const current = () => lifetime.current() && read() === owner && !lifetime.closing() && !lifetime.reloading() && !lifetime.deleting();
      if (!owner || !current() || !lifetime.selected() || owner.state.sessionUnavailable) return;
      try {
        if (source === 'retained') retained!.loadOlder(host.effects.publish);
        else await source(owner);
        if (current()) host.effects.resolve('older-transcript-history');
      }
      catch (error) {
        if (current() && !owner.state.sessionUnavailable) host.effects.notice({ id: 'older-transcript-history', operation: 'Load earlier history',
          message: 'Earlier history could not be loaded. Scroll up again to retry.', details: String(error) });
      }
    },
  };
  return {
    interaction,
    history,
    get state() { return read()?.state; },
    messageInput: {
      capabilities: () => read()?.messageInput.capabilities() ?? { imageUnavailableReason: 'Connect this session before attaching images.' },
      async submit(message) {
        const owner = read();
        if (!owner || !host.lifetime.current() || host.lifetime.closing() || host.lifetime.reloading() || host.lifetime.deleting()) {
          host.effects.publish({ type: 'submissionReceipt', id: message.id, outcome: 'rejected', error: 'Session is no longer available. Nothing was sent.' }); return;
        }
        try { const submitted = owner.messageInput.submit(message); host.effects.changed(); await submitted; }
        catch (error) { host.effects.publish({ type: 'submissionReceipt', id: message.id, outcome: 'unknown', error: `Delivery was not confirmed: ${String(error)}. Nothing was replayed.` }); }
        finally { if (host.lifetime.current() && read() === owner) host.effects.changed(); }
      },
    },
    async handle(message) {
      const owner = read(); if (!owner) throw new Error('Session is not connected');
      try { const result = owner.handle(message); host.effects.changed(); await result; }
      finally { if (host.lifetime.current() && read() === owner) host.effects.changed(); }
    },
  };
}
