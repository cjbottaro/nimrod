import type { ConversationState } from './types';

export interface QueueDequeue {
  kind: 'steering' | 'followUp';
  text: string;
}

/** Pi removes one occurrence from exactly one queue before publishing its user turn. */
export function singleDequeue(before: ConversationState['queue'], after: ConversationState['queue']): QueueDequeue | undefined {
  if (!before.authoritative || !after.authoritative) return;
  for (const [kind, other] of [['steering', 'followUp'], ['followUp', 'steering']] as const) {
    const old = before[kind], next = after[kind], untouched = before[other];
    if (old.length !== next.length + 1 || untouched.length !== after[other].length
        || !untouched.every((text, i) => text === after[other][i])) continue;
    const firstMismatch = next.findIndex((text, i) => text !== old[i]);
    const index = firstMismatch < 0 ? next.length : firstMismatch;
    if (next.slice(index).every((text, i) => text === old[index + 1 + i])) return { kind, text: old[index] };
  }
}

/** New prompts can be queued while Pi is asynchronously resizing the dequeued image. */
export function onlyAppended(before: ConversationState['queue'], after: ConversationState['queue']): boolean {
  return before.authoritative && after.authoritative
    && (after.steering.length + after.followUp.length > before.steering.length + before.followUp.length)
    && before.steering.every((text, i) => text === after.steering[i])
    && before.followUp.every((text, i) => text === after.followUp[i]);
}

const dimensionNote = String.raw`\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by \d+\.\d{2} to map to original image\.\]`;
const normalizationNote = new RegExp(`^(?:${dimensionNote}|\\[Image converted from [\\w.+/-]+ to [\\w.+/-]+\\.\\]|\\[Image omitted: could not be (?:converted to a supported inline image format|resized below the inline image size limit)\\.\\])$`);

/** Pi appends processImage hints after the original caption, including for image-only input. */
export function matchesQueuedImage(text: string, content: unknown): boolean {
  if (!Array.isArray(content) || content[0]?.type !== 'text' || typeof content[0].text !== 'string') return false;
  const delivered: string = content[0].text;
  const prefix = `${text}\n\n`;
  if (delivered.startsWith(prefix) && delivered.slice(prefix.length).split('\n').every(line => normalizationNote.test(line))) return true;
  // Re-encoding can change bytes without producing a hint, but a text-only echo cannot prove that.
  return delivered === text && content.some(block => block?.type === 'image');
}
