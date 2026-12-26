import type { RenderMessage } from './conversation-view-host';

/** Identity is the continuous path. Only compare equivalent non-card
 * envelopes on structural replay. Never serialize tool or plugin payloads. */
export function contentSignature(message: RenderMessage) {
  if (message.role === 'tool' || message.role === 'parallel' || message.customMessage ||
    Array.isArray(message.content) && message.content.some(block => block.type === 'toolCall' || block.type === 'thinking')) return;
  return JSON.stringify(message);
}
